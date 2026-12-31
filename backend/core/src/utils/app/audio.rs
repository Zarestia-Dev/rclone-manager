use std::io::Cursor;
use std::path::Path;
use std::sync::Arc;

use lofty::file::TaggedFile;
use lofty::picture::MimeType;
use lofty::prelude::*;
use lofty::probe::Probe;
use tokio::io::AsyncReadExt;

use crate::rclone::backend::RcloneTransport;
use crate::utils::io::file_stream::open_asset;

/// Result of a picture extraction
pub struct PictureData {
    pub data: Vec<u8>,
    pub mime_type: String,
}

/// How much of an audio file is read for its embedded cover at most.
const MAX_AUDIO_COVER_PROBE_BYTES: u64 = 10 * 1024 * 1024;

static COVER_TASKS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
static COVER_INPUTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

struct CancelProbe(std::sync::Arc<std::sync::atomic::AtomicBool>);
impl Drop for CancelProbe {
    fn drop(&mut self) {
        self.0.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

async fn picture_task(
    work: impl FnOnce(std::sync::Arc<std::sync::atomic::AtomicBool>) -> Option<PictureData>
    + Send
    + 'static,
) -> Option<PictureData> {
    let permit = COVER_TASKS.acquire().await.ok()?;
    let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let _guard = CancelProbe(cancel.clone());
    crate::utils::spawn_blocking(move || {
        let _permit = permit;
        work(cancel)
    })
    .await
    .ok()
    .flatten()
}

pub async fn extract_picture_from_path(path: String) -> Option<PictureData> {
    picture_task(move |cancel| {
        // Opening a FIFO can block before the post-open metadata check runs.
        if !std::fs::metadata(&path).ok()?.is_file() {
            return None;
        }
        let file = std::fs::File::open(&path).ok()?;
        if !file.metadata().ok()?.is_file() {
            return None;
        }
        let extension = Path::new(&path).extension().and_then(|ext| ext.to_str());
        probe_picture(file, extension, cancel)
    })
    .await
}

pub async fn extract_picture_from_bytes(
    data: Vec<u8>,
    extension: Option<String>,
) -> Option<PictureData> {
    picture_task(move |cancel| probe_picture(Cursor::new(data), extension.as_deref(), cancel)).await
}

/// Why a remote cover could not be read, as opposed to the file having none.
#[derive(Debug)]
pub enum RemoteCoverError {
    /// The shared input budget is closed.
    Unavailable,
    /// The transport could not open the file.
    Transport(String),
}

/// Reads the head of a remote audio file and extracts its embedded cover.
/// Unreadable or empty content yields `Ok(None)`, like a file without artwork.
pub async fn extract_remote_cover(
    transport: Arc<dyn RcloneTransport>,
    remote: &str,
    path: &str,
) -> Result<Option<PictureData>, RemoteCoverError> {
    // Acquired before buffering, not after the bytes already occupy RAM.
    let _input = COVER_INPUTS
        .acquire()
        .await
        .map_err(|_| RemoteCoverError::Unavailable)?;
    let source = open_asset(transport, remote, path)
        .await
        .map_err(RemoteCoverError::Transport)?;
    let length = source.total().min(MAX_AUDIO_COVER_PROBE_BYTES);
    let mut reader = source
        .into_reader(0, length)
        .await
        .map_err(|error| RemoteCoverError::Transport(error.to_string()))?;
    let mut bytes = Vec::new();
    if reader.read_to_end(&mut bytes).await.is_err() || bytes.is_empty() {
        return Ok(None);
    }
    let extension = Path::new(path)
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_owned);
    Ok(extract_picture_from_bytes(bytes, extension).await)
}

/// Bound cumulative reads while preserving Seek, including formats with tags
/// at the end of a file. Cancellation is checked at each parser I/O operation.
struct ProbeReader<R> {
    reader: R,
    remaining: u64,
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
}
impl<R> ProbeReader<R> {
    fn check_cancelled(&self) -> std::io::Result<()> {
        if self.cancel.load(std::sync::atomic::Ordering::Relaxed) {
            Err(std::io::Error::new(
                std::io::ErrorKind::ConnectionAborted,
                "Cover probe cancelled",
            ))
        } else {
            Ok(())
        }
    }
}
impl<R: std::io::Read> std::io::Read for ProbeReader<R> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        self.check_cancelled()?;
        if buffer.is_empty() {
            return Ok(0);
        }
        if self.remaining == 0 {
            return Err(std::io::Error::other("Cover probe byte limit exceeded"));
        }
        let length = buffer.len().min(self.remaining as usize);
        let count = self.reader.read(&mut buffer[..length])?;
        self.remaining -= count as u64;
        Ok(count)
    }
}
impl<R: std::io::Seek> std::io::Seek for ProbeReader<R> {
    fn seek(&mut self, position: std::io::SeekFrom) -> std::io::Result<u64> {
        self.check_cancelled()?;
        self.reader.seek(position)
    }
}

fn probe_picture<R: std::io::Read + std::io::Seek>(
    reader: R,
    extension: Option<&str>,
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Option<PictureData> {
    let reader = ProbeReader {
        reader,
        remaining: MAX_AUDIO_COVER_PROBE_BYTES,
        cancel,
    };
    let mut probe = Probe::new(reader);
    if let Some(kind) = extension.and_then(lofty::file::FileType::from_ext) {
        probe = probe.set_file_type(kind);
    } else {
        probe = probe.guess_file_type().ok()?;
    }
    match probe.read() {
        Ok(file) => picture_from_tagged_file(&file),
        Err(error) => {
            log::debug!("Audio cover probe stopped: {error}");
            None
        }
    }
}

fn picture_from_tagged_file(tagged_file: &TaggedFile) -> Option<PictureData> {
    let tag = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag());

    if let Some(tag) = tag
        && let Some(pic) = tag.pictures().first()
    {
        return Some(PictureData {
            data: pic.data().to_vec(),
            // The tag may name any type, also one that runs script (`text/html`). An image
            // whose type is not known still shows: browsers detect its format from the bytes.
            mime_type: match pic.mime_type() {
                None | Some(MimeType::Unknown(_)) => "image/jpeg".to_string(),
                Some(known) => known.to_string(),
            },
        });
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Seek, SeekFrom};
    use std::sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    };

    struct CoverTransport(Result<&'static [u8], ()>);

    #[async_trait::async_trait]
    impl RcloneTransport for CoverTransport {
        async fn kind(&self) -> crate::rclone::backend::transport::TransportKind {
            crate::rclone::backend::transport::TransportKind::HttpDaemon
        }
        async fn rpc(
            &self,
            endpoint: &str,
            _: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, crate::rclone::backend::transport::BackendError> {
            assert_eq!(endpoint, "operations/stat");
            match self.0 {
                Ok(bytes) => Ok(serde_json::json!({"item": {"Size": bytes.len()}})),
                Err(()) => Err(
                    crate::rclone::backend::transport::BackendError::NotConnected("offline".into()),
                ),
            }
        }
        async fn read_file(
            &self,
            _: &str,
            _: &str,
            offset: u64,
            count: u64,
        ) -> Result<Vec<u8>, crate::rclone::backend::transport::BackendError> {
            let bytes = self.0.unwrap();
            assert_eq!((offset, count), (0, bytes.len() as u64));
            Ok(bytes.to_vec())
        }
    }

    #[tokio::test]
    async fn remote_cover_distinguishes_transport_failures_from_missing_artwork() {
        let missing = Arc::new(CoverTransport(Ok(b"not audio")));
        assert!(
            extract_remote_cover(missing, "drive:", "song.mp3")
                .await
                .unwrap()
                .is_none()
        );
        let empty = Arc::new(CoverTransport(Ok(b"")));
        assert!(
            extract_remote_cover(empty, "drive:", "song.mp3")
                .await
                .unwrap()
                .is_none()
        );
        let offline = Arc::new(CoverTransport(Err(())));
        assert!(matches!(
            extract_remote_cover(offline, "drive:", "song.mp3").await,
            Err(RemoteCoverError::Transport(message)) if message.contains("offline")
        ));
    }

    /// The start of an MP3 file whose ID3v2.4 cover declares `mime`.
    fn mp3_with_cover(mime: &str) -> Vec<u8> {
        let picture = [b"\0", mime.as_bytes(), b"\0\x03\0", b"picture"].concat();
        let size = |length: usize| [0, 0, (length >> 7) as u8, (length & 0x7f) as u8];
        let mut frame = [0; 417];
        frame[..3].copy_from_slice(&[0xff, 0xfb, 0x90]);
        [
            b"ID3\x04\0\0".as_slice(),
            &size(picture.len() + 10),
            b"APIC",
            &size(picture.len()),
            b"\0\0",
            &picture,
            &frame.repeat(4),
        ]
        .concat()
    }

    #[tokio::test]
    async fn a_cover_is_always_served_as_an_image() {
        for (declared, served) in [
            ("image/png", "image/png"),
            ("text/html", "image/jpeg"),
            ("image/svg+xml", "image/jpeg"),
        ] {
            let picture = extract_picture_from_bytes(mp3_with_cover(declared), Some("mp3".into()))
                .await
                .unwrap();
            assert_eq!(picture.mime_type, served, "{declared}");
            assert_eq!(picture.data, b"picture");
        }
    }

    #[test]
    fn probe_budget_counts_reads_even_after_seeking() {
        let mut reader = ProbeReader {
            reader: Cursor::new(b"abc"),
            remaining: 3,
            cancel: Arc::new(AtomicBool::new(false)),
        };
        let mut byte = [0];
        reader.read_exact(&mut byte).unwrap();
        reader.seek(SeekFrom::Start(0)).unwrap();
        reader.read_exact(&mut [0; 2]).unwrap();
        assert!(reader.read(&mut byte).is_err());
    }

    #[test]
    fn cancelled_probe_stops_reads_and_seeks() {
        let cancel = Arc::new(AtomicBool::new(false));
        let mut reader = ProbeReader {
            reader: Cursor::new(b"abc"),
            remaining: 3,
            cancel: cancel.clone(),
        };
        let guard = CancelProbe(cancel.clone());
        drop(guard);
        assert!(cancel.load(Ordering::Relaxed));
        assert_eq!(
            reader.read(&mut [0]).unwrap_err().kind(),
            std::io::ErrorKind::ConnectionAborted
        );
        assert!(reader.seek(SeekFrom::Start(0)).is_err());
    }
}
