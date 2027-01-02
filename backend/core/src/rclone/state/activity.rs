//! The mounts and serves of a backend, and every operation that is being started on it.
//!
//! A transfer is listed here only until rclone has given it a job id; from then on the job
//! cache holds its state.

use std::sync::Arc;

use chrono::{DateTime, Utc};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{cache::normalize_mount_path, started::StartedState};
use crate::utils::json_helpers::{extract_remote_name_from_fs, normalize_remote_name};
use crate::utils::types::{
    events::ACTIVITY_CHANGED,
    origin::Origin,
    remotes::OperationType,
    starter::{self, Starter},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ActivityState {
    Starting,
    Running,
    Stopping,
}

/// What rclone runs for a mount or a serve.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Resource {
    Mount {
        mount_point: String,
        mounted_on: Option<DateTime<Utc>>,
        /// rclone does not report it: known only for a mount the app started with a chosen type.
        mount_type: Option<String>,
    },
    Serve {
        id: String,
        addr: String,
        params: Value,
    },
}

impl Resource {
    #[must_use]
    pub fn operation(&self) -> OperationType {
        match self {
            Self::Mount { .. } => OperationType::Mount,
            Self::Serve { .. } => OperationType::Serve,
        }
    }

    fn is_same(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Mount { mount_point: a, .. }, Self::Mount { mount_point: b, .. }) => {
                normalize_mount_path(a) == normalize_mount_path(b)
            }
            (Self::Serve { id: a, .. }, Self::Serve { id: b, .. }) => a == b,
            _ => false,
        }
    }

    /// Takes over what rclone reports, keeping the mount type it does not know.
    fn refresh(&mut self, listed: Self) {
        let known_type = match self {
            Self::Mount { mount_type, .. } => mount_type.take(),
            Self::Serve { .. } => None,
        };
        *self = listed;
        if let Self::Mount { mount_type, .. } = self
            && known_type.is_some()
        {
            *mount_type = known_type;
        }
    }
}

/// Who asked for an operation.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Launch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starter: Option<Starter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<Origin>,
    /// The alias is the name in the files written up to 0.3.9.
    #[serde(default, alias = "execute_id", skip_serializing_if = "Option::is_none")]
    pub execute_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    /// Its own id: the nodes of one workflow run share their `execute_id`.
    pub id: String,
    pub operation: OperationType,
    pub state: ActivityState,
    /// The remote whose profile it runs; a transfer may read from another one.
    pub remote_name: String,
    /// The first path it reads from (`remote:path`).
    pub fs: String,
    #[serde(flatten)]
    pub launch: Launch,
    /// None while a transfer or a serve is starting.
    pub resource: Option<Resource>,
}

impl Activity {
    #[must_use]
    pub fn starting(
        operation: OperationType,
        remote_name: &str,
        fs: impl Into<String>,
        launch: Launch,
    ) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            operation,
            state: ActivityState::Starting,
            remote_name: normalize_remote_name(remote_name).into_owned(),
            fs: fs.into(),
            launch,
            resource: None,
        }
    }

    /// A mount or serve rclone lists.
    #[must_use]
    pub fn listed(fs: impl Into<String>, resource: Resource, launch: Launch) -> Self {
        let fs = fs.into();
        let remote_name = extract_remote_name_from_fs(&fs).into_owned();
        Self {
            state: ActivityState::Running,
            resource: Some(resource.clone()),
            ..Self::starting(resource.operation(), &remote_name, fs, launch)
        }
    }

    #[must_use]
    pub fn mount_point(&self) -> Option<&str> {
        match &self.resource {
            Some(Resource::Mount { mount_point, .. }) => Some(mount_point),
            _ => None,
        }
    }

    #[must_use]
    pub fn serve_id(&self) -> Option<&str> {
        match &self.resource {
            Some(Resource::Serve { id, .. }) => Some(id),
            _ => None,
        }
    }

    #[must_use]
    pub fn is_profile(&self, remote: &str, profile: &str) -> bool {
        self.remote_name == normalize_remote_name(remote)
            && starter::profile_name(self.launch.starter.as_ref()) == Some(profile)
    }

    /// Whether both run the same profile, Quick Run or workflow node. One without a starter is like
    /// no other.
    fn runs_same_work(&self, other: &Self) -> bool {
        self.operation == other.operation
            && self.remote_name == other.remote_name
            && matches!(
                (&self.launch.starter, &other.launch.starter),
                (Some(a), Some(b)) if a.is_same_work(b)
            )
    }
}

/// Payload of [`ACTIVITY_CHANGED`]: the activity after the change, or none once it is gone.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityChange {
    pub backend_name: String,
    pub id: String,
    pub activity: Option<Activity>,
}

#[derive(Debug)]
pub struct Activities {
    backend_name: String,
    list: Mutex<Vec<Activity>>,
    changed: tokio::sync::Notify,
    /// What the app wrote down about the mounts and serves of this backend's rclone process.
    pub(super) started: Mutex<StartedState>,
}

impl Activities {
    #[must_use]
    pub fn new(backend_name: impl Into<String>) -> Self {
        Self {
            backend_name: backend_name.into(),
            list: Mutex::default(),
            changed: tokio::sync::Notify::new(),
            started: Mutex::default(),
        }
    }

    #[must_use]
    pub fn all(&self) -> Vec<Activity> {
        self.list.lock().clone()
    }

    #[must_use]
    pub fn find(&self, matches: impl Fn(&Activity) -> bool) -> Option<Activity> {
        self.list.lock().iter().find(|a| matches(a)).cloned()
    }

    /// The first of [`Self::running`] that matches.
    #[must_use]
    pub fn find_running(
        &self,
        operation: OperationType,
        matches: impl Fn(&Activity) -> bool,
    ) -> Option<Activity> {
        self.find(|a| a.operation == operation && a.state != ActivityState::Starting && matches(a))
    }

    /// The mounts or serves (`operation`) rclone runs, one that is stopping included.
    #[must_use]
    pub fn running(&self, operation: OperationType) -> Vec<Activity> {
        self.list
            .lock()
            .iter()
            .filter(|a| a.operation == operation && a.state != ActivityState::Starting)
            .cloned()
            .collect()
    }

    /// Whether a mount or serve (`operation`) is starting or stopping. rclone holds the lock of
    /// its list meanwhile, so asking for the list waits until that is over.
    #[must_use]
    pub fn is_changing(&self, operation: OperationType) -> bool {
        self.list
            .lock()
            .iter()
            .any(|a| a.operation == operation && a.state != ActivityState::Running)
    }

    /// Lists an operation as starting until the guard is dropped or told what is running, so a
    /// start that fails, or whose task is cancelled, never stays listed.
    pub fn start(self: &Arc<Self>, activity: Activity) -> StartingGuard {
        let id = activity.id.clone();
        self.change(|list| list.push(activity));
        StartingGuard {
            activities: self.clone(),
            id,
            settled: false,
        }
    }

    /// Like [`Self::start`], or None while the same profile, Quick Run or workflow node is already
    /// starting the operation.
    pub fn start_once(self: &Arc<Self>, activity: Activity) -> Option<StartingGuard> {
        let id = activity.id.clone();
        let started = self.change(|list| {
            let starting = list
                .iter()
                .any(|a| a.state == ActivityState::Starting && a.runs_same_work(&activity));
            if !starting {
                list.push(activity);
            }
        });
        started.then(|| StartingGuard {
            activities: self.clone(),
            id,
            settled: false,
        })
    }

    /// The running mount or serve of the same profile, Quick Run or workflow node, which has
    /// nothing left to start.
    #[must_use]
    pub fn running_same_work(&self, activity: &Activity) -> Option<Activity> {
        self.find(|a| a.state == ActivityState::Running && a.runs_same_work(activity))
    }

    /// Waits until the activity is no longer starting. None when it is gone: the start failed, or
    /// a transfer became a job.
    pub async fn started(&self, id: &str) -> Option<Activity> {
        loop {
            // Created before the look at the list, so a change in between still wakes it.
            let changed = self.changed.notified();
            let activity = self.find(|a| a.id == id)?;
            if activity.state != ActivityState::Starting {
                return Some(activity);
            }
            changed.await;
        }
    }

    /// Marks a mount or serve as stopping. Dropping the guard marks it running again; when it
    /// did stop, the listing that follows has removed it by then.
    pub fn stop(self: &Arc<Self>, id: &str) -> StoppingGuard {
        self.set_state(id, ActivityState::Stopping);
        StoppingGuard {
            activities: self.clone(),
            id: id.to_owned(),
        }
    }

    /// Makes the running mounts or serves (`operation`) the ones rclone lists. What is known of
    /// one that was listed before is kept. Returns whether anything changed.
    pub fn reconcile(&self, operation: OperationType, listed: Vec<Activity>) -> bool {
        self.change(|list| {
            list.retain(|known| {
                known.operation != operation
                    || known.state == ActivityState::Starting
                    || listed.iter().any(|new| same_resource(known, new))
            });
            for new in listed {
                if let Some(known) = list.iter_mut().find(|known| same_resource(known, &new)) {
                    if let (Some(known), Some(new)) = (&mut known.resource, new.resource) {
                        known.refresh(new);
                    }
                } else {
                    list.push(new);
                }
            }
        })
    }

    /// Whether this mount or serve is listed already.
    #[must_use]
    pub fn knows(&self, activity: &Activity) -> bool {
        self.list.lock().iter().any(|a| same_resource(a, activity))
    }

    /// Adds one running mount or serve, unless it is listed already.
    pub fn add(&self, activity: Activity) {
        self.change(|list| {
            if !list.iter().any(|known| same_resource(known, &activity)) {
                list.push(activity);
            }
        });
    }

    /// Follows the rename of a saved profile.
    pub fn rename_profile(&self, operation: OperationType, remote: &str, old: &str, new: &str) {
        self.change(|list| {
            for activity in list
                .iter_mut()
                .filter(|a| a.operation == operation && a.is_profile(remote, old))
            {
                activity.launch.starter = Some(Starter::profile(new));
            }
        });
    }

    fn set_state(&self, id: &str, state: ActivityState) {
        self.change(|list| {
            if let Some(activity) = list.iter_mut().find(|a| a.id == id) {
                activity.state = state;
            }
        });
    }

    /// The only way the list changes: every activity that differs afterwards is announced. The
    /// events go out under the lock, so they arrive in the order of the changes.
    fn change(&self, edit: impl FnOnce(&mut Vec<Activity>)) -> bool {
        let mut list = self.list.lock();
        let before = list.clone();
        edit(&mut list);
        let gone = before
            .iter()
            .filter(|old| !list.iter().any(|new| new.id == old.id))
            .map(|old| (old.id.clone(), None));
        let changed = list
            .iter()
            .filter(|new| !before.contains(new))
            .map(|new| (new.id.clone(), Some(new.clone())));
        let mut any = false;
        for (id, activity) in gone.chain(changed) {
            any = true;
            crate::services::bridge::emit(
                ACTIVITY_CHANGED,
                ActivityChange {
                    backend_name: self.backend_name.clone(),
                    id,
                    activity,
                },
            );
        }
        if any {
            self.changed.notify_waiters();
        }
        any
    }
}

fn same_resource(a: &Activity, b: &Activity) -> bool {
    matches!((&a.resource, &b.resource), (Some(a), Some(b)) if a.is_same(b))
}

#[must_use = "dropping the guard ends the start"]
pub struct StartingGuard {
    activities: Arc<Activities>,
    id: String,
    settled: bool,
}

impl StartingGuard {
    /// The mount or serve runs. A listing may have found it already under a mount point or id
    /// that was not known at the start; that entry is this one.
    pub fn running(mut self, resource: Resource) {
        self.settled = true;
        self.activities.change(|list| {
            list.retain(|a| {
                a.id == self.id || !a.resource.as_ref().is_some_and(|r| r.is_same(&resource))
            });
            if let Some(activity) = list.iter_mut().find(|a| a.id == self.id) {
                activity.state = ActivityState::Running;
                activity.resource = Some(resource);
            }
        });
    }
}

impl Drop for StartingGuard {
    fn drop(&mut self) {
        if !self.settled {
            self.activities
                .change(|list| list.retain(|a| a.id != self.id));
        }
    }
}

#[must_use = "dropping the guard ends the stop"]
pub struct StoppingGuard {
    activities: Arc<Activities>,
    id: String,
}

impl Drop for StoppingGuard {
    fn drop(&mut self) {
        self.activities.set_state(&self.id, ActivityState::Running);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn waiting_for_a_start_ends_with_what_runs_or_with_nothing() {
        let activities = Arc::new(Activities::new("NAS"));
        let begin = || {
            let activity =
                Activity::starting(OperationType::Serve, "drive", "drive:", Launch::default());
            let id = activity.id.clone();
            let guard = activities.start(activity);
            let waiting = activities.clone();
            let task = crate::utils::spawn(async move { waiting.started(&id).await });
            (guard, task)
        };

        let (guard, task) = begin();
        tokio::task::yield_now().await;
        assert!(!task.is_finished());
        guard.running(Resource::Serve {
            id: "http-1".into(),
            addr: "127.0.0.1:8080".into(),
            params: Value::Null,
        });
        assert_eq!(task.await.unwrap().unwrap().serve_id(), Some("http-1"));

        let (guard, task) = begin();
        tokio::task::yield_now().await;
        drop(guard);
        assert_eq!(task.await.unwrap(), None);
    }
    use serde_json::json;

    fn mount(point: &str) -> Resource {
        Resource::Mount {
            mount_point: point.into(),
            mounted_on: None,
            mount_type: None,
        }
    }

    fn by_profile(name: &str) -> Launch {
        Launch {
            starter: Some(Starter::profile(name)),
            ..Launch::default()
        }
    }

    fn listed(fs: &str, point: &str) -> Activity {
        Activity::listed(fs, mount(point), Launch::default())
    }

    #[test]
    fn a_profile_starts_an_operation_once_at_a_time() {
        let activities = Arc::new(Activities::new("Local"));
        let start = |operation, profile| {
            activities.start_once(Activity::starting(
                operation,
                "drive",
                "drive:",
                by_profile(profile),
            ))
        };
        let first = start(OperationType::Sync, "daily").unwrap();
        assert!(start(OperationType::Sync, "daily").is_none());
        assert!(start(OperationType::Sync, "weekly").is_some());
        assert!(start(OperationType::Copy, "daily").is_some());
        let unnamed = || {
            let launch = Launch::default();
            let activity = Activity::starting(OperationType::Sync, "drive", "drive:", launch);
            activities.start_once(activity)
        };
        let _without_a_profile = unnamed().unwrap();
        assert!(unnamed().is_some());
        drop(first);
        assert!(start(OperationType::Sync, "daily").is_some());
    }

    #[test]
    fn a_start_is_listed_at_once_and_leaves_nothing_behind_when_it_fails() {
        let activities = Arc::new(Activities::new("Local"));
        let guard = activities.start(Activity::starting(
            OperationType::Serve,
            "drive",
            "drive:",
            by_profile("share"),
        ));
        assert_eq!(activities.all()[0].state, ActivityState::Starting);
        // A listing that does not know it yet must not remove it.
        activities.reconcile(OperationType::Serve, vec![]);
        assert_eq!(activities.all().len(), 1);
        drop(guard);
        assert!(activities.all().is_empty());
    }

    #[test]
    fn a_mount_found_by_a_listing_during_its_start_is_not_listed_twice() {
        let activities = Arc::new(Activities::new("Local"));
        let guard = activities.start(Activity::starting(
            OperationType::Mount,
            "drive",
            "drive:",
            by_profile("daily"),
        ));
        // The drive letter was rclone's choice, so the listing cannot be matched to the start.
        activities.reconcile(OperationType::Mount, vec![listed("drive:", "W:")]);
        assert_eq!(activities.all().len(), 2);
        guard.running(mount("W:"));

        let all = activities.all();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].state, ActivityState::Running);
        assert_eq!(all[0].launch, by_profile("daily"));
    }

    #[test]
    fn a_listing_keeps_what_rclone_does_not_know() {
        let activities = Arc::new(Activities::new("Local"));
        activities
            .start(Activity::starting(
                OperationType::Mount,
                "drive",
                "drive:",
                by_profile("daily"),
            ))
            .running(Resource::Mount {
                mount_point: "/mnt/a".into(),
                mounted_on: None,
                mount_type: Some("mount2".into()),
            });
        let now = Utc::now();
        let from_rclone = Activity::listed(
            "drive:",
            Resource::Mount {
                mount_point: "/mnt/a/".into(),
                mounted_on: Some(now),
                mount_type: None,
            },
            Launch::default(),
        );
        assert!(activities.reconcile(OperationType::Mount, vec![from_rclone.clone()]));
        assert!(!activities.reconcile(OperationType::Mount, vec![from_rclone]));

        let all = activities.all();
        assert_eq!(all[0].launch, by_profile("daily"));
        assert_eq!(
            all[0].resource,
            Some(Resource::Mount {
                mount_point: "/mnt/a/".into(),
                mounted_on: Some(now),
                mount_type: Some("mount2".into()),
            })
        );
        // A listing of serves says nothing about mounts.
        activities.reconcile(OperationType::Serve, vec![]);
        assert_eq!(activities.all().len(), 1);
    }

    #[test]
    fn a_failed_stop_is_running_again_and_a_finished_one_is_gone() {
        let activities = Arc::new(Activities::new("Local"));
        let known = listed("drive:", "/mnt/a");
        activities.reconcile(OperationType::Mount, vec![known.clone()]);
        let id = activities.all()[0].id.clone();

        let stop = activities.stop(&id);
        activities.reconcile(OperationType::Mount, vec![known]);
        assert_eq!(activities.all()[0].state, ActivityState::Stopping);
        drop(stop);
        assert_eq!(activities.all()[0].state, ActivityState::Running);

        let stop = activities.stop(&id);
        activities.reconcile(OperationType::Mount, vec![]);
        drop(stop);
        assert!(activities.all().is_empty());
    }

    #[test]
    fn a_profile_rename_is_scoped_to_its_remote_operation_and_starter() {
        let activities = Activities::new("Local");
        let quick_run = Launch {
            starter: Some(Starter::quick_run("qr-1", "old", None)),
            ..Launch::default()
        };
        activities.reconcile(
            OperationType::Mount,
            vec![
                Activity::listed("gdrive:", mount("/1"), by_profile("old")),
                Activity::listed("gdrive2:", mount("/2"), by_profile("old")),
                Activity::listed("gdrive:", mount("/quick"), quick_run.clone()),
            ],
        );
        activities.rename_profile(OperationType::Serve, "gdrive", "old", "new");
        assert!(activities.find(|a| a.is_profile("gdrive", "new")).is_none());

        activities.rename_profile(OperationType::Mount, "gdrive", "old", "new");
        let all = activities.all();
        assert_eq!(all[0].launch, by_profile("new"));
        assert_eq!(all[1].launch, by_profile("old"));
        assert_eq!(all[2].launch, quick_run);
    }

    #[test]
    fn the_wire_format_is_flat_and_camel_case() {
        let mut activity = Activity::listed("drive:", mount("/mnt/a"), by_profile("daily"));
        activity.id = "a-1".into();
        assert_eq!(
            serde_json::to_value(activity).unwrap(),
            json!({
                "id": "a-1",
                "operation": "mount",
                "state": "running",
                "remoteName": "drive",
                "fs": "drive:",
                "starter": { "kind": "profile", "name": "daily" },
                "resource": {
                    "kind": "mount",
                    "mountPoint": "/mnt/a",
                    "mountedOn": null,
                    "mountType": null,
                },
            })
        );
    }
}
