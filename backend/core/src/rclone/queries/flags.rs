use serde_json::{Map, Value, json};
use std::sync::Arc;

use crate::context::AppHandle;
use tokio::try_join;

use crate::rclone::backend::BackendManager;
use crate::rclone::backend::RcloneTransport;
use crate::rclone::backend::routing_transport::RoutingTransport;
use crate::rclone::endpoints::options;

// ---------------------------------------------------------------------------
// GROUP TAXONOMY
//
// rclone assigns each flag in `options/info` a `Groups` field like
// "Copy,Check" or "Networking". These constants define the canonical sets
// for each profile so there is a single source of truth.
//
// Source of truth: https://rclone.org/flags/
//
// KEY DESIGN RULE — every flag belongs to exactly one UI panel:
//
//   COPY panel    → Groups that rclone docs list under "Copy Options"
//   SYNC panel    → COPY + Groups that rclone docs list under "Sync Options"
//   FILTER panel  → "Filter" group from the `filter` block + main "Filter" group
//   BACKEND panel → everything else that is global / daemon-level
//
// The `Performance` group (checkers, transfers, buffer_size) is intentionally
// kept OUT of COPY/SYNC. Those flags are global daemon settings — they appear
// under the "Performance" section on the global flags page, NOT under the per-
// command "Copy Options" or "Sync Options" sections. Including them in both
// panels was the original source of duplication.
// ---------------------------------------------------------------------------

/// Groups that belong to the global backend / daemon settings panel.
///
/// Includes `Performance` (checkers, transfers, `buffer_size`) because those
/// are global concurrency knobs, not per-operation flags.
/// Includes `Important` (`dry_run`, interactive) so they appear as global
/// defaults even though they also show up on operation panels via `Config`.
const BACKEND_INCLUDE: &[&str] = &[
    "Performance", // checkers, transfers, buffer_size
    "Networking",  // bwlimit, timeout, tpslimit, contimeout, …
    "Config",      // retries, ask_password, human_readable, …
    "Logging",     // log_level, stats_*, progress, …
    "Debugging",   // dump
    "Listing",     // fast_list, default_time
    "Important",   // dry_run, interactive (global defaults)
    "Metadata",    // metadata_mapper
];

/// Groups that are hard-excluded from the backend panel regardless of
/// `BACKEND_INCLUDE`. Prevents operation-specific flags from leaking in.
const BACKEND_EXCLUDE: &[&str] = &["Copy", "Sync", "Filter", "Mount", "VFS", "RC", "WebDAV"];

/// Groups for copy (and move) operations.
///
/// Matches the "Copy Options" section in `rclone copy --help` /
/// <https://rclone.org/commands/rclone_copy/#copy-options>
///
/// NOTE: `Performance` is intentionally absent. `checkers/transfers/buffer_size`
/// are global daemon settings; they must not double-appear here.
const COPY_GROUPS: &[&str] = &["Copy"];

/// Groups for sync operations — a superset of copy.
///
/// Matches "Copy Options" + "Sync Options" in `rclone sync --help` /
/// <https://rclone.org/commands/rclone_sync/#sync-options>
///
/// NOTE: `Performance` is intentionally absent — same reason as `COPY_GROUPS`.
const SYNC_GROUPS: &[&str] = &["Copy", "Sync"];

/// Groups for check operations.
///
/// Matches the "Check Options" section in `rclone check --help` /
/// <https://rclone.org/commands/rclone_check/#check-options>
const CHECK_GROUPS: &[&str] = &["Check"];

/// True if any of the flag's groups appear in `set`.
/// Zero-allocation short-circuit iterator.
fn flag_has_any_group(flag: &Value, set: &[&str]) -> bool {
    let Some(groups) = flag["Groups"].as_str() else {
        return false;
    };
    groups.split(',').map(str::trim).any(|g| set.contains(&g))
}

// ---------------------------------------------------------------------------
// PRIVATE HELPERS
// ---------------------------------------------------------------------------

async fn fetch_options(
    transport: &Arc<dyn RcloneTransport>,
    endpoint: &str,
) -> Result<Value, String> {
    transport
        .rpc(endpoint, Some(&json!({})))
        .await
        .map_err(|e| format!("Failed to fetch options ({endpoint}): {e}"))
}

// ---------------------------------------------------------------------------
// DATA TRANSFORMATION
// ---------------------------------------------------------------------------

fn merge_options(options_info: &mut Value, current_options: &Value) {
    let Some(info_map) = options_info.as_object_mut() else {
        return;
    };

    for (block_name, options_array) in info_map {
        let Some(options) = options_array.as_array_mut() else {
            continue;
        };

        for option in options {
            let Some(field_name) = option.get("FieldName").and_then(|v| v.as_str()) else {
                continue;
            };

            // Walk the dotted path into current_options[block_name]
            let mut current_val_node = &current_options[block_name];
            for part in field_name.split('.') {
                if current_val_node.is_null() {
                    break;
                }
                current_val_node = &current_val_node[part];
            }

            if !current_val_node.is_null()
                && let Some(obj) = option.as_object_mut()
            {
                obj.insert("Value".to_string(), current_val_node.clone());
                let value_str = match current_val_node {
                    Value::String(s) => s.clone(),
                    Value::Array(a) => a
                        .iter()
                        .filter_map(|v| v.as_str())
                        .collect::<Vec<_>>()
                        .join(", "),
                    Value::Bool(b) => b.to_string(),
                    Value::Number(n) => n.to_string(),
                    _ => String::new(),
                };
                obj.insert("ValueStr".to_string(), Value::String(value_str));
            }
        }
    }
}

/// Options rclone reads once, when it starts: the limiters are built then, so `options/set`
/// (how the saved options are applied) changes the value and nothing else. The bandwidth has
/// its own live setting (`core/bwlimit`); these are left off the page that would promise them.
const START_ONLY_OPTIONS: &[&str] = &["bwlimit", "tpslimit", "tpslimit_burst"];

/// Groups a flat options list into a nested object keyed by prefix
/// (e.g. "HTTP", "Auth") derived from the first segment of `FieldName`.
fn group_options(merged_info: &Value) -> Value {
    let mut result = Map::new();

    let Some(info_map) = merged_info.as_object() else {
        return Value::Object(result);
    };

    for (block_name, options_array) in info_map {
        let Some(options) = options_array.as_array() else {
            continue;
        };

        let mut block_groups: Map<String, Value> = Map::new();

        for option in options {
            if block_name == "main"
                && option["Name"]
                    .as_str()
                    .is_some_and(|name| START_ONLY_OPTIONS.contains(&name))
            {
                continue;
            }
            let mut new_option = option.clone();

            let field_name = new_option
                .get("FieldName")
                .and_then(|v| v.as_str())
                .unwrap_or("");

            let (group_name, simplified_field) = field_name.split_once('.').map_or_else(
                || ("General".to_string(), field_name.to_string()),
                |(g, f)| (g.to_string(), f.to_string()),
            );

            if let Some(obj) = new_option.as_object_mut() {
                obj.insert("FieldName".to_string(), Value::String(simplified_field));
            }

            block_groups
                .entry(group_name)
                .or_insert_with(|| Value::Array(vec![]))
                .as_array_mut()
                .unwrap()
                .push(new_option);
        }

        result.insert(block_name.clone(), Value::Object(block_groups));
    }
    Value::Object(result)
}

/// Strips the leading dot-segments of every flag's `FieldName`, keeping only
/// the final component (mutates via iterator map).
fn simplify_field_names(flags: Vec<Value>) -> Vec<Value> {
    flags
        .into_iter()
        .map(|mut flag| {
            if let Some(field_name) = flag["FieldName"].as_str()
                && let Some(last) = field_name.split('.').next_back()
            {
                flag["FieldName"] = Value::String(last.to_string());
            }
            flag
        })
        .collect()
}

// ---------------------------------------------------------------------------
// MASTER DATA COMMANDS
// ---------------------------------------------------------------------------

pub async fn get_all_options_with_values(app: AppHandle) -> Result<Value, String> {
    let backend_manager = app.state::<BackendManager>();
    let backend = backend_manager.get_active().await;

    if let Some(payload) = backend_manager.options_cache.get(&backend.name).await {
        return Ok(payload);
    }

    let active_name = backend.name.clone();
    let transport = RoutingTransport::for_backend(app, backend);
    let (mut options_info, current_options) = try_join!(
        fetch_options(&transport, options::INFO),
        fetch_options(&transport, options::GET),
    )?;

    merge_options(&mut options_info, &current_options);

    backend_manager
        .options_cache
        .set(active_name, options_info.clone())
        .await;

    Ok(options_info)
}

pub async fn get_grouped_options_with_values(app: AppHandle) -> Result<Value, String> {
    get_all_options_with_values(app)
        .await
        .map(|data| group_options(&data))
}

fn get_flags_by_category_internal(
    merged_json: &Value,
    category: &str,
    filter_groups: Option<&[&str]>,
    exclude_flags: Option<&[&str]>,
) -> Vec<Value> {
    let empty = vec![];
    merged_json[category]
        .as_array()
        .unwrap_or(&empty)
        .iter()
        .filter(|flag| {
            if let Some(excludes) = exclude_flags
                && let Some(name) = flag["Name"].as_str()
                && excludes.contains(&name)
            {
                return false;
            }
            // Group allow-list (uses exact comma-split matching)
            if let Some(allowed) = filter_groups {
                return flag_has_any_group(flag, allowed);
            }
            true
        })
        .cloned()
        .collect()
}

/// Unified flag fetcher for all operation types.
/// Maps each operation to the correct rclone flag groups it supports.
pub async fn get_operation_flags(app: AppHandle, operation: String) -> Result<Vec<Value>, String> {
    match operation.as_str() {
        // Copy group: copy, move
        "copy" | "move" => {
            let merged = get_all_options_with_values(app).await?;
            Ok(get_flags_by_category_internal(
                &merged,
                "main",
                Some(COPY_GROUPS),
                None,
            ))
        }
        // Copy + Sync groups: sync, bisync
        "sync" | "bisync" => {
            let merged = get_all_options_with_values(app).await?;
            Ok(get_flags_by_category_internal(
                &merged,
                "main",
                Some(SYNC_GROUPS),
                None,
            ))
        }
        // Check group: check
        "check" => {
            let merged = get_all_options_with_values(app).await?;
            Ok(get_flags_by_category_internal(
                &merged,
                "main",
                Some(CHECK_GROUPS),
                None,
            ))
        }
        // These operations have only static/frontend-defined flags
        "delete" | "copyurl" | "archivecreate" | "cryptcheck" | "index" => Ok(vec![]),

        _ => Err(format!("Unknown operation type for flags: {operation}")),
    }
}

pub async fn get_filter_flags(app: AppHandle) -> Result<Vec<Value>, String> {
    let merged_json = get_all_options_with_values(app).await?;

    // Source 1: dedicated filter block, minus Metadata-tagged entries.
    let filter_block: Vec<Value> =
        get_flags_by_category_internal(&merged_json, "filter", None, None)
            .into_iter()
            .filter(|flag| !flag_has_any_group(flag, &["Metadata"]))
            .collect();

    // Source 2: main flags in the "Filter" group (e.g. --max-depth).
    let main_filter: Vec<Value> =
        get_flags_by_category_internal(&merged_json, "main", Some(&["Filter"]), None);

    let combined = [filter_block, main_filter].concat();
    Ok(simplify_field_names(combined))
}

/// True for a flag the backend panel offers. The panel sets options per call (a profile's
/// `_config`), so a `Global` option, which rclone only reads from the global options, is left
/// out: set on a call it would do nothing.
fn is_backend_panel_flag(flag: &Value) -> bool {
    // Hard exclusions — never show operation-specific flags in backend.
    if flag["Global"].as_bool() == Some(true) || flag_has_any_group(flag, BACKEND_EXCLUDE) {
        return false;
    }
    // Only include recognised global/backend groups.
    flag_has_any_group(flag, BACKEND_INCLUDE)
}

/// Backend / global daemon flags.
///
/// These are settings that apply to the rclone process as a whole, regardless
/// of which operation is running. Includes Performance (checkers, transfers,
/// `buffer_size`), Networking, Config, Logging, Debugging, Listing, and Metadata.
///
/// Flags that carry a Copy or Sync group are explicitly excluded so that
/// operation-specific options never appear here.
pub async fn get_backend_flags(app: AppHandle) -> Result<Vec<Value>, String> {
    let merged_json = get_all_options_with_values(app).await?;
    let mut flags: Vec<Value> = get_flags_by_category_internal(&merged_json, "main", None, None)
        .into_iter()
        .filter(is_backend_panel_flag)
        .collect();

    flags.sort_by_key(|f| f["Name"].as_str().unwrap_or("").to_string());
    Ok(flags)
}

pub async fn get_vfs_flags(app: AppHandle) -> Result<Vec<Value>, String> {
    let merged_json = get_all_options_with_values(app).await?;
    Ok(get_flags_by_category_internal(
        &merged_json,
        "vfs",
        None,
        Some(&["NONE"]),
    ))
}

pub async fn get_mount_flags(app: AppHandle) -> Result<Vec<Value>, String> {
    let merged_json = get_all_options_with_values(app).await?;
    Ok(get_flags_by_category_internal(
        &merged_json,
        "mount",
        None,
        Some(&["debug_fuse", "daemon", "daemon_timeout"]),
    ))
}

/// Get flags for a specific serve type (defaults to "http").
pub async fn get_serve_flags(
    app: AppHandle,
    serve_type: Option<String>,
) -> Result<Vec<Value>, String> {
    let serve_type = serve_type.as_deref().unwrap_or("http");
    let merged_json = get_all_options_with_values(app).await?;
    let flags = get_flags_by_category_internal(&merged_json, serve_type, None, None);
    Ok(simplify_field_names(flags))
}

/// Set a single rclone option, building a nested JSON payload from a dotted
/// option name (e.g. "HTTP.ListenAddr" → `{ "HTTP": { "ListenAddr": value } }`).
pub async fn set_rclone_option(
    app: AppHandle,
    block_name: String,
    option_name: String,
    value: Value,
) -> Result<Value, String> {
    let nested_value = option_name
        .split('.')
        .rev()
        .fold(value, |acc, part| json!({ part: acc }));
    set_rclone_options_bulk(app, json!({ block_name: nested_value })).await
}

/// Set multiple rclone options in one call.
/// Expected payload shape: `{ "main": { "LogLevel": "DEBUG" }, "vfs": { "CacheMode": "full" } }`
pub async fn set_rclone_options_bulk(app: AppHandle, payload: Value) -> Result<Value, String> {
    let backend_manager = app.state::<BackendManager>();
    let backend = backend_manager.get_active().await;
    let result = RoutingTransport::for_backend(app.clone(), backend.clone())
        .rpc(options::SET, Some(&payload))
        .await
        .map_err(|e| crate::localized_error!("backendErrors.settings.saveFailed", "error" => e))?;
    backend_manager.options_cache.remove(&backend.name).await;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backend_panel_leaves_out_global_only_options() {
        let per_call = json!({"Name": "retries", "Groups": "Config"});
        let global = json!({"Name": "bwlimit", "Groups": "Networking", "Global": true});
        let not_global = json!({"Name": "timeout", "Groups": "Networking", "Global": false});
        assert!(is_backend_panel_flag(&per_call));
        assert!(!is_backend_panel_flag(&global));
        assert!(is_backend_panel_flag(&not_global));
    }

    #[test]
    fn the_options_page_leaves_out_what_options_set_cannot_change() {
        let info = json!({
            "main": [
                {"Name": "bwlimit", "FieldName": "BwLimit"},
                {"Name": "tpslimit", "FieldName": "TPSLimit"},
                {"Name": "retries", "FieldName": "Retries"},
            ],
            "vfs": [{"Name": "bwlimit", "FieldName": "Other"}],
        });
        let grouped = group_options(&info);
        let main = grouped["main"]["General"].as_array().unwrap();
        assert_eq!(main.len(), 1);
        assert_eq!(main[0]["Name"], "retries");
        assert_eq!(grouped["vfs"]["General"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn backend_panel_keeps_excluding_operation_groups() {
        assert!(!is_backend_panel_flag(
            &json!({"Name": "max_errors", "Groups": "Copy"})
        ));
        assert!(!is_backend_panel_flag(&json!({"Name": "x"})));
    }
}
