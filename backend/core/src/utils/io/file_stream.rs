//! Shared remote file metadata and bounded, pull-driven reads for HTTP and native protocols.
use crate::rclone::backend::{READ_GROUP, RcloneTransport, transport::BackendError};
use futures::stream;
use std::sync::Arc;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeekExt};
use tokio_util::io::StreamReader;

/// The most one `operations/getfile` call returns.
pub const FILE_CHUNK_SIZE: u64 = 2 * 1024 * 1024;

/// How much of an open stream or file is read at a time.
const STREAM_CHUNK_SIZE: u64 = 64 * 1024;

/// Call once before stat so metadata and byte reads share the same backend.
pub async fn pin_file_transport(
    transport: Arc<dyn RcloneTransport>,
) -> Result<Arc<dyn RcloneTransport>, BackendError> {
    Ok(transport.for_file_read().await?.unwrap_or(transport))
}

/// Whether `remote` starts with the plain name of a remote (`drive:`, `drive:folder`) or, when it
/// is empty, `path` is an absolute local path. Anything else can be a backend specification
/// (`:webdav,bearer_token_command=…:`), whose options can run commands.
pub fn is_plain_location(remote: &str, path: &str) -> bool {
    if remote.is_empty() {
        return path.starts_with(['/', '\\'])
            || matches!(path.as_bytes(), [drive, b':', b'/' | b'\\', ..] if drive.is_ascii_alphabetic());
    }
    remote
        .split_once(':')
        .is_some_and(|(name, _)| !name.is_empty() && !name.contains(['/', '\\', ',']))
}

/// Split local paths independently of the host OS (a daemon can run on another OS).
pub fn file_location<'a>(remote: &'a str, path: &'a str) -> (&'a str, &'a str) {
    if !remote.is_empty() {
        return (remote, path);
    }
    match path.rfind(['/', '\\']) {
        Some(index) => (&path[..=index], &path[index + 1..]),
        None => (".", path),
    }
}

/// The `operations/getfile` parameters both transports send for a part of a file. The chunks share
/// a stats group, whose bytes would add up to the user's `--max-transfer` and end every read.
pub fn file_chunk_request(fs: &str, offset: u64, count: u64) -> serde_json::Value {
    serde_json::json!({
        "fs": fs, "offset": offset, "count": count, "base64": true,
        "_group": READ_GROUP, "_config": {"MaxTransfer": "off"},
    })
}

/// Decode the response to a [`file_chunk_request`], refusing more than the `count` bytes that were asked for.
pub fn decode_file_chunk(
    response: &serde_json::Value,
    count: u64,
) -> Result<Vec<u8>, BackendError> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(
            response["result"]
                .as_str()
                .ok_or_else(|| BackendError::Stream("Missing file bytes".into()))?,
        )
        .map_err(|e| BackendError::Stream(e.to_string()))?;
    if bytes.len() as u64 > count {
        return Err(BackendError::Stream(
            "Read exceeded requested file range".into(),
        ));
    }
    Ok(bytes)
}

#[derive(Clone, PartialEq, Eq)]
pub struct FileVersion {
    pub size: u64,
    id: Option<String>,
    modified: Option<String>,
}

impl FileVersion {
    /// The version an `operations/stat` item describes, if it has a size.
    pub fn of(item: &serde_json::Value) -> Option<Self> {
        Some(Self {
            size: item["Size"].as_u64()?,
            id: item["ID"].as_str().map(str::to_owned),
            modified: item["ModTime"].as_str().map(str::to_owned),
        })
    }
}

pub async fn file_metadata(
    transport: &dyn RcloneTransport,
    remote: &str,
    path: &str,
) -> Result<FileVersion, BackendError> {
    let (remote, path) = file_location(remote, path);
    let payload = serde_json::json!({"fs": remote, "remote": path, "opt": {"noMimeType": true}});
    let value = transport
        .rpc(crate::rclone::endpoints::operations::STAT, Some(&payload))
        .await?;
    let item = &value["item"];
    if item.is_null() {
        return Err(BackendError::Other("File not found".into()));
    }
    if item["IsDir"].as_bool() == Some(true) {
        return Err(BackendError::Other(
            "Permission denied: cannot stream a directory".into(),
        ));
    }
    FileVersion::of(item).ok_or_else(|| BackendError::Other("File size unavailable".into()))
}

struct FileReadState {
    transport: Arc<dyn RcloneTransport>,
    remote: String,
    path: String,
    offset: u64,
    remaining: u64,
    /// Whether the file is checked for a change once its last bytes are read.
    verify: bool,
    version: FileVersion,
    opened: bool,
    reader: Option<Box<dyn AsyncRead + Unpin + Send>>,
}

/// Reads `length` bytes from `start` of the file `version` describes. HTTP streams keep one
/// connection; RPC reads stay bounded. Dropping this reader drops the active HTTP body and
/// prevents subsequent RPC chunks.
pub fn file_reader(
    transport: Arc<dyn RcloneTransport>,
    remote: String,
    path: String,
    start: u64,
    length: u64,
    version: FileVersion,
) -> impl AsyncRead + Unpin + Send {
    let state = FileReadState {
        transport,
        remote,
        path,
        offset: start,
        remaining: length,
        // A read of one chunk is one request: checking the file again afterwards adds nothing.
        verify: length > FILE_CHUNK_SIZE,
        version,
        opened: false,
        reader: None,
    };
    let chunks = stream::try_unfold(state, |mut state| async move {
        if state.remaining == 0 {
            return Ok(None);
        }
        if !state.opened {
            state.opened = true;
            let end = state.offset + state.remaining - 1;
            state.reader = state
                .transport
                .open_file_stream(&state.remote, &state.path, (state.offset, end))
                .await
                .map_err(std::io::Error::other)?;
        }
        let count = state.remaining.min(if state.reader.is_some() {
            STREAM_CHUNK_SIZE
        } else {
            FILE_CHUNK_SIZE
        });
        let bytes = if let Some(reader) = &mut state.reader {
            let mut bytes = Vec::with_capacity(count as usize);
            reader.take(count).read_to_end(&mut bytes).await?;
            bytes
        } else {
            state
                .transport
                .read_file(&state.remote, &state.path, state.offset, count)
                .await
                .map_err(std::io::Error::other)?
        };
        if bytes.len() as u64 != count {
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "File changed or truncated during streaming",
            ));
        }
        state.offset += count;
        state.remaining -= count;
        // Check before exposing the last bytes, also for edits that keep the size.
        if state.remaining == 0 && state.verify {
            let current = file_metadata(state.transport.as_ref(), &state.remote, &state.path)
                .await
                .map_err(std::io::Error::other)?;
            if current != state.version {
                return Err(std::io::Error::other("File changed during streaming"));
            }
        }
        Ok(Some((std::io::Cursor::new(bytes), state)))
    });
    StreamReader::new(Box::pin(chunks))
}

/// Stream an already-open local file while detecting in-place writes and truncation.
pub fn local_file_reader(
    file: tokio::fs::File,
    metadata: std::fs::Metadata,
    length: u64,
) -> impl AsyncRead + Unpin + Send {
    let chunks = stream::try_unfold(
        (file, metadata, length, tokio::time::Instant::now()),
        |(mut file, original, remaining, mut checked)| async move {
            if remaining == 0 {
                return Ok(None);
            }
            let count = remaining.min(STREAM_CHUNK_SIZE);
            let mut bytes = Vec::with_capacity(count as usize);
            (&mut file).take(count).read_to_end(&mut bytes).await?;
            if bytes.len() as u64 != count {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "Local file truncated during streaming",
                ));
            }
            if remaining == count || checked.elapsed() >= std::time::Duration::from_secs(1) {
                let current = file.metadata().await?;
                if current.len() != original.len()
                    || current.modified().ok() != original.modified().ok()
                {
                    return Err(std::io::Error::other("Local file changed during streaming"));
                }
                checked = tokio::time::Instant::now();
            }
            Ok(Some((
                std::io::Cursor::new(bytes),
                (file, original, remaining - count, checked),
            )))
        },
    );
    StreamReader::new(Box::pin(chunks))
}

/// Reported for directories and special files; classifies as HTTP 403.
const NOT_A_REGULAR_FILE: &str = "Permission denied: only regular files can be streamed";
/// Classifies as HTTP 403.
const NOT_A_PLAIN_LOCATION: &str =
    "Permission denied: only configured remotes and absolute paths can be read";

/// A readable file: opened directly when this host can, otherwise through rclone.
pub enum AssetSource {
    Local {
        file: tokio::fs::File,
        metadata: std::fs::Metadata,
    },
    Remote {
        transport: Arc<dyn RcloneTransport>,
        remote: String,
        path: String,
        version: FileVersion,
    },
}

impl AssetSource {
    pub fn total(&self) -> u64 {
        match self {
            Self::Local { metadata, .. } => metadata.len(),
            Self::Remote { version, .. } => version.size,
        }
    }

    /// Reads `length` bytes from `start`, failing if the file changes meanwhile.
    pub async fn into_reader(
        self,
        start: u64,
        length: u64,
    ) -> std::io::Result<Box<dyn AsyncRead + Unpin + Send>> {
        match self {
            Self::Local { mut file, metadata } => {
                file.seek(std::io::SeekFrom::Start(start)).await?;
                Ok(Box::new(local_file_reader(file, metadata, length)))
            }
            Self::Remote {
                transport,
                remote,
                path,
                version,
            } => Ok(Box::new(file_reader(
                transport, remote, path, start, length, version,
            ))),
        }
    }
}

/// Opens `path` for ranged reads. An empty `remote` means a path on the engine's
/// machine: when that is this host the file is opened directly, and only read
/// through rclone when the host cannot open it (for example Android storage
/// providers). A daemon on another machine always reads through rclone, so the
/// same path here is never mistaken for its file. Directories are never served, and
/// neither is a location that is not plain ([`is_plain_location`]).
pub async fn open_asset(
    transport: Arc<dyn RcloneTransport>,
    remote: &str,
    path: &str,
) -> Result<AssetSource, String> {
    if !is_plain_location(remote, path) {
        return Err(NOT_A_PLAIN_LOCATION.into());
    }
    let transport = pin_file_transport(transport)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(local) = open_local(transport.as_ref(), remote, path).await? {
        return Ok(local);
    }
    let version = file_metadata(transport.as_ref(), remote, path)
        .await
        .map_err(|e| e.to_string())?;
    Ok(AssetSource::Remote {
        transport,
        remote: remote.to_string(),
        path: path.to_string(),
        version,
    })
}

/// [`open_asset`] for a file a listing described: `transport` is already pinned
/// ([`pin_file_transport`]) and `version` is what the listing said, so nothing is asked again.
pub async fn open_listed(
    transport: Arc<dyn RcloneTransport>,
    remote: &str,
    path: &str,
    version: FileVersion,
) -> Result<AssetSource, String> {
    if let Some(local) = open_local(transport.as_ref(), remote, path).await? {
        return Ok(local);
    }
    Ok(AssetSource::Remote {
        transport,
        remote: remote.to_string(),
        path: path.to_string(),
        version,
    })
}

async fn open_local(
    transport: &dyn RcloneTransport,
    remote: &str,
    path: &str,
) -> Result<Option<AssetSource>, String> {
    if remote.is_empty() && transport.shares_host_filesystem() {
        return open_local_regular_file(path).await;
    }
    Ok(None)
}

/// `Ok(None)` when the file cannot be opened here, so the caller may try rclone.
async fn open_local_regular_file(path: &str) -> Result<Option<AssetSource>, String> {
    // Checked before opening: opening a FIFO can block.
    if let Ok(metadata) = tokio::fs::metadata(path).await
        && !metadata.is_file()
    {
        return Err(NOT_A_REGULAR_FILE.into());
    }
    let file = match tokio::fs::File::open(path).await {
        Ok(file) => file,
        Err(error) => {
            log::debug!("Direct open of {path} failed, falling back to rclone: {error}");
            return Ok(None);
        }
    };
    let metadata = file.metadata().await.map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err(NOT_A_REGULAR_FILE.into());
    }
    Ok(Some(AssetSource::Local { file, metadata }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn decodes_getfile_chunks_and_rejects_oversized_or_malformed_replies() {
        let binary = serde_json::json!({"result": "aGVsbG///g=="});
        assert_eq!(decode_file_chunk(&binary, 7).unwrap(), b"hello\xff\xfe");
        assert!(decode_file_chunk(&binary, 6).is_err());
        assert!(
            decode_file_chunk(&serde_json::json!({"result": ""}), 0)
                .unwrap()
                .is_empty()
        );
        assert!(decode_file_chunk(&serde_json::json!({}), 1).is_err());
        assert!(decode_file_chunk(&serde_json::json!({"result": "not base64!"}), 99).is_err());
    }

    use super::*;
    use crate::rclone::backend::transport::TransportKind;
    use std::sync::Mutex;
    struct Transport {
        size: Mutex<serde_json::Value>,
        reads: Mutex<Vec<(u64, Option<u64>)>>,
        truncate: bool,
        streaming: bool,
        stats: std::sync::atomic::AtomicUsize,
    }
    #[async_trait::async_trait]
    impl RcloneTransport for Transport {
        async fn kind(&self) -> TransportKind {
            TransportKind::Librclone
        }
        async fn open_file_stream(
            &self,
            _: &str,
            _: &str,
            range: (u64, u64),
        ) -> Result<Option<Box<dyn AsyncRead + Unpin + Send>>, BackendError> {
            if !self.streaming {
                return Ok(None);
            }
            self.reads.lock().unwrap().push((range.0, Some(range.1)));
            let bytes: Vec<_> = (range.0..=range.1).map(|n| (n % 251) as u8).collect();
            Ok(Some(Box::new(std::io::Cursor::new(bytes))))
        }
        async fn rpc(
            &self,
            endpoint: &str,
            _payload: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, BackendError> {
            assert_eq!(endpoint, "operations/stat");
            self.stats.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(self.size.lock().unwrap().clone())
        }
        async fn read_file(
            &self,
            _: &str,
            _: &str,
            offset: u64,
            count: u64,
        ) -> Result<Vec<u8>, BackendError> {
            let end = offset + count - 1;
            self.reads.lock().unwrap().push((offset, Some(end)));
            let bytes: Vec<u8> = (offset..=end).map(|n| (n % 251) as u8).collect();
            Ok(if self.truncate {
                bytes[..bytes.len() - 1].to_vec()
            } else {
                bytes
            })
        }
    }
    /// The version the test transport reports, as a caller reads it before streaming.
    async fn version(t: &dyn RcloneTransport) -> FileVersion {
        file_metadata(t, "remote:", "file").await.unwrap()
    }

    fn transport(size: serde_json::Value, truncate: bool) -> Arc<Transport> {
        Arc::new(Transport {
            size: Mutex::new(if size.is_null() {
                serde_json::json!({"item": {"Size": FILE_CHUNK_SIZE * 10}})
            } else {
                size
            }),
            reads: Mutex::new(vec![]),
            truncate,
            streaming: false,
            stats: Default::default(),
        })
    }

    #[tokio::test]
    async fn local_same_size_writes_fail_instead_of_mixing_versions() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("file");
        let length = 64 * 1024 + 17;
        tokio::fs::write(&path, vec![1; length]).await.unwrap();
        let file = tokio::fs::File::open(&path).await.unwrap();
        let metadata = file.metadata().await.unwrap();
        let mut reader = local_file_reader(file, metadata, length as u64);
        assert_eq!(reader.read_u8().await.unwrap(), 1);
        tokio::fs::write(&path, vec![2; length]).await.unwrap();
        std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(2))
            .unwrap();
        assert!(
            reader
                .read_to_end(&mut vec![])
                .await
                .unwrap_err()
                .to_string()
                .contains("changed")
        );
    }

    #[tokio::test]
    async fn only_a_read_of_more_than_one_chunk_checks_the_file_again() {
        for (length, checks) in [(FILE_CHUNK_SIZE, 0), (FILE_CHUNK_SIZE + 1, 1)] {
            let t = transport(
                serde_json::json!({"item": {"Size": FILE_CHUNK_SIZE * 2, "ModTime": "first"}}),
                false,
            );
            let v = version(t.as_ref()).await;
            let before = t.stats.load(std::sync::atomic::Ordering::SeqCst);
            let mut reader = file_reader(t.clone(), "remote:".into(), "file".into(), 0, length, v);
            reader.read_to_end(&mut vec![]).await.unwrap();
            let after = t.stats.load(std::sync::atomic::Ordering::SeqCst);
            assert_eq!(after - before, checks, "{length} bytes");
        }
    }

    #[tokio::test]
    async fn streaming_backend_opens_once_for_a_multi_chunk_file() {
        let length = FILE_CHUNK_SIZE + 17;
        let t = Arc::new(Transport {
            size: Mutex::new(serde_json::json!({"item": {"Size": length, "ModTime": "first"}})),
            reads: Mutex::new(vec![]),
            truncate: false,
            streaming: true,
            stats: Default::default(),
        });
        let v = version(t.as_ref()).await;
        let mut reader = file_reader(t.clone(), "remote:".into(), "file".into(), 0, length, v);
        let mut bytes = vec![];
        reader.read_to_end(&mut bytes).await.unwrap();
        assert_eq!(bytes.len() as u64, length);
        assert_eq!(*t.reads.lock().unwrap(), vec![(0, Some(length - 1))]);
    }

    #[tokio::test]
    async fn same_size_replacements_fail_before_the_last_chunk_is_exposed() {
        let t = transport(
            serde_json::json!({"item": {"Size": FILE_CHUNK_SIZE + 17, "ID": "file", "ModTime": "first"}}),
            false,
        );
        let v = version(t.as_ref()).await;
        let mut reader = file_reader(
            t.clone(),
            "remote:".into(),
            "file".into(),
            0,
            FILE_CHUNK_SIZE + 17,
            v,
        );
        reader.read_u8().await.unwrap();
        t.size.lock().unwrap()["item"]["ModTime"] = serde_json::json!("replaced");
        assert!(
            reader
                .read_to_end(&mut vec![])
                .await
                .unwrap_err()
                .to_string()
                .contains("File changed")
        );
    }

    struct SwitchingTransport {
        active: Mutex<Arc<Transport>>,
    }

    #[async_trait::async_trait]
    impl RcloneTransport for SwitchingTransport {
        async fn kind(&self) -> TransportKind {
            TransportKind::HttpDaemon
        }
        async fn for_file_read(&self) -> Result<Option<Arc<dyn RcloneTransport>>, BackendError> {
            Ok(Some(self.active.lock().unwrap().clone()))
        }
        async fn rpc(
            &self,
            endpoint: &str,
            payload: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, BackendError> {
            let active = self.active.lock().unwrap().clone();
            active.rpc(endpoint, payload).await
        }
        async fn read_file(
            &self,
            remote: &str,
            path: &str,
            offset: u64,
            count: u64,
        ) -> Result<Vec<u8>, BackendError> {
            let active = self.active.lock().unwrap().clone();
            active.read_file(remote, path, offset, count).await
        }
    }

    #[tokio::test]
    async fn metadata_and_chunks_keep_the_original_backend_after_a_switch() {
        let original = transport(
            serde_json::json!({"item": {"Size": FILE_CHUNK_SIZE + 17}}),
            false,
        );
        let replacement = transport(serde_json::json!({"item": {"Size": 1}}), true);
        let routing = Arc::new(SwitchingTransport {
            active: Mutex::new(original.clone()),
        });
        let pinned = pin_file_transport(routing.clone()).await.unwrap();
        let path = "music/şarkı #1.mp3";
        let v = file_metadata(pinned.as_ref(), "remote:", path)
            .await
            .unwrap();
        let mut reader = file_reader(pinned, "remote:".into(), path.into(), 0, v.size, v);
        assert_eq!(reader.read_u8().await.unwrap(), 0);
        *routing.active.lock().unwrap() = replacement.clone();
        reader.read_to_end(&mut vec![]).await.unwrap();
        assert_eq!(original.reads.lock().unwrap().len(), 2);
        assert!(replacement.reads.lock().unwrap().is_empty());
        // Fixed transports keep their identity without an extra wrapper.
        let fixed: Arc<dyn RcloneTransport> = original;
        assert!(Arc::ptr_eq(
            &fixed,
            &pin_file_transport(fixed.clone()).await.unwrap()
        ));
    }
    #[test]
    fn local_paths_are_split_for_the_daemon_operating_system() {
        assert_eq!(
            file_location("", "/music/song.mp3"),
            ("/music/", "song.mp3")
        );
        assert_eq!(
            file_location("", "C:/music/song.mp3"),
            ("C:/music/", "song.mp3")
        );
        assert_eq!(
            file_location("", r"C:\music\song.mp3"),
            (r"C:\music\", "song.mp3")
        );
        assert_eq!(file_location("", "/song.mp3"), ("/", "song.mp3"));
        assert_eq!(file_location("", "song.mp3"), (".", "song.mp3"));
        assert_eq!(file_location("drive:", "a/b.mp3"), ("drive:", "a/b.mp3"));
    }

    #[tokio::test]
    async fn validates_metadata_including_empty_missing_and_unknown_files() {
        for (item, expected) in [
            (serde_json::json!({"Size": 0, "IsDir": false}), Some(0)),
            (
                serde_json::json!({"Size": 9876, "IsDir": false}),
                Some(9876),
            ),
            (serde_json::json!({"Size": -1}), None),
            (serde_json::json!({"Size": 12, "IsDir": true}), None),
            (serde_json::Value::Null, None),
        ] {
            let t = transport(serde_json::json!({"item": item}), false);
            assert_eq!(
                file_metadata(t.as_ref(), "remote:", "music/şarkı #1.mp3")
                    .await
                    .map(|metadata| metadata.size)
                    .ok(),
                expected
            );
        }
    }
    #[tokio::test]
    async fn streams_exact_bytes_in_bounded_chunks() {
        let t = transport(serde_json::Value::Null, false);
        let length = FILE_CHUNK_SIZE + 17;
        let v = version(t.as_ref()).await;
        let mut reader = file_reader(
            t.clone(),
            "remote:".into(),
            "file.mp4".into(),
            123,
            length,
            v,
        );
        assert!(t.reads.lock().unwrap().is_empty());
        let mut bytes = vec![];
        reader.read_to_end(&mut bytes).await.unwrap();
        assert_eq!(
            bytes,
            (123..123 + length)
                .map(|n| (n % 251) as u8)
                .collect::<Vec<_>>()
        );
        assert_eq!(
            *t.reads.lock().unwrap(),
            vec![
                (123, Some(123 + FILE_CHUNK_SIZE - 1)),
                (123 + FILE_CHUNK_SIZE, Some(123 + length - 1))
            ]
        );
    }
    #[tokio::test]
    async fn dropping_reader_stops_future_chunks_and_empty_files_do_not_read() {
        let t = transport(serde_json::Value::Null, false);
        let v = version(t.as_ref()).await;
        let mut reader = file_reader(
            t.clone(),
            "".into(),
            "file".into(),
            0,
            FILE_CHUNK_SIZE * 3,
            v.clone(),
        );
        reader.read_u8().await.unwrap();
        drop(reader);
        assert_eq!(t.reads.lock().unwrap().len(), 1);
        let mut empty = file_reader(t.clone(), "".into(), "empty".into(), 0, 0, v);
        assert_eq!(empty.read(&mut [0]).await.unwrap(), 0);
        assert_eq!(t.reads.lock().unwrap().len(), 1);
    }
    #[tokio::test]
    async fn truncated_chunks_fail_instead_of_silently_corrupting_media() {
        let t = transport(serde_json::Value::Null, true);
        let v = version(t.as_ref()).await;
        let mut reader = file_reader(t, "".into(), "file".into(), 0, 100, v);
        assert_eq!(
            reader.read_to_end(&mut vec![]).await.unwrap_err().kind(),
            std::io::ErrorKind::UnexpectedEof
        );
    }

    async fn read_all(source: AssetSource, start: u64, length: u64) -> Vec<u8> {
        let mut bytes = vec![];
        source
            .into_reader(start, length)
            .await
            .unwrap()
            .read_to_end(&mut bytes)
            .await
            .unwrap();
        bytes
    }

    #[tokio::test]
    async fn backend_specifications_are_refused_without_asking_rclone() {
        const SPEC: &str = ":webdav,bearer_token_command='touch x':";
        for (remote, path) in [
            (SPEC, "a.txt"),
            ("drive,token_command=x:", "a.txt"),
            (":local:", "a.txt"),
            (":", ":local:/a.txt"),
            ("drive", "a.txt"),
            ("", SPEC),
            ("", ":local:/a.txt"),
            ("", "drive:a.txt"),
            ("", "a.txt"),
            ("", ""),
        ] {
            let t = transport(serde_json::json!({"item": {"Size": 1}}), false);
            assert_eq!(
                open_asset(t, remote, path).await.err().as_deref(),
                Some(NOT_A_PLAIN_LOCATION),
                "{remote:?} {path:?}"
            );
        }
        for (remote, path) in [
            ("My Drive:", ":odd, name.txt"),
            ("drive:a, b/c:d", "a.txt"),
            ("", "/music/a:b,c.mp3"),
            ("", "C:/a.txt"),
            ("", r"C:\a.txt"),
            ("", r"\\server\share\a.txt"),
        ] {
            assert!(is_plain_location(remote, path), "{remote:?} {path:?}");
        }
    }

    #[tokio::test]
    async fn local_files_open_directly_and_support_ranges() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("clip.bin");
        tokio::fs::write(&path, b"0123456789").await.unwrap();
        // The transport must stay untouched: any call would fail the stat assertion.
        let source = open_asset(
            transport(serde_json::json!({}), false),
            "",
            path.to_str().unwrap(),
        )
        .await
        .unwrap();
        assert!(matches!(source, AssetSource::Local { .. }));
        assert_eq!(source.total(), 10);
        assert_eq!(read_all(source, 3, 4).await, b"3456");
    }

    #[tokio::test]
    async fn directories_are_refused_without_asking_rclone() {
        let directory = tempfile::tempdir().unwrap();
        let error = open_asset(
            transport(serde_json::json!({}), false),
            "",
            directory.path().to_str().unwrap(),
        )
        .await
        .err()
        .unwrap();
        assert!(error.contains("Permission denied"));
    }

    #[tokio::test]
    async fn unreadable_local_paths_fall_back_to_rclone() {
        let t = transport(serde_json::json!({"item": {"Size": 5, "ID": "x"}}), false);
        let source = open_asset(t.clone(), "", "/definitely/not/here.bin")
            .await
            .unwrap();
        assert!(matches!(source, AssetSource::Remote { .. }));
        assert_eq!(source.total(), 5);
        read_all(source, 1, 3).await;
        assert_eq!(*t.reads.lock().unwrap(), vec![(1, Some(3))]);
    }

    /// A daemon on another machine: its filesystem is not this host's.
    struct RemoteHost(Arc<Transport>);

    #[async_trait::async_trait]
    impl RcloneTransport for RemoteHost {
        async fn kind(&self) -> TransportKind {
            TransportKind::HttpDaemon
        }
        fn shares_host_filesystem(&self) -> bool {
            false
        }
        async fn rpc(
            &self,
            endpoint: &str,
            payload: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, BackendError> {
            self.0.rpc(endpoint, payload).await
        }
        async fn read_file(
            &self,
            remote: &str,
            path: &str,
            offset: u64,
            count: u64,
        ) -> Result<Vec<u8>, BackendError> {
            self.0.read_file(remote, path, offset, count).await
        }
    }

    #[tokio::test]
    async fn a_daemon_on_another_machine_never_gets_this_hosts_file_for_the_same_path() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("same-path");
        tokio::fs::write(&path, b"this host").await.unwrap();
        let daemon = transport(serde_json::json!({"item": {"Size": 4, "ID": "x"}}), false);
        let source = open_asset(
            Arc::new(RemoteHost(daemon.clone())),
            "",
            path.to_str().unwrap(),
        )
        .await
        .unwrap();
        assert!(matches!(source, AssetSource::Remote { .. }));
        assert_eq!(
            source.total(),
            4,
            "size comes from the daemon, not the local file"
        );
        read_all(source, 0, 4).await;
        assert_eq!(*daemon.reads.lock().unwrap(), vec![(0, Some(3))]);
    }

    #[tokio::test]
    async fn named_remotes_are_never_opened_locally() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("same-name");
        tokio::fs::write(&path, b"local").await.unwrap();
        let t = transport(serde_json::json!({"item": {"Size": 9, "ID": "x"}}), false);
        let source = open_asset(t, "drive:", path.to_str().unwrap())
            .await
            .unwrap();
        assert!(matches!(source, AssetSource::Remote { .. }));
        assert_eq!(source.total(), 9);
    }
}
