//! What started the mounts and serves of a remote rclone, kept across restarts of the app.
//!
//! A serve takes no marker of ours (`serve/start` refuses any extra parameter) and a mount's
//! listing carries none, so after the app restarts the only way to tell what started them is
//! what the app wrote down. rclone numbers its serves and mounts per process: the record
//! counts only while `job/list` still reports the same `executeId` it was written under.
//! It holds names and ids of what started the work and the path a mount shows, never options,
//! passwords or tokens.

use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use log::{debug, warn};
use serde::{Deserialize, Serialize};

use super::{
    activity::{Activities, Activity, Launch, Resource},
    cache::normalize_mount_path,
};
use crate::context::AppHandle;
use crate::rclone::backend::{routing_transport::RoutingTransport, types::Backend};
use crate::rclone::endpoints::job;
use crate::services::paths::AppPaths;
use crate::utils::json_helpers::extract_remote_name_from_fs;

/// What the app knows about the mounts and serves of one rclone process.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
pub struct StartedWork {
    /// rclone's `executeId` of the process the entries belong to.
    pub run: String,
    pub mounts: Vec<MountEntry>,
    pub serves: Vec<ServeEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MountEntry {
    pub mount_point: String,
    pub mounted_on: Option<DateTime<Utc>>,
    #[serde(flatten)]
    pub launch: Launch,
    pub mount_type: Option<String>,
    /// The path as the app gave it: for an alias or a local remote rclone lists what is behind it.
    /// Left out when it holds inline options.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fs: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ServeEntry {
    pub id: String,
    #[serde(flatten)]
    pub launch: Launch,
}

/// The state of [`Activities`] that belongs here.
#[derive(Debug, Default)]
pub struct StartedState {
    /// The rclone process the cache last saw.
    run: Option<String>,
    /// The record of that process, when the app wrote one.
    restored: Option<StartedWork>,
}

impl StartedWork {
    fn of(run: &str, activities: &[Activity]) -> Self {
        let mut work = Self {
            run: run.to_owned(),
            ..Self::default()
        };
        for activity in activities {
            if activity.launch == Launch::default() {
                continue;
            }
            let launch = activity.launch.clone();
            match &activity.resource {
                Some(Resource::Mount {
                    mount_point,
                    mounted_on,
                    mount_type,
                }) => work.mounts.push(MountEntry {
                    mount_point: mount_point.clone(),
                    mounted_on: *mounted_on,
                    launch,
                    mount_type: mount_type.clone(),
                    fs: (!activity.fs.contains(',')).then(|| activity.fs.clone()),
                }),
                Some(Resource::Serve { id, .. }) => work.serves.push(ServeEntry {
                    id: id.clone(),
                    launch,
                }),
                None => {}
            }
        }
        work
    }

    /// Gives a listed mount or serve what the record knows of it. A mount is the recorded one
    /// when it has the same point and was mounted at the same time. Returns whether it is.
    fn describe(&self, activity: &mut Activity) -> bool {
        let launch = match &mut activity.resource {
            Some(Resource::Mount {
                mount_point,
                mounted_on,
                mount_type,
            }) => {
                let point = normalize_mount_path(mount_point);
                self.mounts
                    .iter()
                    .find(|entry| {
                        normalize_mount_path(&entry.mount_point) == point
                            && (entry.mounted_on.is_none()
                                || mounted_on.is_none()
                                || entry.mounted_on == *mounted_on)
                    })
                    .map(|entry| {
                        mount_type.clone_from(&entry.mount_type);
                        if let Some(fs) = &entry.fs {
                            activity.remote_name = extract_remote_name_from_fs(fs).into_owned();
                            activity.fs.clone_from(fs);
                        }
                        &entry.launch
                    })
            }
            Some(Resource::Serve { id, .. }) => self
                .serves
                .iter()
                .find(|entry| entry.id == *id)
                .map(|entry| &entry.launch),
            None => None,
        };
        let Some(launch) = launch else {
            return false;
        };
        activity.launch.clone_from(launch);
        true
    }
}

fn record_path(app: &AppHandle, backend: &Backend) -> Result<PathBuf, String> {
    // A name is any text, so it is encoded: no path separators, and a `.json` ending to stay a file.
    let file = format!("{}.json", urlencoding::encode(&backend.name));
    Ok(AppPaths::from_app_handle(app)?
        .cache_dir
        .join("started")
        .join(file))
}

async fn read_record(path: &Path) -> Option<StartedWork> {
    serde_json::from_slice(&tokio::fs::read(path).await.ok()?).ok()
}

async fn write_record(path: &Path, work: &StartedWork) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    tokio::fs::write(path, serde_json::to_vec(work)?).await
}

impl Activities {
    /// Tells the cache which rclone process the backend runs now (`executeId` of `job/list`). A
    /// process the cache has not seen yet brings the record of the app, if it was written for
    /// that same process. Only a backend that outlives the app has one: the local rclone ends
    /// with it.
    pub async fn attach_run(&self, app: &AppHandle, backend: &Backend, run: &str) {
        if backend.is_local || self.started.lock().run.as_deref() == Some(run) {
            return;
        }
        let record = match record_path(app, backend) {
            Ok(path) => read_record(&path).await,
            Err(error) => {
                debug!("No record of '{}' to read: {error}", backend.name);
                None
            }
        };
        let restored = record.filter(|work| work.run == run);
        let mut started = self.started.lock();
        started.run = Some(run.to_owned());
        started.restored = restored;
    }

    /// Asks the backend which rclone process it runs and attaches its record, as the poller does
    /// with each poll. The first listing of mounts and serves comes before the first poll, and
    /// whatever it finds is known to the cache from then on, so the record has to be there first.
    pub async fn attach_current_run(&self, app: &AppHandle, backend: &Backend) {
        if backend.is_local {
            return;
        }
        let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
        match transport.rpc(job::LIST, None).await {
            Ok(list) => {
                if let Some(run) = list["executeId"].as_str() {
                    self.attach_run(app, backend, run).await;
                }
            }
            Err(error) => debug!("Cannot tell which rclone '{}' runs: {error}", backend.name),
        }
    }

    /// Gives a mount or serve that is new to the app what the record knows of it.
    pub(super) fn restore(&self, activity: &mut Activity) -> bool {
        self.started
            .lock()
            .restored
            .as_ref()
            .is_some_and(|work| work.describe(activity))
    }

    /// Writes down what the cache now knows of its mounts and serves, for the process it last
    /// saw. Called when they changed.
    pub(crate) async fn save_started(&self, app: &AppHandle, backend: &Backend) {
        let Some(run) = self.started.lock().run.clone() else {
            return;
        };
        let Ok(path) = record_path(app, backend) else {
            return;
        };
        let work = StartedWork::of(&run, &self.all());
        if let Err(error) = write_record(&path, &work).await {
            warn!(
                "Could not write what started the work of '{}': {error}",
                backend.name
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::types::{origin::Origin, starter::Starter};
    use serde_json::json;

    fn mount(point: &str, mounted_on: Option<&str>, launch: Launch) -> Activity {
        let resource = Resource::Mount {
            mount_point: point.into(),
            mounted_on: mounted_on.map(|time| time.parse().unwrap()),
            mount_type: launch.starter.as_ref().map(|_| "mount2".into()),
        };
        Activity::listed("drive:", resource, launch)
    }

    fn serve(id: &str, launch: Launch) -> Activity {
        let resource = Resource::Serve {
            id: id.into(),
            addr: "127.0.0.1:8080".into(),
            params: json!({"fs": ":sftp,pass=secret:", "pass": "secret"}),
        };
        Activity::listed(":sftp,pass=secret:", resource, launch)
    }

    fn by(starter: Starter) -> Launch {
        Launch {
            starter: Some(starter),
            origin: Some(Origin::Dashboard),
            execute_id: Some("run-1".into()),
        }
    }

    #[test]
    fn the_record_holds_what_started_the_work_and_no_options() {
        let work = StartedWork::of(
            "rclone-run",
            &[
                mount("/mnt/a", None, by(Starter::profile("daily"))),
                mount("/mnt/b", None, Launch::default()),
                serve("http-1a2b", by(Starter::profile("share"))),
                serve("http-2", Launch::default()),
            ],
        );

        // Only what the app knows something of is kept.
        assert_eq!(work.mounts.len(), 1);
        assert_eq!(work.serves.len(), 1);
        let text = serde_json::to_string(&work).unwrap();
        assert!(!text.contains("secret"), "{text}");
        assert_eq!(serde_json::from_str::<StartedWork>(&text).unwrap(), work);
    }

    #[test]
    fn a_listed_mount_gets_its_entry_when_point_and_time_agree() {
        let time = Some("2026-12-13T10:00:00Z");
        let launch = by(Starter::profile("daily"));
        let work = StartedWork::of("run", &[mount("/mnt/a", time, launch.clone())]);

        let mut listed = mount("/mnt/a/", time, Launch::default());
        assert!(work.describe(&mut listed));
        assert_eq!(listed.launch, launch);
        assert!(matches!(
            listed.resource,
            Some(Resource::Mount { mount_type: Some(kind), .. }) if kind == "mount2"
        ));

        // Another mount at the same point, made later by someone else, is not that one.
        let later = Some("2026-12-13T11:00:00Z");
        let mut remounted = mount("/mnt/a", later, Launch::default());
        assert!(!work.describe(&mut remounted));
        assert_eq!(remounted.launch, Launch::default());
        assert!(!work.describe(&mut mount("/mnt/other", None, Launch::default())));
    }

    #[test]
    fn a_mount_of_an_alias_keeps_its_remote() {
        let launch = by(Starter::profile("daily"));
        let mounted = |fs: &str, launch| {
            Activity::listed(
                fs,
                mount("/mnt/a", None, Launch::default()).resource.unwrap(),
                launch,
            )
        };
        let restored = |fs: &str| {
            let work = StartedWork::of("run", &[mounted(fs, launch.clone())]);
            let text = serde_json::to_string(&work).unwrap();
            assert!(!text.contains("secret"), "{text}");
            let mut listed = mounted("/srv/files", Launch::default());
            assert!(work.describe(&mut listed));
            listed
        };
        let alias = restored("files:docs");
        assert_eq!(alias.fs, "files:docs");
        assert!(alias.is_profile("files", "daily"));
        // Options in the path may be a password: it is not written down.
        assert_eq!(restored("files,pass=secret:docs").fs, "/srv/files");
    }

    #[test]
    fn a_record_written_by_0_3_9_is_still_read() {
        let work: StartedWork = serde_json::from_value(json!({
            "run": "run",
            "mounts": [],
            "serves": [{
                "id": "http-1",
                "starter": Starter::profile("share"),
                "origin": null,
                "execute_id": "run-1",
            }],
        }))
        .unwrap();
        let mut listed = serve("http-1", Launch::default());
        assert!(work.describe(&mut listed));
        assert_eq!(listed.launch.starter, Some(Starter::profile("share")));
        assert_eq!(listed.launch.execute_id.as_deref(), Some("run-1"));
    }

    #[test]
    fn a_serve_is_found_by_its_id() {
        let launch = by(Starter::quick_run("qr", "Share", None));
        let work = StartedWork::of("run", &[serve("http-1", launch.clone())]);
        let mut listed = serve("http-1", Launch::default());
        assert!(work.describe(&mut listed));
        assert_eq!(listed.launch, launch);
        assert!(!work.describe(&mut serve("http-2", Launch::default())));
        // Without a record nothing is restored.
        assert!(!Activities::new("NAS").restore(&mut serve("http-1", Launch::default())));
    }

    #[tokio::test]
    async fn a_record_is_written_and_read_back_from_a_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("started").join("NAS.json");
        let work = StartedWork::of(
            "run",
            &[mount("/mnt/a", None, by(Starter::profile("daily")))],
        );

        assert_eq!(read_record(&path).await, None);
        write_record(&path, &work).await.unwrap();
        assert_eq!(read_record(&path).await, Some(work));
        std::fs::write(&path, "not json").unwrap();
        assert_eq!(read_record(&path).await, None);
    }

    /// Needs `rclone` on PATH: `cargo test -p rclone-manager-core --lib -- --ignored real_rclone`.
    #[tokio::test]
    #[ignore = "starts a real rclone"]
    async fn real_rclone_a_restarted_app_knows_what_started_a_serve() {
        use crate::rclone::queries::parse_serves;
        use serde_json::Value;

        let directory = tempfile::tempdir().unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let _rclone = tokio::process::Command::new("rclone")
            .args([
                "rcd",
                "--rc-no-auth",
                "--rc-addr",
                &format!("127.0.0.1:{port}"),
            ])
            .env("RCLONE_CONFIG", directory.path().join("rclone.conf"))
            .kill_on_drop(true)
            .spawn()
            .expect("rclone must be on PATH");
        let client = reqwest::Client::new();
        let call = |path: &'static str, body: Value| {
            let client = client.clone();
            async move {
                client
                    .post(format!("http://127.0.0.1:{port}/{path}"))
                    .json(&body)
                    .send()
                    .await?
                    .json::<Value>()
                    .await
            }
        };
        let mut started = None;
        for _ in 0..100 {
            let body = json!({"type": "http", "fs": directory.path(), "addr": "127.0.0.1:0"});
            if let Ok(reply) = call("serve/start", body).await {
                started = Some(reply);
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        let id = started.unwrap()["id"].as_str().unwrap().to_owned();
        let run = call("job/list", json!({})).await.unwrap()["executeId"]
            .as_str()
            .unwrap()
            .to_owned();
        let listed = || async { parse_serves(&call("serve/list", json!({})).await.unwrap()) };

        let app = AppHandle::default();
        app.manage(crate::rclone::backend::BackendManager::new());
        app.manage(crate::utils::types::state::RcloneState::new(
            reqwest::Client::new(),
            std::sync::Arc::new(
                crate::rclone::backend::routing_transport::RoutingTransport::new(app.clone()),
            ),
        ));
        app.manage(AppPaths {
            config_dir: directory.path().join("config"),
            cache_dir: directory.path().join("cache"),
            logs_dir: directory.path().join("logs"),
            resource_dir: directory.path().join("resources"),
        });
        let backend = Backend::new_remote("NAS", "127.0.0.1", port);

        // The first app starts the serve as a profile and the record is written.
        let first = Activities::new("NAS");
        first.attach_current_run(&app, &backend).await;
        let mut serve = listed().await.remove(0);
        serve.launch = by(Starter::profile("share"));
        first.add(serve);
        first.save_started(&app, &backend).await;

        // The app restarts: it asks which rclone runs before the first listing and gets the
        // starter back.
        let second = Activities::new("NAS");
        second.attach_current_run(&app, &backend).await;
        assert_eq!(second.started.lock().run.as_deref(), Some(run.as_str()));
        let mut serve = listed().await.remove(0);
        assert_eq!(serve.serve_id(), Some(id.as_str()));
        assert!(second.restore(&mut serve));
        assert_eq!(serve.launch, by(Starter::profile("share")));

        // An rclone that started again has other serves under the same ids: the record is void.
        let third = Activities::new("NAS");
        third.attach_run(&app, &backend, "another-process").await;
        assert!(!third.restore(&mut listed().await.remove(0)));
    }
}
