//! Rclone binary updates:
//!
//! - **In-Place**: Updates rclone directly when write permissions allow
//! - **Download-to-Local**: Downloads to app data directory when in-place isn't possible

use std::path::{Path, PathBuf};

use crate::context::AppHandle;
use log::{debug, info, warn};
use serde_json::json;

use crate::rclone::backend::BackendManager;
use crate::rclone::binaries::util::RCLONE_EXECUTABLE;
use crate::rclone::endpoints::core;
use crate::rclone::engine::lifecycle::{resume_engine, set_engine_updating, shutdown_engine};
use crate::services::check_binaries::read_rclone_binary;
use crate::services::settings::operations::core::save_setting;
use crate::utils::app::notification::{NotificationEvent, UpdateStage, notify};
use crate::utils::github_client;
use crate::utils::types::events::{
    APP_EVENT, EngineStatus, RCLONE_ENGINE_STATUS_CHANGED, UPDATER_STATE_CHANGED,
    UpdaterStateChanged, app_event_status,
};
use crate::utils::types::state::RcloneState;
use crate::utils::types::updater::{
    RcloneUpdaterState, Result, UpdateInfo, UpdateMetadata, UpdateResult, UpdateState,
    UpdaterError as Error, UpdaterSnapshot, check_finished_at,
};

fn emit_state_changed() {
    crate::services::bridge::emit(UPDATER_STATE_CHANGED, UpdaterStateChanged::Rclone);
}

struct RcloneVersionInfo {
    current: String,
    stable: String,
    beta: String,
}

impl RcloneVersionInfo {
    fn parse(output: &str) -> std::result::Result<Self, String> {
        let mut info = Self {
            current: String::new(),
            stable: String::new(),
            beta: String::new(),
        };

        for line in output.lines() {
            let mut parts = line.split_whitespace();
            let (Some(label), Some(version)) = (parts.next(), parts.next()) else {
                continue;
            };

            match label {
                "yours:" => info.current = version.to_string(),
                "latest:" => info.stable = version.to_string(),
                "beta:" => info.beta = version.to_string(),
                _ => {}
            }
        }

        if info.current.is_empty() || info.stable.is_empty() {
            return Err(
                "Failed to parse rclone version info: missing current or stable version"
                    .to_string(),
            );
        }

        Ok(info)
    }
}

// Types

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Deserialize)]
pub enum UpdateChannel {
    #[default]
    Stable,
    Beta,
}

impl std::fmt::Display for UpdateChannel {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{}",
            match self {
                UpdateChannel::Stable => "stable",
                UpdateChannel::Beta => "beta",
            }
        )
    }
}

impl From<Option<String>> for UpdateChannel {
    fn from(opt: Option<String>) -> Self {
        match opt.as_deref() {
            Some("beta") => UpdateChannel::Beta,
            _ => UpdateChannel::Stable,
        }
    }
}

// Public API Commands

pub async fn check_rclone_update(
    app_handle: AppHandle,
    channel: Option<String>,
) -> Result<UpdateInfo> {
    let state = app_handle.state::<RcloneUpdaterState>();
    let _operation = state.operation.lock().await;
    let busy = matches!(
        state.data.lock().state,
        UpdateState::Downloading | UpdateState::ReadyToRestart | UpdateState::Checking
    );
    // The background check finds the same release every few hours; it is announced once.
    let known = state
        .data
        .lock()
        .pending_update
        .as_ref()
        .map(|update| update.version.clone());
    let result = perform_check_rclone_update(app_handle.clone(), channel).await;
    {
        let mut data = state.data.lock();
        if result.is_err() && data.state == UpdateState::Checking {
            data.settle();
        }
        // An active download or staged update answers instead of a real check.
        if !busy {
            data.last_checked_at = Some(check_finished_at());
            data.last_error = result.as_ref().err().map(Error::localized);
        }
        // A remote that was told to restart now runs the version it installed.
        if !busy
            && let Ok(info) = &result
            && clean_version(&info.metadata.current_version)
                == clean_version(&info.metadata.version)
        {
            data.notice = None;
        }
    }
    emit_state_changed();
    let result_meta = result?;

    if result_meta.metadata.update_available && result_meta.status == UpdateState::Available {
        crate::services::bridge::emit(
            APP_EVENT,
            json!({ "status": app_event_status::RCLONE_UPDATE_FOUND, "data": &result_meta }),
        );

        let is_skipped = app_handle
            .try_state::<crate::services::settings::AppSettingsManager>()
            .and_then(|m| m.get_all().ok())
            .is_some_and(|c| {
                c.runtime
                    .rclone_skipped_updates
                    .contains(&result_meta.metadata.version)
            });

        if !is_skipped && known.as_deref() != Some(result_meta.metadata.version.as_str()) {
            notify(
                &app_handle,
                NotificationEvent::RcloneUpdate(UpdateStage::Available {
                    version: result_meta.metadata.version.clone(),
                }),
            );
        }
    }

    Ok(result_meta)
}

async fn perform_check_rclone_update(
    app_handle: AppHandle,
    channel: Option<String>,
) -> Result<UpdateInfo> {
    {
        let state = app_handle.state::<RcloneUpdaterState>();
        let mut data = state.data.lock();
        if matches!(
            data.state,
            UpdateState::Downloading | UpdateState::ReadyToRestart | UpdateState::Checking
        ) {
            return Ok(UpdateInfo::new(
                data.pending_update.clone().unwrap_or_default(),
                data.state,
            ));
        }
        data.state = UpdateState::Checking;
    }
    let current_version = get_cached_rclone_version(&app_handle)
        .await
        .unwrap_or_else(|| "unknown".to_string());
    let channel: UpdateChannel = channel.into();

    let (update_available, latest_version) = check_rclone_selfupdate(&app_handle, &channel).await?;

    let (release_notes, release_date, release_url) = if update_available {
        fetch_rclone_release_info(&latest_version, &channel).await
    } else {
        (None, None, None)
    };

    let metadata = UpdateMetadata {
        current_version: current_version.clone(),
        prerelease: latest_version.contains("-beta"),
        version: latest_version,
        update_available,
        channel: Some(channel.to_string()),
        release_notes,
        release_date,
        release_url,
        ..Default::default()
    };

    let status = if update_available {
        UpdateState::Available
    } else {
        UpdateState::Idle
    };
    {
        let state = app_handle.state::<RcloneUpdaterState>();
        let mut data = state.data.lock();
        data.state = status;
        data.pending_update = update_available.then(|| metadata.clone());
    }

    Ok(UpdateInfo::new(metadata, status))
}

pub async fn get_rclone_update_info(app_handle: AppHandle) -> Result<UpdaterSnapshot> {
    let updater_state = app_handle.state::<RcloneUpdaterState>();
    {
        let data = updater_state.data.lock();
        if data.pending_update.is_some() || data.state != UpdateState::Idle {
            return Ok(data.snapshot());
        }
    }

    let Ok(_operation) = updater_state.operation.try_lock() else {
        return Ok(updater_state.data.lock().snapshot());
    };
    // A download completed before the last restart is applied on the next one.
    let staged = match find_pending_new_binary(&app_handle) {
        Some((_, new_path)) => get_binary_version(&new_path).await,
        None => None,
    };
    let Some(version) = staged else {
        return Ok(updater_state.data.lock().snapshot());
    };
    let current_version = get_cached_rclone_version(&app_handle)
        .await
        .unwrap_or_else(|| "unknown".into());
    let mut data = updater_state.data.lock();
    if data.state == UpdateState::Idle && data.pending_update.is_none() {
        data.state = UpdateState::ReadyToRestart;
        data.pending_update = Some(UpdateMetadata {
            current_version,
            version,
            update_available: false,
            ..Default::default()
        });
    }
    Ok(data.snapshot())
}

/// The installed binary and a completed `.new` download beside it, if any. Only
/// looks at paths: status reads run often and must not write test files.
fn find_pending_new_binary(app_handle: &AppHandle) -> Option<(PathBuf, PathBuf)> {
    let (configured, app_data) = local_rclone_locations(app_handle).ok()?;
    [
        Some(read_rclone_binary(app_handle)),
        configured,
        Some(app_data),
    ]
    .into_iter()
    .flatten()
    .map(|p| {
        let new = PathBuf::from(format!("{}.new", p.display()));
        (p, new)
    })
    .find(|(_, new)| new.exists())
}

pub async fn update_rclone(app_handle: AppHandle, channel: Option<String>) -> Result<UpdateResult> {
    let state = app_handle.state::<RcloneUpdaterState>();
    let _operation = state.operation.lock().await;
    let result = update_rclone_inner(app_handle.clone(), channel).await;
    {
        let state = app_handle.state::<RcloneUpdaterState>();
        state.data.lock().finish_update(&result);
    }
    emit_state_changed();
    result
}

async fn update_rclone_inner(
    app_handle: AppHandle,
    channel: Option<String>,
) -> Result<UpdateResult> {
    debug!("Starting rclone download/update process");

    let channel_enum: UpdateChannel = channel.clone().into();

    let updater_state = app_handle.state::<RcloneUpdaterState>();
    let cached_update = {
        let d = updater_state.data.lock();
        if matches!(
            d.state,
            UpdateState::Downloading | UpdateState::ReadyToRestart
        ) {
            return Ok(UpdateResult {
                success: true,
                ..Default::default()
            });
        }
        d.pending_update.clone()
    };

    let update_check = match cached_update {
        Some(metadata)
            if metadata.update_available
                && metadata.channel.as_deref() == Some(&channel_enum.to_string()) =>
        {
            UpdateInfo::new(metadata, UpdateState::Available)
        }
        _ => perform_check_rclone_update(app_handle.clone(), channel).await?,
    };

    if !update_check.metadata.update_available {
        return Ok(UpdateResult {
            success: false,
            message: Some(crate::localized_error!(
                "backendErrors.rclone.noUpdateAvailable"
            )),
            ..Default::default()
        });
    }

    let latest_version = &update_check.metadata.version;

    let cancel_token = tokio_util::sync::CancellationToken::new();
    {
        let state = app_handle.state::<RcloneUpdaterState>();
        let mut data = state.data.lock();
        data.cancel_token = Some(cancel_token.clone());
        data.state = UpdateState::Downloading;
    }

    emit_state_changed();
    // A local download is staged beside the binary for the next engine restart;
    // a remote rclone replaces its own binary.
    let staged = if app_handle
        .state::<BackendManager>()
        .get_active()
        .await
        .is_local
    {
        let current_path = read_rclone_binary(&app_handle);
        if !current_path.exists() {
            return Err(Error::BinaryNotFound);
        }
        crate::services::bridge::emit(RCLONE_ENGINE_STATUS_CHANGED, EngineStatus::Updating);
        let target_path = resolve_update_target_path(&current_path, &app_handle)?;
        // Only completed downloads receive the `.new` name used by startup/shutdown recovery.
        let download_dir = tempfile::Builder::new()
            .prefix(".rclone-update-")
            .tempdir_in(target_path.parent().ok_or(Error::BinaryNotFound)?)?;
        Some((
            download_dir,
            PathBuf::from(format!("{}.new", target_path.display())),
        ))
    } else {
        None
    };
    notify(
        &app_handle,
        NotificationEvent::RcloneUpdate(UpdateStage::Started {
            version: latest_version.clone(),
        }),
    );

    let download_path = staged
        .as_ref()
        .map(|(directory, _)| directory.path().join(RCLONE_EXECUTABLE));
    if let Some(path) = &download_path {
        info!("Downloading update to: {path:?}");
    }
    let result = perform_rclone_selfupdate(
        &app_handle,
        download_path.as_deref(),
        channel_enum,
        cancel_token.clone(),
    )
    .await;
    if cancel_token.is_cancelled() {
        return Ok(UpdateResult {
            success: false,
            message: Some(crate::localized_error!(
                "backendErrors.rclone.downloadCancelled"
            )),
            ..Default::default()
        });
    }
    if let Err(error) = &result {
        notify(
            &app_handle,
            NotificationEvent::RcloneUpdate(UpdateStage::Failed {
                error: error.localized(),
            }),
        );
    }
    result?;

    let version = latest_version.clone();
    match (&staged, download_path) {
        (Some((_, new_path)), Some(download_path)) => {
            std::fs::rename(download_path, new_path)?;
            notify(
                &app_handle,
                NotificationEvent::RcloneUpdate(UpdateStage::Downloaded { version }),
            );
        }
        _ => notify(
            &app_handle,
            NotificationEvent::RcloneUpdate(UpdateStage::Complete { version }),
        ),
    }
    Ok(UpdateResult {
        success: true,
        manual: staged.is_none(),
        message: None,
    })
}

/// Cancels an in-progress rclone update download.
pub async fn cancel_rclone_update(app_handle: AppHandle) -> Result<()> {
    let updater_state = app_handle.state::<RcloneUpdaterState>();
    let mut data = updater_state.data.lock();

    if data.state == UpdateState::Downloading
        && let Some(token) = data.cancel_token.take()
    {
        info!("Cancelling rclone update download");
        token.cancel();
    }

    drop(data);
    emit_state_changed();
    Ok(())
}

/// Apply a previously downloaded rclone update and restart the engine.
pub async fn apply_rclone_update(app_handle: AppHandle) -> Result<()> {
    debug!("Applying previously downloaded rclone update");

    {
        let backend_manager = app_handle.state::<BackendManager>();
        let backend = backend_manager.get_active().await;
        if !backend.is_local {
            return Err(Error::Backend(crate::localized_error!(
                "backendErrors.rclone.updateRemoteUnsupported"
            )));
        }
    }
    let pending_version = activate_pending_rclone_update(&app_handle, true).await?;

    notify(
        &app_handle,
        NotificationEvent::RcloneUpdate(UpdateStage::Installed {
            version: pending_version.clone(),
        }),
    );

    crate::rclone::engine::lifecycle::restart_for_config_change(&app_handle, "rclone_update");

    Ok(())
}

/// Swaps the pending `.new` binary into the active location and returns the
/// activated version. With `resume`, the engine is marked updating for the swap;
/// the caller starts it after success, and a failed swap restarts the restored binary.
pub async fn activate_pending_rclone_update(
    app_handle: &AppHandle,
    resume: bool,
) -> Result<String> {
    debug!("Activating rclone update (native binary swap)");
    let updater = app_handle.state::<RcloneUpdaterState>();
    let _operation = updater
        .operation
        .try_lock()
        .map_err(|_| Error::NoPendingUpdate)?;
    if app_handle.state::<RcloneUpdaterState>().data.lock().state == UpdateState::Downloading {
        return Err(Error::NoPendingUpdate);
    }
    let (current_path, new_path) = if let Some(paths) = find_pending_new_binary(app_handle) {
        paths
    } else {
        let state = app_handle.state::<RcloneUpdaterState>();
        {
            let mut data = state.data.lock();
            data.pending_update = None;
            data.state = UpdateState::Idle;
        }
        emit_state_changed();
        return Err(Error::BinaryNotFound);
    };

    if resume {
        set_engine_updating(app_handle, true).await;
    }
    info!("Stopping rclone engine for binary swap...");
    shutdown_engine(app_handle).await;

    let promoted = promote_binary(&current_path, &new_path);
    if resume {
        resume_engine(app_handle).await;
        if promoted.is_err() {
            // The engine is stopped and the original binary is back in place.
            crate::rclone::engine::lifecycle::restart_for_config_change(
                app_handle,
                "rclone_update",
            );
        }
    }
    promoted?;

    {
        let manager = app_handle.state::<crate::services::settings::AppSettingsManager>();
        let current_setting: PathBuf = manager
            .inner()
            .get::<String>("core.rclone_binary")
            .ok()
            .map(PathBuf::from)
            .unwrap_or_default();

        if current_setting != current_path
            && let Err(e) = update_rclone_binary_in_settings(app_handle, &current_path).await
        {
            warn!("Failed to update rclone binary path in settings: {e}");
        }
    }

    let updater = app_handle.state::<RcloneUpdaterState>();
    let meta = {
        let mut d = updater.data.lock();
        d.state = UpdateState::Idle;
        d.pending_update.take()
    };

    emit_state_changed();
    if let Some(metadata) = meta {
        Ok(metadata.version)
    } else {
        log::warn!("Rclone binary swap completed but no update metadata was found (state lost?)");
        Ok(get_binary_version(&current_path)
            .await
            .unwrap_or_else(|| "unknown".to_string()))
    }
}

/// Moves `new` over `current`, keeping the original until the move succeeds.
fn promote_binary(current: &Path, new: &Path) -> Result<()> {
    let old = PathBuf::from(format!("{}.old", current.display()));
    if current.exists() {
        debug!(
            "Backing up current binary: {} -> {}",
            current.display(),
            old.display()
        );
        std::fs::rename(current, &old).map_err(Error::BackupFailed)?;
    }
    info!(
        "Promoting new binary: {} -> {}",
        new.display(),
        current.display()
    );
    if let Err(e) = std::fs::rename(new, current) {
        if old.exists() {
            let _ = std::fs::rename(&old, current);
        }
        return Err(Error::Io(e));
    }
    if old.exists() {
        let _ = std::fs::remove_file(&old);
    }
    Ok(())
}

/// Helper to get the version of a specific rclone binary.
async fn get_binary_version(path: &Path) -> Option<String> {
    let output = crate::utils::process::command::command(path)
        .arg("version")
        .output()
        .await
        .ok()?;

    if output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        stdout.lines().next().and_then(|line| {
            line.split_whitespace()
                .nth(1)
                .map(clean_version)
                .map(String::from)
        })
    } else {
        None
    }
}

async fn get_cached_rclone_version(app_handle: &AppHandle) -> Option<String> {
    let backend_manager = app_handle.state::<BackendManager>();
    let active_name = backend_manager.get_active_name().await;

    if let Some(v) = backend_manager
        .get_runtime_info(&active_name)
        .await
        .and_then(|runtime| {
            runtime
                .core_version
                .as_ref()
                .map(|version_info| version_info.version.clone())
                .or(runtime.version)
        })
    {
        return Some(v);
    }

    let active = backend_manager.get_active().await;
    if active.is_local {
        let current_path = read_rclone_binary(app_handle);
        if let Some(v) = get_binary_version(&current_path).await {
            return Some(v);
        }
    }

    None
}

/// Check for and apply any staged rclone updates.
///
/// This checks both the in-memory state and the filesystem for `.new` binaries.
/// Should be called during shutdown, restart, and startup.
pub async fn apply_rclone_update_if_staged(app_handle: &AppHandle) -> Result<bool> {
    if app_handle.state::<RcloneUpdaterState>().data.lock().state == UpdateState::Downloading {
        return Ok(false);
    }
    if find_pending_new_binary(app_handle).is_some() {
        info!("Applying staged rclone update...");
        activate_pending_rclone_update(app_handle, false).await?;
        return Ok(true);
    }

    Ok(false)
}

fn resolve_update_target_path(current_path: &Path, app_handle: &AppHandle) -> Result<PathBuf> {
    if current_path.parent().is_some_and(is_writable_dir) {
        return Ok(current_path.to_path_buf());
    }

    let local_path = get_local_rclone_binary(app_handle)?;
    if let Some(parent) = local_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    Ok(local_path)
}

// Helpers

fn clean_version(version: &str) -> &str {
    version.trim_start_matches('v')
}

fn is_writable_dir(path: &Path) -> bool {
    let test_file = path.join(".rclone_manager_write_test");
    if std::fs::write(&test_file, "test").is_ok() {
        if let Err(e) = std::fs::remove_file(&test_file) {
            warn!(
                "Failed to remove write-test file {}: {e}",
                test_file.display()
            );
        }
        true
    } else {
        false
    }
}

/// Where this app installs rclone: beside a configured binary, else in app data.
fn local_rclone_locations(app_handle: &AppHandle) -> Result<(Option<PathBuf>, PathBuf)> {
    let manager = app_handle.state::<crate::services::settings::AppSettingsManager>();
    let configured: PathBuf = manager
        .inner()
        .get::<String>("core.rclone_binary")
        .ok()
        .map(PathBuf::from)
        .unwrap_or_default();
    let beside_configured = (!matches!(configured.to_string_lossy().as_ref(), "" | "system"))
        .then(|| {
            if configured.is_dir() {
                configured.clone()
            } else {
                configured
                    .parent()
                    .map(Path::to_path_buf)
                    .unwrap_or_default()
            }
        })
        .filter(|dir| !dir.as_os_str().is_empty())
        .map(|dir| dir.join(RCLONE_EXECUTABLE));
    let app_data = crate::services::paths::AppPaths::from_app_handle(app_handle)
        .map_err(Error::Backend)?
        .config_dir
        .join(RCLONE_EXECUTABLE);
    Ok((beside_configured, app_data))
}

/// The location a new download goes to: beside the configured binary when that
/// directory is writable, otherwise the app data directory.
fn get_local_rclone_binary(app_handle: &AppHandle) -> Result<PathBuf> {
    let (configured, app_data) = local_rclone_locations(app_handle)?;
    if let Some(path) = configured {
        if path.parent().is_some_and(is_writable_dir) {
            log::info!("Using configured rclone install directory: {path:?}");
            return Ok(path);
        }
        log::warn!("Configured rclone directory is not writable, falling back to app data dir");
    }
    Ok(app_data)
}

pub async fn update_rclone_binary_in_settings(
    app_handle: &AppHandle,
    new_path: &Path,
) -> std::result::Result<(), Error> {
    save_setting(
        app_handle.clone(),
        "core".to_string(),
        "rclone_binary".to_string(),
        json!(new_path.to_string_lossy()),
    )
    .await
    .map_err(Error::Backend)
}

// Core Update Logic

async fn check_rclone_selfupdate(
    app_handle: &AppHandle,
    channel: &UpdateChannel,
) -> Result<(bool, String)> {
    let backend_manager = app_handle.state::<BackendManager>();
    let backend = backend_manager.get_active().await;
    let transport = app_handle.state::<RcloneState>().transport.clone();

    let os = backend_manager.get_runtime_os(&backend.name).await;
    let payload = backend.build_core_command_payload("selfupdate", vec!["--check".to_string()], os);

    let response = transport
        .rpc(core::COMMAND, Some(&payload))
        .await
        .map_err(|e| Error::RcloneVersionCheck(e.to_string()))?;

    let output = response
        .get("result")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    let info = RcloneVersionInfo::parse(output).map_err(Error::RcloneVersionCheck)?;

    let target_version = match channel {
        UpdateChannel::Beta if !info.beta.is_empty() => info.beta,
        _ => info.stable,
    };

    let update_available = rclone_update_available(channel, &info.current, &target_version);

    Ok((update_available, target_version))
}

/// The rule of the app's own updates (`services::updates::is_offered`): the beta
/// channel only moves forward, and the stable channel also takes a beta or
/// development build back to the latest stable release.
fn rclone_update_available(channel: &UpdateChannel, current: &str, target: &str) -> bool {
    use crate::utils::version::{is_update_candidate, is_version_newer};
    !current.is_empty()
        && match channel {
            UpdateChannel::Beta => is_version_newer(current, target),
            UpdateChannel::Stable => is_update_candidate(current, target),
        }
}

/// Release notes, date and page of a found update.
type ReleaseInfo = (Option<String>, Option<String>, Option<String>);

/// Every scheduled check of a known update asks for the same version; the stable
/// changelog alone is the whole `changelog.md`, so a found version is kept.
async fn fetch_rclone_release_info(version: &str, channel: &UpdateChannel) -> ReleaseInfo {
    static CACHE: std::sync::Mutex<Option<(String, ReleaseInfo)>> = std::sync::Mutex::new(None);
    let key = format!("{channel}-{version}");
    if let Some(info) = CACHE
        .lock()
        .ok()
        .and_then(|cache| cache.clone().filter(|(cached, _)| *cached == key))
    {
        return info.1;
    }
    let info = lookup_rclone_release_info(version, channel).await;
    if info.0.is_some()
        && let Ok(mut cache) = CACHE.lock()
    {
        *cache = Some((key, info.clone()));
    }
    info
}

/// The notes of the installed rclone release. Beta and development builds have
/// none: they are never published as GitHub releases.
pub async fn get_rclone_release_notes(version: String) -> Result<UpdateMetadata> {
    let tag = format!("v{}", clean_version(&version));
    let release = github_client::get_release_by_tag("repos/rclone/rclone", &tag).await?;
    let notes = fetch_stable_changelog(&version, &release.html_url)
        .await
        .ok()
        .or(release.body);
    Ok(UpdateMetadata {
        current_version: version.clone(),
        version,
        release_notes: notes,
        release_date: release.published_at,
        release_url: Some(release.html_url),
        release_tag: Some(release.tag_name),
        ..Default::default()
    })
}

async fn lookup_rclone_release_info(version: &str, channel: &UpdateChannel) -> ReleaseInfo {
    // Beta builds are only published on beta.rclone.org, never as GitHub releases.
    if version.contains("-beta") {
        return (None, None, None);
    }
    let tag = format!("v{}", clean_version(version));

    let release = match github_client::get_release_by_tag("repos/rclone/rclone", &tag).await {
        Ok(r) => r,
        Err(e) => {
            log::warn!("Failed to fetch GitHub release for tag {tag}: {e}");
            return (None, None, None);
        }
    };

    if *channel == UpdateChannel::Beta {
        return (release.body, release.published_at, Some(release.html_url));
    }

    match fetch_stable_changelog(version, &release.html_url).await {
        Ok(changelog) => (
            Some(changelog),
            release.published_at,
            Some(release.html_url),
        ),
        Err(e) => {
            log::warn!("Failed to fetch stable changelog, using release body: {e}");
            (release.body, release.published_at, Some(release.html_url))
        }
    }
}

async fn fetch_stable_changelog(
    version: &str,
    release_url: &str,
) -> std::result::Result<String, github_client::Error> {
    let tag = format!("v{}", clean_version(version));

    let content =
        github_client::get_raw_file_content("rclone", "rclone", &tag, "docs/content/changelog.md")
            .await?;
    Ok(
        extract_version_changelog(&content, version).unwrap_or_else(|| {
            log::warn!("Could not parse changelog.md, falling back to release URL.");
            format!("## Rclone {version}\n\n[View full changelog]({release_url})")
        }),
    )
}

fn extract_version_changelog(changelog: &str, version: &str) -> Option<String> {
    let header = format!("## v{}", clean_version(version));
    let start = changelog.match_indices(&header).find_map(|(offset, _)| {
        let at_line_start = offset == 0 || changelog.as_bytes()[offset - 1] == b'\n';
        let suffix = &changelog[offset + header.len()..];
        (at_line_start && (suffix.is_empty() || suffix.starts_with(char::is_whitespace)))
            .then_some(offset)
    })?;
    let after_header = &changelog[start..];
    let end = after_header[header.len()..]
        .find("\n## ")
        .map_or(after_header.len(), |i| header.len() + i);
    Some(after_header[..end].trim().to_string())
}

async fn perform_rclone_selfupdate(
    app_handle: &AppHandle,
    output_path: Option<&Path>,
    channel: UpdateChannel,
    cancel_token: tokio_util::sync::CancellationToken,
) -> Result<()> {
    let backend_manager = app_handle.state::<BackendManager>();
    let backend = backend_manager.get_active().await;
    let transport = app_handle.state::<RcloneState>().transport.clone();

    let mut args = vec![];
    if let Some(output) = output_path {
        args.push("--output".to_string());
        args.push(output.to_string_lossy().to_string());
    }

    match channel {
        UpdateChannel::Beta => args.push("--beta".to_string()),
        UpdateChannel::Stable => args.push("--stable".to_string()),
    }

    info!("Executing rclone selfupdate via RC ({channel} channel)");

    let os = backend_manager.get_runtime_os(&backend.name).await;
    let payload = backend.build_core_command_payload("selfupdate", args, os);

    let response = tokio::select! {
        () = cancel_token.cancelled() => {
            return Err(Error::Backend(crate::localized_error!(
                "backendErrors.rclone.downloadCancelled"
            )));
        }
        res = transport.rpc(core::COMMAND, Some(&payload)) => {
            res.map_err(|e| Error::RcloneSelfUpdate(e.to_string()))?
        }
    };

    let error = response
        .get("error")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let result = response
        .get("result")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    if error {
        return Err(Error::RcloneSelfUpdate(result.to_string()));
    }

    info!("Rclone selfupdate finished via RC: {}", result.trim());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn promotion_replaces_the_binary_or_keeps_the_original() {
        let dir = tempfile::tempdir().unwrap();
        let current = dir.path().join("rclone");
        let new = dir.path().join("rclone.new");
        std::fs::write(&current, b"old").unwrap();
        std::fs::write(&new, b"new").unwrap();
        promote_binary(&current, &new).unwrap();
        assert_eq!(std::fs::read(&current).unwrap(), b"new");
        assert!(!new.exists());
        assert!(!dir.path().join("rclone.old").exists());

        // A missing download fails without losing the installed binary.
        assert!(promote_binary(&current, &new).is_err());
        assert_eq!(std::fs::read(&current).unwrap(), b"new");
        assert!(!dir.path().join("rclone.old").exists());
    }

    #[tokio::test]
    async fn active_updates_are_read_without_probing_a_partial_binary() {
        let app = AppHandle::default();
        app.manage(RcloneUpdaterState::default());
        for status in [UpdateState::Downloading, UpdateState::ReadyToRestart] {
            {
                let state = app.state::<RcloneUpdaterState>();
                let mut data = state.data.lock();
                data.state = status;
                data.pending_update = Some(UpdateMetadata {
                    version: "1.2.0".into(),
                    update_available: true,
                    channel: Some("stable".into()),
                    ..Default::default()
                });
            }
            let snapshot = get_rclone_update_info(app.clone()).await.unwrap();
            assert_eq!(snapshot.update.unwrap().status, status);
            let checked = perform_check_rclone_update(app.clone(), Some("beta".into()))
                .await
                .unwrap();
            assert_eq!(checked.status, status);
            assert_eq!(checked.metadata.channel.as_deref(), Some("stable"));
            assert_eq!(checked.metadata.version, "1.2.0");
        }
    }

    #[test]
    fn version_output_accepts_whitespace_and_ignores_unrelated_lines() {
        let info = RcloneVersionInfo::parse(
            "rclone version\n  yours:\tv1.2.0 (installed)\nlatest: v1.3.0\nbeta: v1.4.0-beta.1\n",
        )
        .unwrap();
        assert_eq!(info.current, "v1.2.0");
        assert_eq!(info.stable, "v1.3.0");
        assert_eq!(info.beta, "v1.4.0-beta.1");
    }

    #[test]
    fn version_output_requires_current_and_stable_but_not_beta() {
        for output in ["", "yours:", "yours: v1.2.0", "latest: v1.3.0", "garbage ☃"] {
            assert!(RcloneVersionInfo::parse(output).is_err(), "{output}");
        }
        assert!(
            RcloneVersionInfo::parse("yours: v1.2.0\nlatest: v1.3.0")
                .unwrap()
                .beta
                .is_empty()
        );
    }

    #[test]
    fn changelog_requires_an_exact_version_heading() {
        let changelog = "Text mentions ## v1.2.0\n## v1.2.01 - wrong\nwrong\n## v1.2.0-beta.1\nprerelease\n## v1.2.0 - correct\ncorrect notes\n## v1.1.0\nold";
        assert_eq!(
            extract_version_changelog(changelog, "1.2.0").as_deref(),
            Some("## v1.2.0 - correct\ncorrect notes")
        );
        assert!(extract_version_changelog("## v1.2.01\nwrong", "1.2.0").is_none());
        assert_eq!(
            extract_version_changelog("## v1.2.0", "1.2.0").as_deref(),
            Some("## v1.2.0")
        );
    }

    #[tokio::test]
    async fn checks_wait_for_an_active_operation_and_preserve_its_result() {
        let app = AppHandle::default();
        app.manage(RcloneUpdaterState::default());
        let state = app.state::<RcloneUpdaterState>();
        let operation = state.operation.lock().await;
        let mut check = std::pin::pin!(check_rclone_update(app.clone(), Some("beta".into())));
        assert!(futures::poll!(check.as_mut()).is_pending());
        {
            let mut data = state.data.lock();
            data.state = UpdateState::ReadyToRestart;
            data.pending_update = Some(UpdateMetadata {
                version: "1.2.0".into(),
                channel: Some("stable".into()),
                ..Default::default()
            });
        }
        drop(operation);
        let result = check.await.unwrap();
        assert_eq!(result.status, UpdateState::ReadyToRestart);
        assert_eq!(result.metadata.channel.as_deref(), Some("stable"));
    }

    #[tokio::test]
    async fn cancellation_leaves_state_owned_by_the_download_worker() {
        let app = AppHandle::default();
        app.manage(RcloneUpdaterState::default());
        let state = app.state::<RcloneUpdaterState>();
        let token = tokio_util::sync::CancellationToken::new();
        {
            let mut data = state.data.lock();
            data.state = UpdateState::Downloading;
            data.cancel_token = Some(token.clone());
        }
        cancel_rclone_update(app.clone()).await.unwrap();
        assert!(token.is_cancelled());
        assert_eq!(state.data.lock().state, UpdateState::Downloading);
        assert!(matches!(
            activate_pending_rclone_update(&app, false).await,
            Err(Error::NoPendingUpdate)
        ));
    }

    #[tokio::test]
    async fn status_reads_and_activation_do_not_probe_files_during_an_operation() {
        let app = AppHandle::default();
        app.manage(RcloneUpdaterState::default());
        let state = app.state::<RcloneUpdaterState>();
        let _operation = state.operation.lock().await;
        assert!(
            get_rclone_update_info(app.clone())
                .await
                .unwrap()
                .update
                .is_none()
        );
        assert!(matches!(
            activate_pending_rclone_update(&app, false).await,
            Err(Error::NoPendingUpdate)
        ));
    }

    #[test]
    fn test_clean_version_removes_v_prefix() {
        assert_eq!(clean_version("v1.71.1"), "1.71.1");
    }

    #[test]
    fn test_clean_version_no_prefix() {
        assert_eq!(clean_version("1.71.1"), "1.71.1");
    }

    #[test]
    fn rclone_updates_follow_the_channel_like_app_updates() {
        let beta = UpdateChannel::Beta;
        let stable = UpdateChannel::Stable;
        // Newer releases on either channel.
        assert!(rclone_update_available(&stable, "v1.71.0", "v1.72.0"));
        assert!(rclone_update_available(
            &beta,
            "v1.72.0-beta.9100.aaaaaaa",
            "v1.72.0-beta.9155.2bc155a96"
        ));
        // Leaving beta for stable goes back to the latest stable release.
        assert!(rclone_update_available(
            &stable,
            "v1.73.0-beta.9200.bbbbbbb",
            "v1.72.0"
        ));
        // The beta channel never goes back, also when it lists no beta and the
        // stable release stands in for it.
        assert!(!rclone_update_available(
            &beta,
            "v1.72.0-beta.9200.bbbbbbb",
            "v1.72.0-beta.9155.2bc155a96"
        ));
        assert!(!rclone_update_available(
            &beta,
            "v1.73.0-beta.9200.bbbbbbb",
            "v1.72.0"
        ));
        // The same version, an older stable one, or an unknown current version.
        assert!(!rclone_update_available(&stable, "v1.72.0", "v1.72.0"));
        assert!(!rclone_update_available(&stable, "v1.73.0", "v1.72.0"));
        assert!(!rclone_update_available(&stable, "", "v1.72.0"));
    }

    #[test]
    fn test_clean_version_beta() {
        assert_eq!(
            clean_version("v1.72.0-beta.9155.2bc155a96"),
            "1.72.0-beta.9155.2bc155a96"
        );
    }

    #[test]
    fn test_extract_version_changelog_finds_section() {
        let changelog = r#"
## v1.71.1 - 2025-09-24

Bug fixes and improvements.

## v1.71.0 - 2025-08-01

Major release notes here.
"#;
        let result = extract_version_changelog(changelog, "v1.71.1");
        assert!(result.is_some());
        let section = result.unwrap();
        assert!(section.contains("v1.71.1"));
        assert!(section.contains("Bug fixes"));
        assert!(!section.contains("v1.71.0"));
    }

    #[test]
    fn test_extract_version_changelog_not_found() {
        let changelog = "## v1.70.0 - Old version\n\nOld notes.";
        assert!(extract_version_changelog(changelog, "v1.71.1").is_none());
    }

    #[test]
    fn test_extract_version_changelog_last_section() {
        let changelog = "## v1.71.1 - 2025-09-24\n\nThis is the last section.";
        let result = extract_version_changelog(changelog, "v1.71.1");
        assert!(result.is_some());
        assert!(result.unwrap().contains("last section"));
    }

    #[test]
    fn test_update_channel_from_option() {
        assert_eq!(UpdateChannel::from(None), UpdateChannel::Stable);
        assert_eq!(
            UpdateChannel::from(Some("stable".to_string())),
            UpdateChannel::Stable
        );
        assert_eq!(
            UpdateChannel::from(Some("beta".to_string())),
            UpdateChannel::Beta
        );
        assert_eq!(
            UpdateChannel::from(Some("unknown".to_string())),
            UpdateChannel::Stable
        );
    }

    #[test]
    fn test_update_channel_display() {
        assert_eq!(UpdateChannel::Stable.to_string(), "stable");
        assert_eq!(UpdateChannel::Beta.to_string(), "beta");
    }

    #[test]
    fn test_is_writable_dir() {
        let temp_dir = tempfile::tempdir().unwrap();
        assert!(is_writable_dir(temp_dir.path()));

        let file_path = temp_dir.path().join("file.txt");
        std::fs::write(&file_path, "not a dir").unwrap();
        assert!(!is_writable_dir(&file_path));
    }
}
