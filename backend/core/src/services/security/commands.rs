use crate::context::AppHandle;
use log::{debug, error, info, warn};

use crate::rclone::backend::BackendManager;
use crate::rclone::commands::system::unlock_rclone_config;
#[cfg(not(feature = "librclone"))]
use crate::services::check_binaries::build_rclone_command;
use crate::services::security::rclone_env;
use crate::services::settings::AppSettingsManager;
use crate::utils::constants::LOCAL_BACKEND_NAME;
use crate::utils::types::events::RCLONE_PASSWORD_STORED;

fn update_local_config_password(
    manager: &AppSettingsManager,
    password: Option<&str>,
) -> Result<(), String> {
    let connections = manager
        .sub_settings("connections")
        .map_err(|e| format!("Failed to access connections settings: {e}"))?;

    connections
        // `None` writes the schema default (`null`), which removes the credential.
        .set_field(LOCAL_BACKEND_NAME, "config_password", &password)
        .map_err(|e| format!("Failed to update Local config password: {e}"))
}

/// Mirrors the Local config password into the in-memory Local backend.
async fn set_local_backend_config_password(app: &AppHandle, password: Option<String>) {
    let backend_manager = app.state::<BackendManager>();
    if let Some(mut backend) = backend_manager.get(LOCAL_BACKEND_NAME).await {
        backend.config_password = password;
        let _ = backend_manager.update(LOCAL_BACKEND_NAME, backend).await;
    }
}

pub async fn store_config_password(app: AppHandle, password: String) -> Result<(), String> {
    info!("Storing rclone config password");

    let manager = app.state::<AppSettingsManager>();

    update_local_config_password(manager.inner(), Some(&password))
        .map_err(|e| crate::localized_error!("backendErrors.security.storeFailed", "error" => e))?;

    rclone_env::set_config_password(&password);

    crate::services::bridge::emit(RCLONE_PASSWORD_STORED, ());

    set_local_backend_config_password(&app, Some(password)).await;

    info!("Password stored successfully");
    Ok(())
}

pub async fn get_config_password(app: AppHandle) -> Result<String, String> {
    let manager = app.state::<AppSettingsManager>();
    let connections = manager
        .inner()
        .sub_settings("connections")
        .map_err(|e| format!("Failed to access connections settings: {e}"))?;

    if let Ok(local) = connections.get_value(LOCAL_BACKEND_NAME)
        && let Some(password) = local.get("config_password").and_then(|v| v.as_str())
        && !password.is_empty()
    {
        return Ok(password.to_string());
    }

    Err(crate::localized_error!(
        "backendErrors.security.noPasswordStored"
    ))
}

pub async fn has_stored_password(app: AppHandle) -> Result<bool, String> {
    let manager = app.state::<AppSettingsManager>();
    let connections = manager
        .inner()
        .sub_settings("connections")
        .map_err(|e| format!("Failed to access connections settings: {e}"))?;

    if let Ok(local) = connections.get_value(LOCAL_BACKEND_NAME) {
        let has_password = local
            .get("config_password")
            .and_then(|v| v.as_str())
            .is_some_and(|v| !v.is_empty());
        return Ok(has_password);
    }

    Ok(false)
}

pub async fn remove_config_password(app: AppHandle) -> Result<(), String> {
    info!("Removing stored config password");

    let manager = app.state::<AppSettingsManager>();

    update_local_config_password(manager.inner(), None)
        .map_err(|e| format!("Failed to clear config password: {e}"))?;

    set_local_backend_config_password(&app, None).await;

    rclone_env::clear_config_password();
    info!("Password removed successfully");
    Ok(())
}

pub async fn validate_rclone_password(app: AppHandle, password: String) -> Result<(), String> {
    if password.trim().is_empty() {
        return Err(crate::localized_error!(
            "backendErrors.security.passwordEmpty"
        ));
    }

    #[cfg(feature = "librclone")]
    {
        use crate::utils::types::state::RcloneState;
        let state = app.state::<RcloneState>();
        let payload = serde_json::json!({ "password": password });

        match state
            .transport
            .rpc("config/validatepassword", Some(&payload))
            .await
        {
            Ok(_) => {
                rclone_env::set_config_password(&password);

                crate::services::bridge::emit(
                    crate::utils::types::events::RCLONE_CONFIG_UNLOCKED,
                    (),
                );

                info!("Password validation successful (librclone)");
                Ok(())
            }
            Err(e) => {
                let err_str = e.to_string();
                error!("Password validation failed (librclone): {err_str}");

                if err_str.contains("wrong password")
                    || err_str.contains("decryption failed")
                    || err_str.contains("not encrypted")
                {
                    Err(crate::localized_error!(
                        "backendErrors.security.incorrectPassword"
                    ))
                } else {
                    Err(crate::localized_error!(
                        "backendErrors.security.rcloneError",
                        "error" => err_str
                    ))
                }
            }
        }
    }

    #[cfg(not(feature = "librclone"))]
    {
        let backend_manager = app.state::<BackendManager>();
        let config_path = backend_manager.get_local().await.config_path;

        let output = build_rclone_command(&app, None, config_path.as_deref(), None)
            .args(["listremotes", "--ask-password=false"])
            .env("RCLONE_CONFIG_PASS", &password)
            .output()
            .await
            .map_err(
                |e| crate::localized_error!("backendErrors.rclone.executionFailed", "error" => e),
            )?;

        if output.status.success() {
            info!("Password validation successful");
            return Ok(());
        }

        let stderr = String::from_utf8_lossy(&output.stderr);
        error!("Password validation failed: {stderr}");

        let error_msg = if stderr
            .contains("Couldn't decrypt configuration, most likely wrong password")
            || stderr.contains("unable to decrypt configuration")
            || stderr.contains("wrong password")
        {
            crate::localized_error!("backendErrors.security.incorrectPassword")
        } else {
            crate::localized_error!("backendErrors.security.rcloneError", "error" => stderr.trim())
        };

        Err(error_msg)
    }
}

pub async fn set_config_password_env(password: String) -> Result<(), String> {
    rclone_env::set_config_password(&password);

    crate::services::bridge::emit(RCLONE_PASSWORD_STORED, ());

    Ok(())
}

pub async fn is_config_encrypted(app: AppHandle) -> Result<bool, String> {
    #[cfg(feature = "librclone")]
    {
        use crate::utils::types::state::RcloneState;
        let state = app.state::<RcloneState>();
        match state.transport.rpc("config/isencrypted", None).await {
            Ok(res) => {
                let is_encrypted = res
                    .get("encrypted")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                debug!("Configuration encryption status: {is_encrypted}");
                Ok(is_encrypted)
            }
            Err(e) => {
                let err_str = e.to_string();
                error!("Failed to check encryption status via librclone: {err_str}");
                Err(err_str)
            }
        }
    }
    #[cfg(not(feature = "librclone"))]
    {
        let backend_manager = app.state::<BackendManager>();
        let config_path = backend_manager.get_local().await.config_path;

        let output = match build_rclone_command(&app, None, config_path.as_deref(), None)
            .args(["listremotes", "--ask-password=false"])
            .env_remove("RCLONE_CONFIG_PASS")
            .output()
            .await
        {
            Ok(out) => out,
            Err(e) => {
                debug!(
                    "Rclone binary not available or failed to execute in is_config_encrypted: {e}"
                );
                return Ok(false);
            }
        };

        let stderr = String::from_utf8_lossy(&output.stderr);

        let is_encrypted = stderr
            .contains("unable to decrypt configuration and not allowed to ask for password")
            || (stderr.contains("Failed to load config file")
                && stderr.contains("unable to decrypt"));

        debug!(
            "Configuration is {}",
            if is_encrypted {
                "encrypted"
            } else {
                "not encrypted"
            }
        );

        Ok(is_encrypted)
    }
}

/// rclone's `--password-command` reads the password from this variable of its own
/// environment: a command line is readable by every local user, an environment is not.
#[cfg(not(feature = "librclone"))]
const PASSWORD_ENV: &str = "RCM_CONFIG_PASSWORD";

#[cfg(not(feature = "librclone"))]
async fn run_encryption_command(
    app: &AppHandle,
    action: &str,
    password: &str,
) -> Result<(String, String), String> {
    let backend_manager = app.state::<BackendManager>();
    let config_path = backend_manager.get_local().await.config_path;

    let password_command = if cfg!(windows) {
        format!("powershell -NoProfile -Command [Console]::Out.Write($env:{PASSWORD_ENV})")
    } else {
        format!("printenv {PASSWORD_ENV}")
    };

    let output = build_rclone_command(app, None, config_path.as_deref(), None)
        .args([
            "config",
            "encryption",
            action,
            "--password-command",
            &password_command,
        ])
        .env(PASSWORD_ENV, password)
        .output()
        .await
        .map_err(
            |e| crate::localized_error!("backendErrors.rclone.executionFailed", "error" => e),
        )?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    let success = output.status.success()
        || (action == "set"
            && (stdout.contains("Password set")
                || stdout.contains("Your configuration is encrypted")))
        || (action == "remove"
            && (stdout.contains("Your configuration is not encrypted")
                || stderr.contains("config file is NOT encrypted")));

    if success {
        return Ok((stdout, stderr));
    }

    let err_detail = if stderr.trim().is_empty() {
        stdout
    } else {
        stderr
    };
    let l10n_key = if action == "set" {
        "backendErrors.security.encryptFailed"
    } else {
        "backendErrors.security.decryptFailed"
    };

    Err(crate::localized_error!(l10n_key, "error" => err_detail))
}

/// Encrypts the config file with `password`.
async fn encrypt_config_file(app: &AppHandle, password: &str) -> Result<(), String> {
    #[cfg(feature = "librclone")]
    {
        use crate::utils::types::state::RcloneState;
        let state = app.state::<RcloneState>();
        let payload = serde_json::json!({ "password": password });
        state
            .transport
            .rpc("config/encrypt", Some(&payload))
            .await
            .map(drop)
            .map_err(
                |e| crate::localized_error!("backendErrors.security.encryptFailed", "error" => e),
            )
    }

    #[cfg(not(feature = "librclone"))]
    run_encryption_command(app, "set", password).await.map(drop)
}

/// Removes the encryption from the config file; `password` unlocks it.
async fn decrypt_config_file(app: &AppHandle, password: &str) -> Result<(), String> {
    #[cfg(feature = "librclone")]
    {
        use crate::utils::types::state::RcloneState;
        let state = app.state::<RcloneState>();
        let payload = serde_json::json!({ "password": password });
        state
            .transport
            .rpc("config/decrypt", Some(&payload))
            .await
            .map(drop)
            .map_err(
                |e| crate::localized_error!("backendErrors.security.decryptFailed", "error" => e),
            )
    }

    #[cfg(not(feature = "librclone"))]
    run_encryption_command(app, "remove", password)
        .await
        .map(drop)
}

pub async fn encrypt_config(app: AppHandle, password: String) -> Result<(), String> {
    info!("Encrypting rclone configuration");

    encrypt_config_file(&app, &password).await?;

    let manager = app.state::<AppSettingsManager>();

    if let Err(e) = update_local_config_password(manager.inner(), Some(&password)) {
        warn!("Failed to store password after encryption: {e}");
    } else {
        set_local_backend_config_password(&app, Some(password.clone())).await;
    }

    rclone_env::set_config_password(&password);
    unlock_rclone_config(app.clone(), password).await?;

    info!("Configuration encrypted successfully");
    Ok(())
}

pub async fn unencrypt_config(app: AppHandle, password: String) -> Result<(), String> {
    info!("Unencrypting rclone configuration");

    decrypt_config_file(&app, &password).await?;

    let manager = app.state::<AppSettingsManager>();

    if let Err(e) = update_local_config_password(manager.inner(), None) {
        warn!("Failed to remove stored config password: {e}");
    }

    set_local_backend_config_password(&app, None).await;

    rclone_env::clear_config_password();
    info!("Configuration unencrypted successfully");
    Ok(())
}

pub async fn change_config_password(
    app: AppHandle,
    current_password: String,
    new_password: String,
) -> Result<(), String> {
    info!("Changing rclone configuration password");

    unencrypt_config(app.clone(), current_password)
        .await
        .map_err(
            |e| crate::localized_error!("backendErrors.security.decryptFailed", "error" => e),
        )?;

    encrypt_config(app.clone(), new_password).await.map_err(
        |e| crate::localized_error!("backendErrors.security.encryptFailed", "error" => e),
    )?;

    info!("Configuration password changed successfully");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clearing_the_local_config_password_removes_its_credential() {
        let directory = tempfile::tempdir().unwrap();
        let manager: AppSettingsManager =
            rcman::SettingsManager::builder("config-password-test", "1")
                .with_config_dir(directory.path())
                .with_schema::<crate::services::settings::schema::AppSettings>()
                .with_credential_config(rcman::CredentialConfig::Custom(std::sync::Arc::new(
                    rcman::MemoryBackend::new(),
                )))
                .with_sub_settings(
                    rcman::SubSettingsConfig::singlefile("connections")
                        .with_schema::<crate::rclone::backend::types::Backend>(),
                )
                .build()
                .unwrap();
        let key = format!("sub.connections.{LOCAL_BACKEND_NAME}.config_password");

        update_local_config_password(&manager, Some("secret")).unwrap();
        let credentials = manager.credentials().unwrap();
        assert!(credentials.get(&key).unwrap().is_some());

        update_local_config_password(&manager, None).unwrap();
        assert_eq!(credentials.get(&key).unwrap(), None);
    }
}
