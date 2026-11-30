use std::sync::OnceLock;

use crate::context::AppHandle;
use chrono::{DateTime, Duration, Utc};
use futures::future::join_all;
use log::{debug, error, warn};
use tokio::sync::mpsc;

use crate::{
    services::{
        alerts::{
            cache::{self, AlertHistoryCache},
            dispatch::{self, DispatchContext},
            template::TemplateContext,
            types::{
                ActionResult, AlertAction, AlertDetails, AlertEventKind, AlertRecord, AlertRule,
                AlertSeverity,
            },
        },
        settings::AppSettingsManager,
    },
    utils::types::origin::Origin,
};

struct AlertRequest {
    app: AppHandle,
    details: AlertDetails,
}

static ALERT_CHANNEL: OnceLock<mpsc::Sender<AlertRequest>> = OnceLock::new();

/// Initialize the alert engine worker task.
pub fn init(app: AppHandle) {
    let (tx, mut rx) = mpsc::channel::<AlertRequest>(256);
    if ALERT_CHANNEL.set(tx).is_err() {
        warn!("Alert engine already initialized");
        return;
    }

    crate::utils::spawn(async move {
        debug!("Alert engine worker started");
        let ctx = app.state::<DispatchContext>().inner().clone();
        while let Some(req) = rx.recv().await {
            process_internal(req, &ctx).await;
        }
    });
}

/// Hands an event to the alert engine.
pub fn process(app: &AppHandle, details: AlertDetails) {
    let Some(tx) = ALERT_CHANNEL.get() else {
        warn!(
            "Alert engine not initialized, dropping alert: {}",
            details.title
        );
        return;
    };
    let request = AlertRequest {
        app: app.clone(),
        details,
    };
    if let Err(e) = tx.try_send(request) {
        warn!("Alert queue full, dropping alert. Error: {e}");
    }
}

/// An empty filter takes everything; a filled one takes only the events whose value it names.
fn lists<T: PartialEq>(filter: &[T], value: Option<&T>) -> bool {
    filter.is_empty() || value.is_some_and(|value| filter.contains(value))
}

/// The run that announces `event` as well: the automation that started a job, or the workflow
/// that started a job, a mount or a serve.
fn announcer(event: &AlertDetails) -> Option<AlertEventKind> {
    if event.automation_run {
        Some(AlertEventKind::Automation)
    } else if event.origin == Origin::Workflow && event.event_kind != AlertEventKind::Workflow {
        Some(AlertEventKind::Workflow)
    } else {
        None
    }
}

/// Whether the rule also takes the announcement `announcer` makes of its run: then the event's
/// own notification would only repeat it, once for each job of a workflow. An automation
/// announces its run from `Automation`; a workflow from wherever it was started, so only a
/// rule that takes every origin is sure to show it. A rule that filters on the event's own
/// kind, origin or text keeps the event.
fn takes_announcement(rule: &AlertRule, announcer: AlertEventKind) -> bool {
    let takes_origin = rule.origin_filter.is_empty()
        || (announcer == AlertEventKind::Automation
            && rule.origin_filter.contains(&Origin::Automation));
    (rule.event_filter.is_empty() || rule.event_filter.contains(&announcer))
        && takes_origin
        && rule.body_filter.is_none()
}

fn rule_matches(rule: &AlertRule, event: &AlertDetails, now: DateTime<Utc>) -> bool {
    if !rule.enabled
        || event.severity < rule.severity_min
        || !lists(&rule.event_filter, Some(&event.event_kind))
        || !lists(&rule.stage_filter, Some(&event.stage))
        || announcer(event).is_some_and(|announcer| takes_announcement(rule, announcer))
        || !lists(&rule.remote_filter, event.remote.as_ref())
        || !lists(&rule.origin_filter, Some(&event.origin))
        || !lists(&rule.backend_filter, event.backend.as_ref())
        || !lists(&rule.profile_filter, event.profile.as_ref())
        || !lists(
            &rule.workflow_filter,
            event.workflow.as_ref().map(|workflow| &workflow.id),
        )
        || rule
            .body_filter
            .as_deref()
            .is_some_and(|text| !event.body.contains(text))
    {
        return false;
    }

    if rule.cooldown_secs > 0
        && let Some(last) = rule.last_fired
        && now - last < Duration::seconds(rule.cooldown_secs as i64)
    {
        debug!("Rule '{}' suppressed by cooldown", rule.name);
        return false;
    }

    if rule.max_fire_count > 0 && rule.fire_count >= rule.max_fire_count {
        debug!(
            "Rule '{}' suppressed: fire_count {} >= max_fire_count {}",
            rule.name, rule.fire_count, rule.max_fire_count
        );
        return false;
    }
    true
}

/// The actions of `rule` that exist and are on.
fn enabled_actions(rule: &AlertRule, all_actions: &[AlertAction]) -> Vec<AlertAction> {
    rule.action_ids
        .iter()
        .filter_map(|id| {
            let action = all_actions.iter().find(|action| action.id() == id);
            if action.is_none() {
                debug!("Action '{}' in rule '{}' not found", id, rule.name);
            }
            action
        })
        .filter(|action| action.is_enabled())
        .cloned()
        .collect()
}

/// Whether system notifications are on in the settings.
pub(crate) fn notifications_on(settings: &AppSettingsManager) -> bool {
    settings
        .get::<bool>("general.notifications")
        .unwrap_or(true)
}

/// Whether system notifications are held back: they are off in the settings, or the user is
/// looking at the window, where a toast about what they just did tells them nothing. A failure
/// still shows then, since nothing in the window says that it happened.
fn withholds_toasts(
    app: &AppHandle,
    settings: &AppSettingsManager,
    severity: AlertSeverity,
) -> bool {
    !notifications_on(settings) || (severity < AlertSeverity::High && app.host().is_focused())
}

/// What a template of an action sees of an event that `rule_id` fired.
pub(crate) fn template(
    details: &AlertDetails,
    rule_id: &str,
    rule_name: &str,
    fired_at: DateTime<Utc>,
) -> TemplateContext {
    TemplateContext {
        title: details.title.clone(),
        body: details.body.clone(),
        severity: details.severity.as_str().to_string(),
        severity_code: details.severity.as_code(),
        event_kind: details.event_kind.as_str().to_string(),
        remote: details.remote.clone().unwrap_or_default(),
        profile: details.profile.clone().unwrap_or_default(),
        backend: details.backend.clone().unwrap_or_default(),
        operation: details.operation.clone().unwrap_or_default(),
        origin: details.origin.clone(),
        workflow: details
            .workflow
            .as_ref()
            .map(|workflow| workflow.name.clone())
            .unwrap_or_default(),
        timestamp: fired_at.to_rfc3339(),
        rule_id: rule_id.to_string(),
        rule_name: rule_name.to_string(),
        source: details.source.clone(),
        destination: details.destination.clone(),
    }
}

async fn process_internal(req: AlertRequest, dispatch_ctx: &DispatchContext) {
    let AlertRequest { app, details } = req;

    let Some(manager) = app.try_state::<AppSettingsManager>() else {
        return;
    };
    let alert_cache = app.state::<cache::AlertRuleCache>();
    let rules = alert_cache.get_rules().await;
    let all_actions = alert_cache.get_actions().await;

    let fired_at = Utc::now();
    for rule in rules
        .into_iter()
        .filter(|rule| rule_matches(rule, &details, fired_at))
    {
        let mut actions = enabled_actions(&rule, &all_actions);
        if actions.iter().any(AlertAction::is_toast)
            && withholds_toasts(&app, manager.inner(), details.severity)
        {
            actions.retain(|action| !action.is_toast());
        }
        if actions.is_empty() {
            continue;
        }

        alert_cache
            .bump_fired(manager.inner(), &rule.id, fired_at)
            .await;
        debug!(
            "Rule '{}' matched - dispatching {} action(s)",
            rule.name,
            actions.len()
        );

        // A slow webhook or script must not hold back the alerts behind it.
        crate::utils::spawn(fire(
            app.clone(),
            template(&details, &rule.id, &rule.name, fired_at),
            AlertRecord::new(&rule, details.clone()),
            actions,
            dispatch_ctx.clone(),
        ));
    }
}

/// Runs the actions of one rule firing together and puts the outcome in the history.
async fn fire(
    app: AppHandle,
    ctx: TemplateContext,
    mut record: AlertRecord,
    actions: Vec<AlertAction>,
    dispatch_ctx: DispatchContext,
) {
    record.action_results = join_all(
        actions
            .iter()
            .map(|action| run_action(&app, action, &ctx, &dispatch_ctx)),
    )
    .await;
    app.state::<AlertHistoryCache>().push(record).await;
}

async fn run_action(
    app: &AppHandle,
    action: &AlertAction,
    ctx: &TemplateContext,
    dispatch_ctx: &DispatchContext,
) -> ActionResult {
    let start = std::time::Instant::now();
    let result = execute_action(app, action, ctx, dispatch_ctx).await;
    let duration_ms = start.elapsed().as_millis() as u64;

    if let Err(e) = &result {
        error!("Action '{}' failed: {e}", action.name());
    }
    ActionResult {
        action_id: action.id().to_string(),
        action_name: action.name().to_string(),
        action_kind: action.kind_str().to_string(),
        success: result.is_ok(),
        error: result.err(),
        duration_ms,
    }
}

/// Runs one action now.
pub async fn execute_action(
    _app: &AppHandle,
    action: &AlertAction,
    ctx: &TemplateContext,
    dispatch_ctx: &DispatchContext,
) -> Result<(), String> {
    match action {
        #[cfg(feature = "notifications")]
        AlertAction::OsToast(_) => _app.host().notify(ctx),
        AlertAction::Webhook(a) => {
            let client = if a.tls_verify {
                &dispatch_ctx.client
            } else {
                &dispatch_ctx.insecure_client
            };
            dispatch::webhook::dispatch(a, ctx, client).await
        }
        AlertAction::Script(a) => dispatch::script::dispatch(a, ctx).await,
        AlertAction::Telegram(a) => {
            dispatch::telegram::dispatch(a, ctx, &dispatch_ctx.client).await
        }
        AlertAction::Whatsapp(a) => {
            dispatch::whatsapp::dispatch(a, ctx, &dispatch_ctx.client).await
        }
        AlertAction::Mqtt(a) => dispatch::mqtt::dispatch(a, ctx).await,
        AlertAction::Email(a) => dispatch::email::dispatch(a, ctx).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::alerts::types::AlertStage;

    fn event(kind: AlertEventKind, origin: Origin) -> AlertDetails {
        AlertDetails {
            event_kind: kind,
            stage: AlertStage::Succeeded,
            severity: AlertSeverity::Info,
            title: "Copy Completed".into(),
            body: "Copy of Documents finished".into(),
            remote: Some("drive".into()),
            profile: Some("daily".into()),
            backend: Some("Local".into()),
            operation: Some("copy".into()),
            origin,
            source: None,
            destination: None,
            workflow: None,
            automation_run: false,
        }
    }

    fn takes(rule: &AlertRule, event: &AlertDetails, now: DateTime<Utc>) -> bool {
        rule_matches(rule, event, now)
    }

    fn enabled(rule: AlertRule) -> AlertRule {
        AlertRule {
            enabled: true,
            ..rule
        }
    }

    #[test]
    fn a_rule_without_filters_takes_any_event_and_a_disabled_one_none() {
        let event = event(AlertEventKind::Job, Origin::Dashboard);
        assert!(takes(&enabled(AlertRule::default()), &event, Utc::now()));
        assert!(!takes(&AlertRule::default(), &event, Utc::now()));
    }

    #[test]
    fn a_rule_that_lists_stages_takes_only_those() {
        let event = event(AlertEventKind::Job, Origin::Dashboard);
        let rule = |stages| {
            enabled(AlertRule {
                stage_filter: stages,
                ..AlertRule::default()
            })
        };
        assert!(takes(
            &rule(vec![AlertStage::Succeeded]),
            &event,
            Utc::now()
        ));
        assert!(takes(
            &rule(vec![AlertStage::Failed, AlertStage::Succeeded]),
            &event,
            Utc::now()
        ));
        assert!(!takes(&rule(vec![AlertStage::Failed]), &event, Utc::now()));
    }

    #[cfg(feature = "notifications")]
    #[test]
    fn the_default_rules_keep_work_in_the_background_quiet() {
        crate::utils::i18n::init();
        let [problems, finished] = crate::services::alerts::seed::default_rules();
        let failed = AlertDetails {
            stage: AlertStage::Failed,
            ..event(AlertEventKind::Job, Origin::Automation)
        };
        assert!(takes(&problems, &failed, Utc::now()));
        assert!(!takes(
            &problems,
            &event(AlertEventKind::Job, Origin::Dashboard),
            Utc::now()
        ));
        for (origin, expected) in [
            (Origin::Dashboard, true),
            (Origin::QuickRun, true),
            (Origin::Automation, false),
            (Origin::Startup, false),
            (Origin::Workflow, false),
        ] {
            let event = event(AlertEventKind::Job, origin.clone());
            assert_eq!(takes(&finished, &event, Utc::now()), expected, "{origin}");
        }
        // A workflow run by hand finishes like a job; one an automation runs stays quiet.
        let workflow = |origin| event(AlertEventKind::Workflow, origin);
        assert!(takes(&finished, &workflow(Origin::Dashboard), Utc::now()));
        assert!(!takes(&finished, &workflow(Origin::Automation), Utc::now()));
    }

    #[test]
    fn scope_filters_take_only_the_events_they_name() {
        let event = event(AlertEventKind::Job, Origin::Dashboard);
        let remote = |name: &str| {
            enabled(AlertRule {
                remote_filter: vec![name.into()],
                ..AlertRule::default()
            })
        };
        assert!(takes(&remote("drive"), &event, Utc::now()));
        assert!(!takes(&remote("other"), &event, Utc::now()));

        let body = |text: &str| {
            enabled(AlertRule {
                body_filter: Some(text.into()),
                ..AlertRule::default()
            })
        };
        assert!(takes(&body("Documents"), &event, Utc::now()));
        assert!(!takes(&body("Pictures"), &event, Utc::now()));

        // An event without a remote is not one a remote filter names.
        let no_remote = AlertDetails {
            remote: None,
            ..event
        };
        assert!(!takes(&remote("drive"), &no_remote, Utc::now()));
    }

    #[test]
    fn a_rule_in_its_cooldown_or_at_its_limit_does_not_fire() {
        let event = event(AlertEventKind::Job, Origin::Dashboard);
        let now = Utc::now();
        let cooling = enabled(AlertRule {
            cooldown_secs: 60,
            last_fired: Some(now - Duration::seconds(10)),
            ..AlertRule::default()
        });
        assert!(!takes(&cooling, &event, now));
        assert!(takes(&cooling, &event, now + Duration::seconds(51)));

        let spent = enabled(AlertRule {
            max_fire_count: 2,
            fire_count: 2,
            ..AlertRule::default()
        });
        assert!(!takes(&spent, &event, now));
    }

    #[test]
    fn a_job_an_automation_runs_is_left_to_the_automation() {
        let event = event(AlertEventKind::Job, Origin::Automation);
        let rule = enabled(AlertRule::default());
        let automation_run = AlertDetails {
            automation_run: true,
            ..event.clone()
        };
        assert!(!takes(&rule, &automation_run, Utc::now()));
        assert!(takes(&rule, &event, Utc::now()));
    }

    #[test]
    fn a_workflow_filter_takes_the_workflows_it_names_by_id() {
        let rule = enabled(AlertRule {
            workflow_filter: vec!["wf-1".into()],
            ..AlertRule::default()
        });
        let workflow = |id: &str| AlertDetails {
            workflow: Some(crate::services::alerts::types::WorkflowRef {
                id: id.into(),
                name: "Backup".into(),
            }),
            ..event(AlertEventKind::Workflow, Origin::Workflow)
        };
        assert!(takes(&rule, &workflow("wf-1"), Utc::now()));
        assert!(!takes(&rule, &workflow("wf-2"), Utc::now()));
    }

    #[test]
    fn a_disabled_or_missing_action_is_not_run() {
        let mut on = AlertAction::default();
        on.common_mut().id = "on".into();
        on.common_mut().enabled = true;
        let mut off = on.clone();
        off.common_mut().id = "off".into();
        off.common_mut().enabled = false;
        let rule = AlertRule {
            action_ids: vec!["on".into(), "off".into(), "gone".into()],
            ..AlertRule::default()
        };

        let ids: Vec<_> = enabled_actions(&rule, &[on, off])
            .iter()
            .map(|action| action.id().to_string())
            .collect();
        assert_eq!(ids, ["on"]);
    }

    #[test]
    fn a_rule_that_takes_every_event_gets_the_automation_announcement_alone() {
        let automation = AlertEventKind::Automation;
        assert!(takes_announcement(
            &AlertRule::default(),
            automation.clone()
        ));
        let both = AlertRule {
            event_filter: vec![AlertEventKind::Job, AlertEventKind::Automation],
            origin_filter: vec![Origin::Automation, Origin::QuickRun],
            ..AlertRule::default()
        };
        assert!(takes_announcement(&both, automation));
    }

    #[test]
    fn a_failure_inside_a_workflow_is_left_to_the_workflow() {
        let failed = |kind| AlertDetails {
            stage: AlertStage::Failed,
            ..event(kind, Origin::Workflow)
        };
        let problems = enabled(AlertRule {
            stage_filter: vec![AlertStage::Failed],
            ..AlertRule::default()
        });
        assert!(!takes(&problems, &failed(AlertEventKind::Job), Utc::now()));
        assert!(!takes(
            &problems,
            &failed(AlertEventKind::Mount),
            Utc::now()
        ));
        // The workflow's own announcement, started by another workflow's job.
        assert!(takes(
            &problems,
            &failed(AlertEventKind::Workflow),
            Utc::now()
        ));
        // A rule that may not show the workflow's announcement keeps the job's.
        let jobs_of_workflows = enabled(AlertRule {
            origin_filter: vec![Origin::Workflow],
            ..AlertRule::default()
        });
        assert!(takes(
            &jobs_of_workflows,
            &failed(AlertEventKind::Job),
            Utc::now()
        ));
    }

    #[test]
    fn a_rule_that_asks_for_the_job_itself_keeps_it() {
        for rule in [
            AlertRule {
                event_filter: vec![AlertEventKind::Job],
                ..AlertRule::default()
            },
            // A Quick Run's job has the Quick Run as its origin; the announcement has none.
            AlertRule {
                origin_filter: vec![Origin::QuickRun],
                ..AlertRule::default()
            },
            // The two texts differ, so a text filter may match only the job's.
            AlertRule {
                body_filter: Some("Documents".into()),
                ..AlertRule::default()
            },
        ] {
            assert!(!takes_announcement(&rule, AlertEventKind::Automation));
        }
    }
}
