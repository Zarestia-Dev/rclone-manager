use crate::services::alerts::cache;
use crate::services::alerts::types::{
    ActionCommon, AlertAction, AlertRule, AlertSeverity, AlertStage, OsToastAction,
};
use crate::services::settings::AppSettingsManager;
use crate::utils::types::origin::Origin;
use chrono::Utc;
use log::{error, info};

pub const DEFAULT_ACTION_ID: &str = "default-os-toast";
/// Failures, engine errors and an update to act on: what the user has to know.
pub const PROBLEMS_RULE_ID: &str = "default-rule";
/// Work the user started that has finished, for when they are not looking at the app.
pub const FINISHED_RULE_ID: &str = "default-finished-rule";

const DEFAULT_ACTION_NAME_KEY: &str = "alerts.defaultActionName";

pub(super) fn default_rules() -> [AlertRule; 2] {
    let rule = |id: &str, name_key, stage_filter, origin_filter| AlertRule {
        id: id.to_string(),
        name: crate::t!(name_key),
        enabled: true,
        stage_filter,
        origin_filter,
        action_ids: vec![DEFAULT_ACTION_ID.to_string()],
        created_at: Utc::now(),
        auto_acknowledge: true,
        ..AlertRule::default()
    };
    [
        rule(
            PROBLEMS_RULE_ID,
            "alerts.defaultRuleName",
            vec![AlertStage::Failed, AlertStage::Notice],
            vec![],
        ),
        rule(
            FINISHED_RULE_ID,
            "alerts.finishedRuleName",
            vec![AlertStage::Succeeded],
            vec![Origin::Dashboard, Origin::FileManager, Origin::QuickRun],
        ),
    ]
}

/// Whether the stored default rule is the one older versions seeded: it takes every event of
/// every severity and was saved before rules had stages. The rule a user changed is theirs.
fn is_legacy_default(manager: &AppSettingsManager) -> bool {
    let Ok(rules) = manager.sub_settings(crate::utils::constants::SUB_ALERTS_RULES) else {
        return false;
    };
    let Ok(stored) = rules.get::<serde_json::Value>(PROBLEMS_RULE_ID) else {
        return false;
    };
    if stored.get("stage_filter").is_some() {
        return false;
    }
    serde_json::from_value::<AlertRule>(stored).is_ok_and(|rule| {
        rule.event_filter.is_empty()
            && rule.remote_filter.is_empty()
            && rule.origin_filter.is_empty()
            && rule.backend_filter.is_empty()
            && rule.profile_filter.is_empty()
            && rule.workflow_filter.is_empty()
            && rule.body_filter.is_none()
            && rule.severity_min == AlertSeverity::Info
            && rule.cooldown_secs == 0
            && rule.max_fire_count == 0
            && rule.action_ids == [DEFAULT_ACTION_ID]
    })
}

/// Puts the default action and rules in place. Whether system notifications show at all is
/// the `general.notifications` setting, which the engine reads when it has one to show.
pub fn seed_defaults(manager: &AppSettingsManager) -> Result<(), String> {
    let replace_legacy = is_legacy_default(manager);

    match cache::get_action(manager, DEFAULT_ACTION_ID) {
        None => {
            info!("Seeding default OS toast action");
            let action = AlertAction::OsToast(OsToastAction {
                common: ActionCommon {
                    id: DEFAULT_ACTION_ID.to_string(),
                    name: crate::t!(DEFAULT_ACTION_NAME_KEY),
                    enabled: true,
                },
            });
            if let Err(e) = cache::upsert_action(manager, action) {
                error!("Failed to seed default action: {e}");
            }
        }
        // The old setting switched this action; the setting does that now.
        Some(mut action) if replace_legacy && !action.is_enabled() => {
            action.set_enabled(true);
            if let Err(e) = cache::upsert_action(manager, action) {
                error!("Failed to switch on the default action: {e}");
            }
        }
        Some(_) => {}
    }

    for rule in default_rules() {
        let legacy = replace_legacy && rule.id == PROBLEMS_RULE_ID;
        if !legacy && cache::get_rule(manager, &rule.id).is_some() {
            continue;
        }
        info!(
            "Seeding default alert rule '{}' (replaces old={legacy})",
            rule.id
        );
        let id = rule.id.clone();
        if let Err(e) = cache::upsert_rule(manager, rule) {
            error!("Failed to seed default rule '{id}': {e}");
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::settings::schema::AppSettings;
    use crate::utils::constants::{SUB_ALERTS_ACTIONS, SUB_ALERTS_RULES};

    fn manager() -> (tempfile::TempDir, AppSettingsManager) {
        crate::utils::i18n::init();
        let directory = tempfile::tempdir().unwrap();
        let manager = rcman::SettingsManager::builder("alert-seed-test", "1")
            .with_config_dir(directory.path())
            .with_schema::<AppSettings>()
            .with_sub_settings(rcman::SubSettingsConfig::singlefile(SUB_ALERTS_RULES))
            .with_sub_settings(rcman::SubSettingsConfig::singlefile(SUB_ALERTS_ACTIONS))
            .build()
            .unwrap();
        (directory, manager)
    }

    /// The default rule as a version without stages stored it.
    fn store_legacy_default(manager: &AppSettingsManager, severity_min: AlertSeverity) {
        let rule = AlertRule {
            id: PROBLEMS_RULE_ID.into(),
            name: "Default Rule".into(),
            enabled: true,
            severity_min,
            action_ids: vec![DEFAULT_ACTION_ID.into()],
            ..AlertRule::default()
        };
        let mut stored = serde_json::to_value(rule).unwrap();
        stored.as_object_mut().unwrap().remove("stage_filter");
        manager
            .sub_settings(SUB_ALERTS_RULES)
            .unwrap()
            .set(PROBLEMS_RULE_ID, &stored)
            .unwrap();
    }

    #[test]
    fn a_fresh_install_gets_one_action_and_the_two_default_rules() {
        let (_directory, manager) = manager();
        seed_defaults(&manager).unwrap();

        assert!(cache::get_action(&manager, DEFAULT_ACTION_ID).is_some());
        let problems = cache::get_rule(&manager, PROBLEMS_RULE_ID).unwrap();
        assert_eq!(
            problems.stage_filter,
            vec![AlertStage::Failed, AlertStage::Notice]
        );
        assert!(problems.origin_filter.is_empty());
        let finished = cache::get_rule(&manager, FINISHED_RULE_ID).unwrap();
        assert_eq!(finished.stage_filter, vec![AlertStage::Succeeded]);
        assert!(!finished.origin_filter.contains(&Origin::Automation));
        assert!(!finished.origin_filter.contains(&Origin::Startup));
    }

    #[test]
    fn the_old_rule_that_took_every_event_is_replaced() {
        let (_directory, manager) = manager();
        store_legacy_default(&manager, AlertSeverity::Info);
        seed_defaults(&manager).unwrap();

        let problems = cache::get_rule(&manager, PROBLEMS_RULE_ID).unwrap();
        assert_eq!(
            problems.stage_filter,
            vec![AlertStage::Failed, AlertStage::Notice]
        );
        assert!(cache::get_rule(&manager, FINISHED_RULE_ID).is_some());
    }

    #[test]
    fn a_default_rule_the_user_changed_is_kept() {
        let (_directory, manager) = manager();
        store_legacy_default(&manager, AlertSeverity::High);
        seed_defaults(&manager).unwrap();

        let problems = cache::get_rule(&manager, PROBLEMS_RULE_ID).unwrap();
        assert_eq!(problems.severity_min, AlertSeverity::High);
        assert!(problems.stage_filter.is_empty());
    }

    #[test]
    fn a_rule_saved_with_stages_is_not_mistaken_for_the_old_one() {
        let (_directory, manager) = manager();
        seed_defaults(&manager).unwrap();
        // The user clears the stages: that is their choice, not the old rule.
        let mut rule = cache::get_rule(&manager, PROBLEMS_RULE_ID).unwrap();
        rule.stage_filter.clear();
        cache::upsert_rule(&manager, rule).unwrap();
        seed_defaults(&manager).unwrap();

        let rule = cache::get_rule(&manager, PROBLEMS_RULE_ID).unwrap();
        assert!(rule.stage_filter.is_empty());
    }

    #[test]
    fn replacing_the_old_rule_switches_on_the_action_the_old_setting_had_switched_off() {
        let (_directory, manager) = manager();
        seed_defaults(&manager).unwrap();
        let mut action = cache::get_action(&manager, DEFAULT_ACTION_ID).unwrap();
        action.set_enabled(false);
        cache::upsert_action(&manager, action).unwrap();
        store_legacy_default(&manager, AlertSeverity::Info);
        seed_defaults(&manager).unwrap();

        assert!(
            cache::get_action(&manager, DEFAULT_ACTION_ID)
                .unwrap()
                .is_enabled()
        );
    }
}
