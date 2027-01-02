use crate::context::AppHandle;
use futures::future::BoxFuture;
use log::{error, info, warn};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{borrow::Cow, sync::Arc, time::Duration};
use tokio::time::{Instant, sleep};

use crate::rclone::backend::BackendError;
use crate::rclone::backend::{
    BackendManager, RcloneTransport, routing_transport::RoutingTransport, types::Backend,
};
use crate::rclone::endpoints::core;
use crate::rclone::endpoints::job;
use crate::rclone::endpoints::sync;
use crate::rclone::engine::error_mapper::map_or_wrap_job_error;
use crate::rclone::state::automations::AutomationsCache;
use crate::rclone::state::cache::remote_of_path;
use crate::rclone::state::job_report::job_report;
use crate::services::flow::quick_run::commands as quick_run;
use crate::services::settings::remote::manager::change_remote_settings;
use crate::utils::app::notification::{JobEvent, NotificationEvent, Run, Target, notify};
use crate::utils::json_helpers::extract_remote_name_from_fs;
use crate::utils::logging::log::{MAX_ITEMS, log_operation_of};
use crate::utils::types::jobs::JobCache;
use crate::utils::types::jobs::JobInfo;
use crate::utils::types::jobs::JobStatus;
use crate::utils::types::jobs::JobType;
use crate::utils::types::logs::LogLevel;
use crate::utils::types::origin::Origin;
use crate::utils::types::starter::{self, Starter};

use super::job_parser::{JobOutcome, batch_failure, parse_job_response, resolve_job_outcome};

const JOB_POLL_INTERVAL_MS: u64 = 500;
/// The waits before the first polls of a job. A short job (a folder, a rename, a mount that starts
/// at once) is done within a few hundred milliseconds, so it should not wait a whole interval to be
/// noticed; a long one settles at `JOB_POLL_INTERVAL_MS`.
const JOB_FIRST_POLLS_MS: [u64; 4] = [50, 100, 200, 350];
/// The regular pace while no window shows the app (Android in the background, a window closed to
/// the tray): nothing on screen follows the progress, and the Android notification updates no
/// faster than this either. Each poll also fetches the transfer history, so this spares the CPU.
const JOB_HIDDEN_POLL_INTERVAL_MS: u64 = 2000;
/// How long a listed job may go unanswered before it counts as failed. rclone goes on without the
/// app, so a connection that drops (a laptop that wakes up, a NAS behind Wi-Fi) must not end the
/// job in the list: it could not be stopped there any more, and a retry would run it twice.
const JOB_OUTAGE_LIMIT: Duration = Duration::from_secs(120);
/// The same for a call the app waits for and never lists, such as a folder's listing.
const QUERY_OUTAGE_LIMIT: Duration = Duration::from_secs(1);
/// The start of the stats group of every job this app lists, see [`JobMetadata::from_group`].
const GROUP_PREFIX: &str = "rcm";
const QUERY_GROUP_PREFIX: &str = "rcm-query";

fn encode(part: &str) -> String {
    urlencoding::encode(part).into_owned()
}

fn decode(part: &str) -> Option<String> {
    urlencoding::decode(part).ok().map(|part| part.into_owned())
}

/// `<workflow id>:<workflow name>:<node id>`, encoded.
fn workflow_part(run: &starter::WorkflowRun) -> String {
    [&run.workflow_id, &run.workflow_name, &run.node_id]
        .map(|part| encode(part))
        .join(":")
}

fn parse_workflow_part(parts: &[&str]) -> Option<starter::WorkflowRun> {
    let [id, name, node] = parts else {
        return None;
    };
    Some(starter::WorkflowRun::new(
        decode(id)?,
        decode(name)?,
        decode(node)?,
        Vec::new(),
    ))
}

/// The wait after the `poll`th successful poll of a job (counting from 0).
fn poll_delay(poll: usize, visible: bool) -> Duration {
    let regular = if visible {
        JOB_POLL_INTERVAL_MS
    } else {
        JOB_HIDDEN_POLL_INTERVAL_MS
    };
    Duration::from_millis(JOB_FIRST_POLLS_MS.get(poll).copied().unwrap_or(regular))
}

/// Whether a window shows the app, as the frontend last said; visible when nothing said.
fn ui_visible(app: &AppHandle) -> bool {
    app.try_state::<crate::utils::types::state::RcloneState>()
        .is_none_or(|state| {
            state
                .poller_visible
                .load(std::sync::atomic::Ordering::Relaxed)
        })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobMetadata {
    pub remote_name: String,
    pub job_type: JobType,
    pub source: Vec<String>,
    pub destination: String,
    pub starter: Option<Starter>,
    pub origin: Option<Origin>,
    pub group: Option<String>,
    pub no_cache: bool,
    /// True when the job was submitted with `DryRun: true` (no actual changes).
    #[serde(default)]
    pub dry_run: bool,
    #[serde(default)]
    pub parent_job_id: Option<u64>,
    #[serde(default)]
    pub execute_id: Option<String>,
    /// The names of the options a file browser transfer runs with, set in its dialog or
    /// as the file browser's default.
    #[serde(default)]
    pub transfer_options: Option<String>,
    /// A job another session or client started, taken over from rclone ([`adopt_unknown_jobs`]).
    /// It did not start now, so nothing announces it: a second app on the same rclone would
    /// send every alert twice.
    #[serde(skip)]
    pub(crate) adopted: bool,
    /// The live snapshot stays in the monitor, outside serialized job metadata.
    #[serde(skip)]
    pub(crate) vss_session: Option<Arc<crate::services::backup::vss::Session>>,
    #[serde(skip)]
    pub(crate) vss_chain_continues: bool,
    /// The job rebuilds the listings of a bisync, which is over once it succeeds ([`end_resync`]).
    #[serde(skip)]
    resync: bool,
    /// The source is removed once the job ends, so it cannot run again.
    #[serde(skip)]
    source_removed: bool,
}

impl JobMetadata {
    #[must_use]
    pub fn new(
        remote_name: impl Into<String>,
        job_type: JobType,
        source: Vec<String>,
        destination: impl Into<String>,
    ) -> Self {
        Self {
            remote_name: remote_name.into(),
            job_type,
            source,
            destination: destination.into(),
            starter: None,
            origin: None,
            group: None,
            no_cache: false,
            dry_run: false,
            parent_job_id: None,
            execute_id: None,
            transfer_options: None,
            adopted: false,
            vss_session: None,
            vss_chain_continues: false,
            resync: false,
            source_removed: false,
        }
    }

    #[must_use]
    pub fn with_source_removed(mut self, source_removed: bool) -> Self {
        self.source_removed = source_removed;
        self
    }

    #[must_use]
    pub fn with_origin(mut self, origin: Option<Origin>) -> Self {
        self.origin = origin;
        self
    }

    #[must_use]
    pub fn with_group(mut self, group: Option<String>) -> Self {
        self.group = group;
        self
    }

    #[must_use]
    pub fn with_starter(mut self, starter: Option<Starter>) -> Self {
        self.starter = starter;
        self
    }

    #[must_use]
    pub fn with_execute_id(mut self, execute_id: Option<String>) -> Self {
        self.execute_id = execute_id;
        self
    }

    #[must_use]
    pub fn with_dry_run(mut self, dry_run: bool) -> Self {
        self.dry_run = dry_run;
        self
    }

    /// A simulated workflow run is visible on its workflow result, not as job alerts.
    fn should_announce(&self) -> bool {
        !self.adopted && !(self.dry_run && starter::workflow_run(self.starter.as_ref()).is_some())
    }

    #[must_use]
    pub fn with_no_cache(mut self, no_cache: bool) -> Self {
        self.no_cache = no_cache;
        self
    }

    #[must_use]
    pub fn with_transfer_options(mut self, transfer_options: Option<String>) -> Self {
        self.transfer_options = transfer_options;
        self
    }

    #[must_use]
    pub fn with_parent_job_id(mut self, parent_job_id: Option<u64>) -> Self {
        self.parent_job_id = parent_job_id;
        self
    }

    #[must_use]
    pub fn for_query(
        remote_name: impl Into<String>,
        source: impl Into<String>,
        job_type: JobType,
        origin: Option<Origin>,
        group: Option<String>,
    ) -> Self {
        Self::new(remote_name, job_type, vec![source.into()], "")
            .with_origin(origin)
            .with_group(group)
            .with_no_cache(true)
    }

    /// Build a `JobMetadata` for a mutating operation (e.g. `mkdir`,
    /// `cleanup`, `copyurl`, `delete`).
    ///
    /// Like [`JobMetadata::for_query`] but with `no_cache: false` so the
    /// result is cached.
    #[must_use]
    pub fn for_mutation(
        remote_name: impl Into<String>,
        source: Vec<String>,
        destination: impl Into<String>,
        job_type: JobType,
        origin: Option<Origin>,
        group: Option<String>,
    ) -> Self {
        Self::new(remote_name, job_type, source, destination)
            .with_origin(origin)
            .with_group(group)
    }

    /// The profile that started the job, if it was a profile.
    pub fn profile_name(&self) -> Option<&str> {
        starter::profile_name(self.starter.as_ref())
    }

    /// The stats group of the job: the one given, else one that names the job, see
    /// [`Self::from_group`].
    pub fn group_name(&self) -> String {
        self.group.clone().unwrap_or_else(|| self.named_group())
    }

    /// `rcm/<type>/<origin>/<remote>/<starter>/<execute id>`, each part percent-encoded (`-`
    /// for none). The group is the only thing of ours rclone keeps with a job, so it carries
    /// what the app needs to recognise the job again after a restart or on another computer.
    /// Jobs that are never listed (`no_cache`) are `rcm-query` and are not taken over.
    fn named_group(&self) -> String {
        let prefix = if self.no_cache {
            QUERY_GROUP_PREFIX
        } else {
            GROUP_PREFIX
        };
        let starter = match &self.starter {
            None => "-".to_owned(),
            Some(Starter::Profile { name }) => format!("p:{}", encode(name)),
            Some(Starter::QuickRun { id, name, workflow }) => {
                let mut part = format!("q:{}:{}", encode(id), encode(name));
                if let Some(run) = workflow {
                    part.push(':');
                    part.push_str(&workflow_part(run));
                }
                part
            }
            Some(Starter::Workflow(run)) => format!("w:{}", workflow_part(run)),
        };
        format!(
            "{prefix}/{}/{}/{}/{starter}/{}",
            encode(&self.job_type.to_string()),
            self.origin.as_ref().map_or("-", Origin::as_str),
            encode(&self.remote_name),
            self.execute_id.as_deref().map_or("-".into(), encode),
        )
    }

    /// What a group made by [`Self::named_group`] says about its job, or `None` for any other
    /// group: a job of another client, an upload, a file browser's listing, or one of an older
    /// version. The source and destination are not in the group. Workflows that led to the
    /// job are not either, so a job taken over starts a lineage of its own.
    pub(crate) fn from_group(group: &str) -> Option<Self> {
        let parts: Vec<&str> = group.split('/').collect();
        let [GROUP_PREFIX, job_type, origin, remote, starter, execute_id] = parts.as_slice() else {
            return None;
        };
        let job_type = serde_json::from_value(Value::String(decode(job_type)?)).ok()?;
        let origin = match *origin {
            "-" => None,
            origin => Some(serde_json::from_value(Value::String(origin.to_owned())).ok()?),
        };
        let starter = match starter.split(':').collect::<Vec<_>>().as_slice() {
            ["-"] => None,
            ["p", name] => Some(Starter::profile(decode(name)?)),
            ["q", id, name] => Some(Starter::quick_run(decode(id)?, decode(name)?, None)),
            ["q", id, name, run @ ..] => Some(Starter::quick_run(
                decode(id)?,
                decode(name)?,
                Some(parse_workflow_part(run)?),
            )),
            ["w", run @ ..] => Some(Starter::Workflow(parse_workflow_part(run)?)),
            _ => return None,
        };
        let mut metadata = Self::new(decode(remote)?, job_type, Vec::new(), "")
            .with_origin(origin)
            .with_starter(starter)
            .with_group(Some(group.to_owned()))
            .with_execute_id(match *execute_id {
                "-" => None,
                id => Some(decode(id)?),
            });
        metadata.adopted = true;
        Some(metadata)
    }

    /// A stats group belongs to one execution unless the caller explicitly shares it.
    pub(crate) fn prepare_execution(&mut self) {
        if self.execute_id.is_none() {
            self.execute_id = Some(uuid::Uuid::new_v4().to_string());
        }
        if self.group.is_none() {
            self.group = Some(self.named_group());
        }
    }

    fn resolved_origin(&self) -> Origin {
        Origin::of_work(self.origin.as_ref(), self.starter.as_ref())
    }

    /// The notification of this job reaching `run`. `automation_run` marks a job an
    /// automation runs, which the automation announces as well.
    pub fn notification(
        &self,
        backend: String,
        run: Run,
        automation_run: bool,
    ) -> NotificationEvent {
        // A job on local paths has no remote; the notification names what it is about.
        let remote = if self.remote_name.is_empty() {
            self.source.join(", ")
        } else {
            self.remote_name.clone()
        };
        NotificationEvent::Job(
            JobEvent {
                target: Target {
                    backend,
                    remote,
                    profile: self.profile_name().map(str::to_string),
                },
                origin: self.resolved_origin(),
                job_type: self.job_type.clone(),
                source: Some(self.source.join(", ")),
                destination: Some(self.destination.clone()),
                automation_run,
            },
            run,
        )
    }
}

#[derive(Debug, Clone, Default)]
pub struct SubmitJobOptions {
    /// Wait for completion and return the monitor's output.
    pub wait_for_completion: bool,
    /// Reuse the backend captured when resolving the operation's configuration.
    pub backend: Option<Backend>,
}

/// What was sent to rclone to start a job. It stays in memory and is never written to disk (its
/// options can carry credentials), so a job of this session that failed or was stopped can run
/// again with [`retry_job`].
#[derive(Debug, Clone)]
pub struct JobRequest {
    endpoint: String,
    payload: Value,
    metadata: JobMetadata,
}

impl JobRequest {
    /// The request of a job that can run again as it was sent. A mount starts from its profile,
    /// and a Quick Run or a workflow node from its own view.
    fn for_retry(endpoint: &str, payload: &Value, metadata: &JobMetadata) -> Option<Self> {
        // The original payload points at a snapshot that will be removed. Running the
        // profile again creates a fresh snapshot through the normal transfer entry point.
        let retryable = metadata.vss_session.is_none()
            && !metadata.no_cache
            && !metadata.source_removed
            && metadata.job_type != JobType::Mount
            && matches!(metadata.starter, None | Some(Starter::Profile { .. }));
        retryable.then(|| {
            // A retry runs in a stats group of its own; the first run's group stays behind.
            let mut payload = payload.clone();
            if let Some(request) = payload.as_object_mut() {
                request.remove("_group");
            }
            if let Some(inputs) = payload.get_mut("inputs").and_then(Value::as_array_mut) {
                for input in inputs.iter_mut().filter_map(Value::as_object_mut) {
                    input.remove("_group");
                }
            }
            Self {
                endpoint: endpoint.to_owned(),
                payload,
                metadata: metadata.clone(),
            }
        })
    }

    /// What a retry sends after the job failed with `output`: of a batch, only the inputs rclone
    /// reported failed, with the batch's options; anything else whole.
    #[must_use]
    pub(crate) fn after_failure(&self, output: &Value) -> Self {
        let failed: Vec<Value> = match output.get("results") {
            Some(Value::Array(results)) if self.endpoint == job::BATCH => {
                results.iter().filter_map(failed_batch_input).collect()
            }
            _ => Vec::new(),
        };
        let mut retry = self.clone();
        if !failed.is_empty() {
            retry.payload["inputs"] = Value::Array(failed);
        }
        retry
    }
}

#[cfg(test)]
impl JobRequest {
    /// The request of an empty copy batch, for tests of the job cache.
    pub(crate) fn for_test(metadata: &JobMetadata) -> Arc<Self> {
        Arc::new(
            Self::for_retry(job::BATCH, &json!({ "inputs": [] }), metadata)
                .expect("a copy can be retried"),
        )
    }
}

/// A `job/batch` result of an input that failed, turned back into that input: rclone answers it
/// with the call's `path`, the `input` it ran with and the `error` as text (a successful sync's
/// output also has an `error` key, a list of files). The group is dropped, as in
/// [`JobRequest::for_retry`].
fn failed_batch_input(result: &Value) -> Option<Value> {
    result.get("error")?.as_str()?;
    let path = result.get("path")?.as_str()?;
    let mut input = result.get("input")?.as_object()?.clone();
    input.remove("_group");
    input.insert("_path".to_owned(), json!(path));
    Some(Value::Object(input))
}

/// Result of submitting a job. Output is available only when completion was awaited.
#[derive(Debug)]
pub struct JobSubmission {
    pub job_id: u64,
    pub output: Option<Value>,
}

/// The backend, transport and cache are captured together before the first RPC.
/// A job keeps this ownership until completion, independently of UI selection.
struct JobContext {
    backend_name: String,
    transport: Arc<dyn RcloneTransport>,
    cache: Arc<JobCache>,
}

impl JobContext {
    async fn active(app: &AppHandle) -> Self {
        let manager = app.state::<BackendManager>();
        let backend = manager.get_active().await;
        Self::for_backend(app, backend)
    }

    fn for_backend(app: &AppHandle, backend: Backend) -> Self {
        let manager = app.state::<BackendManager>();
        Self {
            cache: manager.job_cache_for(&backend.name),
            backend_name: backend.name.clone(),
            transport: RoutingTransport::for_backend(app.clone(), backend),
        }
    }
}

pub async fn submit_job_with_options(
    app: AppHandle,
    endpoint: &str,
    payload: Value,
    mut metadata: JobMetadata,
    options: SubmitJobOptions,
) -> Result<JobSubmission, String> {
    let context = match options.backend {
        Some(backend) => JobContext::for_backend(&app, backend),
        None => JobContext::active(&app).await,
    };
    metadata.prepare_execution();
    metadata.resync = is_resync(&payload) && !metadata.dry_run;
    let request = JobRequest::for_retry(endpoint, &payload, &metadata).map(Arc::new);
    let jobid = send_job_request(
        &app,
        &context.backend_name,
        context.transport.as_ref(),
        endpoint,
        payload,
        &metadata,
    )
    .await?;

    if !metadata.no_cache {
        context
            .cache
            .create_job(
                jobid,
                metadata.clone(),
                context.backend_name.clone(),
                request,
            )
            .await;
        context.cache.prune_finished(Some(&app)).await;
    }
    let announced = match metadata.execute_id.as_deref() {
        Some(execution) => {
            app.state::<AutomationsCache>()
                .bind_job_execution(&context.backend_name, execution, jobid)
                .await
        }
        None => false,
    };
    if !metadata.no_cache && metadata.job_type != JobType::Mount && metadata.should_announce() {
        notify(
            &app,
            metadata.notification(context.backend_name.clone(), Run::Started, announced),
        );
    }
    let output = if options.wait_for_completion {
        Some(
            monitor_job(context, metadata, jobid, app)
                .await
                .map_err(|error| map_or_wrap_job_error(&error))?,
        )
    } else {
        crate::utils::spawn(async move {
            let _ = monitor_job(context, metadata, jobid, app).await;
        });
        None
    };
    Ok(JobSubmission {
        job_id: jobid,
        output,
    })
}

fn is_resync(payload: &Value) -> bool {
    payload["inputs"].as_array().is_some_and(|inputs| {
        inputs
            .iter()
            .any(|input| input["_path"] == sync::BISYNC && input["resync"] == true)
    })
}

/// Turns "resync" off in the profile or the Quick Run whose resync succeeded. It is for one run:
/// left on, every later run would bring back the files that were deleted on one side.
///
/// Boxed: saving re-reads the automations, which start jobs, so the types would never end.
fn end_resync(
    app: AppHandle,
    backend_name: String,
    remote_name: String,
    starter: Starter,
) -> BoxFuture<'static, Result<(), String>> {
    Box::pin(async move {
        match starter {
            Starter::Profile { name } => {
                change_remote_settings(app, remote_name, Some(backend_name), move |saved| {
                    let mut profiles = saved.get("bisyncConfigs")?.clone();
                    let rclone = profiles.get_mut(&name)?.get_mut("rclone")?;
                    rclone.as_object_mut()?.remove("resync")?;
                    Some(json!({ "bisyncConfigs": profiles }))
                })
                .await
            }
            Starter::QuickRun { id, .. } => {
                // The Quick Runs of another backend cannot be reached; its next run ends it.
                if app.state::<BackendManager>().get_active_name().await != backend_name {
                    return Ok(());
                }
                quick_run::end_resync(&app, &id).await
            }
            // The options of a workflow are in its nodes, for its editor to change.
            Starter::Workflow(_) => Ok(()),
        }
    })
}

/// Deletes the temporary Quick Run whose dry run ended, also when nobody waits for it any more.
/// Boxed for the same reason as [`end_resync`].
fn end_temporary(
    app: AppHandle,
    backend_name: String,
    id: String,
) -> BoxFuture<'static, Result<(), String>> {
    Box::pin(async move {
        // The Quick Runs of another backend cannot be reached; the next start deletes it.
        if app.state::<BackendManager>().get_active_name().await != backend_name {
            return Ok(());
        }
        quick_run::end_temporary(&app, &id).await
    })
}

/// The remotes whose logs show a job: the one it is listed under, and the one it writes to, where
/// an error is often looked for.
fn logged_remotes(metadata: &JobMetadata) -> Vec<Cow<'_, str>> {
    let destination = match metadata.job_type {
        JobType::Sync
        | JobType::Copy
        | JobType::Move
        | JobType::Bisync
        | JobType::Check
        | JobType::CryptCheck
        | JobType::Upload
        | JobType::ArchiveCreate
        | JobType::ArchiveExtract => remote_of_path(&metadata.destination),
        // Of these the destination is a name or a path inside the remote.
        _ => None,
    };
    let mut remotes = vec![extract_remote_name_from_fs(&metadata.remote_name)];
    remotes.extend(destination);
    remotes.dedup();
    remotes.retain(|remote| !remote.is_empty());
    remotes
}

/// Adds a step of a job to the logs of its remotes, under the job's ids: rclone counts its jobs
/// from 1 again after a restart, so `jobid` alone can be that of an older job.
pub(super) fn log_job(
    app: &AppHandle,
    backend_name: &str,
    jobid: u64,
    metadata: &JobMetadata,
    level: LogLevel,
    step: &str,
    mut details: Value,
) {
    details["jobid"] = json!(jobid);
    if let Some(id) = &metadata.execute_id {
        details["executeId"] = json!(id);
    }
    log_operation_of(
        app,
        backend_name,
        &logged_remotes(metadata),
        level,
        format!("{} Job {jobid} {step}", metadata.job_type),
        Some(details),
    );
}

/// Adds an operation that got no job to the logs of its remotes, where its error would be missed.
pub(super) fn log_not_started(
    app: &AppHandle,
    backend_name: &str,
    metadata: &JobMetadata,
    error: &str,
    arguments: &Value,
) {
    if metadata.no_cache {
        return;
    }
    log_operation_of(
        app,
        backend_name,
        &logged_remotes(metadata),
        LogLevel::Error,
        format!("{} could not start: {error}", metadata.job_type),
        Some(json!({ "executeId": metadata.execute_id, "arguments": arguments })),
    );
}

async fn send_job_request(
    app: &AppHandle,
    backend_name: &str,
    transport: &dyn RcloneTransport,
    endpoint: &str,
    payload: Value,
    metadata: &JobMetadata,
) -> Result<u64, String> {
    let mut payload = payload;
    // A job is started in the background; rclone answers at once with its id.
    if let Some(request) = payload.as_object_mut() {
        request.insert("_async".to_owned(), json!(true));
    }
    let group = metadata.group_name();
    super::common::ensure_group(&mut payload, &group);
    if endpoint == job::BATCH
        && let Some(inputs) = payload.get_mut("inputs").and_then(Value::as_array_mut)
    {
        for input in inputs {
            super::common::ensure_group(input, &group);
        }
    }

    let jobid = transport
        .rpc(endpoint, Some(&payload))
        .await
        .map_err(|e| crate::localized_error!("backendErrors.request.failed", "error" => e))
        .and_then(|response| parse_job_response(&response))
        .inspect_err(|error| log_not_started(app, backend_name, metadata, error, &payload))?;

    // A call that keeps no cache entry is not an operation of the user.
    if !metadata.no_cache {
        log_job(
            app,
            backend_name,
            jobid,
            metadata,
            LogLevel::Info,
            "started",
            json!({ "arguments": payload }),
        );
    }

    Ok(jobid)
}

/// What a running job of rclone says about itself when its group is one this app made.
fn adoptable_job(status: &Value) -> Option<(u64, JobMetadata, chrono::DateTime<chrono::Utc>)> {
    if status.get("finished").and_then(Value::as_bool) != Some(false) {
        return None;
    }
    let metadata = JobMetadata::from_group(status.get("group")?.as_str()?)?;
    let started = status
        .get("startTime")
        .and_then(Value::as_str)
        .and_then(|time| chrono::DateTime::parse_from_rfc3339(time).ok())
        .map_or_else(chrono::Utc::now, |time| time.with_timezone(&chrono::Utc));
    Some((status.get("id")?.as_u64()?, metadata, started))
}

/// Lists and follows the jobs of the backend's rclone that this app started in an earlier
/// session or that another app started, given the ids `job/list` reports as running.
///
/// rclone keeps no more of a job than its group, so only a job whose group this app made is
/// taken over (see [`JobMetadata::from_group`]). Every rc call is a job of rclone, so the others
/// are the app's own polls and listings, or another client's, and cannot be told apart.
pub(crate) async fn adopt_unknown_jobs(app: &AppHandle, backend: &Backend, running: &[u64]) {
    let context = JobContext::for_backend(app, backend.clone());
    let candidates = context.cache.adoption_candidates(running).await;
    if candidates.is_empty() {
        return;
    }
    let inputs: Vec<Value> = candidates
        .iter()
        .map(|id| json!({ "_path": job::STATUS, "jobid": id }))
        .collect();
    let response = match context
        .transport
        .rpc(job::BATCH, Some(&json!({ "inputs": inputs })))
        .await
    {
        Ok(response) => response,
        Err(error) => {
            warn!("Could not read the jobs of '{}': {error}", backend.name);
            return;
        }
    };
    // The job that started a batch has a lower id than the calls it runs.
    let mut found: Vec<_> = response["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(adoptable_job)
        .collect();
    found.sort_by_key(|(jobid, ..)| *jobid);
    for (jobid, metadata, started) in found {
        let job = JobCache::running_job(
            jobid,
            metadata.clone(),
            context.backend_name.clone(),
            None,
            started,
        );
        if context.cache.adopt_job(job).await {
            info!(
                "Following {} job {jobid} of '{}' that the app did not start in this session",
                metadata.job_type, backend.name
            );
            let context = JobContext::for_backend(app, backend.clone());
            let app = app.clone();
            crate::utils::spawn(async move {
                let _ = monitor_job(context, metadata, jobid, app).await;
            });
        }
    }
}

/// Runs a job and waits for it to end: the output rclone returned, or why the job failed.
pub async fn run_job(
    app: AppHandle,
    endpoint: &str,
    payload: Value,
    metadata: JobMetadata,
    backend: Option<Backend>,
) -> Result<Value, String> {
    let submission = submit_job_with_options(
        app,
        endpoint,
        payload,
        metadata,
        SubmitJobOptions {
            wait_for_completion: true,
            backend,
        },
    )
    .await?;
    Ok(submission.output.unwrap_or_else(|| json!({})))
}

/// The jobs of the selected backend.
async fn selected_jobs(app: &AppHandle) -> Arc<JobCache> {
    app.state::<BackendManager>().job_cache().await
}

pub async fn get_jobs(app: AppHandle) -> Result<Vec<JobInfo>, String> {
    Ok(selected_jobs(&app).await.get_jobs().await)
}

/// A job's stats with the file rows the job lists leave out of a finished job, or `None` when
/// the job (that run of it, when `execute_id` is given) is gone.
pub async fn get_job_stats(
    app: AppHandle,
    jobid: u64,
    execute_id: Option<String>,
) -> Result<Option<Value>, String> {
    Ok(selected_jobs(&app)
        .await
        .job_stats(jobid, execute_id.as_deref())
        .await)
}

/// The file reports a finished sync, copy or move job kept, or `None` when it kept none.
pub async fn get_job_report(app: AppHandle, jobid: u64) -> Result<Option<Value>, String> {
    Ok(selected_jobs(&app)
        .await
        .get_job_report(jobid)
        .await
        .map(|report| (*report).clone()))
}

pub async fn delete_job(app: AppHandle, jobid: u64) -> Result<(), String> {
    info!("Deleting job with ID: {jobid}");
    selected_jobs(&app)
        .await
        .delete_job(jobid, Some(&app))
        .await
}

pub(crate) fn profile_already_running(
    remote: &str,
    profile: Option<&str>,
    job_type: impl std::fmt::Display,
) -> String {
    crate::localized_error!(
        "backendErrors.job.profileAlreadyRunning",
        "remote" => remote,
        "profile" => profile.unwrap_or_default(),
        "jobType" => job_type
    )
}

/// Refuses to start a profile's job beside one that runs: two would write the same destination.
pub(crate) async fn ensure_profile_idle(
    cache: &JobCache,
    metadata: &JobMetadata,
) -> Result<(), String> {
    let activity = cache
        .job_activity(
            &metadata.remote_name,
            &metadata.job_type,
            metadata.profile_name(),
        )
        .await;
    if activity.running {
        return Err(profile_already_running(
            &metadata.remote_name,
            metadata.profile_name(),
            &metadata.job_type,
        ));
    }
    Ok(())
}

/// Runs a failed or stopped job of this session again, as a new job; returns its ID. A batch
/// that partly failed sends only its failed inputs again. The new job carries the request on, so
/// one job is not retried twice.
pub async fn retry_job(app: AppHandle, jobid: u64) -> Result<u64, String> {
    let backend = app.state::<BackendManager>().get_active().await;
    let cache = app.state::<BackendManager>().job_cache_for(&backend.name);
    let request = cache
        .take_retry_request(jobid)
        .await?
        .ok_or_else(|| crate::localized_error!("backendErrors.job.notRetryable"))?;
    let retried = submit_retry(app, backend, &cache, jobid, &request).await;
    if retried.is_err() {
        cache.restore_retry_request(jobid, request).await;
    }
    retried
}

async fn submit_retry(
    app: AppHandle,
    backend: Backend,
    cache: &JobCache,
    jobid: u64,
    request: &JobRequest,
) -> Result<u64, String> {
    let JobRequest {
        endpoint,
        payload,
        mut metadata,
    } = request.clone();
    if metadata.profile_name().is_some() {
        ensure_profile_idle(cache, &metadata).await?;
    }
    // A new execution with its own stats group, so its numbers do not mix with the first run.
    metadata.execute_id = None;
    metadata.group = None;
    info!("Retrying job {jobid} ({})", metadata.job_type);
    submit_job_with_options(
        app,
        &endpoint,
        payload,
        metadata,
        SubmitJobOptions {
            backend: Some(backend),
            ..Default::default()
        },
    )
    .await
    .map(|submission| submission.job_id)
}

/// A successful batch HTTP response may still contain an RC error for job/status.
fn monitor_status(batch: &Value) -> Result<&Value, String> {
    let status = batch
        .get("results")
        .and_then(Value::as_array)
        .and_then(|results| results.first())
        .filter(|value| value.is_object())
        .ok_or_else(|| "Missing job status in batch response".to_string())?;
    if let Some(error) = status
        .get("error")
        .and_then(Value::as_str)
        .filter(|error| !error.is_empty())
    {
        // Finished jobs carry their own failure; the completion handler must see it.
        if status.get("finished").and_then(Value::as_bool) != Some(true) {
            return Err(error.into());
        }
    }
    if status
        .get("status")
        .and_then(Value::as_u64)
        .is_some_and(|code| code >= 400)
    {
        return Err(status
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("Job status request failed")
            .into());
    }
    let finished = status
        .get("finished")
        .and_then(Value::as_bool)
        .ok_or_else(|| "Invalid job status response".to_string())?;
    if finished && status.get("success").and_then(Value::as_bool).is_none() {
        return Err("Missing job completion outcome".into());
    }
    Ok(status)
}

/// One poll: the job's status, and its group's stats with the completed transfers when kept.
struct PolledJob {
    status: Value,
    stats: Option<Value>,
}

/// Takes the parts of a poll's batch response, after checking the job status in it.
fn split_poll(mut batch: Value) -> Result<PolledJob, String> {
    monitor_status(&batch)?;
    let results = batch
        .get_mut("results")
        .and_then(Value::as_array_mut)
        .ok_or_else(|| "Missing job status in batch response".to_string())?;
    let stats = match results.as_mut_slice() {
        [_, stats, history, ..]
            if stats.is_object()
                && stats
                    .get("status")
                    .and_then(Value::as_u64)
                    .is_none_or(|code| code < 400) =>
        {
            let mut stats = stats.take();
            if let Some(history) = history
                .get_mut("transferred")
                .map(Value::take)
                .filter(Value::is_array)
            {
                stats["completed"] = history;
            }
            Some(stats)
        }
        _ => None,
    };
    Ok(PolledJob {
        status: results[0].take(),
        stats,
    })
}

/// rclone forgot the job: it expired after finishing, or the engine restarted and numbers
/// its jobs from 1 again. Waiting longer cannot bring the result back.
fn job_is_gone(error: &str) -> bool {
    error.contains("job not found")
}

async fn monitor_job(
    context: JobContext,
    metadata: JobMetadata,
    jobid: u64,
    app: AppHandle,
) -> Result<Value, String> {
    let transport = &context.transport;
    let job_cache = &context.cache;

    info!(
        "Starting monitoring for job {jobid} ({})",
        metadata.job_type
    );

    let outage_limit = if metadata.no_cache {
        QUERY_OUTAGE_LIMIT
    } else {
        JOB_OUTAGE_LIMIT
    };
    let mut unanswered_since: Option<Instant> = None;
    let mut polls = 0usize;
    let mut failed_files = FailedFiles::default();
    // The engine run that owns the job; a different one answering means the job id was reused.
    let mut engine_run: Option<String> = None;

    let mut inputs = vec![json!({ "_path": job::STATUS, "jobid": jobid })];
    if !metadata.no_cache {
        let group = metadata.group_name();
        inputs.push(json!({ "_path": core::STATS, "group": group }));
        inputs.push(json!({ "_path": core::TRANSFERRED, "group": group }));
    }

    loop {
        if !metadata.no_cache {
            let status = job_cache
                .get_execution_status(jobid, metadata.execute_id.as_deref())
                .await;

            if status.is_none_or(|status| status == JobStatus::Stopped) {
                info!("Monitoring for job {jobid} stopped: execution removed or marked Stopped.");
                return end_unfinished(&context, jobid, &metadata, &app, None, failed_files).await;
            }
        }

        let poll_result = transport
            .rpc(job::BATCH, Some(&json!({ "inputs": &inputs })))
            .await
            .map_err(|error| error.to_string())
            .and_then(split_poll);

        let mut wait = poll_delay(polls, ui_visible(&app));
        match poll_result {
            Ok(PolledJob { status, stats }) => {
                if unanswered_since.take().is_some() {
                    info!("Job {jobid} answers again");
                }
                if let Some(run) = status.get("executeId").and_then(Value::as_str) {
                    let first = engine_run.get_or_insert_with(|| run.to_owned());
                    if first != run {
                        return lost_job(&context, jobid, &metadata, &app, failed_files).await;
                    }
                }
                let finished = status["finished"] == true;
                if !finished
                    && status["executeId"].is_string()
                    && let Some(snapshot) = metadata.vss_session.as_ref()
                    && snapshot.interrupted().await
                {
                    if let Err(error) = transport
                        .rpc_with_timeout(
                            job::STOP,
                            Some(&json!({"jobid": jobid})),
                            Duration::from_secs(3),
                        )
                        .await
                    {
                        warn!("Could not stop VSS job {jobid} after losing its lease: {error}");
                    }
                    let message = crate::localized_error!("backendErrors.backup.vssLeaseLost");
                    return end_unfinished(
                        &context,
                        jobid,
                        &metadata,
                        &app,
                        Some(message),
                        failed_files,
                    )
                    .await;
                }
                let mut last_stats = None;
                if let Some(stats) = stats {
                    failed_files.collect(&stats);
                    if finished {
                        last_stats = Some(stats);
                    } else if job_cache
                        .update_job_stats_for_execution(
                            jobid,
                            metadata.execute_id.as_deref(),
                            stats,
                        )
                        .await
                        .is_err()
                    {
                        return end_unfinished(
                            &context,
                            jobid,
                            &metadata,
                            &app,
                            None,
                            failed_files,
                        )
                        .await;
                    }
                }
                if finished {
                    return handle_job_completion(
                        &context,
                        jobid,
                        &metadata,
                        status,
                        &app,
                        last_stats,
                        failed_files,
                    )
                    .await;
                }
            }
            Err(error) if job_is_gone(&error) => {
                warn!("Job {jobid} is no longer known to rclone: {error}");
                return lost_job(&context, jobid, &metadata, &app, failed_files).await;
            }
            Err(error) => {
                wait = Duration::from_millis(JOB_POLL_INTERVAL_MS);
                if unanswered_since.is_none() {
                    warn!("Job {jobid} does not answer, trying again: {error}");
                }
                if unanswered_since.get_or_insert_with(Instant::now).elapsed() >= outage_limit {
                    // Stop a live snapshot reader only if it still belongs to the observed engine.
                    if metadata.vss_session.is_some()
                        && let Some(run) = engine_run.as_deref()
                        && let Ok(status) = transport
                            .rpc_with_timeout(
                                job::STATUS,
                                Some(&json!({"jobid": jobid})),
                                Duration::from_secs(3),
                            )
                            .await
                        && status["executeId"].as_str() == Some(run)
                        && status["finished"] == false
                    {
                        let _ = transport
                            .rpc_with_timeout(
                                job::STOP,
                                Some(&json!({"jobid": jobid})),
                                Duration::from_secs(3),
                            )
                            .await;
                    }
                    let message = crate::localized_error!("backendErrors.job.monitoringFailed", "error" => error);
                    return end_unfinished(
                        &context,
                        jobid,
                        &metadata,
                        &app,
                        Some(message),
                        failed_files,
                    )
                    .await;
                }
            }
        }

        polls += 1;
        sleep(wait).await;
    }
}

async fn lost_job(
    context: &JobContext,
    jobid: u64,
    metadata: &JobMetadata,
    app: &AppHandle,
    failed_files: FailedFiles,
) -> Result<Value, String> {
    let error = crate::localized_error!("backendErrors.job.lost");
    end_unfinished(context, jobid, metadata, app, Some(error), failed_files).await
}

/// Ends a job that rclone did not report as finished: stopped by the user when there is no
/// error, failed with it otherwise.
async fn end_unfinished(
    context: &JobContext,
    jobid: u64,
    metadata: &JobMetadata,
    app: &AppHandle,
    error: Option<String>,
    failed_files: FailedFiles,
) -> Result<Value, String> {
    let status = match error {
        Some(error) => json!({"finished": true, "success": false, "error": error}),
        None => json!({"finished": true, "success": false, "stopped": true}),
    };
    handle_job_completion(context, jobid, metadata, status, app, None, failed_files).await
}

async fn handle_job_completion(
    context: &JobContext,
    jobid: u64,
    metadata: &JobMetadata,
    mut job_status: Value,
    app: &AppHandle,
    last_stats: Option<Value>,
    mut failed_files: FailedFiles,
) -> Result<Value, String> {
    let mut outcome = resolve_job_outcome(&job_status, &metadata.job_type, &metadata.source);
    if let Some(snapshot) = metadata.vss_session.as_ref()
        && (!outcome.success || !metadata.vss_chain_continues)
        && let Err(error) = snapshot.finish().await
    {
        outcome.success = false;
        outcome.stopped = false;
        outcome.error_msg = Some(error);
        job_status["success"] = json!(false);
        job_status["error"] = json!(outcome.error_msg);
    }

    if !metadata.no_cache {
        let final_stats =
            collect_final_stats(context.transport.as_ref(), metadata, last_stats).await;
        failed_files.collect(&final_stats);
        if !outcome.success && !outcome.stopped {
            failed_files.describe(&final_stats, &mut job_status);
        }
        if let Err(error) = persist_final_job_state(
            context,
            jobid,
            metadata,
            &outcome,
            final_stats,
            job_status.get("output"),
        )
        .await
        {
            log::debug!("Job {jobid} final state no longer belongs in the cache: {error}");
        }
    } else {
        crate::rclone::state::job::spawn_stats_cleanup_by_group(
            context.transport.clone(),
            &metadata.group_name(),
        );
    }

    if outcome.success
        && metadata.resync
        && let Some(starter) = metadata.starter.clone()
    {
        let ended = end_resync(
            app.clone(),
            context.backend_name.clone(),
            metadata.remote_name.clone(),
            starter,
        );
        // Saving waits for a backend switch, which must not hold up what waits for this job.
        crate::utils::spawn(async move {
            if let Err(error) = ended.await {
                warn!("Could not turn off resync after job {jobid}: {error}");
            }
        });
    }

    if metadata.dry_run
        && let Some(id) = starter::quick_run_id(metadata.starter.as_ref())
    {
        let ended = end_temporary(app.clone(), context.backend_name.clone(), id.to_owned());
        crate::utils::spawn(async move {
            if let Err(error) = ended.await {
                warn!("Could not delete the temporary quick run of job {jobid}: {error}");
            }
        });
    }

    let announced = crate::services::automation::engine::finish_job_execution(
        app,
        &context.backend_name,
        metadata.execute_id.as_deref(),
        &outcome,
    )
    .await;

    dispatch_job_completion_effects(
        app,
        &context.backend_name,
        jobid,
        metadata,
        &outcome,
        &job_status,
        announced,
    );

    match failure_message(&outcome) {
        Some(error) => Err(error),
        None => Ok(job_status
            .get_mut("output")
            .map_or_else(|| json!({}), Value::take)),
    }
}

/// What the waiter for a job receives when it did not succeed.
fn failure_message(outcome: &JobOutcome) -> Option<String> {
    if outcome.success {
        return None;
    }
    Some(outcome.error_msg.clone().unwrap_or_else(|| {
        if outcome.stopped {
            crate::localized_error!("backendErrors.job.stopped")
        } else {
            crate::localized_error!("backendErrors.job.failed")
        }
    }))
}

/// The files of a job that rclone could not transfer, each with its error. rclone keeps only the
/// last 100 files of a job, so they are collected while it runs.
#[derive(Default)]
struct FailedFiles(Vec<Value>);

impl FailedFiles {
    fn collect(&mut self, stats: &Value) {
        for file in stats["completed"].as_array().into_iter().flatten() {
            if self.0.len() == MAX_ITEMS {
                return;
            }
            let error = file["error"].as_str().unwrap_or_default();
            if !error.is_empty() && !self.0.iter().any(|known| known["name"] == file["name"]) {
                self.0.push(json!({ "name": file["name"], "error": error }));
            }
        }
    }

    /// Adds the files to what the log says of a failed job, with the number of all its errors:
    /// it can have more than are listed.
    fn describe(self, stats: &Value, job_status: &mut Value) {
        if !self.0.is_empty() {
            job_status["failedFiles"] = Value::Array(self.0);
        }
        if let Some(errors) = stats["errors"].as_u64().filter(|errors| *errors > 0) {
            job_status["errorCount"] = json!(errors);
        }
    }
}

/// How a job ended, for its log. Of a batch in which some inputs failed it names only those, as
/// an entry keeps just the start of a list.
fn logged_status(job_status: &Value, job_type: &JobType) -> Value {
    let mut status = job_status.clone();
    if let Some(Value::Array(results)) = status.pointer_mut("/output/results")
        && results
            .iter()
            .any(|result| batch_failure(result, job_type).is_some())
    {
        results.retain(|result| batch_failure(result, job_type).is_some());
    }
    status
}

async fn persist_final_job_state(
    context: &JobContext,
    jobid: u64,
    metadata: &JobMetadata,
    outcome: &JobOutcome,
    mut final_stats: Value,
    raw_output: Option<&Value>,
) -> Result<(), String> {
    let job_cache = &context.cache;
    if !final_stats.is_object() {
        final_stats = json!({});
    }
    let check_output = match &metadata.job_type {
        JobType::Check => raw_output,
        JobType::CryptCheck => outcome.cryptcheck_output.as_ref(),
        _ => None,
    };
    if let (Some(obj), Some(output)) = (final_stats.as_object_mut(), check_output) {
        obj.insert("checkOutput".to_string(), output.clone());
    }
    let had_errors = !outcome.success
        || final_stats
            .get("errors")
            .and_then(Value::as_u64)
            .is_some_and(|errors| errors > 0);
    job_cache
        .complete_job_for_execution(
            jobid,
            metadata.execute_id.as_deref(),
            outcome.success,
            outcome.error_msg.as_deref().map(map_or_wrap_job_error),
            final_stats
                .as_object()
                .is_some_and(|stats| !stats.is_empty())
                .then_some(final_stats),
            job_report(&metadata.job_type, raw_output, had_errors),
        )
        .await?;
    if !outcome.success
        && let Some(output) = raw_output
    {
        job_cache
            .narrow_retry_request(jobid, metadata.execute_id.as_deref(), output)
            .await?;
    }
    Ok(())
}

fn dispatch_job_completion_effects(
    app: &AppHandle,
    backend_name: &str,
    jobid: u64,
    metadata: &JobMetadata,
    outcome: &JobOutcome,
    job_status: &Value,
    announced_by_automation: bool,
) {
    if outcome.stopped {
        info!("{} Job {jobid} stopped by user.", metadata.job_type);
    }
    // A call that keeps no cache entry is not an operation of the user: no log, no notification.
    if metadata.no_cache {
        return;
    }
    let send = |run| {
        if metadata.should_announce() {
            notify(
                app,
                metadata.notification(backend_name.to_string(), run, announced_by_automation),
            )
        }
    };
    let log = |level, step: &str| {
        log_job(
            app,
            backend_name,
            jobid,
            metadata,
            level,
            step,
            json!({ "status": logged_status(job_status, &metadata.job_type) }),
        )
    };
    if outcome.stopped {
        log(LogLevel::Info, "stopped");
        send(Run::Stopped);
    } else if let Some(raw_err) = failure_message(outcome) {
        log(LogLevel::Error, &format!("failed: {raw_err}"));
        send(Run::Failed(map_or_wrap_job_error(&raw_err)));
    } else {
        log(LogLevel::Info, "completed successfully");
        if metadata.job_type != JobType::Mount {
            send(Run::Completed);
        }
    }
}

async fn collect_final_stats(
    transport: &dyn RcloneTransport,
    metadata: &JobMetadata,
    last_stats: Option<Value>,
) -> Value {
    let params = json!({ "group": metadata.group_name() });
    let (mut stats, transferred) = match last_stats {
        Some(stats) if stats.get("completed").is_some_and(Value::is_array) => return stats,
        Some(stats) if stats.as_object().is_some_and(|stats| !stats.is_empty()) => {
            let transferred = transport.rpc(core::TRANSFERRED, Some(&params)).await;
            (stats, transferred)
        }
        _ => {
            let (stats, transferred) = tokio::join!(
                transport.rpc(core::STATS, Some(&params)),
                transport.rpc(core::TRANSFERRED, Some(&params)),
            );
            (stats.unwrap_or_else(|_| json!({})), transferred)
        }
    };

    if let Ok(mut data) = transferred
        && let Some(history) = data.get_mut("transferred").map(Value::take)
        && history.is_array()
        && let Some(stats) = stats.as_object_mut()
    {
        stats.insert("completed".to_string(), history);
    }

    stats
}

pub async fn stop_job(app: AppHandle, jobid: u64) -> Result<(), String> {
    let backend = app.state::<BackendManager>().get_active().await;
    stop_job_on_backend(app, backend, jobid).await
}

/// Stop the running `job_type` job that `profile_name` started on `remote_name`.
pub async fn stop_job_profile(
    app: AppHandle,
    remote_name: String,
    profile_name: String,
    job_type: JobType,
) -> Result<(), String> {
    let backend = app.state::<BackendManager>().get_active().await;
    let running = app
        .state::<BackendManager>()
        .job_cache_for(&backend.name)
        .get_active_jobs()
        .await
        .into_iter()
        .find(|j| {
            j.remote_name == remote_name
                && j.job_type == job_type
                && starter::profile_name(j.starter.as_ref()) == Some(profile_name.as_str())
        })
        .ok_or_else(|| {
            crate::localized_error!(
                "backendErrors.job.profileNotRunning",
                "remote" => remote_name,
                "profile" => profile_name,
                "jobType" => job_type
            )
        })?;
    stop_job_on_backend(app, backend, running.jobid).await
}

pub(crate) async fn stop_job_on_backend(
    app: AppHandle,
    backend: Backend,
    jobid: u64,
) -> Result<(), String> {
    let context = JobContext::for_backend(&app, backend);
    let transport = &context.transport;
    let job_cache = &context.cache;

    // A job of this process ends itself, as stopped or as it had already ended.
    if job_cache.cancel_own_job(jobid).await? {
        return Ok(());
    }

    let stop_result = transport
        .rpc_with_timeout(
            job::STOP,
            Some(&json!({ "jobid": jobid })),
            Duration::from_secs(10),
        )
        .await;

    match stop_result {
        Ok(_) => {}
        Err(BackendError::Rpc {
            status: 500,
            message,
            ..
        }) if message.contains("job not found") => {
            warn!("Job {jobid} not found in rclone, marking as stopped.");
        }
        Err(e) => {
            let error = e.to_string();
            error!("Failed to stop job {jobid}: {error}");
            return Err(error);
        }
    }

    job_cache.stop_job(jobid).await?;

    info!("Stopped job {jobid}");
    Ok(())
}

pub async fn stop_jobs_by_group(app: AppHandle, group: String) -> Result<(), String> {
    let context = JobContext::active(&app).await;
    let transport = &context.transport;
    let job_cache = &context.cache;

    info!("Stopping all jobs in group: {group}");

    let running: Vec<u64> = job_cache
        .get_active_jobs()
        .await
        .into_iter()
        .filter(|job| job.group == group)
        .map(|job| job.jobid)
        .collect();
    // A group the cache knows no job of can still hold rclone's (a file browser's list reads).
    let mut rclone_jobs = running.is_empty();
    for &jobid in &running {
        // A job of this process stops its own requests and ends itself.
        if !job_cache.cancel_own_job(jobid).await? {
            rclone_jobs = true;
        }
    }

    if rclone_jobs {
        let stop_result = transport
            .rpc_with_timeout(
                job::STOPGROUP,
                Some(&json!({ "group": group })),
                Duration::from_secs(10),
            )
            .await;

        match stop_result {
            Ok(_) => {}
            Err(BackendError::Rpc { ref message, .. }) if message.contains("no jobs in group") => {}
            Err(e) => {
                let error = e.to_string();
                error!("Failed to stop jobs in group {group}: {error}");
                return Err(error);
            }
        }
    }

    // Also the jobs that joined the group meanwhile: rclone stopped them too.
    for job in job_cache.get_active_jobs().await {
        if job.group == group {
            let _ = job_cache.stop_job(job.jobid).await;
        }
    }

    info!("All jobs in group '{group}' stopped");
    Ok(())
}

pub async fn submit_batch_job_with_options(
    app: AppHandle,
    inputs: Vec<Value>,
    metadata: JobMetadata,
    options: SubmitJobOptions,
) -> Result<u64, String> {
    submit_job_with_options(
        app,
        job::BATCH,
        json!({ "inputs": inputs }),
        metadata,
        options,
    )
    .await
    .map(|submission| submission.job_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::settings::AppSettingsManager;

    fn copy_batch() -> Value {
        json!({
            "_async": true,
            "_group": "copy/drive_first",
            "_config": {"Transfers": 2},
            "inputs": [
                {"_path": "operations/copyfile", "srcFs": "/home", "srcRemote": "a", "_group": "copy/drive_first"},
                {"_path": "operations/copyfile", "srcFs": "/home", "srcRemote": "b"},
                {"_path": "sync/copy", "srcFs": "/home/c", "dstFs": "drive:c"},
            ]
        })
    }

    #[test]
    fn a_request_is_kept_for_a_retry_without_the_first_runs_stats_group() {
        let metadata = JobMetadata::new("drive", JobType::Copy, vec![], "drive:");
        let request = JobRequest::for_retry(job::BATCH, &copy_batch(), &metadata).unwrap();
        assert!(request.payload.get("_group").is_none());
        assert!(request.payload["inputs"][0].get("_group").is_none());
        assert_eq!(request.payload["_config"], json!({"Transfers": 2}));
        assert_eq!(request.payload["inputs"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn mounts_quick_runs_workflow_nodes_staged_uploads_and_uncached_calls_keep_no_request() {
        let payload = json!({});
        let base = JobMetadata::new("drive", JobType::Sync, vec![], "/home");
        let profile = base.clone().with_starter(Some(Starter::Profile {
            name: "daily".into(),
        }));
        assert!(JobRequest::for_retry(job::BATCH, &payload, &base).is_some());
        assert!(JobRequest::for_retry(job::BATCH, &payload, &profile).is_some());

        let mount = JobMetadata::new("drive", JobType::Mount, vec![], "/mnt");
        let quick_run = base.clone().with_starter(Some(Starter::QuickRun {
            id: "qr".into(),
            name: "Nightly".into(),
            workflow: None,
        }));
        let uncached = base.clone().with_no_cache(true);
        let staged = base.clone().with_source_removed(true);
        for metadata in [mount, quick_run, uncached, staged] {
            assert!(JobRequest::for_retry(job::BATCH, &payload, &metadata).is_none());
        }
    }

    #[test]
    fn a_retry_of_a_batch_sends_only_the_inputs_rclone_reported_failed() {
        let metadata = JobMetadata::new("drive", JobType::Copy, vec![], "drive:");
        let request = JobRequest::for_retry(job::BATCH, &copy_batch(), &metadata).unwrap();
        let output = json!({"results": [
            {},
            {
                "error": "connection reset",
                "status": 500,
                "path": "operations/copyfile",
                "input": {"srcFs": "/home", "srcRemote": "b", "_group": "copy/drive_first"}
            },
            // A sync that ran lists the files it could not copy under `error`; it did not fail.
            {"error": [], "missingOnSrc": []},
        ]});
        let retry = request.after_failure(&output);
        assert_eq!(
            retry.payload["inputs"],
            json!([{"_path": "operations/copyfile", "srcFs": "/home", "srcRemote": "b"}])
        );
        assert_eq!(retry.payload["_config"], json!({"Transfers": 2}));
    }

    #[test]
    fn a_retry_sends_everything_again_when_rclone_named_no_failed_part() {
        let metadata = JobMetadata::new("drive", JobType::Copy, vec![], "drive:");
        let batch = JobRequest::for_retry(job::BATCH, &copy_batch(), &metadata).unwrap();
        for output in [json!({}), json!({"results": [{}, {}, {}]})] {
            let retry = batch.after_failure(&output);
            assert_eq!(retry.payload, batch.payload);
        }

        let sync = JobRequest::for_retry(
            crate::rclone::endpoints::sync::SYNC,
            &json!({"srcFs": "/a", "dstFs": "drive:a"}),
            &metadata,
        )
        .unwrap();
        let output = json!({"results": [{"error": "x", "path": "p", "input": {}}]});
        assert_eq!(sync.after_failure(&output).payload, sync.payload);
    }

    #[test]
    fn a_job_is_polled_quickly_at_first_and_then_at_the_regular_pace() {
        let waits = |visible| {
            (0..7)
                .map(|poll| poll_delay(poll, visible).as_millis() as u64)
                .collect::<Vec<_>>()
        };
        assert_eq!(waits(true), [50, 100, 200, 350, 500, 500, 500]);
        // A short job is noticed as fast with no window open; a long one is followed slower.
        assert_eq!(waits(false), [50, 100, 200, 350, 2000, 2000, 2000]);
        assert!(
            JOB_FIRST_POLLS_MS
                .iter()
                .all(|wait| *wait < JOB_POLL_INTERVAL_MS)
        );
    }

    #[test]
    fn monitor_validates_inner_rc_status_and_completion_fields() {
        for batch in [
            json!({}),
            json!({"results": []}),
            json!({"results": [null]}),
            json!({"results": [{"status": 500, "error": "job not found"}]}),
            json!({"results": [{"finished": true}]}),
            json!({"results": [{"finished": "yes"}]}),
        ] {
            assert!(monitor_status(&batch).is_err(), "{batch}");
        }
        for status in [
            json!({"finished": false}),
            json!({"finished": true, "success": false, "error": "copy failed"}),
            json!({"finished": true, "success": true, "error": ""}),
        ] {
            assert_eq!(
                monitor_status(&json!({"results": [status.clone()]})).unwrap(),
                &status
            );
        }
    }

    #[test]
    fn automatic_stats_groups_are_isolated_and_explicit_groups_are_preserved() {
        let copy_url = JobMetadata::new("drive:", JobType::CopyUrl, vec![], "dst:");
        assert_eq!(copy_url.group_name(), "rcm/copyurl/-/drive%3A/-/-");
        let mut first = JobMetadata::new("drive", JobType::Sync, vec!["src:".into()], "dst:")
            .with_starter(Some(Starter::profile("daily")));
        let mut second = first.clone();
        first.prepare_execution();
        second.prepare_execution();
        assert_ne!(first.group_name(), second.group_name());
        assert_ne!(first.execute_id, second.execute_id);
        assert!(first.group_name().starts_with("rcm/sync/-/drive/p:daily/"));
        let prepared = first.group_name();
        first.prepare_execution();
        assert_eq!(first.group_name(), prepared);

        let mut explicit = second.with_group(Some("shared".into()));
        let execution = explicit.execute_id.clone();
        explicit.prepare_execution();
        assert_eq!(explicit.group_name(), "shared");
        assert_eq!(explicit.execute_id, execution);
    }

    fn run_of(id: &str, name: &str, node: &str) -> starter::WorkflowRun {
        starter::WorkflowRun::new(id, name, node, vec![])
    }

    #[test]
    fn a_group_names_the_job_it_belongs_to() {
        let starters = [
            None,
            Some(Starter::profile("Günlük / yedek: 100%_a")),
            Some(Starter::quick_run("qr-1", "Nightly: a/b", None)),
            Some(Starter::quick_run(
                "qr-1",
                "Nightly",
                Some(run_of("wf-1", "Flow: 1", "n/1")),
            )),
            Some(Starter::Workflow(run_of("wf-1", "Flow: 1", "n/1"))),
        ];
        for starter in starters {
            for origin in [None, Some(Origin::FileManager), Some(Origin::Workflow)] {
                let mut job =
                    JobMetadata::new("my_drive:/x", JobType::ArchiveCreate, vec![], "dst:")
                        .with_starter(starter.clone())
                        .with_origin(origin.clone());
                job.prepare_execution();
                let group = job.group_name();
                assert_eq!(group.matches('/').count(), 5, "{group}");

                let read = JobMetadata::from_group(&group).expect(&group);
                assert_eq!(read.remote_name, "my_drive:/x");
                assert_eq!(read.job_type, JobType::ArchiveCreate);
                assert_eq!(read.origin, origin);
                assert_eq!(read.execute_id, job.execute_id);
                assert_eq!(read.group.as_deref(), Some(group.as_str()));
                assert_eq!(read.starter, starter);
                assert!(read.adopted);
            }
        }
    }

    #[test]
    fn the_workflows_that_led_to_a_job_are_not_in_its_group() {
        let mut job = JobMetadata::new("drive", JobType::Sync, vec![], "").with_starter(Some(
            Starter::Workflow(starter::WorkflowRun::new("b", "B", "n", vec!["a".into()])),
        ));
        job.prepare_execution();
        let read = JobMetadata::from_group(&job.group_name()).unwrap();
        assert_eq!(read.starter, Some(Starter::Workflow(run_of("b", "B", "n"))));
    }

    #[test]
    fn only_a_group_this_app_made_is_read() {
        let mut job = JobMetadata::new("drive", JobType::Sync, vec![], "");
        job.prepare_execution();
        let group = job.group_name();
        assert!(JobMetadata::from_group(&group).is_some());

        for other in [
            "job/12",
            "sync/drive/daily_0123456789abcdef0123456789abcdef",
            "upload-group",
            "filemanager/properties-1",
            "",
            "rcm",
            "rcm/sync/-/drive/-",
            &format!("{group}/more"),
            "rcm/nonsense/-/drive/-/-",
            "rcm/sync/nonsense/drive/-/-",
            "rcm/sync/-/drive/x:1/-",
            "rcm/sync/-/drive/w:a:b/-",
            "rcm/sync/-/drive/p:%FF/-",
        ] {
            assert!(JobMetadata::from_group(other).is_none(), "{other}");
        }
        // A query is never listed, so it is never taken over.
        let query = JobMetadata::for_query("drive", "drive:", JobType::Size, None, None);
        assert!(query.group_name().starts_with("rcm-query/"));
        assert!(JobMetadata::from_group(&query.group_name()).is_none());
    }

    #[test]
    fn a_running_job_of_this_app_is_adoptable_and_nothing_else_is() {
        let mut job = JobMetadata::new("drive", JobType::Copy, vec![], "")
            .with_starter(Some(Starter::profile("daily")));
        job.prepare_execution();
        let group = job.group_name();
        let status = |finished: bool, group: &str| {
            json!({
                "id": 7, "finished": finished, "group": group,
                "startTime": "2026-12-13T10:00:00.5+01:00",
            })
        };

        let (id, metadata, started) = adoptable_job(&status(false, &group)).unwrap();
        assert_eq!(id, 7);
        assert_eq!(metadata.profile_name(), Some("daily"));
        assert_eq!(started.to_rfc3339(), "2026-12-13T09:00:00.500+00:00");
        // Nothing announces a job the app did not start now.
        assert!(!metadata.should_announce());
        assert!(job.should_announce());

        assert!(adoptable_job(&status(true, &group)).is_none());
        assert!(adoptable_job(&status(false, "job/7")).is_none());
        assert!(adoptable_job(&json!({"error": "job not found", "status": 500})).is_none());
    }

    #[test]
    fn a_job_on_local_paths_is_announced_by_its_source() {
        let metadata = JobMetadata::new("", JobType::Download, vec!["/data/a.txt".into()], "/tmp");
        let shown = format!(
            "{:?}",
            metadata.notification("Local".into(), Run::Started, false)
        );
        assert!(shown.contains("remote: \"/data/a.txt\""), "{shown}");
    }

    #[test]
    fn notifications_preserve_job_identity_and_operation_fields() {
        let metadata = JobMetadata::new(
            "drive",
            JobType::Copy,
            vec!["src:a".into(), "src:b".into()],
            "dst:",
        )
        .with_starter(Some(Starter::profile("daily")))
        .with_origin(Some(Origin::Dashboard));
        for run in [
            Run::Started,
            Run::Completed,
            Run::Failed("failure".into()),
            Run::Stopped,
        ] {
            let shown = format!("{:?}", metadata.notification("backend".into(), run, false));
            for value in ["backend", "drive", "daily", "src:a, src:b", "dst:"] {
                assert!(shown.contains(value), "{shown}");
            }
        }
    }

    /// An app whose backend `NAS` is an rclone at `port`; each call is a separate app, as a
    /// restarted app or another computer would be.
    async fn app_for_rclone(port: u16, directory: &std::path::Path) -> (AppHandle, Backend) {
        use crate::services::settings::{AppSettingsManager, schema::AppSettings};
        use crate::utils::types::state::RcloneState;

        let settings: AppSettingsManager = rcman::SettingsManager::builder("job-test", "1.0.0")
            .with_config_dir(directory)
            .with_schema::<AppSettings>()
            .with_sub_settings(rcman::SubSettingsConfig::new("remotes").with_profiles())
            .build()
            .unwrap();
        let backend = Backend::new_remote("NAS", "127.0.0.1", port);
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        app.manage(settings);
        app.manage(AutomationsCache::new());
        app.manage(RcloneState::new(
            reqwest::Client::new(),
            Arc::new(RoutingTransport::new(app.clone())),
        ));
        (app, backend)
    }

    #[test]
    fn only_a_bisync_that_rebuilds_its_listings_is_a_resync() {
        let batch = |input: Value| json!({ "inputs": [input] });
        assert!(is_resync(&batch(
            json!({"_path": "sync/bisync", "resync": true})
        )));
        assert!(!is_resync(&batch(
            json!({"_path": "sync/bisync", "resync": false})
        )));
        assert!(!is_resync(&batch(json!({"_path": "sync/bisync"}))));
        assert!(!is_resync(&batch(
            json!({"_path": "sync/sync", "resync": true})
        )));
        assert!(!is_resync(&json!({})));
    }

    #[tokio::test]
    async fn a_resync_that_succeeded_is_turned_off_where_it_was_saved() {
        use crate::services::settings::schema::AppSettings;

        let directory = tempfile::tempdir().unwrap();
        let settings: AppSettingsManager = rcman::SettingsManager::builder("job-test", "1.0.0")
            .with_config_dir(directory.path())
            .with_schema::<AppSettings>()
            .with_sub_settings(rcman::SubSettingsConfig::new("remotes").with_profiles())
            .with_sub_settings(rcman::SubSettingsConfig::singlefile("quick_runs").with_profiles())
            .with_sub_settings(rcman::SubSettingsConfig::singlefile("workflows").with_profiles())
            .build()
            .unwrap();
        let bisync = |resync: bool| {
            json!({
                "app": {"cronEnabled": true, "cronExpression": "0 * * * *"},
                "rclone": {"path1": "/notes", "path2": "gdrive:notes", "resync": resync},
            })
        };
        settings
            .sub_settings("remotes")
            .unwrap()
            .set(
                "gdrive",
                &json!({"name": "gdrive", "bisyncConfigs": {"notes": bisync(true), "other": bisync(true)}}),
            )
            .unwrap();
        settings
            .sub_settings("quick_runs")
            .unwrap()
            .set(
                "qr",
                &json!({
                    "id": "qr", "name": "Notes", "operationType": "bisync",
                    "remoteName": "gdrive", "config": bisync(true),
                }),
            )
            .unwrap();
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        app.manage(settings);
        app.manage(AutomationsCache::new());
        let scheduler = crate::services::automation::engine::AutomationScheduler::new();
        scheduler.initialize(app.clone()).await.unwrap();
        scheduler.start().await.unwrap();
        app.manage(scheduler);
        app.manage(crate::services::automation::watcher::WatcherManager::new());
        app.manage(crate::services::automation::runtime::RuntimeTasks::default());

        let end = |backend: &str, starter| {
            end_resync(app.clone(), backend.into(), "gdrive".into(), starter)
        };
        let saved = |kind: &str, name: &str| -> Value {
            app.state::<AppSettingsManager>()
                .sub_settings(kind)
                .unwrap()
                .get_value(name)
                .unwrap()
        };

        // The settings of the backend that is selected now are not the ones that ran.
        assert!(end("NAS", Starter::profile("notes")).await.is_err());
        end("NAS", Starter::quick_run("qr", "Notes", None))
            .await
            .unwrap();
        assert_eq!(
            saved("quick_runs", "qr")["config"]["rclone"]["resync"],
            true
        );

        end("Local", Starter::profile("notes")).await.unwrap();
        let profiles = &saved("remotes", "gdrive")["bisyncConfigs"];
        assert!(profiles["notes"]["rclone"].get("resync").is_none());
        assert_eq!(profiles["notes"]["rclone"]["path2"], "gdrive:notes");
        assert_eq!(profiles["notes"]["app"]["cronExpression"], "0 * * * *");
        assert_eq!(profiles["other"]["rclone"]["resync"], true);

        // Two that end at the same moment do not undo each other's change.
        app.state::<AppSettingsManager>()
            .sub_settings("remotes")
            .unwrap()
            .set(
                "gdrive",
                &json!({"name": "gdrive", "bisyncConfigs": {"notes": bisync(true), "other": bisync(true)}}),
            )
            .unwrap();
        let (notes, other) = tokio::join!(
            end("Local", Starter::profile("notes")),
            end("Local", Starter::profile("other")),
        );
        notes.unwrap();
        other.unwrap();
        let profiles = &saved("remotes", "gdrive")["bisyncConfigs"];
        for name in ["notes", "other"] {
            assert!(profiles[name]["rclone"].get("resync").is_none(), "{name}");
        }

        end("Local", Starter::quick_run("qr", "Notes", None))
            .await
            .unwrap();
        let rclone = &saved("quick_runs", "qr")["config"]["rclone"];
        assert!(rclone.get("resync").is_none());
        assert_eq!(rclone["path1"], "/notes");

        // A Quick Run made for one dry run goes when that ends, any other one stays.
        app.state::<AppSettingsManager>()
            .sub_settings("quick_runs")
            .unwrap()
            .set(
                "preview",
                &json!({
                    "id": "preview", "name": "Notes (test)", "operationType": "bisync",
                    "remoteName": "gdrive",
                    "config": {"app": {"temporary": true}, "rclone": {"dry_run": true}},
                }),
            )
            .unwrap();
        for (backend, id, left) in [
            ("NAS", "preview", true),
            ("Local", "qr", true),
            ("Local", "preview", false),
            ("Local", "preview", false),
        ] {
            end_temporary(app.clone(), backend.into(), id.into())
                .await
                .unwrap();
            let found = app
                .state::<AppSettingsManager>()
                .sub_settings("quick_runs")
                .unwrap()
                .get_value(id)
                .is_ok();
            assert_eq!(found, left, "{backend} {id}");
        }

        // Deleted while it ran.
        end("Local", Starter::profile("gone")).await.unwrap();
        end("Local", Starter::quick_run("gone", "Gone", None))
            .await
            .unwrap();
    }

    /// Starts a real `rclone rcd`. Run with `cargo test -p rclone-manager-core --lib -- --ignored real_rclone`.
    async fn real_rclone(directory: &std::path::Path) -> (tokio::process::Child, u16) {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let child = tokio::process::Command::new("rclone")
            .args([
                "rcd",
                "--rc-no-auth",
                "--rc-addr",
                &format!("127.0.0.1:{port}"),
            ])
            .env("RCLONE_CONFIG", directory.join("rclone.conf"))
            .kill_on_drop(true)
            .spawn()
            .expect("rclone must be on PATH");
        for _ in 0..100 {
            if tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .is_ok()
            {
                return (child, port);
            }
            sleep(Duration::from_millis(100)).await;
        }
        panic!("rclone did not start");
    }

    #[tokio::test]
    #[ignore = "starts a real rclone"]
    async fn real_rclone_a_restarted_app_follows_the_jobs_it_started_and_only_those() {
        let directory = tempfile::tempdir().unwrap();
        let (_rclone, port) = real_rclone(directory.path()).await;
        let source = directory.path().join("src");
        std::fs::create_dir_all(&source).unwrap();
        std::fs::write(source.join("big.bin"), vec![7u8; 4_000_000]).unwrap();
        let slow = |destination: &str| {
            json!({
                "srcFs": source, "dstFs": directory.path().join(destination),
            })
        };
        // The limit is global to the rclone, not a setting of a call.
        reqwest::Client::new()
            .post(format!("http://127.0.0.1:{port}/core/bwlimit"))
            .json(&json!({"rate": "200k"}))
            .send()
            .await
            .unwrap();

        // The first app starts a job as a profile; another client starts one without our group.
        let (first, backend) = app_for_rclone(port, &directory.path().join("first")).await;
        let metadata = JobMetadata::new("NAS", JobType::Copy, vec![], "")
            .with_starter(Some(Starter::profile("nightly: a/b")))
            .with_origin(Some(Origin::Dashboard));
        let submission = submit_job_with_options(
            first.clone(),
            job::BATCH,
            {
                let mut call = slow("ours");
                call["_path"] = json!("sync/copy");
                json!({ "inputs": [call] })
            },
            metadata,
            SubmitJobOptions {
                backend: Some(backend.clone()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let foreign = reqwest::Client::new()
            .post(format!("http://127.0.0.1:{port}/sync/copy"))
            .json(&{
                let mut call = slow("foreign");
                call["_async"] = json!(true);
                call
            })
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap()["jobid"]
            .as_u64()
            .unwrap();

        // The app restarts: a new one knows nothing. It lists rclone's running jobs.
        let (second, _) = app_for_rclone(port, &directory.path().join("second")).await;
        let cache = second.state::<BackendManager>().job_cache_for("NAS");
        let transport = RoutingTransport::for_backend(second.clone(), backend.clone());
        let mut adopted = None;
        for _ in 0..4 {
            let list = transport.rpc(job::LIST, None).await.unwrap();
            let running: Vec<u64> = serde_json::from_value(list["runningIds"].clone()).unwrap();
            adopt_unknown_jobs(&second, &backend, &running).await;
            adopted = cache.get_job(submission.job_id).await;
            if adopted.is_some() {
                break;
            }
            sleep(Duration::from_millis(600)).await;
        }
        let adopted = adopted.expect("the job of the first app is followed");
        assert_eq!(adopted.status, JobStatus::Running);
        assert_eq!(adopted.job_type, JobType::Copy);
        assert_eq!(adopted.remote_name, "NAS");
        assert_eq!(adopted.starter, Some(Starter::profile("nightly: a/b")));
        assert_eq!(adopted.origin, Some(Origin::Dashboard));
        assert!(
            adopted.group.starts_with("rcm/copy/dashboard/NAS/p:"),
            "{}",
            adopted.group
        );
        assert!(
            cache.get_job(foreign).await.is_none(),
            "another client's job is not listed"
        );
        // The call the batch runs is a job of rclone too, but it is the same work.
        assert_eq!(cache.get_jobs().await.len(), 1);

        // It is followed: its progress arrives and a stop ends it.
        sleep(Duration::from_secs(2)).await;
        assert!(
            cache
                .get_job(submission.job_id)
                .await
                .unwrap()
                .stats
                .is_some()
        );
        stop_job_on_backend(second.clone(), backend.clone(), submission.job_id)
            .await
            .unwrap();
        assert_eq!(
            cache.get_job(submission.job_id).await.unwrap().status,
            JobStatus::Stopped
        );
        transport
            .rpc(job::STOP, Some(&json!({"jobid": foreign})))
            .await
            .unwrap();
    }

    /// Refuses the first calls, as when the network is down, then says the job succeeded.
    struct Outage(std::sync::atomic::AtomicUsize);

    #[async_trait::async_trait]
    impl RcloneTransport for Outage {
        async fn kind(&self) -> crate::rclone::backend::transport::TransportKind {
            crate::rclone::backend::transport::TransportKind::HttpDaemon
        }
        async fn rpc(&self, _: &str, _: Option<&Value>) -> Result<Value, BackendError> {
            use std::sync::atomic::Ordering::Relaxed;
            if self
                .0
                .try_update(Relaxed, Relaxed, |left| left.checked_sub(1))
                .is_ok()
            {
                return Err(BackendError::NotConnected("refused".into()));
            }
            Ok(json!({"results": [
                {"finished": true, "success": true, "output": {}}, {"bytes": 1}, {"transferred": []}
            ]}))
        }
        async fn read_file(
            &self,
            _: &str,
            _: &str,
            _: u64,
            _: u64,
        ) -> Result<Vec<u8>, BackendError> {
            unreachable!()
        }
    }

    #[tokio::test]
    async fn a_listed_job_outlives_a_short_outage_and_a_query_gives_up() {
        for no_cache in [false, true] {
            let app = AppHandle::default();
            app.manage(AutomationsCache::new());
            let cache = Arc::new(JobCache::new());
            let mut metadata =
                JobMetadata::new("drive", JobType::Copy, vec![], "").with_no_cache(no_cache);
            metadata.adopted = true;
            metadata.prepare_execution();
            cache
                .create_job(7, metadata.clone(), "NAS".into(), None)
                .await;
            let context = JobContext {
                backend_name: "NAS".into(),
                transport: Arc::new(Outage(5.into())),
                cache: cache.clone(),
            };
            let result = monitor_job(context, metadata, 7, app).await;
            assert_eq!(result.is_ok(), !no_cache, "{result:?}");
            if !no_cache {
                assert_eq!(cache.get_job(7).await.unwrap().status, JobStatus::Completed);
            }
        }
    }

    #[tokio::test]
    async fn a_job_rclone_refuses_is_in_the_log_of_its_remote() {
        use crate::rclone::state::log::LogCache;

        for (no_cache, entries) in [(false, 1), (true, 0)] {
            let app = AppHandle::default();
            app.manage(LogCache::new(10));
            let metadata =
                JobMetadata::new("drive:", JobType::Copy, vec![], "").with_no_cache(no_cache);
            let payload = json!({ "srcFs": "drive:", "pass": "hunter2" });
            let result = send_job_request(
                &app,
                "NAS",
                &Outage(1.into()),
                "sync/copy",
                payload,
                &metadata,
            )
            .await;
            assert!(result.is_err());
            let log = app.state::<LogCache>().get("NAS", "drive");
            assert_eq!(log.len(), entries);
            for entry in log {
                assert!(entry.message.contains("could not start"), "{entry:?}");
                let arguments = &entry.context.as_ref().unwrap()["arguments"];
                assert_eq!(arguments["srcFs"], "drive:");
                assert_eq!(arguments["pass"], "[REDACTED]");
            }
        }
    }

    #[test]
    fn a_failed_file_stays_known_after_rclone_dropped_it_from_its_list() {
        let mut files = FailedFiles::default();
        files.collect(&json!({ "completed": [{ "name": "bad.txt", "error": "denied" }] }));
        files.collect(&json!({ "completed": [
            { "name": "bad.txt", "error": "denied" },
            { "name": "ok.txt", "error": "" },
        ]}));
        let mut status = json!({});
        files.describe(&json!({ "errors": 2, "completed": [] }), &mut status);
        assert_eq!(
            status,
            json!({ "failedFiles": [{ "name": "bad.txt", "error": "denied" }], "errorCount": 2 })
        );
    }

    #[test]
    fn the_log_of_a_batch_names_the_inputs_that_failed() {
        let mut results = vec![json!({}); 500];
        results[400] = json!({ "error": "denied", "status": 500, "path": "operations/copyfile" });
        let failed = json!([results[400].clone()]);
        let status = json!({ "output": { "results": results } });
        let logged = logged_status(&status, &JobType::Copy);
        assert_eq!(logged["output"]["results"], failed);
    }

    #[test]
    fn a_job_is_logged_at_its_remote_and_at_the_one_it_writes_to() {
        for (job_type, destination, expected) in [
            (JobType::Copy, "onedrive:docs", vec!["drive", "onedrive"]),
            (JobType::Copy, "one,x='a/b':docs", vec!["drive", "one"]),
            (JobType::Move, "drive:other", vec!["drive"]),
            (JobType::Sync, r"D:\\backup", vec!["drive"]),
            (JobType::Sync, ":s3,env_auth=true:b", vec!["drive"]),
            (JobType::Rename, "a:b.txt", vec!["drive"]),
        ] {
            let metadata = JobMetadata::new("drive:", job_type, vec![], destination);
            assert_eq!(logged_remotes(&metadata), expected, "{destination}");
        }
    }

    #[tokio::test]
    async fn a_failed_job_logs_the_files_that_failed() {
        use crate::rclone::state::log::LogCache;

        let app = AppHandle::default();
        app.manage(LogCache::new(10));
        app.manage(AutomationsCache::new());
        let metadata = JobMetadata::new("drive", JobType::Copy, vec![], "");
        let cache = Arc::new(JobCache::new());
        cache
            .create_job(7, metadata.clone(), "NAS".into(), None)
            .await;
        let context = JobContext {
            backend_name: "NAS".into(),
            transport: Arc::new(Outage(0.into())),
            cache,
        };
        let stats = json!({ "completed": [
            { "name": "ok.txt", "error": "" },
            { "name": "bad.txt", "error": "permission denied", "size": 3 },
        ]});
        let status = json!({ "finished": true, "success": false, "error": "1 error" });
        let result = handle_job_completion(
            &context,
            7,
            &metadata,
            status,
            &app,
            Some(stats),
            FailedFiles::default(),
        )
        .await;
        assert!(result.is_err());
        let log = app.state::<LogCache>().get("NAS", "drive");
        assert_eq!(
            log[0].context.as_ref().unwrap()["status"]["failedFiles"],
            json!([{ "name": "bad.txt", "error": "permission denied" }])
        );
    }

    async fn run_backend_switch_during_submission(batch: bool, success: bool) {
        use crate::rclone::backend::types::Backend;
        use crate::services::settings::{AppSettingsManager, schema::AppSettings};
        use crate::utils::test_rc::{read_request, respond};
        use crate::utils::types::state::RcloneState;

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let directory = tempfile::tempdir().unwrap();
        let settings: AppSettingsManager = rcman::SettingsManager::builder("job-test", "1.0.0")
            .with_config_dir(directory.path())
            .with_schema::<AppSettings>()
            .with_sub_settings(rcman::SubSettingsConfig::new("remotes").with_profiles())
            .with_sub_settings(rcman::SubSettingsConfig::singlefile("backend").with_profiles())
            .with_sub_settings(rcman::SubSettingsConfig::singlefile("quick_runs").with_profiles())
            .with_sub_settings(rcman::SubSettingsConfig::singlefile("workflows").with_profiles())
            .build()
            .unwrap();
        let manager = BackendManager::new();
        manager
            .add(
                &settings,
                Backend::new_remote("A", "127.0.0.1", listener.local_addr().unwrap().port()),
                crate::rclone::backend::CopySources::default(),
            )
            .await
            .unwrap();
        // B must never receive a request. A connection attempt to port 0 fails the test.
        manager
            .add(
                &settings,
                Backend::new_remote("B", "127.0.0.1", 0),
                crate::rclone::backend::CopySources::default(),
            )
            .await
            .unwrap();
        manager.switch_to(&settings, "A").await.unwrap();
        let app = AppHandle::default();
        app.manage(manager);
        app.manage(settings);
        app.manage(AutomationsCache::new());
        // The fake server switches backends, which writes settings files, before it answers the
        // submission; on a loaded Windows runner that alone can take seconds.
        app.manage(RcloneState::new(
            reqwest::Client::builder()
                .timeout(Duration::from_secs(30))
                .build()
                .unwrap(),
            Arc::new(RoutingTransport::new(app.clone())),
        ));
        let manager = app.state::<BackendManager>();
        let automations = app.state::<AutomationsCache>();
        let remote: crate::utils::types::remotes::RemoteSettings = serde_json::from_value(json!({
            "syncConfigs": {"daily": {"app":{"cronEnabled":true,"cronExpression":"0 0 1 1 *"}, "rclone":{"srcFs":"gdrive:","dstFs":"/tmp/backup"}}}
        })).unwrap();
        app.state::<AppSettingsManager>()
            .sub_settings("remotes")
            .unwrap()
            .set("gdrive", &remote)
            .unwrap();
        let automation_id = automations
            .add_or_update_automation_for_remote("A", "gdrive", &remote)
            .await
            .unwrap()
            .added
            .remove(0)
            .id;
        let execution = automations
            .try_start_automation(&automation_id, "A", None, true)
            .await
            .unwrap()
            .unwrap()
            .execution_id;
        let metadata = make_meta(None, Some("daily")).with_execute_id(execution.clone());
        let b_cache = manager.job_cache_for("B");
        b_cache
            .create_job(7, metadata.clone(), "B".into(), None)
            .await;
        b_cache
            .update_job_stats(7, json!({"bytes": 999}))
            .await
            .unwrap();

        let server_app = app.clone();
        let server = crate::utils::spawn(async move {
            let mut groups = Vec::new();
            let mut request_index = 0;
            while request_index < 2 {
                let (mut stream, _) = listener.accept().await.unwrap();
                let (path, body) = read_request(&mut stream).await.unwrap();
                let response = if path == "/core/version" {
                    json!({"os": "linux"})
                } else if path == "/operations/stat" {
                    assert!(batch);
                    json!({"item": {"IsDir": true}})
                } else {
                    if request_index == 0 {
                        // Switch while job submission is in flight, before the job ID exists.
                        let manager = server_app.state::<BackendManager>();
                        let settings = server_app.state::<AppSettingsManager>();
                        manager.switch_to(settings.inner(), "B").await.unwrap();
                    }
                    let group = body.get("_group").or_else(|| {
                        body["inputs"]
                            .as_array()
                            .and_then(|inputs| inputs.iter().find_map(|input| input.get("group")))
                    });
                    groups.push(group.cloned());
                    let response = match request_index {
                        0 => {
                            assert_eq!(path, if batch { "/job/batch" } else { "/sync/sync" });
                            assert!(
                                body["_group"]
                                    .as_str()
                                    .is_some_and(|group| !group.is_empty())
                            );
                            if batch {
                                for input in body["inputs"].as_array().unwrap() {
                                    assert_eq!(input["_group"], body["_group"]);
                                }
                            }
                            json!({"jobid": 7})
                        }
                        1 => {
                            assert_eq!(path, "/job/batch");
                            json!({"results": [
                            {"finished": true, "success": success, "error": if success { "" } else { "failed to get token - please run: rclone config reconnect gdrive: - unauthorized" }, "output": if batch { json!({"owner": "A", "results": [{"combined": ["+ new.txt", "- old.txt"]}]}) } else { json!({"owner": "A", "combined": ["+ new.txt", "- old.txt"]}) }},
                                {"bytes": 123}, {"transferred": []}
                            ]})
                        }
                        _ => panic!("unexpected extra RPC: {path}"),
                    };
                    request_index += 1;
                    response
                };
                respond(&mut stream, 200, response).await;
            }
            groups
        });

        let expected_status = if success {
            JobStatus::Completed
        } else {
            JobStatus::Failed
        };
        let a_cache = manager.job_cache_for("A");
        tokio::time::timeout(Duration::from_secs(60), async {
            if batch {
                assert_eq!(
                    super::super::sync::start_profile_batch(
                        app.clone(),
                        crate::utils::types::remotes::OperationType::Sync,
                        crate::utils::types::remotes::ProfileParams {
                            remote_name: "gdrive".into(),
                            profile_name: "daily".into(),
                            backend_name: Some("A".into()),
                            source: Some(Origin::Automation),
                            no_cache: None,
                            scoped_targets: None,
                            execute_id: execution.clone(),
                        },
                    )
                    .await
                    .unwrap(),
                    7
                );
            } else {
                let result = submit_job_with_options(
                    app.clone(),
                    "sync/sync",
                    json!({"_async": true}),
                    metadata,
                    SubmitJobOptions {
                        wait_for_completion: true,
                        ..Default::default()
                    },
                )
                .await;
                if success {
                    let submission = result.unwrap();
                    assert_eq!(submission.job_id, 7);
                    assert_eq!(submission.output.unwrap()["owner"], "A");
                } else {
                    assert!(result.is_err());
                }
            }
            let groups = server.await.unwrap();
            // Submission and polling must use the same execution group.
            assert_eq!(groups[0], groups[1]);
            assert_eq!(groups.len(), 2);
            loop {
                if a_cache
                    .get_job(7)
                    .await
                    .is_some_and(|j| j.status == expected_status)
                {
                    break;
                }
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("job did not finish on its original backend");
        assert_eq!(
            a_cache.get_job(7).await.unwrap().stats.unwrap()["bytes"],
            123
        );
        assert_eq!(a_cache.get_job(7).await.unwrap().execute_id, execution);
        // What the user reads about the failure, on the job and on the automation that started it.
        let expected_error = (!success).then(
            || crate::localized_error!("backendErrors.remote.authExpired", "remote" => "gdrive"),
        );
        assert_eq!(a_cache.get_job(7).await.unwrap().error, expected_error);
        assert_eq!(
            automations
                .get_automation(&automation_id)
                .await
                .unwrap()
                .last_error,
            expected_error
        );
        // The reports rclone returned stay with the job on its own backend, whether it worked or not.
        let finished = a_cache.get_job(7).await.unwrap();
        assert_eq!(finished.report_counts.unwrap()["combined"], 2);
        assert_eq!(
            a_cache.get_job_report(7).await.unwrap()["combined"][1],
            "- old.txt"
        );
        assert!(b_cache.get_job_report(7).await.is_none());
        let automation = automations.get_automation(&automation_id).await.unwrap();
        assert!(automation.current_job_id.is_none());
        assert!(automation.execution_id.is_none());
        assert_eq!(automation.success_count, u64::from(success));
        assert_eq!(automation.failure_count, u64::from(!success));
        let b_job = b_cache.get_job(7).await.unwrap();
        assert_eq!(b_job.status, JobStatus::Running);
        assert_eq!(b_job.stats.unwrap()["bytes"], 999);
        let settings = app.state::<AppSettingsManager>();
        manager.switch_to(settings.inner(), "A").await.unwrap();
        assert_eq!(
            manager.job_cache().await.get_job(7).await.unwrap().status,
            expected_status
        );
    }

    #[test]
    fn a_poll_is_split_without_losing_stats_or_history() {
        let batch = json!({"results": [
            {"finished": false, "executeId": "run-1"},
            {"bytes": 5},
            {"transferred": [{"name": "a.txt"}]},
        ]});
        let polled = split_poll(batch).unwrap();
        assert_eq!(polled.status["executeId"], "run-1");
        let stats = polled.stats.unwrap();
        assert_eq!(stats["bytes"], 5);
        assert_eq!(stats["completed"][0]["name"], "a.txt");

        // A failed stats call or a status-only poll keeps the status and drops the stats.
        let failed_stats = json!({"results": [
            {"finished": false},
            {"status": 500, "error": "no group"},
            {"transferred": []},
        ]});
        assert!(split_poll(failed_stats).unwrap().stats.is_none());
        let status_only = json!({"results": [{"finished": false}]});
        assert!(split_poll(status_only).unwrap().stats.is_none());
        // Without a history the stats come through as rclone returned them.
        let no_history =
            json!({"results": [{"finished": false}, {"bytes": 1}, {"transferred": "x"}]});
        let stats = split_poll(no_history).unwrap().stats.unwrap();
        assert!(stats.get("completed").is_none());
    }

    #[test]
    fn a_poll_with_a_missing_job_is_an_error_that_stops_the_monitor() {
        let batch = json!({"results": [{"status": 500, "error": "job not found"}]});
        let error = split_poll(batch).err().unwrap();
        assert!(job_is_gone(&error));
        assert!(!job_is_gone("connection refused"));
    }

    #[test]
    fn waiters_get_a_localized_error_for_stopped_and_failed_jobs() {
        let outcome = |success, stopped, error: Option<&str>| JobOutcome {
            success,
            stopped,
            error_msg: error.map(str::to_string),
            cryptcheck_output: None,
        };
        assert_eq!(failure_message(&outcome(true, false, None)), None);
        assert_eq!(
            failure_message(&outcome(false, false, Some("boom"))).as_deref(),
            Some("boom")
        );
        let stopped = failure_message(&outcome(false, true, None)).unwrap();
        assert!(stopped.contains("backendErrors.job.stopped"));
        let failed = failure_message(&outcome(false, false, None)).unwrap();
        assert!(failed.contains("backendErrors.job.failed"));
    }

    #[tokio::test]
    async fn single_job_keeps_backend_when_selection_changes_during_submission() {
        run_backend_switch_during_submission(false, true).await;
    }

    #[tokio::test]
    async fn awaited_job_failure_returns_error_after_backend_switch() {
        run_backend_switch_during_submission(false, false).await;
    }

    #[tokio::test]
    async fn profile_batch_failure_preserves_execution_and_backend() {
        run_backend_switch_during_submission(true, false).await;
    }

    #[tokio::test]
    async fn profile_batch_success_preserves_execution_and_backend() {
        run_backend_switch_during_submission(true, true).await;
    }

    fn make_meta(origin: Option<Origin>, profile: Option<&str>) -> JobMetadata {
        JobMetadata::new("gdrive:", JobType::Sync, vec!["src".to_string()], "dst")
            .with_origin(origin)
            .with_starter(profile.map(Starter::profile))
    }

    fn job(meta: &JobMetadata, run: Run) -> JobEvent {
        let NotificationEvent::Job(job, _) = meta.notification("test-backend".into(), run, true)
        else {
            panic!("expected a job event");
        };
        job
    }

    #[test]
    fn test_started_event() {
        let job = job(
            &make_meta(Some(Origin::FileManager), Some("daily")),
            Run::Started,
        );
        assert_eq!(job.target.backend, "test-backend");
        assert_eq!(job.target.remote, "gdrive:");
        assert_eq!(job.target.profile, Some("daily".to_string()));
        assert_eq!(job.job_type, JobType::Sync);
        assert_eq!(job.origin, Origin::FileManager);
        assert!(job.automation_run);
    }

    #[test]
    fn test_completed_event_defaults_origin_to_system() {
        let job = job(&make_meta(None, None), Run::Completed);
        assert_eq!(job.target.profile, None);
        assert_eq!(job.origin, Origin::Internal);
    }

    #[test]
    fn simulated_workflow_jobs_do_not_announce_but_other_jobs_still_do() {
        let workflow_job = JobMetadata::new("gdrive:", JobType::Sync, vec!["src".into()], "dst")
            .with_starter(Some(Starter::Workflow(starter::WorkflowRun::new(
                "workflow-id",
                "Nightly backup",
                "copy-node",
                vec![],
            ))))
            .with_dry_run(true);
        assert!(!workflow_job.should_announce());

        let workflow_job = workflow_job.with_dry_run(false);
        assert!(workflow_job.should_announce());

        let standalone_dry_run =
            JobMetadata::new("gdrive:", JobType::Sync, vec!["src".into()], "dst")
                .with_dry_run(true);
        assert!(standalone_dry_run.should_announce());
    }
}
