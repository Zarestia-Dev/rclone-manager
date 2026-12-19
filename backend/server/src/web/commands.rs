use super::{ApiResponse, WebServerState};
use axum::{
    Json, Router,
    extract::{Request, State},
    http::{StatusCode, header::CONTENT_LENGTH},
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

/// The command and its arguments. axum's own `Json` takes at most 2 MiB; the body is read here
/// so the limit is the setting's.
async fn read_invoke_body(
    app: &AppHandle,
    request: Request,
) -> Result<InvokeBody, (StatusCode, String)> {
    let mib = request_limit_mib(app);
    let limit = usize::try_from(mib.saturating_mul(1024 * 1024)).unwrap_or(usize::MAX);
    let too_large = || {
        (
            StatusCode::PAYLOAD_TOO_LARGE,
            rclone_manager_core::localized_error!("backendErrors.request.tooLarge", "limit" => mib),
        )
    };
    let declared = request
        .headers()
        .get(CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<usize>().ok());
    if declared.is_some_and(|length| length > limit) {
        return Err(too_large());
    }
    let bytes = axum::body::to_bytes(request.into_body(), limit)
        .await
        .map_err(|error| {
            if error.to_string().contains("length limit exceeded") {
                too_large()
            } else {
                (StatusCode::BAD_REQUEST, error.to_string())
            }
        })?;
    serde_json::from_slice(&bytes).map_err(|error| (StatusCode::BAD_REQUEST, error.to_string()))
}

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
    match bridge_dispatch(&state.app_handle, &body.command, body.args).await {
        Ok(result) => Json(ApiResponse::success(result)).into_response(),
        Err(error) => invoke_error(&state.app_handle, &body.command, &error),
    }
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
    async fn a_request_that_is_not_a_command_is_a_bad_request_and_the_default_holds_without_settings()
     {
        let (state, _directory) = state_with_limit(None);
        for body in ["", "not json", r#"{"command":1}"#, r#"{"command":"a"}"#] {
            let response = invoke(State(state.clone()), post(Body::from(body))).await;
            assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{body:?}");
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
}
