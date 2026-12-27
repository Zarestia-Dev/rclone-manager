use crate::context::AppHandle;
use log::{debug, error, info};
use std::sync::atomic::Ordering;

#[cfg(feature = "librclone")]
use crate::rclone::endpoints::core;
use crate::utils::{
    app::notification::{EngineStage, NotificationEvent, notify},
    types::{
        events::{EngineStatus, RCLONE_ENGINE_STATUS_CHANGED},
        state::{EnginePhase, EnginePhaseWatch, EngineState, RcApiEngine, RcloneState},
    },
};

use super::error::EngineError;
#[cfg(not(feature = "librclone"))]
use super::monitoring::{HealthStatus, WaitReadyError};
#[cfg(not(feature = "librclone"))]
use crate::rclone::backend::BackendManager;

pub fn mark_startup_complete(app: &AppHandle) {
    let state = app.state::<RcloneState>();
    state.initial_startup.store(false, Ordering::Release);
    debug!("Initial startup complete, health monitoring enabled");
}

#[cfg(not(feature = "librclone"))]
const API_READY_TIMEOUT_SECS: u64 = 10;

impl RcApiEngine {
    /// Starts the engine and reports why when it cannot start.
    pub async fn init(&mut self, app: &AppHandle) {
        let before = self.phase.clone();
        if self.try_start(app).await {
            return;
        }
        emit_failure(&self.phase);
        // The poller keeps retrying, so only a new failure raises a notification.
        if self.phase != before {
            notify_failure(app, &self.phase);
        }
    }

    /// Ends in `Running` (returns `true`) or in the failed phase that says why not.
    async fn try_start(&mut self, app: &AppHandle) -> bool {
        self.mark_starting();
        match self.validate_config(app).await {
            #[cfg(feature = "librclone")]
            Ok(()) => start_librclone(self, app).await,
            #[cfg(not(feature = "librclone"))]
            Ok(()) => start_daemon(self, app).await,
            Err(e) => self.mark_failed(&e),
        }
        if !self.is_running() {
            error!("Rclone engine failed to start: {}", self.phase);
        }
        self.is_running()
    }

    pub async fn shutdown(&mut self, _app: &AppHandle) {
        info!("Shutting down Rclone engine");
        self.mark_stopping();

        // Desktop: kill the rcd child process via core/quit + force-kill.
        // Only a child we spawned is ours to stop. Without one, whatever listens on the port
        // is someone else's daemon or application and keeps running.
        #[cfg(not(feature = "librclone"))]
        {
            if self.process.is_some()
                && let Err(e) = self.kill_process(_app).await
            {
                error!("Failed to stop engine cleanly: {e}");
            }
            self.process = None;
        }

        // Mobile: request Go garbage collection after application cleanup.
        // Safe to call even if not initialized; RcloneFinalize is idempotent.
        #[cfg(feature = "librclone")]
        {
            if let Err(error) =
                crate::utils::spawn_blocking(crate::rclone::backend::rclone_ffi::finalize).await
            {
                error!("Failed to finalize librclone: {error}");
            }
        }

        self.mark_stopped();
    }
}

#[cfg(not(feature = "librclone"))]
pub async fn shutdown_engine(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    engine.shutdown(app).await;
}

/// Tries to start an engine that failed, after the user fixed the cause.
pub async fn retry_engine_start(app: AppHandle) -> Result<(), String> {
    start_engine_if_not_running(&app).await;
    Ok(())
}

/// Read without the engine's lock, so it answers at once while the engine starts.
pub fn engine_phase(app: &AppHandle) -> EnginePhase {
    app.state::<EnginePhaseWatch>().0.borrow().clone()
}

/// Why the engine cannot start, or `None` while nothing blocks it. The status events are sent
/// once, so an interface that opens after a failure asks for it here.
pub async fn get_engine_failure(app: AppHandle) -> Result<Option<EngineStatus>, String> {
    Ok(EngineStatus::failure(&engine_phase(&app)))
}

/// Waits until the engine runs, for at most `timeout` when one is given. Returns `false`
/// when the time passes first or the app begins to shut down.
pub async fn wait_until_running(app: &AppHandle, timeout: Option<std::time::Duration>) -> bool {
    let mut phase = app.state::<EnginePhaseWatch>().0.clone();
    let shutdown = app.state::<RcloneState>().shutdown.clone();
    let running = async { phase.wait_for(EnginePhase::is_operational).await.is_ok() };
    tokio::select! {
        biased;
        () = shutdown.cancelled() => false,
        running = async {
            match timeout {
                Some(timeout) => tokio::time::timeout(timeout, running).await.unwrap_or(false),
                None => running.await,
            }
        } => running,
    }
}

/// Nothing would stop an engine that starts once the app shuts down.
fn is_shutting_down(app: &AppHandle) -> bool {
    app.try_state::<RcloneState>()
        .is_some_and(|state| state.is_shutting_down())
}

pub async fn start_engine_if_not_running(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    if !engine.is_running() && !is_shutting_down(app) {
        engine.init(app).await;
    }
}

/// After a switch to the Local backend. The engine state described the remote, so Local is
/// checked again (and started when it is not running), or restarted when a restart waited
/// for it while the remote was selected.
pub async fn select_local_engine(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    #[cfg(not(feature = "librclone"))]
    if std::mem::take(&mut engine.local_restart_pending) {
        drop(engine);
        restart_and_report(app, "local_selected").await;
        return;
    }
    engine.init(app).await;
}

pub async fn mark_engine_dead(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    engine.mark_stopped();
}

/// The running engine began to reject our credentials.
pub async fn mark_engine_auth_failed(app: &AppHandle, message: String) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    engine.mark_auth_failed(message);
    emit_failure(&engine.phase);
    notify_failure(app, &engine.phase);
}

fn emit_failure(phase: &EnginePhase) {
    if let Some(status) = EngineStatus::failure(phase) {
        crate::services::bridge::emit(RCLONE_ENGINE_STATUS_CHANGED, status);
    }
}

fn notify_failure(app: &AppHandle, phase: &EnginePhase) {
    let stage = match phase {
        EnginePhase::FailedPassword => EngineStage::PasswordRequired,
        EnginePhase::FailedAuth { message } => EngineStage::AuthFailed {
            error: message.clone(),
        },
        #[cfg(not(feature = "librclone"))]
        EnginePhase::FailedPath => EngineStage::BinaryNotFound,
        _ => return,
    };
    notify(app, NotificationEvent::Engine(stage));
}

/// Desktop path: decide whether we need to spawn / respawn the rcd daemon,
/// or simply connect to an already-running one.
///
/// Decision tree:
///
/// 1. **Probe the active backend's API**, whether or not we own a child process: a
///    leftover rcd from a prior session, or a remote one, is reused instead of
///    spawning a second daemon.
///
/// 2. Branch on `HealthStatus`:
///    * `Healthy`      → reuse it, skip the spawn, run post-start.
///    * `AuthRequired` →
///        - local backend: kill the stale rcd (it has different credentials)
///          and spawn our own with fresh auth.
///        - remote backend: terminal failure — we cannot respawn someone
///          else's rcd. Mark `FailedAuth` and surface the error to the UI.
///    * `Unreachable`  → spawn a new rcd (local only). For remote backends
///      this is also a terminal failure.
///
/// 3. For local backends only, run the existing `spawn_process` +
///    `wait_until_ready` flow. `wait_until_ready` fails fast on
///    `AuthRequired` instead of waiting for the 10s timeout: the rcd we
///    just spawned should accept our credentials, so a 401 here means the
///    password generation / config injection is broken.
#[cfg(not(feature = "librclone"))]
async fn start_daemon(engine: &mut RcApiEngine, app: &AppHandle) {
    let backend_manager = app.state::<BackendManager>();
    let is_local = backend_manager.is_active_local().await;
    let backend = backend_manager.get_active().await;
    debug!(
        "start_daemon: backend '{}' (is_local={is_local}) at {}:{}",
        backend.name, backend.host, backend.port
    );

    // Step 1: probe the API *before* touching any process. This is what lets
    // us connect to an existing rcd instead of always respawning.
    let health = RcApiEngine::check_api_health_with_status(app).await;
    match health {
        HealthStatus::Healthy => {
            debug!("API is already healthy, skipping restart");
            engine.mark_running();
            super::post_start::run_post_start_setup(app).await;
            return;
        }
        HealthStatus::AuthRequired => {
            if !is_local {
                // Remote backend rejected our credentials. We cannot respawn
                // it — the user has to fix the username/password.
                error!(
                    "Remote backend '{}' at {}:{} rejected RC API credentials (HTTP 401)",
                    backend.name, backend.host, backend.port
                );
                engine.mark_auth_failed(crate::localized_error!(
                    "backendErrors.rclone.remoteAuthRejected",
                    "name" => &backend.name,
                    "address" => format!("{}:{}", backend.host, backend.port)
                ));
                return;
            }
            // Local backend: there's a stale rcd on our port with different
            // credentials. Kill it and spawn our own below.
            log::warn!(
                "Local port {} has an rcd that rejected our credentials — \
                 killing and respawning with fresh auth",
                backend.port
            );
        }
        HealthStatus::Unreachable => {
            if !is_local {
                // Remote backend is down / wrong host / wrong port.
                error!(
                    "Remote backend '{}' at {}:{} is unreachable",
                    backend.name, backend.host, backend.port
                );
                engine.mark_other_failed(crate::localized_error!(
                    "backendErrors.rclone.remoteUnreachable",
                    "name" => &backend.name,
                    "address" => format!("{}:{}", backend.host, backend.port)
                ));
                return;
            }
            // Local backend: nothing is listening on the port. Good — spawn
            // our own rcd below.
            debug!("Local port {} is free; spawning fresh rcd", backend.port);
        }
    }

    // Step 2 (local only): reap our tracked child and clear a stale daemon that rejected
    // our credentials. With nothing tracked and nothing answering, whatever holds the port
    // is someone else's: it is reported below, never killed.
    if (engine.process.is_some() || matches!(health, HealthStatus::AuthRequired))
        && let Err(e) = engine.kill_process(app).await
    {
        error!("Failed to stop Rclone process: {e}");
    }

    if matches!(health, HealthStatus::AuthRequired) {
        match RcApiEngine::check_api_health_with_status(app).await {
            HealthStatus::AuthRequired => {
                error!(
                    "Port {} is still occupied by an rclone process we couldn't stop \
                     (likely owned by another user or already dead but holding the socket)",
                    backend.port
                );
                engine.mark_port_failed(
                    backend.port,
                    crate::localized_error!(
                        "backendErrors.rclone.portHeldByStaleProcess",
                        "port" => backend.port
                    ),
                );
                return;
            }
            HealthStatus::Healthy => {
                log::warn!(
                    "Port {} became healthy after kill — reusing existing rcd",
                    backend.port
                );
                engine.mark_running();
                super::post_start::run_post_start_setup(app).await;
                return;
            }
            HealthStatus::Unreachable => {
                debug!("Port {} is now free after kill", backend.port);
            }
        }
    }

    if crate::utils::process::process_manager::is_port_in_use(backend.port) {
        error!(
            "Port {} is already occupied by another process or application",
            backend.port
        );
        engine.mark_port_failed(
            backend.port,
            crate::localized_error!("backendErrors.rclone.portInUse", "port" => backend.port),
        );
        return;
    }

    // Step 3: spawn the new rcd and wait for readiness.
    engine.mark_starting();
    match engine.spawn_process(app).await {
        Ok(child) => {
            engine.process = Some(child);

            match engine.wait_until_ready(app, API_READY_TIMEOUT_SECS).await {
                Ok(()) => {
                    engine.mark_running();
                    info!("Rclone API started on port {}", backend.port);
                    super::post_start::run_post_start_setup(app).await;
                }
                Err(WaitReadyError::RcAuthFailed) => {
                    error!("Newly spawned rcd rejected our credentials");
                    let _ = engine.kill_process(app).await;
                    engine.mark_auth_failed(crate::localized_error!(
                        "backendErrors.rclone.rcAuthFailed",
                        "error" => "HTTP 401"
                    ));
                }
                Err(WaitReadyError::ProcessDied) => {
                    error!("Rclone process exited during startup");
                    let _ = engine.kill_process(app).await;
                    if crate::utils::process::process_manager::is_port_in_use(backend.port) {
                        engine.mark_port_failed(
                            backend.port,
                            crate::localized_error!(
                                "backendErrors.rclone.portBindFailed",
                                "port" => backend.port
                            ),
                        );
                    } else {
                        engine.mark_other_failed(crate::localized_error!(
                            "backendErrors.rclone.exitedDuringStartup"
                        ));
                    }
                }
                Err(WaitReadyError::Timeout) => {
                    error!("Failed to start Rclone API within {API_READY_TIMEOUT_SECS}s");
                    let _ = engine.kill_process(app).await;
                    engine.mark_other_failed(crate::localized_error!(
                        "backendErrors.rclone.startupTimeout",
                        "seconds" => API_READY_TIMEOUT_SECS
                    ));
                }
            }
        }
        Err(e) => {
            engine.mark_failed(&e);
        }
    }
}

#[cfg(feature = "librclone")]
async fn start_librclone(engine: &mut RcApiEngine, app: &AppHandle) {
    let transport = app.state::<RcloneState>().transport.clone();
    match transport.rpc(core::VERSION, None).await {
        Ok(_) => {
            engine.mark_running();
            info!("librclone transport ready (in-process)");
            super::post_start::run_post_start_setup(app).await;
        }
        Err(e) => {
            engine.mark_other_failed(
                crate::localized_error!("backendErrors.rclone.librcloneInitFailed", "error" => e),
            );
        }
    }
}

pub fn restart_for_config_change(app: &AppHandle, change_type: &str) {
    info!("Restarting engine due to {change_type} change");

    let app = app.clone();
    let change_type = change_type.to_string();

    crate::utils::spawn(async move {
        restart_and_report(&app, &change_type).await;
    });
}

/// Restarts the engine and returns once it has started again: `true` when it runs again,
/// `false` when it failed or waits for the Local backend to be selected.
pub async fn restart_for_config_change_and_wait(app: &AppHandle, change_type: &str) -> bool {
    info!("Restarting engine due to {change_type} change");
    restart_and_report(app, change_type).await
}

async fn restart_and_report(app: &AppHandle, change_type: &str) -> bool {
    if is_shutting_down(app) {
        info!("Not restarting the engine for the {change_type} change: the app shuts down");
        return false;
    }
    // The engine changes are the Local engine's. While a remote is selected, the Local engine
    // keeps its mounts and jobs and restarts once it is selected again.
    #[cfg(not(feature = "librclone"))]
    if !app.state::<BackendManager>().is_active_local().await {
        info!("Local engine restarts when it is selected again ({change_type} change)");
        app.state::<EngineState>()
            .lock()
            .await
            .local_restart_pending = true;
        return false;
    }
    match restart_engine(app).await {
        Ok(()) => {
            info!("Engine restarted for {change_type} change");
            crate::services::bridge::emit(
                RCLONE_ENGINE_STATUS_CHANGED,
                EngineStatus::Restarted {
                    reason: change_type.to_string(),
                },
            );
            notify(app, NotificationEvent::Engine(EngineStage::Restarted));
            true
        }
        Err(e) => {
            error!("Failed to restart engine for {change_type} change: {e}");
            notify(
                app,
                NotificationEvent::Engine(EngineStage::RestartFailed { error: e }),
            );
            false
        }
    }
}

async fn restart_engine(app: &AppHandle) -> Result<(), String> {
    let engine_state = app.state::<EngineState>();
    let mut engine = engine_state.lock().await;

    // Desktop: kill the daemon process before restart.
    // Mobile refreshes the config storage/initialization in the existing Go
    // runtime. Upstream Finalize only runs GC; it does not cancel jobs or VFS.
    #[cfg(not(feature = "librclone"))]
    {
        if let Err(e) = engine.kill_process(app).await {
            error!("Failed to stop engine cleanly during restart: {e}");
        }
    }
    #[cfg(feature = "librclone")]
    {
        if let Err(error) =
            crate::utils::spawn_blocking(crate::rclone::backend::rclone_ffi::restart).await
        {
            engine.mark_other_failed(crate::localized_error!(
                "backendErrors.rclone.restartFailed",
                "error" => error
            ));
            emit_failure(&engine.phase);
            return Err(failure_message(&engine.phase));
        }
    }

    if engine.try_start(app).await {
        Ok(())
    } else {
        emit_failure(&engine.phase);
        Err(failure_message(&engine.phase))
    }
}

fn failure_message(phase: &EnginePhase) -> String {
    match phase {
        #[cfg(not(feature = "librclone"))]
        EnginePhase::FailedPath => EngineError::RcloneNotFound.to_string(),
        #[cfg(not(feature = "librclone"))]
        EnginePhase::FailedVersion { version, required } => EngineError::VersionTooOld {
            version: version.clone(),
            required: required.clone(),
        }
        .to_string(),
        #[cfg(not(feature = "librclone"))]
        EnginePhase::FailedPort { message, .. } => message.clone(),
        EnginePhase::FailedPassword => EngineError::PasswordRequired.to_string(),
        EnginePhase::FailedAuth { message } | EnginePhase::FailedOther { message } => {
            message.clone()
        }
        other => other.to_string(),
    }
}

#[cfg(all(test, not(feature = "librclone")))]
mod tests {
    use super::*;
    use crate::rclone::backend::BackendManager;
    use crate::utils::constants::LOCAL_BACKEND_NAME;

    #[tokio::test]
    async fn a_failure_can_be_read_after_its_event_was_sent() {
        let app = AppHandle::default();
        let mut engine = RcApiEngine::default();
        app.manage(engine.phase_watch());
        assert_eq!(get_engine_failure(app.clone()).await, Ok(None));

        engine.mark_password_failed();
        assert_eq!(
            get_engine_failure(app.clone()).await,
            Ok(Some(EngineStatus::PasswordError))
        );

        engine.mark_running();
        assert_eq!(get_engine_failure(app).await, Ok(None));
    }

    #[tokio::test]
    async fn an_engine_that_failed_is_checked_again_and_reports_its_new_failure() {
        let app = AppHandle::default();
        let mut engine = RcApiEngine::default();
        app.manage(engine.phase_watch());
        engine.mark_auth_failed("of the backend selected before".into());

        // Without a backend manager the configuration cannot be validated.
        assert!(!engine.try_start(&app).await);

        assert!(matches!(engine.phase, EnginePhase::FailedOther { .. }));
        assert_eq!(
            get_engine_failure(app).await,
            Ok(EngineStatus::failure(&engine.phase))
        );
        assert!(failure_message(&engine.phase).contains("configValidationFailed"));
    }

    #[tokio::test]
    async fn the_engine_does_not_start_once_the_app_shuts_down() {
        let app = AppHandle::default();
        let engine = RcApiEngine::default();
        app.manage(engine.phase_watch());
        app.manage(EngineState::new(engine));
        app.manage(RcloneState::new(
            reqwest::Client::new(),
            std::sync::Arc::new(
                crate::rclone::backend::routing_transport::RoutingTransport::new(app.clone()),
            ),
        ));
        app.state::<RcloneState>().set_shutting_down();

        start_engine_if_not_running(&app).await;
        assert!(!restart_and_report(&app, "test").await);

        assert_eq!(engine_phase(&app), EnginePhase::Stopped);
    }

    /// If this regresses, shutdown kills the listener's owner, which is the test process itself.
    #[tokio::test]
    async fn shutdown_without_a_spawned_child_leaves_the_port_holder_running() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let app = AppHandle::default();
        let manager = BackendManager::new();
        let mut local = manager.get(LOCAL_BACKEND_NAME).await.unwrap();
        local.port = listener.local_addr().unwrap().port();
        manager.update(LOCAL_BACKEND_NAME, local).await.unwrap();
        app.manage(manager);

        let mut engine = RcApiEngine::default();
        engine.mark_running();
        engine.shutdown(&app).await;

        assert!(std::net::TcpStream::connect(listener.local_addr().unwrap()).is_ok());
        assert_eq!(engine.phase, EnginePhase::Stopped);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_restart_while_a_remote_is_selected_leaves_the_local_engine_running() {
        use crate::rclone::backend::{CopySources, types::Backend};

        let directory = tempfile::tempdir().unwrap();
        let mut builder = rcman::SettingsManager::builder("restart-test", "1.0.0")
            .with_config_dir(directory.path())
            .with_schema::<crate::services::settings::schema::AppSettings>();
        for name in crate::utils::constants::ENGINE_SUB_SETTINGS {
            builder = builder
                .with_sub_settings(rcman::SubSettingsConfig::singlefile(name).with_profiles());
        }
        let settings: crate::services::settings::AppSettingsManager = builder.build().unwrap();
        let manager = BackendManager::new();
        manager
            .add(
                &settings,
                Backend::new_remote("NAS", "10.0.0.2", 5572),
                CopySources::default(),
            )
            .await
            .unwrap();
        manager.switch_to(&settings, "NAS").await.unwrap();
        let app = AppHandle::default();
        app.manage(manager);
        // Stands in for the Local rcd this app spawned.
        let local = tokio::process::Command::new("sleep")
            .arg("30")
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        app.manage(EngineState::new(RcApiEngine {
            process: Some(local),
            process_backend: Some(LOCAL_BACKEND_NAME.to_string()),
            ..Default::default()
        }));

        assert!(!restart_and_report(&app, "test").await);

        let state = app.state::<EngineState>();
        let mut engine = state.lock().await;
        assert!(engine.local_restart_pending);
        assert!(
            engine
                .process
                .as_mut()
                .unwrap()
                .try_wait()
                .unwrap()
                .is_none()
        );
    }
}
