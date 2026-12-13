use std::path::PathBuf;

use crate::context::AppHandle;
use log::{debug, error, info};

use crate::rclone::binaries::util::RCLONE_EXECUTABLE;
use crate::services::security::rclone_env::{CONFIG_PASS_VAR, config_password};
use crate::utils::types::events::EngineStatus;
use crate::utils::types::events::RCLONE_ENGINE_STATUS_CHANGED;

pub const MIN_RCLONE_VERSION: &str = "1.76.0";

fn resolve_path(path: &std::path::Path) -> PathBuf {
    if path.is_file() {
        return path.to_path_buf();
    }

    let executable = path.join(RCLONE_EXECUTABLE);
    if path.is_dir() || executable.exists() {
        return executable;
    }

    path.to_path_buf()
}

fn resolve_rclone_binary(app: &AppHandle, override_path: Option<&std::path::Path>) -> PathBuf {
    if let Some(path) = override_path
        .filter(|p| !p.to_string_lossy().is_empty() && *p != std::path::Path::new("system"))
    {
        return resolve_path(path);
    }

    read_rclone_binary(app)
}

/// `rclone version` answers instantly; a binary that does not is hung or blocked.
const VERSION_CHECK_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

pub async fn get_rclone_version(rclone_binary: &std::path::Path) -> Option<String> {
    let output = tokio::time::timeout(
        VERSION_CHECK_TIMEOUT,
        crate::utils::process::command::command(rclone_binary)
            .arg("version")
            .output(),
    )
    .await;
    match output {
        Ok(Ok(output)) if output.status.success() => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            stdout.lines().next().and_then(|line| {
                line.split_whitespace()
                    .nth(1)
                    .map(|v| v.trim_start_matches('v').to_string())
            })
        }
        _ => None,
    }
}

pub fn is_version_at_least(current: &str, required: &str) -> bool {
    use crate::utils::version::{clean_app_version, split_version_parts};
    // A development or beta build counts as the release it leads up to, so only the
    // numeric core is compared.
    split_version_parts(clean_app_version(current)).0
        >= split_version_parts(clean_app_version(required)).0
}

pub async fn check_rclone_available(app: AppHandle, path: String) -> Result<bool, String> {
    let rclone_binary = resolve_rclone_binary(
        &app,
        if path.is_empty() {
            None
        } else {
            Some(std::path::Path::new(&path))
        },
    );
    debug!("Checking rclone at: {}", rclone_binary.display());

    if rclone_binary.exists() && rclone_binary.is_file() {
        match get_rclone_version(&rclone_binary).await {
            Some(version) => {
                if is_version_at_least(&version, MIN_RCLONE_VERSION) {
                    Ok(true)
                } else {
                    Err(crate::localized_error!(
                        "backendErrors.rclone.versionTooOld",
                        "version" => version,
                        "required" => MIN_RCLONE_VERSION
                    ))
                }
            }
            None => Err(crate::localized_error!(
                "backendErrors.rclone.executionFailed",
                "error" => "Could not determine rclone version"
            )),
        }
    } else if path.is_empty() {
        crate::services::bridge::emit(RCLONE_ENGINE_STATUS_CHANGED, EngineStatus::PathError);
        Err(crate::localized_error!(
            "backendErrors.rclone.notFound",
            "path" => rclone_binary.display()
        ))
    } else {
        Err(crate::localized_error!(
            "backendErrors.rclone.notFound",
            "path" => rclone_binary.display()
        ))
    }
}

pub fn build_rclone_command(
    app: &AppHandle,
    bin_override: Option<&str>,
    config_override: Option<&std::path::Path>,
    args: Option<&[&str]>,
) -> tokio::process::Command {
    let binary_path = resolve_rclone_binary(app, bin_override.map(std::path::Path::new));
    let mut cmd = crate::utils::process::command::command(binary_path);

    if let Some(password) = config_password() {
        cmd.env(CONFIG_PASS_VAR, password);
    }
    if let Some(cfg) = config_override.filter(|c| !c.to_string_lossy().is_empty()) {
        cmd.arg("--config").arg(cfg);
    }
    if let Some(a) = args.filter(|a| !a.is_empty()) {
        cmd.args(a);
    }

    cmd
}

/// Read the configured rclone binary path.
///
/// `core.rclone_binary` stores the **full path to the rclone binary file**.
/// The special value `"system"` means: search the system PATH.
pub fn read_rclone_binary(app: &AppHandle) -> PathBuf {
    let configured: PathBuf = app
        .try_state::<crate::services::settings::AppSettingsManager>()
        .and_then(|m| {
            m.inner()
                .get::<String>("core.rclone_binary")
                .ok()
                .map(PathBuf::from)
        })
        .unwrap_or_else(|| PathBuf::from("system"));

    debug!("Configured rclone binary: {}", configured.to_string_lossy());

    let configured =
        if configured.to_string_lossy() != "system" && !configured.to_string_lossy().is_empty() {
            resolve_path(&configured)
        } else {
            configured
        };

    if configured.to_string_lossy() != "system" && configured.is_file() {
        return configured;
    }

    if let Ok(p) = which::which(RCLONE_EXECUTABLE) {
        info!("Using system rclone at {}", p.display());
        p
    } else {
        error!("rclone binary not found in PATH or at configured location");
        PathBuf::from(RCLONE_EXECUTABLE)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_version_at_least() {
        assert!(is_version_at_least("1.70.0", "1.70.0"));
        assert!(is_version_at_least("1.70.1", "1.70.0"));
        assert!(is_version_at_least("1.71.0", "1.70.0"));
        assert!(is_version_at_least("1.70.0-DEV", "1.70.0"));
        assert!(is_version_at_least("v1.75.0-beta.9123.abc", "1.75.0"));
        assert!(is_version_at_least("1.100.0", "1.75.0"));
        assert!(!is_version_at_least("1.9.0", "1.75.0"));
        assert!(!is_version_at_least("1.69.9", "1.70.0"));
        assert!(!is_version_at_least("1.66.0", "1.70.0"));
    }
}
