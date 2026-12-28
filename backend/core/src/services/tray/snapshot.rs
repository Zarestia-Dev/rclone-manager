//! What the tray shows, read from the active backend and the settings.
use crate::context::AppHandle;
use crate::rclone::backend::BackendManager;
use crate::rclone::state::activity::{Activity, ActivityState};
use crate::services::settings::AppSettingsManager;
use crate::utils::types::jobs::{JobInfo, JobStatus, JobType};
use crate::utils::types::remotes::OperationType;
use crate::utils::types::starter;
use std::collections::HashSet;

#[derive(Clone)]
pub struct TrayProfileSummary {
    pub name: String,
    pub is_active: bool,
}

#[derive(Clone)]
pub struct TrayRemoteSummary {
    pub name: String,
    pub show_on_tray: bool,
    pub primary_actions: Vec<String>,
    /// Profiles of every operation the remote can run, in `OperationType::ALL` order.
    pub profiles: Vec<(OperationType, Vec<TrayProfileSummary>)>,
}

impl TrayRemoteSummary {
    pub fn profiles_for(&self, op: OperationType) -> &[TrayProfileSummary] {
        self.profiles
            .iter()
            .find(|(candidate, _)| *candidate == op)
            .map_or(&[], |(_, profiles)| profiles.as_slice())
    }
}

/// A Quick Run or a workflow.
#[derive(Clone, Debug, PartialEq)]
pub struct TrayRunSummary {
    pub id: String,
    pub name: String,
    pub is_active: bool,
    pub show_on_tray: bool,
}

/// Which configured profiles are running right now. Runs started by quick runs are left
/// out: they belong to the quick run, not to the profile they were copied from.
struct ActiveProfiles<'a> {
    jobs: HashSet<(&'a str, &'a str, &'a JobType)>,
    /// The running mounts and serves.
    activities: &'a [Activity],
}

impl<'a> ActiveProfiles<'a> {
    fn new(jobs: &'a [JobInfo], activities: &'a [Activity]) -> Self {
        Self {
            jobs: jobs
                .iter()
                .filter_map(|j| {
                    let profile = starter::profile_name(j.starter.as_ref())?;
                    Some((j.remote_name.as_str(), profile, &j.job_type))
                })
                .collect(),
            activities,
        }
    }

    fn contains(&self, remote: &str, op: OperationType, profile: &str) -> bool {
        match op {
            OperationType::Mount | OperationType::Serve => self
                .activities
                .iter()
                .any(|a| a.operation == op && a.is_profile(remote, profile)),
            op => op
                .as_job_type()
                .is_some_and(|job_type| self.jobs.contains(&(remote, profile, &job_type))),
        }
    }
}

#[derive(Default)]
pub struct TraySnapshot {
    /// The remote of each running top-level job.
    pub active_job_remotes: Vec<String>,
    pub mount_count: usize,
    pub serve_count: usize,
    pub remotes: Vec<TrayRemoteSummary>,
    pub quick_runs: Vec<TrayRunSummary>,
    pub workflows: Vec<TrayRunSummary>,
}

impl TraySnapshot {
    pub async fn fetch(app: &AppHandle) -> Self {
        let backend_manager = app.state::<BackendManager>();
        let settings_manager = app.state::<AppSettingsManager>();

        let backend = backend_manager.get_active().await;
        let jobs = backend_manager.job_cache_for(&backend.name);
        let remotes = backend_manager.remote_cache_for(&backend.name);
        let (active_jobs_raw, remote_names) =
            tokio::join!(jobs.get_active_jobs(), remotes.get_remotes(),);

        // Only mounts and serves stay listed once they have started.
        let mut activities = backend_manager.activities_for(&backend.name).all();
        activities.retain(|a| a.state != ActivityState::Starting);
        let mount_count = activities
            .iter()
            .filter(|a| a.operation == OperationType::Mount)
            .count();
        let serve_count = activities.len() - mount_count;

        let active_job_remotes = active_jobs_raw
            .iter()
            .filter(|j| j.parent_job_id.is_none())
            .map(|j| j.remote_name.clone())
            .collect();

        let active_profiles = ActiveProfiles::new(&active_jobs_raw, &activities);

        // Index active quick run IDs
        let active_qr_jobs: HashSet<&str> = active_jobs_raw
            .iter()
            .filter(|j| j.status == JobStatus::Running)
            .filter_map(|j| starter::quick_run_id(j.starter.as_ref()))
            .collect();

        let all_remote_settings =
            crate::utils::types::remotes::RemoteSettings::load_all(settings_manager.inner());

        let remotes = remote_names
            .into_iter()
            .map(|name| {
                let s_parsed = all_remote_settings.get(&name).cloned().unwrap_or_default();

                let show_on_tray = s_parsed.show_on_tray;

                let primary_actions = s_parsed
                    .primary_actions
                    .clone()
                    .unwrap_or_else(|| vec!["mount".into(), "sync".into(), "bisync".into()]);

                let profiles = OperationType::ALL
                    .iter()
                    .map(|&op| {
                        let summaries = s_parsed
                            .get_configs(op)
                            .map(|configs| {
                                configs
                                    .keys()
                                    .map(|profile| TrayProfileSummary {
                                        is_active: active_profiles.contains(&name, op, profile),
                                        name: profile.clone(),
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        (op, summaries)
                    })
                    .collect();

                TrayRemoteSummary {
                    name: name.clone(),
                    show_on_tray,
                    primary_actions,
                    profiles,
                }
            })
            .collect();

        let raw_quick_runs = crate::services::flow::quick_run::commands::get_all_quick_runs(
            settings_manager.inner(),
        )
        .unwrap_or_default();

        let quick_runs = raw_quick_runs
            .into_iter()
            .map(|qr| {
                let show_on_tray = qr.is_show_on_tray();
                let is_active = match qr.operation_type {
                    OperationType::Mount | OperationType::Serve => activities.iter().any(|a| {
                        starter::quick_run_id(a.launch.starter.as_ref()) == Some(qr.id.as_str())
                    }),
                    _ => active_qr_jobs.contains(qr.id.as_str()),
                };

                TrayRunSummary {
                    id: qr.id,
                    name: qr.name,
                    is_active,
                    show_on_tray,
                }
            })
            .collect();

        let raw_workflows =
            crate::services::flow::workflow::commands::get_all_workflows(settings_manager.inner())
                .unwrap_or_default();

        let active_wf_ids =
            crate::services::flow::workflow::engine::get_active_workflow_ids(&backend.name);

        let workflows = raw_workflows
            .into_iter()
            .map(|wf| {
                let is_active = active_wf_ids.contains(&wf.id);
                TrayRunSummary {
                    id: wf.id,
                    name: wf.name,
                    is_active,
                    show_on_tray: wf.show_on_tray,
                }
            })
            .collect();

        Self {
            active_job_remotes,
            mount_count,
            serve_count,
            remotes,
            quick_runs,
            workflows,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rclone::state::activity::Launch;
    use crate::utils::types::starter::Starter;

    fn job(remote: &str, profile: &str, job_type: JobType) -> JobInfo {
        serde_json::from_value(serde_json::json!({
            "jobid": 1,
            "job_type": job_type,
            "remote_name": remote,
            "source": [],
            "destination": "",
            "start_time": "2026-01-01T00:00:00Z",
            "status": "Running",
            "stats": null,
            "group": "job/1",
            "starter": { "kind": "profile", "name": profile },
        }))
        .unwrap()
    }

    fn activity(operation: OperationType, fs: &str, starter: Starter) -> Activity {
        let launch = Launch {
            starter: Some(starter),
            ..Launch::default()
        };
        Activity::starting(
            operation,
            &crate::utils::json_helpers::extract_remote_name_from_fs(fs),
            fs,
            launch,
        )
    }

    #[test]
    fn running_profiles_are_matched_by_remote_operation_and_name() {
        let jobs = [job("gdrive", "Default", JobType::Sync)];
        let default = || Starter::profile("Default");
        let activities = [
            activity(OperationType::Mount, "gdrive:", default()),
            activity(OperationType::Serve, "gdrive:photos/2024", default()),
        ];
        let active = ActiveProfiles::new(&jobs, &activities);

        assert!(active.contains("gdrive", OperationType::Sync, "Default"));
        assert!(active.contains("gdrive", OperationType::Mount, "Default"));
        // A serve of a sub-path belongs to its remote like any other.
        assert!(active.contains("gdrive", OperationType::Serve, "Default"));
        assert!(active.contains("gdrive:", OperationType::Serve, "Default"));

        // Profile names repeat across remotes and operations.
        assert!(!active.contains("other", OperationType::Sync, "Default"));
        assert!(!active.contains("other", OperationType::Serve, "Default"));
        assert!(!active.contains("gdrive2", OperationType::Mount, "Default"));
        assert!(!active.contains("gdrive", OperationType::Copy, "Default"));
        assert!(!active.contains("gdrive", OperationType::Sync, "Other"));
    }

    #[test]
    fn quick_run_executions_do_not_mark_profiles_active() {
        let quick_run = Starter::quick_run("qr-1", "Default", None);
        let mut quick_job = job("gdrive", "Default", JobType::Sync);
        quick_job.starter = Some(quick_run.clone());
        let jobs = [quick_job];
        let activities = [OperationType::Mount, OperationType::Serve]
            .map(|operation| activity(operation, "gdrive:", quick_run.clone()));
        let active = ActiveProfiles::new(&jobs, &activities);
        assert!(!active.contains("gdrive", OperationType::Sync, "Default"));
        assert!(!active.contains("gdrive", OperationType::Mount, "Default"));
        assert!(!active.contains("gdrive", OperationType::Serve, "Default"));
    }
}
