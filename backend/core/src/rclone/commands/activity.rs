use serde::Serialize;

use super::{mount::unmount_remote_on_backend, serve::stop_serve_on_backend};
use crate::{
    context::AppHandle,
    rclone::{
        backend::{BackendManager, types::Backend},
        state::{
            activity::{Activity, Resource},
            remote_refresh::refresh,
        },
    },
    utils::{
        json_helpers::extract_remote_name_from_fs,
        logging::log::log_operation,
        types::{logs::LogLevel, remotes::OperationType},
    },
};

/// The activities of the selected backend. [`ACTIVITY_CHANGED`] names its backend too, so a
/// client can tell a late event of another one.
///
/// [`ACTIVITY_CHANGED`]: crate::utils::types::events::ACTIVITY_CHANGED
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySnapshot {
    pub backend_name: String,
    pub activities: Vec<Activity>,
}

pub async fn get_activities(app: AppHandle) -> Result<ActivitySnapshot, String> {
    let manager = app.state::<BackendManager>();
    let backend_name = manager.get_active_name().await;
    let activities = manager.activities_for(&backend_name).all();
    Ok(ActivitySnapshot {
        backend_name,
        activities,
    })
}

/// Lists the mounts or serves (`operation`) of the selected backend again.
pub async fn refresh_activities(app: AppHandle, operation: OperationType) -> Result<(), String> {
    let backend = app.state::<BackendManager>().get_active().await;
    refresh(&app, &backend, operation).await
}

pub async fn rename_activity_profile(
    app: AppHandle,
    operation: OperationType,
    remote_name: String,
    old_name: String,
    new_name: String,
) -> Result<(), String> {
    let manager = app.state::<BackendManager>();
    let backend = manager.get_active().await;
    let activities = manager.activities_for(&backend.name);
    activities.rename_profile(operation, &remote_name, &old_name, &new_name);
    activities.save_started(&app, &backend).await;
    Ok(())
}

/// Adds to the log of each remote what became of its mounts or serves, `before`, when rclone was
/// asked to end all of them. After an `error`, what is still listed is what failed.
pub(super) fn log_all_ended(
    app: &AppHandle,
    backend_name: &str,
    operation: OperationType,
    before: Vec<Activity>,
    error: Option<&str>,
) {
    let left = app
        .state::<BackendManager>()
        .activities_for(backend_name)
        .running(operation);
    for activity in before {
        let error = error.filter(|_| {
            left.iter().any(|other| {
                other.mount_point() == activity.mount_point()
                    && other.serve_id() == activity.serve_id()
            })
        });
        let (done, failed, what) = match activity.resource {
            Some(Resource::Mount { mount_point, .. }) => ("unmounted", "unmount", mount_point),
            Some(Resource::Serve { id, .. }) => ("stopped serve", "stop serve", id),
            None => continue,
        };
        let (level, message) = if let Some(error) = error {
            (
                LogLevel::Error,
                format!("Failed to {failed} {what}: {error}"),
            )
        } else {
            (LogLevel::Info, format!("Successfully {done} {what}"))
        };
        log_operation(
            app,
            backend_name,
            &activity.remote_name,
            level,
            message,
            None,
        );
    }
}

/// Unmounts a mount or stops a serve. rclone cannot cancel a start, so one under way is waited
/// for first; a start that failed leaves nothing to stop, and a transfer is a job by then.
pub(crate) async fn stop_activity(
    app: &AppHandle,
    backend: &Backend,
    activity: Activity,
) -> Result<(), String> {
    let activities = app.state::<BackendManager>().activities_for(&backend.name);
    let Some(activity) = activities.started(&activity.id).await else {
        return Ok(());
    };
    let remote = extract_remote_name_from_fs(&activity.fs).into_owned();
    match activity.resource {
        Some(Resource::Mount { mount_point, .. }) => {
            unmount_remote_on_backend(app.clone(), backend.clone(), mount_point, remote).await?;
        }
        Some(Resource::Serve { id, .. }) => {
            stop_serve_on_backend(app.clone(), backend.clone(), id, remote).await?;
        }
        None => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rclone::state::{activity::Launch, log::LogCache};

    #[test]
    fn ending_all_mounts_is_in_the_log_of_each_remote() {
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        app.manage(LogCache::new(10));
        let activities = app.state::<BackendManager>().activities_for("NAS");
        for (remote, mount_point) in [("drive", "/mnt/a"), ("box", "/mnt/b")] {
            let fs = format!("{remote}:");
            let starting = Activity::starting(OperationType::Mount, remote, fs, Launch::default());
            activities.start(starting).running(Resource::Mount {
                mount_point: mount_point.to_owned(),
                mounted_on: None,
                mount_type: None,
            });
        }
        let before = activities.running(OperationType::Mount);
        let mut left = before.clone();
        left.retain(|mount| mount.remote_name == "box");
        activities.reconcile(OperationType::Mount, left);

        log_all_ended(&app, "NAS", OperationType::Mount, before, Some("busy"));
        let messages = |remote: &str| -> Vec<String> {
            let log = app.state::<LogCache>().get("NAS", remote);
            log.iter().map(|entry| entry.message.clone()).collect()
        };
        assert_eq!(messages("drive"), ["Successfully unmounted /mnt/a"]);
        assert_eq!(messages("box"), ["Failed to unmount /mnt/b: busy"]);
    }
}
