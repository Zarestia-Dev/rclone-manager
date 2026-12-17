use crate::context::AppHandle;
use log::{error, info, warn};

use crate::{
    services::security::rclone_env,
    utils::types::{
        events::{EngineStatus, RCLONE_ENGINE_STATUS_CHANGED},
        state::RcApiEngine,
    },
};

use crate::rclone::backend::BackendManager;
#[cfg(not(feature = "librclone"))]
use crate::services::check_binaries::{MIN_RCLONE_VERSION, build_rclone_command};
#[cfg(feature = "librclone")]
use crate::utils::types::state::RcloneState;

use super::error::{EngineError, EngineResult};

/// Decrypting the config for `listremotes` is local work, so a longer wait means a hung binary.
#[cfg(not(feature = "librclone"))]
const LISTREMOTES_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

impl RcApiEngine {
    pub async fn validate_config(&mut self, app: &AppHandle) -> bool {
        info!("Testing rclone configuration and password");
        match self.validate_config_inner(app).await {
            Ok(()) => {
                info!("Rclone configuration and password are valid");
                self.clear_errors();
                true
            }
            Err(e) => {
                error!("Rclone configuration validation failed: {e}");
                self.apply_config_error(&e);
                let status: EngineStatus = (&self.phase).into();
                crate::services::bridge::emit(RCLONE_ENGINE_STATUS_CHANGED, status);
                false
            }
        }
    }

    async fn validate_config_inner(&self, app: &AppHandle) -> EngineResult<()> {
        info!("Validating rclone configuration before engine start");

        let backend_manager = app.try_state::<BackendManager>().ok_or_else(|| {
            EngineError::ConfigValidationFailed("BackendManager not in state".to_string())
        })?;

        // Also while a remote is selected: the documents provider serves the Local remotes.
        #[cfg(feature = "librclone")]
        use_local_config_file(app).await.map_err(|error| {
            EngineError::ConfigValidationFailed(crate::localized_error!(
                "backendErrors.rclone.librcloneInitFailed",
                "error" => error
            ))
        })?;

        if !backend_manager.is_active_local().await {
            info!("Active backend is remote, skipping configuration validation");
            return Ok(());
        }

        #[cfg(not(feature = "librclone"))]
        {
            let rclone_binary = crate::services::check_binaries::read_rclone_binary(app);
            if !rclone_binary.exists() || !rclone_binary.is_file() {
                return Err(EngineError::RcloneNotFound);
            }

            match crate::services::check_binaries::get_rclone_version(&rclone_binary).await {
                Some(version) => {
                    if !crate::services::check_binaries::is_version_at_least(
                        &version,
                        MIN_RCLONE_VERSION,
                    ) {
                        return Err(EngineError::VersionTooOld {
                            version,
                            required: MIN_RCLONE_VERSION.to_string(),
                        });
                    }
                }
                None => {
                    return Err(EngineError::ConfigValidationFailed(
                        crate::localized_error!(
                            "backendErrors.rclone.executionFailed",
                            "error" => "Could not determine rclone version"
                        ),
                    ));
                }
            }
        }

        let is_encrypted = match crate::services::security::is_config_encrypted(app.clone()).await {
            Ok(encrypted) => encrypted,
            Err(e) => {
                error!("Failed to check configuration encryption status: {e}");
                return Err(EngineError::ConfigValidationFailed(
                    crate::localized_error!(
                        "backendErrors.rclone.encryptionCheckFailed",
                        "error" => e
                    ),
                ));
            }
        };

        if !is_encrypted {
            info!("Configuration is not encrypted, validation successful");
            return Ok(());
        }

        info!("Configuration is encrypted, testing password");

        let password = rclone_env::config_password();
        if password.is_none() {
            warn!("No password available for encrypted configuration");
            return Err(EngineError::PasswordRequired);
        }

        #[cfg(feature = "librclone")]
        {
            let state = app.state::<RcloneState>();
            let payload = serde_json::json!({ "password": password });

            match state
                .transport
                .rpc("config/validatepassword", Some(&payload))
                .await
            {
                Ok(_) => {
                    info!("Rclone configuration and password validation successful (librclone)");
                    Ok(())
                }
                Err(e) => {
                    let err_str = e.to_string();
                    if err_str.contains("wrong password") || err_str.contains("decryption failed") {
                        error!("Wrong password for encrypted rclone configuration");
                        return Err(EngineError::WrongPassword);
                    }
                    if err_str.contains("not encrypted") {
                        info!("Config reported as not encrypted during validation — continuing");
                        return Ok(());
                    }
                    error!("Config validation failed: {err_str}");
                    Err(EngineError::ConfigValidationFailed(err_str))
                }
            }
        }

        #[cfg(not(feature = "librclone"))]
        {
            let backend_manager = app.state::<BackendManager>();
            let config_path_string = backend_manager.get_local().await.config_path;

            let execution_failed = |error: String| {
                EngineError::ConfigValidationFailed(crate::localized_error!(
                    "backendErrors.rclone.executionFailed",
                    "error" => error
                ))
            };
            let output = tokio::time::timeout(
                LISTREMOTES_TIMEOUT,
                build_rclone_command(app, None, config_path_string.as_deref(), None)
                    .args(["listremotes", "--ask-password=false"])
                    .output(),
            )
            .await
            .map_err(|_| execution_failed(format!("timed out after {LISTREMOTES_TIMEOUT:?}")))?
            .map_err(|e| execution_failed(e.to_string()))?;

            let stderr = String::from_utf8_lossy(&output.stderr);

            if output.status.success() {
                info!("Rclone configuration and password validation successful");
                return Ok(());
            }

            if stderr
                .contains("unable to decrypt configuration and not allowed to ask for password")
                || stderr.contains("Couldn't decrypt configuration")
                || stderr.contains("most likely wrong password")
                || stderr.contains("unable to decrypt configuration")
            {
                error!("Wrong password for encrypted rclone configuration");
                return Err(EngineError::WrongPassword);
            }

            if stderr.contains("Failed to load config file") {
                error!("Failed to load rclone config file: {}", stderr.trim());
                return Err(EngineError::ConfigValidationFailed(
                    crate::localized_error!(
                        "backendErrors.rclone.configLoadFailed",
                        "error" => stderr.trim()
                    ),
                ));
            }

            warn!(
                "Unexpected rclone error, attempting to continue: {}",
                stderr.trim()
            );
            Ok(())
        }
    }

    fn apply_config_error(&mut self, e: &EngineError) {
        match e {
            #[cfg(not(feature = "librclone"))]
            EngineError::RcloneNotFound | EngineError::InvalidPath => {
                self.mark_path_failed();
            }
            #[cfg(not(feature = "librclone"))]
            EngineError::VersionTooOld { version, required } => {
                self.mark_version_failed(version.clone(), required.clone());
            }
            EngineError::WrongPassword | EngineError::PasswordRequired => {
                self.mark_password_failed();
            }
            other => {
                self.mark_other_failed(other.to_string());
            }
        }
    }
}

/// Points librclone at the Local backend's config file, or the app's own when none is chosen.
#[cfg(feature = "librclone")]
pub async fn use_local_config_file(app: &AppHandle) -> Result<(), String> {
    let data_dir = crate::services::paths::AppPaths::from_app_handle(app)?.config_dir;
    let backend_manager = app.state::<BackendManager>();
    let chosen = backend_manager.get_local().await.config_path;
    let switched = crate::utils::spawn_blocking(move || {
        crate::rclone::backend::rclone_ffi::use_config_file(&data_dir, chosen.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    // The documents provider's mounts are the old file's remotes: a remote of the new file,
    // even one with the same name, is mounted again. The provider's own list goes first, so a
    // start that switches files does not restore them (`restore_saf_mounts`).
    #[cfg(target_os = "android")]
    if switched {
        crate::rclone::backend::saf_bridge::update_mounted_remotes(&[]);
        backend_manager
            .remote_cache_for(crate::utils::constants::LOCAL_BACKEND_NAME)
            .update_mounts_if_changed(Vec::new())
            .await;
    }
    #[cfg(not(target_os = "android"))]
    let _ = switched;
    Ok(())
}
