use super::{ApiResponse, WebServerState};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequest, Request, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
};
use rclone_manager_core::{
    app::dispatch::{bridge_dispatch, is_command},
    context::AppHandle,
    services::settings::{AppSettingsManager, access, schema::CoreSettings},
};
use serde::Deserialize;
use serde_json::Value;
use tower_http::compression::CompressionLayer;

#[derive(Deserialize)]
struct InvokeBody {
    command: String,
    args: Value,
}

/// Only the command answers are compressed: a folder listing is mostly repeated field names and
/// shrinks to a twentieth. File streams and the event stream have routes of their own.
pub fn generate_bridge_router() -> Router<WebServerState> {
    Router::new()
        .route("/invoke", post(invoke))
        .layer(CompressionLayer::new())
}

/// The most MiB a command's request body may hold: the user's setting, read for each request so a
/// change applies at once. Without a readable setting (a locked vault) the default holds.
fn request_limit_mib(app: &AppHandle) -> u64 {
    app.try_state::<AppSettingsManager>()
        .and_then(|manager| manager.get::<u32>("core.api_request_limit_mib").ok())
        .unwrap_or(CoreSettings::default().api_request_limit_mib)
        // A hand-edited 0 must not refuse the request that sets it right again.
        .max(1)
        .into()
}

/// The command and its arguments, up to the setting's limit. `Json` also refuses every other
/// content type: a form on any web page can send one of those here, but not JSON.
async fn read_invoke_body(
    app: &AppHandle,
    mut request: Request,
) -> Result<InvokeBody, (StatusCode, String)> {
    let mib = request_limit_mib(app);
    let limit = usize::try_from(mib.saturating_mul(1024 * 1024)).unwrap_or(usize::MAX);
    DefaultBodyLimit::max(limit).apply(&mut request);
    match Json::from_request(request, &()).await {
        Ok(Json(body)) => Ok(body),
        Err(rejection) if rejection.status() == StatusCode::PAYLOAD_TOO_LARGE => Err((
            rejection.status(),
            rclone_manager_core::localized_error!("backendErrors.request.tooLarge", "limit" => mib),
        )),
        Err(rejection) => Err((rejection.status(), rejection.body_text())),
    }
}

/// Reads that go straight to rclone, which ends its own work when the request is dropped. Reads
/// that run as a job are not among them: the job's end is recorded by the command that waits.
const ENDS_WITH_ITS_CLIENT: &[&str] = &[
    "get_remote_paths",
    "get_stat",
    "get_fs_info",
    "get_disk_usage",
    "check_links",
];

async fn invoke(State(state): State<WebServerState>, request: Request) -> Response {
    let body = match read_invoke_body(&state.app_handle, request).await {
        Ok(body) => body,
        Err((status, message)) => return failure(status, message),
    };
    if matches!(
        body.command.as_str(),
        "prepare_boot_sync" | "reapprove_boot_sync" | "forget_boot_sync"
    ) && (!state.tls || state.basic_auth.is_none())
    {
        return failure(
            StatusCode::FORBIDDEN,
            rclone_manager_core::localized_error!(
                "backendErrors.bootSync.secureConnectionRequired"
            ),
        );
    }
    if !is_command(&body.command) {
        return failure(
            StatusCode::NOT_FOUND,
            format!("Command '{}' not found", body.command),
        );
    }
    let ends_with_client = ENDS_WITH_ITS_CLIENT.contains(&body.command.as_str());
    let command = async move {
        match bridge_dispatch(&state.app_handle, &body.command, body.args).await {
            Ok(result) => Json(ApiResponse::success(result)).into_response(),
            Err(error) => invoke_error(&state.app_handle, &body.command, &error),
        }
    };
    if ends_with_client {
        return command.await;
    }
    // A task of its own: hyper drops this handler when the client disconnects, and a mount
    // or a stop must not be left half done by a page reload.
    crate::utils::spawn(command)
        .await
        .unwrap_or_else(|error| failure(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))
}

/// Plain errors arrive as strings; localized ones as `{key, params}` objects that
/// the frontend decodes from their JSON text.
fn error_message(error: &Value) -> String {
    error
        .as_str()
        .map_or_else(|| error.to_string(), str::to_owned)
}

fn failure(status: StatusCode, message: String) -> Response {
    (status, Json(ApiResponse::<()>::error(message))).into_response()
}

fn invoke_error(app: &AppHandle, command: &str, error: &Value) -> Response {
    let message = error_message(error);
    // A locked interface is an expected answer, not a failure of the command.
    if access::is_locked(app) && !access::allowed_when_locked(command) {
        log::debug!("Invoke command '{command}' refused while locked");
        return failure(StatusCode::LOCKED, message);
    }
    log::error!("Invoke command '{command}' failed: {message}");
    failure(StatusCode::INTERNAL_SERVER_ERROR, message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use serde_json::json;

    async fn body_of(response: Response) -> Value {
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }

    #[tokio::test]
    async fn command_errors_keep_their_translation_payload_in_the_shared_error_shape() {
        let app = AppHandle::default();
        for (error, message) in [
            (json!("remote unavailable"), "remote unavailable"),
            (
                json!({"key": "backendErrors.test", "params": {"remote": "Google Drive:"}}),
                r#"{"key":"backendErrors.test","params":{"remote":"Google Drive:"}}"#,
            ),
        ] {
            let response = invoke_error(&app, "get_disk_usage", &error);
            assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
            assert_eq!(
                body_of(response).await,
                json!({"success": false, "error": message})
            );
        }
    }

    #[test]
    fn the_reads_that_end_with_their_client_exist() {
        for command in ENDS_WITH_ITS_CLIENT {
            assert!(is_command(command), "{command}");
        }
    }

    #[tokio::test]
    async fn unknown_commands_are_not_found() {
        let state = WebServerState::new(
            AppHandle::default(),
            std::sync::Arc::new(rclone_manager_core::services::bridge::EventBridge::new(
                1, None,
            )),
            None,
            false,
        );
        let response = invoke(
            State(state),
            post(Body::from(r#"{"command":"no_such_command","args":{}}"#)),
        )
        .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(body_of(response).await["success"], false);
    }

    #[tokio::test]
    async fn a_body_another_site_can_send_is_refused() {
        let (state, _directory) = state_with_limit(None);
        for content_type in [
            None,
            Some("text/plain"),
            Some("application/x-www-form-urlencoded"),
            Some("multipart/form-data; boundary=x"),
        ] {
            let mut request = post(Body::from(r#"{"command":"no_such_command","args":{}}"#));
            request.headers_mut().remove("content-type");
            if let Some(value) = content_type {
                request
                    .headers_mut()
                    .insert("content-type", value.parse().unwrap());
            }
            let response = invoke(State(state.clone()), request).await;
            assert_eq!(
                response.status(),
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "{content_type:?}"
            );
        }
    }

    fn post(body: Body) -> Request {
        Request::post("/invoke")
            .header("content-type", "application/json")
            .body(body)
            .unwrap()
    }

    /// The same command with `padding` bytes of arguments, sent whole or without a length.
    fn command_of(padding: usize, chunked: bool) -> Request {
        let text = format!(
            r#"{{"command":"no_such_command","args":{{"pad":"{}"}}}}"#,
            "x".repeat(padding)
        );
        if !chunked {
            return post(Body::from(text));
        }
        let parts: Vec<Result<_, std::io::Error>> = text
            .into_bytes()
            .chunks(64 * 1024)
            .map(|chunk| Ok(axum::body::Bytes::copy_from_slice(chunk)))
            .collect();
        post(Body::from_stream(futures::stream::iter(parts)))
    }

    fn state_with_limit(mib: Option<u32>) -> (WebServerState, tempfile::TempDir) {
        let directory = tempfile::tempdir().unwrap();
        let manager = rcman::SettingsManager::builder("request-limit-test", "1")
            .with_config_dir(directory.path())
            .with_schema::<rclone_manager_core::services::settings::schema::AppSettings>()
            .build()
            .unwrap();
        if let Some(mib) = mib {
            manager.set("core.api_request_limit_mib", &mib).unwrap();
        }
        let app = AppHandle::default();
        app.manage(manager);
        let bridge = std::sync::Arc::new(rclone_manager_core::services::bridge::EventBridge::new(
            1, None,
        ));
        (WebServerState::new(app, bridge, None, false), directory)
    }

    #[tokio::test]
    async fn a_command_may_be_as_large_as_the_setting_allows() {
        const MIB: usize = 1024 * 1024;
        // The default is above axum's own 2 MiB; a body of 3 MiB reaches the command.
        let (state, _directory) = state_with_limit(None);
        for chunked in [false, true] {
            let response = invoke(State(state.clone()), command_of(3 * MIB, chunked)).await;
            assert_eq!(
                response.status(),
                StatusCode::NOT_FOUND,
                "chunked: {chunked}"
            );
        }
        // Over the default: refused, whole or without a length, naming the limit.
        for chunked in [false, true] {
            let response = invoke(State(state.clone()), command_of(17 * MIB, chunked)).await;
            assert_eq!(
                response.status(),
                StatusCode::PAYLOAD_TOO_LARGE,
                "chunked: {chunked}"
            );
            let error = body_of(response).await["error"]
                .as_str()
                .unwrap()
                .to_owned();
            assert!(error.contains("backendErrors.request.tooLarge"), "{error}");
            assert!(error.contains(r#""limit":"16""#), "{error}");
        }

        // The user's number applies to the next request, up and down.
        let (state, _directory) = state_with_limit(Some(1));
        for chunked in [false, true] {
            let response = invoke(State(state.clone()), command_of(MIB / 2, chunked)).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            let response = invoke(State(state.clone()), command_of(MIB + 1, chunked)).await;
            assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
        }
        state
            .app_handle
            .state::<AppSettingsManager>()
            .set("core.api_request_limit_mib", &40u32)
            .unwrap();
        let response = invoke(State(state.clone()), command_of(30 * MIB, true)).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn a_request_that_is_not_a_command_is_refused_and_the_default_holds_without_settings() {
        let (state, _directory) = state_with_limit(None);
        for (body, status) in [
            ("", StatusCode::BAD_REQUEST),
            ("not json", StatusCode::BAD_REQUEST),
            (r#"{"command":1}"#, StatusCode::UNPROCESSABLE_ENTITY),
            (r#"{"command":"a"}"#, StatusCode::UNPROCESSABLE_ENTITY),
        ] {
            let response = invoke(State(state.clone()), post(Body::from(body))).await;
            assert_eq!(response.status(), status, "{body:?}");
        }
        // Without settings (an app that has none yet) the default holds.
        let none = WebServerState::new(
            AppHandle::default(),
            std::sync::Arc::new(rclone_manager_core::services::bridge::EventBridge::new(
                1, None,
            )),
            None,
            false,
        );
        assert_eq!(request_limit_mib(&none.app_handle), 16);
    }

    #[tokio::test]
    async fn command_answers_are_compressed_for_clients_that_accept_it() {
        use tower::ServiceExt;
        let state = WebServerState::new(
            AppHandle::default(),
            std::sync::Arc::new(rclone_manager_core::services::bridge::EventBridge::new(
                1, None,
            )),
            None,
            false,
        );
        let request = |encoding: Option<&str>| {
            let mut builder =
                axum::http::Request::post("/invoke").header("content-type", "application/json");
            if let Some(encoding) = encoding {
                builder = builder.header("accept-encoding", encoding);
            }
            builder
                .body(axum::body::Body::from(
                    r#"{"command":"no_such_command_with_a_long_enough_name","args":{}}"#,
                ))
                .unwrap()
        };
        let router = generate_bridge_router().with_state(state);
        let plain = router.clone().oneshot(request(None)).await.unwrap();
        assert!(plain.headers().get("content-encoding").is_none());
        let gzip = router.oneshot(request(Some("gzip"))).await.unwrap();
        assert_eq!(gzip.headers()["content-encoding"], "gzip");
    }

    /// Reads one rclone call; returns its path and the connection to answer it on.
    async fn next_rc_call(
        listener: &tokio::net::TcpListener,
    ) -> (String, tokio::io::BufReader<tokio::net::TcpStream>) {
        use tokio::io::{AsyncBufReadExt, AsyncReadExt};
        let (stream, _) = listener.accept().await.unwrap();
        let mut stream = tokio::io::BufReader::new(stream);
        let mut line = String::new();
        stream.read_line(&mut line).await.unwrap();
        let path = line.split_whitespace().nth(1).unwrap().to_owned();
        let mut length = 0;
        while !line.trim().is_empty() {
            line.clear();
            stream.read_line(&mut line).await.unwrap();
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                length = value.trim().parse().unwrap();
            }
        }
        stream.read_exact(&mut vec![0; length]).await.unwrap();
        (path, stream)
    }

    #[tokio::test]
    async fn a_command_finishes_after_its_client_disconnects() {
        use rclone_manager_core::{
            rclone::backend::{
                BackendManager,
                routing_transport::RoutingTransport,
                types::{Backend, rc_client},
            },
            utils::{constants::LOCAL_BACKEND_NAME, types::state::RcloneState},
        };
        use std::time::Duration;
        use tokio::io::AsyncWriteExt;

        let rclone = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = rclone.local_addr().unwrap().port();
        let (state, _directory) = state_with_limit(None);
        let app = state.app_handle.clone();
        let manager = BackendManager::new();
        manager
            .update(
                LOCAL_BACKEND_NAME,
                Backend::new_remote(LOCAL_BACKEND_NAME, "127.0.0.1", port),
            )
            .await
            .unwrap();
        app.manage(manager);
        app.manage(RcloneState::new(
            rc_client(),
            std::sync::Arc::new(RoutingTransport::new(app.clone())),
        ));

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let router = generate_bridge_router().with_state(state);
        let server = rclone_manager_core::utils::spawn(
            axum_server::from_tcp(listener)
                .unwrap()
                .serve(router.into_make_service()),
        );

        let body =
            r#"{"command":"unmount_remote","args":{"mountPoint":"/mnt/a","remoteName":"drive"}}"#;
        let request = format!(
            "POST /invoke HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
        client.write_all(request.as_bytes()).await.unwrap();

        let (path, mut unmount) = next_rc_call(&rclone).await;
        assert_eq!(path, "/mount/unmount");
        drop(client);
        // The server has to notice the closed connection before rclone answers.
        tokio::time::sleep(Duration::from_millis(200)).await;
        let answer = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
        let _ = unmount.write_all(answer).await;

        let (path, _refresh) = tokio::time::timeout(Duration::from_secs(2), next_rc_call(&rclone))
            .await
            .expect("the command stopped with its client");
        assert_eq!(path, "/mount/listmounts");
        server.abort();
    }
}
