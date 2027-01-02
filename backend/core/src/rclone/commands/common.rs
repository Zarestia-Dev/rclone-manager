use std::collections::HashMap;

use crate::context::AppHandle;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::rclone::backend::{BackendManager, RcloneTransport, types::Backend};
use crate::rclone::endpoints::operations;
use crate::rclone::engine::error_mapper::map_rclone_error;
use crate::services::settings::AppSettingsManager;
use crate::utils::json_helpers::{
    DEFAULT_PROFILE_NAME, find_profile, is_default_profile, resolve_profile_options,
};
use crate::utils::json_helpers::{interpolate_shell_commands, interpolate_value};
use crate::utils::types::remotes::helper_config_keys;
use crate::utils::types::remotes::{OperationType, ProfileConfig};
use crate::utils::types::state::RcloneState;

/// Credential-related key fragments that are always masked in operation logs.
const SECRET_LOG_KEY_PARTS: &[&str] = &[
    "password",
    "passwd",
    "pass",
    "secret",
    "token",
    "credential",
    "auth",
    "session_id",
    "2fa",
    "api_key",
    "access_key",
    "accesskey",
    "private_key",
    "key_pem",
    "sas_url",
    "connection_string",
];

#[must_use]
pub fn transport(app: &AppHandle) -> std::sync::Arc<dyn crate::rclone::backend::RcloneTransport> {
    app.state::<RcloneState>().transport.clone()
}

pub fn ensure_group(payload: &mut Value, group: &str) {
    if let Some(obj) = payload.as_object_mut() {
        obj.entry("_group".to_string())
            .or_insert_with(|| json!(group));
    }
}

/// Resolve the captured daemon's OS, never the GUI host's OS for a remote backend.
pub async fn backend_os(app: &AppHandle, backend: &Backend) -> Result<String, String> {
    if backend.is_local {
        return Ok(std::env::consts::OS.to_string());
    }
    if let Some(os) = app
        .state::<BackendManager>()
        .get_runtime_os(&backend.name)
        .await
        && !os.is_empty()
    {
        return Ok(os);
    }
    let transport = crate::rclone::backend::routing_transport::RoutingTransport::for_backend(
        app.clone(),
        backend.clone(),
    );
    let version = transport
        .rpc(crate::rclone::endpoints::core::VERSION, None)
        .await
        .map_err(
            |error| crate::localized_error!("backendErrors.request.failed", "error" => error),
        )?;
    version.get("os").and_then(Value::as_str).filter(|os| !os.is_empty())
        .map(str::to_string)
        .ok_or_else(|| crate::localized_error!("backendErrors.request.failed", "error" => "Missing backend OS in core/version response"))
}

/// A validated operation snapshot and the backend that owns it.
pub struct ResolvedProfile {
    pub backend: Backend,
    pub params: CommonConfigParams,
}

/// Select and resolve a saved profile without converting it back to untyped JSON.
pub async fn resolve_profile_settings(
    app: &AppHandle,
    remote_name: &str,
    profile_name: &str,
    operation: OperationType,
    expected_backend: Option<&str>,
) -> Result<ResolvedProfile, String> {
    let manager = app.state::<AppSettingsManager>();
    let (backend, settings) = app
        .state::<BackendManager>()
        .active_remote_settings(manager.inner(), remote_name, expected_backend)
        .await?;
    let config = settings
        .get_configs(operation)
        .and_then(|profiles| profiles.get(profile_name))
        .ok_or_else(|| {
            format!(
                "{} profile '{profile_name}' for '{remote_name}' not found",
                operation.config_key()
            )
        })?;
    if config.app.use_vss && !matches!(operation, OperationType::Sync | OperationType::Copy) {
        return Err(crate::localized_error!(
            "backendErrors.backup.vssOperationUnsupported"
        ));
    }
    // Only provider-defined option collections cross the dynamic JSON boundary.
    let options = json!({
        "name": remote_name,
        "vfsConfigs": settings.vfs_configs,
        "filterConfigs": settings.filter_configs,
        "backendConfigs": settings.backend_configs,
        "runtimeRemoteConfigs": settings.runtime_remote_configs,
    });
    let params = parse_profile_config(config, &options)?;
    Ok(ResolvedProfile { backend, params })
}

/// Determines if the given fs path is a directory using operations/stat.
pub async fn is_directory(
    transport: &dyn RcloneTransport,
    fs_path: &str,
    runtime_remote_options: Option<&HashMap<String, Value>>,
    windows: bool,
) -> Result<bool, String> {
    let (base, mut remote) = split_file_path(fs_path, windows).ok_or_else(
        || crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => fs_path),
    )?;

    // Normalize remote path: rclone remote paths should not start with a slash.
    if base.ends_with(':') {
        remote = remote.trim_start_matches('/').to_string();
    }

    let payload = RclonePayloadBuilder::new()
        .insert("fs", base)
        .insert("remote", remote)
        .with_runtime_remote_options(runtime_remote_options)?
        .build();

    let val = transport
        .rpc(operations::STAT, Some(&payload))
        .await
        .map_err(|error| {
            log::warn!("Could not read {fs_path}: {error}");
            map_rclone_error(&error.to_string()).unwrap_or_else(
                || crate::localized_error!("backendErrors.request.failed", "error" => error),
            )
        })?;

    // rclone operations/stat returns { "item": { ... } }, or { "item": null } for a missing path
    let is_dir = val
        .get("item")
        .and_then(|item| item.get("IsDir"))
        .and_then(serde_json::Value::as_bool)
        .ok_or_else(|| crate::localized_error!("backendErrors.file.notFound", "path" => fs_path))?;

    Ok(is_dir)
}

/// Each remote's runtime options as a connection string prefix: (`drive:`, `drive,region='eu':`).
/// Every option is checked, whether a path uses its remote or not.
pub(crate) fn remote_connections(
    opts: Option<&HashMap<String, Value>>,
) -> Result<Vec<(String, String)>, String> {
    let mut connections = Vec::new();
    for (remote, options) in opts.into_iter().flatten() {
        let options = options.as_object().ok_or_else(
            || crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => remote),
        )?;
        let mut connection = remote.clone();
        for (key, value) in options {
            let invalid =
                || crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => key);
            if key.is_empty()
                || !key
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.')
            {
                return Err(invalid());
            }
            let value = match value {
                Value::String(value) => value.clone(),
                Value::Number(_) | Value::Bool(_) => value.to_string(),
                _ => return Err(invalid()),
            };
            connection.push_str(&format!(",{key}='{}'", value.replace('\'', "''")));
        }
        connections.push((format!("{remote}:"), format!("{connection}:")));
    }
    Ok(connections)
}

/// `path` on its remote's connection string (`drive:dir` → `drive,region='eu':dir`).
pub(crate) fn connect_path(path: &str, connections: &[(String, String)]) -> String {
    connections
        .iter()
        .find_map(|(prefix, connection)| {
            path.strip_prefix(prefix.as_str())
                .map(|root| format!("{connection}{root}"))
        })
        .unwrap_or_else(|| path.to_string())
}

/// Common resolved parameters used by mount, sync, copy, etc.
pub struct CommonConfigParams {
    pub use_vss: bool,
    pub source: Vec<String>,
    pub dest: String,
    pub rclone_config: Value,
    pub vfs_options: Option<HashMap<String, Value>>,
    pub filter_options: Option<HashMap<String, Value>>,
    pub backend_options: Option<HashMap<String, Value>>,
    pub runtime_remote_options: Option<HashMap<String, Value>>,
}

/// rclone's options that only work process-wide, without separators as [`drop_global_options`]
/// compares them. Set on one call they never did anything, and from 1.77 rclone refuses the call.
const GLOBAL_ONLY_OPTIONS: [&str; 7] = [
    "bwlimit",
    "fscacheexpireduration",
    "fscacheexpireinterval",
    "maxbuffermemory",
    "tpslimit",
    "tpslimitburst",
    "usemmap",
];

/// Leaves the [`GLOBAL_ONLY_OPTIONS`] a profile was saved with (new remotes were given
/// `max_buffer_memory`) out of an RC call, under their flag name or their `_config` name.
pub(crate) fn drop_global_options(body: &mut serde_json::Map<String, Value>) {
    let keep = |key: &String, _: &mut Value| {
        let name = key.replace(['_', '-'], "").to_ascii_lowercase();
        let global = GLOBAL_ONLY_OPTIONS.contains(&name.as_str());
        if global {
            log::warn!("Option {key} only works process-wide; it is left out of this call");
        }
        !global
    };
    body.retain(keep);
    if let Some(config) = body.get_mut("_config").and_then(Value::as_object_mut) {
        config.retain(keep);
    }
}

/// Builder for constructing rclone RC command payloads with uniform config layering.
///
/// Handles:
/// - Unpacking unpartitioned / legacy `rclone_config` maps.
/// - Separating flat options (starting with lowercase, e.g. `exclude`, `vfs_cache_mode`, `allow_other`)
///   into the top-level payload map for Rclone flat option support.
/// - Routing PascalCase / structured options into nested blocks (`_config`, `_filter`, `vfsOpt`, `mountOpt`).
/// - Merging `runtime_remote_options` overrides.
/// - Merging profile blocks (`vfs_options`, `filter_options`, `backend_options`).
#[derive(Default, Debug, Clone)]
pub struct RclonePayloadBuilder {
    body: serde_json::Map<String, Value>,
}

impl RclonePayloadBuilder {
    #[must_use]
    pub fn new() -> Self {
        Self {
            body: serde_json::Map::new(),
        }
    }

    #[must_use]
    pub fn from_rclone_config(config: &Value) -> Self {
        let mut builder = Self::new();
        builder.merge_rclone_config(config);
        builder
    }

    pub fn insert(&mut self, key: impl Into<String>, val: impl Into<Value>) -> &mut Self {
        self.body.insert(key.into(), val.into());
        self
    }

    #[must_use]
    pub fn get(&self, key: &str) -> Option<&Value> {
        self.body.get(key)
    }

    pub fn merge_rclone_config(&mut self, config: &Value) -> &mut Self {
        if let Some(extra) = config.as_object() {
            let mut legacy_mount = serde_json::Map::new();
            let mut legacy_vfs = serde_json::Map::new();
            let mut legacy_filter = serde_json::Map::new();
            let mut legacy_config = serde_json::Map::new();

            let insert_normalized_block =
                |opts: &serde_json::Map<String, Value>,
                 target: &mut serde_json::Map<String, Value>| {
                    for (sub_k, sub_v) in opts {
                        let norm_sub = crate::utils::json_helpers::normalize_option_key(sub_k);
                        target.insert(norm_sub.into_owned(), sub_v.clone());
                    }
                };

            for (k, v) in extra {
                if crate::utils::json_helpers::is_path_key(k)
                    || k == "app"
                    || crate::utils::types::remotes::APP_PARTITION_KEYS.contains(&k.as_str())
                {
                    continue;
                }
                if k == "mountOpt"
                    && let Some(opts) = v.as_object()
                {
                    insert_normalized_block(opts, &mut legacy_mount);
                } else if k == "vfsOpt"
                    && let Some(opts) = v.as_object()
                {
                    insert_normalized_block(opts, &mut legacy_vfs);
                } else if k == "_filter"
                    && let Some(opts) = v.as_object()
                {
                    insert_normalized_block(opts, &mut legacy_filter);
                } else if k == "_config"
                    && let Some(opts) = v.as_object()
                {
                    insert_normalized_block(opts, &mut legacy_config);
                } else {
                    let norm_k = crate::utils::json_helpers::normalize_option_key(k);
                    let target = if crate::utils::json_helpers::is_flat_option_key(k) {
                        &mut self.body
                    } else {
                        &mut legacy_config
                    };
                    target.insert(norm_k.into_owned(), v.clone());
                }
            }

            if !legacy_mount.is_empty() {
                self.body
                    .insert("mountOpt".to_string(), Value::Object(legacy_mount));
            }
            if !legacy_vfs.is_empty() {
                self.body
                    .insert("vfsOpt".to_string(), Value::Object(legacy_vfs));
            }
            if !legacy_filter.is_empty() {
                self.body
                    .insert("_filter".to_string(), Value::Object(legacy_filter));
            }
            if !legacy_config.is_empty() {
                self.body
                    .insert("_config".to_string(), Value::Object(legacy_config));
            }
        }
        self
    }

    pub fn with_runtime_remote_options(
        &mut self,
        opts: Option<&HashMap<String, Value>>,
    ) -> Result<&mut Self, String> {
        let connections = remote_connections(opts)?;
        for field in ["fs", "srcFs", "dstFs", "path1", "path2", "src", "dst"] {
            if let Some(path) = self.body.get(field).and_then(Value::as_str) {
                let path = connect_path(path, &connections);
                self.body.insert(field.to_string(), json!(path));
            }
        }
        Ok(self)
    }

    pub fn with_vfs_options(&mut self, opts: Option<&HashMap<String, Value>>) -> &mut Self {
        self.merge_options_block("vfsOpt", opts, false);
        self
    }

    pub fn with_filter_options(&mut self, opts: Option<&HashMap<String, Value>>) -> &mut Self {
        self.merge_options_block("_filter", opts, false);
        self
    }

    pub fn with_backend_options(&mut self, opts: Option<&HashMap<String, Value>>) -> &mut Self {
        self.merge_options_block("_config", opts, true);
        self
    }

    fn merge_options_block(
        &mut self,
        block_name: &str,
        opts: Option<&HashMap<String, Value>>,
        filter_empty: bool,
    ) {
        let Some(opts) = opts else {
            return;
        };
        let mut nested_map = match self.body.remove(block_name) {
            Some(Value::Object(options)) => options,
            _ => serde_json::Map::new(),
        };

        for (k, v) in opts {
            if filter_empty && (v.is_null() || matches!(v, Value::String(s) if s.is_empty())) {
                continue;
            }
            let norm_k = crate::utils::json_helpers::normalize_option_key(k);
            if crate::utils::json_helpers::is_flat_option_key(k) {
                self.body.insert(norm_k.into_owned(), v.clone());
            } else {
                nested_map.insert(k.clone(), v.clone());
            }
        }

        if !nested_map.is_empty() {
            self.body
                .insert(block_name.to_string(), Value::Object(nested_map));
        } else {
            self.body.remove(block_name);
        }
    }

    #[must_use]
    pub fn build(&mut self) -> Value {
        Value::Object(std::mem::take(&mut self.body))
    }

    pub fn as_map_mut(&mut self) -> &mut serde_json::Map<String, Value> {
        &mut self.body
    }
}

/// Context for bulk mount/serve stop operations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OperationContext {
    Normal,
    Shutdown,
}

impl OperationContext {
    #[must_use]
    pub fn is_shutdown(self) -> bool {
        matches!(self, Self::Shutdown)
    }
}

/// Return the remote prefix length, or None for a local path, following fspath.Parse.
fn remote_prefix_len(path: &str, windows: bool) -> Result<Option<usize>, ()> {
    if path.is_empty() {
        return Err(());
    }
    if !path.contains(':') {
        return Ok(None);
    }
    let offset = usize::from(path.starts_with(':'));
    let delimiter = offset + path[offset..].find([':', ',', '/', '\\']).ok_or(())?;
    if matches!(path.as_bytes()[delimiter], b'/' | b'\\') {
        return if offset == 0 { Ok(None) } else { Err(()) };
    }
    let name = &path[offset..delimiter];
    if name.is_empty()
        || name.starts_with([' ', '-'])
        || name.ends_with(' ')
        || !name
            .chars()
            .all(|ch| ch.is_alphanumeric() || "_.+@ -".contains(ch))
    {
        return Err(());
    }
    if path.as_bytes()[delimiter] == b':' {
        if windows && offset == 0 && name.len() == 1 && name.as_bytes()[0].is_ascii_alphabetic() {
            return Ok(None);
        }
        return Ok(Some(delimiter + 1));
    }

    let mut start = delimiter + 1;
    loop {
        let end = start + path[start..].find(['=', ',', ':']).ok_or(())?;
        let key = &path[start..end];
        if key.is_empty()
            || !key
                .bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == b'_' || ch == b'.')
        {
            return Err(());
        }
        let mut end = end;
        if path.as_bytes()[end] == b'=' {
            start = end + 1;
            let first = *path.as_bytes().get(start).ok_or(())?;
            if first == b'\'' || first == b'"' {
                end = start + 1;
                loop {
                    end += path[end..].find(char::from(first)).ok_or(())?;
                    end += 1;
                    if path.as_bytes().get(end) == Some(&first) {
                        end += 1; // Doubled quotes escape a quote.
                    } else {
                        break;
                    }
                }
                if !matches!(path.as_bytes().get(end), Some(b',' | b':')) {
                    return Err(());
                }
            } else {
                end = start + path[start..].find([',', ':']).ok_or(())?;
            }
        }
        if path.as_bytes()[end] == b':' {
            return Ok(Some(end + 1));
        }
        start = end + 1;
    }
}

fn normalize_fs_path(path: &str, windows: bool) -> String {
    if windows {
        path.replace('\\', "/")
    } else {
        path.to_string()
    }
}

/// Split a filesystem root without changing quoted connection options.
pub fn parse_fs(path: &str, windows: bool) -> Option<(String, String)> {
    Some(match remote_prefix_len(path, windows).ok()? {
        Some(end) => (
            path[..end].to_string(),
            normalize_fs_path(&path[end..], windows),
        ),
        None => (normalize_fs_path(path, windows), String::new()),
    })
}

/// Find delimiters outside rclone's quoted option values (doubled quotes escape a quote).
fn find_unquoted(value: &str, delimiter: char) -> Option<usize> {
    let mut quote = None;
    let mut value_start = false;
    let mut in_value = false;
    let mut chars = value.char_indices().peekable();
    while let Some((index, ch)) = chars.next() {
        if let Some(q) = quote {
            if ch == q {
                if chars.peek().is_some_and(|(_, next)| *next == q) {
                    chars.next();
                } else {
                    quote = None;
                }
            }
        } else if value_start && (ch == '\'' || ch == '"') {
            quote = Some(ch);
            value_start = false;
        } else if ch == delimiter {
            return Some(index);
        } else if ch == ',' {
            value_start = false;
            in_value = false;
        } else {
            value_start = ch == '=' && !in_value;
            in_value |= ch == '=';
        }
    }
    None
}

/// Resolve a file as its parent filesystem plus its name on the target OS.
pub fn split_file_path(path: &str, windows: bool) -> Option<(String, String)> {
    if let Some(end) = remote_prefix_len(path, windows).ok()? {
        let prefix = &path[..end];
        if (prefix == ":local:" || prefix.starts_with(":local,")) && end < path.len() {
            // The anonymous local backend still takes a local filesystem root. Sending
            // its absolute path as `remote` instead would resolve it below the daemon CWD.
            let (parent, name) = split_local_file_path(&path[end..], windows);
            return Some((format!("{prefix}{parent}"), name));
        }
        return Some((prefix.to_string(), normalize_fs_path(&path[end..], windows)));
    }
    Some(split_local_file_path(path, windows))
}

fn split_local_file_path(path: &str, windows: bool) -> (String, String) {
    let path = normalize_fs_path(path, windows);
    if windows && let Some(unc) = path.strip_prefix("//") {
        let mut parts = unc.split('/');
        let server = parts.next();
        let share = parts.next();
        if server == Some("?") && share.is_some_and(|part| part.eq_ignore_ascii_case("UNC")) {
            parts.next();
            parts.next();
        }
        if parts.next().is_none() {
            return (path, String::new());
        }
    }
    if path.ends_with('/') {
        return (path, String::new());
    }
    match path.rfind('/') {
        Some(index) => {
            let drive_root = windows
                && (index == 2 || (index == 6 && path.starts_with("//?/")))
                && path.as_bytes()[index - 1] == b':'
                && path.as_bytes()[index - 2].is_ascii_alphabetic();
            let parent_end = if index == 0 || drive_root {
                index + 1
            } else {
                index
            };
            (
                path[..parent_end].to_string(),
                path[index + 1..].to_string(),
            )
        }
        None if windows && path.len() >= 2 && path.as_bytes()[1] == b':' => {
            (path[..2].to_string(), path[2..].to_string())
        }
        None => (".".into(), path),
    }
}

/// Flatten legacy UI section maps while preserving RC option blocks and their
/// precedence. `_config`, `_filter`, `mountOpt` and `vfsOpt` are RC data, not UI sections.
/// Inline runtime remote options are resolved separately and never forwarded as flags.
pub fn flatten_rclone_config(val: &Value) -> Value {
    if let Value::Object(map) = val {
        let mut flat = serde_json::Map::new();
        for (k, v) in map {
            if matches!(k.as_str(), "app" | "remotes" | "runtimeRemote")
                || crate::utils::types::remotes::APP_PARTITION_KEYS.contains(&k.as_str())
            {
                continue;
            }
            if matches!(k.as_str(), "vfs" | "filter" | "backend")
                && let Value::Object(sub_map) = v
            {
                for (sub_k, sub_v) in sub_map {
                    if crate::utils::types::remotes::APP_PARTITION_KEYS.contains(&sub_k.as_str()) {
                        continue;
                    }
                    let norm_sub = crate::utils::json_helpers::normalize_option_key(sub_k);
                    flat.insert(norm_sub.into_owned(), sub_v.clone());
                }
            } else {
                let norm_k = crate::utils::json_helpers::normalize_option_key(k);
                flat.insert(norm_k.into_owned(), v.clone());
            }
        }
        return Value::Object(flat);
    }
    val.clone()
}

pub fn parse_common_config(config: &Value, settings: &Value) -> Result<CommonConfigParams, String> {
    // Raw Quick Run/Workflow input is normalized once at this boundary.
    let profile = ProfileConfig::parse_from_value(config).map_err(
        |error| crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => error),
    )?;
    parse_profile_config(&profile, settings)
}

pub(crate) fn parse_profile_config(
    profile: &ProfileConfig,
    settings: &Value,
) -> Result<CommonConfigParams, String> {
    let mut app = profile.app.clone();
    for reference in [
        &mut app.vfs_profile,
        &mut app.filter_profile,
        &mut app.backend_profile,
        &mut app.runtime_remote_profile,
    ]
    .into_iter()
    .flatten()
    {
        *reference = interpolate_shell_commands(reference).into_owned();
    }
    let rclone = interpolate_value(&profile.rclone);
    let rclone_config = flatten_rclone_config(&rclone);

    let source = crate::utils::types::remotes::source_paths(&rclone_config);

    if source.is_empty() {
        return Err(
            crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => "Missing source path"),
        );
    }

    let dest = crate::utils::types::remotes::dest_path(&rclone_config).unwrap_or_default();

    Ok(CommonConfigParams {
        use_vss: app.use_vss,
        source,
        dest,
        rclone_config,
        vfs_options: resolve_profile_options(
            settings,
            app.vfs_profile.as_deref(),
            helper_config_keys::VFS,
        )?,
        filter_options: resolve_profile_options(
            settings,
            app.filter_profile.as_deref(),
            helper_config_keys::FILTER,
        )?,
        backend_options: resolve_profile_options(
            settings,
            app.backend_profile.as_deref(),
            helper_config_keys::BACKEND,
        )?,
        runtime_remote_options: resolve_runtime_remote_options(&app, &rclone, settings)?,
    })
}

pub fn resolve_runtime_remote_options(
    app: &crate::utils::types::remotes::AppConfig,
    rclone_config: &Value,
    settings: &Value,
) -> Result<Option<HashMap<String, Value>>, String> {
    let configs = settings
        .get(helper_config_keys::RUNTIME_REMOTE)
        .and_then(Value::as_object);
    let profile = app
        .runtime_remote_profile
        .as_deref()
        .unwrap_or(DEFAULT_PROFILE_NAME);
    let mut opts = if let Some(options) = configs.and_then(|configs| find_profile(configs, profile))
    {
        scoped_runtime_options(options, settings)?
    } else if is_default_profile(profile) {
        // Forms select Default even when its empty options were never persisted.
        // Like the other helper profiles, an absent Default means no overrides.
        HashMap::new()
    } else {
        return Err(
            crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => profile),
        );
    };
    if let Some(inline) = rclone_config
        .get("remotes")
        .or_else(|| rclone_config.get("runtimeRemote"))
    {
        for (remote, values) in scoped_runtime_options(inline, settings)? {
            let target = opts.entry(remote.clone()).or_insert_with(|| json!({}));
            let target = target.as_object_mut().ok_or_else(
                || crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => &remote),
            )?;
            let values = values.as_object().ok_or_else(
                || crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => &remote),
            )?;
            target.extend(values.clone());
        }
    }
    Ok((!opts.is_empty()).then_some(opts))
}

/// Accept legacy flat options only when the owning remote is known.
fn scoped_runtime_options(
    value: &Value,
    settings: &Value,
) -> Result<HashMap<String, Value>, String> {
    let invalid = || crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => "runtime remote options");
    let options = value.as_object().ok_or_else(invalid)?;
    if options.values().all(Value::is_object) {
        return Ok(options
            .iter()
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect());
    }
    if !options
        .values()
        .all(|value| value.is_string() || value.is_number() || value.is_boolean())
    {
        return Err(invalid());
    }
    let owner = settings
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.is_empty())
        .ok_or_else(invalid)?;
    Ok(HashMap::from([(
        owner.trim_end_matches(':').to_string(),
        value.clone(),
    )]))
}

/// Redact credentials independently of the optional privacy setting.
pub fn redact_value(val: &Value, app: &AppHandle) -> Value {
    let restrict_enabled = app
        .try_state::<AppSettingsManager>()
        .and_then(|manager| manager.inner().get("general.restrict").ok())
        .unwrap_or(false);
    redact_log_value(val, restrict_enabled)
}

fn secret_key(key: &str) -> bool {
    let key = key.trim_start_matches('-').replace('-', "_").to_lowercase();
    (key == "key" || key.ends_with("_key"))
        || SECRET_LOG_KEY_PARTS.iter().any(|part| key.contains(part))
}

/// Whether an option inside `value`, a connection string in another one, is a secret.
fn names_secret(value: &str, restrict: bool) -> bool {
    value.split('=').any(|before| {
        let start = before
            .rfind(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '_' || ch == '.'))
            .map_or(0, |at| at + 1);
        let key = &before[start..];
        before[..start].ends_with(',')
            && (secret_key(key) || (restrict && crate::utils::security::is_sensitive_field(key)))
    })
}

fn redact_log_value(val: &Value, restrict: bool) -> Value {
    match val {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, value)| {
                    let value = if secret_key(key)
                        || (restrict && crate::utils::security::is_sensitive_field(key))
                    {
                        json!("[REDACTED]")
                    } else {
                        redact_log_value(value, restrict)
                    };
                    (key.clone(), value)
                })
                .collect(),
        ),
        Value::Array(values) => {
            let mut redact_next = false;
            Value::Array(
                values
                    .iter()
                    .map(|value| {
                        let hidden = redact_next;
                        redact_next = value.as_str().is_some_and(|s| {
                            s.starts_with('-')
                                && !s.contains('=')
                                && (secret_key(s)
                                    || (restrict && crate::utils::security::is_sensitive_field(s)))
                        });
                        if hidden {
                            json!("[REDACTED]")
                        } else {
                            redact_log_value(value, restrict)
                        }
                    })
                    .collect(),
            )
        }
        Value::String(value) => {
            if value.starts_with('-')
                && let Some((key, _)) = value.split_once('=')
                && (secret_key(key)
                    || (restrict && crate::utils::security::is_sensitive_field(key)))
            {
                return json!(format!("{key}=[REDACTED]"));
            }
            // Runtime provider credentials are embedded in connection strings, not JSON keys.
            if let Some((base, remote)) = parse_fs(value, false)
                && base.ends_with(':')
                && base.contains(',')
            {
                let mut rest = &base[..base.len() - 1];
                let mut parts = Vec::new();
                loop {
                    let end = find_unquoted(rest, ',').unwrap_or(rest.len());
                    let part = &rest[..end];
                    parts.push(match part.split_once('=') {
                        Some((key, _))
                            if secret_key(key)
                                || (restrict
                                    && crate::utils::security::is_sensitive_field(key)) =>
                        {
                            format!("{key}='[REDACTED]'")
                        }
                        // The remote a crypt or union is made of, with options of its own.
                        Some((key, value)) if names_secret(value, restrict) => {
                            format!("{key}='[REDACTED]'")
                        }
                        _ => part.to_string(),
                    });
                    if end == rest.len() {
                        break;
                    }
                    rest = &rest[end + 1..];
                }
                return json!(format!("{}:{remote}", parts.join(",")));
            }
            val.clone()
        }
        _ => val.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_credentials_are_always_redacted() {
        for restrict in [false, true] {
            for key in [
                "key_pem",
                "key",
                "sas_url",
                "connection_string",
                "azureblob-key",
                "sftp-key-pem",
            ] {
                let object = json!({key: "fake-secret"});
                assert_eq!(redact_log_value(&object, restrict)[key], "[REDACTED]");
                for value in [
                    json!([format!("--{key}"), "fake-secret"]),
                    json!([format!("--{key}=fake-secret")]),
                    json!(format!(
                        "remote,{}='fake-secret':path",
                        key.replace('-', "_")
                    )),
                ] {
                    assert!(
                        !redact_log_value(&value, restrict)
                            .to_string()
                            .contains("fake-secret")
                    );
                }
            }
        }
    }

    #[test]
    fn redacts_credentials_of_a_remote_inside_another_one() {
        for fs in [
            ":crypt,remote=':s3,secret_access_key=hunter2:b':dir",
            r#":union,upstreams='"s3,secret_access_key=''hunter2'':a:ro" "drive:b:ro"':"#,
        ] {
            let shown = redact_log_value(&json!(fs), false).to_string();
            assert!(!shown.contains("hunter2"), "{shown}");
        }
        let plain = json!(r#":union,upstreams='"drive:a:ro" "box,region=''eu'':b:ro"':"#);
        assert_eq!(redact_log_value(&plain, false), plain);
    }

    #[test]
    fn redacts_credentials_in_connection_strings_and_cli_arguments() {
        for restrict in [false, true] {
            let payload = json!({
                "fs": "drive,password='PRIVATE_PASS',token='PRIVATE_TOKEN':folder",
                "srcFs": ":s3,secret_access_key='PRIVATE_KEY',endpoint='https://host':bucket",
                "password": "PRIVATE_FIELD",
                "arg": ["--password-command", "echo PRIVATE_COMMAND", "--s3-secret-access-key=PRIVATE_ARG", "--log-level=INFO"]
            });
            let result = redact_log_value(&payload, restrict);
            assert!(!result.to_string().contains("PRIVATE_"), "{result}");
            assert!(result["fs"].as_str().unwrap().ends_with(":folder"));
            assert_eq!(result["arg"][3], "--log-level=INFO");
            assert_eq!(result["arg"][1], "[REDACTED]");
        }
        assert_eq!(
            redact_log_value(&json!({"endpoint": "public-host"}), false)["endpoint"],
            "public-host"
        );
        assert_eq!(
            redact_log_value(&json!({"endpoint": "private-host"}), true)["endpoint"],
            "[REDACTED]"
        );
    }

    #[test]
    fn quoted_remote_paths_keep_colons_commas_and_escaped_quotes() {
        for connection in [
            "remote,password='a''b:c,d'",
            ":s3,endpoint=\"https://host\",token='x:y'",
            "remote,password=abc'def",
            "remote,password=abc='def",
        ] {
            let path = format!("{connection}:folder/ç.txt");
            assert_eq!(
                parse_fs(&path, false),
                Some((format!("{connection}:"), "folder/ç.txt".into()))
            );
            assert_eq!(split_file_path(&path, false), parse_fs(&path, false));
        }
    }

    #[test]
    fn inline_local_paths_keep_absolute_roots_and_connection_options() {
        let prefix = ":local,copy_links=false,links=false,no_check_updated=false:";
        for (path, parent, name, windows) in [
            (
                r"C:\ProgramData\VSS\snapshot\!!!_BackupData_!!!",
                "C:/ProgramData/VSS/snapshot",
                "!!!_BackupData_!!!",
                true,
            ),
            (r"D:\file.txt", "D:/", "file.txt", true),
            (r"D:\", "D:/", "", true),
            (
                r"\\server\share\file.txt",
                "//server/share",
                "file.txt",
                true,
            ),
            (
                "/snapshot/Žlté/file.txt",
                "/snapshot/Žlté",
                "file.txt",
                false,
            ),
            ("/snapshot/a:b.txt", "/snapshot", "a:b.txt", false),
            ("relative:name.txt", ".", "relative:name.txt", false),
            ("/", "/", "", false),
            ("", "", "", false),
        ] {
            assert_eq!(
                split_file_path(&format!("{prefix}{path}"), windows),
                Some((format!("{prefix}{parent}"), name.into())),
                "{path}"
            );
        }
        assert_eq!(
            split_file_path(":local:/snapshot/file.txt", false),
            Some((":local:/snapshot".into(), "file.txt".into()))
        );
        assert_eq!(
            split_file_path(":local,encoding='a:b,c':/snapshot/file.txt", false),
            Some((
                ":local,encoding='a:b,c':/snapshot".into(),
                "file.txt".into()
            ))
        );
    }

    #[test]
    fn file_paths_resolve_to_parent_and_name_on_each_platform() {
        for (path, parent, name) in [
            ("/tmp/a:b.txt", "/tmp", "a:b.txt"),
            ("/file.txt", "/", "file.txt"),
            ("relative/file.txt", "relative", "file.txt"),
            ("relative/a:b.txt", "relative", "a:b.txt"),
            ("./a:b.txt", ".", "a:b.txt"),
            ("file.txt", ".", "file.txt"),
            (r"C:\file.txt", "C:/", "file.txt"),
            (r"C:\folder\file.txt", "C:/folder", "file.txt"),
            (r"\\server\share\file.txt", "//server/share", "file.txt"),
            (r"\\server\share", "//server/share", ""),
            (r"\\?\UNC\server\share", "//?/UNC/server/share", ""),
            (r"\\?\unc\server\share", "//?/unc/server/share", ""),
            (r"\\?\C:\file.txt", "//?/C:/", "file.txt"),
            ("/", "/", ""),
            ("C:foo.txt", "C:", "foo.txt"),
        ] {
            assert_eq!(
                split_file_path(path, path.starts_with("C:") || path.starts_with(r"\\")),
                Some((parent.into(), name.into())),
                "{path}"
            );
        }
        assert!(split_file_path("", false).is_none());
    }

    #[test]
    fn builder_transfers_ownership_instead_of_cloning_payload() {
        let mut builder = RclonePayloadBuilder::new();
        builder.insert("value", "payload".repeat(100));
        let pointer = builder.get("value").unwrap().as_str().unwrap().as_ptr();
        let body = builder.build();
        assert_eq!(pointer, body["value"].as_str().unwrap().as_ptr());
        assert!(builder.get("value").is_none());
    }

    #[test]
    fn helper_options_preserve_existing_blocks_and_override_only_supplied_values() {
        let mut builder = RclonePayloadBuilder::from_rclone_config(&json!({
            "_config": {"Transfers": 4, "Checkers": 8, "LogFile": "旅行 & Arşiv/log.txt"},
            "_filter": {"IncludeRule": ["*.jpg"], "ExcludeRule": ["*.bak"]},
            "vfsOpt": {"CacheMode": "off"}
        }));
        let log_path_pointer = builder.get("_config").unwrap()["LogFile"]
            .as_str()
            .unwrap()
            .as_ptr();
        builder
            .with_backend_options(None)
            .with_backend_options(Some(&HashMap::from([
                ("Transfers".into(), json!(0)),
                ("Checkers".into(), Value::Null),
                ("LogFile".into(), json!("")),
                ("--check-first".into(), json!(false)),
            ])))
            .with_filter_options(Some(&HashMap::from([(
                "IncludeRule".into(),
                json!(["旅行/**"]),
            )])))
            .with_vfs_options(Some(&HashMap::from([
                ("CacheMode".into(), json!("full")),
                ("vfs-cache-mode".into(), json!("writes")),
            ])));
        let body = builder.build();
        assert_eq!(body["_config"]["Transfers"], 0);
        assert_eq!(body["_config"]["Checkers"], 8);
        assert_eq!(body["_config"]["LogFile"], "旅行 & Arşiv/log.txt");
        assert_eq!(
            body["_config"]["LogFile"].as_str().unwrap().as_ptr(),
            log_path_pointer
        );
        assert_eq!(body["check_first"], false);
        assert_eq!(body["_filter"]["IncludeRule"], json!(["旅行/**"]));
        assert_eq!(body["_filter"]["ExcludeRule"], json!(["*.bak"]));
        assert_eq!(body["vfsOpt"]["CacheMode"], "full");
        assert_eq!(body["vfs_cache_mode"], "writes");
    }

    #[test]
    fn inline_runtime_options_override_profiles_without_leaking_into_flags() {
        let config = json!({
            "app": {},
            "rclone": {
                "srcFs": "drive:旅行 & Arşiv",
                "dstFs": "/backup",
                "vfs": {"vfs-cache-mode": "full"},
                "_config": {"Transfers": 2},
                "remotes": {"drive": {"region": "eu"}},
                "runtimeRemote": {"drive": {"region": "ignored"}}
            }
        });
        let original = config.clone();
        let settings = json!({
            "runtimeRemoteConfigs": {"Default": {"drive": {"region": "us", "env_auth": true}}}
        });
        let common = parse_common_config(&config, &settings).unwrap();
        assert_eq!(config, original);
        assert_eq!(
            common.rclone_config,
            json!({
                "srcFs": "drive:旅行 & Arşiv",
                "dstFs": "/backup",
                "vfs_cache_mode": "full",
                "_config": {"Transfers": 2}
            })
        );
        assert_eq!(
            common.runtime_remote_options.as_ref().unwrap()["drive"],
            json!({"region": "eu", "env_auth": true})
        );
        let body = RclonePayloadBuilder::from_rclone_config(&common.rclone_config)
            .insert("srcFs", common.source[0].as_str())
            .insert("dstFs", common.dest)
            .with_runtime_remote_options(common.runtime_remote_options.as_ref())
            .unwrap()
            .build();
        assert_eq!(
            body["srcFs"],
            "drive,env_auth='true',region='eu':旅行 & Arşiv"
        );
        assert_eq!(body["dstFs"], "/backup");
        assert_eq!(body["_config"]["Transfers"], 2);
        assert!(body.get("remotes").is_none());
        assert!(body.get("runtimeRemote").is_none());
    }

    #[test]
    fn invalid_inline_options_preserve_source_and_helper_profile_error_priority() {
        let mut config = json!({
            "app": {"vfsProfile": "Missing profile"},
            "rclone": {"remotes": null}
        });
        let error = parse_common_config(&config, &json!({})).err().unwrap();
        assert!(error.contains("Missing source path"));
        config["rclone"]["fs"] = json!("drive:");
        let error = parse_common_config(&config, &json!({})).err().unwrap();
        assert!(error.contains("Missing profile: vfsConfigs.Missing profile"));
        config["app"] = json!({});
        let error = parse_common_config(&config, &json!({})).err().unwrap();
        assert!(error.contains("runtime remote options"));
    }

    #[test]
    fn legacy_and_scoped_inline_runtime_options_encode_the_same_payload() {
        let settings = json!({"name": "drive"});
        let paths = json!({"srcFs": "drive:photos", "dstFs": "/backup"});
        for inline in [
            json!({"runtimeRemote": {"region": "a'b,c", "env_auth": true}}),
            json!({"remotes": {"drive": {"region": "a'b,c", "env_auth": true}}}),
        ] {
            let mut config = paths.clone();
            config
                .as_object_mut()
                .unwrap()
                .extend(inline.as_object().unwrap().clone());
            let common =
                parse_common_config(&json!({"app": {}, "rclone": config}), &settings).unwrap();
            let mut builder = RclonePayloadBuilder::new();
            builder
                .insert("srcFs", "drive:photos")
                .insert("dstFs", "/backup");
            builder
                .with_runtime_remote_options(common.runtime_remote_options.as_ref())
                .unwrap();
            let body = builder.build();
            assert_eq!(
                body["srcFs"],
                "drive,env_auth='true',region='a''b,c':photos"
            );
            assert_eq!(body["dstFs"], "/backup");
        }
    }

    #[test]
    fn mount_and_serve_adapters_preserve_resolved_config_and_profiles() {
        let config = json!({
            "app": {
                "vfsProfile": "Custom",
                "filterProfile": "Custom",
                "backendProfile": "Custom"
            },
            "rclone": {
                "fs": "drive:Arşiv & 旅行",
                "mountPoint": "/mnt/drive",
                "mountType": "cmount",
                "type": "webdav",
                "transfers": 0,
                "read_only": false,
                "headers": ["X-Test: a,b", "X-Empty:"],
                "nested": {"empty": null, "paths": []}
            }
        });
        let settings = json!({
            "vfsConfigs": {"Custom": {"vfs_cache_mode": "full"}},
            "filterConfigs": {"Custom": {"IncludeRule": ["Arşiv/**", "旅行/**"]}},
            "backendConfigs": {"Custom": {"buffer_size": 0}}
        });
        let mount = crate::rclone::commands::mount::MountParams::from_common(
            "drive".into(),
            parse_common_config(&config, &settings).unwrap(),
        )
        .unwrap();
        let serve = crate::rclone::commands::serve::ServeParams::from_common(
            "drive".into(),
            parse_common_config(&config, &settings).unwrap(),
        );
        assert_eq!(mount.source, "drive:Arşiv & 旅行");
        assert_eq!(serve.source, mount.source);
        assert_eq!(mount.mount_point, "/mnt/drive");
        assert_eq!(mount.mount_type, "cmount");
        assert_eq!(serve.serve_type, "webdav");
        for (rclone, vfs, filter, backend) in [
            (
                &mount.rclone_config,
                &mount.vfs_options,
                &mount.filter_options,
                &mount.backend_options,
            ),
            (
                &serve.rclone_config,
                &serve.vfs_options,
                &serve.filter_options,
                &serve.backend_options,
            ),
        ] {
            assert_eq!(rclone, &config["rclone"]);
            assert_eq!(vfs.as_ref().unwrap()["vfs_cache_mode"], "full");
            assert_eq!(
                filter.as_ref().unwrap()["IncludeRule"],
                json!(["Arşiv/**", "旅行/**"])
            );
            assert_eq!(backend.as_ref().unwrap()["buffer_size"], 0);
        }
    }

    #[test]
    fn config_errors_preserve_the_missing_profile_and_invalid_field() {
        for key in [
            "vfsProfile",
            "filterProfile",
            "backendProfile",
            "runtimeRemoteProfile",
        ] {
            let mut config = json!({"app": {}, "rclone": {"fs": "drive:", "mountPoint": "/mnt"}});
            config["app"][key] = json!("MissingCustomProfile");
            let error = parse_common_config(&config, &json!({})).err().unwrap();
            assert!(error.contains("MissingCustomProfile"));
        }
        let malformed = json!({"app": {"watchDelay": "invalid"}, "rclone": {"fs": "drive:"}});
        assert!(parse_common_config(&malformed, &json!({})).is_err());
        assert!(
            parse_common_config(&json!({}), &json!({}))
                .err()
                .unwrap()
                .contains("Missing source path")
        );
    }

    /// Answers with the value, or fails with the message.
    struct StatTransport(Result<Value, &'static str>);

    #[async_trait::async_trait]
    impl RcloneTransport for StatTransport {
        async fn kind(&self) -> crate::rclone::backend::transport::TransportKind {
            crate::rclone::backend::transport::TransportKind::HttpDaemon
        }
        async fn rpc(
            &self,
            _: &str,
            _: Option<&Value>,
        ) -> Result<Value, crate::rclone::backend::BackendError> {
            self.0
                .clone()
                .map_err(|message| crate::rclone::backend::BackendError::Rpc {
                    endpoint: "operations/stat".into(),
                    status: 403,
                    message: message.into(),
                })
        }
        async fn read_file(
            &self,
            _: &str,
            _: &str,
            _: u64,
            _: u64,
        ) -> Result<Vec<u8>, crate::rclone::backend::BackendError> {
            Err(crate::rclone::backend::BackendError::Other("unused".into()))
        }
    }

    #[tokio::test]
    async fn source_type_requires_a_successful_stat_response() {
        for value in [true, false] {
            assert_eq!(
                is_directory(
                    &StatTransport(Ok(json!({"item": {"IsDir": value}}))),
                    "drive:path",
                    None,
                    false
                )
                .await
                .unwrap(),
                value
            );
        }
        for (answer, key) in [
            (Err("denied"), "backendErrors.request.failed"),
            // What rclone says about a remote whose sign-in ran out reaches the user in words.
            (
                Err(r#"empty token found - please run "rclone config reconnect drive:""#),
                "backendErrors.remote.authExpired",
            ),
            (Ok(json!({"item": null})), "backendErrors.file.notFound"),
            (Ok(json!({})), "backendErrors.file.notFound"),
        ] {
            let error = is_directory(&StatTransport(answer), "drive:path", None, false)
                .await
                .unwrap_err();
            assert!(error.contains(key), "{error}");
        }
    }

    #[test]
    fn empty_default_runtime_profile_requires_no_saved_options() {
        use crate::utils::types::remotes::AppConfig;
        for profile in [None, Some("Default".to_string())] {
            let app = AppConfig {
                runtime_remote_profile: profile,
                ..Default::default()
            };
            for settings in [json!({}), json!({"runtimeRemoteConfigs": {}})] {
                assert!(
                    resolve_runtime_remote_options(&app, &json!({}), &settings)
                        .unwrap()
                        .is_none()
                );
                let inline = json!({"remotes": {"drive": {"region": "a'b,c"}}});
                let options = resolve_runtime_remote_options(&app, &inline, &settings)
                    .unwrap()
                    .unwrap();
                assert_eq!(options["drive"], inline["remotes"]["drive"]);
            }
        }
    }

    #[test]
    fn missing_named_or_malformed_runtime_profiles_still_fail() {
        use crate::utils::types::remotes::AppConfig;
        for (profile, settings) in [
            ("Custom", json!({})),
            ("Custom", json!({"runtimeRemoteConfigs": {"Default": {}}})),
            (
                "Default",
                json!({"runtimeRemoteConfigs": {"Default": "invalid"}}),
            ),
        ] {
            let app = AppConfig {
                runtime_remote_profile: Some(profile.into()),
                ..Default::default()
            };
            let error = resolve_runtime_remote_options(&app, &json!({}), &settings).unwrap_err();
            assert!(error.contains("backendErrors.rclone.invalidFlags"));
        }
    }

    #[tokio::test]
    async fn profile_resolution_uses_operation_and_preserves_dynamic_options() {
        let directory = tempfile::tempdir().unwrap();
        let manager: AppSettingsManager = rcman::SettingsManager::builder("profile-test", "1.0.0")
            .with_config_dir(directory.path())
            .with_schema::<crate::services::settings::schema::AppSettings>()
            .with_sub_settings(rcman::SubSettingsConfig::new("remotes").with_profiles())
            .build()
            .unwrap();
        let sync = json!({"app": {}, "rclone": {"srcFs": "drive:photos", "dstFs": "/backup", "_config": {"Transfers": 2}}});
        let mount = json!({"app": {}, "rclone": {"fs": "drive:", "mountPoint": "/mount"}});
        manager
            .sub_settings("remotes")
            .unwrap()
            .set(
                "drive",
                &json!({
                    "syncConfigs": {"Daily": sync},
                    "mountConfigs": {"Daily": mount},
                    "runtimeRemoteConfigs": {"Default": {"drive": {"region": "a'b,c"}}}
                }),
            )
            .unwrap();
        let app = AppHandle::default();
        app.manage(manager);
        app.manage(BackendManager::new());
        for (operation, expected) in [(OperationType::Sync, sync), (OperationType::Mount, mount)] {
            let resolved = resolve_profile_settings(&app, "drive", "Daily", operation, None)
                .await
                .unwrap();
            assert_eq!(
                resolved.backend.name,
                crate::utils::constants::LOCAL_BACKEND_NAME
            );
            assert_eq!(
                resolved.params.source[0],
                if operation == OperationType::Sync {
                    "drive:photos"
                } else {
                    "drive:"
                }
            );
            assert_eq!(
                resolved.params.rclone_config.get("_config"),
                expected["rclone"].get("_config")
            );
            assert_eq!(
                resolved.params.runtime_remote_options.unwrap()["drive"]["region"],
                "a'b,c"
            );
        }
        for (operation, profile) in [
            (OperationType::Copy, "Daily"),
            (OperationType::Sync, "Missing"),
        ] {
            assert!(
                resolve_profile_settings(&app, "drive", profile, operation, None)
                    .await
                    .is_err()
            );
        }
        assert!(
            resolve_profile_settings(&app, "drive", "Daily", OperationType::Sync, Some("Other"))
                .await
                .is_err()
        );
    }

    #[test]
    fn resolved_profile_keeps_rc_blocks_through_actual_transfer_encoding() {
        use crate::rclone::commands::sync::{GenericTransferParams, lookup_dry_run};
        use crate::utils::types::remotes::OperationType;
        let profile = json!({
            "app": {"runtimeRemoteProfile":"Default"},
            "rclone": {"srcFs":"source:photos", "dstFs":"target:backup.zip", "format":"zip",
                "_config":{"DryRun":true,"Transfers":2}, "_filter":{"IncludeRule":["*.jpg"]}}
        });
        let settings =
            json!({"name":"source", "runtimeRemoteConfigs":{"Default":{"source":{"region":"us"}}}});
        let common = parse_common_config(&profile, &settings).unwrap();
        for operation in [
            OperationType::Sync,
            OperationType::Archivecreate,
            OperationType::Cryptcheck,
        ] {
            let body = GenericTransferParams {
                source: common.source[0].clone(),
                dest: common.dest.clone(),
                rclone_config: common.rclone_config.clone(),
                filter_options: common.filter_options.clone(),
                backend_options: common.backend_options.clone(),
                runtime_remote_options: common.runtime_remote_options.clone(),
                transfer_type: operation,
                is_dir: true,
                dry_run: Some(lookup_dry_run(
                    &common.rclone_config,
                    common.backend_options.as_ref(),
                    operation,
                )),
            }
            .to_rclone_body(false)
            .unwrap();
            assert_eq!(body["dry_run"], true);
            assert!(body["_config"].get("DryRun").is_none());
            assert_eq!(body["_config"]["Transfers"], 2);
            assert_eq!(body["_filter"]["IncludeRule"], json!(["*.jpg"]));
            let source_field = if operation == OperationType::Sync {
                "srcFs"
            } else {
                "src"
            };
            assert_eq!(body[source_field], "source,region='us':photos");
        }
    }

    #[test]
    fn runtime_profiles_resolve_the_same_before_and_after_migration() {
        let app = crate::utils::types::remotes::AppConfig::default();
        let flat = json!({"name":"drive", "runtimeRemoteConfigs":{"Default":{"region":"us", "env_auth":true}}});
        let migrated =
            crate::services::settings::remote::manager::migrate_to_multi_profile(flat.clone());
        let before = resolve_runtime_remote_options(&app, &json!({}), &flat).unwrap();
        let after = resolve_runtime_remote_options(&app, &json!({}), &migrated).unwrap();
        assert_eq!(before, after);
        let mut builder = RclonePayloadBuilder::new();
        builder
            .insert("srcFs", "/local")
            .insert("dstFs", "drive:folder");
        builder.with_runtime_remote_options(after.as_ref()).unwrap();
        let body = builder.build();
        assert_eq!(body["srcFs"], "/local");
        assert_eq!(body["dstFs"], "drive,env_auth='true',region='us':folder");
        let inline = json!({"remotes":{"drive":{"region":"eu"}}});
        let resolved = resolve_runtime_remote_options(&app, &inline, &migrated)
            .unwrap()
            .unwrap();
        assert_eq!(resolved["drive"], json!({"env_auth":true,"region":"eu"}));
        let missing = crate::utils::types::remotes::AppConfig {
            runtime_remote_profile: Some("missing".into()),
            ..Default::default()
        };
        assert!(resolve_runtime_remote_options(&missing, &json!({}), &flat).is_err());
    }

    #[test]
    fn legacy_lowercase_default_without_saved_options_means_no_overrides() {
        let legacy = crate::utils::types::remotes::AppConfig {
            runtime_remote_profile: Some("default".into()),
            ..Default::default()
        };
        assert_eq!(
            resolve_runtime_remote_options(&legacy, &json!({}), &json!({"name":"drive"})).unwrap(),
            None
        );
    }

    #[test]
    fn paths_follow_the_target_os_and_validate_connection_options() {
        assert!(parse_fs("", false).is_none());
        for (path, fs, remote, windows) in [
            ("/var/tmp", "/var/tmp", "", false),
            (r"C:\Users\admin", "C:/Users/admin", "", true),
            ("C:/Users/admin", "C:/Users/admin", "", true),
            ("C:Users/admin", "C:Users/admin", "", true),
            ("a:", "a:", "", false),
            ("a:folder/file", "a:", "folder/file", false),
            ("a:folder/file", "a:folder/file", "", true),
            (r"a:folder\file", "a:", r"folder\file", false),
            (r"drive:folder\file", "drive:", "folder/file", true),
            (
                r"drive,password='a\b':folder\file",
                r"drive,password='a\b':",
                "folder/file",
                true,
            ),
            (r"folder/a\b.txt", "folder/a\\b.txt", "", false),
            ("my_remote:bucket/path", "my_remote:", "bucket/path", false),
            (":s3:bucket", ":s3:", "bucket", false),
            ("remote:", "remote:", "", false),
            ("remote,password=value", "remote,password=value", "", false),
            (
                "remote,env_auth:bucket",
                "remote,env_auth:",
                "bucket",
                false,
            ),
        ] {
            assert_eq!(
                parse_fs(path, windows),
                Some((fs.into(), remote.into())),
                "{path}"
            );
        }
        for path in [
            ":",
            "::",
            ":/file",
            "bad name :file",
            "-bad:file",
            "remote,password='unclosed:file",
            "remote,password=\"unclosed:file",
            "remote,password='closed'x:file",
            "remote,,password=x:file",
            "remote,bad-key=value:file",
            "remote,=value:file",
        ] {
            assert!(parse_fs(path, false).is_none(), "{path}");
            assert!(split_file_path(path, false).is_none(), "{path}");
        }
        assert_eq!(
            split_file_path(r"folder/a\b.txt", false),
            Some(("folder".into(), r"a\b.txt".into()))
        );
        assert_eq!(
            split_file_path("folder/a:", false),
            Some(("folder".into(), "a:".into()))
        );
    }

    #[test]
    fn test_flatten_rclone_config() {
        let input = json!({
            "srcFs": "dropbox:",
            "mountPoint": "/home/hakan/rclone-manager/drive",
            "attr_timeout": "10s",
            "test": 123,
            "vfs": {
                "vfs_refresh": true,
                "vfs_cache_mode": "full"
            },
            "filter": {
                "delete_excluded": true
            },
            "backend": {
                "buffer_size": "32M"
            }
        });

        let flat = flatten_rclone_config(&input);
        let obj = flat.as_object().unwrap();

        assert_eq!(obj.get("srcFs").unwrap(), "dropbox:");
        assert_eq!(
            obj.get("mountPoint").unwrap(),
            "/home/hakan/rclone-manager/drive"
        );
        assert_eq!(obj.get("attr_timeout").unwrap(), "10s");
        assert_eq!(obj.get("test").unwrap(), 123);
        assert_eq!(obj.get("vfs_refresh").unwrap(), true);
        assert_eq!(obj.get("vfs_cache_mode").unwrap(), "full");
        assert_eq!(obj.get("delete_excluded").unwrap(), true);
        assert_eq!(obj.get("buffer_size").unwrap(), "32M");

        assert!(obj.get("vfs").is_none());
        assert!(obj.get("filter").is_none());
        assert!(obj.get("backend").is_none());
    }

    #[test]
    fn global_options_are_left_out_of_a_call_under_every_name() {
        let mut body = json!({
            "fs": "drive:",
            "max_buffer_memory": "2G",
            "use-mmap": true,
            "bwlimit_file": "1M",
            "buffer_size": "32M",
            "_config": {
                "BwLimit": "1M", "TPSLimit": 10, "TPSLimitBurst": 2, "MaxBufferMemory": -1,
                "FsCacheExpireDuration": "1m", "fs_cache_expire_interval": "1m", "Transfers": 4
            },
            "vfsOpt": {"CacheMode": "full"}
        });
        drop_global_options(body.as_object_mut().unwrap());
        assert_eq!(
            body,
            json!({
                "fs": "drive:",
                "bwlimit_file": "1M",
                "buffer_size": "32M",
                "_config": {"Transfers": 4},
                "vfsOpt": {"CacheMode": "full"}
            })
        );
    }

    #[test]
    fn test_rclone_payload_builder() {
        let rclone_config = json!({
            "mountType": "cmount",
            "mountOpt": { "read-only": true },
            "_config": { "AutoConfirm": true },
            "_filter": { "IncludeRule": "*.jpg" },
            "vfsOpt": { "CacheMode": "full" },
            "--value-of-rclone": "custom_val",
            "--bwlimit": "10M",
            "Transfers": 4,
            "allow_other": true,
            "srcFs": "ignore_me:"
        });

        let vfs_options = Some(HashMap::from([
            ("vfs-cache-mode".to_string(), json!("writes")),
            ("ChunkSize".to_string(), json!("16M")),
        ]));
        let filter_options = Some(HashMap::from([
            ("exclude".to_string(), json!("*.doc")),
            ("ExcludeRule".to_string(), json!(["*.bak"])),
        ]));
        let backend_options = Some(HashMap::from([
            ("chunk-size".to_string(), json!("10M")),
            ("empty_flag".to_string(), json!("")),
            ("null_flag".to_string(), json!(null)),
            ("Checkers".to_string(), json!(32)),
        ]));
        let runtime_remote_options = Some(HashMap::from([(
            "my_remote".to_string(),
            json!({"region":"us"}),
        )]));

        let payload = RclonePayloadBuilder::from_rclone_config(&rclone_config)
            .insert("fs", "my_remote:")
            .insert("mountPoint", "/mnt/drive")
            .with_runtime_remote_options(runtime_remote_options.as_ref())
            .unwrap()
            .with_vfs_options(vfs_options.as_ref())
            .with_filter_options(filter_options.as_ref())
            .with_backend_options(backend_options.as_ref())
            .build();

        let obj = payload.as_object().unwrap();

        // Base & path keys
        assert_eq!(obj.get("fs").unwrap(), "my_remote,region='us':");
        assert_eq!(obj.get("mountPoint").unwrap(), "/mnt/drive");
        assert!(obj.get("srcFs").is_none());

        // Flat lowercase options at root (including mapped CLI flags and kebab-case)
        assert_eq!(obj.get("mountType").unwrap(), "cmount");
        assert_eq!(obj.get("allow_other").unwrap(), true);
        assert_eq!(obj.get("value_of_rclone").unwrap(), "custom_val");
        assert_eq!(obj.get("bwlimit").unwrap(), "10M");
        assert_eq!(obj.get("vfs_cache_mode").unwrap(), "writes");
        assert_eq!(obj.get("exclude").unwrap(), "*.doc");
        assert_eq!(obj.get("chunk_size").unwrap(), "10M");
        assert!(obj.get("my_remote").is_none());
        assert!(obj.get("empty_flag").is_none());
        assert!(obj.get("null_flag").is_none());

        // Nested blocks
        let mount_opt = obj.get("mountOpt").unwrap().as_object().unwrap();
        assert_eq!(mount_opt.get("read_only").unwrap(), true);

        let vfs_opt = obj.get("vfsOpt").unwrap().as_object().unwrap();
        assert_eq!(vfs_opt.get("CacheMode").unwrap(), "full");
        assert_eq!(vfs_opt.get("ChunkSize").unwrap(), "16M");

        let filter_opt = obj.get("_filter").unwrap().as_object().unwrap();
        assert_eq!(filter_opt.get("IncludeRule").unwrap(), "*.jpg");
        assert_eq!(filter_opt.get("ExcludeRule").unwrap(), &json!(["*.bak"]));

        let config_opt = obj.get("_config").unwrap().as_object().unwrap();
        assert_eq!(config_opt.get("AutoConfirm").unwrap(), true);
        assert_eq!(config_opt.get("Transfers").unwrap(), 4);
        assert_eq!(config_opt.get("Checkers").unwrap(), 32);
    }

    #[test]
    fn test_flatten_rclone_config_ignores_app_keys() {
        let rclone_config = json!({
            "fs": "OneDrive:Documents",
            "mountPoint": "/mnt/onedrive",
            "autoStart": false,
            "app": {
                "autoStart": false,
                "cronEnabled": false
            },
            "vfs": {
                "vfs-cache-mode": "writes"
            }
        });

        let flattened = flatten_rclone_config(&rclone_config);
        let obj = flattened.as_object().unwrap();

        assert_eq!(obj.get("fs").unwrap(), "OneDrive:Documents");
        assert_eq!(obj.get("mountPoint").unwrap(), "/mnt/onedrive");
        assert_eq!(obj.get("vfs_cache_mode").unwrap(), "writes");
        assert!(obj.get("app").is_none());
        assert!(obj.get("autoStart").is_none());
        assert!(obj.get("cronEnabled").is_none());
    }

    #[test]
    fn test_payload_builder_ignores_app_keys() {
        let rclone_config = json!({
            "fs": "OneDrive:Documents",
            "mountPoint": "/mnt/onedrive",
            "autoStart": false,
            "app": {
                "autoStart": false
            }
        });

        let payload = RclonePayloadBuilder::from_rclone_config(&rclone_config)
            .insert("fs", "OneDrive:Documents")
            .insert("mountPoint", "/mnt/onedrive")
            .build();
        let obj = payload.as_object().unwrap();

        assert_eq!(obj.get("fs").unwrap(), "OneDrive:Documents");
        assert_eq!(obj.get("mountPoint").unwrap(), "/mnt/onedrive");
        assert!(obj.get("app").is_none());
        assert!(obj.get("autoStart").is_none());
    }
}
