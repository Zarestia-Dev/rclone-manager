use crate::context::AppHandle;
use log::{debug, error, info, warn};

use crate::rclone::backend::BackendManager;
use crate::rclone::commands::system::unlock_config;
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

pub async fn has_stored_password(app: AppHandle) -> Result<bool, String> {
    // Local has no saved settings before its first change.
    Ok(
        rclone_env::stored_config_password(app.state::<AppSettingsManager>().inner())
            .ok()
            .flatten()
            .is_some(),
    )
}

/// Unlocks the config with the stored password. `false` when none is stored or it is wrong. The
/// password itself never leaves the backend.
pub async fn unlock_with_stored_password(app: AppHandle) -> Result<bool, String> {
    let stored = rclone_env::stored_config_password(app.state::<AppSettingsManager>().inner())
        .ok()
        .flatten();
    let Some(password) = stored else {
        return Ok(false);
    };
    if validate_rclone_password(app, password.clone())
        .await
        .is_err()
    {
        return Ok(false);
    }
    set_config_password_env(password).await?;
    Ok(true)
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

/// Why rclone could not read its config file.
#[cfg(not(feature = "librclone"))]
#[derive(Debug, PartialEq)]
pub enum ConfigLoadError {
    /// Encrypted, and the password is missing or wrong.
    Locked,
    /// Damaged or not readable.
    Unreadable(String),
    /// rclone could not be run, or did not answer.
    NotRun(String),
    Other(String),
}

/// Reading the config is local work, so a longer wait means a hung binary.
#[cfg(not(feature = "librclone"))]
const CONFIG_LOAD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

/// Has rclone read the Local config file with `password`, or without any.
#[cfg(not(feature = "librclone"))]
pub async fn load_config(app: &AppHandle, password: Option<&str>) -> Result<(), ConfigLoadError> {
    let config_path = app.state::<BackendManager>().get_local().await.config_path;
    let mut command = build_rclone_command(app, config_path.as_deref());
    command.args(["listremotes", "--ask-password=false"]);
    match password {
        Some(password) => command.env(rclone_env::CONFIG_PASS_VAR, password),
        None => command.env_remove(rclone_env::CONFIG_PASS_VAR),
    };

    let output = tokio::time::timeout(CONFIG_LOAD_TIMEOUT, command.output())
        .await
        .map_err(|_| ConfigLoadError::NotRun(format!("timed out after {CONFIG_LOAD_TIMEOUT:?}")))?
        .map_err(|e| ConfigLoadError::NotRun(e.to_string()))?;
    if output.status.success() {
        return Ok(());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
    // Also printed as part of "Failed to load config file", so it is looked for first.
    Err(
        if stderr.contains("unable to decrypt configuration")
            || stderr.contains("Couldn't decrypt configuration")
        {
            ConfigLoadError::Locked
        } else if stderr.contains("Failed to load config file") {
            ConfigLoadError::Unreadable(stderr)
        } else {
            ConfigLoadError::Other(stderr)
        },
    )
}

/// rclone reports success for a blank password but leaves the file unencrypted.
fn require_password(password: &str) -> Result<(), String> {
    if password.trim().is_empty() {
        return Err(crate::localized_error!(
            "backendErrors.security.passwordEmpty"
        ));
    }
    Ok(())
}

pub async fn validate_rclone_password(app: AppHandle, password: String) -> Result<(), String> {
    require_password(&password)?;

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
    match load_config(&app, Some(&password)).await {
        Ok(()) => {
            info!("Password validation successful");
            Ok(())
        }
        Err(error) => {
            error!("Password validation failed: {error:?}");
            Err(match error {
                ConfigLoadError::Locked => {
                    crate::localized_error!("backendErrors.security.incorrectPassword")
                }
                ConfigLoadError::NotRun(e) => {
                    crate::localized_error!("backendErrors.rclone.executionFailed", "error" => e)
                }
                ConfigLoadError::Unreadable(e) | ConfigLoadError::Other(e) => {
                    crate::localized_error!("backendErrors.security.rcloneError", "error" => e)
                }
            })
        }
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
        let encrypted = load_config(&app, None).await == Err(ConfigLoadError::Locked);
        debug!("Configuration encryption status: {encrypted}");
        Ok(encrypted)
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

    let output = build_rclone_command(app, config_path.as_deref())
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
    require_password(&password)?;

    encrypt_config_file(&app, &password).await?;

    let manager = app.state::<AppSettingsManager>();

    if let Err(e) = update_local_config_password(manager.inner(), Some(&password)) {
        warn!("Failed to store password after encryption: {e}");
    } else {
        set_local_backend_config_password(&app, Some(password.clone())).await;
    }

    rclone_env::set_config_password(&password);
    // The file is encrypted by now. An engine that does not run reads the password when it starts.
    let local = app.state::<BackendManager>().get_local().await;
    if let Err(e) = unlock_config(&app, local, &password).await {
        warn!("The engine did not take the new config password: {e}");
    }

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
    require_password(&new_password)?;

    unencrypt_config(app.clone(), current_password.clone()).await?;

    if let Err(error) = encrypt_config(app.clone(), new_password).await {
        // The file must not stay readable because the new password was refused.
        if let Err(e) = encrypt_config(app, current_password).await {
            error!("The rclone configuration is left unencrypted: {e}");
        }
        return Err(error);
    }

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

    /// An app whose rclone is a script that prints `stderr` and fails, or succeeds with the
    /// password `right`.
    #[cfg(all(unix, not(feature = "librclone")))]
    fn app_with_rclone(directory: &std::path::Path, stderr: &str) -> AppHandle {
        use std::os::unix::fs::PermissionsExt;

        let binary = directory.join("rclone");
        std::fs::write(
            &binary,
            format!(
                "#!/bin/sh\n[ \"$RCLONE_CONFIG_PASS\" = right ] && exit 0\necho '{stderr}' >&2\nexit 1\n"
            ),
        )
        .unwrap();
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
        let manager: AppSettingsManager = rcman::SettingsManager::builder("load-config-test", "1")
            .with_config_dir(directory)
            .with_schema::<crate::services::settings::schema::AppSettings>()
            .build()
            .unwrap();
        manager
            .save_setting("core", "rclone_binary", &serde_json::json!(binary))
            .unwrap();
        let app = AppHandle::default();
        app.manage(manager);
        app.manage(BackendManager::new());
        app
    }

    #[cfg(all(unix, not(feature = "librclone")))]
    #[tokio::test]
    async fn a_config_that_does_not_load_says_why() {
        // What rclone 1.76.1 prints.
        let missing = r#"CRITICAL: Failed to load config file "/r.conf": unable to decrypt configuration and not allowed to ask for password - set RCLONE_CONFIG_PASS to your configuration password"#;
        let wrong = r#"CRITICAL: Failed to load config file "/r.conf": using RCLONE_CONFIG_PASS env password, unable to decrypt configuration"#;
        let broken = r#"CRITICAL: Failed to load config file "/r.conf": could not parse line: x"#;
        for (stderr, expected, encrypted) in [
            (missing, ConfigLoadError::Locked, true),
            (wrong, ConfigLoadError::Locked, true),
            (broken, ConfigLoadError::Unreadable(broken.into()), false),
            ("unknown", ConfigLoadError::Other("unknown".into()), false),
        ] {
            let directory = tempfile::tempdir().unwrap();
            let app = app_with_rclone(directory.path(), stderr);
            assert_eq!(load_config(&app, None).await, Err(expected), "{stderr}");
            assert_eq!(load_config(&app, Some("right")).await, Ok(()));
            assert_eq!(is_config_encrypted(app).await, Ok(encrypted));
        }
    }
}
