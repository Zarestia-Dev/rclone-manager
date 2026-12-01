//! The notification node: sends through an alert action or the desktop.

use std::time::Instant;

use chrono::Utc;
use serde_json::{Value, json};

use crate::context::AppHandle;
use crate::services::alerts::engine;
use crate::services::alerts::types::{
    ActionResult, AlertAction, AlertDetails, AlertEventKind, AlertRecord, AlertSeverity,
    AlertStage, WorkflowRef,
};
use crate::services::flow::workflow::engine::nodes::simulated_output;
use crate::services::flow::workflow::types::{
    NodeExecutionOutput, WorkflowDefinition, WorkflowNode,
};
use crate::services::settings::AppSettingsManager;
use crate::utils::types::origin::Origin;

/// Executes a multi-channel notification workflow node and registers the outcome in AlertHistory.
pub(crate) async fn execute_notification_node(
    app: &AppHandle,
    node: &WorkflowNode,
    workflow: &WorkflowDefinition,
    config: &Value,
    dry_run: bool,
) -> Result<NodeExecutionOutput, String> {
    let action_id = config.get("actionId").and_then(Value::as_str).unwrap_or("");

    let title_override = config
        .get("title")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&node.title);

    let message_override = config
        .get("message")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| crate::t!("backendErrors.workflow.notificationDefaultMessage"));
    let step_label = crate::t!("backendErrors.workflow.notificationStep", "title" => node.title);
    let node_label = crate::t!("backendErrors.workflow.notificationNode", "title" => node.title);

    let severity_str = config
        .get("severity")
        .and_then(Value::as_str)
        .unwrap_or("info");

    let severity = match severity_str.to_lowercase().as_str() {
        "critical" | "error" => AlertSeverity::Critical,
        "high" => AlertSeverity::High,
        "average" => AlertSeverity::Average,
        "warning" | "warn" => AlertSeverity::Warning,
        _ => AlertSeverity::Info,
    };

    let details = AlertDetails {
        event_kind: AlertEventKind::Workflow,
        stage: AlertStage::Notice,
        severity,
        title: title_override.to_string(),
        body: message_override,
        remote: config
            .get("remote")
            .or_else(|| config.get("remoteName"))
            .and_then(Value::as_str)
            .filter(|remote| !remote.is_empty())
            .map(str::to_owned),
        profile: None,
        backend: None,
        operation: Some(step_label),
        origin: Origin::Workflow,
        source: Some(node_label),
        destination: None,
        workflow: Some(WorkflowRef {
            id: workflow.id.clone(),
            name: workflow.name.clone(),
        }),
        automation_run: false,
    };
    let alert_cache = app.try_state::<crate::services::alerts::cache::AlertRuleCache>();
    let dispatch_ctx = app.try_state::<crate::services::alerts::dispatch::DispatchContext>();

    // Without the action it names (none was chosen, or it was deleted since), the node shows a
    // desktop notification.
    let target_action = match alert_cache.as_ref().filter(|_| !action_id.is_empty()) {
        Some(cache) => cache.get_action(action_id).await,
        None => None,
    };
    let action_kind_name = target_action
        .as_ref()
        .map_or("os_toast", AlertAction::kind_str)
        .to_string();
    let not_sent = || {
        Ok(NodeExecutionOutput::new(json!({
            "notified": false,
            "channel": action_kind_name,
        })))
    };

    // A simulation says what it would send and sends nothing.
    if dry_run {
        return Ok(simulated_output(json!({
            "notified": false,
            "channel": action_kind_name,
            "title": details.title,
            "message": details.body,
        })));
    }
    // An action switched off in Alerts sends nothing, from a rule or from a workflow. A
    // system notification is the user's own request here, so only the setting holds it back,
    // not the window having the focus.
    if target_action
        .as_ref()
        .is_some_and(|action| !action.is_enabled())
        || (target_action.as_ref().is_none_or(AlertAction::is_toast)
            && app
                .try_state::<AppSettingsManager>()
                .is_some_and(|settings| !engine::notifications_on(settings.inner())))
    {
        return not_sent();
    }
    // The server has no system notifications: without an action the text only reaches the log.
    #[cfg(not(feature = "notifications"))]
    if target_action.is_none() {
        log::info!(
            "Workflow notification without an action: [{}] {}",
            details.title,
            details.body
        );
        return not_sent();
    }

    let rule_id = format!("workflow-{}", workflow.id);
    let fired_at = Utc::now();
    let ctx = engine::template(&details, &rule_id, &workflow.name, fired_at);

    let start_time = Instant::now();
    let (res, action_name, act_id) =
        if let (Some(action), Some(ref d_ctx)) = (target_action, dispatch_ctx) {
            let a_name = action.common().name.clone();
            let a_id = action.common().id.clone();
            let r = engine::execute_action(app, &action, &ctx, d_ctx).await;
            (r, a_name, a_id)
        } else {
            #[cfg(feature = "notifications")]
            let r = app.host().notify(&ctx);
            #[cfg(not(feature = "notifications"))]
            let r = Err(crate::localized_error!(
                "backendErrors.workflow.unknownError"
            ));
            (
                r,
                crate::t!("backendErrors.workflow.desktopNotification"),
                "inline_os_toast".to_string(),
            )
        };
    let duration_ms = start_time.elapsed().as_millis() as u64;

    if let Some(history_cache) =
        app.try_state::<crate::services::alerts::cache::AlertHistoryCache>()
    {
        history_cache
            .push(AlertRecord {
                id: uuid::Uuid::new_v4().to_string(),
                rule_id,
                rule_name: workflow.name.clone(),
                details,
                timestamp: fired_at,
                action_results: vec![ActionResult {
                    action_id: act_id,
                    action_name,
                    action_kind: action_kind_name.clone(),
                    success: res.is_ok(),
                    error: res.as_ref().err().cloned(),
                    duration_ms,
                }],
                acknowledged: false,
                ack_at: None,
            })
            .await;
    }

    match res {
        Ok(_) => Ok(NodeExecutionOutput::new(json!({
            "notified": true,
            "channel": action_kind_name,
            "durationMs": duration_ms,
        }))),
        Err(e) => Err(crate::localized_error!(
            "backendErrors.workflow.notificationFailed",
            "kind" => action_kind_name,
            "error" => e
        )),
    }
}
