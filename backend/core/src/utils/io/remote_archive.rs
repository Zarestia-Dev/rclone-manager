//! Package files and folders from the active engine into one ZIP, as a job of this app: it is
//! listed with its progress while the ZIP is written and can be stopped.

use super::file_stream::{
    AssetSource, FILE_CHUNK_SIZE, FileVersion, file_metadata, open_asset, open_listed,
    pin_file_transport,
};
use crate::context::AppHandle;
use crate::rclone::backend::{BackendManager, READ_GROUP, RcloneTransport};
use crate::rclone::commands::{
    job::JobMetadata,
    own_job::{FileCopy, OwnJob, Transfer},
};
use crate::rclone::endpoints::operations;
use crate::services::settings::access;
use crate::utils::types::{jobs::JobType, origin::Origin, state::RcloneState};
use crate::utils::{archive::safe_member_path, json_helpers::build_full_path};
use futures::{StreamExt, stream};
use std::io::{self, Error, ErrorKind, Write};
use std::sync::Arc;
use tokio::io::AsyncReadExt;
use tokio_util::sync::CancellationToken;
use zip::{
    CompressionMethod, ZipWriter,
    write::{SimpleFileOptions, StreamWriter},
};

/// How many files are fetched ahead of the one being written, and how many listings and
/// stats run at once: a small file costs a round trip or two, which would otherwise add up.
const PARALLEL: usize = 8;

/// A selected file or folder: a path of `remote`, or a local path when `remote` is empty.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveItem {
    pub path: String,
    pub is_dir: bool,
}

/// A ZIP member: a folder, or a file read from a path.
struct Member {
    name: String,
    file: Option<Source>,
}

struct Source {
    path: String,
    /// What the listing or a stat said; `None` when it could not say (a size rclone does not
    /// know), and the file is asked for when it is opened.
    version: Option<FileVersion>,
}

/// Writes `items` under their own names into the target `open` makes, which is handed back
/// once the ZIP is complete, with the message about the files that were left out of it (a
/// file that cannot be read is skipped; one that fails after its bytes began is not, for a
/// ZIP cannot take a member back). `destination` names the ZIP in the job. A write error
/// stops the job, and so does dropping this future. The target is written from a blocking
/// thread, so it may block (a pipe to a client that reads slowly), and must return from a
/// write when the token it is given is cancelled, with an error that is not
/// `ErrorKind::Interrupted` (`write_all` tries again after that one): that is how the
/// user's stop reaches a write that waits.
///
/// Once the vault session of `revision` has ended, the file being read is finished and no
/// other is asked for.
pub async fn create_zip<W: Write + Send + 'static>(
    app: &AppHandle,
    revision: Option<u64>,
    remote: String,
    items: Vec<ArchiveItem>,
    destination: String,
    open: impl FnOnce(CancellationToken) -> W,
) -> Result<(W, Option<String>), String> {
    let backend = app.state::<BackendManager>().get_active().await;
    let transport = app.state::<RcloneState>().transport.clone();
    let sources = items
        .iter()
        .map(|item| source_path(&remote, &item.path))
        .collect();
    let metadata = JobMetadata::new(
        remote.clone(),
        JobType::Download,
        sources,
        destination.clone(),
    )
    .with_origin(Some(Origin::FileManager));
    let job = OwnJob::start(app, &backend.name, metadata, false, 0, 0).await;
    let stop = job.cancellation().clone();
    let _stop_on_drop = stop.clone().drop_guard();
    let target = open(stop.clone());
    let app = app.clone();
    // Compression and file writes are synchronous, so the work runs on a blocking thread.
    let (job, written) = crate::utils::spawn_blocking(move || {
        let session = || access::require_session(&app, revision);
        let work = write_zip(
            &job,
            transport,
            &remote,
            &items,
            &destination,
            target,
            &session,
        );
        let written = crate::utils::block_on(job.run(stop.run_until_cancelled(work)))
            .unwrap_or_else(|| Err(ErrorKind::Interrupted.into()));
        (job, written)
    })
    .await
    .map_err(|error| error.to_string())?;
    let written = written
        .map_err(|error| crate::localized_error!("backendErrors.file.ioError", "error" => error));
    let skipped = written.as_ref().map_or(0, |(_, skipped)| *skipped);
    let warning = (skipped > 0).then(
        || crate::localized_error!("backendErrors.file.archiveFilesFailed", "count" => skipped),
    );
    let finished = job
        .finish(written.as_ref().err().cloned().or_else(|| warning.clone()))
        .await;
    match written {
        // The ZIP is complete; the job lists the files it lacks as failed.
        Ok((target, _)) => match finished {
            Err(error) if warning.as_ref() != Some(&error) => Err(error),
            _ => Ok((target, warning)),
        },
        Err(error) => Err(finished.err().unwrap_or(error)),
    }
}

/// Formats that are compressed already: deflating them costs a core's worth of time (about
/// 60 MB/s, so a ZIP of videos would not fill a gigabit link) and saves nothing.
const COMPRESSED_EXTENSIONS: &[&str] = &[
    "7z", "apk", "avi", "avif", "bz2", "docx", "epub", "flac", "gif", "gz", "heic", "jar", "jpeg",
    "jpg", "m4a", "m4v", "mkv", "mov", "mp3", "mp4", "odp", "ods", "odt", "ogg", "opus", "png",
    "pptx", "rar", "webm", "webp", "xlsx", "xz", "zip", "zst",
];

fn compression(name: &str) -> CompressionMethod {
    let compressed = name.rsplit_once('.').is_some_and(|(_, extension)| {
        COMPRESSED_EXTENSIONS
            .iter()
            .any(|known| known.eq_ignore_ascii_case(extension))
    });
    if compressed {
        CompressionMethod::Stored
    } else {
        CompressionMethod::Deflated
    }
}

fn source_path(remote: &str, path: &str) -> String {
    if remote.is_empty() {
        path.to_owned()
    } else {
        build_full_path(remote, path)
    }
}

fn last_component(path: &str) -> io::Result<&str> {
    path.rsplit(['/', '\\'])
        .find(|part| !part.is_empty())
        .ok_or_else(|| ErrorKind::InvalidInput.into())
}

/// Why a file could not be fetched.
enum Unfetched {
    /// The vault session ended: nothing more is asked for.
    Locked(String),
    /// The file cannot be read: the ZIP goes on without it.
    Failed(io::Error),
}

/// A file as it waits to be written.
enum Fetched {
    /// A file of one chunk or less, read whole, so that whatever goes wrong with it does so
    /// before its member is started.
    Whole(Vec<u8>),
    Open(Box<AssetSource>),
}

async fn fetch(
    transport: Arc<dyn RcloneTransport>,
    remote: &str,
    source: Source,
    session: &(impl Fn() -> Result<(), String> + Sync),
) -> Result<(u64, Fetched), Unfetched> {
    session().map_err(Unfetched::Locked)?;
    let Source { path, version } = source;
    let opened = match version {
        Some(version) => open_listed(transport, remote, &path, version).await,
        None => open_asset(transport, remote, &path).await,
    };
    let source = opened.map_err(|error| Unfetched::Failed(Error::other(error)))?;
    let size = source.total();
    if size > FILE_CHUNK_SIZE {
        return Ok((size, Fetched::Open(Box::new(source))));
    }
    let read = async {
        let mut bytes = Vec::with_capacity(size as usize);
        source
            .into_reader(0, size)
            .await?
            .read_to_end(&mut bytes)
            .await?;
        Ok(bytes)
    };
    let bytes = read.await.map_err(Unfetched::Failed)?;
    Ok((size, Fetched::Whole(bytes)))
}

/// What a member's headers and data descriptor add to the archive, besides its name.
const ENTRY_OVERHEAD: u64 = 128;

/// Whether a member needs ZIP64 sizes: it is that big, or it starts where a 32-bit offset ends.
/// Readers that follow the specification (Info-ZIP's `unzip`) take the data descriptor of a
/// member with a ZIP64 extra field in the central directory, which a late offset adds, for
/// one with 8-byte sizes, so such a member is written with them.
fn needs_zip64(size: u64, preceding: u64) -> bool {
    size >= u32::MAX as u64 || preceding >= u32::MAX as u64
}

async fn write_zip<W: Write>(
    job: &OwnJob,
    transport: Arc<dyn RcloneTransport>,
    remote: &str,
    items: &[ArchiveItem],
    destination: &str,
    target: W,
    session: &(impl Fn() -> Result<(), String> + Sync),
) -> io::Result<(W, usize)> {
    let transport = pin_file_transport(transport).await.map_err(Error::other)?;
    let members = list_members(transport.as_ref(), remote, items).await?;
    let sizes = members
        .iter()
        .filter_map(|member| member.file.as_ref())
        .map(|file| file.version.as_ref().map_or(0, |version| version.size));
    job.set_totals(sizes.clone().sum(), sizes.count());

    // A stream needs no seeking, which an Android storage provider may not offer.
    let mut zip = ZipWriter::new_stream(target);
    let options = SimpleFileOptions::default();
    let mut buffer = vec![0; 64 * 1024];
    let mut skipped = 0;
    // The most the archive can hold before the next member.
    let mut preceding: u64 = 0;
    let mut members = stream::iter(members)
        .map(|member| {
            let transport = transport.clone();
            async move {
                let Some(source) = member.file else {
                    return (member.name, None);
                };
                let path = source.path.clone();
                let fetched = fetch(transport, remote, source, session).await;
                (member.name, Some((path, fetched)))
            }
        })
        .buffered(PARALLEL);
    while let Some((name, file)) = members.next().await {
        let Some((path, fetched)) = file else {
            preceding += ENTRY_OVERHEAD + name.len() as u64;
            zip.add_directory(name, options)?;
            continue;
        };
        let (folder, file_name) = path
            .rfind(['/', '\\'])
            .map_or(("", path.as_str()), |at| (&path[..at], &path[at + 1..]));
        let size = fetched.as_ref().map_or(0, |(size, _)| *size);
        let transfer = job.begin(FileCopy {
            name: file_name.to_owned(),
            src_fs: source_path(remote, folder),
            dst_fs: destination.to_owned(),
            size,
        });
        let options = options
            .compression_method(compression(&name))
            .large_file(needs_zip64(size, preceding));
        preceding += ENTRY_OVERHEAD + name.len() as u64 + size + size / 64;
        let written = write_file(&mut zip, name, options, fetched, &transfer, &mut buffer).await;
        match written {
            Ok(None) => job.end(&transfer, Ok(())),
            Ok(Some(error)) => {
                job.end(&transfer, Err(error.to_string()));
                skipped += 1;
            }
            Err(error) => {
                job.end(&transfer, Err(error.to_string()));
                return Err(error);
            }
        }
    }
    drop(members);
    let mut target = zip.finish()?.into_inner();
    target.flush()?;
    Ok((target, skipped))
}

/// Writes one file into the ZIP. `Ok(Some(error))` when the file cannot be read and the ZIP
/// has nothing of it; an `Err` leaves the ZIP unusable (a failed write, a file that failed
/// after its member was started, or the end of the vault session).
async fn write_file<W: Write>(
    zip: &mut ZipWriter<StreamWriter<W>>,
    name: String,
    options: SimpleFileOptions,
    fetched: Result<(u64, Fetched), Unfetched>,
    transfer: &Transfer,
    buffer: &mut [u8],
) -> io::Result<Option<Error>> {
    let (size, fetched) = match fetched {
        Ok(fetched) => fetched,
        Err(Unfetched::Locked(message)) => return Err(Error::other(message)),
        Err(Unfetched::Failed(error)) => return Ok(Some(error)),
    };
    match fetched {
        Fetched::Whole(bytes) => {
            zip.start_file(name, options)?;
            zip.write_all(&bytes)?;
            transfer.add_bytes(bytes.len() as u64);
        }
        Fetched::Open(source) => {
            let mut reader = match (*source).into_reader(0, size).await {
                Ok(reader) => reader,
                Err(error) => return Ok(Some(error)),
            };
            // The first bytes are read before the member is started: a file that cannot be
            // read at all is left out, which is not possible once its member has begun.
            let mut read = match reader.read(buffer).await {
                Ok(read) => read,
                Err(error) => return Ok(Some(error)),
            };
            zip.start_file(name, options)?;
            while read > 0 {
                zip.write_all(&buffer[..read])?;
                transfer.add_bytes(read as u64);
                read = reader.read(buffer).await?;
            }
        }
    }
    Ok(None)
}

/// Each item under its own name: a file as it is, a folder with everything inside it.
async fn list_members(
    transport: &dyn RcloneTransport,
    remote: &str,
    items: &[ArchiveItem],
) -> io::Result<Vec<Member>> {
    let listed: Vec<io::Result<Vec<Member>>> = stream::iter(items)
        .map(|item| list_item(transport, remote, item))
        .buffered(PARALLEL)
        .collect()
        .await;
    let mut members = Vec::new();
    for listing in listed {
        members.extend(listing?);
    }
    if members.iter().any(|member| !safe_member_path(&member.name)) {
        return Err(ErrorKind::InvalidData.into());
    }
    Ok(members)
}

async fn list_item(
    transport: &dyn RcloneTransport,
    remote: &str,
    item: &ArchiveItem,
) -> io::Result<Vec<Member>> {
    let base = last_component(&item.path)?;
    if !item.is_dir {
        // A file that cannot be asked about is left out when it is opened.
        let version = file_metadata(transport, remote, &item.path).await.ok();
        return Ok(vec![Member {
            name: base.to_owned(),
            file: Some(Source {
                path: item.path.clone(),
                version,
            }),
        }]);
    }
    let mut members = vec![Member {
        name: base.to_owned(),
        file: None,
    }];
    // A local folder is rclone's fs itself; a remote folder is listed inside the remote.
    let (fs, dir) = if remote.is_empty() {
        (item.path.as_str(), "")
    } else {
        (remote, item.path.trim_end_matches('/'))
    };
    // The modification time stays: it is part of what tells that a file changed while it is read.
    let listing = transport
        .rpc(
            operations::LIST,
            Some(&serde_json::json!({
                "fs": fs, "remote": dir, "_group": READ_GROUP,
                "opt": {"recurse": true, "noMimeType": true},
            })),
        )
        .await
        .map_err(Error::other)?;
    let prefix = if dir.is_empty() {
        String::new()
    } else {
        format!("{dir}/")
    };
    for entry in listing["list"].as_array().ok_or(ErrorKind::InvalidData)? {
        let listed = entry["Path"].as_str().ok_or(ErrorKind::InvalidData)?;
        let inner = listed.strip_prefix(&prefix).ok_or(ErrorKind::InvalidData)?;
        let file = (!entry["IsDir"].as_bool().ok_or(ErrorKind::InvalidData)?).then(|| {
            let path = if remote.is_empty() {
                build_full_path(&item.path, inner)
            } else {
                listed.to_owned()
            };
            // Without a size (rclone lists -1 for one it does not know) the file is asked for.
            Source {
                path,
                version: FileVersion::of(entry),
            }
        });
        members.push(Member {
            name: format!("{base}/{inner}"),
            file,
        });
    }
    Ok(members)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rclone::backend::transport::{BackendError, TransportKind};
    use crate::utils::types::jobs::JobStatus;
    use std::io::Read;

    #[test]
    fn a_member_is_written_with_zip64_sizes_when_it_is_large_or_starts_late() {
        let limit = u32::MAX as u64;
        assert!(!needs_zip64(0, 0));
        assert!(!needs_zip64(limit - 1, limit - 1));
        assert!(needs_zip64(limit, 0));
        assert!(needs_zip64(5 << 30, 0));
        // A small file after more than 4 GiB has a late offset.
        assert!(needs_zip64(3, limit));
        assert!(needs_zip64(0, 6 << 30));
    }

    struct TestTransport(serde_json::Value);

    #[async_trait::async_trait]
    impl RcloneTransport for TestTransport {
        async fn kind(&self) -> TransportKind {
            TransportKind::Librclone
        }

        async fn rpc(
            &self,
            endpoint: &str,
            payload: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, BackendError> {
            let args = payload.unwrap();
            assert_eq!(args["fs"], "drive:");
            match endpoint {
                operations::LIST => {
                    assert_eq!(args["remote"], "folder");
                    assert_eq!(args["opt"]["recurse"], true);
                    Ok(serde_json::json!({"list": self.0}))
                }
                operations::STAT => {
                    let size = match args["remote"].as_str().unwrap() {
                        "folder/zero" => 0,
                        "notes.txt" | "clip.mp4" => 3,
                        _ => 5,
                    };
                    Ok(serde_json::json!({"item": {"IsDir": false, "Size": size}}))
                }
                _ => panic!("unexpected endpoint {endpoint}"),
            }
        }

        async fn read_file(
            &self,
            _: &str,
            path: &str,
            _: u64,
            _: u64,
        ) -> Result<Vec<u8>, BackendError> {
            Ok(if path == "folder/sub/ş #+%.txt" {
                b"alpha".to_vec()
            } else {
                b"abc".to_vec()
            })
        }
    }

    fn app(listing: serde_json::Value) -> AppHandle {
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        app.manage(RcloneState::new(
            Default::default(),
            Arc::new(TestTransport(listing)),
        ));
        app
    }

    fn item(path: &str, is_dir: bool) -> ArchiveItem {
        ArchiveItem {
            path: path.into(),
            is_dir,
        }
    }

    #[tokio::test]
    async fn keeps_each_item_under_its_name_and_lists_a_finished_job() {
        let app = app(serde_json::json!([
            {"Path":"folder/empty","IsDir":true},
            {"Path":"folder/zero","IsDir":false,"Size":0},
            {"Path":"folder/sub/ş #+%.txt","IsDir":false,"Size":5}
        ]));
        let items = vec![item("folder/", true), item("notes.txt", false)];
        let (mut file, left_out) = create_zip(
            &app,
            None,
            "drive:".into(),
            items,
            "files.zip".into(),
            |_| tempfile::tempfile().unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(left_out, None);
        std::io::Seek::rewind(&mut file).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        assert!(archive.by_name("folder/").unwrap().is_dir());
        assert!(archive.by_name("folder/empty/").unwrap().is_dir());
        assert_eq!(archive.by_name("folder/zero").unwrap().size(), 0);
        assert_eq!(archive.by_name("notes.txt").unwrap().size(), 3);
        let mut content = String::new();
        archive
            .by_name("folder/sub/ş #+%.txt")
            .unwrap()
            .read_to_string(&mut content)
            .unwrap();
        assert_eq!(content, "alpha");

        let jobs = app
            .state::<BackendManager>()
            .job_cache_for("Local")
            .get_jobs()
            .await;
        let [job] = jobs.as_slice() else {
            panic!("one job expected, got {}", jobs.len());
        };
        assert_eq!(job.status, JobStatus::Completed);
        let stats = job.stats.as_ref().unwrap();
        assert_eq!(stats["totalBytes"], 8);
        assert_eq!(stats["totalTransfers"], 3);
        assert_eq!(stats["transfers"], 3);
    }

    #[tokio::test]
    async fn unsafe_paths_fail_the_job() {
        for path in ["outside", "folder/../secret", "folder/C:/file"] {
            let app = app(serde_json::json!([{"Path":path,"IsDir":false,"Size":5}]));
            let failed = create_zip(
                &app,
                None,
                "drive:".into(),
                vec![item("folder", true)],
                "folder.zip".into(),
                |_| tempfile::tempfile().unwrap(),
            )
            .await
            .map(drop)
            .unwrap_err();
            assert!(
                failed.to_lowercase().contains("invalid data"),
                "{path}: {failed}"
            );
            let jobs = app
                .state::<BackendManager>()
                .job_cache_for("Local")
                .get_jobs()
                .await;
            assert_eq!(jobs[0].status, JobStatus::Failed, "{path}");
        }
    }

    #[tokio::test]
    async fn a_file_that_cannot_be_read_is_left_out_and_the_rest_is_kept() {
        let app = app(serde_json::json!([
            {"Path":"folder/short","IsDir":false,"Size":5},
            {"Path":"folder/sub/ş #+%.txt","IsDir":false,"Size":5}
        ]));
        let (mut file, left_out) = create_zip(
            &app,
            None,
            "drive:".into(),
            vec![item("folder", true), item("gone.txt", false)],
            "folder.zip".into(),
            |_| tempfile::tempfile().unwrap(),
        )
        .await
        .unwrap();
        let message = left_out.unwrap();
        assert!(message.contains("archiveFilesFailed"), "{message}");
        // The count is of the files the ZIP lacks: both hold fewer bytes than they were listed with.
        assert!(message.contains('2'), "{message}");
        std::io::Seek::rewind(&mut file).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        assert!(archive.by_name("folder/sub/ş #+%.txt").is_ok());
        assert!(archive.by_name("folder/short").is_err());
        assert!(archive.by_name("gone.txt").is_err());

        let jobs = app
            .state::<BackendManager>()
            .job_cache_for("Local")
            .get_jobs()
            .await;
        assert_eq!(jobs[0].status, JobStatus::Failed);
        assert_eq!(jobs[0].stats.as_ref().unwrap()["errors"], 2);
    }

    /// A file of several chunks whose second chunk cannot be read.
    struct BreaksAfterTheFirstChunk;

    #[async_trait::async_trait]
    impl RcloneTransport for BreaksAfterTheFirstChunk {
        async fn kind(&self) -> TransportKind {
            TransportKind::Librclone
        }

        async fn rpc(
            &self,
            endpoint: &str,
            payload: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, BackendError> {
            assert_eq!(endpoint, operations::STAT);
            assert_eq!(payload.unwrap()["remote"], "big.bin");
            Ok(serde_json::json!({"item": {"IsDir": false, "Size": 3 * FILE_CHUNK_SIZE}}))
        }

        async fn read_file(
            &self,
            _: &str,
            _: &str,
            offset: u64,
            count: u64,
        ) -> Result<Vec<u8>, BackendError> {
            if offset > 0 {
                return Err(BackendError::Other("connection reset".into()));
            }
            Ok(vec![1; count as usize])
        }
    }

    #[tokio::test]
    async fn a_file_that_fails_after_its_member_began_fails_the_job() {
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        app.manage(RcloneState::new(
            Default::default(),
            Arc::new(BreaksAfterTheFirstChunk),
        ));
        let failed = create_zip(
            &app,
            None,
            "drive:".into(),
            vec![item("big.bin", false)],
            "big.zip".into(),
            |_| tempfile::tempfile().unwrap(),
        )
        .await
        .map(drop)
        .unwrap_err();
        assert!(failed.contains("connection reset"), "{failed}");
        let jobs = app
            .state::<BackendManager>()
            .job_cache_for("Local")
            .get_jobs()
            .await;
        assert_eq!(jobs[0].status, JobStatus::Failed);
    }

    /// Ten small files; the first one read locks the vault.
    struct LocksOnTheFirstRead {
        access: std::sync::OnceLock<Arc<access::VaultAccess>>,
        reads: std::sync::atomic::AtomicUsize,
    }

    #[async_trait::async_trait]
    impl RcloneTransport for LocksOnTheFirstRead {
        async fn kind(&self) -> TransportKind {
            TransportKind::Librclone
        }

        async fn rpc(
            &self,
            _: &str,
            _: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, BackendError> {
            Ok(serde_json::json!({"item": {"IsDir": false, "Size": 3}}))
        }

        async fn read_file(
            &self,
            _: &str,
            _: &str,
            _: u64,
            _: u64,
        ) -> Result<Vec<u8>, BackendError> {
            self.reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.access.get().unwrap().lock();
            Ok(b"abc".to_vec())
        }
    }

    #[tokio::test]
    async fn after_the_vault_locks_no_further_file_is_asked_for() {
        let directory = tempfile::tempdir().unwrap();
        let transport = Arc::new(LocksOnTheFirstRead {
            access: Default::default(),
            reads: Default::default(),
        });
        let (app, access) =
            access::tests::app_with_transport(directory.path(), Some(transport.clone()));
        transport.access.set(access).ok();
        let revision = access::revision(&app);
        // The files beyond the ones fetched ahead are asked for only after the first is done.
        let items = (0..PARALLEL * 2)
            .map(|n| item(&format!("{n}.txt"), false))
            .collect();
        let failed = create_zip(
            &app,
            revision,
            "drive:".into(),
            items,
            "a.zip".into(),
            |_| tempfile::tempfile().unwrap(),
        )
        .await
        .map(drop)
        .unwrap_err();
        assert!(failed.contains("vault"), "{failed}");
        let reads = transport.reads.load(std::sync::atomic::Ordering::SeqCst);
        assert!(reads <= PARALLEL, "{reads} files were read");
    }

    /// A client that stops reading: the pipe it wrote to is gone.
    #[derive(Debug)]
    struct BrokenPipe;

    impl Write for BrokenPipe {
        fn write(&mut self, _: &[u8]) -> io::Result<usize> {
            Err(ErrorKind::BrokenPipe.into())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn a_failing_target_stops_the_job_instead_of_reading_on() {
        let app = app(serde_json::json!([]));
        let error = create_zip(
            &app,
            None,
            "drive:".into(),
            vec![item("notes.txt", false)],
            "notes.zip".into(),
            |_| BrokenPipe,
        )
        .await
        .unwrap_err();
        assert!(error.to_lowercase().contains("pipe"), "{error}");
        let jobs = app
            .state::<BackendManager>()
            .job_cache_for("Local")
            .get_jobs()
            .await;
        assert_eq!(jobs[0].status, JobStatus::Failed);
    }

    /// A client that has stopped reading: a write waits until the job is stopped.
    #[derive(Debug)]
    struct Stalled(CancellationToken);

    impl Write for Stalled {
        fn write(&mut self, _: &[u8]) -> io::Result<usize> {
            futures::executor::block_on(self.0.cancelled());
            Err(ErrorKind::ConnectionAborted.into())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn stopping_the_job_ends_a_write_that_waits_for_the_client() {
        let app = app(serde_json::json!([]));
        let cache = app.state::<BackendManager>().job_cache_for("Local");
        let stop = async {
            let id = loop {
                if let Some(job) = cache.get_jobs().await.first() {
                    break job.jobid;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            };
            // Let the ZIP reach its first write, which has to wait.
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            cache.cancel_own_job(id).await.unwrap()
        };
        let work = create_zip(
            &app,
            None,
            "drive:".into(),
            vec![item("notes.txt", false)],
            "notes.zip".into(),
            Stalled,
        );
        let (stopped, created) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
            tokio::join!(stop, work)
        })
        .await
        .expect("the stop reached the waiting write");
        assert!(stopped);
        created.unwrap_err();
        assert_eq!(cache.get_jobs().await[0].status, JobStatus::Stopped);
    }

    #[tokio::test]
    async fn a_stored_member_reads_back_like_a_deflated_one() {
        let app = app(serde_json::json!([]));
        let items = vec![item("clip.mp4", false), item("notes.txt", false)];
        let (mut file, _) = create_zip(&app, None, "drive:".into(), items, "a.zip".into(), |_| {
            tempfile::tempfile().unwrap()
        })
        .await
        .unwrap();
        std::io::Seek::rewind(&mut file).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        for (name, method) in [
            ("clip.mp4", CompressionMethod::Stored),
            ("notes.txt", CompressionMethod::Deflated),
        ] {
            let mut member = archive.by_name(name).unwrap();
            assert_eq!(member.compression(), method, "{name}");
            let mut content = String::new();
            member.read_to_string(&mut content).unwrap();
            assert_eq!(content, "abc", "{name}");
        }
    }

    #[test]
    fn media_is_stored_and_text_is_deflated() {
        for name in ["a/clip.MP4", "photo.jpg", "docs/book.EPUB", "x.tar.gz"] {
            assert_eq!(compression(name), CompressionMethod::Stored, "{name}");
        }
        for name in [
            "notes.txt",
            "dir.mp4/readme",
            "data.json",
            "mp4",
            "noextension",
        ] {
            assert_eq!(compression(name), CompressionMethod::Deflated, "{name}");
        }
    }
}
