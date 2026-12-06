use log::{error, info, warn};

use crate::services::alerts::types::{
    AlertDetails, AlertEventKind, AlertSeverity, AlertStage, WorkflowRef,
};
use crate::utils::i18n::{t, t_with_params};
use crate::utils::types::jobs::JobType;
use crate::utils::types::origin::Origin;
use crate::utils::types::remotes::OperationType;

/// How a run of work went: a job, an automation or a workflow.
#[derive(Debug, Clone)]
pub enum Run {
    Started,
    Completed,
    Failed(String),
    Stopped,
}

/// The remote an event is about.
#[derive(Debug, Clone)]
pub struct Target {
    pub backend: String,
    pub remote: String,
    pub profile: Option<String>,
}

impl Target {
    /// The remote as a notification names it, with its profile when it has one.
    fn label(&self) -> String {
        match self
            .profile
            .as_deref()
            .map(str::trim)
            .filter(|p| !p.is_empty())
        {
            Some(profile) => format!("{} ({profile})", self.remote),
            None => self.remote.clone(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct JobEvent {
    pub target: Target,
    /// Where the job was asked for.
    pub origin: Origin,
    pub job_type: JobType,
    pub source: Option<String>,
    pub destination: Option<String>,
    /// An automation runs the job and announces the run as well.
    pub automation_run: bool,
}

#[derive(Debug, Clone)]
pub struct AutomationEvent {
    pub target: Target,
    pub automation_name: String,
    pub automation_type: OperationType,
}

#[derive(Debug, Clone)]
pub struct WorkflowEvent {
    pub id: String,
    pub name: String,
    /// Where the run was asked for.
    pub origin: Origin,
    /// Time since the run started.
    pub elapsed: std::time::Duration,
}

/// Mounting carries where it was asked for; unmounting is the user's own request.
#[derive(Debug, Clone)]
pub enum MountStage {
    Mounted { mount_point: String, origin: Origin },
    Failed { error: String, origin: Origin },
    Unmounted,
    UnmountFailed(String),
}

/// Starting carries where it was asked for; stopping is the user's own request.
#[derive(Debug, Clone)]
pub enum ServeStage {
    Started(Origin),
    Failed { error: String, origin: Origin },
    Stopped,
    StopFailed(String),
}

#[derive(Debug, Clone)]
pub enum UpdateStage {
    Available { version: String },
    Started { version: String },
    Downloaded { version: String },
    Complete { version: String },
    Failed { error: String },
    Installed { version: String },
}

#[derive(Debug, Clone)]
pub enum EngineStage {
    PasswordRequired,
    /// RC API HTTP auth failed — rcd rejected `--rc-user`/`--rc-pass`.
    /// Distinct from `PasswordRequired` (config-file encryption password).
    AuthFailed {
        error: String,
    },
    BinaryNotFound,
    ConnectionFailed {
        error: String,
    },
    Restarted,
    RestartFailed {
        error: String,
    },
}

#[derive(Debug, Clone)]
pub enum SystemStage {
    AllJobsStopped,
    /// What starts with the app waits for an engine that is not running yet.
    StartupWaiting,
    /// Startup ended early; nothing starts it again until the app restarts.
    StartupFailed {
        error: String,
    },
    /// Cron schedules and file watchers could not be prepared at startup.
    AutomationUnavailable {
        error: String,
    },
}

#[derive(Debug, Clone)]
pub enum NotificationEvent {
    Job(JobEvent, Run),
    Automation(AutomationEvent, Run),
    Workflow(WorkflowEvent, Run),
    Mount(Target, MountStage),
    AllUnmounted,
    Serve {
        target: Target,
        protocol: String,
        stage: ServeStage,
    },
    AllServesStopped,
    AppUpdate(UpdateStage),
    RcloneUpdate(UpdateStage),
    Engine(EngineStage),
    System(SystemStage),
}

/// The name of a job type in the app's language; a type without one keeps rclone's name.
fn job_type_name(job_type: &JobType) -> String {
    let raw = job_type.to_string();
    let name = t(&format!("notification.jobTypes.{raw}"));
    // A type without a name gives its key back.
    if name.starts_with("notification.jobTypes.") {
        raw
    } else {
        name
    }
}

/// A run's length: seconds under a minute, `m:ss` or `h:mm:ss` beyond, in no language.
fn format_elapsed(elapsed: std::time::Duration) -> String {
    let secs = elapsed.as_secs();
    match secs {
        0..60 => format!("{:.1}s", elapsed.as_secs_f64()),
        60..3600 => format!("{}:{:02}", secs / 60, secs % 60),
        _ => format!("{}:{:02}:{:02}", secs / 3600, secs / 60 % 60, secs % 60),
    }
}

fn title(key: &str, params: &[(&str, &str)]) -> String {
    t_with_params(&format!("notification.title.{key}"), params)
}

/// An event with the title and the text under `key`, which leave out a parameter they have no
/// place for. A failure weighs high, a stop is a warning and the rest is information.
fn alert(
    kind: AlertEventKind,
    stage: AlertStage,
    key: &str,
    params: &[(&str, &str)],
) -> AlertDetails {
    AlertDetails {
        event_kind: kind,
        stage,
        severity: match stage {
            AlertStage::Failed => AlertSeverity::High,
            AlertStage::Stopped => AlertSeverity::Warning,
            AlertStage::Started | AlertStage::Succeeded | AlertStage::Notice => AlertSeverity::Info,
        },
        title: title(key, params),
        body: t_with_params(&format!("notification.body.{key}"), params),
        remote: None,
        profile: None,
        backend: None,
        operation: None,
        origin: Origin::Internal,
        source: None,
        destination: None,
        workflow: None,
        automation_run: false,
    }
}

/// `details` about the remote of `target`, asked for from `origin`.
fn on(target: &Target, origin: &Origin, details: AlertDetails) -> AlertDetails {
    AlertDetails {
        remote: Some(target.remote.clone()),
        profile: target.profile.clone(),
        backend: Some(target.backend.clone()),
        origin: origin.clone(),
        ..details
    }
}

impl Run {
    /// The ending of the run's text key, its stage and the error its text names.
    fn parts(&self) -> (&'static str, AlertStage, &str) {
        match self {
            Self::Started => ("Started", AlertStage::Started, ""),
            Self::Completed => ("Completed", AlertStage::Succeeded, ""),
            Self::Failed(error) => ("Failed", AlertStage::Failed, error),
            Self::Stopped => ("Stopped", AlertStage::Stopped, ""),
        }
    }
}

impl NotificationEvent {
    /// What the event says and what the alert rules match it on.
    #[must_use]
    pub fn describe(&self) -> AlertDetails {
        use AlertEventKind as Kind;
        use AlertStage::{Failed, Notice, Started, Stopped, Succeeded};
        match self {
            Self::Job(job, run) => {
                let (end, stage, error) = run.parts();
                let details = alert(
                    Kind::Job,
                    stage,
                    &format!("job{end}"),
                    &[
                        ("backend", &job.target.backend),
                        ("remote", &job.target.label()),
                        ("type", &job_type_name(&job.job_type)),
                        ("error", error),
                    ],
                );
                AlertDetails {
                    operation: Some(job.job_type.to_string()),
                    source: job.source.clone(),
                    destination: job.destination.clone(),
                    automation_run: job.automation_run,
                    ..on(&job.target, &job.origin, details)
                }
            }

            Self::Automation(automation, run) => {
                let (end, stage, error) = run.parts();
                let key = format!("automation{end}");
                let kind = automation.automation_type.to_string();
                let target = &automation.target;
                let details = alert(
                    Kind::Automation,
                    stage,
                    &key,
                    &[
                        ("automation", &automation.automation_name),
                        ("backend", &target.backend),
                        ("remote", &target.remote),
                        ("profile", target.profile.as_deref().unwrap_or_default()),
                        ("type", &kind.to_lowercase()),
                        ("error", error),
                    ],
                );
                AlertDetails {
                    // The title names the type as it is; the sentence has it in lower case.
                    title: title(&key, &[("type", &kind)]),
                    operation: Some(kind),
                    ..on(target, &Origin::Automation, details)
                }
            }

            Self::Workflow(workflow, run) => {
                let (end, stage, error) = run.parts();
                let duration = format_elapsed(workflow.elapsed);
                let details = alert(
                    Kind::Workflow,
                    stage,
                    &format!("workflow{end}"),
                    &[
                        ("name", &workflow.name),
                        ("duration", &duration),
                        ("error", error),
                    ],
                );
                AlertDetails {
                    operation: Some("Workflow".to_string()),
                    origin: workflow.origin.clone(),
                    workflow: Some(WorkflowRef {
                        id: workflow.id.clone(),
                        name: workflow.name.clone(),
                    }),
                    ..details
                }
            }

            Self::Mount(target, mount) => {
                let user = Origin::Dashboard;
                let (key, stage, value, origin) = match mount {
                    MountStage::Mounted {
                        mount_point,
                        origin,
                    } => (
                        "mountSucceeded",
                        Succeeded,
                        ("mountPoint", mount_point.as_str()),
                        origin,
                    ),
                    MountStage::Failed { error, origin } => {
                        ("mountFailed", Failed, ("error", error.as_str()), origin)
                    }
                    MountStage::Unmounted => ("unmountSucceeded", Stopped, ("error", ""), &user),
                    MountStage::UnmountFailed(error) => {
                        ("unmountFailed", Failed, ("error", error.as_str()), &user)
                    }
                };
                let params = [
                    ("backend", target.backend.as_str()),
                    ("remote", &target.label()),
                    value,
                ];
                on(target, origin, alert(Kind::Mount, stage, key, &params))
            }

            Self::AllUnmounted => AlertDetails {
                origin: Origin::Dashboard,
                ..alert(Kind::Mount, Stopped, "allUnmounted", &[])
            },

            Self::Serve {
                target,
                protocol,
                stage,
            } => {
                let user = Origin::Dashboard;
                let (key, stage, error, origin) = match stage {
                    ServeStage::Started(origin) => ("serveStarted", Succeeded, "", origin),
                    ServeStage::Failed { error, origin } => {
                        ("serveFailed", Failed, error.as_str(), origin)
                    }
                    ServeStage::Stopped => ("serveStopped", Stopped, "", &user),
                    ServeStage::StopFailed(error) => {
                        ("serveStopFailed", Failed, error.as_str(), &user)
                    }
                };
                let params = [
                    ("backend", target.backend.as_str()),
                    ("remote", &target.label()),
                    ("protocol", protocol),
                    ("error", error),
                ];
                AlertDetails {
                    operation: Some(protocol.clone()),
                    ..on(target, origin, alert(Kind::Serve, stage, key, &params))
                }
            }

            Self::AllServesStopped => AlertDetails {
                origin: Origin::Dashboard,
                ..alert(Kind::Serve, Stopped, "allServesStopped", &[])
            },

            Self::AppUpdate(update) | Self::RcloneUpdate(update) => {
                let prefix = match self {
                    Self::AppUpdate(_) => "update",
                    _ => "rcloneUpdate",
                };
                let (end, stage, param) = match update {
                    UpdateStage::Available { version } => ("Found", Notice, ("version", version)),
                    UpdateStage::Started { version } => ("Started", Started, ("version", version)),
                    UpdateStage::Downloaded { version } => {
                        ("Downloaded", Notice, ("version", version))
                    }
                    UpdateStage::Complete { version } => {
                        ("Complete", Succeeded, ("version", version))
                    }
                    UpdateStage::Installed { version } => {
                        ("Installed", Succeeded, ("version", version))
                    }
                    UpdateStage::Failed { error } => ("Failed", Failed, ("error", error)),
                };
                AlertDetails {
                    origin: Origin::Update,
                    ..alert(
                        Kind::Update,
                        stage,
                        &format!("{prefix}{end}"),
                        &[(param.0, param.1.as_str())],
                    )
                }
            }

            Self::Engine(engine) => {
                let (key, stage, error) = match engine {
                    EngineStage::PasswordRequired => ("enginePasswordRequired", Failed, ""),
                    EngineStage::AuthFailed { error } => {
                        ("engineAuthFailed", Failed, error.as_str())
                    }
                    EngineStage::BinaryNotFound => ("engineBinaryNotFound", Failed, ""),
                    EngineStage::ConnectionFailed { error } => {
                        ("engineConnectionFailed", Failed, error.as_str())
                    }
                    EngineStage::Restarted => ("engineRestarted", Succeeded, ""),
                    EngineStage::RestartFailed { error } => {
                        ("engineRestartFailed", Failed, error.as_str())
                    }
                };
                let details = alert(Kind::Engine, stage, key, &[("error", error)]);
                // Without rclone the app cannot do anything.
                if matches!(
                    engine,
                    EngineStage::BinaryNotFound | EngineStage::RestartFailed { .. }
                ) {
                    AlertDetails {
                        severity: AlertSeverity::Critical,
                        ..details
                    }
                } else {
                    details
                }
            }

            Self::System(SystemStage::AllJobsStopped) => {
                alert(Kind::System, Stopped, "allJobsStopped", &[])
            }
            Self::System(SystemStage::StartupWaiting) => {
                alert(Kind::System, Notice, "startupWaiting", &[])
            }
            Self::System(SystemStage::StartupFailed { error }) => {
                alert(Kind::System, Failed, "startupFailed", &[("error", error)])
            }
            Self::System(SystemStage::AutomationUnavailable { error }) => alert(
                Kind::System,
                Failed,
                "automationUnavailable",
                &[("error", error)],
            ),
        }
    }
}

// Public API

pub fn notify(app: &crate::context::AppHandle, event: NotificationEvent) {
    let details = event.describe();
    let (title, body) = (&details.title, &details.body);
    match details.severity {
        AlertSeverity::Info => info!("🔔 {title} — {body}"),
        AlertSeverity::Warning => warn!("🔔 {title} — {body}"),
        AlertSeverity::Average | AlertSeverity::High | AlertSeverity::Critical => {
            error!("🔔 {title} — {body}");
        }
    }
    crate::services::alerts::engine::process(app, details);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::localized_error;

    fn target(profile: Option<&str>) -> Target {
        Target {
            backend: "Local".into(),
            remote: "Google Drive".into(),
            profile: profile.map(String::from),
        }
    }

    fn job(run: Run) -> NotificationEvent {
        NotificationEvent::Job(
            JobEvent {
                target: target(Some("fast")),
                origin: Origin::Dashboard,
                job_type: JobType::Copy,
                source: None,
                destination: None,
                automation_run: false,
            },
            run,
        )
    }

    /// One event of every stage of every domain.
    fn every_event() -> Vec<NotificationEvent> {
        let error = || "boom".to_string();
        let runs = || {
            [
                Run::Started,
                Run::Completed,
                Run::Failed(error()),
                Run::Stopped,
            ]
        };
        let automation = || AutomationEvent {
            target: target(Some("fast")),
            automation_name: "Nightly".into(),
            automation_type: OperationType::Sync,
        };
        let workflow = || WorkflowEvent {
            id: "wf-1".into(),
            name: "Backup".into(),
            origin: Origin::Dashboard,
            elapsed: std::time::Duration::from_millis(1500),
        };
        let serve = |stage| NotificationEvent::Serve {
            target: target(Some("fast")),
            protocol: "webdav".into(),
            stage,
        };
        let mount = |stage| NotificationEvent::Mount(target(Some("fast")), stage);
        let version = || "1.2.3".to_string();
        let mut events: Vec<_> = runs().into_iter().map(job).collect();
        events.extend(
            runs()
                .into_iter()
                .map(|run| NotificationEvent::Automation(automation(), run)),
        );
        events.extend(
            runs()
                .into_iter()
                .map(|run| NotificationEvent::Workflow(workflow(), run)),
        );
        events.extend([
            serve(ServeStage::Started(Origin::Dashboard)),
            serve(ServeStage::Failed {
                error: error(),
                origin: Origin::Dashboard,
            }),
            serve(ServeStage::Stopped),
            serve(ServeStage::StopFailed(error())),
            NotificationEvent::AllServesStopped,
            mount(MountStage::Mounted {
                mount_point: "/mnt/g".into(),
                origin: Origin::Dashboard,
            }),
            mount(MountStage::Failed {
                error: error(),
                origin: Origin::Dashboard,
            }),
            mount(MountStage::Unmounted),
            mount(MountStage::UnmountFailed(error())),
            NotificationEvent::AllUnmounted,
            NotificationEvent::Engine(EngineStage::PasswordRequired),
            NotificationEvent::Engine(EngineStage::AuthFailed { error: error() }),
            NotificationEvent::Engine(EngineStage::BinaryNotFound),
            NotificationEvent::Engine(EngineStage::ConnectionFailed { error: error() }),
            NotificationEvent::Engine(EngineStage::Restarted),
            NotificationEvent::Engine(EngineStage::RestartFailed { error: error() }),
            NotificationEvent::System(SystemStage::AllJobsStopped),
            NotificationEvent::System(SystemStage::StartupWaiting),
            NotificationEvent::System(SystemStage::StartupFailed { error: error() }),
            NotificationEvent::System(SystemStage::AutomationUnavailable { error: error() }),
        ]);
        for update in [
            NotificationEvent::AppUpdate,
            NotificationEvent::RcloneUpdate,
        ] {
            events.extend([
                update(UpdateStage::Available { version: version() }),
                update(UpdateStage::Started { version: version() }),
                update(UpdateStage::Downloaded { version: version() }),
                update(UpdateStage::Complete { version: version() }),
                update(UpdateStage::Failed { error: error() }),
                update(UpdateStage::Installed { version: version() }),
            ]);
        }
        events
    }

    #[test]
    fn every_event_has_a_title_and_a_text_of_its_own() {
        crate::utils::i18n::init();
        for event in every_event() {
            let AlertDetails { title, body, .. } = event.describe();
            // A key without a text comes back as the key.
            assert!(!title.starts_with("notification."), "{event:?}: {title}");
            assert!(!body.starts_with("notification."), "{event:?}: {body}");
            assert!(!body.contains("{{"), "{event:?}: {body}");
        }
    }

    #[test]
    fn a_failure_weighs_high_and_a_stop_is_a_warning_except_where_rclone_is_missing() {
        for event in every_event() {
            let details = event.describe();
            let expected = match (&event, details.stage) {
                (
                    NotificationEvent::Engine(
                        EngineStage::BinaryNotFound | EngineStage::RestartFailed { .. },
                    ),
                    _,
                ) => AlertSeverity::Critical,
                (_, AlertStage::Failed) => AlertSeverity::High,
                (_, AlertStage::Stopped) => AlertSeverity::Warning,
                _ => AlertSeverity::Info,
            };
            assert_eq!(details.severity, expected, "{event:?}");
        }
    }

    #[test]
    fn a_run_is_started_succeeded_failed_or_stopped() {
        let stage = |run| job(run).describe().stage;
        assert_eq!(stage(Run::Started), AlertStage::Started);
        assert_eq!(stage(Run::Completed), AlertStage::Succeeded);
        assert_eq!(stage(Run::Failed("boom".into())), AlertStage::Failed);
        assert_eq!(stage(Run::Stopped), AlertStage::Stopped);
    }

    #[test]
    fn updates_to_act_on_are_notices() {
        let stage = |update| NotificationEvent::AppUpdate(update).describe().stage;
        let version = || "1.0.0".to_string();
        assert_eq!(
            stage(UpdateStage::Available { version: version() }),
            AlertStage::Notice
        );
        assert_eq!(
            stage(UpdateStage::Downloaded { version: version() }),
            AlertStage::Notice
        );
        assert_eq!(
            stage(UpdateStage::Started { version: version() }),
            AlertStage::Started
        );
    }

    #[test]
    fn a_mount_keeps_the_origin_it_was_asked_for_and_unmounting_is_the_users() {
        let mounted = NotificationEvent::Mount(
            target(None),
            MountStage::Mounted {
                mount_point: "/mnt/drive".into(),
                origin: Origin::Startup,
            },
        );
        assert_eq!(mounted.describe().origin, Origin::Startup);
        let unmounted = NotificationEvent::Mount(target(None), MountStage::Unmounted);
        assert_eq!(unmounted.describe().origin, Origin::Dashboard);
    }

    #[test]
    fn a_workflow_is_matched_by_its_id_and_names_no_remote() {
        let details = NotificationEvent::Workflow(
            WorkflowEvent {
                id: "wf-1".into(),
                name: "Backup".into(),
                origin: Origin::Automation,
                elapsed: std::time::Duration::ZERO,
            },
            Run::Failed("boom".into()),
        )
        .describe();
        assert_eq!(details.event_kind, AlertEventKind::Workflow);
        assert_eq!(
            details.workflow.map(|workflow| workflow.id).as_deref(),
            Some("wf-1")
        );
        // Where the run was asked for: here a schedule.
        assert_eq!(details.origin, Origin::Automation);
        assert_eq!(details.remote, None);
        assert_eq!(details.backend, None);
    }

    #[test]
    fn test_job_failed_resolves_structured_error() {
        crate::utils::i18n::init();
        let error = localized_error!(
            "backendErrors.job.executionFailed",
            "error" => "failed to mount FUSE fs: no such directory"
        );
        let event = NotificationEvent::Job(
            JobEvent {
                target: target(Some("Default")),
                origin: Origin::Internal,
                job_type: JobType::Mount,
                source: None,
                destination: None,
                automation_run: false,
            },
            Run::Failed(error),
        );

        let details = event.describe();
        assert_eq!(details.title, "Mount Failed");
        assert_eq!(
            details.body,
            "Failed Mount for Google Drive (Default) on Local: Job execution failed: failed to mount FUSE fs: no such directory"
        );
    }

    #[test]
    fn a_failed_workflow_names_the_step_that_failed_and_why() {
        crate::utils::i18n::init();
        let failed = |error| {
            NotificationEvent::Workflow(
                WorkflowEvent {
                    id: "wf-1".into(),
                    name: "Backup".into(),
                    origin: Origin::Dashboard,
                    elapsed: std::time::Duration::ZERO,
                },
                Run::Failed(error),
            )
            .describe()
            .body
        };
        assert_eq!(
            failed(localized_error!(
                "backendErrors.workflow.failedStep",
                "step" => "Copy to gdrive",
                "error" => "disk full"
            )),
            "Workflow 'Backup' failed: Step 'Copy to gdrive': disk full"
        );
        assert_eq!(
            failed(localized_error!(
                "backendErrors.workflow.stepsFailed",
                "step" => "Copy to gdrive",
                "error" => "disk full",
                "count" => 2
            )),
            "Workflow 'Backup' failed: Step 'Copy to gdrive': disk full (failed steps: 2)"
        );
    }

    #[test]
    fn a_job_type_is_named_in_the_language_and_an_unknown_one_keeps_its_own_name() {
        crate::utils::i18n::init();
        assert_eq!(job_type_name(&JobType::ArchiveExtract), "Extract Archive");
        assert_eq!(job_type_name(&JobType::Mkdir), "Folder Creation");
        assert_eq!(job_type_name(&JobType::Unknown("future".into())), "future");
    }

    #[test]
    fn a_mount_failure_names_the_profile_only_when_there_is_one() {
        crate::utils::i18n::init();
        let failed = |profile| {
            NotificationEvent::Mount(
                target(profile),
                MountStage::Failed {
                    error: "backendErrors.mount.pointEmpty".into(),
                    origin: Origin::Dashboard,
                },
            )
            .describe()
        };
        let with = failed(Some("Default"));
        assert_eq!(with.title, "Mount Error");
        assert_eq!(
            with.body,
            "Failed to mount Google Drive (Default) from Local: Mount point cannot be empty"
        );
        assert_eq!(
            failed(None).body,
            "Failed to mount Google Drive from Local: Mount point cannot be empty"
        );
    }

    #[test]
    fn a_run_length_reads_as_seconds_or_a_clock() {
        let at = std::time::Duration::from_millis;
        assert_eq!(format_elapsed(at(60)), "0.1s");
        assert_eq!(format_elapsed(at(1_500)), "1.5s");
        assert_eq!(format_elapsed(at(125_000)), "2:05");
        assert_eq!(format_elapsed(at(3_725_000)), "1:02:05");
    }

    #[test]
    fn a_blank_profile_is_left_out_of_the_name() {
        assert_eq!(target(Some("fast")).label(), "Google Drive (fast)");
        assert_eq!(target(None).label(), "Google Drive");
        assert_eq!(target(Some("")).label(), "Google Drive");
        assert_eq!(target(Some("   ")).label(), "Google Drive");
    }
}
