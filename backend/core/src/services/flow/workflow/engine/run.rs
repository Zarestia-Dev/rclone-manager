//! Runs one workflow: schedules nodes as their inputs resolve and reports progress.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Utc;
use futures::FutureExt;
use log::{info, warn};
use parking_lot::RwLock;
use serde_json::{Value, json};

use crate::context::AppHandle;
use crate::rclone::backend::types::Backend;
use crate::services::flow::workflow::dag::validate_workflow;
use crate::services::flow::workflow::engine::{
    RunContext, RunTrigger,
    active::{
        ActiveWorkflowState, cleanup_workflow_resources, register_active_run, remember_refused_run,
    },
    graph::{NodeFinishedEvent, RunGraph, RunState},
    nodes::execute_single_node,
    record::RunHandle,
};
use crate::services::flow::workflow::types::{
    NodeExecutionOutput, NodeKind, WorkflowDefinition, WorkflowExecutionResult,
    WorkflowExecutionState, WorkflowNode, WorkflowNodeExecutionState, WorkflowProgress,
};
use crate::services::settings::AppSettingsManager;
use crate::utils::app::notification::{NotificationEvent, Run, WorkflowEvent, notify};
use crate::utils::types::origin::Origin;
use tokio_util::sync::CancellationToken;

/// Most items of a list in an output that go out with a node-state event. The run
/// keeps the whole output for the nodes after it; the interface only needs a glimpse.
const EVENT_LIST_LIMIT: usize = 200;

fn output_for_event(value: &Value) -> Cow<'_, Value> {
    let too_long = |item: &Value| {
        item.as_array()
            .is_some_and(|list| list.len() > EVENT_LIST_LIMIT)
    };
    let Some(fields) = value
        .as_object()
        .filter(|fields| fields.values().any(too_long))
    else {
        return Cow::Borrowed(value);
    };
    // Only what goes out is copied: the lists over the limit are cut before they are cloned.
    let trimmed = fields
        .iter()
        .map(|(key, item)| match item {
            Value::Array(list) if list.len() > EVENT_LIST_LIMIT => {
                (key.clone(), Value::Array(list[..EVENT_LIST_LIMIT].to_vec()))
            }
            other => (key.clone(), other.clone()),
        })
        .collect();
    Cow::Owned(Value::Object(trimmed))
}

/// A node that panics fails its own step; otherwise the run would wait forever
/// for a result that never arrives and keep its slot.
async fn catch_node_panic(
    node_id: &str,
    node: impl Future<Output = Result<NodeExecutionOutput, String>>,
) -> Result<NodeExecutionOutput, String> {
    match std::panic::AssertUnwindSafe(node).catch_unwind().await {
        Ok(outcome) => outcome,
        Err(payload) => {
            let reason = payload
                .downcast_ref::<&str>()
                .map(|reason| (*reason).to_string())
                .or_else(|| payload.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "unknown panic".to_string());
            log::error!("Workflow node '{node_id}' panicked: {reason}");
            Err(crate::localized_error!(
                "backendErrors.workflow.nodeCrashed",
                "node" => node_id,
                "reason" => reason
            ))
        }
    }
}

/// Executes a workflow by ID from storage using dynamic, dependency-driven DAG scheduling.
pub async fn execute_workflow(
    app: AppHandle,
    backend: Backend,
    workflow_id: String,
    dry_run: bool,
    trigger: RunTrigger,
) -> Result<WorkflowExecutionResult, String> {
    detached(execute_workflow_inner(
        app,
        backend,
        workflow_id,
        dry_run,
        trigger,
        None,
    ))
    .await
}

pub(crate) async fn execute_workflow_snapshot(
    app: AppHandle,
    backend: Backend,
    snapshot: Arc<crate::services::automation::runtime::WorkflowSnapshot>,
    dry_run: bool,
    trigger: RunTrigger,
) -> Result<WorkflowExecutionResult, String> {
    let id = snapshot.definition.id.clone();
    detached(execute_workflow_inner(
        app,
        backend,
        id,
        dry_run,
        trigger,
        Some(snapshot),
    ))
    .await
}

/// Runs a workflow on a task of its own. A caller that stops waiting (a command whose
/// connection closed because the interface was reloaded) must not stop the run: it would
/// be left half done, with steps still running and no end ever reported.
async fn detached(
    run: impl Future<Output = Result<WorkflowExecutionResult, String>> + Send + 'static,
) -> Result<WorkflowExecutionResult, String> {
    crate::utils::spawn(run).await.unwrap_or_else(|error| {
        log::error!("A workflow run ended abnormally: {error}");
        Err(crate::localized_error!(
            "backendErrors.workflow.unknownError"
        ))
    })
}

async fn execute_workflow_inner(
    app: AppHandle,
    backend: Backend,
    workflow_id: String,
    dry_run: bool,
    trigger: RunTrigger,
    prepared: Option<Arc<crate::services::automation::runtime::WorkflowSnapshot>>,
) -> Result<WorkflowExecutionResult, String> {
    // Coordinate starts made before Vault is enabled with its enable transition.
    // Vault-enabled runs use task snapshots prepared before autostart.
    let startup_state = if !app.state::<AppSettingsManager>().is_vault_enabled() {
        app.try_state::<crate::utils::types::state::RcloneState>()
    } else {
        None
    };
    let starting = match startup_state.as_ref() {
        Some(state) => Some(state.vault_operation_lock.lock().await),
        None => None,
    };
    let snapshot = match prepared {
        Some(snapshot) => snapshot,
        None => match crate::services::automation::runtime::workflow(&app, &workflow_id) {
            Ok(snapshot) => snapshot,
            Err(error) => {
                warn!("Failed to load workflow '{workflow_id}': {error}");
                if let Some(event) = workflow_load_failure_announcement(
                    &app,
                    &workflow_id,
                    &trigger,
                    dry_run,
                    error.clone(),
                )
                .await
                {
                    notify(&app, event);
                }
                return Err(error);
            }
        },
    };
    let workflow = &snapshot.definition;

    info!(
        "Starting execution of workflow: {} ({workflow_id}, dry_run: {dry_run})",
        workflow.name
    );

    let run_id = uuid::Uuid::new_v4().to_string();
    let run = Arc::new(RunHandle::new(&workflow_id, &run_id, dry_run));

    let val_res = validate_workflow(workflow);
    if !val_res.valid {
        // Each error is a translation key with its own parameters, so only the first is
        // passed on; the interface shows it, the log keeps them all.
        warn!(
            "Workflow '{workflow_id}' is invalid: {}",
            val_res.errors.join("; ")
        );
        let message = crate::localized_error!(
            "backendErrors.workflow.validationFailed",
            "error" => val_res.errors.first().map_or("", String::as_str)
        );
        remember_refused_run(&backend.name, &workflow_id, run.clone());
        run.execution(WorkflowExecutionState::Failed, None, Some(message.clone()));
        // A run started by hand shows the refusal in the window; a scheduled one has nobody
        // watching, and would fail the same way every time.
        if !matches!(trigger, RunTrigger::Manual) {
            announce(
                &app,
                workflow,
                trigger.origin(),
                Duration::ZERO,
                dry_run,
                Run::Failed(message.clone()),
            );
        }
        return Err(message);
    }

    let cancel = CancellationToken::new();
    let active_job_ids = Arc::new(RwLock::new(HashSet::new()));
    let active_run = register_active_run(
        &workflow.name,
        &workflow_id,
        ActiveWorkflowState {
            backend: backend.clone(),
            cancel: cancel.clone(),
            active_job_ids: active_job_ids.clone(),
        },
        run.clone(),
    )?;

    drop(starting);

    let start_instant = Instant::now();
    let total_nodes = workflow.nodes.len();

    run.execution(
        WorkflowExecutionState::Started,
        Some(WorkflowProgress {
            total: total_nodes,
            completed: 0,
            current_step_title: crate::localized_success!(
                "backendErrors.workflow.startingWorkflow"
            ),
        }),
        Some(crate::localized_success!(
            "backendErrors.workflow.started",
            "name" => workflow.name
        )),
    );

    let origin = trigger.origin();
    announce(
        &app,
        workflow,
        origin.clone(),
        Duration::ZERO,
        dry_run,
        Run::Started,
    );

    let graph = RunGraph::new(workflow);
    let mut state = RunState::new(&graph, workflow, &trigger);
    state.skip_unstarted(&graph, workflow, &run);

    let ctx = Arc::new(RunContext {
        app: app.clone(),
        backend: backend.clone(),
        snapshot: snapshot.clone(),
        cancel: cancel.clone(),
        active_jobs: active_job_ids,
        node_results: Arc::new(RwLock::new(HashMap::new())),
        run_id: run_id.clone(),
        dry_run,
        ancestors: trigger.ancestors().to_vec(),
    });
    let (tx, mut rx) = tokio::sync::mpsc::channel::<NodeFinishedEvent>(total_nodes.max(1));

    let mut running: Vec<usize> = Vec::new();
    // A stop node ends scheduling; nodes already running are left to finish.
    let mut halted = false;

    loop {
        // 1. Spawn all currently ready nodes (unless stopped or cancelled)
        if halted || cancel.is_cancelled() {
            state.stop_scheduling();
        } else {
            while let Some(idx) = state.start_next() {
                running.push(idx);
                run.node_state(
                    &workflow.nodes[idx].id,
                    WorkflowNodeExecutionState::Running,
                    None,
                    None,
                    None,
                );

                let ctx = ctx.clone();
                let tx = tx.clone();
                crate::utils::spawn(async move {
                    let node_start = Instant::now();
                    let node = &ctx.snapshot.definition.nodes[idx];
                    let outcome = catch_node_panic(&node.id, execute_single_node(&ctx, node)).await;
                    let duration_ms = node_start.elapsed().as_millis() as u64;
                    let _ = tx
                        .send(NodeFinishedEvent {
                            node_idx: idx,
                            outcome,
                            duration_ms,
                        })
                        .await;
                });
            }
        }

        // If no tasks are running and nothing is queued, we are done
        if running.is_empty() {
            break;
        }

        // Emit current running progress
        let running_titles = running
            .iter()
            .map(|&idx| workflow.nodes[idx].title.as_str())
            .collect::<Vec<_>>()
            .join(", ");

        run.execution(
            WorkflowExecutionState::Running,
            Some(WorkflowProgress {
                total: total_nodes,
                completed: state.completed,
                current_step_title: if running_titles.is_empty() {
                    crate::localized_success!("backendErrors.workflow.processing")
                } else {
                    running_titles
                },
            }),
            None,
        );

        // Await next node completion
        let Some(finished) = rx.recv().await else {
            break;
        };
        let idx = finished.node_idx;
        running.retain(|&running_idx| running_idx != idx);
        let node = &workflow.nodes[idx];
        state.activate_edges(&graph, workflow, idx, &finished.outcome);
        halted |= record_node_outcome(&ctx, &run, node, idx, &mut state, finished);

        // 2. Unless stopped or cancelled, queue the nodes this one opened up
        if !halted && !cancel.is_cancelled() {
            state.queue_downstream(&graph, workflow, &run, idx);
        }
    }

    state.skip_unreached(workflow, &run);
    active_run.release();

    let outcome = RunOutcome {
        halted,
        dry_run,
        cancelled: cancel.is_cancelled(),
        elapsed: start_instant.elapsed(),
        origin,
    };
    Ok(finish_run(&app, &backend, workflow, &run, &state, outcome).await)
}

/// A load failure needs an alert when nobody is waiting on the run result. Simulations and
/// manual starts already show their result in the workflow view.
async fn workflow_load_failure_announcement(
    app: &AppHandle,
    workflow_id: &str,
    trigger: &RunTrigger,
    dry_run: bool,
    error: String,
) -> Option<NotificationEvent> {
    if dry_run || matches!(trigger, RunTrigger::Manual) {
        return None;
    }

    let name = match app.try_state::<crate::rclone::state::automations::AutomationsCache>() {
        Some(cache) => cache
            .get_automation(workflow_id)
            .await
            .map(|automation| automation.profile_name)
            .unwrap_or_else(|| workflow_id.to_string()),
        None => workflow_id.to_string(),
    };

    Some(NotificationEvent::Workflow(
        WorkflowEvent {
            id: workflow_id.to_string(),
            name,
            origin: trigger.origin(),
            elapsed: Duration::ZERO,
        },
        Run::Failed(error),
    ))
}

/// A step as a failure names it. A step that keeps the default title of its type adds the
/// remote it works on, so two copy steps nobody renamed can be told apart.
fn step_name(node: &WorkflowNode) -> String {
    let remote = super::nodes::extract_node_op_config(&node.config)
        .remote
        .trim_end_matches(':');
    if node.title_key.as_deref().is_some_and(|key| !key.is_empty()) && !remote.is_empty() {
        format!("{} ({remote})", node.title)
    } else {
        node.title.clone()
    }
}

/// Whether the node asks to stop the run. Other nodes report `stopped` for what
/// they stopped (a serve), not for the run.
fn ends_run(kind: NodeKind, output: &Value) -> bool {
    kind == NodeKind::Stop && output.get("stopped").and_then(Value::as_bool) == Some(true)
}

/// Stores what a finished node produced, tells the interface, and reports whether it asked to stop the run.
fn record_node_outcome(
    ctx: &RunContext,
    run: &RunHandle,
    node: &WorkflowNode,
    idx: usize,
    state: &mut RunState,
    finished: NodeFinishedEvent,
) -> bool {
    let mut halts_run = false;
    match finished.outcome {
        Ok(output) => {
            let is_failure_branch = output.branch.as_deref() == Some("failure");
            let is_node_success = output
                .value
                .get("success")
                .and_then(Value::as_bool)
                .unwrap_or(!is_failure_branch);
            let error_message = output
                .value
                .get("error")
                .or_else(|| output.value.get("errorMessage"))
                .and_then(Value::as_str);

            if is_node_success {
                state.succeeded(idx);
                if node.kind() == NodeKind::Notification
                    && output.value.get("notified") == Some(&Value::Bool(true))
                    && state.first_failure.is_some()
                {
                    state.failure_reported = true;
                }
            } else {
                let error = error_message
                    .or_else(|| output.value.get("summary").and_then(Value::as_str))
                    .map(str::to_owned)
                    .unwrap_or_else(|| crate::t!("backendErrors.workflow.unknownError"));
                state.failed(idx, Some((step_name(node), error)));
            }

            if ends_run(node.kind(), &output.value) {
                info!(
                    "Workflow received graceful stop from node '{}'. Halting remaining DAG execution.",
                    node.id
                );
                halts_run = true;
            }

            run.node_state(
                &node.id,
                if is_node_success {
                    WorkflowNodeExecutionState::Success
                } else {
                    WorkflowNodeExecutionState::Failed
                },
                error_message,
                Some(finished.duration_ms),
                Some(output_for_event(&output.value).into_owned()),
            );
            ctx.node_results
                .write()
                .insert(node.id.clone(), output.value);
        }
        Err(err) => {
            // Outputs feed `{{nodes.<id>.error}}` into notifications, so they carry
            // text in the current language; the event carries the key for the interface.
            let text = crate::utils::i18n::render_message(&err);
            state.failed(
                idx,
                (!ctx.cancel.is_cancelled()).then(|| (step_name(node), text.clone())),
            );
            let err_payload = json!({
                "success": false,
                "status": "failed",
                "error": text,
                "errorMessage": text,
                "summary": crate::t!("backendErrors.workflow.stepFailed", "error" => text),
            });
            run.node_state(
                &node.id,
                WorkflowNodeExecutionState::Failed,
                Some(&err),
                Some(finished.duration_ms),
                Some(err_payload.clone()),
            );
            ctx.node_results
                .write()
                .insert(node.id.clone(), err_payload);
        }
    }
    halts_run
}

/// How a run ended, for the record and the final report.
struct RunOutcome {
    /// A stop node ended scheduling.
    halted: bool,
    dry_run: bool,
    cancelled: bool,
    elapsed: Duration,
    /// Where the run was asked for.
    origin: Origin,
}

/// Tells the alert rules how a run went. A simulation is not announced: it changes nothing, and
/// whoever started it is looking at its result.
fn announce(
    app: &AppHandle,
    workflow: &WorkflowDefinition,
    origin: Origin,
    elapsed: Duration,
    dry_run: bool,
    run: Run,
) {
    if !dry_run {
        notify(
            app,
            NotificationEvent::Workflow(
                WorkflowEvent {
                    id: workflow.id.clone(),
                    name: workflow.name.clone(),
                    origin,
                    elapsed,
                },
                run,
            ),
        );
    }
}

/// Records the run, reports how it ended and builds its result.
async fn finish_run(
    app: &AppHandle,
    backend: &Backend,
    workflow: &WorkflowDefinition,
    run: &RunHandle,
    state: &RunState,
    outcome: RunOutcome,
) -> WorkflowExecutionResult {
    let workflow_id = run.workflow_id().to_string();
    let RunOutcome {
        halted,
        dry_run,
        cancelled: is_cancelled,
        elapsed,
        origin,
    } = outcome;
    let total_nodes = workflow.nodes.len();
    let (completed_nodes, failed_nodes, skipped_nodes) =
        (state.completed, state.failed, state.skipped);
    let total_duration_ms = elapsed.as_millis() as u64;
    let overall_success = !is_cancelled && failed_nodes == 0;

    // Only the timestamp is written: the stored definition may have been edited
    // or deleted while this run was executing.
    let completed_at = Utc::now().to_rfc3339();
    let manager = app.state::<AppSettingsManager>();
    if !manager.is_vault_enabled() {
        if let Err(error) = crate::services::flow::workflow::commands::record_last_executed(
            &manager,
            &workflow_id,
            &completed_at,
        ) {
            warn!("Failed to save workflow completion: {error}");
        }
    } else if let Some(runtime) =
        app.try_state::<crate::services::automation::runtime::RuntimeTasks>()
    {
        runtime.record_completion(&workflow_id, completed_at);
        if !manager.is_locked()
            && let Err(error) = crate::services::automation::runtime::flush_completions(app).await
        {
            warn!("Failed to save workflow completion: {error}");
        }
    }

    let final_state = if is_cancelled {
        WorkflowExecutionState::Cancelled
    } else if overall_success {
        WorkflowExecutionState::Completed
    } else {
        WorkflowExecutionState::Failed
    };

    run.execution(
        final_state,
        Some(WorkflowProgress {
            total: total_nodes,
            completed: completed_nodes,
            current_step_title: crate::localized_success!("backendErrors.workflow.finished"),
        }),
        Some(if is_cancelled {
            crate::localized_success!("backendErrors.workflow.stoppedByUser")
        } else if overall_success && halted {
            crate::localized_success!(
                "backendErrors.workflow.completedViaStop",
                "name" => workflow.name
            )
        } else if overall_success && dry_run {
            crate::localized_success!(
                "backendErrors.workflow.completedSimulation",
                "name" => workflow.name
            )
        } else if overall_success {
            crate::localized_success!(
                "backendErrors.workflow.completedSuccessfully",
                "name" => workflow.name
            )
        } else {
            crate::localized_success!(
                "backendErrors.workflow.finishedWithFailures",
                "name" => workflow.name,
                "count" => failed_nodes
            )
        }),
    );

    // The step that failed first says what went wrong; the count tells there was more.
    let failure = state.first_failure.as_ref().map(|(step, error)| {
        if failed_nodes > 1 {
            crate::localized_error!(
                "backendErrors.workflow.stepsFailed",
                "step" => step,
                "error" => error,
                "count" => failed_nodes
            )
        } else {
            crate::localized_error!(
                "backendErrors.workflow.failedStep",
                "step" => step,
                "error" => error
            )
        }
    });
    let outcome = if let Some(failure) = &failure {
        // Clean up any orphan mounts or serves left behind by the failed workflow execution
        cleanup_workflow_resources(app, backend, &workflow_id, run.run_id()).await;
        Run::Failed(failure.clone())
    } else if is_cancelled {
        Run::Stopped
    } else {
        Run::Completed
    };
    // A workflow that told of its failure with a notification step of its own is not
    // announced again.
    if !(matches!(outcome, Run::Failed(_)) && state.failure_reported) {
        announce(app, workflow, origin, elapsed, dry_run, outcome);
    }

    WorkflowExecutionResult {
        workflow_id,
        success: overall_success,
        total_nodes,
        completed_nodes,
        failed_nodes,
        skipped_nodes,
        duration_ms: total_duration_ms,
        dry_run,
        error: if failure.is_some() {
            failure
        } else if is_cancelled {
            Some(crate::localized_error!(
                "backendErrors.workflow.executionCancelled"
            ))
        } else {
            None
        },
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use serde_json::{Value, json};

    use super::*;

    #[test]
    fn long_lists_are_trimmed_only_in_what_goes_out_with_an_event() {
        let long: Vec<usize> = (0..EVENT_LIST_LIMIT + 50).collect();
        let output = json!({ "differ": long, "count": 250, "short": [1, 2] });
        let sent = output_for_event(&output);
        assert_eq!(sent["differ"].as_array().unwrap().len(), EVENT_LIST_LIMIT);
        assert_eq!(sent["short"].as_array().unwrap().len(), 2);
        assert_eq!(sent["count"], 250);
        assert_eq!(
            output["differ"].as_array().unwrap().len(),
            EVENT_LIST_LIMIT + 50,
            "the run keeps the whole output"
        );

        let small = json!({ "differ": [1] });
        assert!(matches!(output_for_event(&small), Cow::Borrowed(_)));
    }

    use crate::rclone::backend::types::Backend;

    use crate::services::flow::workflow::engine::active::{is_workflow_active, stop_workflow};
    use crate::services::flow::workflow::types::*;
    use crate::services::settings::AppSettingsManager;
    use crate::utils::constants::SUB_WORKFLOWS;

    fn timed_workflow(id: &str, delay_seconds: u64) -> WorkflowDefinition {
        WorkflowDefinition {
            id: id.into(),
            name: id.into(),
            nodes: vec![WorkflowNode {
                id: "start".into(),
                node_type: "app_start".into(),
                category: WorkflowNodeCategory::Trigger,
                config: json!({"delaySeconds": delay_seconds}),
                ..Default::default()
            }],
            ..Default::default()
        }
    }

    #[tokio::test]
    async fn a_running_timer_continues_with_its_snapshot_after_the_real_vault_locks() {
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let workflow = WorkflowDefinition {
            id: "active-timer-vault-test".into(),
            name: "Timer".into(),
            nodes: vec![WorkflowNode {
                id: "wait".into(),
                node_type: "delay".into(),
                config: json!({"delaySeconds": 1}),
                ..Default::default()
            }],
            ..Default::default()
        };
        app.state::<AppSettingsManager>()
            .sub_settings(crate::utils::constants::SUB_WORKFLOWS)
            .unwrap()
            .set(&workflow.id, &workflow)
            .unwrap();
        crate::services::automation::runtime::refresh(&app)
            .await
            .unwrap();
        assert!(
            app.state::<crate::services::automation::runtime::RuntimeTasks>()
                .workflow(&workflow.id)
                .is_none()
        );
        let execution_app = app.clone();
        let id = workflow.id.clone();
        let execution = crate::utils::spawn(async move {
            execute_workflow(
                execution_app,
                Backend::new_local("Local"),
                id,
                false,
                RunTrigger::Manual,
            )
            .await
        });
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while !is_workflow_active("Local", &workflow.id) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        app.state::<AppSettingsManager>().lock().unwrap();
        let result = execution.await.unwrap().unwrap();
        assert!(result.success);
        assert_eq!(result.completed_nodes, 1);
        assert!(app.state::<AppSettingsManager>().get_all().is_err());
    }

    #[tokio::test]
    async fn a_prepared_startup_workflow_can_begin_after_the_vault_locks() {
        use crate::services::automation::runtime::WorkflowSnapshot;

        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let workflow = WorkflowDefinition {
            id: "prepared-startup-vault-test".into(),
            name: "Prepared startup".into(),
            nodes: vec![WorkflowNode {
                id: "start".into(),
                node_type: "app_start".into(),
                category: WorkflowNodeCategory::Trigger,
                config: json!({"delaySeconds": 0}),
                ..Default::default()
            }],
            ..Default::default()
        };
        let manager = app.state::<AppSettingsManager>();
        let snapshot = Arc::new(WorkflowSnapshot::capture(manager.inner(), workflow).unwrap());
        manager.lock().unwrap();
        let result = execute_workflow_snapshot(
            app,
            Backend::new_local("Local"),
            snapshot,
            false,
            RunTrigger::Manual,
        )
        .await
        .unwrap();
        assert!(result.success);
        assert_eq!(result.completed_nodes, 1);
        assert!(manager.is_locked());
    }

    #[tokio::test]
    async fn an_overlapping_start_is_refused_without_disturbing_the_running_workflow() {
        use crate::services::automation::runtime::WorkflowSnapshot;
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let manager = app.state::<AppSettingsManager>();
        let snapshot = Arc::new(
            WorkflowSnapshot::capture(manager.inner(), timed_workflow("overlap-test", 1)).unwrap(),
        );
        let first = execute_workflow_snapshot(
            app.clone(),
            Backend::new_local("Local"),
            snapshot.clone(),
            false,
            RunTrigger::Manual,
        );
        let second = async {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            let refused = execute_workflow_snapshot(
                app.clone(),
                Backend::new_local("Local"),
                snapshot.clone(),
                false,
                RunTrigger::Manual,
            )
            .await;
            // The refused start must leave the first run registered and stoppable.
            let still_registered = is_workflow_active("Local", "overlap-test");
            (refused, still_registered)
        };

        let (first, (refused, still_registered)) = tokio::join!(first, second);
        assert!(first.unwrap().success);
        assert!(
            refused
                .unwrap_err()
                .contains("backendErrors.automation.workflowAlreadyRunning")
        );
        assert!(still_registered);
        assert!(!is_workflow_active("Local", "overlap-test"));
    }

    #[test]
    fn the_same_workflow_id_may_run_on_two_backends_but_not_twice_on_one() {
        use crate::services::flow::workflow::engine::active::{
            ActiveWorkflowState, register_active_run,
        };
        let state = |backend: &str| ActiveWorkflowState {
            backend: Backend::new_remote(backend, "127.0.0.1", 0),
            cancel: tokio_util::sync::CancellationToken::new(),
            active_job_ids: Arc::new(RwLock::new(HashSet::new())),
        };
        let handle = || Arc::new(RunHandle::new("copied-id", "test-run", false));
        let on_nas =
            register_active_run("Backup", "copied-id", state("NAS-run"), handle()).unwrap();
        // Copying workflows to another backend keeps their ids; that copy is a different workflow.
        let on_other =
            register_active_run("Backup", "copied-id", state("Other-run"), handle()).unwrap();
        assert!(register_active_run("Backup", "copied-id", state("NAS-run"), handle()).is_err());
        assert!(is_workflow_active("NAS-run", "copied-id"));
        assert!(is_workflow_active("Other-run", "copied-id"));
        assert!(!is_workflow_active("Third-run", "copied-id"));

        on_nas.release();
        assert!(!is_workflow_active("NAS-run", "copied-id"));
        assert!(is_workflow_active("Other-run", "copied-id"));
        on_other.release();
    }

    #[tokio::test]
    async fn a_finished_workflow_can_run_again() {
        use crate::services::automation::runtime::WorkflowSnapshot;
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let manager = app.state::<AppSettingsManager>();
        let snapshot = Arc::new(
            WorkflowSnapshot::capture(manager.inner(), timed_workflow("rerun-test", 0)).unwrap(),
        );
        for _ in 0..2 {
            let result = execute_workflow_snapshot(
                app.clone(),
                Backend::new_local("Local"),
                snapshot.clone(),
                false,
                RunTrigger::Manual,
            )
            .await
            .unwrap();
            assert!(result.success);
            assert!(!is_workflow_active("Local", "rerun-test"));
        }
    }

    #[tokio::test]
    async fn a_finished_run_stays_available_as_a_snapshot_of_what_it_did() {
        use crate::services::automation::runtime::WorkflowSnapshot;
        use crate::services::flow::workflow::engine::{record::RunEvent, run_snapshots};
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let manager = app.state::<AppSettingsManager>();
        let definition = timed_workflow("snapshot-test", 0);
        let node_count = definition.nodes.len();
        let snapshot = Arc::new(WorkflowSnapshot::capture(manager.inner(), definition).unwrap());
        let result = execute_workflow_snapshot(
            app.clone(),
            Backend::new_local("Local"),
            snapshot,
            true,
            RunTrigger::Manual,
        )
        .await
        .unwrap();
        assert!(result.success);

        let run = run_snapshots("Local")
            .into_iter()
            .find(|run| run.workflow_id == "snapshot-test")
            .expect("the run is kept after it ends");
        assert_eq!(run.state, WorkflowExecutionState::Completed);
        assert!(run.dry_run);
        assert_eq!(run.nodes.len(), node_count);
        assert!(
            run.nodes
                .values()
                .all(|node| node.state == WorkflowNodeExecutionState::Success)
        );
        // Started, a running and a finished event per node, and the end; progress-only
        // events update the progress and stay out of the history.
        assert_eq!(run.events.len(), 2 + node_count * 2);
        assert!(run.progress.is_some());
        let seqs: Vec<u64> = run
            .events
            .iter()
            .map(|event| match event {
                RunEvent::Node(e) => e.seq,
                RunEvent::Execution(e) => e.seq,
            })
            .collect();
        assert!(seqs.windows(2).all(|pair| pair[0] < pair[1]));
        assert_eq!(seqs.last().copied(), Some(run.seq));
    }

    #[tokio::test]
    async fn a_run_goes_on_when_the_caller_stops_waiting_for_it() {
        use crate::services::automation::runtime::WorkflowSnapshot;
        use crate::services::flow::workflow::engine::run_snapshots;
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let manager = app.state::<AppSettingsManager>();
        let snapshot = Arc::new(
            WorkflowSnapshot::capture(manager.inner(), timed_workflow("detached-test", 1)).unwrap(),
        );

        // The caller gives up, as a command does when its connection closes.
        let abandoned = tokio::time::timeout(
            Duration::from_millis(200),
            execute_workflow_snapshot(
                app.clone(),
                Backend::new_local("Local"),
                snapshot,
                false,
                RunTrigger::Manual,
            ),
        )
        .await;
        assert!(
            abandoned.is_err(),
            "the run is still going when the caller leaves"
        );
        assert!(is_workflow_active("Local", "detached-test"));

        // The run frees its slot before it records how it ended, so wait for the
        // recorded end rather than for the slot.
        let latest = || {
            run_snapshots("Local")
                .into_iter()
                .find(|run| run.workflow_id == "detached-test")
                .unwrap()
        };
        let ended = async {
            while matches!(
                latest().state,
                WorkflowExecutionState::Started | WorkflowExecutionState::Running
            ) {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(10), ended)
            .await
            .expect("the run finishes by itself");
        assert!(!is_workflow_active("Local", "detached-test"));
        assert_eq!(latest().state, WorkflowExecutionState::Completed);
    }

    #[tokio::test]
    async fn a_panicking_node_fails_its_step_instead_of_hanging_the_run() {
        let failing = async {
            // black_box keeps the panic from being known at compile time.
            let missing: Option<u8> = std::hint::black_box(None);
            missing.expect("boom");
            Ok(NodeExecutionOutput::new(json!({})))
        };
        let error = catch_node_panic("node-1", failing).await.unwrap_err();
        assert!(
            error.contains("node-1") && error.contains("boom"),
            "{error}"
        );

        let fine = catch_node_panic("node-2", async {
            Ok(NodeExecutionOutput::new(json!({"ok": true})))
        })
        .await
        .unwrap();
        assert_eq!(fine.value["ok"], true);
    }

    #[tokio::test]
    async fn an_unsupported_node_type_fails_its_step() {
        use crate::services::automation::runtime::WorkflowSnapshot;
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let workflow = WorkflowDefinition {
            id: "unsupported-node-test".into(),
            name: "Unsupported".into(),
            nodes: vec![
                WorkflowNode {
                    id: "start".into(),
                    node_type: "manual".into(),
                    category: WorkflowNodeCategory::Trigger,
                    outputs: vec![WorkflowPort::new("out", WorkflowPortType::Out)],
                    ..Default::default()
                },
                WorkflowNode {
                    id: "mystery".into(),
                    node_type: "does_not_exist".into(),
                    inputs: vec![WorkflowPort::new("in", WorkflowPortType::In)],
                    ..Default::default()
                },
            ],
            edges: vec![WorkflowEdge {
                id: "e1".into(),
                source_node_id: "start".into(),
                source_port_id: "out".into(),
                target_node_id: "mystery".into(),
                target_port_id: "in".into(),
                is_active: None,
            }],
            ..Default::default()
        };
        let manager = app.state::<AppSettingsManager>();
        let snapshot = Arc::new(WorkflowSnapshot::capture(manager.inner(), workflow).unwrap());
        let result = execute_workflow_snapshot(
            app,
            Backend::new_local("Local"),
            snapshot,
            false,
            RunTrigger::Manual,
        )
        .await
        .unwrap();
        assert!(!result.success);
        assert_eq!(result.failed_nodes, 1);
    }

    #[tokio::test]
    async fn finishing_a_run_keeps_edits_made_while_it_was_running() {
        use crate::context::AppHandle;
        use crate::services::flow::workflow::commands::{get_workflow_by_id, save_workflow_record};
        let directory = tempfile::tempdir().unwrap();
        let manager: AppSettingsManager = rcman::SettingsManager::builder("run-edit-test", "1")
            .with_config_dir(directory.path())
            .with_schema::<crate::services::settings::schema::AppSettings>()
            .with_sub_settings(rcman::SubSettingsConfig::singlefile(SUB_WORKFLOWS))
            .build()
            .unwrap();
        for id in ["edited-while-running", "deleted-while-running"] {
            save_workflow_record(&manager, &timed_workflow(id, 1)).unwrap();
        }
        let app = AppHandle::default();
        app.manage(manager);
        let manager = app.state::<AppSettingsManager>();

        let runs = async {
            tokio::join!(
                execute_workflow(
                    app.clone(),
                    Backend::new_local("Local"),
                    "edited-while-running".into(),
                    false,
                    RunTrigger::Manual
                ),
                execute_workflow(
                    app.clone(),
                    Backend::new_local("Local"),
                    "deleted-while-running".into(),
                    false,
                    RunTrigger::Manual
                ),
            )
        };
        let user = async {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            let mut edited = timed_workflow("edited-while-running", 1);
            edited.name = "Renamed by the user".into();
            save_workflow_record(&manager, &edited).unwrap();
            crate::services::flow::workflow::commands::delete_workflow_by_id(
                &manager,
                "deleted-while-running",
            )
            .unwrap();
        };
        let ((first, second), ()) = tokio::join!(runs, user);
        assert!(first.unwrap().success);
        assert!(second.unwrap().success);

        let edited = get_workflow_by_id(&manager, "edited-while-running")
            .unwrap()
            .unwrap();
        assert_eq!(edited.name, "Renamed by the user");
        assert!(edited.last_executed_at.is_some());
        assert!(
            get_workflow_by_id(&manager, "deleted-while-running")
                .unwrap()
                .is_none()
        );
    }

    #[tokio::test]
    async fn a_stop_node_lets_running_nodes_finish_but_starts_nothing_new() {
        use crate::services::automation::runtime::WorkflowSnapshot;
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let node = |id: &str, node_type: &str, config: Value| WorkflowNode {
            id: id.into(),
            node_type: node_type.into(),
            config,
            inputs: vec![WorkflowPort::new("in", WorkflowPortType::In)],
            outputs: vec![WorkflowPort::new("out", WorkflowPortType::Out)],
            ..Default::default()
        };
        let workflow = WorkflowDefinition {
            id: "halt-test".into(),
            name: "Halt".into(),
            nodes: vec![
                WorkflowNode {
                    category: WorkflowNodeCategory::Trigger,
                    ..node("slow", "app_start", json!({"delaySeconds": 1}))
                },
                WorkflowNode {
                    category: WorkflowNodeCategory::Trigger,
                    ..node("stop", "stop", json!({}))
                },
                node("after", "log_audit", json!({})),
            ],
            edges: vec![WorkflowEdge {
                id: "e1".into(),
                source_node_id: "slow".into(),
                source_port_id: "out".into(),
                target_node_id: "after".into(),
                target_port_id: "in".into(),
                is_active: None,
            }],
            ..Default::default()
        };
        let manager = app.state::<AppSettingsManager>();
        let snapshot = Arc::new(WorkflowSnapshot::capture(manager.inner(), workflow).unwrap());
        let result = execute_workflow_snapshot(
            app,
            Backend::new_local("Local"),
            snapshot,
            false,
            RunTrigger::Manual,
        )
        .await
        .unwrap();

        // The slow node was not cancelled by the stop node, and nothing started afterwards.
        assert!(result.success, "{result:?}");
        assert_eq!(result.completed_nodes, 2);
        assert_eq!(result.failed_nodes, 0);
        assert_eq!(result.skipped_nodes, 1);
    }

    #[tokio::test]
    async fn stopping_a_workflow_interrupts_a_long_wait_promptly() {
        use crate::services::automation::runtime::WorkflowSnapshot;
        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let manager = app.state::<AppSettingsManager>();
        let snapshot = Arc::new(
            WorkflowSnapshot::capture(manager.inner(), timed_workflow("stop-wait-test", 3600))
                .unwrap(),
        );
        let started = Instant::now();
        let run = execute_workflow_snapshot(
            app.clone(),
            Backend::new_local("Local"),
            snapshot,
            false,
            RunTrigger::Manual,
        );
        let stopper = async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            stop_workflow(&app, "stop-wait-test").await.unwrap();
        };

        let (result, ()) = tokio::join!(run, stopper);
        let result = result.unwrap();
        assert!(!result.success);
        assert!(
            result
                .error
                .unwrap()
                .contains("backendErrors.workflow.executionCancelled")
        );
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn a_step_nobody_renamed_is_named_with_its_remote() {
        let step = |title_key: Option<&str>, remote: &str| WorkflowNode {
            title: "Copy".into(),
            title_key: title_key.map(String::from),
            config: json!({"remoteName": remote}),
            ..Default::default()
        };
        assert_eq!(step_name(&step(Some("copy"), "gdrive:")), "Copy (gdrive)");
        assert_eq!(step_name(&step(None, "gdrive:")), "Copy");
        assert_eq!(step_name(&step(Some("copy"), "")), "Copy");
    }

    #[tokio::test]
    async fn an_unattended_workflow_load_failure_is_announced_but_manual_and_simulated_runs_are_not()
     {
        use crate::utils::app::notification::NotificationEvent;

        let directory = tempfile::tempdir().unwrap();
        let (app, _) = crate::services::settings::access::tests::app(directory.path());
        let event = workflow_load_failure_announcement(
            &app,
            "missing-workflow",
            &RunTrigger::Cron,
            false,
            "workflow not found".into(),
        )
        .await
        .expect("a scheduled load failure needs an alert");
        let NotificationEvent::Workflow(workflow, Run::Failed(error)) = event else {
            panic!("expected a failed workflow notification");
        };
        assert_eq!(workflow.id, "missing-workflow");
        assert_eq!(workflow.name, "missing-workflow");
        assert_eq!(workflow.origin, Origin::Automation);
        assert_eq!(error, "workflow not found");

        assert!(
            workflow_load_failure_announcement(
                &app,
                "missing-workflow",
                &RunTrigger::Manual,
                false,
                "workflow not found".into(),
            )
            .await
            .is_none()
        );
        assert!(
            workflow_load_failure_announcement(
                &app,
                "missing-workflow",
                &RunTrigger::Cron,
                true,
                "workflow not found".into(),
            )
            .await
            .is_none()
        );
    }

    #[test]
    fn only_a_stop_node_ends_the_run() {
        let stopped = serde_json::json!({"stopped": true});
        assert!(ends_run(NodeKind::Stop, &stopped));
        assert!(!ends_run(NodeKind::StopServe, &stopped));
        assert!(!ends_run(
            NodeKind::Stop,
            &serde_json::json!({"stopped": false})
        ));
        assert!(!ends_run(NodeKind::Stop, &serde_json::json!({})));
    }
}
