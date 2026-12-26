use crate::context::AppHandle;
use crate::utils::io::file_stream::{decode_file_chunk, file_chunk_request, file_location};
use async_trait::async_trait;
use futures::StreamExt;
use serde_json::Value;

use crate::rclone::backend::transport::{BackendError, TransportKind};
use crate::rclone::backend::types::Backend;
use crate::rclone::backend::{BackendManager, RcloneTransport};
use crate::utils::types::state::RcloneState;

pub struct RcHttpBackend {
    app: AppHandle,
    backend: Option<Backend>,
}

impl RcHttpBackend {
    pub fn new(app: AppHandle) -> Self {
        Self { app, backend: None }
    }

    pub fn for_backend(&self, backend: Backend) -> Self {
        Self {
            app: self.app.clone(),
            backend: Some(backend),
        }
    }

    async fn get_backend_and_client(&self) -> Result<(Backend, reqwest::Client), BackendError> {
        let backend = match &self.backend {
            Some(backend) => backend.clone(),
            None => {
                self.app
                    .try_state::<BackendManager>()
                    .ok_or_else(|| {
                        BackendError::NotConnected("BackendManager not in state".into())
                    })?
                    .get_active()
                    .await
            }
        };

        let client = self
            .app
            .try_state::<RcloneState>()
            .ok_or_else(|| BackendError::NotConnected("RcloneState not in state".into()))?
            .client
            .clone();

        Ok((backend, client))
    }
}

#[async_trait]
impl RcloneTransport for RcHttpBackend {
    async fn kind(&self) -> TransportKind {
        TransportKind::HttpDaemon
    }

    fn shares_host_filesystem(&self) -> bool {
        self.backend.as_ref().is_none_or(|backend| backend.is_local)
    }

    async fn open_file_stream(
        &self,
        remote: &str,
        path: &str,
        range: (u64, u64),
    ) -> Result<Option<Box<dyn tokio::io::AsyncRead + Unpin + Send>>, BackendError> {
        let (backend, client) = self.get_backend_and_client().await?;
        let header = format!("bytes={}-{}", range.0, range.1);
        // A daemon that cannot serve the range directly is read through operations/getfile.
        let Ok(response) = backend
            .fetch_file_stream_with_range(&client, remote, path, Some(&header))
            .await
        else {
            return Ok(None);
        };
        if !matches_file_range(&response, range) {
            return Ok(None);
        }
        let stream = response
            .bytes_stream()
            .map(|result| result.map_err(std::io::Error::other));
        Ok(Some(Box::new(tokio_util::io::StreamReader::new(stream))))
    }

    async fn rpc(&self, endpoint: &str, payload: Option<&Value>) -> Result<Value, BackendError> {
        let (backend, client) = self.get_backend_and_client().await?;
        let response = backend
            .make_request(&client, reqwest::Method::POST, endpoint, payload, None)
            .await?;
        response
            .json::<Value>()
            .await
            .map_err(|e| BackendError::Other(format!("Failed to parse response: {e}")))
    }

    async fn read_file(
        &self,
        remote: &str,
        path: &str,
        offset: u64,
        count: u64,
    ) -> Result<Vec<u8>, BackendError> {
        let (backend, client) = self.get_backend_and_client().await?;
        // operations/getfile also reaches local paths on a daemon on another machine.
        let (fs, file) = file_location(remote, path);
        let mut payload = file_chunk_request(fs, offset, count);
        payload["remote"] = file.into();
        let response: Value = backend
            .make_request(
                &client,
                reqwest::Method::POST,
                crate::rclone::endpoints::operations::GETFILE,
                Some(&payload),
                None,
            )
            .await?
            .json()
            .await
            .map_err(|e| BackendError::Other(format!("Failed to parse response: {e}")))?;
        decode_file_chunk(&response, count)
    }
}

/// A server may ignore Range and return 200. Never label those bytes as a later
/// file segment: use the offset-aware fallback instead.
fn matches_file_range(response: &reqwest::Response, (start, end): (u64, u64)) -> bool {
    if response.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        return false;
    }
    let Some(value) = response
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
    else {
        return false;
    };
    let Some((bounds, total)) = value.strip_prefix("bytes ").and_then(|v| v.split_once('/')) else {
        return false;
    };
    let Some((actual_start, Some(actual_end))) =
        crate::utils::io::http_helpers::parse_byte_range(&format!("bytes={bounds}"))
    else {
        return false;
    };
    let total = if total == "*" {
        None
    } else {
        let Ok(total) = total.parse::<u64>() else {
            return false;
        };
        if total <= actual_end {
            return false;
        }
        Some(total)
    };
    actual_start == start && actual_end == total.map_or(end, |total| end.min(total - 1))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;
    fn test_transport(port: u16) -> RcHttpBackend {
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        app.manage(RcloneState::new(
            reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(2))
                .build()
                .unwrap(),
            std::sync::Arc::new(RcHttpBackend::new(app.clone())),
        ));
        let backend = Backend::new_remote("test", "127.0.0.1", port);
        let dynamic = RcHttpBackend::new(app);
        dynamic.for_backend(backend)
    }

    #[test]
    fn only_the_app_managed_daemon_shares_the_host_filesystem() {
        let transport = RcHttpBackend::new(AppHandle::default());
        assert!(transport.shares_host_filesystem());
        for (is_local, expected) in [(true, true), (false, false)] {
            let backend = Backend {
                is_local,
                ..Backend::default()
            };
            assert_eq!(
                transport.for_backend(backend).shares_host_filesystem(),
                expected
            );
        }
    }

    #[tokio::test]
    async fn a_daemon_that_cannot_serve_the_range_is_read_through_getfile() {
        use tokio::io::AsyncWriteExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = crate::utils::spawn(async move {
            let mut methods = vec![];
            for _ in 0..3 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = vec![];
                while !request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                    assert_ne!(socket.read_buf(&mut request).await.unwrap(), 0);
                }
                let method = String::from_utf8(request)
                    .unwrap()
                    .split_ascii_whitespace()
                    .next()
                    .unwrap()
                    .to_owned();
                let response: &[u8] = if method == "GET" {
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                } else {
                    b"HTTP/1.1 200 OK\r\nContent-Length: 17\r\nConnection: close\r\n\r\n{\"result\":\"YWJj\"}"
                };
                socket.write_all(response).await.unwrap();
                // Closing a socket with unread bytes (the POST body) resets the connection, and
                // Windows then drops the response the client has not read yet.
                socket.shutdown().await.unwrap();
                socket.read_to_end(&mut vec![]).await.unwrap();
                methods.push(method);
            }
            methods
        });
        let pinned = test_transport(port);
        assert!(
            pinned
                .open_file_stream("drive:", "file", (0, 5))
                .await
                .unwrap()
                .is_none()
        );
        for offset in [0, 3] {
            let bytes = pinned.read_file("drive:", "file", offset, 3).await.unwrap();
            assert_eq!(bytes, b"abc");
        }
        assert_eq!(requests.await.unwrap(), ["GET", "POST", "POST"]);
    }
    fn response(status: u16, range: &str) -> reqwest::Response {
        http::Response::builder()
            .status(status)
            .header("Content-Range", range)
            .body(Vec::<u8>::new())
            .unwrap()
            .into()
    }
    #[test]
    fn validates_upstream_range_before_forwarding_bytes() {
        let range = (100, 199);
        assert!(matches_file_range(
            &response(206, "bytes 100-199/1000"),
            range
        ));
        assert!(!matches_file_range(
            &response(200, "bytes 100-199/1000"),
            range
        ));
        assert!(!matches_file_range(
            &response(206, "bytes 0-99/1000"),
            range
        ));
        assert!(!matches_file_range(
            &response(206, "bytes 100-200/1000"),
            range
        ));
        assert!(!matches_file_range(&response(206, "bytes 100-/*"), range));
        assert!(!matches_file_range(
            &response(206, "bytes 100-90/1000"),
            range
        ));
        assert!(!matches_file_range(&response(404, ""), range));
        assert!(!matches_file_range(
            &response(206, "bytes 100-150/1000"),
            range
        ));
        assert!(!matches_file_range(
            &response(206, "bytes 100-199/199"),
            range
        ));
        assert!(!matches_file_range(
            &response(206, "bytes 100-199/invalid"),
            range
        ));
        assert!(matches_file_range(
            &response(206, "bytes 100-150/151"),
            range
        ));
    }
}
