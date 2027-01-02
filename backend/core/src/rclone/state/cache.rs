use crate::context::AppHandle;
use log::error;
use serde_json::{Value, json};
use tokio::sync::RwLock;

use crate::{
    rclone::{
        backend::{BackendManager, types::Backend},
        queries::get_all_remote_configs_for_backend,
    },
    services::settings::AppSettingsManager,
    utils::{
        json_helpers::{extract_remote_name_from_fs, normalize_remote_name},
        types::{events::REMOTE_CACHE_CHANGED, remotes::RemoteCache},
    },
};

impl RemoteCache {
    #[must_use]
    pub fn new() -> Self {
        Self {
            remotes: RwLock::new(None),
            configs: RwLock::new(json!({})),
        }
    }

    /// Stores the configs and the sorted remote names taken from them. Returns whether they
    /// differ from what the cache held, so that a refresh that found nothing new stays silent.
    async fn replace_remote_configs(&self, configs: Value) -> bool {
        let mut remote_names: Vec<String> = configs
            .as_object()
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        remote_names.sort();

        let mut configs_lock = self.configs.write().await;
        let mut remotes_lock = self.remotes.write().await;
        let changed =
            *configs_lock != configs || remotes_lock.as_deref() != Some(remote_names.as_slice());
        *configs_lock = configs;
        *remotes_lock = Some(remote_names);
        changed
    }

    // FULL REFRESH — called on startup / backend switch / remote changes

    /// Atomically refreshes both remote configs and remote names from rclone `config/dump`.
    /// Emits `REMOTE_CACHE_CHANGED` to notify subscribers, only when something changed.
    pub async fn refresh_remotes_and_configs(
        &self,
        app: AppHandle,
        backend: &Backend,
    ) -> Result<(), String> {
        match get_all_remote_configs_for_backend(app, backend).await {
            Ok(configs) => {
                if self.replace_remote_configs(configs).await {
                    crate::services::bridge::emit(
                        REMOTE_CACHE_CHANGED,
                        crate::utils::constants::CACHE_UPDATED,
                    );
                }
                Ok(())
            }
            Err(e) => {
                error!("Failed to fetch remote configs: {e}");
                Err(crate::localized_error!(
                    "backendErrors.cache.fetchConfigFailed"
                ))
            }
        }
    }

    pub async fn get_remotes(&self) -> Vec<String> {
        self.remotes.read().await.clone().unwrap_or_default()
    }

    /// The backend's remote names, or none when they could not be read yet.
    pub async fn known_remotes(&self) -> Option<Vec<String>> {
        self.remotes.read().await.clone()
    }

    pub async fn get_configs(&self) -> serde_json::Value {
        self.configs.read().await.clone()
    }
}

/// Whether an rclone `fs` string (`remote:path`) points into `remote_name`.
///
/// Compares whole remote names, so `gdrive` never matches `gdrive2:`.
#[must_use]
pub fn fs_belongs_to_remote(fs: &str, remote_name: &str) -> bool {
    extract_remote_name_from_fs(fs) == normalize_remote_name(remote_name)
}

/// Check if a path is a local path (i.e. not a remote path).
///
/// Logically, a path in rclone is local if it does not refer to a remote config.
/// Historically, we checked if it started with `/`, `\`, or had a Windows drive letter (e.g., `C:`).
/// More robustly, we check if it has a colon `:` and the part before the colon is not a drive letter
/// and doesn't contain path separators.
#[must_use]
pub fn is_local_path(path: &str) -> bool {
    // If there is no colon, it's definitely a local path
    let Some(colon_idx) = path.find(':') else {
        return true;
    };

    // If the colon is at index 1 (like C: or C:\), it's a drive letter (local path)
    if colon_idx == 1 {
        return true;
    }

    // If there is a path separator before the first colon, the colon is part of the path (local path)
    let remote_part = &path[..colon_idx];
    if remote_part.contains('/') || remote_part.contains('\\') {
        return true;
    }

    // Otherwise, it starts with a remote name (e.g., "remote:path"), so it's not a local path
    false
}

/// The saved remote an rclone path is on: `drive` of `drive:dir` and of `drive,region='eu':dir`.
/// `None` for a local path and for a remote made up in the path itself (`:s3,…:`).
#[must_use]
pub fn remote_of_path(path: &str) -> Option<std::borrow::Cow<'_, str>> {
    let end = path.find([':', ',', '/', '\\'])?;
    let on_remote = match path.as_bytes()[end] {
        b':' => end > 1,
        b',' => end > 0 && path.contains(':'),
        _ => false,
    };
    on_remote.then(|| normalize_remote_name(&path[..end]))
}

pub async fn get_cached_remotes(app: AppHandle) -> Result<Vec<String>, String> {
    Ok(app
        .state::<BackendManager>()
        .remote_cache()
        .await
        .get_remotes()
        .await)
}

pub async fn get_configs(app: AppHandle) -> Result<serde_json::Value, String> {
    Ok(app
        .state::<BackendManager>()
        .remote_cache()
        .await
        .get_configs()
        .await)
}

/// Reads the remote configs from rclone again. rclone rewrites an OAuth token when it refreshes
/// it and the cache does not hear of that, so a copy made from the cache (an edit, a clone, an
/// export) could carry a token rclone has replaced.
pub async fn refresh_configs(app: AppHandle) -> Result<(), String> {
    let manager = app.state::<BackendManager>();
    let backend = manager.get_active().await;
    manager
        .remote_cache_for(&backend.name)
        .refresh_remotes_and_configs(app.clone(), &backend)
        .await
}

/// Get all remote settings from rcman sub-settings (including orphaned remotes)
pub async fn get_settings(
    app: AppHandle,
) -> Result<std::collections::HashMap<String, crate::utils::types::remotes::RemoteSettings>, String>
{
    let manager = app.state::<AppSettingsManager>();
    Ok(crate::utils::types::remotes::RemoteSettings::load_all(
        manager.inner(),
    ))
}

/// Normalize a mount path for robust equality comparison across platforms and slashes.
pub fn normalize_mount_path(path: &str) -> String {
    let p = path.replace('\\', "/");
    let trimmed = p.trim_end_matches('/');
    if trimmed.is_empty() {
        p
    } else {
        trimmed.to_string()
    }
}

impl Default for RemoteCache {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn replacing_remote_configs_reports_only_real_changes() {
        let cache = RemoteCache::new();
        let drive = json!({"gdrive": {"type": "drive"}});
        assert!(cache.replace_remote_configs(drive.clone()).await);
        assert!(!cache.replace_remote_configs(drive).await);
        assert!(
            cache
                .replace_remote_configs(json!({"gdrive": {"type": "drive", "scope": "drive"}}))
                .await
        );
        assert!(cache.replace_remote_configs(json!({})).await);
        assert!(!cache.replace_remote_configs(json!({})).await);
        assert_eq!(*cache.remotes.read().await, Some(Vec::new()));
    }

    #[test]
    fn fs_matches_whole_remote_names_only() {
        assert!(fs_belongs_to_remote("gdrive:", "gdrive"));
        assert!(fs_belongs_to_remote("gdrive:photos/2024", "gdrive:"));
        assert!(fs_belongs_to_remote("Mega{abc12}:docs", "Mega"));
        assert!(!fs_belongs_to_remote("gdrive2:photos", "gdrive"));
        assert!(!fs_belongs_to_remote("gdrive:", "gdrive2"));
        assert!(!fs_belongs_to_remote("", "gdrive"));
    }

    #[test]
    fn test_normalize_mount_path() {
        assert_eq!(normalize_mount_path("/mnt/drive/"), "/mnt/drive");
        assert_eq!(normalize_mount_path("/mnt/drive"), "/mnt/drive");
        assert_eq!(normalize_mount_path(r"C:\mnt\drive\"), "C:/mnt/drive");
        assert_eq!(normalize_mount_path(r"C:\mnt\drive"), "C:/mnt/drive");
        assert_eq!(normalize_mount_path("/"), "/");
    }

    #[test]
    fn test_is_local_path() {
        // Local path cases
        assert!(is_local_path("/absolute/path/on/linux"));
        assert!(is_local_path("relative/path/on/linux"));
        assert!(is_local_path(r"C:\absolute\path\on\windows"));
        assert!(is_local_path(r"d:\some\path"));
        assert!(is_local_path("c:relative/path"));
        assert!(is_local_path(r"\relative\backslash\path"));
        assert!(is_local_path("/path/with:colon/in/middle"));
        assert!(is_local_path(""));

        // Remote path cases
        assert!(!is_local_path("remote:"));
        assert!(!is_local_path("my-remote:bucket/file.txt"));
        assert!(!is_local_path("s3:path"));
        assert!(!is_local_path("folder:name/file.txt"));
    }
}
