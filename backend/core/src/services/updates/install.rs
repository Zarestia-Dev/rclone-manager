//! Download and installation state machine; platform installers implement AppUpdate.
use crate::context::AppHandle;
use crate::services::updates::emit_state_changed;
use crate::utils::app::notification::NotificationEvent;
use crate::utils::app::notification::UpdateStage;
use crate::utils::app::notification::notify;
use crate::utils::types::events::{APP_EVENT, app_event_status};
use crate::utils::types::updater::AppUpdaterState;
use crate::utils::types::updater::DownloadStatus;
use crate::utils::types::updater::InstallOutcome;
use crate::utils::types::updater::PendingAppUpdate;
use crate::utils::types::updater::Result;
use crate::utils::types::updater::UpdateState;
use crate::utils::types::updater::UpdaterError as Error;
use log::{info, warn};
fn emit_progress(status: DownloadStatus) {
    crate::services::bridge::emit(
        APP_EVENT,
        serde_json::json!({ "status": app_event_status::DOWNLOAD_PROGRESS, "data": status }),
    );
}

fn failure_message(error: &str) -> String {
    let structured = serde_json::from_str::<serde_json::Value>(error)
        .ok()
        .and_then(|value| {
            value
                .get("key")
                .and_then(|key| key.as_str())
                .map(str::to_owned)
        });
    if structured
        .as_deref()
        .is_some_and(|key| key.starts_with("backendErrors."))
        || error.starts_with("backendErrors.")
    {
        error.to_string()
    } else {
        crate::localized_error!("backendErrors.updater.updateFailed", "error" => error)
    }
}

pub async fn install_update(app: AppHandle) -> Result<()> {
    ensure_install_allowed(&app).await?;
    let updater_state = app.state::<AppUpdaterState>();
    let _operation = updater_state.operation.lock().await;

    let update = {
        let mut data = updater_state.data.lock();
        if matches!(
            data.state,
            UpdateState::Downloading | UpdateState::ReadyToRestart | UpdateState::Installing
        ) {
            return Ok(());
        }
        let update = data.pending_action.clone().ok_or(Error::NoPendingUpdate)?;
        data.state = UpdateState::Downloading;
        data.downloaded_bytes = 0;
        data.total_bytes = 0;
        data.failure_message = None;
        update
    };
    emit_state_changed();

    info!("Downloading app update {}", update.version());
    notify(
        &app,
        NotificationEvent::AppUpdate(UpdateStage::Started {
            version: update.version().to_string(),
        }),
    );

    let app_clone = app.clone();

    let handle = crate::utils::spawn(async move {
        let progress_app = app_clone.clone();
        let mut last_emit = std::time::Instant::now();

        let res = update
            .download(Box::new(move |chunk_length, content_length| {
                let st = progress_app.state::<AppUpdaterState>();
                let now = std::time::Instant::now();
                let progress = {
                    let mut data = st.data.lock();
                    data.downloaded_bytes += chunk_length as u64;
                    if let Some(t) = content_length {
                        data.total_bytes = t;
                    }
                    if now.duration_since(last_emit).as_millis() >= 200 {
                        data.download_status()
                    } else {
                        None
                    }
                };

                if let Some(progress) = progress {
                    emit_progress(progress);
                    last_emit = now;
                }
            }))
            .await
            // The verified package stays in the cache; apply reads it from there.
            .map(|payload| payload.len());

        let st = app_clone.state::<AppUpdaterState>();
        match res {
            Ok(payload_bytes) => {
                info!(
                    "App update ready to install: version={}, payload_bytes={payload_bytes}",
                    update.version()
                );
                let progress = {
                    let mut data = st.data.lock();
                    data.state = UpdateState::ReadyToRestart;
                    data.download_status()
                };
                notify(
                    &app_clone,
                    NotificationEvent::AppUpdate(UpdateStage::Downloaded {
                        version: update.version().to_string(),
                    }),
                );
                if let Some(progress) = progress {
                    emit_progress(progress);
                }
            }
            Err(e) => {
                warn!("App update download failed: {e}");
                let failure = failure_message(&e);
                let progress = {
                    let mut data = st.data.lock();
                    data.state = UpdateState::Available;
                    data.failure_message = Some(failure.clone());
                    data.download_status()
                };
                notify(
                    &app_clone,
                    NotificationEvent::AppUpdate(UpdateStage::Failed { error: failure }),
                );
                if let Some(progress) = progress {
                    emit_progress(progress);
                }
            }
        }
        emit_state_changed();
    });

    updater_state.data.lock().download_handle = Some(handle);
    Ok(())
}

pub async fn cancel_app_update(app: AppHandle) -> Result<()> {
    info!("Cancelling application update");
    let updater_state = app.state::<AppUpdaterState>();
    updater_state.cancel_update().await;

    emit_state_changed();
    Ok(())
}

async fn ensure_install_allowed(app: &AppHandle) -> Result<()> {
    let policy = super::policy::get_update_policy(app.clone()).await;
    if !policy.can_install {
        return Err(Error::Backend(policy.reason.unwrap_or_else(|| {
            crate::localized_error!("backendErrors.updater.unsupportedInstallation")
        })));
    }
    Ok(())
}

pub async fn apply_app_update(app: AppHandle) -> Result<()> {
    ensure_install_allowed(&app).await?;
    let state = app.state::<AppUpdaterState>();
    // A running check is short; wait for it instead of reporting a missing update.
    let _operation = state.operation.lock().await;
    let update = {
        let mut data = state.data.lock();
        let staged = data.take_staged_update().ok_or(Error::NoPendingUpdate)?;
        data.state = UpdateState::Installing;
        data.failure_message = None;
        staged
    };
    emit_state_changed();
    info!("Applying app update: version={}", update.version());
    // A task of its own: a request dropped meanwhile (a closed browser tab) or a
    // panic must not leave the update taken and the state at Installing.
    let task = crate::utils::spawn(install_staged(app.clone(), update.clone()));
    match task.await {
        Ok(result) => result,
        Err(error) => Err(restore_staged(&app, update, &error.to_string())),
    }
}

/// Installs a staged update. Its package is read back from the verified cache
/// (downloaded again if it is gone), so it is not held in memory while the user
/// decides when to restart.
async fn install_staged(app: AppHandle, update: PendingAppUpdate) -> Result<()> {
    let installing = update.clone();
    let result: std::result::Result<InstallOutcome, String> = async move {
        let payload = installing.download(Box::new(|_, _| {})).await?;
        crate::utils::spawn_blocking(move || installing.install(&payload))
            .await
            .map_err(|e| e.to_string())?
    }
    .await;
    match result {
        Err(error) => Err(restore_staged(&app, update, &error)),
        Ok(InstallOutcome::AwaitingUser) => {
            let state = app.state::<AppUpdaterState>();
            let mut data = state.data.lock();
            data.state = UpdateState::ReadyToRestart;
            data.pending_action = Some(update);
            drop(data);
            emit_state_changed();
            Ok(())
        }
        Ok(outcome) => {
            // Let HTTP/IPC deliver the apply response before the process exits.
            crate::utils::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                match outcome {
                    InstallOutcome::Exit => {
                        crate::services::lifecycle::shutdown::handle_shutdown(app.clone()).await;
                        app.exit(0);
                    }
                    InstallOutcome::Restart => {
                        if let Err(error) =
                            crate::services::lifecycle::exit::relaunch_app(app.clone()).await
                        {
                            exit_after_failed_restart(&app, &error);
                        }
                    }
                    InstallOutcome::AwaitingUser => unreachable!(),
                }
            });
            Ok(())
        }
    }
}

/// Puts a taken update back, ready for a retry, with the failure the user sees.
fn restore_staged(app: &AppHandle, update: PendingAppUpdate, error: &str) -> Error {
    warn!("App update installation failed: {error}");
    let failure = failure_message(error);
    let state = app.state::<AppUpdaterState>();
    let mut data = state.data.lock();
    data.state = UpdateState::ReadyToRestart;
    data.pending_action = Some(update);
    data.failure_message = Some(failure.clone());
    drop(data);
    emit_state_changed();
    Error::Backend(failure)
}

/// The update is installed and the application already shut down, so staying
/// open would leave a stopped engine behind an outdated window. Exiting lets the
/// user or a service manager start the installed build.
fn exit_after_failed_restart(app: &AppHandle, error: &str) {
    log::error!("Failed to restart after application update: {error}");
    notify(
        app,
        NotificationEvent::AppUpdate(UpdateStage::Failed {
            error: crate::localized_error!("backendErrors.updater.relaunchFailed", "error" => error),
        }),
    );
    app.exit(1);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::context::Host;
    use crate::utils::types::updater::{AppUpdate, DownloadProgress, UpdateMetadata};
    use std::sync::Arc;

    #[test]
    fn localized_installer_errors_are_not_wrapped_as_untranslated_json_parameters() {
        let error = crate::localized_error!("backendErrors.updater.androidInstallPermission");
        assert_eq!(failure_message(&error), error);
        assert_eq!(
            failure_message("backendErrors.updater.notWritable"),
            "backendErrors.updater.notWritable"
        );
        let parsed: serde_json::Value =
            serde_json::from_str(&failure_message("Disk full")).unwrap();
        assert_eq!(parsed["key"], "backendErrors.updater.updateFailed");
        assert_eq!(parsed["params"]["error"], "Disk full");
    }

    struct BinaryHost;
    #[async_trait::async_trait]
    impl Host for BinaryHost {
        fn installation_kind(&self) -> super::super::policy::InstallationKind {
            super::super::policy::InstallationKind::Server
        }
        fn resolve_paths(
            &self,
            _app: &AppHandle,
        ) -> std::result::Result<crate::services::paths::AppPaths, String> {
            Err("Not needed".into())
        }
        fn restart(&self, _app: &AppHandle) -> std::result::Result<(), String> {
            panic!("Failed installs must not restart")
        }
    }

    /// An update whose package `download` returns (the verified cache, or a
    /// download that failed) and whose installer is `installer`. With a `gate`,
    /// `download` announces itself and waits to be released.
    struct StagedUpdate {
        package: fn() -> std::result::Result<Vec<u8>, String>,
        installer: fn(&[u8]) -> std::result::Result<InstallOutcome, String>,
        gate: Option<(Arc<tokio::sync::Notify>, Arc<tokio::sync::Notify>)>,
    }
    impl StagedUpdate {
        fn new(
            package: fn() -> std::result::Result<Vec<u8>, String>,
            installer: fn(&[u8]) -> std::result::Result<InstallOutcome, String>,
        ) -> Self {
            Self {
                package,
                installer,
                gate: None,
            }
        }
    }
    #[async_trait::async_trait]
    impl AppUpdate for StagedUpdate {
        fn version(&self) -> &str {
            "99.0.0"
        }
        async fn download(&self, _: DownloadProgress) -> std::result::Result<Vec<u8>, String> {
            if let Some((entered, release)) = &self.gate {
                entered.notify_one();
                release.notified().await;
            }
            (self.package)()
        }
        fn install(&self, bytes: &[u8]) -> std::result::Result<InstallOutcome, String> {
            (self.installer)(bytes)
        }
    }

    /// An app on a host that must never restart and that the core may update,
    /// whatever machine runs the test.
    fn binary_app() -> AppHandle {
        use super::super::policy::{InstallationKind, TestEnvironment, test_policy};
        let app = AppHandle::new(Arc::new(BinaryHost), Default::default());
        app.manage(TestEnvironment::Policy(test_policy(
            InstallationKind::Server,
            false,
            None,
        )));
        app
    }

    /// An app on a host that must never restart, with `update` staged.
    fn staged_app(update: StagedUpdate) -> AppHandle {
        let app = binary_app();
        let state = AppUpdaterState::default();
        {
            let mut data = state.data.lock();
            data.state = UpdateState::ReadyToRestart;
            data.last_metadata = Some(UpdateMetadata {
                version: "99.0.0".into(),
                ..Default::default()
            });
            data.pending_action = Some(Arc::new(update));
        }
        app.manage(state);
        app
    }

    /// Applies a staged `update` and returns the app for inspecting what is left.
    async fn apply_staged(update: StagedUpdate) -> (AppHandle, Result<()>) {
        let app = staged_app(update);
        let result = apply_app_update(app.clone()).await;
        (app, result)
    }

    /// The update stays staged for a retry and the failure is what the user sees.
    fn assert_staged_with_failure(app: &AppHandle, expected: &str) {
        let state = app.state::<AppUpdaterState>();
        let data = state.data.lock();
        assert_eq!(data.state, UpdateState::ReadyToRestart);
        assert!(data.pending_action.is_some());
        let crate::utils::types::updater::DownloadState::Failed(failure) =
            data.download_status().unwrap().state
        else {
            panic!("the failure is reported");
        };
        assert!(failure.contains(expected), "{failure}");
    }

    #[tokio::test]
    async fn apply_installs_the_package_read_back_from_the_cache() {
        let (app, result) = apply_staged(StagedUpdate::new(
            || Ok(b"verified".to_vec()),
            |bytes| {
                assert_eq!(bytes, b"verified");
                Err("Authorization declined".into())
            },
        ))
        .await;
        assert!(result.is_err());
        assert_staged_with_failure(&app, "Authorization declined");
    }

    #[tokio::test]
    async fn a_panicking_installer_leaves_the_update_staged() {
        let (app, result) = apply_staged(StagedUpdate::new(
            || Ok(b"verified".to_vec()),
            |_| panic!("installer crashed"),
        ))
        .await;
        assert!(result.is_err());
        assert_staged_with_failure(&app, "panicked");
    }

    #[tokio::test]
    async fn a_panic_while_reading_the_package_leaves_the_update_staged() {
        let (app, result) = apply_staged(StagedUpdate::new(
            || panic!("cache reader crashed"),
            |_| Err("the installer must not run".into()),
        ))
        .await;
        assert!(result.is_err());
        assert_staged_with_failure(&app, "panicked");
    }

    #[tokio::test]
    async fn a_package_that_is_gone_and_cannot_be_downloaded_again_never_reaches_the_installer() {
        let (app, result) = apply_staged(StagedUpdate::new(
            || Err("offline".into()),
            |_| Err("the installer must not run".into()),
        ))
        .await;
        assert!(result.is_err());
        assert_staged_with_failure(&app, "offline");
    }

    #[tokio::test]
    async fn a_dropped_request_does_not_leave_the_update_installing() {
        let (entered, release) = (
            Arc::new(tokio::sync::Notify::new()),
            Arc::new(tokio::sync::Notify::new()),
        );
        let mut update = StagedUpdate::new(
            || Ok(b"verified".to_vec()),
            |_| Err("Authorization declined".into()),
        );
        update.gate = Some((entered.clone(), release.clone()));
        let app = staged_app(update);
        let request = crate::utils::spawn(apply_app_update(app.clone()));
        tokio::time::timeout(std::time::Duration::from_secs(5), entered.notified())
            .await
            .expect("the staged package is read");
        assert_eq!(
            app.state::<AppUpdaterState>().data.lock().state,
            UpdateState::Installing
        );
        // The browser tab closes while the package is still being read.
        request.abort();
        let _ = request.await;
        release.notify_one();
        for _ in 0..100 {
            if app.state::<AppUpdaterState>().data.lock().state != UpdateState::Installing {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert_staged_with_failure(&app, "Authorization declined");
    }

    #[tokio::test]
    async fn an_update_that_is_not_ready_to_restart_is_not_applied() {
        let app = binary_app();
        let state = AppUpdaterState::default();
        {
            let mut data = state.data.lock();
            data.state = UpdateState::Downloading;
            data.pending_action = Some(Arc::new(StagedUpdate::new(
                || Ok(b"verified".to_vec()),
                |_| panic!("only a ready update is installed"),
            )));
        }
        app.manage(state);
        assert!(apply_app_update(app.clone()).await.is_err());
        let state = app.state::<AppUpdaterState>();
        let data = state.data.lock();
        assert_eq!(data.state, UpdateState::Downloading);
        assert!(data.pending_action.is_some());
    }

    #[tokio::test]
    async fn unsupported_hosts_cannot_apply_even_a_staged_update() {
        let app = AppHandle::default();
        app.manage(AppUpdaterState::default());
        assert!(apply_app_update(app.clone()).await.is_err());
        assert!(install_update(app).await.is_err());
    }
}
