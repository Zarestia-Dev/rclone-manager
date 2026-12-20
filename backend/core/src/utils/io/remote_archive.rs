//! Package a directory from the active engine for a browser download.

use super::file_stream::{open_asset, pin_file_transport};
use crate::rclone::{backend::RcloneTransport, endpoints::operations};
use crate::utils::{archive::safe_member_path, json_helpers::build_full_path};
use std::{
    io::{self, Error, ErrorKind, Seek, Write},
    sync::Arc,
};
use tokio::io::AsyncReadExt;
use tokio_util::sync::CancellationToken;
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

/// The anonymous file is removed when the response finishes or is dropped.
pub async fn create_directory_zip(
    transport: Arc<dyn RcloneTransport>,
    remote: String,
    path: String,
) -> io::Result<tokio::fs::File> {
    let transport = pin_file_transport(transport).await.map_err(Error::other)?;
    // Compression and ZIP seeks are synchronous. Stop the worker on disconnect.
    let cancel = CancellationToken::new();
    let _guard = cancel.clone().drop_guard();
    crate::utils::spawn_blocking(move || {
        crate::utils::block_on(cancel.run_until_cancelled(write_zip(transport, &remote, &path)))
            .ok_or(ErrorKind::Interrupted)?
    })
    .await?
    .map(tokio::fs::File::from_std)
}

async fn write_zip(
    transport: Arc<dyn RcloneTransport>,
    remote: &str,
    path: &str,
) -> io::Result<std::fs::File> {
    let (fs, dir) = if remote.is_empty() {
        (path, "")
    } else {
        (remote, path.trim_end_matches('/'))
    };
    let listing = transport
        .rpc(
            operations::LIST,
            Some(&serde_json::json!({
                "fs": fs, "remote": dir,
                "opt": {"recurse": true, "noMimeType": true, "noModTime": true},
            })),
        )
        .await
        .map_err(Error::other)?;
    let entries = listing["list"].as_array().ok_or(ErrorKind::InvalidData)?;
    let prefix = if dir.is_empty() {
        String::new()
    } else {
        format!("{dir}/")
    };
    let mut zip = ZipWriter::new(tempfile::tempfile()?);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut buffer = [0; 64 * 1024];
    for entry in entries {
        let listed = entry["Path"].as_str().ok_or(ErrorKind::InvalidData)?;
        let name = listed
            .strip_prefix(&prefix)
            .filter(|name| safe_member_path(name))
            .ok_or(ErrorKind::InvalidData)?;
        if entry["IsDir"].as_bool().ok_or(ErrorKind::InvalidData)? {
            zip.add_directory(name, options)?;
            continue;
        }
        let full_path = if remote.is_empty() {
            build_full_path(path, name)
        } else {
            listed.to_owned()
        };
        let source = open_asset(transport.clone(), remote, &full_path)
            .await
            .map_err(Error::other)?;
        let size = source.total();
        zip.start_file(name, options.large_file(size >= u32::MAX as u64))?;
        let mut reader = source.into_reader(0, size).await?;
        loop {
            let n = reader.read(&mut buffer).await?;
            if n == 0 {
                break;
            }
            zip.write_all(&buffer[..n])?;
        }
    }
    let mut file = zip.finish()?;
    file.rewind()?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rclone::backend::transport::{BackendError, TransportKind};
    use std::io::Read;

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
                    let size = if args["remote"] == "folder/zero" {
                        0
                    } else {
                        5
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
            _: Option<(u64, Option<u64>)>,
        ) -> Result<Box<dyn tokio::io::AsyncRead + Unpin + Send>, BackendError> {
            let bytes = if path == "folder/sub/ş #+%.txt" {
                "alpha"
            } else {
                "abc"
            };
            Ok(Box::new(std::io::Cursor::new(bytes)))
        }
    }

    #[tokio::test]
    async fn preserves_nested_files_and_empty_entries() {
        let transport = TestTransport(serde_json::json!([
            {"Path":"folder/empty","IsDir":true},
            {"Path":"folder/zero","IsDir":false},
            {"Path":"folder/sub/ş #+%.txt","IsDir":false}
        ]));
        let file = create_directory_zip(Arc::new(transport), "drive:".into(), "folder/".into())
            .await
            .unwrap();
        let mut archive = zip::ZipArchive::new(file.into_std().await).unwrap();
        assert!(archive.by_name("empty/").unwrap().is_dir());
        assert_eq!(archive.by_name("zero").unwrap().size(), 0);
        let mut content = String::new();
        archive
            .by_name("sub/ş #+%.txt")
            .unwrap()
            .read_to_string(&mut content)
            .unwrap();
        assert_eq!(content, "alpha");
    }

    #[tokio::test]
    async fn rejects_unsafe_paths_and_truncated_files() {
        for (path, kind) in [
            ("outside", ErrorKind::InvalidData),
            ("folder/../secret", ErrorKind::InvalidData),
            ("folder/C:/file", ErrorKind::InvalidData),
            ("folder/short", ErrorKind::UnexpectedEof),
        ] {
            let transport = TestTransport(serde_json::json!([{"Path":path,"IsDir":false}]));
            let err = write_zip(Arc::new(transport), "drive:", "folder")
                .await
                .unwrap_err();
            assert_eq!(err.kind(), kind, "{path}");
        }
    }
}
