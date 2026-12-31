//! File operation handlers (streaming, etc.)

use axum::{
    body::{Body, Bytes},
    extract::{Form, Query, State},
    http::{
        HeaderMap, Method, StatusCode,
        header::{
            self, ACCEPT_RANGES, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE,
            CONTENT_SECURITY_POLICY, CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS,
        },
    },
    response::{IntoResponse, Response},
};

use futures::{SinkExt, Stream, StreamExt};
use serde::Deserialize;
use tokio_util::{io::ReaderStream, task::AbortOnDropHandle};

use super::common::{classify_failure, reject_parent_components};
use crate::utils::io::file_stream::{AssetSource, is_plain_location, open_asset};
use crate::utils::io::http_helpers::{
    content_disposition, ensure_remote_colon, is_active_content, normalize_asset_path,
    resolve_byte_range,
};
use crate::utils::io::remote_archive::{ArchiveItem, create_zip};
use crate::utils::types::state::RcloneState;
use crate::web::state::{AppError, WebServerState};

/// The readers produce 64 KiB chunks; `ReaderStream`'s default of 4 KiB would cut each one
/// into 16 frames.
const BODY_FRAME_SIZE: usize = 64 * 1024;

#[derive(Deserialize)]
pub struct StreamRemoteFileQuery {
    remote: String,
    path: String,
    download: Option<bool>,
}

pub async fn stream_remote_file_handler(
    State(state): State<WebServerState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<StreamRemoteFileQuery>,
) -> Result<Response, AppError> {
    reject_parent_components(&query.path)?;

    // Query extraction has already decoded percent escapes exactly once.
    let remote = ensure_remote_colon(&query.remote);
    let transport = state.app_handle.state::<RcloneState>().transport.clone();
    let source = open_asset(transport, &remote, &query.path)
        .await
        .map_err(classify_failure)?;

    let filename = query.path.split('/').next_back().unwrap_or("file");
    respond(
        source,
        &method,
        &headers,
        filename,
        &query.path,
        query.download.unwrap_or(false),
    )
    .await
}

/// A form, as the page submits it: `name=a.zip&remote=drive:&dir=a/folder&file=a/notes.txt`,
/// the selected folders and files, all of one remote, or local paths without `remote`. A
/// form body, not a query, for a selection of hundreds of files is longer than a proxy takes.
pub async fn stream_archive_handler(
    State(state): State<WebServerState>,
    Form(query): Form<Vec<(String, String)>>,
) -> Result<Response, AppError> {
    let invalid_path = || {
        AppError::BadRequest(rclone_manager_core::localized_error!(
            "backendErrors.file.invalidPath"
        ))
    };
    let mut remote = String::new();
    let mut filename = String::new();
    let mut items = Vec::new();
    for (key, value) in query {
        match key.as_str() {
            "remote" => remote = ensure_remote_colon(&value),
            "name" => filename = value,
            "dir" | "file" => {
                reject_parent_components(&value)?;
                items.push(ArchiveItem {
                    path: value,
                    is_dir: key == "dir",
                });
            }
            _ => {}
        }
    }
    if remote.is_empty() {
        for item in &mut items {
            item.path = normalize_asset_path(std::mem::take(&mut item.path));
        }
    }
    if items.is_empty()
        || filename.is_empty()
        || !items
            .iter()
            .all(|item| is_plain_location(&remote, &item.path))
    {
        return Err(invalid_path());
    }
    // The ZIP is sent while it is written: nothing waits for the whole archive, and no disk
    // holds a copy of it.
    let (sender, chunks) = futures::channel::mpsc::channel(4);
    let app = state.app_handle.clone();
    let name = filename.clone();
    // The job runs on a task of its own: a client that stops reading must not hold back its
    // end, which is what the user's stop waits for. Dropping the body (the client left) aborts it.
    let job = AbortOnDropHandle::new(rclone_manager_core::utils::spawn(async move {
        let revision = rclone_manager_core::services::settings::access::revision(&app);
        create_zip(&app, revision, remote, items, name, |stop| {
            std::io::BufWriter::with_capacity(BODY_FRAME_SIZE, ChannelWriter { sender, stop })
        })
        .await
        .map(drop)
    }));
    // The answer starts at once: the listing of a large folder takes as long as it takes, and a
    // failure ends the body, which the browser shows as a failed download (and the job as failed).
    Ok((
        StatusCode::OK,
        [
            (CONTENT_TYPE, "application/zip".to_owned()),
            (CONTENT_DISPOSITION, content_disposition(true, &filename)),
            (CACHE_CONTROL, "no-store".to_owned()),
            (X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
        ],
        Body::from_stream(zip_body(job, chunks)),
    )
        .into_response())
}

/// Hands what the ZIP writer writes to the response body.
struct ChannelWriter {
    sender: futures::channel::mpsc::Sender<Bytes>,
    /// Cancelled when the user stops the job.
    stop: tokio_util::sync::CancellationToken,
}

impl std::io::Write for ChannelWriter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let chunk = Bytes::copy_from_slice(buf);
        // Waits while the client is behind, which can be for as long as it likes: stopping the
        // job ends the wait, and a client that is gone ends the job. (Not `Interrupted`: that
        // one is tried again.)
        futures::executor::block_on(async {
            tokio::select! {
                () = self.stop.cancelled() => Err(std::io::ErrorKind::ConnectionAborted),
                sent = self.sender.send(chunk) => sent.map_err(|_| std::io::ErrorKind::BrokenPipe),
            }
        })?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// The chunks the ZIP job writes into `chunks`, ending with its error if it fails.
fn zip_body(
    job: AbortOnDropHandle<Result<(), String>>,
    mut chunks: futures::channel::mpsc::Receiver<Bytes>,
) -> impl Stream<Item = Result<Bytes, String>> {
    async_stream::stream! {
        while let Some(chunk) = chunks.next().await {
            yield Ok(chunk);
        }
        // The writer is gone: the ZIP is complete, or the job failed or was stopped.
        match job.await {
            Ok(Ok(())) => {}
            Ok(Err(error)) => yield Err(error),
            Err(error) => yield Err(error.to_string()),
        }
    }
}

#[derive(Deserialize)]
pub struct StreamFileQuery {
    path: String,
    download: Option<bool>,
}

pub async fn stream_file_handler(
    State(state): State<WebServerState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<StreamFileQuery>,
) -> Result<Response, AppError> {
    let path = normalize_asset_path(query.path);
    reject_parent_components(&path)?;

    let transport = state.app_handle.state::<RcloneState>().transport.clone();
    let source = open_asset(transport, "", &path)
        .await
        .map_err(classify_failure)?;

    let filename = std::path::Path::new(&path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    respond(
        source,
        &method,
        &headers,
        filename,
        &path,
        query.download.unwrap_or(false),
    )
    .await
}

/// Answers a GET/HEAD for `source`, honouring a single `Range` header.
async fn respond(
    source: AssetSource,
    method: &Method,
    headers: &HeaderMap,
    filename: &str,
    mime_path: &str,
    download: bool,
) -> Result<Response, AppError> {
    let total = source.total();
    let range_header = (method == Method::GET)
        .then(|| headers.get(header::RANGE).and_then(|v| v.to_str().ok()))
        .flatten();
    let range = match resolve_byte_range(range_header, total) {
        Ok(range) => range,
        Err(_) => {
            return Ok((
                StatusCode::RANGE_NOT_SATISFIABLE,
                [(CONTENT_RANGE, format!("bytes */{total}"))],
            )
                .into_response());
        }
    };
    let (start, length) = range.map_or((0, total), |(start, end)| (start, end - start + 1));
    let reader = source
        .into_reader(start, length)
        .await
        .map_err(AppError::internal)?;
    let mime = mime_guess::from_path(mime_path)
        .first_or_octet_stream()
        .to_string();
    // The API shares the application's origin: script in a shared HTML or SVG
    // file must not run with the user's session when opened directly.
    let sandbox = is_active_content(&mime).then_some([(CONTENT_SECURITY_POLICY, "sandbox")]);
    Ok((
        if range.is_some() {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        },
        [
            (CONTENT_TYPE, mime),
            (CONTENT_LENGTH, length.to_string()),
            (CONTENT_DISPOSITION, content_disposition(download, filename)),
        ],
        [
            (CACHE_CONTROL, "no-store"),
            (ACCEPT_RANGES, "bytes"),
            (X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        sandbox,
        range.map(|(start, end)| [(CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))]),
        Body::from_stream(ReaderStream::with_capacity(reader, BODY_FRAME_SIZE)),
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct MediaTransport;
    #[async_trait::async_trait]
    impl crate::rclone::backend::RcloneTransport for MediaTransport {
        async fn kind(&self) -> crate::rclone::backend::transport::TransportKind {
            crate::rclone::backend::transport::TransportKind::HttpDaemon
        }
        async fn rpc(
            &self,
            endpoint: &str,
            payload: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, crate::rclone::backend::transport::BackendError> {
            let payload = payload.unwrap();
            assert_eq!(payload["fs"], "drive%20:");
            if endpoint == "operations/list" {
                assert_eq!(payload["remote"], "music");
                assert_eq!(payload["opt"]["recurse"], true);
                return Ok(
                    serde_json::json!({"list": [{"Path":"music/şarkı #+%.mp3","IsDir":false}]}),
                );
            }
            assert_eq!(endpoint, "operations/stat");
            assert_eq!(payload["remote"], "music/şarkı #+%.mp3");
            Ok(serde_json::json!({"item": {"Size": 1000, "IsDir": false}}))
        }
        async fn read_file(
            &self,
            _: &str,
            _: &str,
            offset: u64,
            count: u64,
        ) -> Result<Vec<u8>, crate::rclone::backend::transport::BackendError> {
            Ok((offset..offset + count).map(|n| (n % 251) as u8).collect())
        }
    }
    fn media_router() -> axum::Router {
        router_for(std::sync::Arc::new(MediaTransport)).0
    }

    fn router_for(
        transport: std::sync::Arc<dyn crate::rclone::backend::RcloneTransport>,
    ) -> (axum::Router, rclone_manager_core::context::AppHandle) {
        use std::sync::Arc;
        let app = rclone_manager_core::context::AppHandle::default();
        app.manage(RcloneState::new(Default::default(), transport));
        app.manage(rclone_manager_core::rclone::backend::BackendManager::new());
        let mut state = WebServerState::new(
            app.clone(),
            Arc::new(crate::services::bridge::EventBridge::new(8, None)),
            Some("unused".into()),
            false,
        );
        state.sessions = Arc::new(tokio::sync::RwLock::new(std::collections::HashMap::from([
            (
                "media-session".into(),
                std::time::Instant::now() + std::time::Duration::from_secs(60),
            ),
        ])));
        (crate::web::routes::build_api_router(state), app)
    }

    const LARGE_FILE: u64 = 3 * 1024 * 1024;

    /// One file that deflate cannot shrink, larger than the response channel can hold.
    struct LargeFile;
    #[async_trait::async_trait]
    impl crate::rclone::backend::RcloneTransport for LargeFile {
        async fn kind(&self) -> crate::rclone::backend::transport::TransportKind {
            crate::rclone::backend::transport::TransportKind::HttpDaemon
        }
        async fn rpc(
            &self,
            _: &str,
            _: Option<&serde_json::Value>,
        ) -> Result<serde_json::Value, crate::rclone::backend::transport::BackendError> {
            Ok(serde_json::json!({"item": {"Size": LARGE_FILE, "IsDir": false}}))
        }
        async fn read_file(
            &self,
            _: &str,
            _: &str,
            offset: u64,
            count: u64,
        ) -> Result<Vec<u8>, crate::rclone::backend::transport::BackendError> {
            // splitmix64 of the position
            Ok((offset..offset + count)
                .map(|n| {
                    let mut x = n.wrapping_add(0x9E37_79B9_7F4A_7C15);
                    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
                    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
                    (x ^ (x >> 31)) as u8
                })
                .collect())
        }
    }

    /// The form the page submits to download a ZIP.
    fn archive_request(form: &str) -> axum::http::Request<Body> {
        axum::http::Request::builder()
            .method("POST")
            .uri("/stream/archive")
            .header("Cookie", "session=media-session")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(Body::from(form.to_owned()))
            .unwrap()
    }

    fn large_archive_request() -> axum::http::Request<Body> {
        archive_request("remote=drive&name=big.zip&file=big.bin")
    }

    #[tokio::test]
    async fn an_archive_larger_than_the_channel_streams_complete_without_a_length() {
        use tower::ServiceExt;
        let (router, _) = router_for(std::sync::Arc::new(LargeFile));
        let response = router.oneshot(large_archive_request()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert!(!response.headers().contains_key(CONTENT_LENGTH));
        let bytes = axum::body::to_bytes(response.into_body(), 8 << 20)
            .await
            .unwrap();
        // More than the channel (four chunks and one per sender) and the writer's buffer hold.
        assert!(bytes.len() > 6 * BODY_FRAME_SIZE, "{} bytes", bytes.len());
        assert!(bytes.starts_with(b"PK\x03\x04"));
        assert!(bytes[bytes.len() - 22..].starts_with(b"PK\x05\x06"));
    }

    #[tokio::test]
    async fn a_client_that_leaves_stops_the_archive_job() {
        use crate::utils::types::jobs::JobStatus;
        use tower::ServiceExt;
        let (router, app) = router_for(std::sync::Arc::new(LargeFile));
        let response = router.oneshot(large_archive_request()).await.unwrap();
        let mut body = response.into_body().into_data_stream();
        assert!(body.next().await.unwrap().is_ok());
        drop(body);
        let jobs = app
            .state::<rclone_manager_core::rclone::backend::BackendManager>()
            .job_cache_for("Local");
        for _ in 0..100 {
            if let Some(job) = jobs.get_jobs().await.first()
                && job.status != JobStatus::Running
            {
                // The page tells it by this from a job the user stopped.
                assert_eq!(job.status, JobStatus::Stopped);
                assert_eq!(job.error.as_deref(), Some("backendErrors.job.interrupted"));
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("the archive job kept running after the client left");
    }

    #[tokio::test]
    async fn stopping_the_job_ends_an_archive_whose_client_stopped_reading() {
        use crate::utils::types::jobs::JobStatus;
        use tower::ServiceExt;
        let (router, app) = router_for(std::sync::Arc::new(LargeFile));
        let response = router.oneshot(large_archive_request()).await.unwrap();
        let mut body = response.into_body().into_data_stream();
        assert!(body.next().await.unwrap().is_ok());
        let jobs = app
            .state::<rclone_manager_core::rclone::backend::BackendManager>()
            .job_cache_for("Local");
        let id = loop {
            if let Some(job) = jobs.get_jobs().await.first() {
                break job.jobid;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        };
        // The body is not read on: the channel fills up and the ZIP writer waits for it.
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        tokio::time::timeout(
            std::time::Duration::from_secs(10),
            rclone_manager_core::rclone::commands::job::stop_job(app.clone(), id),
        )
        .await
        .expect("the stop reached the waiting write")
        .ok();
        let stopped = &jobs.get_jobs().await[0];
        assert_eq!(stopped.status, JobStatus::Stopped);
        assert_eq!(stopped.error, None);
    }

    #[tokio::test]
    async fn remote_archive_route_returns_a_zip_with_the_given_name() {
        use tower::ServiceExt;

        for (query, name) in [
            ("name=music.zip&dir=music", "music.zip"),
            (
                "name=%C5%9Fark%C4%B1.zip&dir=music&file=music%2F%C5%9Fark%C4%B1%20%23%2B%25.mp3",
                "şarkı.zip",
            ),
        ] {
            let response = media_router()
                .oneshot(archive_request(&format!("remote=drive%2520%3A&{query}")))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{query}");
            assert_eq!(response.headers()[CONTENT_TYPE], "application/zip");
            assert_eq!(
                response.headers()[CONTENT_DISPOSITION],
                content_disposition(true, name).as_str()
            );

            let bytes = axum::body::to_bytes(response.into_body(), 4096)
                .await
                .unwrap();
            assert!(bytes.starts_with(b"PK\x03\x04"));
        }
    }

    #[tokio::test]
    async fn a_selection_longer_than_a_proxy_takes_as_a_query_is_accepted() {
        use tower::ServiceExt;
        let files: String = (0..300)
            .map(|n| format!("&file=music%2Ftrack%20number%20{n}.mp3"))
            .collect();
        assert!(files.len() > 8 * 1024);
        let response = media_router()
            .oneshot(archive_request(&format!(
                "remote=drive%2520%3A&name=a.zip{files}"
            )))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn rejects_invalid_archive_locations_before_listing() {
        use tower::ServiceExt;
        for (query, status) in [
            ("name=a.zip&dir=drive:folder", StatusCode::BAD_REQUEST),
            (
                "name=a.zip&remote=:local:&dir=folder",
                StatusCode::BAD_REQUEST,
            ),
            (
                "name=a.zip&remote=&dir=:local:/folder",
                StatusCode::BAD_REQUEST,
            ),
            ("name=a.zip&file=/tmp/../private", StatusCode::FORBIDDEN),
            ("name=a.zip&remote=drive:", StatusCode::BAD_REQUEST),
            ("remote=drive:&dir=folder", StatusCode::BAD_REQUEST),
        ] {
            let response = media_router()
                .oneshot(archive_request(query))
                .await
                .unwrap();
            assert_eq!(response.status(), status, "{query}");
        }
    }

    #[tokio::test]
    async fn media_routes_refuse_backend_specifications() {
        use tower::ServiceExt;
        const SPEC: &str = "%3Awebdav%2Cbearer_token_command%3D%27touch%20x%27%3A";
        for uri in [
            format!("/stream/remote?remote={SPEC}&path=a.txt"),
            format!("/stream/remote?remote=&path={SPEC}a.txt"),
            format!("/stream/audio-cover?remote={SPEC}&path=a.mp3"),
            format!("/stream/audio-cover?remote=&path={SPEC}a.mp3"),
            format!("/stream?path={SPEC}%2Fa.txt"),
            // Normalizing the path removes this leading slash.
            "/stream?path=%2F%3A%3Alocal%3A%2Fa.txt".to_owned(),
        ] {
            let request = axum::http::Request::get(&uri)
                .header("Cookie", "session=media-session")
                .body(Body::empty())
                .unwrap();
            let response = media_router().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{uri}");
        }
    }

    #[tokio::test]
    async fn authenticated_media_routes_return_matching_headers_and_bytes() {
        use tower::ServiceExt;
        let router = media_router();
        let uri =
            "/stream/remote?remote=drive%2520%3A&path=music%2F%C5%9Fark%C4%B1%20%23%2B%25.mp3";
        for (range, status, start, end) in [
            (None, 200, 0, 999),
            (Some("bytes=0-"), 206, 0, 999),
            (Some("bytes=500-"), 206, 500, 999),
            (Some("bytes=0-1"), 206, 0, 1),
            (Some("bytes=-128"), 206, 872, 999),
            (Some("bytes=990-99999"), 206, 990, 999),
            (Some("bytes=0-1,4-5"), 200, 0, 999),
        ] {
            let mut req = axum::http::Request::builder()
                .uri(uri)
                .header("Cookie", "session=media-session");
            if let Some(range) = range {
                req = req.header(header::RANGE, range);
            }
            let response = router
                .clone()
                .oneshot(req.body(axum::body::Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), status);
            assert_eq!(
                response.headers()[header::CONTENT_LENGTH],
                (end - start + 1).to_string()
            );
            if status == 206 {
                assert_eq!(
                    response.headers()[header::CONTENT_RANGE],
                    format!("bytes {start}-{end}/1000")
                );
            }
            let bytes = axum::body::to_bytes(response.into_body(), 2000)
                .await
                .unwrap();
            assert_eq!(
                bytes.as_ref(),
                (start..=end).map(|n| (n % 251) as u8).collect::<Vec<_>>()
            );
        }
        for (method, cookie, range, status) in [
            ("HEAD", true, "bytes=0-", 200),
            ("GET", true, "bytes=1000-", 416),
            ("GET", false, "bytes=0-", 401),
        ] {
            let mut req = axum::http::Request::builder()
                .method(method)
                .uri(uri)
                .header(header::RANGE, range);
            if cookie {
                req = req.header("Cookie", "session=media-session");
            }
            let response = router
                .clone()
                .oneshot(req.body(axum::body::Body::empty()).unwrap())
                .await
                .unwrap();
            // Axum executes the GET handler for HEAD and discards its body.
            assert_eq!(response.status(), status);
            if status == 416 {
                assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes */1000");
            }
            if method == "HEAD" {
                assert_eq!(response.headers()[header::CONTENT_LENGTH], "1000");
                assert!(!response.headers().contains_key(header::CONTENT_RANGE));
                assert!(
                    axum::body::to_bytes(response.into_body(), 2000)
                        .await
                        .unwrap()
                        .is_empty()
                );
            }
        }
    }

    #[tokio::test]
    async fn streamed_files_cannot_be_sniffed_and_active_content_is_sandboxed() {
        use tower::ServiceExt;
        let dir = tempfile::tempdir().unwrap();
        for (name, sandboxed) in [
            ("page.html", true),
            ("vector.svg", true),
            ("song.mp3", false),
        ] {
            let path = dir.path().join(name);
            std::fs::write(&path, b"<script>alert(1)</script>").unwrap();
            let response = media_router()
                .oneshot(
                    axum::http::Request::builder()
                        .uri(format!(
                            "/stream?path={}",
                            percent_encoding::utf8_percent_encode(
                                path.to_str().unwrap(),
                                percent_encoding::NON_ALPHANUMERIC
                            )
                        ))
                        .header("Cookie", "session=media-session")
                        .body(axum::body::Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), 200, "{name}");
            assert_eq!(response.headers()[X_CONTENT_TYPE_OPTIONS], "nosniff");
            assert_eq!(
                response
                    .headers()
                    .get(CONTENT_SECURITY_POLICY)
                    .map(|value| value.to_str().unwrap()),
                sandboxed.then_some("sandbox"),
                "{name}"
            );
        }
    }

    #[tokio::test]
    async fn parent_components_are_forbidden_not_bad_requests() {
        use tower::ServiceExt;
        let response = media_router()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/stream?path=%2Ftmp%2F..%2Fetc%2Fpasswd")
                    .header("Cookie", "session=media-session")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), 403);
    }

    #[tokio::test]
    async fn local_media_route_supports_suffix_ranges_and_empty_files() {
        use tower::ServiceExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("şarkı #+.mp3");
        std::fs::write(&path, b"0123456789").unwrap();
        let uri = format!(
            "/stream?path={}",
            percent_encoding::utf8_percent_encode(
                path.to_str().unwrap(),
                percent_encoding::NON_ALPHANUMERIC
            )
        );
        let request = || {
            axum::http::Request::builder()
                .uri(&uri)
                .header("Cookie", "session=media-session")
                .header(header::RANGE, "bytes=-3")
                .body(axum::body::Body::empty())
                .unwrap()
        };
        let response = media_router().oneshot(request()).await.unwrap();
        assert_eq!(response.status(), 206);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 7-9/10");
        assert_eq!(
            &axum::body::to_bytes(response.into_body(), 100)
                .await
                .unwrap()[..],
            b"789"
        );
        std::fs::write(&path, b"").unwrap();
        let response = media_router().oneshot(request()).await.unwrap();
        assert_eq!(response.status(), 416);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes */0");
    }
}
