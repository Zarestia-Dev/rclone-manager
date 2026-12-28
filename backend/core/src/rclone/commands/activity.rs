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
    utils::{json_helpers::extract_remote_name_from_fs, types::remotes::OperationType},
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
