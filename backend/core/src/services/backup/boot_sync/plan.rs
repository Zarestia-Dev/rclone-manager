use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;

use crate::rclone::commands::{
    common::{CommonConfigParams, parse_fs},
    sync::{GenericTransferParams, command_flags},
};
use crate::utils::types::remotes::OperationType;

#[derive(Debug, PartialEq, Eq)]
pub(super) enum PlanError {
    VssRequired,
    Unsupported,
}

/// Keep user input in individual argv values, even when it contains spaces or starts with a dash.
/// Only boot-compatible Sync options are admitted. Options that would read auxiliary files,
/// start listeners, inherit credentials, or change process-level behavior need their own review.
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct SyncPlan {
    source: String,
    destination: String,
    flags: Vec<String>,
}

impl SyncPlan {
    pub(super) fn from_profile(
        profile: CommonConfigParams,
        schema: &Value,
    ) -> Result<Self, PlanError> {
        if profile.use_vss {
            return Err(PlanError::VssRequired);
        }
        let [source] = profile.source.as_slice() else {
            return Err(PlanError::Unsupported);
        };
        if profile
            .runtime_remote_options
            .as_ref()
            .is_some_and(|options| !options.is_empty())
        {
            return Err(PlanError::Unsupported);
        }
        let transfer = GenericTransferParams {
            source: source.clone(),
            dest: profile.dest,
            rclone_config: profile.rclone_config,
            filter_options: profile.filter_options,
            backend_options: profile.backend_options,
            runtime_remote_options: None,
            transfer_type: OperationType::Sync,
            is_dir: true,
            dry_run: None,
        };
        let mut body = transfer
            .to_rclone_body(true)
            .map_err(|_| PlanError::Unsupported)?;
        let options = body.as_object_mut().ok_or(PlanError::Unsupported)?;
        options.remove("srcFs");
        options.remove("dstFs");
        let plan = Self {
            source: transfer.source,
            destination: transfer.dest,
            flags: command_flags(&body, schema).map_err(|_| PlanError::Unsupported)?,
        };
        plan.validate()?;
        Ok(plan)
    }

    pub(super) fn validate(&self) -> Result<(), PlanError> {
        if !valid_path(&self.source)
            || !valid_path(&self.destination)
            || !self.flags.iter().all(|flag| valid_flag(flag))
        {
            return Err(PlanError::Unsupported);
        }
        Ok(())
    }

    pub(super) fn args(&self) -> impl Iterator<Item = &str> {
        ["sync"]
            .into_iter()
            .chain(self.flags.iter().map(String::as_str))
            .chain(["--", self.source.as_str(), self.destination.as_str()])
    }

    pub(super) fn missing_remotes<'a>(&'a self, list: &str) -> Vec<&'a str> {
        let available: BTreeSet<_> = list
            .lines()
            .filter_map(|line| line.strip_suffix(':'))
            .collect();
        [self.source.as_str(), self.destination.as_str()]
            .into_iter()
            .chain(
                self.flags
                    .iter()
                    .filter_map(|flag| flag.strip_prefix("--backup-dir=")),
            )
            .filter_map(remote_name)
            .filter(|name| !available.contains(name))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }
}

fn valid_path(path: &str) -> bool {
    if path.chars().any(|ch| ch.is_control() || ch == '"') {
        return false;
    }
    if matches!(path.as_bytes(), [drive, b':', b'\\' | b'/', ..] if drive.is_ascii_alphabetic()) {
        return true;
    }
    remote_name(path).is_some()
}

fn remote_name(path: &str) -> Option<&str> {
    // Use the same Windows path parser as the Sync planner. Reject inline remotes.
    let (remote, _) = parse_fs(path, true)?;
    let name = remote.strip_suffix(':')?;
    if name.is_empty() || name.contains([',', ':', '/', '\\']) || name.starts_with('-') {
        return None;
    }
    path.get(..name.len())
}

fn valid_flag(flag: &str) -> bool {
    let Some((name, value)) = flag
        .strip_prefix("--")
        .and_then(|flag| flag.split_once('='))
    else {
        return false;
    };
    if value.contains('\0') {
        return false;
    }
    match name {
        "backup-dir" => valid_path(value),
        "dry-run" => matches!(value, "true" | "false"),
        "include"
        | "exclude"
        | "filter"
        | "exclude-if-present"
        | "ignore-case"
        | "min-age"
        | "max-age"
        | "min-size"
        | "max-size"
        | "checksum"
        | "size-only"
        | "ignore-existing"
        | "ignore-times"
        | "update"
        | "create-empty-src-dirs"
        | "checkers"
        | "transfers"
        | "bwlimit"
        | "max-delete"
        | "max-delete-size"
        | "suffix"
        | "suffix-keep-extension"
        | "delete-before"
        | "delete-during"
        | "delete-after" => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rclone::commands::common::parse_common_config;
    use serde_json::json;

    fn plan(profile: Value, settings: Value) -> Result<SyncPlan, PlanError> {
        SyncPlan::from_profile(
            parse_common_config(&profile, &settings).unwrap(),
            &json!({
                "main": [
                    {"Name": "dry_run", "FieldName": "DryRun"},
                    {"Name": "backup_dir", "FieldName": "BackupDir"}
                ],
                "filter": [{"Name": "exclude", "FieldName": "RulesOpt.ExcludeRule"}]
            }),
        )
    }

    #[test]
    fn preserves_quoted_paths_filters_dry_run_and_history() {
        let plan = plan(
            json!({
                "app": {"filterProfile": "selected"},
                "rclone": {
                    "source": "C:\\Source with spaces",
                    "dest": "nas:Mirror with spaces",
                    "dryRun": true,
                    "backup_dir": "nas:Old files"
                }
            }),
            json!({"filterConfigs": {"selected": {"ExcludeRule": ["*.tmp", "a,b"]}}}),
        )
        .unwrap();
        assert_eq!(
            plan.args().collect::<Vec<_>>(),
            [
                "sync",
                "--backup-dir=nas:Old files",
                "--dry-run=true",
                "--exclude=*.tmp",
                "--exclude=a,b",
                "--",
                "C:\\Source with spaces",
                "nas:Mirror with spaces"
            ]
        );
    }

    #[test]
    fn fails_closed_for_vss_and_for_flags_that_can_change_the_command() {
        let rclone = json!({"source": "C:\\source", "dest": "nas:mirror"});
        assert_eq!(
            plan(
                json!({"app": {"useVss": true}, "rclone": rclone}),
                json!({})
            ),
            Err(PlanError::VssRequired)
        );
        for flag in [
            "rc",
            "password_command",
            "config",
            "filter_from",
            "delete_excluded",
        ] {
            let mut rclone = rclone.clone();
            rclone[flag] = json!("anything");
            assert_eq!(
                plan(json!({"rclone": rclone}), json!({})),
                Err(PlanError::Unsupported)
            );
        }
    }

    #[test]
    fn rejects_switch_like_paths_inline_remotes_and_relative_local_paths() {
        for source in [
            "--rc",
            "--rc:remote",
            ":sftp,pass='secret':data",
            "C:relative",
            "relative",
        ] {
            assert!(!valid_path(source), "{source}");
        }
    }

    #[test]
    fn checks_exact_remote_names_for_source_destination_and_backup_directory() {
        let plan = SyncPlan {
            source: "Source with spaces:folder".into(),
            destination: "nas:Mirror".into(),
            flags: vec!["--backup-dir=Archive:versions".into()],
        };
        assert_eq!(
            plan.missing_remotes("Source with spaces:\r\nNAS:\r\nArchive2:\r\n"),
            ["Archive", "nas"]
        );
        assert!(
            plan.missing_remotes("Source with spaces:\nnas:\nArchive:\n")
                .is_empty()
        );
        let plan = SyncPlan {
            source: "C:\\Source".into(),
            destination: "D:/Mirror".into(),
            flags: vec!["--backup-dir=D:/Archive".into()],
        };
        assert!(plan.missing_remotes("").is_empty());
        let plan = SyncPlan {
            source: "nas:Source".into(),
            destination: "nas:Mirror".into(),
            flags: vec!["--backup-dir=nas:Archive".into()],
        };
        assert_eq!(plan.missing_remotes(""), ["nas"]);
    }
}
