use std::collections::HashMap;

use crate::context::AppHandle;
use log::{info, warn};
use serde_json::{Value, json};

use crate::{
    rclone::{
        backend::BackendManager,
        queries::list_mounts,
        state::{
            activity::{Activity, Launch, Resource},
            cache::normalize_mount_path,
            remote_refresh::refresh,
        },
    },
    utils::{
        app::notification::{MountStage, NotificationEvent, Target, notify},
        logging::log::log_operation,
        types::{
            logs::LogLevel,
            origin::Origin,
            remotes::{OperationType, ProfileParams},
            starter::{self, Starter},
        },
    },
};

use crate::rclone::backend::{routing_transport::RoutingTransport, types::Backend};

use super::activity::log_all_ended;
use super::common::{
    CommonConfigParams, OperationContext, backend_os, drop_global_options, parse_common_config,
};

/// Parameters for mounting a remote filesystem
#[derive(Debug, Clone)]
pub struct MountParams {
    pub backend: Option<Backend>,
    pub remote_name: String,
    pub source: String,
    pub mount_point: String,
    pub mount_type: String,
    pub rclone_config: Value,
    pub vfs_options: Option<HashMap<String, Value>>,
    pub filter_options: Option<HashMap<String, Value>>,
    pub backend_options: Option<HashMap<String, Value>>,
    pub runtime_remote_options: Option<HashMap<String, Value>>,
    pub launch: Launch,
    pub no_cache: Option<bool>,
}

impl MountParams {
    pub fn from_config(
        remote_name: String,
        config: &Value,
        settings: &Value,
    ) -> Result<Self, String> {
        Self::from_common(remote_name, parse_common_config(config, settings)?)
    }

    pub fn from_common(remote_name: String, common: CommonConfigParams) -> Result<Self, String> {
        let rclone_config = &common.rclone_config;
        let mount_type = rclone_config
            .get("mountType")
            .and_then(|v| v.as_str())
            .unwrap_or("mount")
            .to_string();

        #[cfg(not(target_os = "android"))]
        let mount_point = common.dest;

        #[cfg(target_os = "android")]
        let mount_point = if mount_type == "saf" {
            format!("saf://{remote_name}")
        } else {
            common.dest
        };

        if mount_point.is_empty() {
            return Err(
                crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => "Missing mountPoint"),
            );
        }

        Ok(Self {
            backend: None,
            remote_name,
            source: common.source.into_iter().next().unwrap_or_default(),
            mount_point,
            mount_type,
            rclone_config: common.rclone_config,
            vfs_options: common.vfs_options,
            filter_options: common.filter_options,
            backend_options: common.backend_options,
            runtime_remote_options: common.runtime_remote_options,
            launch: Launch::default(),
            no_cache: None,
        })
    }

    pub(crate) async fn normalize_windows_mount_point(
        &mut self,
        app: &AppHandle,
        backend: &Backend,
    ) {
        // Rclone only trims `X:\` to a drive; it takes `X:/` for a directory on Windows.
        if !matches!(self.mount_point.as_bytes(), [letter, b':', b'/'] if letter.is_ascii_alphabetic())
        {
            return;
        }
        match backend_os(app, backend).await {
            Ok(os) if os == "windows" => {
                self.mount_point.pop();
            }
            Ok(_) => {}
            Err(error) => warn!(
                "Cannot tell whether backend '{}' is Windows, mount point '{}' is left as saved: {error}",
                backend.name, self.mount_point
            ),
        }
    }

    pub fn to_rclone_body(&self) -> Result<Value, String> {
        let mut builder = crate::rclone::commands::common::RclonePayloadBuilder::from_rclone_config(
            &self.rclone_config,
        );
        builder
            .insert("fs", self.source.as_str())
            .insert("mountPoint", self.mount_point.as_str())
            .with_vfs_options(self.vfs_options.as_ref())
            .with_filter_options(self.filter_options.as_ref())
            .with_backend_options(self.backend_options.as_ref());
        builder.with_runtime_remote_options(self.runtime_remote_options.as_ref())?;
        drop_global_options(builder.as_map_mut());
        Ok(builder.build())
    }
}

fn notify_mount(
    app: &AppHandle,
    backend: &str,
    remote: &str,
    profile: Option<&str>,
    stage: MountStage,
) {
    let target = Target {
        backend: backend.to_owned(),
        remote: remote.to_owned(),
        profile: profile.map(str::to_owned),
    };
    notify(app, NotificationEvent::Mount(target, stage));
}

/// Mount a remote filesystem (not exposed as Tauri command - use `mount_remote_profile`)
pub async fn mount_remote(app: AppHandle, mut params: MountParams) -> Result<String, String> {
    let backend_manager = app.state::<BackendManager>();
    let backend = match &params.backend {
        Some(backend) => backend.clone(),
        None => backend_manager.get_active().await,
    };
    params.normalize_windows_mount_point(&app, &backend).await;
    let activities = backend_manager.activities_for(&backend.name);
    let mut resource = Resource::Mount {
        mount_point: params.mount_point.clone(),
        // rclone reports the start time once it is mounted.
        mounted_on: None,
        // Only a type the user chose is sent; otherwise rclone picks one and does not say which.
        mount_type: params
            .rclone_config
            .get("mountType")
            .and_then(Value::as_str)
            .map(str::to_owned),
    };
    let starting = Activity {
        resource: Some(resource.clone()),
        ..Activity::starting(
            OperationType::Mount,
            &params.remote_name,
            params.source.clone(),
            params.launch.clone(),
        )
    };
    let profile = starter::profile_name(params.launch.starter.as_ref()).map(str::to_string);
    // Listed as starting before the running mounts are looked at, so two starts at the same moment
    // cannot miss each other.
    let Some(start) = activities.start_once(starting.clone()) else {
        return Err(super::job::profile_already_running(
            &params.remote_name,
            params.launch.starter.as_ref().map(Starter::name),
            OperationType::Mount,
        ));
    };
    // A start on app launch or on a schedule finds the mount of a remote rclone still there.
    if let Some(mount_point) = activities
        .running_same_work(&starting)
        .and_then(|a| a.mount_point().map(str::to_owned))
    {
        info!("Profile mount at {mount_point} already runs");
        return Ok(mount_point);
    }

    #[cfg(target_os = "android")]
    if params.mount_type == "saf" {
        let payload = params.to_rclone_body()?;
        let mount_point = params.mount_point.clone();

        log_operation(
            &app,
            &backend.name,
            &params.remote_name,
            LogLevel::Info,
            format!(
                "Attempting to mount SAF at {mount_point} (type: {})",
                params.mount_type
            ),
            Some(json!({
                "mount_point": &mount_point,
                "remote_name": &params.remote_name,
                "mount_type": &params.mount_type,
                "payload": &payload,
            })),
        );

        let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
        if let Err(e) = transport.rpc("vfs/stream/mount", Some(&payload)).await {
            let error_msg = format!("Failed to initialize SAF VFS stream: {e}");
            log_operation(
                &app,
                &backend.name,
                &params.remote_name,
                LogLevel::Error,
                error_msg.clone(),
                None,
            );
            return Err(error_msg);
        }

        if let Resource::Mount { mounted_on, .. } = &mut resource {
            *mounted_on = Some(chrono::Utc::now());
        }
        start.running(resource);

        notify_mount(
            &app,
            &backend.name,
            &params.remote_name,
            profile.as_deref(),
            MountStage::Mounted {
                mount_point: mount_point.clone(),
                origin: Origin::of_work(
                    params.launch.origin.as_ref(),
                    params.launch.starter.as_ref(),
                ),
            },
        );

        return Ok(mount_point);
    }

    if let Some(existing) = activities.find_running(OperationType::Mount, |a| {
        a.mount_point()
            .is_some_and(|p| normalize_mount_path(p) == normalize_mount_path(&params.mount_point))
    }) {
        let error_msg = crate::localized_error!(
            "backendErrors.mount.alreadyInUse",
            "mountPoint" => &params.mount_point,
            "remote" => &existing.fs
        );
        log_operation(
            &app,
            &backend.name,
            &params.remote_name,
            LogLevel::Error,
            error_msg.clone(),
            None,
        );
        return Err(error_msg);
    }

    let payload = params.to_rclone_body()?;

    let log_context = json!({
        "mount_point": params.mount_point,
        "remote_name": params.remote_name,
        "mount_type": params.mount_type,
        "arguments": &payload,
    });

    log_operation(
        &app,
        &backend.name,
        &params.remote_name,
        LogLevel::Info,
        format!("Attempting to mount at {}", params.mount_point),
        Some(log_context),
    );

    // Create job metadata
    let metadata = super::job::JobMetadata::new(
        params.remote_name.clone(),
        crate::utils::types::jobs::JobType::Mount,
        vec![params.source.clone()],
        params.mount_point.clone(),
    )
    .with_starter(params.launch.starter.clone())
    .with_origin(params.launch.origin.clone())
    .with_no_cache(params.no_cache.unwrap_or(false))
    .with_execute_id(params.launch.execute_id.clone());

    // Submit as a job and wait for completion for mount operations.
    let submission = super::job::submit_job_with_options(
        app.clone(),
        crate::rclone::endpoints::mount::MOUNT,
        payload,
        metadata,
        super::job::SubmitJobOptions {
            wait_for_completion: true,
            backend: Some(backend.clone()),
        },
    )
    .await?;
    // Automatic, UNC and relative targets can resolve to a different path at mount time.
    let mount_point = submission
        .output
        .as_ref()
        .and_then(|output| output.get("mountPoint"))
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())
        .unwrap_or(&params.mount_point)
        .to_owned();

    if let Resource::Mount {
        mount_point: point, ..
    } = &mut resource
    {
        point.clone_from(&mount_point);
    }
    start.running(resource);
    let _ = refresh(&app, &backend, OperationType::Mount).await;

    notify_mount(
        &app,
        &backend.name,
        &params.remote_name,
        profile.as_deref(),
        MountStage::Mounted {
            mount_point: mount_point.clone(),
            origin: Origin::of_work(
                params.launch.origin.as_ref(),
                params.launch.starter.as_ref(),
            ),
        },
    );

    Ok(mount_point)
}

/// Unmount a remote filesystem
pub async fn unmount_remote(
    app: AppHandle,
    mount_point: String,
    remote_name: String,
) -> Result<String, String> {
    let backend = app.state::<BackendManager>().get_active().await;
    unmount_remote_on_backend(app, backend, mount_point, remote_name).await
}

/// Unmount the mount that `profile_name` started on `remote_name`.
pub async fn unmount_remote_profile(
    app: AppHandle,
    remote_name: String,
    profile_name: String,
) -> Result<String, String> {
    let backend = app.state::<BackendManager>().get_active().await;
    let mount_point = app
        .state::<BackendManager>()
        .activities_for(&backend.name)
        .find_running(OperationType::Mount, |a| {
            a.is_profile(&remote_name, &profile_name)
        })
        .and_then(|a| a.mount_point().map(str::to_owned))
        .ok_or_else(|| {
            crate::localized_error!(
                "backendErrors.mount.profileNotMounted",
                "remote" => remote_name,
                "profile" => profile_name
            )
        })?;
    unmount_remote_on_backend(app, backend, mount_point, remote_name).await
}

pub(crate) async fn unmount_remote_on_backend(
    app: AppHandle,
    backend: Backend,
    mount_point: String,
    remote_name: String,
) -> Result<String, String> {
    let backend_manager = app.state::<BackendManager>();

    if mount_point.trim().is_empty() {
        let error_msg = crate::localized_error!("backendErrors.mount.pointEmpty");
        log_operation(
            &app,
            &backend.name,
            &remote_name,
            LogLevel::Error,
            format!("Failed to unmount: {error_msg}"),
            None,
        );
        notify_mount(
            &app,
            &backend.name,
            &remote_name,
            None,
            MountStage::UnmountFailed(error_msg.clone()),
        );
        return Err(error_msg);
    }

    let activities = backend_manager.activities_for(&backend.name);
    let point = normalize_mount_path(&mount_point);
    let mounted = activities.find_running(OperationType::Mount, |a| {
        a.mount_point()
            .is_some_and(|p| normalize_mount_path(p) == point)
    });
    // rclone finds a mount only by the spelling it was mounted under.
    let mount_point = mounted
        .as_ref()
        .and_then(Activity::mount_point)
        .map_or(mount_point, str::to_owned);
    let _stopping = mounted.as_ref().map(|a| activities.stop(&a.id));
    let profile = mounted
        .as_ref()
        .and_then(|a| starter::profile_name(a.launch.starter.as_ref()))
        .filter(|name| !name.trim().is_empty())
        .map(str::to_string);

    log_operation(
        &app,
        &backend.name,
        &remote_name,
        LogLevel::Info,
        format!("Attempting to unmount {mount_point}"),
        None,
    );

    #[cfg(target_os = "android")]
    if mount_point.starts_with("saf://") {
        let fs_name = mounted.as_ref().map(|m| m.fs.clone()).unwrap_or_else(|| {
            if remote_name.ends_with(':') {
                remote_name.clone()
            } else {
                format!("{remote_name}:")
            }
        });

        let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
        if let Err(error) = transport
            .rpc("vfs/stream/unmount", Some(&json!({ "fs": fs_name })))
            .await
        {
            let error_msg = crate::localized_error!(
                "backendErrors.request.failed",
                "error" => &error
            );
            log_operation(
                &app,
                &backend.name,
                &remote_name,
                LogLevel::Error,
                format!("Failed to unmount {mount_point}: {error_msg}"),
                None,
            );
            notify_mount(
                &app,
                &backend.name,
                &remote_name,
                profile.as_deref(),
                MountStage::UnmountFailed(error_msg.clone()),
            );
            return Err(error_msg);
        }

        let mut left = activities.running(OperationType::Mount);
        left.retain(|a| {
            a.mount_point() != Some(mount_point.as_str()) && a.fs != remote_name && a.fs != fs_name
        });
        activities.reconcile(OperationType::Mount, left);

        log_operation(
            &app,
            &backend.name,
            &remote_name,
            LogLevel::Info,
            format!("Successfully unmounted {mount_point}"),
            None,
        );
        notify_mount(
            &app,
            &backend.name,
            &remote_name,
            profile.as_deref(),
            MountStage::Unmounted,
        );

        let _ = refresh(&app, &backend, OperationType::Mount).await;

        return Ok(crate::localized_success!(
            "backendSuccess.mount.unmounted",
            "mountPoint" => &mount_point
        ));
    }

    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
    let payload = json!({ "mountPoint": mount_point });

    if let Err(e) = transport
        .rpc(crate::rclone::endpoints::mount::UNMOUNT, Some(&payload))
        .await
    {
        let raw_err = e.to_string();
        let error_msg = crate::rclone::engine::error_mapper::map_rclone_error(&raw_err)
            .unwrap_or_else(
                || crate::localized_error!("backendErrors.request.failed", "error" => &raw_err),
            );

        log_operation(
            &app,
            &backend.name,
            &remote_name,
            LogLevel::Error,
            format!("Failed to unmount {mount_point}: {error_msg}"),
            None,
        );
        notify_mount(
            &app,
            &backend.name,
            &remote_name,
            profile.as_deref(),
            MountStage::UnmountFailed(error_msg.clone()),
        );
        let _ = refresh(&app, &backend, OperationType::Mount).await;
        return Err(error_msg);
    }

    log_operation(
        &app,
        &backend.name,
        &remote_name,
        LogLevel::Info,
        format!("Successfully unmounted {mount_point}"),
        None,
    );

    notify_mount(
        &app,
        &backend.name,
        &remote_name,
        profile.as_deref(),
        MountStage::Unmounted,
    );

    let _ = refresh(&app, &backend, OperationType::Mount).await;

    Ok(crate::localized_success!(
        "backendSuccess.mount.unmounted",
        "mountPoint" => &mount_point
    ))
}

/// Unmount all remotes
pub async fn unmount_all_remotes(
    app: AppHandle,
    context: OperationContext,
) -> Result<String, String> {
    let backend_manager = app.state::<BackendManager>();
    // Only the Local backend is ours to unmount when the app quits.
    let backend = if context.is_shutdown() {
        backend_manager.get_local().await
    } else {
        backend_manager.get_active().await
    };
    #[cfg(target_os = "android")]
    if backend.is_local {
        info!("🗑️ Unmounting all SAF remotes");
        let activities = backend_manager.activities_for(&backend.name);
        let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
        let before = activities.running(OperationType::Mount);
        for m in &before {
            let _ = transport
                .rpc("vfs/stream/unmount", Some(&json!({ "fs": &m.fs })))
                .await;
        }
        activities.reconcile(OperationType::Mount, vec![]);
        crate::rclone::backend::saf_bridge::notify_roots_changed();
        if !context.is_shutdown() {
            let _ = refresh(&app, &backend, OperationType::Mount).await;
            log_all_ended(&app, &backend.name, OperationType::Mount, before, None);
        }
        notify(&app, NotificationEvent::AllUnmounted);
        return Ok(crate::localized_success!(
            "backendSuccess.mount.allUnmounted"
        ));
    }

    {
        let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
        info!("🗑️ Unmounting all remotes");
        let before = backend_manager
            .activities_for(&backend.name)
            .running(OperationType::Mount);

        let mut result = transport
            .rpc(crate::rclone::endpoints::mount::UNMOUNTALL, None)
            .await
            .map(drop);
        // rclone stops at the first mount it cannot unmount: the others are still there.
        if result.is_err()
            && let Ok(left) = list_mounts(&app, &backend).await
        {
            result = Ok(());
            for mount in left {
                let request = json!({ "mountPoint": mount.mount_point() });
                if let Err(error) = transport
                    .rpc(crate::rclone::endpoints::mount::UNMOUNT, Some(&request))
                    .await
                {
                    result = Err(error);
                }
            }
        }
        if !context.is_shutdown() {
            let _ = refresh(&app, &backend, OperationType::Mount).await;
        }
        if let Err(error) = result {
            let raw = error.to_string();
            let error_msg = crate::rclone::engine::error_mapper::map_rclone_error(&raw)
                .unwrap_or_else(
                    || crate::localized_error!("backendErrors.request.failed", "error" => raw),
                );
            log::error!("Failed to unmount all remotes: {error_msg}");
            if !context.is_shutdown() {
                log_all_ended(
                    &app,
                    &backend.name,
                    OperationType::Mount,
                    before,
                    Some(&error_msg),
                );
            }
            return Err(error_msg);
        }

        if !context.is_shutdown() {
            log_all_ended(&app, &backend.name, OperationType::Mount, before, None);
            notify(&app, NotificationEvent::AllUnmounted);
        }

        info!("✅ All remotes unmounted successfully");

        Ok(crate::localized_success!(
            "backendSuccess.mount.allUnmounted"
        ))
    }
}

/// Mount a remote using a named profile
/// Resolves all options (mount, vfs, filter, backend) from cached settings
pub async fn mount_remote_profile(app: AppHandle, params: ProfileParams) -> Result<(), String> {
    let resolved = match crate::rclone::commands::common::resolve_profile_settings(
        &app,
        &params.remote_name,
        &params.profile_name,
        OperationType::Mount,
        params.backend_name.as_deref(),
    )
    .await
    {
        Ok(v) => v,
        Err(e) => {
            notify_mount(
                &app,
                &app.state::<BackendManager>().get_active_name().await,
                &params.remote_name,
                Some(&params.profile_name),
                MountStage::Failed {
                    error: e.clone(),
                    origin: params.source.clone().unwrap_or(Origin::Dashboard),
                },
            );
            return Err(e);
        }
    };

    let mut mount_params =
        match MountParams::from_common(params.remote_name.clone(), resolved.params) {
            Ok(p) => p,
            Err(error_msg) => {
                notify_mount(
                    &app,
                    &resolved.backend.name,
                    &params.remote_name,
                    Some(&params.profile_name),
                    MountStage::Failed {
                        error: error_msg.clone(),
                        origin: params.source.clone().unwrap_or(Origin::Dashboard),
                    },
                );
                return Err(error_msg);
            }
        };

    // Ensure profile is set from the function parameter, not the config object
    mount_params.backend = Some(resolved.backend);
    mount_params.launch = Launch {
        starter: Some(Starter::profile(params.profile_name.clone())),
        origin: params
            .source
            .or(Some(crate::utils::types::origin::Origin::Dashboard)),
        execute_id: Some(uuid::Uuid::new_v4().to_string()),
    };
    mount_params.no_cache = params.no_cache;

    mount_remote(app, mount_params).await.map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rclone::backend::runtime::RuntimeInfo;
    use crate::rclone::state::activity::ActivityState;
    use serde_json::json;

    #[tokio::test]
    async fn saved_drive_root_is_normalized_for_the_windows_backend_only() {
        let app = AppHandle::default();
        let manager = BackendManager::new();
        let windows = Backend::new_remote("Windows", "127.0.0.1", 51900);
        let linux = Backend::new_remote("Linux", "127.0.0.1", 51901);
        for (backend, os) in [(&windows, "windows"), (&linux, "linux")] {
            manager
                .set_runtime_info(
                    &backend.name,
                    RuntimeInfo {
                        os: Some(os.into()),
                        ..Default::default()
                    },
                )
                .await;
        }
        app.manage(manager);

        for (backend, saved, expected) in [
            (&windows, "X:/", "X:"),
            (&windows, "x:/", "x:"),
            (&windows, "X:", "X:"),
            (&windows, "X:\\", "X:\\"),
            (&windows, "X:/folder", "X:/folder"),
            (&windows, "X", "X"),
            (&windows, "*", "*"),
            (&windows, "1:/", "1:/"),
            (&linux, "X:/", "X:/"),
        ] {
            let config = json!({"rclone": {"fs": "drive:", "mountPoint": saved}});
            let mut params = MountParams::from_config("drive".into(), &config, &json!({})).unwrap();
            params.normalize_windows_mount_point(&app, backend).await;
            assert_eq!(params.mount_point, expected);
            assert_eq!(params.to_rclone_body().unwrap()["mountPoint"], expected);
            assert_eq!(config["rclone"]["mountPoint"], saved);
        }
    }

    /// Answers one request per `(endpoint, response)` in order, checks the path and returns the
    /// bodies. A response with an `error` is a failure.
    async fn serve_rc_calls(
        listener: tokio::net::TcpListener,
        calls: Vec<(&'static str, Value)>,
    ) -> Vec<Value> {
        use crate::utils::test_rc::{read_request, respond};

        let mut bodies = Vec::new();
        for (endpoint, response) in calls {
            let (mut stream, _) = listener.accept().await.unwrap();
            let (path, body) = read_request(&mut stream).await.unwrap();
            assert_eq!(path, endpoint);
            bodies.push(body);
            let status = if response.get("error").is_some() {
                500
            } else {
                200
            };
            respond(&mut stream, status, response).await;
        }
        bodies
    }

    /// An app whose active backend answers `calls`, and the requests it got.
    async fn app_with_rclone(
        calls: Vec<(&'static str, Value)>,
    ) -> (AppHandle, Backend, tokio::task::JoinHandle<Vec<Value>>) {
        use crate::utils::types::state::RcloneState;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let app = AppHandle::default();
        let manager = BackendManager::new();
        let mut backend = manager.get_active().await;
        backend.host = "127.0.0.1".into();
        backend.port = port;
        manager
            .update(&backend.name, backend.clone())
            .await
            .unwrap();
        app.manage(manager);
        app.manage(RcloneState::new(
            reqwest::Client::new(),
            std::sync::Arc::new(RoutingTransport::new(app.clone())),
        ));
        (
            app,
            backend,
            crate::utils::spawn(serve_rc_calls(listener, calls)),
        )
    }

    fn mounted_at(point: &str) -> Activity {
        let resource = Resource::Mount {
            mount_point: point.into(),
            mounted_on: None,
            mount_type: None,
        };
        Activity::listed("drive:", resource, Launch::default())
    }

    #[tokio::test]
    async fn one_busy_mount_does_not_keep_the_others_mounted() {
        let busy = json!({"error": "failed to unmount /mnt/busy: Device or resource busy"});
        let point = |point| json!({"Fs": "drive:", "MountPoint": point});
        let (app, backend, rclone) = app_with_rclone(vec![
            ("/mount/unmountall", busy.clone()),
            (
                "/mount/listmounts",
                json!({"mountPoints": [point("/mnt/busy"), point("/mnt/idle")]}),
            ),
            ("/mount/unmount", busy),
            ("/mount/unmount", json!({})),
            (
                "/mount/listmounts",
                json!({"mountPoints": [point("/mnt/busy")]}),
            ),
        ])
        .await;
        let activities = app.state::<BackendManager>().activities_for(&backend.name);
        activities.add(mounted_at("/mnt/busy"));
        activities.add(mounted_at("/mnt/idle"));

        let error = unmount_all_remotes(app.clone(), OperationContext::Normal)
            .await
            .unwrap_err();
        assert!(error.contains("backendErrors.mount.deviceBusy"), "{error}");
        let requests = rclone.await.unwrap();
        assert_eq!(requests[2]["mountPoint"], "/mnt/busy");
        assert_eq!(requests[3]["mountPoint"], "/mnt/idle");
        let left = activities.all();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].mount_point(), Some("/mnt/busy"));
    }

    #[tokio::test]
    async fn a_mount_is_unmounted_under_the_spelling_rclone_knows() {
        let (app, backend, rclone) = app_with_rclone(vec![
            ("/mount/unmount", json!({})),
            ("/mount/listmounts", json!({"mountPoints": []})),
        ])
        .await;
        app.state::<BackendManager>()
            .activities_for(&backend.name)
            .add(mounted_at("/mnt/a"));
        unmount_remote_on_backend(app, backend, "/mnt/a/".into(), "drive".into())
            .await
            .unwrap();
        assert_eq!(rclone.await.unwrap()[0]["mountPoint"], "/mnt/a");
    }

    #[tokio::test]
    async fn automatic_and_legacy_network_mounts_keep_the_assigned_letter_and_profile() {
        use crate::rclone::state::automations::AutomationsCache;
        use crate::utils::types::state::RcloneState;
        use std::{sync::Arc, time::Duration};
        for requested in ["*", r"\\server\share"] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let backend = Backend::new_remote(
                "Windows",
                "127.0.0.1",
                listener.local_addr().unwrap().port(),
            );
            let app = AppHandle::default();
            app.manage(BackendManager::new());
            app.manage(AutomationsCache::new());
            app.manage(RcloneState::new(
                reqwest::Client::builder()
                    .timeout(Duration::from_secs(2))
                    .build()
                    .unwrap(),
                Arc::new(RoutingTransport::new(app.clone())),
            ));
            let mut params = MountParams::from_config(
                "drive".into(),
                &json!({"rclone": {"fs": "drive:", "mountPoint": requested}}),
                &json!({}),
            )
            .unwrap();
            params.backend = Some(backend.clone());
            params.launch.starter = Some(Starter::profile("Example"));
            params.no_cache = Some(true);

            let server = crate::utils::spawn(serve_rc_calls(
                listener,
                vec![
                    ("/mount/mount", json!({"jobid": 17})),
                    (
                        "/job/batch",
                        json!({"results": [
                            {"finished": true, "success": true, "output": {"mountPoint": "W:"}}
                        ]}),
                    ),
                    (
                        "/mount/listmounts",
                        json!({"mountPoints": [
                            {"Fs": "drive:", "MountPoint": "W:"}
                        ]}),
                    ),
                ],
            ));
            tokio::time::timeout(Duration::from_secs(5), async {
                assert_eq!(mount_remote(app.clone(), params).await.unwrap(), "W:");
                let bodies = server.await.unwrap();
                // The saved target reaches rclone unchanged: no drive letter is picked here.
                assert_eq!(bodies[0]["mountPoint"], requested);
            })
            .await
            .unwrap();
            let all = app
                .state::<BackendManager>()
                .activities_for(&backend.name)
                .all();
            assert_eq!(all.len(), 1);
            assert!(all[0].is_profile("drive", "Example"));
            assert_eq!(all[0].mount_point(), Some("W:"));
            assert_eq!(all[0].state, ActivityState::Running);
        }
    }

    #[tokio::test]
    async fn a_mount_is_listed_as_starting_until_rclone_answers() {
        use crate::utils::types::state::RcloneState;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let backend = Backend::new_remote("NAS", "127.0.0.1", port);
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        app.manage(RcloneState::new(
            reqwest::Client::new(),
            std::sync::Arc::new(RoutingTransport::new(app.clone())),
        ));
        let config = json!({"rclone": {"fs": "drive:", "mountPoint": "/mnt/a"}});
        let mut params = MountParams::from_config("drive".into(), &config, &json!({})).unwrap();
        params.backend = Some(backend);
        params.launch.starter = Some(Starter::profile("daily"));
        params.no_cache = Some(true);
        let mounting = crate::utils::spawn(mount_remote(app.clone(), params));

        let (connection, _) = listener.accept().await.unwrap();
        // What a page that loads right now is given.
        let activities = app.state::<BackendManager>().activities_for("NAS");
        let all = activities.all();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].state, ActivityState::Starting);
        assert!(all[0].is_profile("drive", "daily"));
        // It is not a mount yet.
        assert!(activities.running(OperationType::Mount).is_empty());

        drop((connection, listener));
        assert!(mounting.await.unwrap().is_err());
        assert!(activities.all().is_empty());
    }

    #[tokio::test]
    async fn a_profile_that_is_mounted_is_not_mounted_again() {
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        // Nothing listens there: a request would fail.
        let backend = Backend::new_remote("NAS", "127.0.0.1", 1);
        let config = json!({"rclone": {"fs": "drive:", "mountPoint": "/mnt/a"}});
        let mut params = MountParams::from_config("drive".into(), &config, &json!({})).unwrap();
        params.backend = Some(backend);
        params.launch.starter = Some(Starter::profile("daily"));
        let activities = app.state::<BackendManager>().activities_for("NAS");
        let mount = |state| {
            let resource = Resource::Mount {
                mount_point: "/mnt/a".into(),
                mounted_on: None,
                mount_type: None,
            };
            Activity {
                state,
                ..Activity::listed("drive:", resource, params.launch.clone())
            }
        };

        activities.add(mount(ActivityState::Running));
        let mounted = mount_remote(app.clone(), params.clone()).await;
        assert_eq!(mounted.as_deref(), Ok("/mnt/a"));
        assert_eq!(activities.all().len(), 1);

        activities.reconcile(OperationType::Mount, vec![]);
        let _starting = activities.start(mount(ActivityState::Starting));
        let error = mount_remote(app.clone(), params.clone()).await.unwrap_err();
        assert!(error.contains("profileAlreadyRunning"), "{error}");
    }

    #[test]
    fn mount_adapter_moves_the_first_source_and_destination_and_keeps_defaults() {
        let common = parse_common_config(
            &json!({
                "fs": ["", "drive:旅行 & Arşiv", "drive:second"],
                "mountPoint": "/mnt/旅行 & Arşiv"
            }),
            &json!({}),
        )
        .unwrap();
        let source_pointer = common.source[0].as_ptr();
        let destination_pointer = common.dest.as_ptr();
        let params = MountParams::from_common("drive".into(), common).unwrap();
        assert_eq!(params.source, "drive:旅行 & Arşiv");
        assert_eq!(params.source.as_ptr(), source_pointer);
        assert_eq!(params.mount_point, "/mnt/旅行 & Arşiv");
        assert_eq!(params.mount_point.as_ptr(), destination_pointer);
        assert_eq!(params.mount_type, "mount");
        let body = params.to_rclone_body().unwrap();
        assert_eq!(body["fs"], params.source);
        assert_eq!(body["mountPoint"], params.mount_point);
    }

    #[test]
    fn mount_adapter_keeps_empty_source_fallback_and_rejects_empty_mount_point() {
        let config = json!({"fs": "drive:", "mountPoint": "/mnt/drive"});
        let mut common = parse_common_config(&config, &json!({})).unwrap();
        common.source.clear();
        let params = MountParams::from_common("drive".into(), common).unwrap();
        assert!(params.source.is_empty());
        assert_eq!(params.mount_point, "/mnt/drive");

        let mut common = parse_common_config(&config, &json!({})).unwrap();
        common.dest.clear();
        let error = MountParams::from_common("drive".into(), common).unwrap_err();
        assert!(error.contains("backendErrors.rclone.invalidFlags"));
        assert!(error.contains("Missing mountPoint"));
    }

    #[test]
    fn saved_mount_with_empty_default_helper_profiles_builds_payload() {
        let saved: crate::utils::types::remotes::RemoteSettings = serde_json::from_value(json!({
            "mountConfigs": {"Default": {
                "app": {"vfsProfile": "Default", "filterProfile": "Default", "backendProfile": "Default", "runtimeRemoteProfile": "Default"},
                "rclone": {"fs": "dropbox:", "mountPoint": "/mnt/dropbox"}
            }}
        })).unwrap();
        let settings = serde_json::to_value(saved).unwrap();
        let config = &settings["mountConfigs"]["Default"];
        let params = MountParams::from_config("dropbox".into(), config, &settings).unwrap();
        assert!(params.vfs_options.is_none());
        assert!(params.filter_options.is_none());
        assert!(params.backend_options.is_none());
        assert!(params.runtime_remote_options.is_none());
        let body = params.to_rclone_body().unwrap();
        assert_eq!(body["fs"], "dropbox:");
        assert_eq!(body["mountPoint"], "/mnt/dropbox");
    }

    #[test]
    fn test_mount_params_from_config() {
        let config = json!({
            "app": {
                "vfsProfile": "vfs_writes",
                "filterProfile": "my_filters",
                "backendProfile": "my_backend"
            },
            "rclone": {
                "fs": "pCloud:backups",
                "mountPoint": "/mnt/pcloud",
                "mountType": "cmount",
                "mountOpt": {
                    "read-only": true
                }
            }
        });

        let settings = json!({
            "vfsConfigs": {
                "vfs_writes": {
                    "vfs-cache-mode": "writes"
                }
            },
            "filterConfigs": {
                "my_filters": {
                    "exclude": ".*"
                }
            },
            "backendConfigs": {
                "my_backend": {
                    "chunk-size": "10M"
                }
            }
        });

        let params = MountParams::from_config("pCloud".to_string(), &config, &settings).unwrap();
        assert_eq!(params.remote_name, "pCloud");
        assert_eq!(params.source, "pCloud:backups");
        assert_eq!(params.mount_point, "/mnt/pcloud");
        assert_eq!(params.mount_type, "cmount");
        assert!(params.vfs_options.is_some());
        assert_eq!(
            params.vfs_options.unwrap().get("vfs-cache-mode").unwrap(),
            "writes"
        );
    }

    #[test]
    fn test_mount_to_rclone_body() {
        let params = MountParams {
            backend: None,
            remote_name: "pCloud".to_string(),
            source: "pCloud:backups".to_string(),
            mount_point: "/mnt/pcloud".to_string(),
            mount_type: "cmount".to_string(),
            rclone_config: json!({
                "mountType": "cmount",
                "mountOpt": {
                    "read-only": true
                }
            }),
            vfs_options: Some(HashMap::from([
                ("vfs-cache-mode".to_string(), json!("writes")),
                ("CacheMode".to_string(), json!("full")),
            ])),
            filter_options: Some(HashMap::from([
                ("exclude".to_string(), json!(".*")),
                ("ExcludeRule".to_string(), json!(["*.bak"])),
            ])),
            backend_options: Some(HashMap::from([
                ("chunk-size".to_string(), json!("10M")),
                ("AutoConfirm".to_string(), json!(true)),
            ])),
            runtime_remote_options: None,
            launch: Launch {
                starter: Some(Starter::profile("my_profile")),
                ..Launch::default()
            },
            no_cache: None,
        };

        let body = params.to_rclone_body().unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("fs").unwrap(), "pCloud:backups");

        // Flat lowercase keys placed directly at top-level body (normalized)
        assert_eq!(obj.get("vfs_cache_mode").unwrap(), "writes");
        assert_eq!(obj.get("exclude").unwrap(), ".*");
        assert_eq!(obj.get("chunk_size").unwrap(), "10M");

        // PascalCase nested options placed into their respective blocks
        let vfs_opt = obj.get("vfsOpt").unwrap().as_object().unwrap();
        assert_eq!(vfs_opt.get("CacheMode").unwrap(), "full");

        let filter = obj.get("_filter").unwrap().as_object().unwrap();
        assert_eq!(filter.get("ExcludeRule").unwrap(), &json!(["*.bak"]));

        let config = obj.get("_config").unwrap().as_object().unwrap();
        assert_eq!(config.get("AutoConfirm").unwrap(), &json!(true));
    }
}
