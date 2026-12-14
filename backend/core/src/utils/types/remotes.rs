use crate::utils::types::jobs::{JobStatus, JobType};
use crate::utils::types::origin::Origin;
use crate::utils::types::starter::Starter;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::RwLock;

pub const SOURCE_KEYS: &[&str] = &["source", "srcFs", "path1", "fs", "url"];
pub const DEST_KEYS: &[&str] = &["dest", "dstFs", "path2", "mountPoint"];

/// The non-empty paths stored under `key` of an rclone config: one string, or a list of them.
#[must_use]
pub fn paths_at(rclone: &Value, key: &str) -> Vec<String> {
    match rclone.get(key) {
        Some(Value::String(path)) if !path.is_empty() => vec![path.clone()],
        Some(Value::Array(paths)) => paths
            .iter()
            .filter_map(|path| path.as_str())
            .filter(|path| !path.is_empty())
            .map(str::to_string)
            .collect(),
        _ => vec![],
    }
}

/// The paths an operation reads from: those under the first of [`SOURCE_KEYS`] that holds any.
#[must_use]
pub fn source_paths(rclone: &Value) -> Vec<String> {
    SOURCE_KEYS
        .iter()
        .map(|key| paths_at(rclone, key))
        .find(|paths| !paths.is_empty())
        .unwrap_or_default()
}

/// The path an operation writes to: the first one under the first of [`DEST_KEYS`] that holds any.
#[must_use]
pub fn dest_path(rclone: &Value) -> Option<String> {
    DEST_KEYS
        .iter()
        .find_map(|key| paths_at(rclone, key).into_iter().next())
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct MountedRemote {
    pub fs: String,
    pub mount_point: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starter: Option<Starter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execute_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<Origin>,
    /// When rclone mounted it (`MountedOn` of `mount/listmounts`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mounted_on: Option<DateTime<Utc>>,
    /// The `mountType` it was started with. rclone does not report it, so it is unknown for a
    /// mount this app did not start, or one started without choosing a type.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mount_type: Option<String>,
}

impl MountedRemote {
    #[must_use]
    pub fn new(fs: impl Into<String>, mount_point: impl Into<String>) -> Self {
        Self {
            fs: fs.into(),
            mount_point: mount_point.into(),
            starter: None,
            execute_id: None,
            origin: None,
            mounted_on: None,
            mount_type: None,
        }
    }

    /// One entry of the `mountPoints` list of `mount/listmounts`.
    #[must_use]
    pub fn from_listmounts_entry(entry: &Value) -> Option<Self> {
        let mut mount = Self::new(entry["Fs"].as_str()?, entry["MountPoint"].as_str()?);
        mount.mounted_on = serde_json::from_value(entry["MountedOn"].clone()).ok();
        Some(mount)
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct ServeInstance {
    pub id: String,
    pub addr: String,
    pub params: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starter: Option<Starter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execute_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<Origin>,
}

impl ServeInstance {
    #[must_use]
    pub fn new(id: impl Into<String>, addr: impl Into<String>, params: Value) -> Self {
        Self {
            id: id.into(),
            addr: addr.into(),
            params,
            starter: None,
            execute_id: None,
            origin: None,
        }
    }
}

/// Unified response returned when starting any operation (mount, serve, sync, etc.)
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OperationExecutionResult {
    pub execute_id: String,
    pub origin: Origin,
    pub operation_type: OperationType,
    pub remote_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starter: Option<Starter>,
    pub success: bool,
    pub status: JobStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub start_time: DateTime<Utc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub job_id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub serve_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub serve_addr: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mount_point: Option<String>,
}

#[derive(Debug)]
pub struct RemoteCache {
    /// The backend's remote names; none until they were read once.
    pub remotes: RwLock<Option<Vec<String>>>,
    pub configs: RwLock<serde_json::Value>,
    pub mounted: RwLock<Vec<MountedRemote>>,
    pub serves: RwLock<Vec<ServeInstance>>,
    /// What the app wrote down about the mounts and serves of this backend's rclone process.
    pub(crate) started: parking_lot::Mutex<crate::rclone::state::started::StartedState>,
}

#[derive(Debug, Deserialize)]
pub struct ListOptions {
    #[serde(flatten)]
    pub extra: std::collections::HashMap<String, serde_json::Value>,
}

#[derive(Debug, serde::Deserialize, serde::Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileParams {
    pub remote_name: String,
    pub profile_name: String,
    /// Expected owner for scheduled execution; omitted by interactive callers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backend_name: Option<String>,
    pub source: Option<crate::utils::types::origin::Origin>,
    pub no_cache: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scoped_targets: Option<Vec<(String, String)>>,
    #[serde(skip)]
    pub execute_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    /// Whether to read the local Windows source from a shadow copy.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub use_vss: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub auto_start: bool,
    /// Seconds to wait after startup before an auto-start profile launches.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_start_delay: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cron_enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cron_expression: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watch_enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watch_delay: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watch_changed_only: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vfs_profile: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter_profile: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backend_profile: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime_remote_profile: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Default)]
pub struct ProfileConfig {
    #[serde(default)]
    pub app: AppConfig,
    #[serde(default)]
    pub rclone: Value,
}

impl ProfileConfig {
    /// Parse a profile config value, handling both partitioned `{app, rclone}` and flat formats.
    /// Malformed `app` settings are an error rather than silently dropping schedules and profile links.
    pub fn parse_from_value(val: &serde_json::Value) -> Result<Self, serde_json::Error> {
        if val.get("app").is_some() || val.get("rclone").is_some() {
            Self::deserialize(val)
        } else {
            Ok(Self {
                app: AppConfig::deserialize(val)?,
                rclone: val.clone(),
            })
        }
    }

    /// Return the raw source value (String or Array) if present in `rclone` config.
    #[must_use]
    pub fn source_value(&self) -> Option<&Value> {
        if let Value::Object(ref map) = self.rclone {
            SOURCE_KEYS.iter().find_map(|&key| map.get(key))
        } else {
            None
        }
    }

    /// Return the raw destination value if present in `rclone` config.
    #[must_use]
    pub fn dest_value(&self) -> Option<&Value> {
        if let Value::Object(ref map) = self.rclone {
            DEST_KEYS.iter().find_map(|&key| map.get(key))
        } else {
            None
        }
    }

    /// Return the destination path as a string slice if present.
    #[must_use]
    pub fn dest_str(&self) -> Option<&str> {
        self.dest_value().and_then(Value::as_str)
    }

    /// Return the source path as a string slice if present (or the first element if array).
    #[must_use]
    pub fn source_str(&self) -> Option<&str> {
        match self.source_value() {
            Some(Value::String(s)) => Some(s.as_str()),
            Some(Value::Array(arr)) => arr.first().and_then(Value::as_str),
            _ => None,
        }
    }
}

/// All operational profile config types and settings section keys.
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum OperationType {
    #[serde(alias = "Mount")]
    Mount,
    #[serde(alias = "Sync")]
    Sync,
    #[serde(alias = "Copy")]
    Copy,
    #[serde(alias = "Move")]
    Move,
    #[serde(alias = "Bisync")]
    Bisync,
    #[serde(alias = "Serve")]
    Serve,
    #[serde(alias = "Check")]
    Check,
    #[serde(alias = "Delete")]
    Delete,
    #[serde(alias = "Copyurl")]
    Copyurl,
    #[serde(alias = "Archivecreate")]
    Archivecreate,
    #[serde(alias = "Cryptcheck")]
    Cryptcheck,
    #[serde(alias = "Index")]
    Index,
}

impl OperationType {
    /// The JSON key in `RemoteSettings` (e.g. `"mountConfigs"`)
    pub const fn config_key(self) -> &'static str {
        match self {
            Self::Mount => "mountConfigs",
            Self::Sync => "syncConfigs",
            Self::Copy => "copyConfigs",
            Self::Move => "moveConfigs",
            Self::Bisync => "bisyncConfigs",
            Self::Serve => "serveConfigs",
            Self::Check => "checkConfigs",
            Self::Delete => "deleteConfigs",
            Self::Copyurl => "copyurlConfigs",
            Self::Archivecreate => "archivecreateConfigs",
            Self::Cryptcheck => "cryptcheckConfigs",
            Self::Index => "indexConfigs",
        }
    }

    /// Maps the operation to its corresponding `JobType`, if applicable.
    pub fn as_job_type(self) -> Option<JobType> {
        match self {
            Self::Mount => Some(JobType::Mount),
            Self::Sync => Some(JobType::Sync),
            Self::Copy => Some(JobType::Copy),
            Self::Move => Some(JobType::Move),
            Self::Bisync => Some(JobType::Bisync),
            Self::Check => Some(JobType::Check),
            Self::Delete => Some(JobType::Delete),
            Self::Copyurl => Some(JobType::CopyUrl),
            Self::Archivecreate => Some(JobType::ArchiveCreate),
            Self::Cryptcheck => Some(JobType::CryptCheck),
            Self::Index => Some(JobType::Index),
            Self::Serve => None,
        }
    }

    /// Maps the operation to its Rclone RC endpoint, if applicable.
    pub fn endpoint(self) -> Option<&'static str> {
        match self {
            Self::Sync => Some(crate::rclone::endpoints::sync::SYNC),
            Self::Copy => Some(crate::rclone::endpoints::sync::COPY),
            Self::Move => Some(crate::rclone::endpoints::sync::MOVE),
            Self::Bisync => Some(crate::rclone::endpoints::sync::BISYNC),
            Self::Check => Some(crate::rclone::endpoints::operations::CHECK),
            Self::Delete => Some(crate::rclone::endpoints::operations::DELETE),
            Self::Copyurl => Some(crate::rclone::endpoints::operations::COPYURL),
            Self::Cryptcheck => Some(crate::rclone::endpoints::operations::CRYPTCHECK),
            Self::Archivecreate => Some(crate::rclone::endpoints::operations::ARCHIVE),
            Self::Index => Some(crate::rclone::endpoints::operations::INDEX),
            Self::Mount | Self::Serve => None,
        }
    }

    /// Whether the operation needs a destination. Delete and Index work on their sources alone.
    pub fn takes_destination(self) -> bool {
        !matches!(self, Self::Delete | Self::Index)
    }

    /// Whether the operation runs as an rclone job (everything but mount and serve). These are
    /// also the operations a schedule or a folder watcher can start.
    pub fn is_transfer(self) -> bool {
        !matches!(self, Self::Mount | Self::Serve)
    }

    /// Return the string representation.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Mount => "mount",
            Self::Sync => "sync",
            Self::Copy => "copy",
            Self::Move => "move",
            Self::Bisync => "bisync",
            Self::Serve => "serve",
            Self::Check => "check",
            Self::Delete => "delete",
            Self::Copyurl => "copyurl",
            Self::Archivecreate => "archivecreate",
            Self::Cryptcheck => "cryptcheck",
            Self::Index => "index",
        }
    }

    /// All operational config keys (for iteration, deletion detection, etc.)
    pub const ALL: &[Self] = &[
        Self::Mount,
        Self::Sync,
        Self::Copy,
        Self::Move,
        Self::Bisync,
        Self::Serve,
        Self::Check,
        Self::Delete,
        Self::Copyurl,
        Self::Archivecreate,
        Self::Cryptcheck,
        Self::Index,
    ];
}

impl std::str::FromStr for OperationType {
    type Err = ();

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::ALL
            .iter()
            .copied()
            .find(|op| op.as_str() == s)
            .ok_or(())
    }
}

impl std::fmt::Display for OperationType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Mount => write!(f, "Mount"),
            Self::Sync => write!(f, "Sync"),
            Self::Copy => write!(f, "Copy"),
            Self::Move => write!(f, "Move"),
            Self::Bisync => write!(f, "Bisync"),
            Self::Serve => write!(f, "Serve"),
            Self::Check => write!(f, "Check"),
            Self::Delete => write!(f, "Delete"),
            Self::Copyurl => write!(f, "Copyurl"),
            Self::Archivecreate => write!(f, "Archivecreate"),
            Self::Cryptcheck => write!(f, "Cryptcheck"),
            Self::Index => write!(f, "Index"),
        }
    }
}

/// Helper profile config section keys.
pub mod helper_config_keys {
    pub const VFS: &str = "vfsConfigs";
    pub const FILTER: &str = "filterConfigs";
    pub const BACKEND: &str = "backendConfigs";
    pub const RUNTIME_REMOTE: &str = "runtimeRemoteConfigs";

    /// All helper config keys.
    pub const ALL: &[&str] = &[VFS, FILTER, BACKEND, RUNTIME_REMOTE];
}

/// Keys that belong in the `app` partition (vs `rclone`).
pub const APP_PARTITION_KEYS: &[&str] = &[
    "useVss",
    "autoStart",
    "autoStartDelay",
    "cronEnabled",
    "cronExpression",
    "watchEnabled",
    "watchDelay",
    "watchChangedOnly",
    "showOnTray", // Legacy profile metadata; never forward it as an rclone option.
    "vfsProfile",
    "filterProfile",
    "backendProfile",
    "runtimeRemoteProfile",
];

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primary_actions: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_actions: Option<Vec<String>>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mount_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub move_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bisync_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub serve_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delete_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copyurl_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archivecreate_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cryptcheck_configs: Option<std::collections::HashMap<String, ProfileConfig>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index_configs: Option<std::collections::HashMap<String, ProfileConfig>>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter_configs: Option<std::collections::HashMap<String, serde_json::Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backend_configs: Option<std::collections::HashMap<String, serde_json::Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vfs_configs: Option<std::collections::HashMap<String, serde_json::Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime_remote_configs: Option<std::collections::HashMap<String, serde_json::Value>>,

    #[cfg(feature = "tray")]
    #[serde(default)]
    pub show_on_tray: bool,
}

impl RemoteSettings {
    /// Load settings for a specific remote and parse them type-safely.
    pub fn load(
        manager: &crate::services::settings::AppSettingsManager,
        remote_name: &str,
    ) -> Result<Self, String> {
        let remotes = manager
            .sub_settings("remotes")
            .map_err(|e| format!("Failed to get remotes sub-settings: {e}"))?;
        let val = remotes
            .get_value(remote_name)
            .map_err(|_| format!("Remote '{remote_name}' settings not found"))?;
        serde_json::from_value(val).map_err(|e| format!("Invalid remote settings format: {e}"))
    }

    /// Load settings for all stored remotes and parse them type-safely into a Map.
    ///
    /// Each entry is keyed by the remote it was saved for (its `name`), not by its file
    /// name: on a case-insensitive file system (macOS, Windows) `mega.json` also holds
    /// the settings saved for `Mega`. A file named exactly after the remote wins over one
    /// that only differs in case; an entry without a `name` keeps its file name.
    pub fn load_all(
        manager: &crate::services::settings::AppSettingsManager,
    ) -> std::collections::HashMap<String, Self> {
        let remotes = match manager.sub_settings("remotes") {
            Ok(r) => r,
            Err(error) => {
                log::error!("Remote settings are unavailable: {error}");
                return std::collections::HashMap::new();
            }
        };
        let all_values = remotes.get_all_values().unwrap_or_else(|error| {
            log::error!("Failed to read the saved remote settings: {error}");
            Default::default()
        });
        let mut by_remote = std::collections::HashMap::new();
        for (key, val) in all_values {
            let settings = match serde_json::from_value::<Self>(val) {
                Ok(settings) => settings,
                Err(error) => {
                    log::error!("Ignoring the saved settings of remote '{key}': {error}");
                    continue;
                }
            };
            let remote = match settings.name.as_deref() {
                Some(name) if !name.is_empty() => name.to_string(),
                _ => key.clone(),
            };
            if remote == key || !by_remote.contains_key(&remote) {
                by_remote.insert(remote, settings);
            }
        }
        by_remote
    }

    /// Returns the profile configs map for the given operation type.
    pub fn get_configs(
        &self,
        op: OperationType,
    ) -> Option<&std::collections::HashMap<String, ProfileConfig>> {
        match op {
            OperationType::Mount => self.mount_configs.as_ref(),
            OperationType::Sync => self.sync_configs.as_ref(),
            OperationType::Copy => self.copy_configs.as_ref(),
            OperationType::Move => self.move_configs.as_ref(),
            OperationType::Bisync => self.bisync_configs.as_ref(),
            OperationType::Serve => self.serve_configs.as_ref(),
            OperationType::Check => self.check_configs.as_ref(),
            OperationType::Delete => self.delete_configs.as_ref(),
            OperationType::Copyurl => self.copyurl_configs.as_ref(),
            OperationType::Archivecreate => self.archivecreate_configs.as_ref(),
            OperationType::Cryptcheck => self.cryptcheck_configs.as_ref(),
            OperationType::Index => self.index_configs.as_ref(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn load_all_keys_settings_by_the_remote_they_were_saved_for() {
        let directory = tempfile::tempdir().unwrap();
        let manager =
            crate::services::settings::manager::create_settings_manager(directory.path()).unwrap();
        let remotes = manager.sub_settings("remotes").unwrap();
        let mount = |fs: &str| serde_json::json!({ "Default": { "rclone": { "fs": fs } } });
        // Saved for `Mega` on macOS into an existing `mega.json`.
        remotes
            .set(
                "mega",
                &serde_json::json!({ "name": "Mega", "mountConfigs": mount("Mega:/") }),
            )
            .unwrap();
        // Two files for `Drive`: the one named exactly after it wins.
        remotes
            .set(
                "drive",
                &serde_json::json!({ "name": "Drive", "mountConfigs": mount("old:") }),
            )
            .unwrap();
        remotes
            .set(
                "Drive",
                &serde_json::json!({ "name": "Drive", "mountConfigs": mount("Drive:") }),
            )
            .unwrap();
        // No `name` (written before it was stored): keyed by its file name.
        remotes
            .set("box", &serde_json::json!({ "mountConfigs": mount("box:") }))
            .unwrap();

        let all = RemoteSettings::load_all(&manager);
        let mut names: Vec<_> = all.keys().map(String::as_str).collect();
        names.sort_unstable();
        assert_eq!(names, ["Drive", "Mega", "box"]);
        let fs = |remote: &str| {
            all[remote].mount_configs.as_ref().unwrap()["Default"].rclone["fs"].clone()
        };
        assert_eq!(fs("Mega"), "Mega:/");
        assert_eq!(fs("Drive"), "Drive:");
        assert_eq!(fs("box"), "box:");
    }

    #[test]
    fn listmounts_entry_reads_the_mount_time_and_skips_entries_without_a_path() {
        let entry = serde_json::json!({
            "Fs": "drive:", "MountPoint": "/mnt/drive", "MountedOn": "2026-11-19T10:00:00.123456789+01:00"
        });
        let mount = MountedRemote::from_listmounts_entry(&entry).unwrap();
        assert_eq!(mount.fs, "drive:");
        assert_eq!(
            mount.mounted_on.map(|t| t.to_rfc3339()),
            Some("2026-11-19T09:00:00.123456789+00:00".to_string())
        );
        assert_eq!(mount.mount_type, None);

        // A missing or malformed time is unknown, not an error.
        for entry in [
            serde_json::json!({"Fs": "drive:", "MountPoint": "/mnt"}),
            serde_json::json!({"Fs": "drive:", "MountPoint": "/mnt", "MountedOn": "yesterday"}),
        ] {
            assert_eq!(
                MountedRemote::from_listmounts_entry(&entry)
                    .unwrap()
                    .mounted_on,
                None
            );
        }
        assert!(
            MountedRemote::from_listmounts_entry(&serde_json::json!({"Fs": "drive:"})).is_none()
        );
    }

    #[test]
    fn parse_from_value_reads_both_shapes_and_rejects_malformed_app_settings() {
        let flat = ProfileConfig::parse_from_value(
            &serde_json::json!({"cronEnabled": true, "srcFs": "/src"}),
        )
        .unwrap();
        assert_eq!(flat.app.cron_enabled, Some(true));
        assert_eq!(flat.source_str(), Some("/src"));

        let partitioned = ProfileConfig::parse_from_value(
            &serde_json::json!({"app": {"vfsProfile": "Fast"}, "rclone": {"srcFs": "/src"}}),
        )
        .unwrap();
        assert_eq!(partitioned.app.vfs_profile.as_deref(), Some("Fast"));

        assert!(
            ProfileConfig::parse_from_value(&serde_json::json!({"cronEnabled": "yes"})).is_err()
        );
        assert!(
            ProfileConfig::parse_from_value(&serde_json::json!({"app": {"watchDelay": "soon"}}))
                .is_err()
        );
    }
    use serde_json::json;

    #[test]
    fn default_app_config_does_not_materialize_auto_start_on_save() {
        for value in [json!({}), json!({"autoStart": false})] {
            let app: AppConfig = serde_json::from_value(value).unwrap();
            assert!(!app.auto_start);
            assert_eq!(serde_json::to_value(&app).unwrap(), json!({}));
        }
        let profile: ProfileConfig = serde_json::from_value(json!({
            "app": {}, "rclone": {"fs": "drive:"}
        }))
        .unwrap();
        assert_eq!(
            serde_json::to_value(profile).unwrap(),
            json!({
                "app": {}, "rclone": {"fs": "drive:"}
            })
        );
        let app: AppConfig = serde_json::from_value(json!({"autoStart": true})).unwrap();
        assert!(app.auto_start);
        assert_eq!(
            serde_json::to_value(app).unwrap(),
            json!({"autoStart": true})
        );
    }

    #[test]
    fn auto_start_delay_is_optional_and_round_trips() {
        let app: AppConfig = serde_json::from_value(json!({"autoStart": true})).unwrap();
        assert_eq!(app.auto_start_delay, None);

        let app: AppConfig =
            serde_json::from_value(json!({"autoStart": true, "autoStartDelay": 30})).unwrap();
        assert_eq!(app.auto_start_delay, Some(30));
        assert_eq!(
            serde_json::to_value(&app).unwrap(),
            json!({"autoStart": true, "autoStartDelay": 30})
        );

        assert!(serde_json::from_value::<AppConfig>(json!({"autoStartDelay": -1})).is_err());
        assert!(serde_json::from_value::<AppConfig>(json!({"autoStartDelay": "soon"})).is_err());
    }

    #[test]
    fn tray_visibility_is_not_part_of_operation_profiles() {
        for visible in [true, false] {
            let settings: RemoteSettings = serde_json::from_value(json!({
                "showOnTray": visible,
                "syncConfigs": {"Default": {
                    "app": {"showOnTray": !visible}, "rclone": {"srcFs": "drive:"}
                }}
            }))
            .unwrap();
            let saved = serde_json::to_value(settings).unwrap();
            assert_eq!(saved["syncConfigs"]["Default"]["app"], json!({}));
            #[cfg(feature = "tray")]
            assert_eq!(saved["showOnTray"], visible);
        }
    }

    #[test]
    fn test_profile_config_source_dest_helpers() {
        let profile = ProfileConfig {
            app: AppConfig::default(),
            rclone: json!({
                "srcFs": "remote:bucket/folder",
                "dstFs": "/home/user/data",
            }),
        };

        assert_eq!(profile.source_str(), Some("remote:bucket/folder"));
        assert_eq!(profile.dest_str(), Some("/home/user/data"));

        // Array source test
        let array_profile = ProfileConfig {
            app: AppConfig::default(),
            rclone: json!({
                "source": ["first:path", "second:path"],
                "mountPoint": "/mnt/remote",
            }),
        };

        assert_eq!(array_profile.source_str(), Some("first:path"));
        assert_eq!(array_profile.dest_str(), Some("/mnt/remote"));

        // Empty / missing test
        let empty_profile = ProfileConfig::default();
        assert_eq!(empty_profile.source_str(), None);
        assert_eq!(empty_profile.dest_str(), None);
    }

    #[test]
    fn only_delete_and_index_work_without_a_destination() {
        let without: Vec<_> = OperationType::ALL
            .iter()
            .filter(|op| !op.takes_destination())
            .collect();
        assert_eq!(without, [&OperationType::Delete, &OperationType::Index]);
    }

    #[test]
    fn test_operation_config_keys_resolve_the_stored_profiles() {
        let settings: RemoteSettings = serde_json::from_value(json!({
            "syncConfigs": { "Arşiv & 旅行": { "rclone": { "srcFs": "drive:folder" } } },
            "copyConfigs": {},
        }))
        .unwrap();
        let serialized = serde_json::to_value(&settings).unwrap();
        for &op in OperationType::ALL {
            let configs = settings.get_configs(op);
            if let Some(configs) = configs {
                assert_eq!(
                    serde_json::to_value(configs).unwrap(),
                    serialized[op.config_key()]
                );
            } else {
                assert!(serialized[op.config_key()].is_null());
            }
        }
        let sync = settings.get_configs(OperationType::Sync).unwrap();
        assert_eq!(sync["Arşiv & 旅行"].source_str(), Some("drive:folder"));
        assert!(
            settings
                .get_configs(OperationType::Copy)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn test_remote_settings_get_configs() {
        let mut settings = RemoteSettings::default();
        let mut sync_map = std::collections::HashMap::new();
        sync_map.insert("default".to_string(), ProfileConfig::default());
        settings.sync_configs = Some(sync_map);

        assert!(settings.get_configs(OperationType::Sync).is_some());
        assert_eq!(settings.get_configs(OperationType::Sync).unwrap().len(), 1);
        assert!(settings.get_configs(OperationType::Copy).is_none());
    }

    #[test]
    fn paths_are_read_from_a_string_or_a_list_and_blanks_are_dropped() {
        let rclone = serde_json::json!({
            "one": "/a",
            "many": ["/b", "", 7, "/c"],
            "empty": "",
            "none": [],
            "wrong": 7
        });
        assert_eq!(paths_at(&rclone, "one"), vec!["/a"]);
        assert_eq!(paths_at(&rclone, "many"), vec!["/b", "/c"]);
        for key in ["empty", "none", "wrong", "missing"] {
            assert!(paths_at(&rclone, key).is_empty(), "{key}");
        }
        assert!(paths_at(&serde_json::json!("not an object"), "one").is_empty());
    }

    #[test]
    fn the_source_is_the_first_key_that_holds_any_path() {
        let rclone = serde_json::json!({"source": [], "srcFs": "/src", "path1": "/left"});
        assert_eq!(source_paths(&rclone), vec!["/src"]);

        let url = serde_json::json!({"url": ["https://a", "https://b"]});
        assert_eq!(source_paths(&url), vec!["https://a", "https://b"]);

        assert!(source_paths(&serde_json::json!({"dstFs": "/only-dest"})).is_empty());
    }

    #[test]
    fn the_destination_is_the_first_path_of_the_first_key_that_holds_any() {
        let rclone =
            serde_json::json!({"dest": "", "dstFs": ["/one", "/two"], "mountPoint": "/mnt"});
        assert_eq!(dest_path(&rclone).as_deref(), Some("/one"));
        assert_eq!(dest_path(&serde_json::json!({"srcFs": "/src"})), None);
    }
}
