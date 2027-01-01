use std::path::PathBuf;

use crate::context::AppHandle;
use serde_json::json;

use crate::rclone::endpoints::config;
use crate::rclone::endpoints::core;

/// The config file a backend's rclone names (`config/paths`), as it is written there: relative
/// to that rclone's own working folder when it says so.
pub async fn config_path_of(
    transport: &dyn crate::rclone::backend::RcloneTransport,
) -> Result<String, String> {
    let failed = |e: String| crate::localized_error!("backendErrors.request.failed", "error" => e);
    let paths = transport
        .rpc(config::PATHS, Some(&json!({})))
        .await
        .map_err(|e| failed(e.to_string()))?;
    paths["config"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| failed("config/paths".into()))
}

/// The rclone config file that backups read and restores write, a file on this device.
pub async fn get_rclone_config_file(app: AppHandle) -> Result<PathBuf, String> {
    // A remote backend's rclone names a file of its own machine, so only the Local one answers.
    let transport = crate::rclone::backend::routing_transport::RoutingTransport::for_backend(
        app.clone(),
        app.state::<crate::rclone::backend::BackendManager>()
            .get_local()
            .await,
    );
    let path = PathBuf::from(config_path_of(&*transport).await?);
    if path.is_absolute() {
        Ok(path)
    } else {
        let app_paths = crate::services::paths::AppPaths::from_app_handle(&app)?;
        Ok(app_paths.config_dir.join(path))
    }
}

#[derive(serde::Deserialize)]
struct RcloneDiskInfo {
    /// What can be written; `Free` also counts the blocks a Unix system keeps for root.
    #[serde(rename = "Available")]
    available: u64,
    #[serde(rename = "Free")]
    free: u64,
    #[serde(rename = "Total")]
    total: u64,
}

#[derive(serde::Deserialize)]
struct RcloneDiskUsageResponse {
    dir: String,
    info: RcloneDiskInfo,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDiskUsageResponse {
    pub free: u64,
    pub total: u64,
    pub used: u64,
    pub dir: String,
}

impl From<RcloneDiskUsageResponse> for LocalDiskUsageResponse {
    fn from(RcloneDiskUsageResponse { dir, info }: RcloneDiskUsageResponse) -> Self {
        Self {
            free: info.available,
            total: info.total,
            used: info.total.saturating_sub(info.free),
            dir,
        }
    }
}

/// Get local disk usage for a directory using rclone's core/du endpoint
/// This returns disk space info (Available, Free, Total) for a LOCAL directory,
/// useful for checking space on mount points.
pub async fn get_local_disk_usage(
    app: AppHandle,
    dir: Option<String>,
) -> Result<LocalDiskUsageResponse, String> {
    let mut payload = json!({});
    if let Some(ref d) = dir {
        payload["dir"] = json!(d);
    }

    // Use direct request instead of submit_job_and_wait to avoid creating tracked jobs for polling
    let response_json = crate::rclone::commands::common::transport(&app)
        .rpc(core::DU, Some(&payload))
        .await
        .map_err(|e| format!("Failed to get local disk usage: {e}"))?;

    // Deserializing into a struct is much cleaner and safer than pointer lookups
    let response: RcloneDiskUsageResponse = serde_json::from_value(response_json)
        .map_err(|e| format!("Failed to parse rclone response: {e}"))?;

    Ok(response.into())
}

pub async fn obscure_value(app: AppHandle, clear: String) -> Result<String, String> {
    let payload = json!({
        "clear": clear,
    });

    let response_json = crate::rclone::commands::common::transport(&app)
        .rpc(core::OBSCURE, Some(&payload))
        .await
        .map_err(|e| format!("Failed to obscure value: {e}"))?;

    let obscured = response_json
        .get("obscured")
        .and_then(|v| v.as_str())
        .ok_or("No obscured field in response")?;

    Ok(obscured.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_space_leaves_out_what_is_kept_for_root() {
        let response: RcloneDiskUsageResponse = serde_json::from_value(json!({
            "dir": "/mnt",
            "info": { "Available": 60, "Free": 65, "Total": 100 },
        }))
        .unwrap();
        let usage = LocalDiskUsageResponse::from(response);
        assert_eq!((usage.free, usage.used, usage.total), (60, 35, 100));
    }
}
