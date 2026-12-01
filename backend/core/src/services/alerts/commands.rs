use crate::context::AppHandle;
use chrono::Utc;

use crate::services::{
    alerts::{
        cache::{self, AlertHistoryCache},
        dispatch::DispatchContext,
        template::TemplateContext,
        types::{
            AlertAction, AlertEventKind, AlertHistoryFilter, AlertHistoryPage, AlertRule,
            AlertSeverity, AlertStats,
        },
    },
    settings::AppSettingsManager,
};

pub async fn get_alert_rules(app: AppHandle) -> Result<Vec<AlertRule>, String> {
    let cache = app.state::<cache::AlertRuleCache>();
    Ok(cache.get_rules().await)
}

pub async fn save_alert_rule(app: AppHandle, mut rule: AlertRule) -> Result<AlertRule, String> {
    let manager = app.state::<AppSettingsManager>();
    let cache = app.state::<cache::AlertRuleCache>();

    // Merge runtime state from cache to avoid overwriting it with stale data from UI
    {
        let rules = cache.get_rules().await;
        if let Some(existing) = rules.iter().find(|r| r.id == rule.id) {
            rule.fire_count = existing.fire_count;
            rule.last_fired = existing.last_fired;
        }
    }

    let result = cache::upsert_rule(&manager, rule)?;
    cache.reload_rules(&manager).await;

    Ok(result)
}

pub async fn delete_alert_rule(app: AppHandle, id: String) -> Result<(), String> {
    let manager = app.state::<AppSettingsManager>();
    cache::delete_rule(&manager, &id)?;

    let cache = app.state::<cache::AlertRuleCache>();
    cache.reload_rules(&manager).await;

    Ok(())
}

pub async fn toggle_alert_rule(
    app: AppHandle,
    id: String,
    enabled: bool,
) -> Result<AlertRule, String> {
    let manager = app.state::<AppSettingsManager>();
    let cache = app.state::<cache::AlertRuleCache>();

    let mut rule = {
        let rules = cache.get_rules().await;
        rules.iter().find(|r| r.id == id).cloned()
    }
    .ok_or_else(|| format!("Alert rule '{id}' not found"))?;

    rule.enabled = enabled;
    let result = cache::upsert_rule(&manager, rule)?;
    cache.reload_rules(&manager).await;

    Ok(result)
}

pub async fn get_alert_actions(app: AppHandle) -> Result<Vec<AlertAction>, String> {
    let cache = app.state::<cache::AlertRuleCache>();
    let mut actions = cache.get_actions().await;
    actions.sort_by(|a, b| a.name().cmp(b.name()));
    Ok(actions)
}

pub async fn save_alert_action(app: AppHandle, action: AlertAction) -> Result<AlertAction, String> {
    let manager = app.state::<AppSettingsManager>();
    let result = cache::upsert_action(&manager, action)?;

    let cache = app.state::<cache::AlertRuleCache>();
    cache.reload_actions(&manager).await;

    Ok(result)
}

pub async fn delete_alert_action(app: AppHandle, id: String) -> Result<(), String> {
    let manager = app.state::<AppSettingsManager>();
    cache::delete_action(&manager, &id)?;

    let cache = app.state::<cache::AlertRuleCache>();
    cache.reload_actions(&manager).await;

    Ok(())
}

pub async fn test_alert_action(app: AppHandle, id: String) -> Result<bool, String> {
    let cache = app.state::<cache::AlertRuleCache>();
    let action = cache
        .get_action(&id)
        .await
        .ok_or_else(|| format!("Alert action '{id}' not found"))?;

    let ctx = TemplateContext {
        title: crate::t!("notification.title.testAlert"),
        body: crate::t!("notification.body.testAlert"),
        severity: AlertSeverity::High.as_str().to_string(),
        severity_code: AlertSeverity::High.as_code(),
        event_kind: AlertEventKind::Job.as_str().to_string(),
        remote: "test-remote:".to_string(),
        profile: "test-profile".to_string(),
        backend: "test-backend".to_string(),
        operation: "Sync".to_string(),
        origin: crate::utils::types::origin::Origin::Internal,
        workflow: String::new(),
        timestamp: Utc::now().to_rfc3339(),
        rule_id: "test-rule-id".to_string(),
        rule_name: "Test Rule".to_string(),
        source: Some("/path/to/source".to_string()),
        destination: Some("remote:/path/to/dest".to_string()),
    };

    let dispatch_ctx = app.state::<DispatchContext>();
    crate::services::alerts::engine::execute_action(&app, &action, &ctx, &dispatch_ctx).await?;

    Ok(true)
}

pub async fn get_alert_history(
    app: AppHandle,
    filter: Option<AlertHistoryFilter>,
) -> Result<AlertHistoryPage, String> {
    let cache = app.state::<AlertHistoryCache>();
    let filter = filter.unwrap_or_default();
    Ok(cache.get_paginated(&filter).await)
}

pub async fn acknowledge_alert(app: AppHandle, id: String) -> Result<(), String> {
    let cache = app.state::<AlertHistoryCache>();
    cache.acknowledge(&id).await
}

pub async fn acknowledge_all_alerts(app: AppHandle) -> Result<(), String> {
    let cache = app.state::<AlertHistoryCache>();
    cache.acknowledge_all().await;
    Ok(())
}

pub async fn clear_alert_history(app: AppHandle) -> Result<(), String> {
    let cache = app.state::<AlertHistoryCache>();
    cache.clear().await;
    Ok(())
}

pub async fn get_alert_stats(app: AppHandle) -> Result<AlertStats, String> {
    let cache = app.state::<AlertHistoryCache>();
    Ok(cache.get_stats().await)
}

pub fn get_alert_template_keys() -> Vec<String> {
    crate::services::alerts::template::TemplateContext::get_available_keys()
}
