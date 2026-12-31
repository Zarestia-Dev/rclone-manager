use crate::context::AppHandle;
use log::debug;
use serde_json::{Value, json};

use crate::rclone::endpoints::core;
use crate::rclone::endpoints::operations;
use crate::rclone::{
    backend::{BackendManager, types::Backend},
    commands::job::{JobMetadata, SubmitJobOptions, submit_job_with_options},
};
use crate::utils::json_helpers::extract_remote_name_from_fs;
use crate::utils::logging::log::log_operation;
use crate::utils::types::jobs::JobType;
use crate::utils::types::logs::LogLevel;
use crate::utils::types::origin::Origin;

pub async fn archive_create(
    app: AppHandle,
    source: String,
    destination: String,
    format: Option<String>,
    prefix: Option<String>,
    full_path: Option<bool>,
    include: Option<Vec<String>>,
) -> Result<Value, String> {
    debug!("archive_create: source={source} destination={destination} include={include:?}");

    let backend_manager = app.state::<BackendManager>();
    let backend = backend_manager.get_active().await;

    let mut config = json!({});
    for (key, value) in [
        ("format", format.map(Value::String)),
        ("prefix", prefix.map(Value::String)),
        ("full_path", full_path.map(Value::Bool)),
        ("include", include.map(|value| json!(value))),
    ] {
        if let Some(value) = value {
            config[key] = value;
        }
    }
    let params = super::sync::GenericTransferParams {
        source: source.clone(),
        dest: destination.clone(),
        rclone_config: config,
        filter_options: None,
        backend_options: None,
        runtime_remote_options: None,
        transfer_type: crate::utils::types::remotes::OperationType::Archivecreate,
        is_dir: true,
        dry_run: None,
    };
    let (endpoint, payload) =
        super::sync::build_special_transfer_payload(&app, &backend, &params).await?;

    start_archive_job(
        app,
        backend,
        endpoint,
        payload,
        JobMetadata::new(
            extract_remote_name_from_fs(&source),
            JobType::ArchiveCreate,
            vec![source.clone()],
            destination,
        ),
    )
    .await
}

pub async fn archive_extract(
    app: AppHandle,
    source: String,
    destination: String,
) -> Result<Value, String> {
    debug!("archive_extract: source={source} destination={destination}");

    let backend_manager = app.state::<BackendManager>();
    let backend = backend_manager.get_active().await;

    let (endpoint, payload) = if backend.is_librclone_local() {
        (
            operations::ARCHIVE,
            json!({
                "action": "extract",
                "src": source,
                "dst": destination,
            }),
        )
    } else {
        let args = vec!["extract".to_string(), source.clone(), destination.clone()];
        let os = backend_manager.get_runtime_os(&backend.name).await;
        (
            core::COMMAND,
            backend.build_core_command_payload("archive", args, os),
        )
    };

    start_archive_job(
        app,
        backend,
        endpoint,
        payload,
        JobMetadata::new(
            extract_remote_name_from_fs(&source),
            JobType::ArchiveExtract,
            vec![source.clone()],
            destination,
        ),
    )
    .await
}

async fn start_archive_job(
    app: AppHandle,
    backend: Backend,
    endpoint: &str,
    payload: Value,
    metadata: JobMetadata,
) -> Result<Value, String> {
    let submission = submit_job_with_options(
        app,
        endpoint,
        payload,
        metadata.with_origin(Some(Origin::FileManager)),
        SubmitJobOptions {
            wait_for_completion: false,
            backend: Some(backend),
        },
    )
    .await?;

    Ok(json!({ "success": true, "jobid": submission.job_id }))
}

/// Lists an archive's entries. Listing runs as a job in `group`, so stopping that group
/// (for example when the viewer moves on to another file) cancels it: reading a large
/// archive from a remote can take minutes.
pub async fn archive_list(
    app: AppHandle,
    source: String,
    long: Option<bool>,
    plain: Option<bool>,
    files_only: Option<bool>,
    dirs_only: Option<bool>,
    group: Option<String>,
) -> Result<Value, String> {
    debug!("archive_list: source={source}");

    let backend_manager = app.state::<BackendManager>();
    let backend = backend_manager.get_active().await;

    let (endpoint, payload) = if backend.is_librclone_local() {
        let mut p = json!({
            "action": "list",
            "src": source,
        });

        if let Some(l) = long {
            p["long"] = json!(l);
        }
        if let Some(pr) = plain {
            p["plain"] = json!(pr);
        }
        if let Some(fo) = files_only {
            p["files_only"] = json!(fo);
        }
        if let Some(do_val) = dirs_only {
            p["dirs_only"] = json!(do_val);
        }
        (operations::ARCHIVE, p)
    } else {
        let mut args = vec!["list".to_string(), source.clone()];
        if long.unwrap_or(false) {
            args.push("--long".to_string());
        }
        if plain.unwrap_or(false) {
            args.push("--plain".to_string());
        }
        if files_only.unwrap_or(false) {
            args.push("--files-only".to_string());
        }
        if dirs_only.unwrap_or(false) {
            args.push("--dirs-only".to_string());
        }
        let os = backend_manager.get_runtime_os(&backend.name).await;
        (
            core::COMMAND,
            backend.build_core_command_payload("archive", args, os),
        )
    };

    let remote_name = Some(extract_remote_name_from_fs(&source).into_owned());

    log_operation(
        LogLevel::Info,
        remote_name.clone(),
        Some("Archive list".to_string()),
        format!("Listing archive at {source}"),
        Some(json!({
            "arguments": crate::rclone::commands::common::redact_value(&payload, &app),
        })),
    );

    let metadata = JobMetadata::for_query(
        remote_name.clone().unwrap_or_default(),
        source.clone(),
        JobType::ArchiveList,
        Some(Origin::FileManager),
        group,
    );
    let submission = submit_job_with_options(
        app.clone(),
        endpoint,
        payload,
        metadata,
        SubmitJobOptions {
            wait_for_completion: true,
            backend: Some(backend),
        },
    )
    .await
    .map_err(|e| {
        let err_msg = format!("Failed to list archive: {e}");
        log_operation(
            LogLevel::Error,
            remote_name.clone(),
            Some("Archive list".to_string()),
            err_msg.clone(),
            None,
        );
        err_msg
    })?;
    let response = submission.output.unwrap_or_else(|| json!({}));

    let error = response
        .get("error")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let result = response
        .get("result")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    if error {
        let err_msg = format!("Archive list failed: {result}");
        log_operation(
            LogLevel::Error,
            remote_name.clone(),
            Some("Archive list".to_string()),
            err_msg.clone(),
            None,
        );
        return Err(err_msg);
    }

    log_operation(
        LogLevel::Info,
        remote_name.clone(),
        Some("Archive list".to_string()),
        format!("Successfully listed archive at {source}"),
        None,
    );

    let is_long = long.unwrap_or(false);
    let is_plain = plain.unwrap_or(false);

    let items: Vec<Value> = result
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| parse_entry(line, is_long, is_plain))
        .collect();

    Ok(json!({ "success": true, "items": items }))
}

/// One line of the listing: the path alone (plain), `size date time path` (long) or `size path`.
/// Rclone pads the columns with a varying number of spaces. A line without all of its columns
/// is taken as a path.
fn parse_entry(line: &str, is_long: bool, is_plain: bool) -> Value {
    let columns = match (is_plain, is_long) {
        (true, _) => 1,
        (_, true) => 4,
        _ => 2,
    };
    let parts = split_n_robust(line, columns);
    if columns == 1 || parts.len() < columns {
        return json!({ "path": line, "isDir": line.ends_with('/') });
    }

    let path = parts[columns - 1];
    let mut entry = json!({
        "size": parts[0].parse::<i64>().unwrap_or(0),
        "path": path.trim_end_matches('/'),
        "isDir": path.ends_with('/'),
    });
    if is_long {
        entry["date"] = json!(parts[1]);
        // Without the nanoseconds
        entry["time"] = json!(parts[2].split('.').next());
    }
    entry
}

/// Robustly splits a string into N parts based on whitespace.
/// Unlike `splitn`, this handles multiple whitespace characters between parts
/// and preserves any remaining content (including spaces) in the final part.
fn split_n_robust(s: &str, n: usize) -> Vec<&str> {
    let mut parts = Vec::with_capacity(n);
    let mut current = s;
    for _ in 0..n - 1 {
        let trimmed = current.trim_start();
        if let Some(pos) = trimmed.find(|c: char| c.is_whitespace()) {
            parts.push(&trimmed[..pos]);
            current = &trimmed[pos..];
        } else {
            break;
        }
    }
    let final_part = current.trim_start();
    if !final_part.is_empty() {
        parts.push(final_part);
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::parse_entry;
    use serde_json::json;

    #[test]
    fn a_listing_line_is_read_in_each_format() {
        assert_eq!(
            parse_entry("     6 my file.txt", false, false),
            json!({ "size": 6, "path": "my file.txt", "isDir": false })
        );
        assert_eq!(
            parse_entry("6 2025-10-30 09:46:23.000000000 a/my dir/", true, false),
            json!({ "size": 6, "date": "2025-10-30", "time": "09:46:23", "path": "a/my dir", "isDir": true })
        );
        // A plain listing keeps the slash: the whole line is the path.
        assert_eq!(
            parse_entry("6 a/", true, true),
            json!({ "path": "6 a/", "isDir": true })
        );
    }

    #[test]
    fn a_line_with_missing_columns_is_a_path() {
        assert_eq!(
            parse_entry("file.txt", false, false),
            json!({ "path": "file.txt", "isDir": false })
        );
        assert_eq!(
            parse_entry("6 file.txt", true, false),
            json!({ "path": "6 file.txt", "isDir": false })
        );
    }
}
