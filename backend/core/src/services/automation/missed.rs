//! A schedule runs only while the app does, so a run that comes due meanwhile is left out. One
//! time on disk is enough to find these at the next start: it moves with every scheduled run and
//! every change of the schedules, so whatever came due after it was not started, however the app
//! ended. It names nothing, so it needs no vault.

use crate::context::AppHandle;
use crate::rclone::state::automations::AutomationsCache;
use crate::services::paths::AppPaths;
use chrono::{DateTime, Utc};
use log::{debug, info};
use std::path::PathBuf;

fn path(app: &AppHandle) -> Option<PathBuf> {
    let paths = AppPaths::from_app_handle(app).ok()?;
    Some(paths.cache_dir.join("schedules-kept.json"))
}

/// Writes down that every run due until now has been started.
pub(super) async fn keep_time(app: &AppHandle) {
    let Some(path) = path(app) else { return };
    let now = serde_json::json!(Utc::now()).to_string();
    if let Err(error) = tokio::fs::write(path, now).await {
        debug!("Cannot note the time of the schedules: {error}");
    }
}

/// Marks the automations of the backend that had a run while the app was not there to start it.
/// Comes before the schedules are installed, which moves the time.
pub async fn note_missed_runs(app: &AppHandle, backend_name: &str) {
    let Some(path) = path(app) else { return };
    let Ok(content) = tokio::fs::read(path).await else {
        return;
    };
    let Ok(kept) = serde_json::from_slice::<DateTime<Utc>>(&content) else {
        return;
    };
    let missed = app
        .state::<AutomationsCache>()
        .note_missed_runs(backend_name, kept)
        .await;
    if missed > 0 {
        info!("{missed} automation(s) missed a run since {kept}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::types::{
        automation::{Automation, AutomationArgs, AutomationStatus},
        origin::Origin,
        remotes::OperationType,
    };
    use chrono::{Local, TimeDelta, Timelike};

    fn daily(id: &str, at: DateTime<Local>) -> Automation {
        let args = AutomationArgs {
            source: Origin::Automation,
            src_paths: Vec::new(),
            dst_paths: Vec::new(),
        };
        let mut automation = Automation::new(
            id.into(),
            Some(OperationType::Sync),
            "drive".into(),
            id.into(),
            args,
            "Local",
        );
        let cron = format!("{} {} * * *", at.minute(), at.hour());
        automation.next_run = crate::utils::cron::get_next_run(&cron).ok();
        automation.cron_expression = Some(cron);
        automation
    }

    #[tokio::test]
    async fn a_run_that_came_due_without_the_app_is_noted_until_the_automation_runs() {
        let directory = tempfile::tempdir().unwrap();
        let app = AppHandle::default();
        app.manage(AppPaths {
            config_dir: directory.path().into(),
            cache_dir: directory.path().into(),
            logs_dir: directory.path().into(),
            resource_dir: directory.path().into(),
        });
        app.manage(AutomationsCache::new());
        let cache = app.state::<AutomationsCache>();
        let earlier = Local::now() - TimeDelta::hours(2);
        let mut off = daily("off", earlier);
        off.status = AutomationStatus::Disabled;
        let mut elsewhere = daily("elsewhere", earlier);
        elsewhere.backend_name = "NAS".into();
        let mut with_app = daily("with-app", earlier);
        with_app.auto_start = true;
        let mut often = daily("often", earlier);
        often.cron_expression = Some("* * * * *".into());
        often.next_run = crate::utils::cron::get_next_run("* * * * *").ok();
        for automation in [daily("backup", earlier), off, elsewhere, with_app, often] {
            cache.add_automation(automation).await.unwrap();
        }
        let missed = async || {
            let mut ids: Vec<_> = cache.get_all_automations().await;
            ids.retain(|automation| automation.missed_run.is_some());
            ids.into_iter().map(|a| a.id).collect::<Vec<_>>()
        };

        // The first start ever, and a start with every run done.
        note_missed_runs(&app, "Local").await;
        keep_time(&app).await;
        note_missed_runs(&app, "Local").await;
        assert!(missed().await.is_empty());

        let yesterday = serde_json::json!(Utc::now() - TimeDelta::hours(20)).to_string();
        std::fs::write(path(&app).unwrap(), yesterday).unwrap();
        note_missed_runs(&app, "Local").await;
        assert_eq!(missed().await, ["backup"]);
        let due = cache.get_automation("backup").await.unwrap().missed_run;
        let late = Utc::now() - due.unwrap();
        assert!(late >= TimeDelta::hours(2) && late < TimeDelta::minutes(122));

        cache
            .try_start_automation("backup", "Local", None, true)
            .await
            .unwrap();
        assert!(missed().await.is_empty());
    }
}
