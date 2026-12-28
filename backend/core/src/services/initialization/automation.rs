use crate::context::AppHandle;
use log::info;
use std::collections::HashMap;
use std::sync::Arc;

use crate::{
    rclone::{
        backend::{BackendManager, types::Backend},
        state::automations::AutomationsCache,
    },
    services::{
        automation::{
            commands::load_flow_automations,
            engine::AutomationScheduler,
            runtime::{RuntimeTasks, WorkflowSnapshot},
        },
        flow::{
            quick_run::{
                commands::{delete_temporary_quick_runs, start_quick_run_snapshot},
                types::QuickRun,
            },
            workflow::{
                engine::{RunTrigger, execute_workflow_snapshot},
                types::WorkflowDefinition,
            },
        },
        lifecycle::startup::{run_recorded, spawn_auto_start},
        settings::AppSettingsManager,
    },
    utils::types::remotes::RemoteSettings,
};

enum AutostartTask {
    QuickRun(QuickRun),
    Workflow(Arc<WorkflowSnapshot>),
}

/// The backend and the remote profiles read for one startup, so the profile auto-starts
/// need no second read of the settings.
pub(super) type RemoteSnapshot = (Backend, HashMap<String, RemoteSettings>);

/// Pending executions own their inputs so a vault lock after dispatch does not
/// force them to read settings again. Dropping a failed startup drops this plan.
pub(super) struct AutostartTasks {
    backend: Backend,
    remotes: HashMap<String, RemoteSettings>,
    tasks: Vec<AutostartTask>,
}

impl AutostartTasks {
    fn prepare(
        backend: Backend,
        remotes: HashMap<String, RemoteSettings>,
        manager: &AppSettingsManager,
        quick_runs: &[QuickRun],
        workflows: &[WorkflowDefinition],
    ) -> Result<Self, String> {
        let mut tasks: Vec<_> = quick_runs
            .iter()
            .filter(|quick_run| quick_run.is_autostart())
            .cloned()
            .map(AutostartTask::QuickRun)
            .collect();
        for workflow in workflows.iter().filter(|workflow| workflow.is_autostart()) {
            tasks.push(AutostartTask::Workflow(Arc::new(
                WorkflowSnapshot::capture(manager, workflow.clone())?,
            )));
        }
        Ok(Self {
            backend,
            remotes,
            tasks,
        })
    }

    /// Launches the Quick Runs and Workflows and hands back what was read for the profiles.
    pub(super) fn start(self, app: &AppHandle) -> RemoteSnapshot {
        for task in self.tasks {
            let (id, delay) = match &task {
                AutostartTask::QuickRun(quick_run) => {
                    (quick_run.id.clone(), quick_run.autostart_delay_secs())
                }
                // A workflow waits for the delay of its own start node.
                AutostartTask::Workflow(workflow) => (workflow.definition.id.clone(), 0),
            };
            let task_app = app.clone();
            let backend = self.backend.clone();
            let run_id = id.clone();
            spawn_auto_start(app, delay, id, async move {
                let (app, id) = (task_app, run_id);
                let (kind, result) = match task {
                    AutostartTask::QuickRun(quick_run) => {
                        info!("Auto-starting Quick Run: {id}");
                        let (launch_app, launch_backend) = (app.clone(), backend.clone());
                        let result = run_recorded(&app, &backend.name, &id, |execution| async {
                            let started = start_quick_run_snapshot(
                                launch_app,
                                launch_backend,
                                quick_run,
                                None,
                                execution,
                            )
                            .await?;
                            // A serve is no job, so it is done once it runs.
                            Ok(started.serve_id.is_none())
                        })
                        .await;
                        ("Quick Run", result)
                    }
                    AutostartTask::Workflow(workflow) => {
                        info!("Auto-starting Workflow: {id}");
                        let (launch_app, launch_backend) = (app.clone(), backend.clone());
                        let result = run_recorded(&app, &backend.name, &id, |_| async {
                            let result = execute_workflow_snapshot(
                                launch_app,
                                launch_backend,
                                workflow,
                                false,
                                RunTrigger::AppStart,
                            )
                            .await?;
                            if result.success {
                                Ok(false)
                            } else {
                                Err(result.error.unwrap_or_else(|| {
                                    crate::localized_error!("backendErrors.workflow.unknownError")
                                }))
                            }
                        })
                        .await;
                        ("Workflow", result)
                    }
                };
                if let Err(error) = result {
                    log::error!("Failed to auto-start {kind} {id}: {error}");
                }
            });
        }
        (self.backend, self.remotes)
    }
}

/// Prepare task inputs and reconcile the scheduler without launching autostarts.
pub(super) async fn initialize_automations(
    app_handle: AppHandle,
) -> Result<AutostartTasks, String> {
    let cache_state = app_handle.state::<AutomationsCache>();
    let scheduler_state = app_handle.state::<AutomationScheduler>();
    let manager = app_handle.state::<AppSettingsManager>();
    let revision = app_handle.state::<RuntimeTasks>().revision();

    let backend_manager = app_handle.state::<BackendManager>();
    let _selection = backend_manager.switch_lock.lock().await;
    let (backend, all_settings) = backend_manager.active_remote_configs(manager.inner()).await;

    info!("📋 Loading automations from remote configs...");

    let backend_name = backend.name.clone();
    let result = cache_state
        .load_from_remote_configs(&all_settings, &backend_name)
        .await?;
    info!("📅 Loaded {} remote automation(s)", result.added.len());
    delete_temporary_quick_runs(&manager)?;
    let (quick_runs, workflows) = load_flow_automations(&app_handle, &backend_name).await?;
    info!(
        "🚀 Synced {} Quick Run(s) and {} Workflow(s)",
        quick_runs.len(),
        workflows.len()
    );

    let autostarts = AutostartTasks::prepare(
        backend,
        all_settings,
        manager.inner(),
        &quick_runs,
        &workflows,
    )?;
    crate::services::automation::runtime::refresh_with_definitions(
        &app_handle,
        Some(revision),
        Some(quick_runs),
        Some(workflows),
    )
    .await?;
    crate::services::automation::missed::note_missed_runs(&app_handle, &backend_name).await;
    scheduler_state.initialize(app_handle.clone()).await?;
    scheduler_state
        .reload_automations(app_handle.clone())
        .await?;
    Ok(autostarts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::flow::workflow::types::{WorkflowNode, WorkflowNodeCategory};
    use crate::utils::{constants::SUB_QUICK_RUNS, types::remotes::OperationType};
    use serde_json::json;

    fn quick_run(id: &str, auto_start: bool) -> QuickRun {
        QuickRun {
            id: id.into(),
            name: id.into(),
            description: None,
            operation_type: OperationType::Copy,
            remote_name: "test".into(),
            config: json!({"app": {"autoStart": auto_start}, "rclone": {
                "srcFs": "/unused-source", "dstFs": "/unused-destination", "dryRun": true,
            }}),
        }
    }

    #[test]
    fn pending_autostarts_capture_only_selected_definitions_and_workflow_dependencies() {
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let manager = app.state::<AppSettingsManager>();
        let preset = quick_run("startup", true);
        manager
            .sub_settings(SUB_QUICK_RUNS)
            .unwrap()
            .set(&preset.id, &preset)
            .unwrap();
        let workflow = WorkflowDefinition {
            id: "workflow".into(),
            nodes: vec![
                WorkflowNode {
                    id: "start".into(),
                    node_type: "app_start".into(),
                    category: WorkflowNodeCategory::Trigger,
                    ..Default::default()
                },
                WorkflowNode {
                    id: "run".into(),
                    node_type: "quick_run".into(),
                    config: json!({"quickRunId": preset.id}),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let plan = AutostartTasks::prepare(
            Backend::new_local("Local"),
            HashMap::new(),
            manager.inner(),
            &[preset, quick_run("manual", false)],
            &[workflow, WorkflowDefinition::default()],
        )
        .unwrap();
        manager.lock().unwrap();
        assert_eq!(plan.tasks.len(), 2);
        assert!(matches!(&plan.tasks[0], AutostartTask::QuickRun(qr) if qr.id == "startup"));
        let AutostartTask::Workflow(snapshot) = &plan.tasks[1] else {
            panic!("Expected workflow inputs");
        };
        assert_eq!(snapshot.definition.id, "workflow");
        assert_eq!(snapshot.quick_runs["startup"].name, "startup");
        assert!(!snapshot.quick_runs.contains_key("manual"));
    }

    #[test]
    fn starting_the_tasks_hands_back_the_remote_profiles_that_were_read() {
        let plan = AutostartTasks {
            backend: Backend::new_local("Local"),
            remotes: HashMap::from([("drive".to_string(), RemoteSettings::default())]),
            tasks: Vec::new(),
        };

        let (backend, remotes) = plan.start(&AppHandle::default());

        assert_eq!(backend.name, "Local");
        assert!(remotes.contains_key("drive"));
    }

    #[tokio::test]
    async fn failed_schedule_preparation_can_retry_and_preserves_installed_jobs() {
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        app.manage(AutomationScheduler::new());
        app.manage(crate::services::automation::watcher::WatcherManager::new());
        let manager = app.state::<AppSettingsManager>();
        let mut preset = quick_run("startup", true);
        preset.config["app"]["cronEnabled"] = json!(true);
        preset.config["app"]["cronExpression"] = json!("invalid");
        let store = manager.sub_settings(SUB_QUICK_RUNS).unwrap();
        store.set(&preset.id, &preset).unwrap();
        assert!(initialize_automations(app.clone()).await.is_err());

        preset.config["app"]["cronExpression"] = json!("0 0 1 1 *");
        store.set(&preset.id, &preset).unwrap();
        let first = initialize_automations(app.clone()).await.unwrap();
        app.state::<AutomationScheduler>().start().await.unwrap();
        let scheduler = app.state::<AutomationScheduler>();
        let first_job = scheduler.scheduled_job(&preset.id).await.unwrap();
        let second = initialize_automations(app.clone()).await.unwrap();
        let second_job = scheduler.scheduled_job(&preset.id).await.unwrap();
        assert_eq!(first_job, second_job);
        assert_eq!(first.tasks.len(), 1);
        assert_eq!(second.tasks.len(), 1);
        app.state::<AutomationScheduler>().stop().await.unwrap();
    }
}
