use crate::context::AppHandle;
use log::{error, info, warn};

use crate::{services::security::rclone_env, utils::types::state::RcApiEngine};

use crate::rclone::backend::BackendManager;
#[cfg(not(feature = "librclone"))]
use crate::services::check_binaries::MIN_RCLONE_VERSION;
#[cfg(not(feature = "librclone"))]
use crate::services::security::{ConfigLoadError, load_config};
#[cfg(feature = "librclone")]
use crate::utils::types::state::RcloneState;

use super::error::{EngineError, EngineResult};

impl RcApiEngine {
    pub async fn validate_config(&self, app: &AppHandle) -> EngineResult<()> {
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
            if !rclone_binary.is_file() {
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
                            "backendErrors.rclone.versionUnreadable",
                            "path" => rclone_binary.display()
                        ),
                    ));
                }
            }
        }

        let password = rclone_env::config_password();
        #[cfg(not(feature = "librclone"))]
        return match load_config(app, password.as_deref()).await {
            Ok(()) => {
                info!("Rclone configuration and password validation successful");
                Ok(())
            }
            Err(ConfigLoadError::Locked) if password.is_none() => {
                warn!("No password available for encrypted configuration");
                Err(EngineError::PasswordRequired)
            }
            Err(ConfigLoadError::Locked) => {
                error!("Wrong password for encrypted rclone configuration");
                Err(EngineError::WrongPassword)
            }
            Err(ConfigLoadError::Unreadable(e)) => {
                error!("Failed to load rclone config file: {e}");
                Err(EngineError::ConfigValidationFailed(
                    crate::localized_error!("backendErrors.rclone.configLoadFailed", "error" => e),
                ))
            }
            Err(ConfigLoadError::NotRun(e)) => Err(EngineError::ConfigValidationFailed(
                crate::localized_error!("backendErrors.rclone.executionFailed", "error" => e),
            )),
            Err(ConfigLoadError::Other(e)) => {
                warn!("Unexpected rclone error, attempting to continue: {e}");
                Ok(())
            }
        };

        #[cfg(feature = "librclone")]
        validate_librclone_config(app, password).await
    }

    pub fn mark_failed(&mut self, e: &EngineError) {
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

#[cfg(feature = "librclone")]
async fn validate_librclone_config(app: &AppHandle, password: Option<String>) -> EngineResult<()> {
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

    if password.is_none() {
        warn!("No password available for encrypted configuration");
        return Err(EngineError::PasswordRequired);
    }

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
        crate::rclone::backend::saf_bridge::update_mounted_remotes(Vec::new);
        backend_manager
            .activities_for(crate::utils::constants::LOCAL_BACKEND_NAME)
            .reconcile(
                crate::utils::types::remotes::OperationType::Mount,
                Vec::new(),
            );
    }
    #[cfg(not(target_os = "android"))]
    let _ = switched;
    Ok(())
}
