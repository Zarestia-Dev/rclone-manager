use crate::context::AppHandle;
use log::{debug, error, info, warn};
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
    pub async fn init(&mut self, app: &AppHandle) {
        if self.validate_config(app).await {
            start(self, app).await;
        } else {
            warn!("Engine startup aborted due to configuration validation failure");
        }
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
pub async fn set_engine_updating(app: &AppHandle, updating: bool) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    engine.set_updating(updating);
}

#[cfg(not(feature = "librclone"))]
pub async fn shutdown_engine(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    engine.shutdown(app).await;
}

#[cfg(not(feature = "librclone"))]
pub async fn resume_engine(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    engine.clear_errors();
    if matches!(engine.phase, EnginePhase::Updating) {
        engine.mark_stopped();
    }
}

/// Clear the engine's failed state so the next `start()` attempt can proceed.
///
/// This is called when switching backends — a failure from the *old* backend
/// (e.g. `FailedOther "remote unreachable"`, `FailedAuth`, `FailedPassword`)
/// is irrelevant to the *new* backend. Without this, `start()` sees the
/// stale `start_block_reason()` and bails out immediately, leaving the engine
/// stuck until the app restarts.
///
/// Works on both desktop and mobile (librclone) since `clear_errors` is
/// platform-agnostic. The `Updating` phase handling is desktop-only and
/// lives in [`resume_engine`].
pub async fn clear_engine_errors(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    let was_failed = engine.phase.is_failed();
    engine.clear_errors();
    drop(engine);
    if was_failed {
        log::info!("Cleared stale engine error state before backend switch retry");
    }
}

/// Tauri command: clear the engine's auth-failed (or any failed) state and
/// immediately retry `start_engine_if_not_running`.
///
/// Called from the repair sheet's "Clear & Retry" button when the user has
/// fixed the backend credentials and wants the engine to retry without
/// restarting the whole app.
pub async fn clear_engine_auth_error(app: AppHandle) -> Result<(), String> {
    log::info!("Clearing engine auth error and retrying start");
    clear_engine_errors(&app).await;
    start_engine_if_not_running(&app).await;
    Ok(())
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct EngineStatusInfo {
    pub running: bool,
    pub should_exit: bool,
    pub updating: bool,
    pub auth_failed: bool,
}

impl From<&EnginePhase> for EngineStatusInfo {
    fn from(phase: &EnginePhase) -> Self {
        Self {
            running: phase.is_operational(),
            should_exit: phase.is_shutting_down(),
            #[cfg(not(feature = "librclone"))]
            updating: matches!(phase, EnginePhase::Updating),
            #[cfg(feature = "librclone")]
            updating: false,
            auth_failed: phase.is_auth_failure(),
        }
    }
}

impl EngineStatusInfo {
    #[must_use]
    pub fn should_skip_poll(self) -> bool {
        !self.running || self.updating || self.should_exit
    }
}

/// Read without the engine's lock, so it answers at once while the engine starts.
pub async fn get_engine_status(app: &AppHandle) -> EngineStatusInfo {
    EngineStatusInfo::from(&*app.state::<EnginePhaseWatch>().0.borrow())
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

pub async fn start_engine_if_not_running(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    if !engine.is_running() {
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
    if engine.is_running() {
        engine.mark_stopped();
    }
    engine.init(app).await;
}

pub async fn mark_engine_dead(app: &AppHandle) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    engine.mark_stopped();
}

/// Re-emit the current engine phase as a block status event.
///
/// Used by callers (e.g. the poller) that mutate the engine phase directly
/// and need the frontend / notifications to pick up the new state without
/// going through `start()`.
pub async fn emit_block_status_for_phase(app: &AppHandle) {
    let phase = current_phase(app).await;
    emit_block_status(app, &phase);
}

/// Re-emit the current engine phase to the frontend without raising a notification,
/// for a phase whose notification was already sent when it began.
pub async fn emit_current_phase_status(app: &AppHandle) {
    let phase = current_phase(app).await;
    emit_phase_status(&phase);
}

async fn current_phase(app: &AppHandle) -> EnginePhase {
    let state = app.state::<EngineState>();
    let engine = state.lock().await;
    engine.phase.clone()
}

pub async fn start(engine: &mut RcApiEngine, app: &AppHandle) {
    if let Some(blocking_phase) = engine.start_block_reason() {
        debug!("Engine cannot start: {blocking_phase}");
        emit_block_status(app, blocking_phase);
        return;
    }

    #[cfg(feature = "librclone")]
    start_librclone(engine, app).await;
    #[cfg(not(feature = "librclone"))]
    start_daemon(engine, app).await;
}

fn emit_block_status(app: &AppHandle, phase: &EnginePhase) {
    match phase {
        EnginePhase::FailedPassword => {
            notify(
                app,
                NotificationEvent::Engine(EngineStage::PasswordRequired),
            );
        }
        EnginePhase::FailedAuth { message } => {
            notify(
                app,
                NotificationEvent::Engine(EngineStage::AuthFailed {
                    error: message.clone(),
                }),
            );
        }
        #[cfg(not(feature = "librclone"))]
        EnginePhase::FailedPath => {
            notify(app, NotificationEvent::Engine(EngineStage::BinaryNotFound));
        }
        _ => {}
    }

    emit_phase_status(phase);
}

fn emit_phase_status(phase: &EnginePhase) {
    let status: EngineStatus = phase.into();
    crate::services::bridge::emit(RCLONE_ENGINE_STATUS_CHANGED, status);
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
                emit_block_status(app, &engine.phase);
                return;
            }
            // Local backend: there's a stale rcd on our port with different
            // credentials. Kill it and spawn our own below.
            warn!(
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
                emit_block_status(app, &engine.phase);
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
                emit_block_status(app, &engine.phase);
                return;
            }
            HealthStatus::Healthy => {
                warn!(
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
        emit_block_status(app, &engine.phase);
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
                    info!("Rclone API started on port {}", engine.current_api_port);
                    super::post_start::run_post_start_setup(app).await;
                }
                Err(WaitReadyError::RcAuthFailed) => {
                    error!("Newly spawned rcd rejected our credentials");
                    let _ = engine.kill_process(app).await;
                    engine.mark_auth_failed(crate::localized_error!(
                        "backendErrors.rclone.rcAuthFailed",
                        "error" => "HTTP 401"
                    ));
                    emit_block_status(app, &engine.phase);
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
                        emit_block_status(app, &engine.phase);
                    } else {
                        handle_start_failure(
                            engine,
                            app,
                            crate::localized_error!("backendErrors.rclone.exitedDuringStartup"),
                        );
                    }
                }
                Err(WaitReadyError::Timeout) => {
                    error!("Failed to start Rclone API within {API_READY_TIMEOUT_SECS}s");
                    let _ = engine.kill_process(app).await;
                    handle_start_failure(
                        engine,
                        app,
                        crate::localized_error!(
                            "backendErrors.rclone.startupTimeout",
                            "seconds" => API_READY_TIMEOUT_SECS
                        ),
                    );
                }
            }
        }
        Err(e) => {
            handle_start_failure(engine, app, e.to_string());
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
            error!("librclone transport not responsive: {e}");
            handle_start_failure(
                engine,
                app,
                crate::localized_error!("backendErrors.rclone.librcloneInitFailed", "error" => e),
            );
        }
    }
}

fn handle_start_failure(engine: &mut RcApiEngine, app: &AppHandle, e: String) {
    error!("Failed to spawn Rclone process: {e}");

    if !engine.phase.is_failed() {
        engine.mark_other_failed(e);
    }

    emit_block_status(app, &engine.phase);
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
    match restart_engine(app, change_type).await {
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
            crate::services::bridge::emit(
                RCLONE_ENGINE_STATUS_CHANGED,
                EngineStatus::Error {
                    message: e.to_string(),
                },
            );
            notify(
                app,
                NotificationEvent::Engine(EngineStage::RestartFailed {
                    error: e.to_string(),
                }),
            );
            false
        }
    }
}

async fn restart_engine(app: &AppHandle, change_type: &str) -> super::error::EngineResult<()> {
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
        log::info!("Restarting librclone (finalize + initialize) for {change_type} change");
        crate::utils::spawn_blocking(crate::rclone::backend::rclone_ffi::restart)
            .await
            .map_err(|error| EngineError::RestartFailed(error.to_string()))?;
    }

    if !engine.validate_config(app).await {
        return Err(EngineError::ConfigValidationFailed(format!(
            "Configuration validation failed after {change_type} change"
        )));
    }

    start(&mut engine, app).await;

    if engine.is_running() {
        Ok(())
    } else {
        Err(EngineError::RestartFailed(
            "Engine failed to start after restart".to_string(),
        ))
    }
}

#[cfg(all(test, not(feature = "librclone")))]
mod tests {
    use super::*;
    use crate::rclone::backend::BackendManager;
    use crate::utils::constants::LOCAL_BACKEND_NAME;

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
