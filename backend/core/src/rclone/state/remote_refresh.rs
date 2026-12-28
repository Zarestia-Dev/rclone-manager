//! Bringing the activities of a backend in line with what its rclone lists.

use log::warn;
use serde_json::Value;

use super::{
    activity::{Activities, Activity, Resource},
    cache::normalize_mount_path,
};
use crate::{
    context::AppHandle,
    rclone::{
        backend::{BackendManager, types::Backend},
        queries::{list_mounts, list_serves},
    },
    services::{flow::quick_run::commands::get_all_quick_runs, settings::AppSettingsManager},
    utils::types::{
        remotes::{OperationType, RemoteSettings, dest_path, source_paths},
        starter::Starter,
    },
};

/// Reads everything the app shows of a backend. Its remotes are required; mounts and serves may
/// be unavailable there. A list rclone has locked for a start or a stop is left out: the poller
/// reads it afterwards.
pub async fn refresh_all(app: &AppHandle, backend: &Backend) -> Result<(), String> {
    let manager = app.state::<BackendManager>();
    let activities = manager.activities_for(&backend.name);
    activities.attach_current_run(app, backend).await;
    let refresh_unlocked = async |operation| {
        if !activities.is_changing(operation) {
            let _ = refresh(app, backend, operation).await;
        }
    };
    let remotes = manager.remote_cache_for(&backend.name);
    let (remotes, (), ()) = tokio::join!(
        remotes.refresh_remotes_and_configs(app.clone(), backend),
        refresh_unlocked(OperationType::Mount),
        refresh_unlocked(OperationType::Serve),
    );
    remotes
}

pub async fn refresh(
    app: &AppHandle,
    backend: &Backend,
    operation: OperationType,
) -> Result<(), String> {
    let (listed, failed) = match operation {
        OperationType::Mount => (
            list_mounts(app, backend).await,
            "backendErrors.cache.refreshMountsFailed",
        ),
        _ => (
            list_serves(app, backend).await,
            "backendErrors.cache.refreshServesFailed",
        ),
    };
    let listed = listed.map_err(|error| {
        warn!(
            "Failed to list {operation:?} of '{}': {error}",
            backend.name
        );
        crate::localized_error!(failed)
    })?;
    apply_listing(app, backend, operation, listed).await;
    Ok(())
}

/// Takes over a listing of mounts or serves. One the app does not know yet gets what the app
/// wrote down of it (see `started.rs`), else the saved profile or Quick Run it matches; the
/// settings are read only then, not on every poll.
pub async fn apply_listing(
    app: &AppHandle,
    backend: &Backend,
    operation: OperationType,
    mut listed: Vec<Activity>,
) {
    let activities = app.state::<BackendManager>().activities_for(&backend.name);
    describe(app, backend, &activities, operation, &mut listed).await;
    if activities.reconcile(operation, listed) {
        activities.save_started(app, backend).await;
    }
}

/// Adds one mount the backend's rclone started on its own: the Android documents provider
/// creating its VFS.
pub async fn add_listed(app: &AppHandle, backend: &Backend, activity: Activity) {
    let activities = app.state::<BackendManager>().activities_for(&backend.name);
    let mut listed = [activity];
    describe(app, backend, &activities, OperationType::Mount, &mut listed).await;
    let [activity] = listed;
    activities.add(activity);
}

async fn describe(
    app: &AppHandle,
    backend: &Backend,
    activities: &Activities,
    operation: OperationType,
    listed: &mut [Activity],
) {
    let unknown: Vec<&mut Activity> = listed
        .iter_mut()
        .filter(|new| new.launch.starter.is_none() && !activities.knows(new))
        .filter_map(|new| (!activities.restore(new)).then_some(new))
        .collect();
    if unknown.is_empty() || !is_active(app, backend).await {
        return;
    }
    let saved = saved_starters(app, operation);
    for activity in unknown {
        activity.launch.starter = guess_starter(&saved, activity);
    }
}

/// Saved profiles and Quick Runs only belong to the selected backend: its settings are the ones
/// loaded.
async fn is_active(app: &AppHandle, backend: &Backend) -> bool {
    app.state::<BackendManager>().get_active_name().await == backend.name
}

/// The saved profiles and Quick Runs of `operation`, each with its rclone options: the profiles
/// by remote and name, then the Quick Runs by name, so the same one is guessed every time.
fn saved_starters(app: &AppHandle, operation: OperationType) -> Vec<(Starter, Value)> {
    let manager = app.state::<AppSettingsManager>();
    let mut remotes: Vec<_> = RemoteSettings::load_all(&manager).into_iter().collect();
    remotes.sort_by(|(a, _), (b, _)| a.cmp(b));
    let mut saved = Vec::new();
    for (_, remote) in remotes {
        let profiles = match operation {
            OperationType::Mount => remote.mount_configs,
            _ => remote.serve_configs,
        };
        let mut profiles: Vec<_> = profiles.into_iter().flatten().collect();
        profiles.sort_by(|(a, _), (b, _)| a.cmp(b));
        for (name, profile) in profiles {
            saved.push((Starter::profile(name), profile.rclone));
        }
    }
    let quick_runs = get_all_quick_runs(&manager).unwrap_or_default();
    for run in quick_runs
        .into_iter()
        .filter(|run| run.operation_type == operation)
    {
        let rclone = run.config.get("rclone").cloned().unwrap_or_default();
        saved.push((Starter::quick_run(run.id, run.name, None), rclone));
    }
    saved
}

fn same_source(rclone: &Value, fs: &str) -> bool {
    source_paths(rclone)
        .first()
        .is_some_and(|source| source.trim_end_matches('/') == fs.trim_end_matches('/'))
}

/// What started a mount or serve the app does not remember starting: one from before the app
/// connected to this rclone, or from outside the app. A mount is the saved profile or Quick Run
/// with the same source and mount point; a serve the one with the same source, type and address.
fn guess_starter(saved: &[(Starter, Value)], activity: &Activity) -> Option<Starter> {
    // One address is sent as a string, several as a list.
    fn addresses(value: Option<&Value>) -> Vec<&str> {
        match value {
            Some(Value::String(address)) => vec![address.as_str()],
            Some(Value::Array(list)) => list.iter().filter_map(Value::as_str).collect(),
            _ => vec![],
        }
    }
    let resource = activity.resource.as_ref()?;
    // Two that match start the same mount or serve, of which only one can run.
    saved
        .iter()
        .find(|(_, rclone)| {
            same_source(rclone, &activity.fs)
                && match resource {
                    Resource::Mount { mount_point, .. } => dest_path(rclone).is_some_and(|dest| {
                        normalize_mount_path(&dest) == normalize_mount_path(mount_point)
                    }),
                    Resource::Serve { params, .. } => {
                        rclone.get("type") == params.get("type")
                            && addresses(rclone.get("addr")) == addresses(params.get("addr"))
                    }
                }
        })
        .map(|(starter, _)| starter.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rclone::{
        queries::{parse_mounts, parse_serves},
        state::activity::Launch,
    };
    use serde_json::json;

    fn mount(fs: &str, point: &str) -> Activity {
        let resource = Resource::Mount {
            mount_point: point.into(),
            mounted_on: None,
            mount_type: None,
        };
        Activity::listed(fs, resource, Launch::default())
    }

    #[tokio::test]
    async fn failed_remote_config_fetch_is_not_reported_as_a_successful_refresh() {
        // No RcloneState/client is registered, so config loading must fail
        // before opening any network connection.
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        let error = refresh_all(&app, &Backend::new_remote("offline", "127.0.0.1", 0))
            .await
            .unwrap_err();
        assert!(error.contains("backendErrors.cache.fetchConfigFailed"));
    }

    #[tokio::test]
    async fn a_mount_reported_twice_is_listed_once_and_not_guessed_for_an_inactive_backend() {
        // The app has no settings here, so reading them for a guess would panic.
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        let backend = Backend::new_remote("NAS", "127.0.0.1", 0);
        for point in ["/mnt/a", "/mnt/b", "/mnt/a/"] {
            add_listed(&app, &backend, mount("drive:", point)).await;
        }
        let activities = app.state::<BackendManager>().activities_for("NAS");
        assert_eq!(activities.all().len(), 2);
        apply_listing(
            &app,
            &backend,
            OperationType::Mount,
            vec![mount("drive:", "/mnt/a")],
        )
        .await;
        let all = activities.all();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].launch, Launch::default());
    }

    #[test]
    fn a_mount_list_is_read_with_its_times_and_without_broken_entries() {
        let list = json!({"mountPoints": [
            {"Fs": "drive:", "MountPoint": "/a", "MountedOn": "2026-11-19T10:00:00.5+01:00"},
            {"Fs": "drive:", "MountPoint": "/b", "MountedOn": "yesterday"},
            {"Fs": "drive:"},
        ]});
        let times: Vec<_> = parse_mounts(&list)
            .into_iter()
            .map(|mount| match mount.resource {
                Some(Resource::Mount { mounted_on, .. }) => mounted_on.map(|t| t.to_rfc3339()),
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(times, [Some("2026-11-19T09:00:00.500+00:00".into()), None]);
    }

    #[test]
    fn a_mount_gets_the_saved_entry_with_its_source_and_mount_point() {
        let saved = [
            (
                Starter::profile("Photos"),
                json!({"fs": "dropbox:photos", "mountPoint": "U:"}),
            ),
            (
                Starter::profile("Default"),
                json!({"fs": "dropbox:", "mountPoint": "U:/"}),
            ),
            (
                Starter::quick_run("qr-1", "Same", None),
                json!({"fs": "dropbox:/", "mountPoint": "U:\\"}),
            ),
        ];
        // The first of the two that match, whatever separator the paths end in.
        assert_eq!(
            guess_starter(&saved, &mount("dropbox:", "U:")),
            Some(Starter::profile("Default"))
        );
        assert_eq!(
            guess_starter(&saved, &mount("dropbox:photos", "U:")),
            Some(Starter::profile("Photos"))
        );
        for (fs, point) in [
            ("dropbox:", "V:"),
            ("drive:", "U:"),
            ("dropbox:other", "U:"),
        ] {
            assert_eq!(guess_starter(&saved, &mount(fs, point)), None);
        }
    }

    #[test]
    fn a_serve_gets_the_saved_entry_with_its_source_type_and_address() {
        let saved = [
            (
                Starter::profile("Web"),
                json!({"fs": "drive:", "type": "http", "addr": ["localhost:8080"]}),
            ),
            (
                Starter::profile("Dav"),
                json!({"fs": "drive:", "type": "webdav", "addr": "localhost:8080"}),
            ),
            (
                Starter::profile("Default address"),
                json!({"fs": "drive:", "type": "ftp"}),
            ),
        ];
        let serve = |params: Value| {
            let response = json!({"list": [{"id": "id", "addr": "[::]:8080", "params": params}]});
            parse_serves(&response).remove(0)
        };
        assert_eq!(
            guess_starter(
                &saved,
                &serve(json!({"fs": "drive:", "type": "http", "addr": "localhost:8080"}))
            ),
            Some(Starter::profile("Web"))
        );
        assert_eq!(
            guess_starter(
                &saved,
                &serve(json!({"fs": "drive:", "type": "webdav", "addr": ["localhost:8080"]}))
            ),
            Some(Starter::profile("Dav"))
        );
        assert_eq!(
            guess_starter(&saved, &serve(json!({"fs": "drive:", "type": "ftp"}))),
            Some(Starter::profile("Default address"))
        );
        for params in [
            json!({"fs": "drive:", "type": "http", "addr": "localhost:9090"}),
            json!({"fs": "drive:", "type": "ftp", "addr": "localhost:2121"}),
            json!({"fs": "box:", "type": "http", "addr": "localhost:8080"}),
            json!({"type": "http"}),
        ] {
            assert_eq!(guess_starter(&saved, &serve(params)), None);
        }
    }
}
