//! HTTP route composition and frontend fallback.
use axum::{
    Router,
    extract::DefaultBodyLimit,
    middleware::from_fn_with_state,
    routing::{get, post, put},
};
use log::info;
use std::sync::Arc;

use super::auth::{auth_middleware, create_session_handler, delete_session_handler};
use super::handlers;
use super::host::host_middleware;
use super::state::WebServerState;

pub fn build_api_router(state: WebServerState) -> Router {
    let files = Router::new()
        .route("/upload", post(handlers::legacy_upload_handler))
        .route(
            "/upload/sessions",
            post(handlers::create_upload_session)
                .layer(DefaultBodyLimit::max(handlers::MAX_LIST_BYTES)),
        )
        .route(
            "/upload/sessions/{id}",
            get(handlers::upload_session_status).delete(handlers::cancel_upload_session),
        )
        .route(
            "/upload/sessions/{id}/files",
            post(handlers::add_upload_entries)
                .layer(DefaultBodyLimit::max(handlers::MAX_LIST_BYTES)),
        )
        .route(
            "/upload/sessions/{id}/finish",
            post(handlers::finish_upload_session),
        )
        .route(
            "/upload/sessions/{id}/files/{index}",
            put(handlers::upload_chunk),
        )
        .route("/stream", get(handlers::stream_file_handler))
        .route("/stream/archive", post(handlers::stream_archive_handler))
        .route("/stream/remote", get(handlers::stream_remote_file_handler))
        .route("/stream/audio-cover", get(handlers::audio_cover_handler))
        .route_layer(from_fn_with_state(
            state.clone(),
            super::access::file_access_middleware,
        ));
    Router::new()
        .route(
            "/auth/session",
            post(create_session_handler).delete(delete_session_handler),
        )
        .merge(super::commands::generate_bridge_router())
        .route("/events", get(handlers::sse_handler))
        .merge(files)
        .with_state(state.clone())
        .layer(from_fn_with_state(state, auth_middleware))
}

pub(super) fn build_app(state: WebServerState, allowed_hosts: &[String]) -> Router {
    let api_router = build_api_router(state.clone());

    let mut app = Router::new()
        .route("/health", get(handlers::health_handler))
        .nest("/api", api_router)
        .layer(tower_http::trace::TraceLayer::new_for_http());

    #[cfg(not(debug_assertions))]
    {
        // Embedded releases always serve the UI built with this executable.
        info!("Serving embedded frontend");
        app = app.fallback_service(super::frontend::router());
    }

    #[cfg(debug_assertions)]
    match dev_frontend_dir(&state.app_handle) {
        Some(static_path) => {
            info!("📁 Serving static files from: {}", static_path.display());
            app = app.fallback_service(development_router(static_path));
        }
        None => {
            info!("⚠️  No static files found. Build with: npm run build");
            app = app.route("/", get(handlers::root_handler));
        }
    }

    // With a password, a page under another name has no credentials to use; with TLS, the
    // certificate does not match its name.
    if state.basic_auth.is_none() && !state.tls {
        app = app.layer(from_fn_with_state(
            Arc::<[String]>::from(allowed_hosts),
            host_middleware,
        ));
    }
    app
}

/// Port of the Angular development server, which passes `/api` on to this server.
#[cfg(debug_assertions)]
pub(super) fn dev_server_port() -> u16 {
    std::env::var("TAURI_DEV_PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
        .unwrap_or(1420)
}

/// Debug builds read the frontend from disk instead of the embedded copy.
#[cfg(debug_assertions)]
fn dev_frontend_dir(app: &rclone_manager_core::context::AppHandle) -> Option<std::path::PathBuf> {
    [
        app.state::<crate::services::paths::AppPaths>()
            .resource_dir
            .join("browser"),
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../dist/rclone-manager/browser"),
    ]
    .into_iter()
    .find(|path| path.is_dir())
}

/// Disk-backed development builds use the same client-route policy as embedded releases.
#[cfg(debug_assertions)]
fn development_router(path: std::path::PathBuf) -> Router {
    use axum::{
        extract::Request,
        middleware::{Next, from_fn},
    };
    use axum::{http::StatusCode, response::IntoResponse};
    use tower_http::services::{ServeDir, ServeFile};
    let fallback = Router::new()
        .fallback_service(ServeFile::new(path.join("index.html")))
        .layer(from_fn(|request: Request, next: Next| async move {
            let is_route = percent_encoding::percent_decode_str(request.uri().path())
                .decode_utf8()
                .is_ok_and(|path| is_client_route(path.trim_start_matches('/')));
            if !is_route {
                return StatusCode::NOT_FOUND.into_response();
            }
            next.run(request).await
        }));
    Router::new().fallback_service(ServeDir::new(path).fallback(fallback))
}

pub(super) fn is_client_route(path: &str) -> bool {
    !path.split('/').any(|part| part == ".." || part == ".")
        && !path.contains(['\\', '\0'])
        && path != "api"
        && !path.starts_with("api/")
        && path != "assets"
        && !path.starts_with("assets/")
        && !path.rsplit('/').next().unwrap_or("").contains('.')
}

#[cfg(all(test, debug_assertions))]
mod tests {
    use super::*;
    use axum::{
        body::{Body, to_bytes},
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;

    #[test]
    fn client_routes_exclude_api_assets_files_and_traversal() {
        for path in ["", "settings", "nautilus/dropbox"] {
            assert!(is_client_route(path), "{path:?}");
        }
        for path in [
            "api", "api/x", "assets", "assets/x", "main.js", "a/../b", "./a", "a\\b", "a\0b",
        ] {
            assert!(!is_client_route(path), "{path:?}");
        }
    }

    #[tokio::test]
    async fn only_a_server_without_a_password_refuses_unknown_host_names() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().to_owned();
        let app = |password: Option<&str>, tls: bool| {
            let app_handle = rclone_manager_core::context::AppHandle::default();
            app_handle.manage(crate::services::paths::AppPaths {
                config_dir: path.clone(),
                cache_dir: path.clone(),
                logs_dir: path.clone(),
                resource_dir: path.clone(),
            });
            let state = WebServerState::new(
                app_handle,
                Arc::new(crate::services::bridge::EventBridge::new(1, None)),
                password.map(str::to_owned),
                tls,
            );
            build_app(state, &["Files.example".to_owned()])
        };
        for (password, tls, host, expected) in [
            (None, false, "evil.example:8080", StatusCode::FORBIDDEN),
            (None, false, "files.example:8080", StatusCode::OK),
            (None, false, "127.0.0.1:8080", StatusCode::OK),
            (None, true, "evil.example:8080", StatusCode::OK),
            (Some("secret"), false, "evil.example:8080", StatusCode::OK),
        ] {
            let request = Request::get("/health")
                .header("host", host)
                .body(Body::empty())
                .unwrap();
            let response = app(password, tls).oneshot(request).await.unwrap();
            assert_eq!(response.status(), expected, "{password:?} {tls} {host}");
        }
    }

    #[tokio::test]
    async fn development_routes_return_200_without_masking_missing_assets_or_api() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(directory.path().join("index.html"), "<app-root></app-root>").unwrap();
        let app = development_router(directory.path().to_owned());
        for (path, expected) in [
            ("/nautilus/dropbox", StatusCode::OK),
            ("/settings", StatusCode::OK),
            ("/missing.js", StatusCode::NOT_FOUND),
            ("/assets/missing", StatusCode::NOT_FOUND),
            ("/api/missing", StatusCode::NOT_FOUND),
        ] {
            let response = app
                .clone()
                .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), expected, "{path}");
            if expected == StatusCode::OK {
                assert_eq!(
                    to_bytes(response.into_body(), usize::MAX)
                        .await
                        .unwrap()
                        .as_ref(),
                    b"<app-root></app-root>"
                );
            }
        }
    }
}
