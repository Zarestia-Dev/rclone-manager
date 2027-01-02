use std::collections::HashMap;

use crate::context::AppHandle;
use futures::future::join_all;
use serde_json::{Map, Value, json};

use crate::rclone::backend::{BackendManager, routing_transport::RoutingTransport, types::Backend};
use crate::rclone::endpoints::operations;
use crate::rclone::state::activity::{Activity, Launch, StartingGuard};
use crate::services::backup::{destination, vss};
use crate::utils::json_helpers::build_full_path;
use crate::utils::types::jobs::JobType;
use crate::utils::types::origin::Origin;
use crate::utils::types::remotes::OperationType;
use crate::utils::types::remotes::ProfileParams;
use crate::utils::types::starter::Starter;

use super::common::{
    ResolvedProfile, backend_os, connect_path, drop_global_options, is_directory, parse_fs,
    remote_connections, split_file_path,
};
use super::index::{move_index_options, narrow_to_changes};
use super::job::{
    JobMetadata, SubmitJobOptions, ensure_profile_idle, log_not_started, profile_already_running,
};
use super::job_chain::{ChainJob, ChainMode, run_chain};

/// The names a dry run was saved under before `dry_run`, rclone's own name for it.
const LEGACY_DRY_RUN: [&str; 2] = ["dryRun", "DryRun"];

/// Renames a dry run saved under an older name in `options` to `dry_run`; a `dry_run` already
/// there wins.
pub(crate) fn normalize_dry_run(options: &mut Map<String, Value>) {
    for legacy in LEGACY_DRY_RUN {
        if let Some(value) = options.remove(legacy) {
            options.entry("dry_run").or_insert(value);
        }
    }
}

/// The dry run a set of options (read with `get`) asks for, under any name it was saved under.
fn dry_run_in<'a>(get: impl Fn(&str) -> Option<&'a Value>) -> Option<bool> {
    ["dry_run", "dryRun", "DryRun"]
        .into_iter()
        .find_map(&get)
        .or_else(|| get("_config").and_then(|config| config.get("DryRun")))
        .and_then(Value::as_bool)
}

/// Whether a profile runs as a dry run. Bisync keeps it with its own options; the others with
/// the backend options (rclone's global flags), then their own.
#[must_use]
pub fn lookup_dry_run(
    rclone_config: &Value,
    backend_options: Option<&HashMap<String, Value>>,
    transfer_type: OperationType,
) -> bool {
    let own = dry_run_in(|key| rclone_config.get(key));
    if transfer_type == OperationType::Bisync {
        return own.unwrap_or(false);
    }
    backend_options
        .and_then(|options| dry_run_in(|key| options.get(key)))
        .or(own)
        .unwrap_or(false)
}

/// The path inside a remote. A named remote has no leading slash; a local path keeps its own.
fn relative_to_remote(fs: &str, remote: String) -> String {
    if fs.ends_with(':') {
        remote.trim_start_matches('/').to_string()
    } else {
        remote
    }
}

/// What a Delete removes, saved as `deleteMode` in the operation's options. Without it a
/// Delete removes the files and keeps the folders, as it always did, unless the profile still
/// has the `rmdirs: true` that releases up to 0.3.8 saved for "remove empty directories".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DeleteMode {
    /// `operations/delete`: the files, obeying the filters.
    Files,
    /// `operations/delete`, then `operations/rmdirs`: the files, then every folder left empty.
    FilesAndEmptyFolders,
    /// `operations/purge`: the folder with everything in it, whatever the filters say.
    Purge,
    /// `operations/rmdirs`: the empty folders only.
    EmptyFolders,
}

impl DeleteMode {
    fn from_config(config: &Value) -> Result<Self, String> {
        match config.get("deleteMode").and_then(Value::as_str) {
            None | Some("") if config.get("rmdirs").and_then(Value::as_bool) == Some(true) => {
                Ok(Self::FilesAndEmptyFolders)
            }
            None | Some("" | "files") => Ok(Self::Files),
            Some("filesAndEmptyFolders") => Ok(Self::FilesAndEmptyFolders),
            Some("purge") => Ok(Self::Purge),
            Some("emptyFolders") => Ok(Self::EmptyFolders),
            Some(_) => Err(invalid_option("deleteMode")),
        }
    }

    /// `rmdirs` counts a folder that holds only files the filters exclude as empty and then
    /// fails to remove it, and `purge` ignores them: neither is given the filters.
    fn takes_filters(self) -> bool {
        matches!(self, Self::Files | Self::FilesAndEmptyFolders)
    }
}

/// Unified parameter structure for all transfer operations
#[derive(Debug, Clone)]
pub struct GenericTransferParams {
    pub source: String,
    pub dest: String,
    pub rclone_config: Value,
    pub filter_options: Option<HashMap<String, Value>>,
    pub backend_options: Option<HashMap<String, Value>>,
    pub runtime_remote_options: Option<HashMap<String, Value>>,
    pub transfer_type: OperationType,
    pub is_dir: bool,
    pub dry_run: Option<bool>,
}

impl GenericTransferParams {
    /// Resolves the effective dry_run flag. An explicit override on the params
    /// takes precedence; otherwise auto-detects from configs.
    #[must_use]
    pub fn resolve_dry_run(&self) -> bool {
        if let Some(explicit) = self.dry_run {
            return explicit;
        }
        lookup_dry_run(
            &self.rclone_config,
            self.backend_options.as_ref(),
            self.transfer_type,
        )
    }

    pub fn to_rclone_body(&self, windows: bool) -> Result<Value, String> {
        let mut builder = crate::rclone::commands::common::RclonePayloadBuilder::from_rclone_config(
            &self.rclone_config,
        );

        // A dry run reaches rclone under one name, the flat `dry_run` every call reads; the
        // names it was saved under go.
        let is_dry_run = self.resolve_dry_run();
        let mut backend_opts = self.backend_options.clone();
        let body = builder.as_map_mut();
        for key in ["dry_run", "dryRun", "DryRun"] {
            body.remove(key);
            if let Some(config) = body.get_mut("_config").and_then(Value::as_object_mut) {
                config.remove(key);
            }
            if let Some(options) = backend_opts.as_mut() {
                options.remove(key);
            }
        }
        if is_dry_run || self.dry_run.is_some() {
            builder.insert("dry_run", json!(is_dry_run));
        }

        let delete_mode = if self.transfer_type == OperationType::Delete {
            // Both are the app's, not rclone parameters.
            builder.as_map_mut().remove("deleteMode");
            builder.as_map_mut().remove("rmdirs");
            DeleteMode::from_config(&self.rclone_config)?
        } else {
            DeleteMode::Files
        };

        match self.transfer_type {
            OperationType::Delete if self.is_dir => {
                builder.insert("fs", self.source.clone());
                match delete_mode {
                    // Delete takes the complete filesystem root, not a separate remote path.
                    // Unlike purge it obeys filters and leaves directories in place.
                    DeleteMode::Files | DeleteMode::FilesAndEmptyFolders => {
                        builder.insert("_path", operations::DELETE);
                    }
                    DeleteMode::Purge => {
                        builder.insert("remote", "");
                        builder.insert("_path", operations::PURGE);
                    }
                    DeleteMode::EmptyFolders => {
                        builder.insert("remote", "");
                        builder.insert("leaveRoot", true);
                        builder.insert("_path", operations::RMDIRS);
                    }
                }
            }
            OperationType::Delete if delete_mode == DeleteMode::EmptyFolders => {
                return Err(crate::localized_error!(
                    "backendErrors.operations.directoriesOnly",
                    "operation" => "Delete",
                    "source" => &self.source
                ));
            }
            OperationType::Delete => {
                let Some((fs, remote)) = split_file_path(&self.source, windows) else {
                    return Err(crate::localized_error!(
                        "backendErrors.operations.sourcePathInvalid",
                        "path" => &self.source
                    ));
                };
                builder.insert("fs", fs.clone());
                builder.insert("remote", relative_to_remote(&fs, remote));
                builder.insert("_path", operations::DELETEFILE);
            }
            OperationType::Copyurl => {
                let auto_filename = self
                    .rclone_config
                    .get("autoFilename")
                    .or_else(|| self.rclone_config.get("auto_filename"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                let parsed = if auto_filename {
                    parse_fs(&self.dest, windows)
                } else {
                    split_file_path(&self.dest, windows)
                };
                let Some((fs, remote)) = parsed else {
                    return Err(crate::localized_error!(
                        "backendErrors.operations.destinationPathInvalid",
                        "path" => &self.dest
                    ));
                };
                builder.insert("url", self.source.clone());
                builder.insert("fs", fs.clone());
                builder.insert("remote", relative_to_remote(&fs, remote));
                builder.insert("autoFilename", auto_filename);
                builder.insert("_path", operations::COPYURL);
            }
            OperationType::Archivecreate => {
                builder.insert("action", "create");
                builder.insert("src", self.source.clone());
                builder.insert("dst", self.dest.clone());
                if let Some(full_path) = self.rclone_config.get("fullPath") {
                    builder.insert("full_path", full_path.clone());
                    builder.as_map_mut().remove("fullPath");
                }
                builder.insert("_path", operations::ARCHIVE);
            }
            OperationType::Index => {
                builder.insert("fs", self.source.clone());
                builder.insert("_path", operations::INDEX);
                move_index_options(builder.as_map_mut(), &self.source);
            }
            OperationType::Cryptcheck => {
                // The form names these options as operations/check does; cryptcheck takes
                // the CLI's names, which the patched endpoint and `--one-way` etc. share.
                for (form, cli) in [
                    ("oneWay", "one_way"),
                    ("missingOnSrc", "missing_on_src"),
                    ("missingOnDst", "missing_on_dst"),
                ] {
                    if let Some(value) = builder.as_map_mut().remove(form) {
                        builder.insert(cli, value);
                    }
                }
                builder.insert("src", self.source.clone());
                builder.insert("dst", self.dest.clone());
                builder.insert("_path", operations::CRYPTCHECK);
            }
            OperationType::Copy | OperationType::Move if !self.is_dir => {
                self.build_file_transfer_body(builder.as_map_mut(), windows)?;
            }
            _ => self.build_directory_transfer_body(builder.as_map_mut())?,
        }

        if delete_mode.takes_filters() || !self.is_dir {
            builder.with_filter_options(self.filter_options.as_ref());
        } else {
            builder.as_map_mut().remove("_filter");
        }
        builder.with_backend_options(backend_opts.as_ref());
        builder.with_runtime_remote_options(self.runtime_remote_options.as_ref())?;
        // These two may run as a command of their own, where the global options do work.
        if !matches!(
            self.transfer_type,
            OperationType::Archivecreate | OperationType::Cryptcheck
        ) {
            drop_global_options(builder.as_map_mut());
        }
        Ok(builder.build())
    }

    fn build_file_transfer_body(
        &self,
        body: &mut Map<String, Value>,
        windows: bool,
    ) -> Result<(), String> {
        let endpoint = if self.transfer_type == OperationType::Copy {
            operations::COPYFILE
        } else {
            operations::MOVEFILE
        };
        let src_parsed = split_file_path(&self.source, windows);
        let dst_parsed = parse_fs(&self.dest, windows);

        if let (Some((src_fs, mut src_remote)), Some((dst_fs, mut dst_root))) =
            (src_parsed, dst_parsed)
        {
            if src_fs.ends_with(':') {
                src_remote = src_remote.trim_start_matches('/').to_string();
            }
            if dst_fs.ends_with(':') {
                dst_root = dst_root.trim_start_matches('/').to_string();
            }
            // Both sides are named from the file's folder, so the transfer rclone lists points
            // at the file on each side (it takes the source's name and the destination's root).
            let (src_dir, filename) = src_remote.rsplit_once('/').unwrap_or(("", &src_remote));

            body.insert(
                "srcFs".to_string(),
                Value::String(build_full_path(&src_fs, src_dir)),
            );
            body.insert("srcRemote".to_string(), Value::String(filename.to_string()));
            body.insert(
                "dstFs".to_string(),
                Value::String(build_full_path(&dst_fs, dst_root.trim_end_matches('/'))),
            );
            body.insert("dstRemote".to_string(), Value::String(filename.to_string()));
            body.insert("_path".to_string(), Value::String(endpoint.to_string()));
            Ok(())
        } else {
            Err(crate::localized_error!(
                "backendErrors.operations.filePathsInvalid",
                "source" => &self.source,
                "destination" => &self.dest
            ))
        }
    }

    fn build_directory_transfer_body(&self, body: &mut Map<String, Value>) -> Result<(), String> {
        let endpoint = self.transfer_type.endpoint().ok_or_else(|| {
            crate::localized_error!(
                "backendErrors.operations.unsupportedOperation",
                "operation" => format!("{:?}", self.transfer_type)
            )
        })?;
        if self.transfer_type == OperationType::Bisync {
            body.insert("path1".to_string(), Value::String(self.source.clone()));
            body.insert("path2".to_string(), Value::String(self.dest.clone()));
        } else {
            body.insert("srcFs".to_string(), Value::String(self.source.clone()));
            body.insert("dstFs".to_string(), Value::String(self.dest.clone()));
        }

        body.insert("_path".to_string(), Value::String(endpoint.to_string()));
        Ok(())
    }
}

const ARCHIVE_EXTENSIONS: &[&str] = &[
    ".zip", ".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tbz", ".tar.xz", ".txz", ".tar.zst",
    ".tar.br", ".tar.sz", ".tar.mz", ".tar.lz", ".tar.lz4",
];

fn has_archive_extension(path: &str) -> bool {
    let lower = path.to_lowercase();
    ARCHIVE_EXTENSIONS
        .iter()
        .any(|extension| lower.ends_with(extension))
}

fn build_archive_final_dest(source: &str, dest: &str, format: &str) -> String {
    if has_archive_extension(dest) {
        return dest.to_string();
    }
    let name = source
        .trim_end_matches(['/', '\\', ':'])
        .split(['/', '\\', ':'])
        .rfind(|part| !part.is_empty())
        .unwrap_or("archive");
    let separator = if dest.ends_with(['/', '\\', ':']) {
        ""
    } else {
        "/"
    };
    format!("{dest}{separator}{name}.{format}")
}

fn invalid_option(key: &str) -> String {
    crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => key)
}

fn scalar_option(key: &str, value: &Value) -> Result<String, String> {
    match value {
        Value::String(value) => Ok(value.clone()),
        Value::Bool(_) | Value::Number(_) => Ok(value.to_string()),
        _ => Err(invalid_option(key)),
    }
}

/// Translate legacy RC field names using the target daemon's schema. Names such
/// as BWLimit and IncludeRule cannot be reliably converted by changing case.
pub(crate) fn command_flags(body: &Value, schema: &Value) -> Result<Vec<String>, String> {
    let mut flags = std::collections::BTreeMap::new();
    let mut collect = |key: &str, value: &Value, block: Option<&str>| -> Result<(), String> {
        let name = if let Some(block) = block {
            schema
                .get(block)
                .and_then(Value::as_array)
                .and_then(|options| {
                    options.iter().find(|option| {
                        option["FieldName"]
                            .as_str()
                            .and_then(|field| field.rsplit('.').next())
                            == Some(key)
                            || option["Name"].as_str() == Some(key)
                    })
                })
                .and_then(|option| option["Name"].as_str())
                .ok_or_else(|| invalid_option(key))?
                .replace('_', "-")
        } else {
            key.replace('_', "-")
        };
        if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') || name.is_empty() {
            return Err(invalid_option(key));
        }
        let values = if let Some(values) = value.as_array() {
            // Omitting an empty list can re-enable filters inherited by the
            // subprocess. The CLI has no equivalent for clearing that list.
            if values.is_empty() {
                return Err(invalid_option(key));
            }
            values
                .iter()
                .map(|value| scalar_option(key, value))
                .collect::<Result<Vec<_>, _>>()?
        } else {
            vec![scalar_option(key, value)?]
        };
        flags.insert(name, values);
        Ok(())
    };
    let body = body.as_object().ok_or_else(|| invalid_option("payload"))?;
    for (key, value) in body {
        if matches!(
            key.as_str(),
            "src" | "dst" | "action" | "_path" | "_config" | "_filter"
        ) {
            continue;
        }
        collect(key, value, None)?;
    }
    // Nested blocks have the same precedence as in rclone's RC context parser.
    for (key, block) in [("_config", "main"), ("_filter", "filter")] {
        if let Some(options) = body.get(key) {
            for (key, value) in options.as_object().ok_or_else(|| invalid_option(key))? {
                collect(key, value, Some(block))?;
            }
        }
    }
    Ok(flags
        .into_iter()
        .flat_map(|(name, values)| {
            values
                .into_iter()
                .map(move |value| format!("--{name}={value}"))
        })
        .collect())
}

pub(crate) async fn build_special_transfer_payload(
    app: &AppHandle,
    backend: &Backend,
    params: &GenericTransferParams,
) -> Result<(&'static str, Value), String> {
    let (endpoint, command) = match params.transfer_type {
        OperationType::Archivecreate => (operations::ARCHIVE, "archive"),
        OperationType::Cryptcheck => (operations::CRYPTCHECK, "cryptcheck"),
        _ => return Err(invalid_option("operation")),
    };
    let os = backend_os(app, backend).await?;
    let mut body = params.to_rclone_body(os == "windows")?;
    if backend.is_librclone_local() {
        let object = body.as_object_mut().ok_or_else(|| invalid_option("body"))?;
        object.remove("_path");
        drop_global_options(object);
        return Ok((endpoint, body));
    }
    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
    let schema = transport.rpc(crate::rclone::endpoints::options::INFO, Some(&json!({"blocks": "main,filter"})))
        .await.map_err(|error| crate::localized_error!("backendErrors.rclone.invalidFlags", "error" => error.to_string()))?;
    let mut args = Vec::new();
    if params.transfer_type == OperationType::Archivecreate {
        args.push("create".to_string());
    }
    for key in ["src", "dst"] {
        let value = body
            .get(key)
            .and_then(Value::as_str)
            .ok_or_else(|| invalid_option(key))?;
        args.push(value.to_string());
    }
    args.extend(command_flags(&body, &schema)?);
    Ok((
        crate::rclone::endpoints::core::COMMAND,
        backend.build_core_command_payload(command, args, Some(os)),
    ))
}

/// One read-only `union` remote over several sync sources (`:union,upstreams='…':`), so the sync
/// sees them as one tree and deletes in the destination only what none of them holds. A path that
/// is in more than one source is taken from the first listed one (search policy `ff`).
fn union_of(
    sources: &[String],
    runtime_remote_options: Option<&HashMap<String, Value>>,
) -> Result<String, String> {
    let connections = remote_connections(runtime_remote_options)?;
    let upstreams = sources
        .iter()
        .map(|source| {
            let source = connect_path(source, &connections);
            // A space separated CSV list (rclone's SpaceSepList); a quoted field doubles `"`.
            format!("\"{}:ro\"", source.replace('"', "\"\""))
        })
        .collect::<Vec<_>>()
        .join(" ");
    Ok(format!(
        ":union,upstreams='{}':",
        upstreams.replace('\'', "''")
    ))
}

/// Whether one path is inside the other on the same remote. rclone refuses such a sync itself
/// (`OverlappingFilterCheck`), but not when the source is a union, which is a remote of its own.
fn overlaps(a: &str, b: &str, windows: bool) -> bool {
    let split = |path: &str| {
        let (fs, root) = parse_fs(path, windows)?;
        // A local path comes back whole as the filesystem; it is compared as a path, without
        // case on Windows. A remote's name and paths keep their case: the remote decides.
        let (fs, root, fold) = if fs.ends_with(':') {
            (fs, root, false)
        } else {
            (String::new(), fs, windows)
        };
        let segments: Vec<String> = root
            .split('/')
            .filter(|segment| !segment.is_empty())
            .map(|segment| {
                if fold {
                    segment.to_lowercase()
                } else {
                    segment.to_string()
                }
            })
            .collect();
        Some((fs, segments))
    };
    let (Some((a_fs, a)), Some((b_fs, b))) = (split(a), split(b)) else {
        return false;
    };
    let shorter = a.len().min(b.len());
    a_fs == b_fs && a[..shorter] == b[..shorter]
}

/// Core runner to execute batch transfers with directory checking, dry-run resolution,
/// payload generation, and batch job submission across Remote Profiles, Quick Runs, and Workflows.
pub async fn submit_transfer_batch(
    app: AppHandle,
    backend: Backend,
    transfer_type: OperationType,
    mut target_pairs: Vec<(String, String)>,
    common: &crate::rclone::commands::common::CommonConfigParams,
    chain: ChainMode,
    mut metadata: JobMetadata,
) -> Result<u64, String> {
    // The paths are checked before rclone gives a job id, which takes long on a slow remote.
    let manager = app.state::<BackendManager>();
    let activities = manager.activities_for(&backend.name);
    let activity = Activity::starting(
        transfer_type,
        &metadata.remote_name,
        metadata.source.first().cloned().unwrap_or_default(),
        Launch {
            starter: metadata.starter.clone(),
            origin: metadata.origin.clone(),
            execute_id: metadata.execute_id.clone(),
        },
    );
    let start = if metadata.profile_name().is_some() {
        // Listed as starting before the jobs are looked at, and until the job is listed, so two
        // starts at the same moment cannot miss each other.
        let Some(start) = activities.start_once(activity) else {
            return Err(profile_already_running(
                &metadata.remote_name,
                metadata.profile_name(),
                &metadata.job_type,
            ));
        };
        ensure_profile_idle(&manager.job_cache_for(&backend.name), &metadata).await?;
        start
    } else {
        activities.start(activity)
    };
    let log_failure = |metadata: &JobMetadata, error: &String| {
        let arguments = json!({ "source": common.source, "dest": common.dest });
        log_not_started(&app, &backend.name, metadata, error, &arguments);
    };
    let (review, snapshot) = async {
        let review = if common.use_vss
            && vss::is_supported(cfg!(windows), backend.is_local)
            && common
                .dest
                .split_once(':')
                .is_some_and(|(name, _)| name.len() > 1)
        {
            let sources = vss::validate_sources(&common.source, backend.is_local, cfg!(windows))?;
            let profile = metadata
                .starter
                .as_ref()
                .and_then(Starter::profile_name)
                .ok_or_else(vss::unverified_destination)?;
            if !matches!(transfer_type, OperationType::Sync | OperationType::Copy)
                || target_pairs.len() != common.source.len()
                || target_pairs
                    .iter()
                    .zip(&common.source)
                    .any(|((src, dst), expected)| src != expected || dst != &common.dest)
            {
                return Err(vss::unverified_destination());
            }
            let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
            let review = destination::inspect(
                transport.as_ref(),
                &backend.name,
                &metadata.remote_name,
                profile,
                transfer_type,
                common,
                sources,
            )
            .await?;
            review.require_approval()?;
            Some(review)
        } else {
            None
        };
        let snapshot = if common.use_vss {
            let snapshot = snapshot_sources(
                &backend,
                transfer_type,
                &mut target_pairs,
                &metadata,
                review.as_ref(),
            )
            .await?;
            Some(snapshot)
        } else {
            None
        };
        Ok::<_, String>((review, snapshot))
    }
    .await
    .inspect_err(|error| log_failure(&metadata, error))?;
    metadata.vss_session.clone_from(&snapshot);
    let result = async {
        let transfer = prepare_transfer(
            &app,
            &backend,
            transfer_type,
            target_pairs,
            common,
            &metadata,
            review.as_ref(),
        )
        .await
        .inspect_err(|error| log_failure(&metadata, error))?;
        submit_transfer(
            app.clone(),
            backend.clone(),
            transfer,
            chain,
            metadata,
            start,
        )
        .await
    }
    .await;
    if result.is_err()
        && let Some(snapshot) = snapshot
        && let Err(error) = snapshot.finish().await
    {
        log::warn!("VSS cleanup also failed after transfer submission failed: {error}");
    }
    result
}

/// Points the sources at a VSS snapshot of their volumes.
async fn snapshot_sources(
    backend: &Backend,
    transfer_type: OperationType,
    target_pairs: &mut [(String, String)],
    metadata: &JobMetadata,
    review: Option<&destination::Review>,
) -> Result<std::sync::Arc<crate::services::backup::vss::Session>, String> {
    if !matches!(transfer_type, OperationType::Sync | OperationType::Copy) {
        return Err(crate::localized_error!(
            "backendErrors.backup.vssOperationUnsupported"
        ));
    }
    let windows = cfg!(windows);
    if !crate::services::backup::vss::is_supported(windows, backend.is_local) {
        return Err(crate::localized_error!(
            "backendErrors.backup.vssUnsupported"
        ));
    }
    let sources: Vec<String> = target_pairs
        .iter()
        .map(|(source, _)| source.clone())
        .collect();
    if review.is_none() {
        #[cfg(windows)]
        {
            let checked_sources = crate::services::backup::vss::validate_sources(
                &sources,
                backend.is_local,
                windows,
            )?;
            verify_vss_destinations(checked_sources, target_pairs).await?;
        }
    }
    let snapshot = crate::services::backup::vss::prepare(
        &sources,
        backend.is_local,
        windows,
        matches!(
            metadata.origin,
            Some(Origin::Startup | Origin::Automation | Origin::Workflow)
        ),
    )
    .await?;
    for ((source, _), prepared) in target_pairs.iter_mut().zip(snapshot.sources()) {
        source.clone_from(prepared);
    }
    Ok(snapshot)
}

#[cfg(windows)]
async fn verify_vss_destinations(
    sources: Vec<String>,
    pairs: &mut [(String, String)],
) -> Result<(), String> {
    use crate::services::backup::vss::{
        canonical_paths_overlap, canonical_windows_path, unverified_destination,
    };

    let destinations = pairs
        .iter()
        .map(|(_, dest)| dest.clone())
        .collect::<Vec<_>>();
    let destinations = crate::utils::spawn_blocking(move || {
        let sources = sources
            .iter()
            .map(|source| canonical_windows_path(source))
            .collect::<Result<Vec<_>, _>>()?;
        destinations
            .into_iter()
            .map(|dest| {
                // A network remote may resolve back to this volume. Only fixed local paths
                // can be proved disjoint by this check.
                let resolved = canonical_windows_path(&dest)?;
                if let Some(source) = sources
                    .iter()
                    .find(|source| canonical_paths_overlap(source, &resolved))
                {
                    return Err(crate::localized_error!(
                        "backendErrors.operations.sourceOverlapsDestination",
                        "source" => source,
                        "destination" => dest
                    ));
                }
                Ok(format!(":local,copy_links=false,links=false:{resolved}"))
            })
            .collect::<Result<Vec<_>, String>>()
    })
    .await
    .map_err(|_| unverified_destination())??;
    for ((_, destination), checked) in pairs.iter_mut().zip(destinations) {
        *destination = checked;
    }
    Ok(())
}

// User options are merged after the transfer paths. Pin the operation and both paths
// to the snapshot and approved target, including an absolute remote path on a file copy.
fn bind_vss_transfer(
    payload: &mut Value,
    params: &GenericTransferParams,
    review: Option<&destination::Review>,
) -> Result<(), String> {
    let (src, endpoint) = if params.is_dir {
        (
            params.source.as_str(),
            params
                .transfer_type
                .endpoint()
                .ok_or_else(vss::unverified_destination)?,
        )
    } else {
        let (parent, name) = params
            .source
            .rsplit_once(['/', '\\'])
            .ok_or_else(vss::unverified_destination)?;
        if params.transfer_type != OperationType::Copy
            || name.is_empty()
            || name.contains('\\')
            || payload["srcRemote"] != name
            || payload["dstRemote"] != name
        {
            return Err(vss::unverified_destination());
        }
        (parent, operations::COPYFILE)
    };
    if payload["_path"] != endpoint || payload.get("_async").is_some() {
        return Err(vss::unverified_destination());
    }
    payload["srcFs"] = json!(src);
    payload["dstFs"] = json!(review.map_or(params.dest.as_str(), |r| r.fs.as_str()));
    let dry = params.resolve_dry_run();
    for block in ["_config", "_filter"] {
        if let Some(fields) = payload.get_mut(block).and_then(Value::as_object_mut) {
            fields.retain(|key, _| !key.replace(['-', '_'], "").eq_ignore_ascii_case("dryrun"));
        }
    }
    payload
        .as_object_mut()
        .ok_or_else(vss::unverified_destination)?
        .retain(|key, _| !key.replace(['-', '_'], "").eq_ignore_ascii_case("dryrun"));
    payload["dry_run"] = json!(dry);
    constrain_vss_payload(payload)
}

fn constrain_vss_payload(payload: &mut Value) -> Result<(), String> {
    for block in [Some(&*payload), payload.get("_config")]
        .into_iter()
        .flatten()
    {
        if let Some(fields) = block.as_object() {
            for (key, value) in fields {
                match key.replace(['-', '_'], "").to_ascii_lowercase().as_str() {
                    "backupdir" | "suffix" if value != "" => {
                        return Err(vss::unverified_destination());
                    }
                    "nametransform" | "copydest" | "comparedest" | "metadatamapper"
                        if value != &json!([]) && !value.is_null() =>
                    {
                        return Err(vss::unverified_destination());
                    }
                    "partialsuffix" if value != ".partial" => {
                        return Err(vss::unverified_destination());
                    }
                    _ => {}
                }
            }
        }
    }
    let object = payload
        .as_object_mut()
        .ok_or_else(|| invalid_option("_config"))?;
    let config = object
        .entry("_config")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| invalid_option("_config"))?;
    // Also override process defaults after checking all spellings above.
    config.insert("BackupDir".to_owned(), json!(""));
    config.insert("Suffix".to_owned(), json!(""));
    // A lost snapshot is a read error and must never authorize continuing deletions.
    // rclone's fs.DeleteModeAfter (the RC field is a numeric enum).
    const DELETE_AFTER: u8 = 3;
    config.insert("DeleteMode".to_owned(), json!(DELETE_AFTER));
    config.insert("IgnoreErrors".to_owned(), json!(false));
    config.insert("Inplace".to_owned(), json!(false));
    Ok(())
}

/// The `operations/rmdirs` call that follows a delete of the same folder. It gets none of the
/// filters: `rmdirs` counts a folder that holds only files the filters exclude as empty and then
/// fails to remove it. The folder it was given stays.
fn rmdirs_after(delete: &Value) -> Value {
    let mut payload = delete.clone();
    if let Some(body) = payload.as_object_mut() {
        body.remove("_filter");
        body.insert("remote".to_string(), json!(""));
        body.insert("leaveRoot".to_string(), json!(true));
    }
    payload
}

/// The first folder in Android's shared storage whose files decide what the transfer does: a source,
/// or either side where both are compared.
#[cfg(any(target_os = "android", test))]
fn shared_storage_read(
    transfer_type: OperationType,
    target_pairs: &[(String, String)],
) -> Option<&str> {
    let reads_both = matches!(transfer_type, OperationType::Bisync | OperationType::Check);
    target_pairs
        .iter()
        .flat_map(|(source, dest)| [Some(source), reads_both.then_some(dest)])
        .flatten()
        .map(String::as_str)
        .find(|path| path.starts_with("/storage/") || path.starts_with("/sdcard"))
}

/// The checked and encoded requests of a transfer.
enum PreparedTransfer {
    /// Jobs that must run one after another.
    Chain(Vec<ChainJob>),
    /// The calls of one `job/batch`.
    Batch(Vec<Value>),
}

async fn prepare_transfer(
    app: &AppHandle,
    backend: &Backend,
    transfer_type: OperationType,
    target_pairs: Vec<(String, String)>,
    common: &crate::rclone::commands::common::CommonConfigParams,
    metadata: &JobMetadata,
    review: Option<&destination::Review>,
) -> Result<PreparedTransfer, String> {
    let dry_run = metadata.dry_run;
    let delete_mode = if transfer_type == OperationType::Delete {
        DeleteMode::from_config(&common.rclone_config)?
    } else {
        DeleteMode::Files
    };
    if target_pairs.is_empty()
        || target_pairs
            .iter()
            .any(|(source, _)| source.trim().is_empty())
    {
        return Err(invalid_option("source"));
    }
    if transfer_type.takes_destination()
        && target_pairs.iter().any(|(_, dest)| dest.trim().is_empty())
    {
        return Err(invalid_option("destination"));
    }
    if (transfer_type == OperationType::Bisync || transfer_type == OperationType::Archivecreate)
        && target_pairs.len() != 1
    {
        return Err(crate::localized_error!(
            "backendErrors.operations.singleSourceOnly",
            "operation" => format!("{transfer_type:?}")
        ));
    }

    // Without this access the shared storage looks empty, so a sync would delete everything at the
    // destination.
    #[cfg(target_os = "android")]
    if backend.is_local
        && let Some(path) = shared_storage_read(transfer_type, &target_pairs)
        && !crate::rclone::backend::saf_bridge::is_all_files_access_granted()
    {
        return Err(crate::localized_error!(
            "backendErrors.file.noStorageAccess",
            "path" => path
        ));
    }

    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
    let windows = backend_os(app, backend).await? == "windows";
    let mut tasks = Vec::with_capacity(target_pairs.len());
    for (source, _) in &target_pairs {
        let transport = transport.as_ref();
        let runtime_remote_options = common.runtime_remote_options.as_ref();
        tasks.push(async move {
            if transfer_type == OperationType::Copyurl {
                Ok(false)
            } else {
                is_directory(transport, source, runtime_remote_options, windows).await
            }
        });
    }

    let dir_results = join_all(tasks)
        .await
        .into_iter()
        .collect::<Result<Vec<_>, _>>()?;

    // Validate that Sync, Bisync, Check and Index do not contain files
    if matches!(
        transfer_type,
        OperationType::Sync | OperationType::Bisync | OperationType::Check | OperationType::Index
    ) {
        for ((source, _), is_dir) in target_pairs.iter().zip(&dir_results) {
            if !*is_dir {
                return Err(crate::localized_error!(
                    "backendErrors.operations.directoriesOnly",
                    "operation" => format!("{transfer_type:?}"),
                    "source" => source
                ));
            }
        }
    }

    // Sources synced into the same destination run as one union source: separate syncs would
    // each delete there what the others copied. The probes above still stop a missing source,
    // which a union would otherwise skip and so delete its files from the destination.
    let (target_pairs, dir_results) = if transfer_type == OperationType::Sync {
        let mut groups: Vec<(Vec<String>, String)> = Vec::new();
        for (source, dest) in target_pairs {
            match groups
                .iter_mut()
                .find(|(_, group_dest)| *group_dest == dest)
            {
                Some((sources, _)) => sources.push(source),
                None => groups.push((vec![source], dest)),
            }
        }
        let pairs = groups
            .into_iter()
            .map(|(mut sources, dest)| {
                let source = if sources.len() == 1 {
                    sources.remove(0)
                } else {
                    if let Some(source) = sources.iter().find(|s| overlaps(s, &dest, windows)) {
                        return Err(crate::localized_error!(
                            "backendErrors.operations.sourceOverlapsDestination",
                            "source" => source,
                            "destination" => &dest
                        ));
                    }
                    union_of(&sources, common.runtime_remote_options.as_ref())?
                };
                Ok((source, dest))
            })
            .collect::<Result<Vec<_>, String>>()?;
        let dirs = vec![true; pairs.len()];
        (pairs, dirs)
    } else {
        (target_pairs, dir_results)
    };

    let filenames = common
        .rclone_config
        .get("filenames")
        .and_then(Value::as_array);

    // Copies or moves of several sources into one destination run one after another: at the
    // same time they race for a path that is in more than one source, and which file ends up
    // there is chance. They run last source first, so the first listed one ends up there, as in
    // a sync of several sources. A move still deletes every source's file; only `--backup-dir`
    // keeps the versions it replaced.
    let one_by_one = matches!(transfer_type, OperationType::Copy | OperationType::Move)
        && target_pairs
            .iter()
            .enumerate()
            .any(|(i, (_, dest))| target_pairs[..i].iter().any(|(_, other)| other == dest));

    // The empty folders can only be removed once the files are gone, and the calls of one
    // batch run at the same time: every delete then its rmdirs is a chain.
    let then_rmdirs = delete_mode == DeleteMode::FilesAndEmptyFolders;

    let mut inputs = Vec::new();
    let mut chain_jobs = Vec::new();

    for (i, ((source, mut dest), is_dir)) in target_pairs.into_iter().zip(dir_results).enumerate() {
        let mut config = common.rclone_config.clone();
        if transfer_type == OperationType::Archivecreate {
            let format = config
                .get("format")
                .and_then(Value::as_str)
                .unwrap_or("zip");
            dest = build_archive_final_dest(&source, &dest, format);
        }
        if transfer_type == OperationType::Copyurl
            && let Some(filename) = filenames.and_then(|names| names.get(i))
        {
            let filename = filename.as_str().unwrap_or("");
            if !filename.is_empty() {
                dest = format!(
                    "{}/{}",
                    dest.trim_end_matches(|ch| ch == '/' || (windows && ch == '\\')),
                    filename
                );
            }
            if let Some(map) = config.as_object_mut() {
                map.insert("autoFilename".to_string(), json!(filename.is_empty()));
            }
        }

        let params = GenericTransferParams {
            source: source.clone(),
            dest: dest.clone(),
            rclone_config: config,
            filter_options: common.filter_options.clone(),
            backend_options: common.backend_options.clone(),
            runtime_remote_options: common.runtime_remote_options.clone(),
            transfer_type,
            is_dir,
            dry_run: Some(dry_run),
        };
        let (endpoint, payload) = if matches!(
            transfer_type,
            OperationType::Archivecreate | OperationType::Cryptcheck
        ) {
            let (endpoint, payload) = build_special_transfer_payload(app, backend, &params).await?;
            (endpoint.to_string(), payload)
        } else if one_by_one || then_rmdirs {
            let mut payload = params.to_rclone_body(windows)?;
            if review.is_some() || metadata.vss_session.is_some() {
                bind_vss_transfer(&mut payload, &params, review)?;
            }
            let endpoint = payload
                .as_object_mut()
                .and_then(|body| body.remove("_path"))
                .and_then(|path| path.as_str().map(str::to_string))
                .ok_or_else(|| invalid_option("_path"))?;
            (endpoint, payload)
        } else {
            let mut payload = params.to_rclone_body(windows)?;
            if review.is_some() || metadata.vss_session.is_some() {
                bind_vss_transfer(&mut payload, &params, review)?;
            }
            inputs.push(payload);
            continue;
        };
        let mut job_metadata = metadata.clone();
        job_metadata.source = if metadata.vss_session.is_some() {
            metadata.source.get(i).cloned().into_iter().collect()
        } else {
            vec![source]
        };
        job_metadata.destination = dest;
        // Only folders hold empty folders; a file source is deleted as a file.
        // They stay Delete jobs: a profile's running state and its Stop button go by job type.
        let rmdirs = (then_rmdirs && is_dir).then(|| ChainJob {
            endpoint: operations::RMDIRS.to_string(),
            payload: rmdirs_after(&payload),
            metadata: job_metadata.clone(),
        });
        chain_jobs.push(ChainJob {
            endpoint,
            payload,
            metadata: job_metadata,
        });
        chain_jobs.extend(rmdirs);
    }
    if one_by_one {
        chain_jobs.reverse();
    }

    if let Some(review) = review {
        review.admit(transport.as_ref(), dry_run).await?;
    }
    if let Some(snapshot) = metadata.vss_session.as_ref()
        && snapshot.interrupted().await
    {
        return Err(crate::localized_error!("backendErrors.backup.vssLeaseLost"));
    }

    Ok(if chain_jobs.is_empty() {
        PreparedTransfer::Batch(inputs)
    } else {
        PreparedTransfer::Chain(chain_jobs)
    })
}

async fn submit_transfer(
    app: AppHandle,
    backend: Backend,
    transfer: PreparedTransfer,
    chain: ChainMode,
    metadata: JobMetadata,
    start: StartingGuard,
) -> Result<u64, String> {
    match transfer {
        PreparedTransfer::Chain(mut jobs) => {
            // A foreground chain returns only when its earlier jobs, listed themselves, have
            // ended.
            let _start = (chain == ChainMode::Background).then_some(start);
            if metadata.vss_session.is_some() {
                let preceding_jobs = jobs.len() - 1;
                for job in jobs.iter_mut().take(preceding_jobs) {
                    job.metadata.vss_chain_continues = true;
                }
            }
            run_chain(app, backend, jobs, chain).await
        }
        PreparedTransfer::Batch(inputs) => {
            let _start = start;
            crate::rclone::commands::job::submit_batch_job_with_options(
                app,
                inputs,
                metadata,
                SubmitJobOptions {
                    backend: Some(backend),
                    ..Default::default()
                },
            )
            .await
        }
    }
}

pub async fn start_profile_batch(
    app: AppHandle,
    transfer_type: OperationType,
    params: ProfileParams,
) -> Result<u64, String> {
    let resolved = crate::rclone::commands::common::resolve_profile_settings(
        &app,
        &params.remote_name,
        &params.profile_name,
        transfer_type,
        params.backend_name.as_deref(),
    )
    .await?;

    start_resolved_profile_batch(app, resolved, transfer_type, params).await
}

pub(crate) async fn start_resolved_profile_batch(
    app: AppHandle,
    resolved: ResolvedProfile,
    transfer_type: OperationType,
    params: ProfileParams,
) -> Result<u64, String> {
    let backend = resolved.backend;
    let mut common = resolved.params;

    // A changed folder of one source has to be synced with the same folder of every other
    // source, so a sync of several sources runs whole, as one union.
    let several_sync_sources = transfer_type == OperationType::Sync && common.source.len() > 1;
    let mut scoped = params
        .scoped_targets
        .filter(|t| !t.is_empty() && !several_sync_sources);
    // An index run keeps the whole folder as its source and tells rclone what changed in it.
    if transfer_type == OperationType::Index
        && let Some(targets) = scoped.take()
    {
        narrow_to_changes(&mut common.source, &mut common.rclone_config, targets);
    }

    let (target_pairs, is_scoped) = if transfer_type != OperationType::Bisync
        && let Some(scoped) = scoped
    {
        (scoped, true)
    } else {
        let dest = common.dest.clone();
        if dest.is_empty() && transfer_type.takes_destination() {
            return Err(crate::localized_error!(
                "backendErrors.operations.destinationMissing"
            ));
        }
        (
            common
                .source
                .iter()
                .map(|s| (s.clone(), dest.clone()))
                .collect(),
            false,
        )
    };

    // Detect if DryRun was set in the resolved options
    let dry_run = lookup_dry_run(
        &common.rclone_config,
        common.backend_options.as_ref(),
        transfer_type,
    );

    let metadata_source = if is_scoped {
        target_pairs.iter().map(|(s, _)| s.clone()).collect()
    } else {
        common.source.clone()
    };
    let metadata_dest = if is_scoped {
        target_pairs
            .first()
            .map(|(_, d)| d.clone())
            .unwrap_or_else(|| common.dest.clone())
    } else {
        common.dest.clone()
    };

    let metadata = JobMetadata::new(
        params.remote_name.clone(),
        transfer_type.as_job_type().unwrap_or(JobType::Sync),
        metadata_source,
        metadata_dest,
    )
    .with_starter(Some(Starter::profile(params.profile_name.clone())))
    .with_origin(params.source)
    .with_no_cache(params.no_cache.unwrap_or(false))
    .with_dry_run(dry_run)
    .with_execute_id(params.execute_id);

    submit_transfer_batch(
        app,
        backend,
        transfer_type,
        target_pairs,
        &common,
        ChainMode::Background,
        metadata,
    )
    .await
}

#[cfg(test)]
mod batch_tests {
    use super::*;
    use crate::rclone::backend::{BackendManager, runtime::RuntimeInfo};
    use crate::rclone::commands::common::{CommonConfigParams, parse_common_config};
    use crate::utils::{
        test_rc::{read_request, respond},
        types::state::RcloneState,
    };
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::net::{TcpListener, TcpStream};

    struct BatchBackend {
        app: AppHandle,
        backend: Backend,
        server: tokio::task::JoinHandle<Vec<(String, Value)>>,
    }

    impl Drop for BatchBackend {
        fn drop(&mut self) {
            self.server.abort();
        }
    }

    async fn read_rpc(listener: &TcpListener) -> (TcpStream, String, Value) {
        let (mut stream, _) = listener.accept().await.unwrap();
        let (path, body) = read_request(&mut stream).await.unwrap();
        (stream, path, body)
    }

    impl BatchBackend {
        async fn client(port: u16) -> (AppHandle, Backend) {
            let backend = Backend::new_remote("Captured NAS", "127.0.0.1", port);
            let app = AppHandle::default();
            let manager = BackendManager::new();
            manager
                .set_runtime_info(
                    &backend.name,
                    RuntimeInfo {
                        os: Some("linux".into()),
                        ..Default::default()
                    },
                )
                .await;
            app.manage(manager);
            app.manage(RcloneState::new(
                reqwest::Client::builder()
                    .timeout(Duration::from_secs(3))
                    .build()
                    .unwrap(),
                Arc::new(RoutingTransport::new(app.clone())),
            ));
            (app, backend)
        }

        async fn new(
            stats: Vec<(&'static str, Result<bool, &'static str>)>,
            expect_job: bool,
        ) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let (app, backend) = Self::client(listener.local_addr().unwrap().port()).await;
            let server = crate::utils::spawn(async move {
                let mut pending = Vec::new();
                // Wait for every probe before replying, then finish in reverse source order.
                // A sequential probe implementation cannot progress through this server.
                for _ in &stats {
                    let request = read_rpc(&listener).await;
                    assert_eq!(request.1, "/operations/stat");
                    pending.push(request);
                }
                let mut requests = Vec::new();
                for (remote, result) in stats.into_iter().rev() {
                    let index = pending
                        .iter()
                        .position(|(_, _, body)| body["remote"] == remote)
                        .unwrap();
                    let (mut stream, path, body) = pending.remove(index);
                    let (status, response) = match result {
                        Ok(is_dir) => (200, json!({"item": {"IsDir": is_dir}})),
                        Err(error) => (403, json!({"error": error})),
                    };
                    respond(&mut stream, status, response).await;
                    requests.push((path, body));
                    tokio::task::yield_now().await;
                }
                if expect_job {
                    let (mut stream, path, body) = read_rpc(&listener).await;
                    requests.push((path, body));
                    // Capture the first job without starting job monitoring or mutating files.
                    respond(&mut stream, 500, json!({"error": "batch captured"})).await;
                }
                requests
            });
            Self {
                app,
                backend,
                server,
            }
        }

        async fn submit(
            &self,
            operation: OperationType,
            common: &CommonConfigParams,
        ) -> Result<u64, String> {
            let pairs = common
                .source
                .iter()
                .map(|source| (source.clone(), common.dest.clone()))
                .collect();
            self.submit_pairs(operation, common, pairs).await
        }

        async fn submit_pairs(
            &self,
            operation: OperationType,
            common: &CommonConfigParams,
            pairs: Vec<(String, String)>,
        ) -> Result<u64, String> {
            let metadata = JobMetadata::new(
                "drive",
                operation.as_job_type().unwrap(),
                common.source.clone(),
                common.dest.clone(),
            )
            .with_no_cache(true);
            tokio::time::timeout(
                Duration::from_secs(5),
                submit_transfer_batch(
                    self.app.clone(),
                    self.backend.clone(),
                    operation,
                    pairs,
                    common,
                    ChainMode::Foreground,
                    metadata,
                ),
            )
            .await
            .expect("batch preparation must finish")
        }

        async fn requests(&mut self) -> Vec<(String, Value)> {
            tokio::time::timeout(Duration::from_secs(5), &mut self.server)
                .await
                .unwrap()
                .unwrap()
        }
    }

    #[tokio::test]
    async fn a_transfer_is_listed_under_its_remote_until_rclone_has_a_job() {
        use crate::utils::types::state::RcloneState;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        app.manage(RcloneState::new(
            reqwest::Client::new(),
            std::sync::Arc::new(RoutingTransport::new(app.clone())),
        ));
        let mut common = common_config();
        common.source = vec!["/home/photos".into()];
        common.dest = "drive:photos".into();
        let metadata = JobMetadata::new(
            "drive:",
            JobType::Sync,
            common.source.clone(),
            common.dest.clone(),
        )
        .with_starter(Some(Starter::profile("daily")))
        .with_no_cache(true);
        let transfer = crate::utils::spawn({
            let app = app.clone();
            async move {
                submit_transfer_batch(
                    app,
                    Backend::new_remote("NAS", "127.0.0.1", port),
                    OperationType::Sync,
                    vec![("/home/photos".into(), "drive:photos".into())],
                    &common,
                    ChainMode::Background,
                    metadata,
                )
                .await
            }
        });

        let (connection, _) = listener.accept().await.unwrap();
        let activities = app.state::<BackendManager>().activities_for("NAS");
        let all = activities.all();
        assert_eq!(all.len(), 1);
        assert!(all[0].is_profile("drive", "daily"));
        assert_eq!(all[0].fs, "/home/photos");

        drop((connection, listener));
        assert!(transfer.await.unwrap().is_err());
        assert!(activities.all().is_empty());
    }

    #[tokio::test]
    async fn vss_sync_and_copy_recheck_the_effective_target_before_submission() {
        for operation in [OperationType::Sync, OperationType::Copy] {
            let tmp = tempfile::tempdir().unwrap();
            let live = tmp.path().join("live");
            std::fs::create_dir(&live).unwrap();
            let known = tmp.path().join("known_hosts");
            let trusted = "192.0.2.1 algorithm first\n192.0.2.2 algorithm second";
            std::fs::write(&known, trusted).unwrap();
            let record = tmp.path().join("approval");
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let (app, backend) = BatchBackend::client(listener.local_addr().unwrap().port()).await;
            let rc = RoutingTransport::for_backend(app.clone(), backend.clone());
            let mirror = live.clone();
            let keys = known.clone();
            let server = crate::utils::spawn(async move {
                let mut marker = None;
                let mut writes = 0;
                let mut legacy = true;
                loop {
                    let (mut stream, path, body) = read_rpc(&listener).await;
                    let response = match path.as_str() {
                        "/config/get" => {
                            json!({"type":"sftp","host":"192.0.2.1","user":"backup","known_hosts_file":keys})
                        }
                        "/config/providers" if legacy => {
                            legacy = false;
                            json!({"providers":[{"Name":"sftp","Options":[]}]})
                        }
                        "/config/providers" => {
                            json!({"providers":[{"Name":"sftp","Options":[{"Name":"host_keys"}]}]})
                        }
                        "/operations/stat" if body["fs"] == "snapshot:" => {
                            json!({"item":{"IsDir":true}})
                        }
                        "/operations/stat" => match &marker {
                            Some(name) => json!({"item":{"Size":String::len(name),"IsDir":false}}),
                            None => json!({"item":null}),
                        },
                        "/operations/copyfile" => {
                            let name = body["dstRemote"].as_str().unwrap().to_owned();
                            assert!(name.starts_with(".rcm-probe-"));
                            assert!(
                                body["dstFs"]
                                    .as_str()
                                    .unwrap()
                                    .contains("host_keys='algorithm first'")
                            );
                            writes += 1;
                            if writes == 3 {
                                std::fs::write(mirror.join(&name), &name).unwrap();
                            }
                            marker = Some(name);
                            json!({})
                        }
                        "/operations/deletefile" => {
                            let name = marker.take().unwrap();
                            if writes == 3 {
                                std::fs::remove_file(mirror.join(name)).unwrap();
                            }
                            json!({})
                        }
                        _ => panic!("unexpected operation: {path}"),
                    };
                    respond(&mut stream, 200, response).await;
                    if writes == 3 && marker.is_none() && path == "/operations/stat" {
                        break;
                    }
                }
            });
            let profile = |host: &str| {
                parse_common_config(
                    &json!({"app":{"useVss":true},"rclone":{"srcFs":[live],"dstFs":"store:folder",
                    "remotes":{"store":{"host":host}}}}),
                    &json!({"runtimeRemoteConfigs":{"Default":{"store":{"user":"reviewed"}}}}),
                )
                .unwrap()
            };
            let common = profile("192.0.2.1");
            let inspect = |params| {
                destination::inspect_target(
                    rc.as_ref(),
                    params,
                    common.source.clone(),
                    record.clone(),
                )
            };
            let mut review = inspect(&common).await.unwrap();
            let id = review.id.clone();
            assert!(
                review
                    .approve(rc.as_ref(), &id)
                    .await
                    .unwrap_err()
                    .contains("vssPinningRequired")
            );
            assert!(!record.exists());
            review.approve(rc.as_ref(), &id).await.unwrap();
            let other = profile("192.0.2.2");
            let changed = inspect(&other).await.unwrap();
            assert_eq!(changed.server, "reviewed@192.0.2.2:22");
            assert!(
                changed
                    .admit(rc.as_ref(), false)
                    .await
                    .unwrap_err()
                    .contains("vssReviewRequired")
            );
            let metadata = JobMetadata::new(
                "store",
                operation.as_job_type().unwrap(),
                common.source.clone(),
                common.dest.clone(),
            );
            let prepare = || {
                prepare_transfer(
                    &app,
                    &backend,
                    operation,
                    vec![("snapshot:source".into(), common.dest.clone())],
                    &common,
                    &metadata,
                    Some(&review),
                )
            };

            // Rotation between inspection and submission must not switch the accepted key.
            std::fs::write(&known, "192.0.2.1 algorithm replacement").unwrap();
            assert!(inspect(&common).await.unwrap().require_approval().is_err());
            let PreparedTransfer::Batch(batch) = prepare().await.unwrap() else {
                panic!("expected batch")
            };
            assert_eq!(batch[0]["_path"], operation.endpoint().unwrap());
            assert_eq!(batch[0]["dstFs"], review.fs);
            assert!(review.fs.contains("known_hosts_file=''"));
            assert!(review.fs.contains("host_keys='algorithm first'"));
            assert!(review.fs.contains("user='reviewed'"));
            std::fs::write(&known, trusted).unwrap();

            // The next probe returns to the live tree. Neither operation may reach submission.
            assert!(matches!(prepare().await, Err(e) if e.contains("vssLoop")));
            server.await.unwrap();
            assert!(!record.exists());
            assert!(live.read_dir().unwrap().next().is_none());
            assert!(
                review
                    .admit(rc.as_ref(), false)
                    .await
                    .unwrap_err()
                    .contains("vssReviewRequired")
            );
        }
    }

    #[tokio::test]
    async fn prepared_vss_directories_run_as_one_read_only_union() {
        let mut runner = BatchBackend::new(
            vec![("First folder", Ok(true)), ("Second's folder", Ok(true))],
            true,
        )
        .await;
        let prefix =
            ":local,copy_links=false,links=false,no_check_updated=false:/protected/snapshot";
        let mut common = common_config();
        common.source = vec![
            format!("{prefix}/First folder"),
            format!("{prefix}/Second's folder"),
        ];
        common.dest = "/fixture/destination".into();
        let pairs = common
            .source
            .iter()
            .map(|source| (source.clone(), common.dest.clone()))
            .collect();
        let metadata = JobMetadata::new(
            "fixture",
            OperationType::Sync.as_job_type().unwrap(),
            common.source.clone(),
            common.dest.clone(),
        )
        .with_no_cache(true);

        let error = submit_transfer_batch(
            runner.app.clone(),
            runner.backend.clone(),
            OperationType::Sync,
            pairs,
            &common,
            ChainMode::Foreground,
            metadata,
        )
        .await
        .unwrap_err();
        assert!(error.contains("batch captured"), "{error}");
        let requests = runner.requests().await;
        assert_eq!(requests[0].1["fs"], prefix);
        assert_eq!(requests[1].1["fs"], prefix);
        let inputs = requests[2].1["inputs"].as_array().unwrap();
        assert_eq!(inputs.len(), 1);
        assert_eq!(inputs[0]["_path"], crate::rclone::endpoints::sync::SYNC);
        assert_eq!(
            inputs[0]["srcFs"],
            r#":union,upstreams='":local,copy_links=false,links=false,no_check_updated=false:/protected/snapshot/First folder:ro" ":local,copy_links=false,links=false,no_check_updated=false:/protected/snapshot/Second''s folder:ro"':"#
        );
        assert_eq!(inputs[0]["dstFs"], "/fixture/destination");
    }

    #[tokio::test]
    async fn a_transfer_that_gets_no_job_is_in_the_log_of_its_remote() {
        use crate::rclone::state::log::LogCache;

        let runner = BatchBackend::new(vec![], false).await;
        runner.app.manage(LogCache::new(10));
        let common = common_config();
        let result = submit_transfer_batch(
            runner.app.clone(),
            runner.backend.clone(),
            OperationType::Copy,
            vec![],
            &common,
            ChainMode::Foreground,
            JobMetadata::new("drive", JobType::Copy, common.source.clone(), String::new()),
        )
        .await;
        assert!(result.is_err());
        let log = runner.app.state::<LogCache>().get("Captured NAS", "drive");
        assert_eq!(log.len(), 1);
        assert!(log[0].message.contains("could not start"), "{log:?}");
    }

    #[tokio::test]
    async fn vss_rejects_remote_rclone_before_any_transfer_request() {
        let mut runner = BatchBackend::new(vec![], false).await;
        let common = vss_config(r"D:\Source");
        for operation in [OperationType::Sync, OperationType::Copy] {
            let error = runner.submit(operation, &common).await.unwrap_err();
            assert!(
                error.contains("backendErrors.backup.vssUnsupported"),
                "{error}"
            );
        }
        assert!(runner.requests().await.is_empty());
    }

    #[test]
    fn vss_preserves_the_io_error_guard_and_rejects_secondary_write_paths() {
        let mut safe = json!({"_config": {"DeleteMode": 1, "IgnoreErrors": true, "Inplace": true, "Transfers": 4}});
        constrain_vss_payload(&mut safe).unwrap();
        assert_eq!(safe["_config"]["DeleteMode"], 3);
        assert_eq!(safe["_config"]["IgnoreErrors"], false);
        assert_eq!(safe["_config"]["Inplace"], false);
        assert_eq!(safe["_config"]["BackupDir"], "");
        assert_eq!(safe["_config"]["Transfers"], 4);

        for options in [
            json!({"BackupDir": "other:history"}),
            json!({"Suffix": ".old"}),
        ] {
            let result = constrain_vss_payload(&mut json!({"_config": options}));
            assert!(result.unwrap_err().contains("vssDestinationUnverified"));
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn vss_does_not_accept_unverified_destinations() {
        for destination in [
            "samehost:share",
            "sftp:target",
            r"\\host\share",
            r"?:target",
        ] {
            let directory = tempfile::tempdir().unwrap();
            let source = directory.path().to_str().unwrap().to_owned();
            let error =
                verify_vss_destinations(vec![source.clone()], &mut [(source, destination.into())])
                    .await
                    .unwrap_err();
            assert!(error.contains("vssDestinationUnverified"), "{error}");
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn invalid_snapshot_source_stops_local_transfer_during_preparation() {
        let mut runner = BatchBackend::new(vec![], false).await;
        runner.backend.is_local = true;
        for operation in [OperationType::Sync, OperationType::Copy] {
            let error = runner
                .submit(operation, &vss_config("D:relative"))
                .await
                .unwrap_err();
            assert!(
                error.contains("backendErrors.backup.vssSourceInvalid"),
                "{error}"
            );

            // A valid source must still be rejected without a saved destination profile.
            let error = runner
                .submit(operation, &vss_config(r"D:\Source"))
                .await
                .unwrap_err();
            assert!(
                error.contains("backendErrors.backup.vssDestinationUnverified"),
                "{error}"
            );
        }
        assert!(runner.requests().await.is_empty());
    }

    fn vss_config(source: &str) -> CommonConfigParams {
        parse_common_config(
            &json!({
                "app": { "useVss": true },
                "rclone": { "srcFs": [source], "dstFs": "target:backup" }
            }),
            &json!({}),
        )
        .unwrap()
    }

    fn common_config() -> CommonConfigParams {
        parse_common_config(
            &json!({
                "srcFs": ["drive:first/旅行.txt", "drive:second/Arşiv"],
                "dstFs": "target:backup",
                "remotes": {"drive": {"region": "a'b,c"}}
            }),
            &json!({}),
        )
        .unwrap()
    }

    #[tokio::test]
    async fn delete_and_empty_folders_start_with_the_delete_of_the_first_source() {
        let mut runner =
            BatchBackend::new(vec![("old", Ok(true)), ("older", Ok(true))], true).await;
        let mut common = common_config();
        common.source = vec!["drive:old".into(), "drive:older".into()];
        common.dest = String::new();
        common.rclone_config = json!({"deleteMode": "filesAndEmptyFolders"});
        let error = runner
            .submit(OperationType::Delete, &common)
            .await
            .unwrap_err();
        assert!(error.contains("batch captured"), "{error}");
        let requests = runner.requests().await;
        // One job at a time, not a job/batch: the rmdirs must wait for the delete.
        assert_eq!(requests[2].0, "/operations/delete");
        assert!(requests[2].1["fs"].as_str().unwrap().ends_with(":old"));
    }

    #[tokio::test]
    async fn inline_local_snapshot_sources_keep_their_root_in_stat_and_transfer_payloads() {
        let prefix = ":local,copy_links=false,links=false,no_check_updated=false:";
        for is_dir in [true, false] {
            let mut backend = BatchBackend::new(vec![("BackupData", Ok(is_dir))], true).await;
            let mut common = common_config();
            common.source = vec![format!("{prefix}/protected/snapshot/BackupData")];
            let operation = if is_dir {
                OperationType::Sync
            } else {
                OperationType::Copy
            };
            assert!(
                backend
                    .submit(operation, &common)
                    .await
                    .unwrap_err()
                    .contains("batch captured")
            );
            let requests = backend.requests().await;
            assert_eq!(requests[0].1["fs"], format!("{prefix}/protected/snapshot"));
            assert_eq!(requests[0].1["remote"], "BackupData");
            let input = &requests[1].1["inputs"][0];
            if is_dir {
                assert_eq!(input["srcFs"], common.source[0]);
                assert_eq!(input["_path"], "sync/sync");
            } else {
                assert_eq!(input["srcFs"], format!("{prefix}/protected/snapshot"));
                assert_eq!(input["srcRemote"], "BackupData");
                assert_eq!(input["_path"], operations::COPYFILE);
            }
        }
    }

    #[tokio::test]
    async fn concurrent_probes_keep_file_and_directory_inputs_in_source_order() {
        let mut backend = BatchBackend::new(
            vec![("first/旅行.txt", Ok(false)), ("second/Arşiv", Ok(true))],
            true,
        )
        .await;
        let common = common_config();
        // Each source into a destination of its own, as a changed-only run sends them.
        let pairs = vec![
            (
                "drive:first/旅行.txt".to_string(),
                "target:backup".to_string(),
            ),
            (
                "drive:second/Arşiv".to_string(),
                "target:backup/Arşiv".to_string(),
            ),
        ];
        assert!(
            backend
                .submit_pairs(OperationType::Copy, &common, pairs)
                .await
                .unwrap_err()
                .contains("batch captured")
        );
        let requests = backend.requests().await;
        assert_eq!(requests[0].1["remote"], "second/Arşiv");
        assert_eq!(requests[1].1["remote"], "first/旅行.txt");
        for (_, stat) in &requests[..2] {
            assert_eq!(stat["fs"], "drive,region='a''b,c':");
        }
        assert_eq!(requests[2].0, "/job/batch");
        let inputs = requests[2].1["inputs"].as_array().unwrap();
        assert_eq!(inputs.len(), 2);
        assert_eq!(inputs[0]["_path"], operations::COPYFILE);
        assert_eq!(inputs[0]["srcFs"], "drive,region='a''b,c':first");
        assert_eq!(inputs[0]["srcRemote"], "旅行.txt");
        assert_eq!(inputs[0]["dstFs"], "target:backup");
        assert_eq!(inputs[0]["dstRemote"], "旅行.txt");
        assert_eq!(inputs[1]["_path"], crate::rclone::endpoints::sync::COPY);
        assert_eq!(inputs[1]["srcFs"], "drive,region='a''b,c':second/Arşiv");
        assert_eq!(inputs[1]["dstFs"], "target:backup/Arşiv");
    }

    #[tokio::test]
    async fn moves_of_several_sources_into_one_destination_run_last_source_first() {
        let mut backend = BatchBackend::new(
            vec![("first/旅行.txt", Ok(false)), ("second/Arşiv", Ok(true))],
            true,
        )
        .await;
        assert!(
            backend
                .submit(OperationType::Move, &common_config())
                .await
                .unwrap_err()
                .contains("batch captured")
        );
        let requests = backend.requests().await;
        // The first job goes alone; the chain stops there because the test backend fails it.
        assert_eq!(requests.len(), 3);
        assert_eq!(
            requests[2].0,
            format!("/{}", crate::rclone::endpoints::sync::MOVE)
        );
        let job = &requests[2].1;
        assert!(job.get("_path").is_none());
        assert_eq!(job["srcFs"], "drive,region='a''b,c':second/Arşiv");
        assert_eq!(job["dstFs"], "target:backup");
    }

    #[tokio::test]
    async fn file_sources_reject_sync_before_job_submission() {
        let mut backend = BatchBackend::new(
            vec![("first/旅行.txt", Ok(false)), ("second/Arşiv", Ok(true))],
            false,
        )
        .await;
        let error = backend
            .submit(OperationType::Sync, &common_config())
            .await
            .unwrap_err();
        assert!(error.contains("backendErrors.operations.directoriesOnly"));
        assert!(error.contains("drive:first/旅行.txt"));
        assert_eq!(backend.requests().await.len(), 2);
    }

    #[tokio::test]
    async fn sync_sources_into_one_destination_run_as_one_union() {
        let mut backend = BatchBackend::new(
            vec![("first", Ok(true)), ("second/My \"Docs\"", Ok(true))],
            true,
        )
        .await;
        let common = parse_common_config(
            &json!({
                "srcFs": ["drive:first", "drive:second/My \"Docs\""],
                "dstFs": "target:backup",
                "remotes": {"drive": {"region": "a'b,c"}, "target": {"chunk_size": 8}}
            }),
            &json!({}),
        )
        .unwrap();
        assert!(
            backend
                .submit(OperationType::Sync, &common)
                .await
                .unwrap_err()
                .contains("batch captured")
        );
        let requests = backend.requests().await;
        assert_eq!(requests[2].0, "/job/batch");
        let inputs = requests[2].1["inputs"].as_array().unwrap();
        assert_eq!(inputs.len(), 1);
        assert_eq!(inputs[0]["_path"], crate::rclone::endpoints::sync::SYNC);
        assert_eq!(
            inputs[0]["srcFs"],
            r#":union,upstreams='"drive,region=''a''''b,c'':first:ro" "drive,region=''a''''b,c'':second/My ""Docs"":ro"':"#
        );
        assert_eq!(inputs[0]["dstFs"], "target,chunk_size='8':backup");
    }

    #[tokio::test]
    async fn a_destination_inside_one_of_several_sync_sources_is_refused() {
        let mut backend =
            BatchBackend::new(vec![("first", Ok(true)), ("second", Ok(true))], false).await;
        let common = parse_common_config(
            &json!({"srcFs": ["drive:first", "drive:second"], "dstFs": "drive:first/backup"}),
            &json!({}),
        )
        .unwrap();
        let error = backend
            .submit(OperationType::Sync, &common)
            .await
            .unwrap_err();
        assert!(error.contains("backendErrors.operations.sourceOverlapsDestination"));
        assert!(error.contains("drive:first/backup"));
        assert_eq!(backend.requests().await.len(), 2);
    }

    #[tokio::test]
    async fn a_changed_folder_of_several_sync_sources_syncs_them_whole() {
        let mut backend =
            BatchBackend::new(vec![("first", Ok(true)), ("second", Ok(true))], true).await;
        let common = parse_common_config(
            &json!({"srcFs": ["drive:first", "drive:second"], "dstFs": "target:backup"}),
            &json!({}),
        )
        .unwrap();
        let resolved = ResolvedProfile {
            backend: backend.backend.clone(),
            params: common,
        };
        let params = ProfileParams {
            remote_name: "drive".into(),
            profile_name: "default".into(),
            backend_name: None,
            source: None,
            no_cache: Some(true),
            scoped_targets: Some(vec![("drive:first/sub".into(), "target:backup/sub".into())]),
            execute_id: None,
        };
        let result = tokio::time::timeout(
            Duration::from_secs(5),
            start_resolved_profile_batch(
                backend.app.clone(),
                resolved,
                OperationType::Sync,
                params,
            ),
        )
        .await
        .expect("batch preparation must finish");
        assert!(result.unwrap_err().contains("batch captured"));
        let requests = backend.requests().await;
        let inputs = requests[2].1["inputs"].as_array().unwrap();
        assert_eq!(inputs.len(), 1);
        assert_eq!(
            inputs[0]["srcFs"],
            r#":union,upstreams='"drive:first:ro" "drive:second:ro"':"#
        );
        assert_eq!(inputs[0]["dstFs"], "target:backup");
    }

    #[tokio::test]
    async fn failed_source_probes_prevent_job_submission() {
        let mut backend = BatchBackend::new(
            vec![
                ("first/旅行.txt", Ok(true)),
                ("second/Arşiv", Err("source denied")),
            ],
            false,
        )
        .await;
        let error = backend
            .submit(OperationType::Copy, &common_config())
            .await
            .unwrap_err();
        assert!(error.contains("source denied"));
        assert_eq!(backend.requests().await.len(), 2);
    }

    #[tokio::test]
    async fn copyurl_skips_probes_and_keeps_optional_filename_alignment() {
        let mut backend = BatchBackend::new(vec![], true).await;
        let common = parse_common_config(
            &json!({
                "srcFs": ["https://example.com/a", "https://example.com/b"],
                "dstFs": "target:incoming",
                "filenames": ["旅行.txt", null]
            }),
            &json!({}),
        )
        .unwrap();
        assert!(
            backend
                .submit(OperationType::Copyurl, &common)
                .await
                .unwrap_err()
                .contains("batch captured")
        );
        let requests = backend.requests().await;
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "/job/batch");
        let inputs = requests[0].1["inputs"].as_array().unwrap();
        assert_eq!(inputs[0]["url"], "https://example.com/a");
        assert_eq!(inputs[0]["remote"], "incoming/旅行.txt");
        assert_eq!(inputs[0]["autoFilename"], false);
        assert_eq!(inputs[1]["url"], "https://example.com/b");
        assert_eq!(inputs[1]["remote"], "incoming");
        assert_eq!(inputs[1]["autoFilename"], true);
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_transfer_needs_storage_access_for_what_it_reads_on_the_device() {
        let read = |operation, source: &str, dest: &str| {
            let pairs = [
                ("drive:docs".into(), "drive:copy".into()),
                (source.into(), dest.into()),
            ];
            shared_storage_read(operation, &pairs).map(str::to_string)
        };
        let phone = "/storage/emulated/0/DCIM";

        assert_eq!(
            read(OperationType::Sync, phone, "drive:").as_deref(),
            Some(phone)
        );
        assert!(read(OperationType::Copy, "/sdcard/DCIM", "drive:").is_some());
        assert!(read(OperationType::Bisync, "drive:", phone).is_some());
        assert!(read(OperationType::Check, "drive:", phone).is_some());

        assert!(read(OperationType::Sync, "drive:", phone).is_none());
        assert!(read(OperationType::Sync, "drive:storage/a", "drive:b").is_none());
        assert!(read(OperationType::Copy, "/data/user/0/app/files", "drive:").is_none());
    }

    fn special_params(operation: OperationType, dry_run: bool) -> GenericTransferParams {
        GenericTransferParams {
            source: "source:photos".into(),
            dest: "target:backup/photos.zip".into(),
            rclone_config: json!({"format": "zip", "prefix": "my files", "fullPath": true}),
            filter_options: Some(HashMap::from([
                ("IncludeRule".into(), json!(["*.jpg", "a,b.png"])),
                ("exclude".into(), json!(["*.tmp"])),
            ])),
            backend_options: Some(HashMap::from([
                ("BWLimit".into(), json!("10M")),
                ("Transfers".into(), json!(2)),
                ("DryRun".into(), json!(!dry_run)),
            ])),
            runtime_remote_options: Some(HashMap::from([
                (
                    "source".into(),
                    json!({"env_auth": true, "region": "a'b,c:d"}),
                ),
                ("target".into(), json!({"chunk_size": 1048576})),
            ])),
            transfer_type: operation,
            is_dir: true,
            dry_run: Some(dry_run),
        }
    }

    fn command_schema() -> Value {
        json!({
            "main": [
                {"Name": "dry_run", "FieldName": "DryRun"},
                {"Name": "bwlimit", "FieldName": "BWLimit"},
                {"Name": "transfers", "FieldName": "Transfers"}
            ],
            "filter": [{"Name": "include", "FieldName": "RulesOpt.IncludeRule"}]
        })
    }

    #[test]
    fn special_transfers_preserve_common_options_and_runtime_paths() {
        for operation in [OperationType::Archivecreate, OperationType::Cryptcheck] {
            for dry_run in [true, false] {
                let mut params = special_params(operation, dry_run);
                if operation == OperationType::Cryptcheck {
                    params.rclone_config = json!({"one_way": true});
                }
                let body = params.to_rclone_body(false).unwrap();
                assert_eq!(body["dry_run"], dry_run);
                assert!(body["_config"].get("DryRun").is_none());
                assert_eq!(body["_config"]["Transfers"], 2);
                assert_eq!(body["_filter"]["IncludeRule"], json!(["*.jpg", "a,b.png"]));
                assert_eq!(
                    body["src"],
                    "source,env_auth='true',region='a''b,c:d':photos"
                );
                assert_eq!(body["dst"], "target,chunk_size='1048576':backup/photos.zip");
                assert!(body.get("source").is_none());
                assert!(body.get("target").is_none());

                let flags = command_flags(&body, &command_schema()).unwrap();
                assert!(flags.contains(&format!("--dry-run={dry_run}")));
                assert!(!flags.contains(&format!("--dry-run={}", !dry_run)));
                for flag in [
                    "--bwlimit=10M",
                    "--transfers=2",
                    "--include=*.jpg",
                    "--include=a,b.png",
                    "--exclude=*.tmp",
                ] {
                    assert!(
                        flags.contains(&flag.to_string()),
                        "missing {flag}: {flags:?}"
                    );
                }
                if operation == OperationType::Archivecreate {
                    assert!(flags.contains(&"--full-path=true".to_string()));
                    assert!(flags.contains(&"--prefix=my files".to_string()));
                } else {
                    assert!(flags.contains(&"--one-way=true".to_string()));
                }
            }
        }
    }

    #[test]
    fn cryptcheck_options_named_by_the_form_reach_the_endpoint_and_the_cli_by_their_cli_names() {
        let mut params = special_params(OperationType::Cryptcheck, false);
        params.rclone_config = json!({
            "oneWay": true,
            "missingOnSrc": "/tmp/src.txt",
            "missingOnDst": "-",
            "differ": "/tmp/differ.txt"
        });
        let body = params.to_rclone_body(false).unwrap();
        assert_eq!(body["one_way"], true);
        assert_eq!(body["missing_on_src"], "/tmp/src.txt");
        assert_eq!(body["missing_on_dst"], "-");
        assert_eq!(body["differ"], "/tmp/differ.txt");
        for form in ["oneWay", "missingOnSrc", "missingOnDst"] {
            assert!(body.get(form).is_none(), "{form} was kept");
        }

        let flags = command_flags(&body, &command_schema()).unwrap();
        for flag in [
            "--one-way=true",
            "--missing-on-src=/tmp/src.txt",
            "--missing-on-dst=-",
            "--differ=/tmp/differ.txt",
        ] {
            assert!(
                flags.contains(&flag.to_string()),
                "missing {flag}: {flags:?}"
            );
        }
    }

    #[test]
    fn command_encoding_rejects_unknown_or_structured_flags() {
        for body in [
            json!({"_config": {"UnknownSetting": true}}),
            json!({"_filter": {"UnknownFilter": "*.jpg"}}),
            json!({"vfsOpt": {"CacheMode": "full"}}),
            json!({"format": null}),
            json!({"format": [null]}),
            json!({"include": []}),
        ] {
            let error = command_flags(&body, &command_schema()).unwrap_err();
            assert!(error.contains("backendErrors.rclone.invalidFlags"));
        }
    }

    #[test]
    fn command_encoding_applies_nested_precedence() {
        let flags = command_flags(
            &json!({
                "dry_run": false, "include": ["*.png"],
                "_config": {"DryRun": true}, "_filter": {"IncludeRule": ["*.txt"]}
            }),
            &command_schema(),
        )
        .unwrap();
        assert_eq!(flags, vec!["--dry-run=true", "--include=*.txt"]);
    }

    #[test]
    fn explicit_dry_run_cannot_be_overridden_by_legacy_aliases() {
        for dry_run in [true, false] {
            let mut params = special_params(OperationType::Archivecreate, dry_run);
            params.rclone_config =
                json!({"_config": {"dry_run": !dry_run, "dryRun": !dry_run, "DryRun": !dry_run}});
            let body = params.to_rclone_body(false).unwrap();
            assert_eq!(body["dry_run"], dry_run);
            assert!(body["_config"].get("DryRun").is_none());
            assert!(body["_config"].get("dry_run").is_none());
            assert!(body["_config"].get("dryRun").is_none());
        }
        assert!(lookup_dry_run(
            &json!({"_config": {"DryRun": true}}),
            None,
            OperationType::Archivecreate
        ));
    }

    #[test]
    fn test_build_archive_final_dest() {
        // 1. With existing archive extension, keeps as is
        assert_eq!(
            build_archive_final_dest("/home/user/docs", "remote:backups/myarchive.zip", "zip"),
            "remote:backups/myarchive.zip"
        );
        assert_eq!(
            build_archive_final_dest(
                "/home/user/docs",
                "remote:backups/myarchive.tar.gz",
                "tar.gz"
            ),
            "remote:backups/myarchive.tar.gz"
        );

        // 2. Trailing slash / folder destination, appends folder_name.format
        assert_eq!(
            build_archive_final_dest("/home/user/myfolder", "remote:backups/", "zip"),
            "remote:backups/myfolder.zip"
        );
        assert_eq!(
            build_archive_final_dest("gdrive:photos", "local:/backup", "tar"),
            "local:/backup/photos.tar"
        );

        // 3. Trailing colon
        assert_eq!(
            build_archive_final_dest("/home/user/data", "gdrive:", "zip"),
            "gdrive:data.zip"
        );
    }

    #[test]
    fn overlapping_paths_are_one_inside_the_other_on_the_same_remote() {
        for (a, b) in [
            ("/data/a", "/data/a/backup"),
            ("/data/a/", "/data/a"),
            ("drive:", "drive:photos"),
            ("drive:photos/2024", "drive:/photos"),
        ] {
            assert!(overlaps(a, b, false), "{a} {b}");
            assert!(overlaps(b, a, false), "{b} {a}");
        }
        for (a, b) in [
            ("/data/a", "/data/ab"),
            ("drive:photos", "other:photos"),
            ("drive:photos", "/photos"),
            ("/Data/a", "/data/a/backup"),
        ] {
            assert!(!overlaps(a, b, false), "{a} {b}");
        }
        assert!(overlaps(r"C:\Data\A", r"c:\data\a\Backup", true));
        assert!(!overlaps(r"C:\Data\A", r"D:\Data\A", true));
        // On Windows too, a remote's name and paths keep their case.
        assert!(!overlaps("Drive:photos", "drive:photos/backup", true));
        assert!(!overlaps("drive:Photos", "drive:photos/backup", true));
    }

    #[test]
    fn test_sync_body_generation() {
        let params = GenericTransferParams {
            source: "src:".to_string(),
            dest: "dst:".to_string(),
            rclone_config: json!({
                "dryRun": true,
                "_config": {
                    "transfers": 4
                }
            }),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Sync,
            is_dir: true,
            dry_run: None,
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("srcFs").unwrap(), "src:");
        assert_eq!(obj.get("dstFs").unwrap(), "dst:");
        // One name reaches rclone: the flat `dry_run`.
        assert!(obj.get("dryRun").is_none());
        assert_eq!(obj.get("dry_run").unwrap(), true);

        let config = obj.get("_config").unwrap().as_object().unwrap();
        assert_eq!(config.get("transfers").unwrap(), 4);
        assert!(config.get("DryRun").is_none());
    }

    #[test]
    fn test_bisync_body_generation() {
        let params = GenericTransferParams {
            source: "path1".to_string(),
            dest: "path2".to_string(),
            rclone_config: json!({
                "resync": true
            }),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Bisync,
            is_dir: true,
            dry_run: None,
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("path1").unwrap(), "path1");
        assert_eq!(obj.get("path2").unwrap(), "path2");
        assert_eq!(obj.get("resync").unwrap(), true);
    }

    #[test]
    fn report_options_are_sent_as_request_parameters_not_config() {
        let reports = [
            "combined",
            "missingOnSrc",
            "missingOnDst",
            "match",
            "differ",
            "error",
            "destAfter",
        ];
        for transfer_type in [
            OperationType::Sync,
            OperationType::Copy,
            OperationType::Move,
        ] {
            let mut config = serde_json::Map::new();
            for name in reports {
                config.insert(name.to_string(), json!(true));
            }
            config.insert("createEmptySrcDirs".to_string(), json!(true));
            let params = GenericTransferParams {
                source: "src:".to_string(),
                dest: "dst:".to_string(),
                rclone_config: Value::Object(config),
                filter_options: None,
                backend_options: None,
                runtime_remote_options: None,
                transfer_type,
                is_dir: true,
                dry_run: None,
            };

            let body = params.to_rclone_body(false).unwrap();
            for name in reports {
                assert_eq!(body[name], true, "{name} for {transfer_type:?}");
            }
            assert_eq!(body["createEmptySrcDirs"], true);
            assert!(body.get("_config").is_none());
        }
    }

    #[test]
    fn test_sync_body_generation_with_runtime_remote_overrides() {
        let params = GenericTransferParams {
            source: "srcRemote:bucket/a".to_string(),
            dest: "dstRemote:bucket/b".to_string(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: Some(HashMap::from([(
                "srcRemote".to_string(),
                json!({"env_auth":true, "provider":"AWS"}),
            )])),
            transfer_type: OperationType::Sync,
            is_dir: true,
            dry_run: None,
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(
            obj.get("srcFs").unwrap(),
            "srcRemote,env_auth='true',provider='AWS':bucket/a"
        );
        assert_eq!(obj.get("dstFs").unwrap(), "dstRemote:bucket/b");
        assert!(obj.get("srcRemote").is_none());
    }

    #[test]
    fn inline_local_windows_file_copy_preserves_snapshot_parent_and_dry_run() {
        let params = GenericTransferParams {
            source: r":local,copy_links=false,links=false,no_check_updated=false:C:\ProgramData\VSS\snapshot\Žlté\file.txt".into(),
            dest: "NAS:backup".into(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Copy,
            is_dir: false,
            dry_run: Some(true),
        };
        let body = params.to_rclone_body(true).unwrap();
        assert_eq!(
            body["srcFs"],
            ":local,copy_links=false,links=false,no_check_updated=false:C:/ProgramData/VSS/snapshot/Žlté"
        );
        assert_eq!(body["srcRemote"], "file.txt");
        assert_eq!(body["dstFs"], "NAS:backup");
        assert_eq!(body["dstRemote"], "file.txt");
        assert_eq!(body["dry_run"], true);
    }

    #[test]
    fn test_file_copy_body_generation() {
        let params = GenericTransferParams {
            source: "src:file.txt".to_string(),
            dest: "dst:backup/".to_string(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Copy,
            is_dir: false,
            dry_run: None,
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("srcFs").unwrap(), "src:");
        assert_eq!(obj.get("srcRemote").unwrap(), "file.txt");
        assert_eq!(obj.get("dstFs").unwrap(), "dst:backup");
        assert_eq!(obj.get("dstRemote").unwrap(), "file.txt");
        assert_eq!(obj.get("_path").unwrap(), operations::COPYFILE);
    }

    #[test]
    fn test_file_copy_body_generation_failure() {
        let params = GenericTransferParams {
            source: "::invalid".to_string(),
            dest: "dst:".to_string(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Copy,
            is_dir: false,
            dry_run: None,
        };

        let result = params.to_rclone_body(false);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(error.contains("backendErrors.operations.filePathsInvalid"));
        assert!(error.contains("::invalid") && error.contains("dst:"));
    }

    #[test]
    fn operations_that_are_not_transfers_are_refused_instead_of_sent_without_an_endpoint() {
        let params = GenericTransferParams {
            source: "a:".into(),
            dest: "b:".into(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Serve,
            is_dir: true,
            dry_run: None,
        };
        let error = params.to_rclone_body(false).unwrap_err();
        assert!(error.contains("backendErrors.operations.unsupportedOperation"));
    }

    #[test]
    fn archive_destinations_keep_a_known_extension() {
        assert!(has_archive_extension("/x/Backup.TAR.GZ"));
        assert!(has_archive_extension("remote:a.zip"));
        assert!(!has_archive_extension("remote:folder"));
        assert_eq!(
            build_archive_final_dest("remote:photos", "/out", "zip"),
            "/out/photos.zip"
        );
    }

    #[test]
    fn test_file_move_body_generation() {
        let params = GenericTransferParams {
            source: "src:file.txt".to_string(),
            dest: "dst:backup/".to_string(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Move,
            is_dir: false,
            dry_run: None,
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("srcFs").unwrap(), "src:");
        assert_eq!(obj.get("srcRemote").unwrap(), "file.txt");
        assert_eq!(obj.get("dstFs").unwrap(), "dst:backup");
        assert_eq!(obj.get("dstRemote").unwrap(), "file.txt");
        assert_eq!(obj.get("_path").unwrap(), operations::MOVEFILE);
    }

    #[test]
    fn test_body_generation_with_filters_and_backend_config_merge() {
        let params = GenericTransferParams {
            source: "src:".to_string(),
            dest: "dst:".to_string(),
            rclone_config: json!({
                "_filter": {
                    "IncludeRule": "*.jpg"
                },
                "_config": {
                    "Transfers": 8
                }
            }),
            filter_options: Some(HashMap::from([
                ("exclude".to_string(), json!("*.png")),
                ("ExcludeRule".to_string(), json!(["*.bak"])),
            ])),
            backend_options: Some(HashMap::from([
                ("checkers".to_string(), json!(16)),
                ("Checkers".to_string(), json!(32)),
            ])),
            runtime_remote_options: None,
            transfer_type: OperationType::Sync,
            is_dir: true,
            dry_run: None,
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        // Flat lowercase keys placed directly at root level
        assert_eq!(obj.get("exclude").unwrap(), "*.png");
        assert_eq!(obj.get("checkers").unwrap(), 16);

        // PascalCase nested options placed into their respective blocks
        let filter = obj.get("_filter").unwrap().as_object().unwrap();
        assert_eq!(filter.get("IncludeRule").unwrap(), "*.jpg");
        assert_eq!(filter.get("ExcludeRule").unwrap(), &json!(["*.bak"]));

        let config = obj.get("_config").unwrap().as_object().unwrap();
        assert_eq!(config.get("Transfers").unwrap(), 8);
        assert_eq!(config.get("Checkers").unwrap(), 32);
    }

    #[test]
    fn test_delete_body_generation() {
        let params = GenericTransferParams {
            source: "src:/folder/to/delete".to_string(),
            dest: "".to_string(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Delete,
            is_dir: true,
            dry_run: None,
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("fs").unwrap(), "src:/folder/to/delete");
        assert!(obj.get("remote").is_none());
        assert_eq!(obj.get("_path").unwrap(), operations::DELETE);
    }

    #[test]
    fn delete_preserves_paths_filters_and_dry_run() {
        assert_eq!(OperationType::Delete.endpoint(), Some(operations::DELETE));
        for source in ["crypt:", "crypt:folder with spaces/ç", "/tmp/local folder"] {
            for is_dir in [true, false] {
                let mut params = special_params(OperationType::Delete, true);
                params.source = source.into();
                params.is_dir = is_dir;
                params.rclone_config = json!({});
                params.runtime_remote_options = None;
                let body = params.to_rclone_body(false).unwrap();
                assert_eq!(body["dry_run"], true);
                assert_eq!(body["_filter"]["IncludeRule"], json!(["*.jpg", "a,b.png"]));
                if is_dir {
                    assert_eq!(body["_path"], operations::DELETE);
                    assert_eq!(body["fs"], source);
                    assert!(body.get("remote").is_none());
                } else {
                    assert_eq!(body["_path"], operations::DELETEFILE);
                    assert!(body.get("remote").is_some());
                }
            }
        }
        let mut params = special_params(OperationType::Delete, false);
        let body = params.to_rclone_body(false).unwrap();
        assert_eq!(
            body["fs"],
            "source,env_auth='true',region='a''b,c:d':photos"
        );
        params.is_dir = false;
        params.source = "::invalid".into();
        assert!(params.to_rclone_body(false).is_err());
    }

    #[test]
    #[ignore = "requires the rclone executable with RC support"]
    fn filtered_delete_keeps_nonmatching_files() {
        let directory = tempfile::tempdir().unwrap();
        let config = directory.path().join("rclone.conf");
        std::fs::write(&config, b"").unwrap();
        let selected = directory.path().join("selected folder ç");
        std::fs::create_dir_all(selected.join("nested")).unwrap();
        for name in [
            "keep.txt",
            ".DS_Store",
            "._keep.txt",
            "nested/keep.txt",
            "nested/.DS_Store",
        ] {
            std::fs::write(selected.join(name), b"test").unwrap();
        }
        let outside = directory.path().join(".DS_Store");
        std::fs::write(&outside, b"outside selection").unwrap();
        for (dry_run, filter_key) in [(true, "IncludeRule"), (true, "include"), (false, "include")]
        {
            let mut params = special_params(OperationType::Delete, dry_run);
            params.source = selected.to_str().unwrap().into();
            params.rclone_config = json!({});
            params.backend_options = None;
            params.runtime_remote_options = None;
            params.filter_options = Some(HashMap::from([(
                filter_key.into(),
                json!([".DS_Store", "._*"]),
            )]));
            let mut body = params.to_rclone_body(false).unwrap();
            let endpoint = body.as_object_mut().unwrap().remove("_path").unwrap();
            let output = std::process::Command::new("rclone")
                .arg("--config")
                .arg(&config)
                .args([
                    "rc",
                    "--loopback",
                    endpoint.as_str().unwrap(),
                    "--json",
                    &body.to_string(),
                ])
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            for name in [".DS_Store", "._keep.txt", "nested/.DS_Store"] {
                assert_eq!(selected.join(name).exists(), dry_run, "{name}");
            }
            assert!(selected.join("keep.txt").exists());
            assert!(selected.join("nested/keep.txt").exists());
            assert!(outside.exists());
        }
    }

    fn delete_params(mode: Option<&str>, is_dir: bool) -> GenericTransferParams {
        let mut params = special_params(OperationType::Delete, false);
        params.source = if is_dir {
            "drive:old"
        } else {
            "drive:old/a.txt"
        }
        .into();
        params.rclone_config = match mode {
            Some(mode) => json!({"deleteMode": mode}),
            None => json!({}),
        };
        params.backend_options = None;
        params.runtime_remote_options = None;
        params.is_dir = is_dir;
        params
    }

    #[test]
    fn delete_mode_picks_the_endpoint_and_defaults_to_delete() {
        for (mode, endpoint) in [
            (None, operations::DELETE),
            (Some(""), operations::DELETE),
            (Some("files"), operations::DELETE),
            (Some("filesAndEmptyFolders"), operations::DELETE),
            (Some("purge"), operations::PURGE),
            (Some("emptyFolders"), operations::RMDIRS),
        ] {
            let body = delete_params(mode, true).to_rclone_body(false).unwrap();
            assert_eq!(body["_path"], endpoint, "{mode:?}");
            assert_eq!(body["fs"], "drive:old", "{mode:?}");
            // The mode is the app's, not an rclone parameter.
            assert!(body.get("deleteMode").is_none(), "{mode:?}");
        }
        let error = delete_params(Some("everything"), true)
            .to_rclone_body(false)
            .unwrap_err();
        assert!(error.contains("deleteMode"), "{error}");
    }

    #[test]
    fn a_legacy_rmdirs_profile_deletes_files_and_empty_folders() {
        for (config, mode) in [
            (json!({"rmdirs": true}), DeleteMode::FilesAndEmptyFolders),
            (
                json!({"rmdirs": true, "deleteMode": ""}),
                DeleteMode::FilesAndEmptyFolders,
            ),
            (
                json!({"rmdirs": true, "deleteMode": "files"}),
                DeleteMode::Files,
            ),
            (
                json!({"rmdirs": true, "deleteMode": "purge"}),
                DeleteMode::Purge,
            ),
            (json!({"rmdirs": false}), DeleteMode::Files),
            (json!({}), DeleteMode::Files),
        ] {
            assert_eq!(DeleteMode::from_config(&config), Ok(mode), "{config}");
        }

        // The old key is not passed on to rclone.
        let mut params = delete_params(None, true);
        params.rclone_config = json!({"rmdirs": true});
        let body = params.to_rclone_body(false).unwrap();
        assert_eq!(body["_path"], operations::DELETE);
        assert!(body.get("rmdirs").is_none(), "{body}");
    }

    #[test]
    fn only_the_delete_modes_that_obey_filters_are_given_them() {
        for (mode, filtered) in [
            (None, true),
            (Some("files"), true),
            (Some("filesAndEmptyFolders"), true),
            (Some("purge"), false),
            (Some("emptyFolders"), false),
        ] {
            let body = delete_params(mode, true).to_rclone_body(false).unwrap();
            assert_eq!(body.get("_filter").is_some(), filtered, "{mode:?}");
        }
    }

    #[test]
    fn purge_and_empty_folders_take_the_folder_as_fs_with_an_empty_remote() {
        let purge = delete_params(Some("purge"), true)
            .to_rclone_body(false)
            .unwrap();
        assert_eq!(purge["remote"], "");
        assert!(purge.get("leaveRoot").is_none());
        let empty = delete_params(Some("emptyFolders"), true)
            .to_rclone_body(false)
            .unwrap();
        assert_eq!(empty["remote"], "");
        assert_eq!(empty["leaveRoot"], true);
        for body in [&purge, &empty] {
            assert_eq!(body["dry_run"], false);
        }
    }

    #[test]
    fn a_file_is_deleted_as_a_file_except_by_the_modes_that_need_a_folder() {
        for mode in [
            None,
            Some("files"),
            Some("filesAndEmptyFolders"),
            Some("purge"),
        ] {
            let body = delete_params(mode, false).to_rclone_body(false).unwrap();
            assert_eq!(body["_path"], operations::DELETEFILE, "{mode:?}");
            assert_eq!(body["fs"], "drive:");
            assert_eq!(body["remote"], "old/a.txt");
        }
        let error = delete_params(Some("emptyFolders"), false)
            .to_rclone_body(false)
            .unwrap_err();
        assert!(
            error.contains("backendErrors.operations.directoriesOnly"),
            "{error}"
        );
    }

    #[test]
    fn rmdirs_after_a_delete_keeps_the_folder_and_drops_the_filters() {
        let delete = delete_params(Some("filesAndEmptyFolders"), true)
            .to_rclone_body(false)
            .unwrap();
        assert!(delete.get("_filter").is_some());
        let rmdirs = rmdirs_after(&delete);
        assert_eq!(rmdirs["fs"], "drive:old");
        assert_eq!(rmdirs["remote"], "");
        assert_eq!(rmdirs["leaveRoot"], true);
        assert_eq!(rmdirs["dry_run"], delete["dry_run"]);
        assert!(rmdirs.get("_filter").is_none());
        // The delete it follows is untouched.
        assert!(delete.get("_filter").is_some());
    }

    #[test]
    #[ignore = "requires the rclone executable with RC support"]
    fn every_delete_mode_does_what_it_says_on_a_real_tree() {
        let directory = tempfile::tempdir().unwrap();
        let config = directory.path().join("rclone.conf");
        std::fs::write(&config, b"").unwrap();
        let build = |name: &str| {
            let root = directory.path().join(name);
            for folder in ["empty/inner", "mixed/inner", "only logs"] {
                std::fs::create_dir_all(root.join(folder)).unwrap();
            }
            for file in [
                "a.txt",
                "a.log",
                "mixed/b.txt",
                "mixed/inner/c.log",
                "only logs/d.log",
            ] {
                std::fs::write(root.join(file), b"test").unwrap();
            }
            root
        };
        let call = |params: &GenericTransferParams, rmdirs_after_delete: bool| {
            let mut body = params.to_rclone_body(false).unwrap();
            let endpoint = body.as_object_mut().unwrap().remove("_path").unwrap();
            let mut calls = vec![(endpoint.as_str().unwrap().to_string(), body.clone())];
            if rmdirs_after_delete {
                let mut rmdirs = rmdirs_after(&body);
                rmdirs.as_object_mut().unwrap().remove("_path");
                calls.push((operations::RMDIRS.to_string(), rmdirs));
            }
            for (endpoint, body) in calls {
                let output = std::process::Command::new("rclone")
                    .arg("--config")
                    .arg(&config)
                    .args(["rc", "--loopback", &endpoint, "--json", &body.to_string()])
                    .output()
                    .unwrap();
                assert!(
                    output.status.success(),
                    "{endpoint}: {}",
                    String::from_utf8_lossy(&output.stderr)
                );
            }
        };
        let listing = |root: &std::path::Path| {
            let mut entries = Vec::new();
            let mut stack = vec![root.to_path_buf()];
            if !root.exists() {
                stack.clear();
            }
            while let Some(path) = stack.pop() {
                for entry in std::fs::read_dir(&path).unwrap() {
                    let path = entry.unwrap().path();
                    let relative = path
                        .strip_prefix(root)
                        .unwrap()
                        .to_str()
                        .unwrap()
                        .to_string();
                    entries.push(if path.is_dir() {
                        format!("{relative}/")
                    } else {
                        relative
                    });
                    if path.is_dir() {
                        stack.push(path);
                    }
                }
            }
            entries.sort();
            entries
        };
        // Files that are not `*.log` go; the filter keeps the logs, so the folders that
        // hold them must stay and the run must not fail on them.
        let filter = Some(HashMap::from([(
            "ExcludeRule".to_string(),
            json!(["*.log"]),
        )]));
        let cases: [(&str, bool, Vec<&str>); 4] = [
            (
                "files",
                false,
                vec![
                    "a.log",
                    "empty/",
                    "empty/inner/",
                    "mixed/",
                    "mixed/inner/",
                    "mixed/inner/c.log",
                    "only logs/",
                    "only logs/d.log",
                ],
            ),
            (
                "filesAndEmptyFolders",
                true,
                vec![
                    "a.log",
                    "mixed/",
                    "mixed/inner/",
                    "mixed/inner/c.log",
                    "only logs/",
                    "only logs/d.log",
                ],
            ),
            ("purge", false, vec![]),
            (
                "emptyFolders",
                false,
                vec![
                    "a.log",
                    "a.txt",
                    "mixed/",
                    "mixed/b.txt",
                    "mixed/inner/",
                    "mixed/inner/c.log",
                    "only logs/",
                    "only logs/d.log",
                ],
            ),
        ];
        for (mode, then_rmdirs, expected) in cases {
            let root = build(mode);
            let mut params = delete_params(Some(mode), true);
            params.source = root.to_str().unwrap().into();
            params.filter_options.clone_from(&filter);
            call(&params, then_rmdirs);
            assert_eq!(listing(&root), expected, "{mode}");
            // Everything but a purge keeps the folder itself.
            assert_eq!(root.exists(), mode != "purge", "{mode}");
        }
    }

    #[test]
    #[ignore = "requires the rclone executable with RC support"]
    fn cryptcheck_command_respects_task_excludes() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source with spaces ç");
        let encrypted = directory.path().join("encrypted");
        std::fs::create_dir_all(source.join("nested")).unwrap();
        std::fs::create_dir_all(&encrypted).unwrap();
        for name in ["keep.txt", ".DS_Store", "._keep.txt", "nested/.DS_Store"] {
            std::fs::write(source.join(name), b"cryptcheck regression").unwrap();
        }
        let password = std::process::Command::new("rclone")
            .args(["obscure", "test-password"])
            .output()
            .unwrap();
        assert!(password.status.success());
        let config = directory.path().join("rclone.conf");
        std::fs::write(
            &config,
            format!(
                "[encrypted]\ntype = crypt\nremote = {}\npassword = {}\n",
                encrypted.display(),
                String::from_utf8(password.stdout).unwrap().trim()
            ),
        )
        .unwrap();
        let copy = std::process::Command::new("rclone")
            .arg("--config")
            .arg(&config)
            .arg("copyto")
            .arg(source.join("keep.txt"))
            .arg("encrypted:keep.txt")
            .output()
            .unwrap();
        assert!(
            copy.status.success(),
            "{}",
            String::from_utf8_lossy(&copy.stderr)
        );
        struct Daemon(std::process::Child);
        impl Drop for Daemon {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        drop(listener);
        let mut daemon = Daemon(
            std::process::Command::new("rclone")
                .arg("--config")
                .arg(&config)
                .args(["rcd", "--rc-no-auth", "--rc-addr", &address])
                .env("RCLONE_RC_ENABLE_COMMAND", "true")
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap(),
        );
        let mut ready = false;
        for _ in 0..100 {
            assert!(
                daemon.0.try_wait().unwrap().is_none(),
                "rclone daemon exited"
            );
            if std::net::TcpStream::connect(&address).is_ok() {
                ready = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        assert!(ready, "rclone daemon did not start");
        let rpc = |endpoint: &str, payload: &Value| -> Value {
            let output = std::process::Command::new("rclone")
                .arg("--config")
                .arg(&config)
                .args([
                    "rc",
                    "--url",
                    &address,
                    endpoint,
                    "--json",
                    &payload.to_string(),
                ])
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            serde_json::from_slice(&output.stdout).unwrap()
        };
        let schema = rpc("options/info", &json!({"blocks": "main,filter"}));
        let mut backend = Backend::new_remote("test", "127.0.0.1", 5572);
        backend.config_path = Some(config.clone());
        for (filtered, filter_key) in [(false, "exclude"), (true, "exclude"), (true, "ExcludeRule")]
        {
            let params = GenericTransferParams {
                source: source.to_str().unwrap().into(),
                dest: "encrypted:".into(),
                rclone_config: json!({}),
                filter_options: filtered
                    .then(|| HashMap::from([(filter_key.into(), json!([".DS_Store", "._*"]))])),
                backend_options: Some(HashMap::from([("retries".into(), json!(1))])),
                runtime_remote_options: None,
                transfer_type: OperationType::Cryptcheck,
                is_dir: true,
                dry_run: None,
            };
            let body = params.to_rclone_body(false).unwrap();
            let mut args = vec![params.source.clone(), params.dest.clone()];
            args.extend(command_flags(&body, &schema).unwrap());
            assert!(args.contains(&"--retries=1".into()));
            let payload = backend.build_core_command_payload("cryptcheck", args, None);
            let result = rpc(crate::rclone::endpoints::core::COMMAND, &payload);
            assert_eq!(result["error"], !filtered, "{result}");
        }
    }

    #[test]
    fn test_copyurl_body_generation() {
        let params = GenericTransferParams {
            source: "https://example.com/file.zip".to_string(),
            dest: "dst:Downloads".to_string(),
            rclone_config: json!({
                "autoFilename": true
            }),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Copyurl,
            is_dir: false,
            dry_run: None,
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("url").unwrap(), "https://example.com/file.zip");
        assert_eq!(obj.get("fs").unwrap(), "dst:");
        assert_eq!(obj.get("remote").unwrap(), "Downloads");
        assert_eq!(obj.get("autoFilename").unwrap(), true);
        assert_eq!(obj.get("_path").unwrap(), operations::COPYURL);
    }

    #[test]
    fn test_resolve_dry_run_explicit_and_auto_detect() {
        // Explicit true override
        let explicit_true = GenericTransferParams {
            source: "src:".to_string(),
            dest: "dst:".to_string(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Sync,
            is_dir: true,
            dry_run: Some(true),
        };
        assert!(explicit_true.resolve_dry_run());

        // Explicit false override takes precedence over config
        let explicit_false = GenericTransferParams {
            source: "src:".to_string(),
            dest: "dst:".to_string(),
            rclone_config: json!({ "dryRun": true }),
            filter_options: None,
            backend_options: Some(HashMap::from([("DryRun".to_string(), json!(true))])),
            runtime_remote_options: None,
            transfer_type: OperationType::Sync,
            is_dir: true,
            dry_run: Some(false),
        };
        assert!(!explicit_false.resolve_dry_run());

        // Auto-detect for Bisync from rclone_config
        let bisync_detected = GenericTransferParams {
            source: "p1".to_string(),
            dest: "p2".to_string(),
            rclone_config: json!({ "dry_run": true }),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Bisync,
            is_dir: true,
            dry_run: None,
        };
        assert!(bisync_detected.resolve_dry_run());

        // Auto-detect for Sync from backend_options
        let sync_detected = GenericTransferParams {
            source: "src:".to_string(),
            dest: "dst:".to_string(),
            rclone_config: json!({}),
            filter_options: None,
            backend_options: Some(HashMap::from([("DryRun".to_string(), json!(true))])),
            runtime_remote_options: None,
            transfer_type: OperationType::Sync,
            is_dir: true,
            dry_run: None,
        };
        assert!(sync_detected.resolve_dry_run());
    }

    #[test]
    fn test_dry_run_payload_injection_for_bisync() {
        let params = GenericTransferParams {
            source: "remote:p1".to_string(),
            dest: "local:/p2".to_string(),
            rclone_config: json!({ "resync": true }),
            filter_options: None,
            backend_options: None,
            runtime_remote_options: None,
            transfer_type: OperationType::Bisync,
            is_dir: true,
            dry_run: Some(true),
        };

        let body = params.to_rclone_body(false).unwrap();
        let obj = body.as_object().unwrap();

        assert_eq!(obj.get("path1").unwrap(), "remote:p1");
        assert_eq!(obj.get("path2").unwrap(), "local:/p2");
        // One name reaches rclone: the flat `dry_run`.
        assert!(obj.get("dryRun").is_none());
        assert_eq!(obj.get("dry_run").unwrap(), true);
        assert_eq!(obj.get("resync").unwrap(), true);
        assert!(obj.get("_config").and_then(|c| c.get("DryRun")).is_none());
    }

    #[test]
    fn a_dry_run_saved_under_an_older_name_is_renamed_and_still_read() {
        let mut saved = json!({ "dryRun": true, "DryRun": false, "transfers": 4 });
        assert!(lookup_dry_run(&saved, None, OperationType::Bisync));
        normalize_dry_run(saved.as_object_mut().unwrap());
        assert_eq!(saved, json!({ "dry_run": true, "transfers": 4 }));
        // A `dry_run` already there wins over an older name.
        let mut both = json!({ "dry_run": false, "dryRun": true });
        normalize_dry_run(both.as_object_mut().unwrap());
        assert_eq!(both, json!({ "dry_run": false }));
        // The backend options decide for the operations other than bisync.
        let backend = HashMap::from([("DryRun".to_string(), json!(true))]);
        assert!(lookup_dry_run(
            &json!({}),
            Some(&backend),
            OperationType::Sync
        ));
        assert!(!lookup_dry_run(
            &json!({}),
            Some(&backend),
            OperationType::Bisync
        ));
    }
}
