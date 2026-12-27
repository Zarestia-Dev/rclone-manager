//! The rclone config password lives in this process's environment, where both a
//! spawned `rclone` and in-process librclone read it.
use crate::services::settings::AppSettingsManager;
use crate::utils::constants::LOCAL_BACKEND_NAME;
use log::{debug, info};

pub const CONFIG_PASS_VAR: &str = "RCLONE_CONFIG_PASS";

/// The config password stored for the Local backend, if it has one.
pub fn stored_config_password(manager: &AppSettingsManager) -> Result<Option<String>, String> {
    let local = manager
        .sub_settings("connections")
        .map_err(|e| format!("Failed to access connections settings: {e}"))?
        .get_value(LOCAL_BACKEND_NAME)
        .map_err(|e| format!("Failed to load Local connection settings: {e}"))?;
    Ok(local
        .get("config_password")
        .and_then(|v| v.as_str())
        .filter(|password| !password.is_empty())
        .map(str::to_owned))
}

/// Hands the stored config password, if there is one, to this process.
pub fn load_stored_config_password(manager: &AppSettingsManager) {
    match stored_config_password(manager) {
        Ok(Some(password)) => {
            set_config_password(&password);
            info!("Loaded the stored rclone config password");
        }
        Ok(None) => debug!("No stored credentials found during initialization"),
        Err(e) => debug!("{e}"),
    }
}

#[allow(clippy::disallowed_methods)]
pub fn set_config_password(password: &str) {
    unsafe {
        std::env::set_var(CONFIG_PASS_VAR, password);
    }
}

pub fn clear_config_password() {
    unsafe {
        std::env::remove_var(CONFIG_PASS_VAR);
    }
}

/// The config password this process holds for rclone, if any.
pub fn config_password() -> Option<String> {
    std::env::var(CONFIG_PASS_VAR).ok()
}
