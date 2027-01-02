use std::collections::HashMap;

use crate::context::AppHandle;
use log::{debug, info, warn};
use serde_json::{Value, json};

use crate::rclone::backend::{BackendManager, routing_transport::RoutingTransport, types::Backend};
use crate::rclone::endpoints::serve;
use crate::rclone::state::{
    activity::{Activity, Launch, Resource},
    remote_refresh::refresh,
};
use crate::services::paths::AppPaths;
use crate::utils::app::notification::NotificationEvent;
use crate::utils::app::notification::notify;
use crate::utils::app::notification::{ServeStage, Target};
use crate::utils::logging::log::log_operation;
use crate::utils::types::logs::LogLevel;
use crate::utils::types::origin::Origin;
use crate::utils::types::remotes::OperationType;
use crate::utils::types::remotes::ProfileParams;
use crate::utils::types::starter::{self, Starter};

use super::activity::log_all_ended;
use super::common::{
    CommonConfigParams, OperationContext, drop_global_options, parse_common_config, redact_value,
};

/// Parameters for starting a serve instance
#[derive(Debug, Clone)]
pub struct ServeParams {
    pub backend: Option<Backend>,
    pub remote_name: String,
    pub source: String,
    pub rclone_config: Value,
    pub backend_options: Option<HashMap<String, Value>>,
    pub filter_options: Option<HashMap<String, Value>>,
    pub vfs_options: Option<HashMap<String, Value>>,
    pub runtime_remote_options: Option<HashMap<String, Value>>,
    pub launch: Launch,
    pub serve_type: String,
}

impl ServeParams {
    /// Create `ServeParams` from a profile config and settings
    pub fn from_config(
        remote_name: String,
        config: &Value,
        settings: &Value,
    ) -> Result<Self, String> {
        Ok(Self::from_common(
            remote_name,
            parse_common_config(config, settings)?,
        ))
    }

    pub fn from_common(remote_name: String, common: CommonConfigParams) -> Self {
        let rclone_config = &common.rclone_config;
        let serve_type = rclone_config
            .get("type")
            .or_else(|| rclone_config.get("serveType"))
            .and_then(|v| v.as_str())
            .unwrap_or("http")
            .to_string();

        Self {
            backend: None,
            remote_name,
            source: common.source.into_iter().next().unwrap_or_default(),
            rclone_config: common.rclone_config,
            backend_options: common.backend_options,
            filter_options: common.filter_options,
            vfs_options: common.vfs_options,
            runtime_remote_options: common.runtime_remote_options,
            launch: Launch::default(),
            serve_type,
        }
    }

    pub fn to_rclone_body(&self) -> Result<Value, String> {
        let mut builder = crate::rclone::commands::common::RclonePayloadBuilder::from_rclone_config(
            &self.rclone_config,
        );

        // Pre-process serve options to handle "addr" array issue
        if let Some(Value::Array(arr)) = builder.get("addr")
            && arr.len() == 1
            && arr[0].is_string()
        {
            let single = arr[0].clone();
            builder.insert("addr", single);
        }

        builder
            .insert("fs", self.source.as_str())
            .insert("type", self.serve_type.as_str())
            .with_vfs_options(self.vfs_options.as_ref())
            .with_filter_options(self.filter_options.as_ref())
            .with_backend_options(self.backend_options.as_ref());
        builder.with_runtime_remote_options(self.runtime_remote_options.as_ref())?;
        drop_global_options(builder.as_map_mut());
        Ok(builder.build())
    }
}

/// Response from starting a serve instance
#[derive(Debug, serde::Deserialize, serde::Serialize)]
pub struct ServeStartResponse {
    pub id: String,   // Server ID (e.g., "http-abc123")
    pub addr: String, // Address server is listening on
}

fn notify_serve(
    app: &AppHandle,
    backend: &Backend,
    remote: &str,
    profile: Option<&str>,
    protocol: &str,
    stage: ServeStage,
) {
    let target = Target {
        backend: backend.name.clone(),
        remote: remote.to_owned(),
        profile: profile.map(str::to_owned),
    };
    let protocol = protocol.to_owned();
    notify(
        app,
        NotificationEvent::Serve {
            target,
            protocol,
            stage,
        },
    );
}

pub async fn start_serve(
    app: AppHandle,
    params: ServeParams,
) -> Result<ServeStartResponse, String> {
    if params.remote_name.trim().is_empty() {
        return Err(crate::localized_error!("backendErrors.serve.remoteEmpty"));
    }

    let backend_manager = app.state::<BackendManager>();
    let backend = match &params.backend {
        Some(backend) => backend.clone(),
        None => backend_manager.get_active().await,
    };
    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());

    let serve_type = &params.serve_type;
    let profile = starter::profile_name(params.launch.starter.as_ref()).map(str::to_string);

    let activities = backend_manager.activities_for(&backend.name);
    let starting = Activity::starting(
        OperationType::Serve,
        &params.remote_name,
        params.source.clone(),
        params.launch.clone(),
    );
    // Listed as starting before the running serves are looked at, so two starts at the same moment
    // cannot miss each other.
    let Some(start) = activities.start_once(starting.clone()) else {
        return Err(super::job::profile_already_running(
            &params.remote_name,
            params.launch.starter.as_ref().map(Starter::name),
            OperationType::Serve,
        ));
    };
    // rclone runs a second one of it beside the first when the port is free or picked by rclone.
    if let Some(Resource::Serve { id, addr, .. }) = activities
        .running_same_work(&starting)
        .and_then(|a| a.resource)
    {
        info!("Profile serve {id} already runs at {addr}");
        return Ok(ServeStartResponse { id, addr });
    }

    debug!("🚀 Starting {serve_type} serve for {}", params.remote_name);

    let mut payload = params.to_rclone_body()?;

    // Auto-inject our custom template for web-based protocols if not already specified
    if backend.is_local
        && (serve_type == "http" || serve_type == "webdav")
        && payload.get("template").is_none()
    {
        let app_paths = app.state::<AppPaths>();
        let template_path = app_paths.serve_template_path()?;

        if template_path.exists()
            && let Some(obj) = payload.as_object_mut()
        {
            obj.insert(
                "template".to_string(),
                json!(template_path.to_string_lossy()),
            );
            debug!(
                "🎨 Injected custom serve template: {}",
                template_path.display()
            );
        }
    }

    let log_context = json!({
        "remote_name": params.remote_name,
        "arguments": &payload,
    });

    log_operation(
        &app,
        &backend.name,
        &params.remote_name,
        LogLevel::Info,
        format!("Attempting to start {serve_type} serve"),
        Some(log_context),
    );

    debug!(
        "📦 Serve request payload: {:#?}",
        redact_value(&payload, &app)
    );

    // Call serve/start via the transport
    let response_json = transport
        .rpc(serve::START, Some(&payload))
        .await
        .map_err(|e| {
            let mapped_error =
                crate::rclone::engine::error_mapper::map_or_wrap_serve_error(&e.to_string());
            log_operation(
                &app,
                &backend.name,
                &params.remote_name,
                LogLevel::Error,
                mapped_error.clone(),
                None,
            );
            notify_serve(
                &app,
                &backend,
                &params.remote_name,
                profile.as_deref(),
                serve_type,
                ServeStage::Failed {
                    error: mapped_error.clone(),
                    origin: Origin::of_work(
                        params.launch.origin.as_ref(),
                        params.launch.starter.as_ref(),
                    ),
                },
            );
            mapped_error
        })?;

    // Extract serve details
    let serve_id = response_json
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();

    let addr = response_json
        .get("addr")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();

    let serve_response = ServeStartResponse {
        id: serve_id.clone(),
        addr: addr.clone(),
    };

    log_operation(
        &app,
        &backend.name,
        &params.remote_name,
        LogLevel::Info,
        format!(
            "Serve started with ID {} at {}",
            serve_response.id, serve_response.addr
        ),
        Some(response_json),
    );

    start.running(Resource::Serve {
        id: serve_id,
        addr,
        params: payload,
    });
    activities.save_started(&app, &backend).await;
    info!(
        "✅ Serve {} started: ID={}, Address={}",
        params.remote_name, serve_response.id, serve_response.addr
    );

    notify_serve(
        &app,
        &backend,
        &params.remote_name,
        profile.as_deref(),
        serve_type,
        ServeStage::Started(Origin::of_work(
            params.launch.origin.as_ref(),
            params.launch.starter.as_ref(),
        )),
    );

    Ok(serve_response)
}

/// Stop a specific serve instance by ID
pub async fn stop_serve(
    app: AppHandle,
    server_id: String,
    remote_name: String,
) -> Result<String, String> {
    let backend = app.state::<BackendManager>().get_active().await;
    stop_serve_on_backend(app, backend, server_id, remote_name).await
}

pub(crate) async fn stop_serve_on_backend(
    app: AppHandle,
    backend: Backend,
    server_id: String,
    remote_name: String,
) -> Result<String, String> {
    log_operation(
        &app,
        &backend.name,
        &remote_name,
        LogLevel::Info,
        format!("Attempting to stop serve with ID {server_id}"),
        None,
    );

    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
    let backend_manager = app.state::<BackendManager>();
    let payload = json!({ "id": server_id });

    let activities = backend_manager.activities_for(&backend.name);
    let serve = activities.find(|a| a.serve_id() == Some(server_id.as_str()));
    let _stopping = serve.as_ref().map(|a| activities.stop(&a.id));
    let profile = serve
        .as_ref()
        .and_then(|a| starter::profile_name(a.launch.starter.as_ref()))
        .map(str::to_string);
    let protocol = match serve.as_ref().and_then(|a| a.resource.as_ref()) {
        Some(Resource::Serve { params, .. }) => params["type"].as_str(),
        _ => None,
    }
    .unwrap_or("unknown")
    .to_string();

    let result = transport
        .rpc(serve::STOP, Some(&payload))
        .await
        .map_err(|e| {
            let err_str = e.to_string();
            let error =
                crate::localized_error!("backendErrors.serve.stopFailed", "error" => &err_str);
            log_operation(
                &app,
                &backend.name,
                &remote_name,
                LogLevel::Error,
                error.clone(),
                None,
            );
            notify_serve(
                &app,
                &backend,
                &remote_name,
                profile.as_deref(),
                &protocol,
                ServeStage::StopFailed(error.clone()),
            );
            error
        });

    if let Err(err) = result {
        let _ = refresh(&app, &backend, OperationType::Serve).await;
        return Err(err);
    }

    log_operation(
        &app,
        &backend.name,
        &remote_name,
        LogLevel::Info,
        format!("Successfully stopped serve {server_id}"),
        None,
    );

    let _ = refresh(&app, &backend, OperationType::Serve).await;
    info!("✅ Serve {server_id} stopped successfully");

    notify_serve(
        &app,
        &backend,
        &remote_name,
        profile.as_deref(),
        &protocol,
        ServeStage::Stopped,
    );

    Ok(crate::localized_success!("backendSuccess.serve.stopSuccess", "serverId" => &server_id))
}

/// Stop the serve that `profile_name` started on `remote_name`.
///
/// Profile names repeat across remotes, so the remote is part of the lookup.
pub async fn stop_serve_profile(
    app: AppHandle,
    remote_name: String,
    profile_name: String,
) -> Result<String, String> {
    let backend = app.state::<BackendManager>().get_active().await;
    let server_id = app
        .state::<BackendManager>()
        .activities_for(&backend.name)
        .find_running(OperationType::Serve, |a| {
            a.is_profile(&remote_name, &profile_name)
        })
        .and_then(|a| a.serve_id().map(str::to_owned))
        .ok_or_else(|| {
            crate::localized_error!(
                "backendErrors.serve.profileNotRunning",
                "remote" => remote_name,
                "profile" => profile_name
            )
        })?;
    stop_serve_on_backend(app, backend, server_id, remote_name).await
}

/// Stop all serves on the backend selected when the command starts (the Local one on shutdown).
pub async fn stop_all_serves(app: AppHandle, context: OperationContext) -> Result<String, String> {
    info!("🗑️ Stopping all serves");

    // Only the Local backend is ours to stop when the app quits.
    let backend_manager = app.state::<BackendManager>();
    let backend = if context.is_shutdown() {
        backend_manager.get_local().await
    } else {
        backend_manager.get_active().await
    };
    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
    let before = backend_manager
        .activities_for(&backend.name)
        .running(OperationType::Serve);

    if let Err(e) = transport.rpc(serve::STOPALL, None).await {
        if !context.is_shutdown() {
            // rclone removes server registrations even when Shutdown returns an error.
            let _ = refresh(&app, &backend, OperationType::Serve).await;
            let error = crate::localized_error!("backendErrors.serve.stopFailed", "error" => e);
            log_all_ended(
                &app,
                &backend.name,
                OperationType::Serve,
                before,
                Some(&error),
            );
            return Err(error);
        }
        warn!("Failed to stop all serves during shutdown: {e}");
        return Ok(crate::localized_success!("backendSuccess.serve.stopped"));
    }

    if !context.is_shutdown() {
        let _ = refresh(&app, &backend, OperationType::Serve).await;
        log_all_ended(&app, &backend.name, OperationType::Serve, before, None);
        notify(&app, NotificationEvent::AllServesStopped);
    }

    info!("✅ All serves stopped successfully");

    Ok(crate::localized_success!("backendSuccess.serve.stopped"))
}

/// Start a serve using a named profile
/// Resolves all options (serve, vfs, filter, backend) from cached settings
pub async fn start_serve_profile(
    app: AppHandle,
    params: ProfileParams,
) -> Result<ServeStartResponse, String> {
    let resolved = crate::rclone::commands::common::resolve_profile_settings(
        &app,
        &params.remote_name,
        &params.profile_name,
        OperationType::Serve,
        params.backend_name.as_deref(),
    )
    .await?;

    let mut serve_params = ServeParams::from_common(params.remote_name.clone(), resolved.params);

    // Ensure profile is set from the function parameter, not the config object
    serve_params.backend = Some(resolved.backend);
    serve_params.launch = Launch {
        starter: Some(Starter::profile(params.profile_name.clone())),
        origin: params
            .source
            .or(Some(crate::utils::types::origin::Origin::Dashboard)),
        execute_id: Some(uuid::Uuid::new_v4().to_string()),
    };

    start_serve(app, serve_params).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn a_profile_that_is_served_is_not_served_again() {
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        let common = parse_common_config(&json!({"fs": "drive:"}), &json!({})).unwrap();
        let mut params = ServeParams::from_common("drive".into(), common);
        // Nothing listens there: a request would fail.
        params.backend = Some(Backend::new_remote("NAS", "127.0.0.1", 1));
        params.launch.starter = Some(Starter::profile("share"));
        let activities = app.state::<BackendManager>().activities_for("NAS");
        let resource = Resource::Serve {
            id: "http-1".into(),
            addr: "127.0.0.1:8080".into(),
            params: json!({}),
        };
        let serve = Activity::listed("drive:", resource, params.launch.clone());

        activities.add(serve);
        let served = start_serve(app.clone(), params.clone()).await.unwrap();
        assert_eq!((&*served.id, &*served.addr), ("http-1", "127.0.0.1:8080"));
        assert_eq!(activities.all().len(), 1);

        activities.reconcile(OperationType::Serve, vec![]);
        let _starting = activities.start(Activity::starting(
            OperationType::Serve,
            "drive",
            "drive:",
            params.launch.clone(),
        ));
        let error = start_serve(app.clone(), params.clone()).await.unwrap_err();
        assert!(error.contains("profileAlreadyRunning"), "{error}");
    }

    #[test]
    fn serve_adapter_moves_the_first_source_and_defaults_to_http() {
        let common = parse_common_config(
            &json!({"fs": ["", "drive:旅行 & Arşiv", "drive:second"]}),
            &json!({}),
        )
        .unwrap();
        let source_pointer = common.source[0].as_ptr();
        let params = ServeParams::from_common("drive".into(), common);
        assert_eq!(params.source, "drive:旅行 & Arşiv");
        assert_eq!(params.source.as_ptr(), source_pointer);
        assert_eq!(params.serve_type, "http");
        let body = params.to_rclone_body().unwrap();
        assert_eq!(body["fs"], params.source);
        assert_eq!(body["type"], "http");
    }

    #[test]
    fn serve_adapter_keeps_empty_source_fallback_and_legacy_serve_type() {
        let mut common =
            parse_common_config(&json!({"fs": "drive:", "serveType": "webdav"}), &json!({}))
                .unwrap();
        common.source.clear();
        let params = ServeParams::from_common("drive".into(), common);
        assert!(params.source.is_empty());
        assert_eq!(params.serve_type, "webdav");
    }
    #[test]
    fn test_serve_params_from_config() {
        let config = json!({
            "app": {
                "vfsProfile": "vfs_profile",
                "backendProfile": "backend_profile"
            },
            "rclone": {
                "fs": "my_remote:bucket",
                "serveType": "webdav",
                "addr": ["127.0.0.1:8080"]
            }
        });

        let settings = json!({
            "vfsConfigs": {
                "vfs_profile": {
                    "vfs-cache-mode": "full"
                }
            },
            "backendConfigs": {
                "backend_profile": {
                    "buffer-size": "16M"
                }
            }
        });

        let params = ServeParams::from_config("my_remote".to_string(), &config, &settings).unwrap();
        assert_eq!(params.remote_name, "my_remote");
        assert_eq!(params.source, "my_remote:bucket");
        assert_eq!(params.serve_type, "webdav");
        assert!(params.vfs_options.is_some());
        assert_eq!(
            params.vfs_options.unwrap().get("vfs-cache-mode").unwrap(),
            "full"
        );
    }

    #[test]
    fn test_serve_to_rclone_body() {
        let params = ServeParams {
            backend: None,
            remote_name: "my_remote".to_string(),
            source: "my_remote:bucket".to_string(),
            rclone_config: json!({
                "addr": ["127.0.0.1:8080"],
                "user": "admin"
            }),
            backend_options: Some(HashMap::from([
                ("buffer-size".to_string(), json!("16M")),
                ("BufferSize".to_string(), json!("32M")),
            ])),
            filter_options: Some(HashMap::from([
                ("exclude".to_string(), json!("secret/*")),
                ("ExcludeRule".to_string(), json!(["*.bak"])),
            ])),
            vfs_options: Some(HashMap::from([
                ("vfs-cache-mode".to_string(), json!("full")),
                ("CacheMode".to_string(), json!("off")),
            ])),
            runtime_remote_options: None,
            launch: Launch {
                starter: Some(Starter::profile("serve_profile")),
                ..Launch::default()
            },
            serve_type: "webdav".to_string(),
        };

        let body = params.to_rclone_body().unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("fs").unwrap(), "my_remote:bucket");
        assert_eq!(obj.get("type").unwrap(), "webdav");
        assert_eq!(obj.get("user").unwrap(), "admin");

        // Verify "addr" array unwrapping
        assert_eq!(obj.get("addr").unwrap(), "127.0.0.1:8080");

        // Flat lowercase keys placed directly at root level (normalized)
        assert_eq!(obj.get("vfs_cache_mode").unwrap(), "full");
        assert_eq!(obj.get("exclude").unwrap(), "secret/*");
        assert_eq!(obj.get("buffer_size").unwrap(), "16M");

        // PascalCase nested options placed into their respective blocks
        let vfs_opt = obj.get("vfsOpt").unwrap().as_object().unwrap();
        assert_eq!(vfs_opt.get("CacheMode").unwrap(), "off");

        let filter = obj.get("_filter").unwrap().as_object().unwrap();
        assert_eq!(filter.get("ExcludeRule").unwrap(), &json!(["*.bak"]));

        let config = obj.get("_config").unwrap().as_object().unwrap();
        assert_eq!(config.get("BufferSize").unwrap(), "32M");
    }
}
