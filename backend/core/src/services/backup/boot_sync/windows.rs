use std::collections::BTreeSet;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{
    BootSyncApprovalState, BootSyncRequest, BootSyncStatus, BootSyncTaskDetails, BootSyncTaskState,
    plan::{PlanError, SyncPlan},
};
use crate::context::AppHandle;
use crate::rclone::backend::{BackendManager, routing_transport::RoutingTransport};
use crate::rclone::binaries::util::compute_sha256;
use crate::rclone::commands::common::resolve_profile_settings;
use crate::services::{paths::AppPaths, settings::AppSettingsManager};
use crate::utils::app::windows_mutex::NamedMutex;
use crate::utils::types::remotes::{OperationType, ProfileConfig, RemoteSettings};

const RUN_ARG: &str = "--run-windows-boot-sync";
const WORKSPACE: &str = "RCloneManagerBootSync";
const PLAN_FILE: &str = "approval.json";
const CONFIG_FILE: &str = "rclone.conf";
const KEY_FILE: &str = "config.dpapi";
const MAX_CONFIG: u64 = 8 * 1024 * 1024;
const MAX_PLAN: u64 = 128 * 1024;
const BOOT_DELAY_STEP_SECS: u64 = 30;
const TASK_EXECUTION_LIMIT: &str = "PT12H";
const BOOT_SYNC_RETRIES: u8 = 2;
const BOOT_SYNC_RETRY_DELAY: Duration = Duration::from_secs(60);

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CheckedFile {
    path: PathBuf,
    sha256: String,
}

impl CheckedFile {
    fn new(path: PathBuf) -> Result<Self, String> {
        let sha256 = compute_sha256(&path).map_err(|e| e.to_string())?;
        Ok(Self { path, sha256 })
    }

    fn matches(&self) -> bool {
        self.path.is_absolute() && compute_sha256(&self.path).is_ok_and(|hash| hash == self.sha256)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Approval {
    owner_sid: String,
    profile: CheckedFile,
    engine: CheckedFile,
    #[serde(default, rename = "config_hash", skip_serializing)]
    _legacy_config_hash: Option<serde::de::IgnoredAny>,
    #[serde(default)]
    executable: Option<PathBuf>,
    plan: SyncPlan,
    #[serde(default = "initial_boot_delay")]
    boot_delay_secs: u64,
}

pub async fn status(
    app: &AppHandle,
    remote: &str,
    profile: &str,
    backend: &str,
) -> Result<BootSyncStatus, String> {
    let active = app
        .state::<BackendManager>()
        .get_active_checked(Some(backend))
        .await?;
    let supported = active.is_local;
    let mut status = BootSyncStatus {
        supported,
        prepared: false,
        task_path: None,
        task_result: None,
        task_state: None,
        task_details: None,
        approval_state: None,
    };
    if !supported {
        return Ok(status);
    }
    let root = profile_dir(app, remote, profile)?;
    let engine = crate::services::check_binaries::read_rclone_binary(app);
    crate::utils::spawn_blocking(move || {
        if !root.join(PLAN_FILE).is_file() {
            return Ok(status);
        }
        // Show the actual running program and Windows identity independently
        // of the two editable files the standard user controls.
        let exe = std::env::current_exe().map_err(|_| setup_failed())?;
        let sid = standard_user_sid()?;
        let task_path = task_file(&root)?;
        let approval = read_approval(&root).ok();
        let delay = approval
            .as_ref()
            .map_or_else(initial_boot_delay, |a| a.boot_delay_secs);
        let expected = task_details(&root, &exe, &sid, delay)?;
        let matching_identity = approval.as_ref().filter(|approval| {
            approval
                .task_details(&root)
                .is_ok_and(|saved| saved == expected)
        });
        let (state, result) = if matching_identity.is_some() {
            task::status(&task_name(&root)?, &expected, &task_path)
                .unwrap_or((BootSyncTaskState::Unavailable, None))
        } else {
            (BootSyncTaskState::Mismatch, None)
        };
        status.prepared = true;
        status.task_path = Some(task_path);
        status.task_details = approval.as_ref().map(|_| expected);
        status.task_result = result;
        status.task_state = Some(state);
        status.approval_state = Some(
            matching_identity.map_or(BootSyncApprovalState::Invalid, |approval| {
                approval.validity(&engine)
            }),
        );
        Ok(status)
    })
    .await
    .map_err(|_| setup_failed())?
}

impl Approval {
    fn task_details(&self, root: &Path) -> Result<BootSyncTaskDetails, String> {
        let executable = match &self.executable {
            Some(path) => path.clone(),
            None => std::env::current_exe().map_err(|_| setup_failed())?,
        };
        task_details(root, &executable, &self.owner_sid, self.boot_delay_secs)
    }

    fn validity(&self, engine: &Path) -> BootSyncApprovalState {
        if self.plan.validate().is_err() {
            BootSyncApprovalState::Invalid
        } else if engine != self.engine.path || !self.profile.matches() || !self.engine.matches() {
            BootSyncApprovalState::ReapprovalRequired
        } else {
            BootSyncApprovalState::Current
        }
    }
}

fn setup_failed() -> String {
    crate::localized_error!("backendErrors.bootSync.setupFailed")
}

fn read_approval(root: &Path) -> io::Result<Approval> {
    serde_json::from_slice(&read_limited(&root.join(PLAN_FILE), MAX_PLAN)?)
        .map_err(io::Error::other)
}

fn task_registered(root: &Path) -> Result<bool, String> {
    task::with_registered(&task_name(root)?, |task| Ok(task.is_some())).map_err(|_| setup_failed())
}

pub async fn forget(
    app: &AppHandle,
    remote: &str,
    profile: &str,
    backend: &str,
) -> Result<(), String> {
    let active = app
        .state::<BackendManager>()
        .get_active_checked(Some(backend))
        .await?;
    if !active.is_local {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.unsupported"
        ));
    }
    let root = profile_dir(app, remote, profile)?;
    crate::utils::spawn_blocking(move || {
        let (_, _lock) = lock_boot_schedule(&root)?;
        if !root.exists() {
            return Ok(());
        }
        let _runner = lock_runner(&root).map_err(|_| setup_failed())?;
        if task_registered(&root)? {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.removeTaskFirst"
            ));
        }
        remove_enrollment_files(&root, &task_file(&root)?).map_err(|_| setup_failed())?;
        fs::remove_dir(&root)
            .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
        if let Some(parent) = root.parent() {
            let _ = fs::remove_dir(parent);
            if let Some(workspace) = parent.parent() {
                let _ = fs::remove_dir(workspace);
            }
        }
        Ok(())
    })
    .await
    .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?
}

pub async fn prepare(app: &AppHandle, request: BootSyncRequest) -> Result<PathBuf, String> {
    let BootSyncRequest {
        remote,
        profile,
        backend,
        config_path,
        config_password,
    } = request;
    let active = app
        .state::<BackendManager>()
        .get_active_checked(Some(&backend))
        .await?;
    if !active.is_local || config_password.is_empty() {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.unsupported"
        ));
    }
    if let Some(live) = active
        .config_path
        .as_deref()
        .and_then(|path| fs::canonicalize(path).ok())
        && fs::canonicalize(&config_path).is_ok_and(|dedicated| dedicated == live)
    {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.encryptedConfigRequired"
        ));
    }
    let (plan, approval) = resolve_approval(app, &remote, &profile, &backend).await?;
    let engine = crate::services::check_binaries::read_rclone_binary(app);
    let root = profile_dir(app, &remote, &profile)?;
    let exe = std::env::current_exe().map_err(|_| setup_failed())?;
    crate::utils::spawn_blocking(move || {
        prepare_files(
            root,
            plan,
            approval,
            engine,
            config_path,
            config_password,
            exe,
        )
    })
    .await
    .map_err(|_| setup_failed())?
}

pub async fn reapprove(
    app: &AppHandle,
    remote: &str,
    profile: &str,
    backend: &str,
) -> Result<(), String> {
    let (plan, saved_profile) = resolve_approval(app, remote, profile, backend).await?;
    let root = profile_dir(app, remote, profile)?;
    let engine = crate::services::check_binaries::read_rclone_binary(app);
    crate::utils::spawn_blocking(move || {
        let owner = standard_user_sid()?;
        let (_, _schedule) = lock_boot_schedule(&root)?;
        let _runner = lock_runner(&root).map_err(|_| setup_failed())?;
        let mut approval = read_approval(&root).map_err(|_| setup_failed())?;
        let expected = approval.task_details(&root)?;
        let current = std::env::current_exe().map_err(|_| setup_failed())?;
        if owner != approval.owner_sid || current.to_str() != Some(&expected.command) {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.taskDefinitionChanged"
            ));
        }
        let matches = task::with_registered(&task_name(&root)?, |task| {
            task.map_or(Ok(true), |task| task::matches_details(task, &expected))
        })
        .map_err(|_| setup_failed())?;
        if !matches {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.taskDefinitionChanged"
            ));
        }
        if !engine.is_absolute() {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.approvalChanged"
            ));
        }
        let new_engine = CheckedFile::new(engine).map_err(|_| setup_failed())?;
        let key = read_limited(&root.join(KEY_FILE), MAX_PLAN)
            .and_then(|bytes| dpapi::unprotect(&bytes))
            .map_err(|_| crate::localized_error!("backendErrors.bootSync.configPasswordInvalid"))?;
        let key = std::str::from_utf8(&key)
            .map_err(|_| crate::localized_error!("backendErrors.bootSync.configPasswordInvalid"))?;
        let config = root.join(CONFIG_FILE);
        if !read_limited(&config, MAX_CONFIG).is_ok_and(|content| is_encrypted_config(&content)) {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.encryptedConfigRequired"
            ));
        }
        check_config_remotes(&new_engine.path, &root, &config, key, &plan)?;
        if !saved_profile.matches() || !new_engine.matches() {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.approvalChanged"
            ));
        }
        approval.profile = saved_profile;
        approval.plan = plan;
        approval.engine = new_engine;
        approval.executable = Some(current);
        replace_approval(&root, &approval).map_err(|_| setup_failed())
    })
    .await
    .map_err(|_| setup_failed())?
}

async fn resolve_approval(
    app: &AppHandle,
    remote: &str,
    profile: &str,
    backend: &str,
) -> Result<(SyncPlan, CheckedFile), String> {
    let active = app
        .state::<BackendManager>()
        .get_active_checked(Some(backend))
        .await?;
    if !active.is_local || !valid_entry(remote) {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.unsupported"
        ));
    }
    let settings = app.state::<AppSettingsManager>();
    let store = settings
        .sub_settings("remotes")
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let remote_file = store
        .directory()
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?
        .join(format!("{remote}.json"));
    // Hash the saved profile and its shared options before and after the resolver reads it.
    // The boot worker can then verify it without opening or unlocking the app vault.
    let approved_profile = CheckedFile::new(remote_file)
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let remote_settings = RemoteSettings::load(settings.inner(), remote)?;
    let saved = remote_settings
        .get_configs(OperationType::Sync)
        .and_then(|profiles| profiles.get(profile))
        .ok_or_else(|| crate::localized_error!("backendErrors.bootSync.unsupported"))?;
    if saved.app.use_vss {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.vssRequired"
        ));
    }
    if contains_runtime_macros(saved)
        || crate::services::settings::rclone_backend::load_backend_options(app)
            .await?
            .as_object()
            .is_none_or(|blocks| !blocks.is_empty())
    {
        // The one-shot command cannot silently omit application-wide overrides or
        // replace a run-time archive path with the date it was approved.
        return Err(crate::localized_error!(
            "backendErrors.bootSync.unsupported"
        ));
    }
    let resolved =
        resolve_profile_settings(app, remote, profile, OperationType::Sync, Some(backend)).await?;
    let transport = RoutingTransport::for_backend(app.clone(), resolved.backend);
    let schema = transport
        .rpc(
            crate::rclone::endpoints::options::INFO,
            Some(&serde_json::json!({"blocks": "main,filter"})),
        )
        .await
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let plan = SyncPlan::from_profile(resolved.params, &schema).map_err(|err| match err {
        PlanError::VssRequired => crate::localized_error!("backendErrors.bootSync.vssRequired"),
        PlanError::Unsupported => crate::localized_error!("backendErrors.bootSync.unsupported"),
    })?;
    if !approved_profile.matches() {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.approvalChanged"
        ));
    }

    Ok((plan, approved_profile))
}

fn prepare_files(
    root: PathBuf,
    plan: SyncPlan,
    profile: CheckedFile,
    engine: PathBuf,
    config_path: PathBuf,
    config_password: String,
    exe: PathBuf,
) -> Result<PathBuf, String> {
    let owner_sid = standard_user_sid()?;
    if !engine.is_absolute() || !config_path.is_absolute() {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.unsupported"
        ));
    }
    let engine = CheckedFile::new(engine)
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let config = read_limited(&config_path, MAX_CONFIG)
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    if !is_encrypted_config(&config) {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.encryptedConfigRequired"
        ));
    }
    let key = dpapi::protect(config_password.as_bytes())
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let (workspace, _lock) = lock_boot_schedule(&root)?;
    let boot_delay_secs = available_boot_delay(workspace)
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let approval = Approval {
        owner_sid,
        profile,
        engine,
        _legacy_config_hash: None,
        executable: Some(exe.clone()),
        plan,
        boot_delay_secs,
    };
    let xml = task_xml(&root, &exe, &approval.owner_sid, boot_delay_secs)?;
    let task_path = task_file(&root)?;
    let parent = root
        .parent()
        .ok_or_else(|| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    fs::create_dir_all(parent)
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    create_private_directory(&root, &approval.owner_sid).map_err(|_| setup_failed())?;
    let result = (|| -> Result<(), String> {
        let failed = || crate::localized_error!("backendErrors.bootSync.setupFailed");
        let boot_config = root.join(CONFIG_FILE);
        write_new(&boot_config, &config).map_err(|_| failed())?;
        check_config_remotes(
            &approval.engine.path,
            &root,
            &boot_config,
            &config_password,
            &approval.plan,
        )?;
        if !approval.profile.matches() || !approval.engine.matches() {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.approvalChanged"
            ));
        }
        write_new(&root.join(KEY_FILE), &key).map_err(|_| failed())?;
        write_new(&task_path, xml.as_bytes()).map_err(|_| failed())?;
        let serialized = serde_json::to_vec(&approval).map_err(|_| failed())?;
        write_new(&root.join(PLAN_FILE), &serialized).map_err(|_| failed())
    })();
    if let Err(error) = result {
        let _ = fs::remove_dir_all(&root);
        return Err(error);
    }
    Ok(task_path)
}

fn check_config_remotes(
    engine: &Path,
    root: &Path,
    config: &Path,
    key: &str,
    plan: &SyncPlan,
) -> Result<(), String> {
    // listremotes reads the config without contacting its storage endpoints.
    let invalid_password =
        || crate::localized_error!("backendErrors.bootSync.configPasswordInvalid");
    let output = rclone_command(engine, root, config, key)
        .arg("listremotes")
        .stdout(Stdio::piped())
        .output()
        .map_err(|_| invalid_password())?;
    if !output.status.success() {
        return Err(invalid_password());
    }
    let list = std::str::from_utf8(&output.stdout).map_err(|_| setup_failed())?;
    let missing = plan.missing_remotes(list);
    if !missing.is_empty() {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.configRemotesMissing",
            "remotes" => missing.join(", ")
        ));
    }
    Ok(())
}

fn initial_boot_delay() -> u64 {
    BOOT_DELAY_STEP_SECS
}

fn lock_boot_schedule(root: &Path) -> Result<(&Path, NamedMutex), String> {
    let failed = || crate::localized_error!("backendErrors.bootSync.setupFailed");
    let workspace = root.parent().and_then(Path::parent).ok_or_else(failed)?;
    let key = digest(workspace.to_string_lossy().to_lowercase().as_bytes());
    let lock = NamedMutex::acquire(&format!(r"Global\RCloneManagerBootSync.{key}"), 10_000)
        .map_err(|_| failed())?;
    Ok((workspace, lock))
}

// Tasks using stored Windows credentials can fail to log on when several boot
// triggers fire together. Keep the approved profiles for this user spaced apart.
fn available_boot_delay(workspace: &Path) -> io::Result<u64> {
    let mut reserved = BTreeSet::new();
    let installs = match fs::read_dir(workspace) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(initial_boot_delay()),
        Err(error) => return Err(error),
    };
    for install in installs {
        let install = install?;
        if !is_hex(&install.file_name().to_string_lossy(), 16) || !install.file_type()?.is_dir() {
            continue;
        }
        for profile in fs::read_dir(install.path())? {
            let profile = profile?;
            if !is_hex(&profile.file_name().to_string_lossy(), 24) || !profile.file_type()?.is_dir()
            {
                continue;
            }
            match read_approval(&profile.path()) {
                Ok(approval) => {
                    reserved.insert(approval.boot_delay_secs);
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound => (),
                Err(error) => return Err(error),
            }
        }
    }
    let mut delay = initial_boot_delay();
    while reserved.contains(&delay) {
        delay += BOOT_DELAY_STEP_SECS;
    }
    Ok(delay)
}

fn profile_dir(app: &AppHandle, remote: &str, profile: &str) -> Result<PathBuf, String> {
    let local = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or_else(|| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let config = AppPaths::from_app_handle(app)?.config_dir;
    let install = digest(config.to_string_lossy().to_lowercase().as_bytes());
    let pair = serde_json::to_vec(&(remote, profile))
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let id = digest(&pair);
    Ok(local.join(WORKSPACE).join(&install[..16]).join(&id[..24]))
}

fn lock_runner(root: &Path) -> io::Result<NamedMutex> {
    let key = digest(root.to_string_lossy().to_lowercase().as_bytes());
    NamedMutex::acquire(&format!(r"Global\RCloneManagerBootSync.Run.{key}"), 0)
}

pub async fn startup_owns_profile(app: &AppHandle, remote: &str, profile: &str) -> bool {
    let Ok(root) = profile_dir(app, remote, profile) else {
        return false;
    };
    if !root.join(PLAN_FILE).is_file() {
        return false;
    }
    crate::utils::spawn_blocking(move || {
        // On an unreadable task, avoid a second automatic Sync. If the task
        // is missing, a runner that started before removal may still be active.
        task_registered(&root).unwrap_or(true) || lock_runner(&root).is_err()
    })
    .await
    .unwrap_or(true)
}

pub fn handle_startup_args() {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new(RUN_ARG)) {
        return;
    }
    let result = match (args.next(), args.next()) {
        (Some(root), None) => run(&PathBuf::from(root)),
        _ => Exit::InvalidApproval,
    };
    std::process::exit(result as i32);
}

#[repr(i32)]
enum Exit {
    Success = 0,
    InvalidAccount = 41,
    InvalidApproval = 42,
    ChangedProfile = 43,
    ChangedExecutable = 44,
    ConfigUnavailable = 45,
    SyncFailed = 46,
    AlreadyRunning = 47,
}

fn run(root: &Path) -> Exit {
    let Ok(owner_sid) = standard_user_sid() else {
        return Exit::InvalidAccount;
    };
    let Some(local) = std::env::var_os("LOCALAPPDATA") else {
        return Exit::InvalidApproval;
    };
    let workspace = PathBuf::from(local).join(WORKSPACE);
    if !root.strip_prefix(workspace).is_ok_and(|relative| {
        matches!(
            relative.components().collect::<Vec<_>>().as_slice(),
            [
                std::path::Component::Normal(_),
                std::path::Component::Normal(_)
            ]
        )
    }) || task_name(root).is_err()
    {
        return Exit::InvalidApproval;
    }
    if !root.join(PLAN_FILE).is_file() {
        return Exit::InvalidApproval;
    }
    let Ok(_lock) = lock_runner(root) else {
        return Exit::AlreadyRunning;
    };
    let Ok(approval) = read_approval(root) else {
        return Exit::InvalidApproval;
    };
    if approval.owner_sid != owner_sid || approval.plan.validate().is_err() {
        return Exit::InvalidApproval;
    }
    let config = root.join(CONFIG_FILE);
    let mut retries_left = BOOT_SYNC_RETRIES;
    loop {
        if !approval.profile.matches() {
            return Exit::ChangedProfile;
        }
        if !approval.engine.matches() {
            return Exit::ChangedExecutable;
        }
        if !read_limited(&config, MAX_CONFIG).is_ok_and(|content| is_encrypted_config(&content)) {
            return Exit::ConfigUnavailable;
        }
        let Ok(key) =
            read_limited(&root.join(KEY_FILE), MAX_PLAN).and_then(|bytes| dpapi::unprotect(&bytes))
        else {
            return Exit::ConfigUnavailable;
        };
        let Ok(key) = std::str::from_utf8(&key) else {
            return Exit::ConfigUnavailable;
        };
        let code = rclone_command(&approval.engine.path, root, &config, key)
            .args(approval.plan.args())
            .status()
            .ok()
            .and_then(|status| status.code());
        if code == Some(0) {
            return Exit::Success;
        }
        if !should_retry_sync(code, retries_left) {
            return Exit::SyncFailed;
        }
        retries_left -= 1;
        std::thread::sleep(BOOT_SYNC_RETRY_DELAY);
    }
}

fn should_retry_sync(code: Option<i32>, retries_left: u8) -> bool {
    // rclone may report a connection error during remote initialization as 1
    // (uncategorized) or report a later retryable failure as 5 (temporary).
    retries_left > 0 && matches!(code, Some(1 | 5))
}

fn rclone_command(exe: &Path, root: &Path, config: &Path, key: &str) -> Command {
    use std::os::windows::process::CommandExt;
    let mut command = Command::new(exe);
    command
        .creation_flags(0x0800_0000)
        .env_clear()
        .envs(std::env::vars_os().filter(|(key, _)| {
            matches!(
                key.to_string_lossy().to_ascii_uppercase().as_str(),
                "SYSTEMROOT" | "WINDIR" | "USERPROFILE" | "LOCALAPPDATA" | "APPDATA"
            )
        }))
        .current_dir(root)
        .env("RCLONE_CONFIG_PASS", key)
        .arg("--config")
        .arg(config)
        .args(["--ask-password=false", "--rc=false"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    command
}

fn task_name(root: &Path) -> Result<String, String> {
    let parts: Vec<_> = root
        .iter()
        .rev()
        .take(2)
        .filter_map(|s| s.to_str())
        .collect();
    if !matches!(&parts[..], [id, install] if is_hex(id, 24) && is_hex(install, 16)) {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.setupFailed"
        ));
    }
    Ok(format!("RCloneManagerBootSync-{}-{}", parts[1], parts[0]))
}

fn is_hex(value: &str, length: usize) -> bool {
    value.len() == length && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn task_file(root: &Path) -> Result<PathBuf, String> {
    Ok(root.join(format!("{}.xml", task_name(root)?)))
}

fn task_details(
    root: &Path,
    exe: &Path,
    sid: &str,
    boot_delay_secs: u64,
) -> Result<BootSyncTaskDetails, String> {
    Ok(BootSyncTaskDetails {
        account_sid: sid.to_owned(),
        command: exe.to_str().ok_or_else(setup_failed)?.to_owned(),
        arguments: format!(r#"{RUN_ARG} "{root}""#, root = root.display()),
        boot_delay_secs,
    })
}

fn task_xml(root: &Path, exe: &Path, sid: &str, delay: u64) -> Result<String, String> {
    let task = task_name(root)?;
    let details = task_details(root, exe, sid, delay)?;
    let command = xml_escape(&details.command);
    let args = xml_escape(&details.arguments);
    Ok(format!(
        r#"<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><URI>\{task}</URI></RegistrationInfo>
  <Triggers><BootTrigger><Enabled>true</Enabled><Delay>PT{delay}S</Delay></BootTrigger></Triggers>
  <Principals><Principal id="runner">
    <UserId>{sid}</UserId><LogonType>Password</LogonType><RunLevel>LeastPrivilege</RunLevel>
  </Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>{TASK_EXECUTION_LIMIT}</ExecutionTimeLimit>
  </Settings>
  <Actions Context="runner"><Exec><Command>{command}</Command><Arguments>{args}</Arguments></Exec></Actions>
</Task>"#
    ))
}

fn xml_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn valid_entry(value: &str) -> bool {
    !value.is_empty() && !value.contains(['/', '\\', ':', '\0']) && value != "." && value != ".."
}

fn standard_user_sid() -> Result<String, String> {
    crate::utils::app::windows_token::standard_user_sid()
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.standardAccountRequired"))
}

fn is_encrypted_config(content: &[u8]) -> bool {
    std::str::from_utf8(content).is_ok_and(|text| {
        text.lines()
            .find(|line| !line.is_empty() && !line.starts_with('#'))
            == Some("RCLONE_ENCRYPT_V0:")
    })
}

fn read_limited(path: &Path, max: u64) -> io::Result<Vec<u8>> {
    read_limited_from(File::open(path)?, max)
}

fn read_limited_from(reader: impl Read, max: u64) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    reader.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(io::Error::other("File exceeds the boot Sync size limit"));
    }
    Ok(bytes)
}

fn contains_runtime_macros(profile: &ProfileConfig) -> bool {
    fn contains(value: &serde_json::Value) -> bool {
        match value {
            serde_json::Value::String(value) => macro_expression(value),
            serde_json::Value::Object(value) => value.values().any(contains),
            serde_json::Value::Array(value) => value.iter().any(contains),
            _ => false,
        }
    }
    fn macro_expression(value: &str) -> bool {
        value.contains('`') || value.contains("$(")
    }
    contains(&profile.rclone)
        || [
            profile.app.filter_profile.as_deref(),
            profile.app.backend_profile.as_deref(),
            profile.app.runtime_remote_profile.as_deref(),
        ]
        .into_iter()
        .flatten()
        .any(macro_expression)
}

fn digest(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn create_private_directory(path: &Path, sid: &str) -> io::Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::{
            Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW,
            SECURITY_ATTRIBUTES,
        },
        Storage::FileSystem::CreateDirectoryW,
    };

    let path: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let descriptor: Vec<_> = format!("D:P(A;OICI;FA;;;{sid})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)")
        .encode_utf16()
        .chain([0])
        .collect();
    let mut security_descriptor = null_mut();
    unsafe {
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            descriptor.as_ptr(),
            1,
            &mut security_descriptor,
            null_mut(),
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: security_descriptor,
            bInheritHandle: 0,
        };
        let result = (CreateDirectoryW(path.as_ptr(), &attributes) == 0)
            .then(io::Error::last_os_error)
            .map_or(Ok(()), Err);
        LocalFree(security_descriptor);
        result
    }
}

fn is_config_temporary(name: &str) -> bool {
    // rclone's Go config writer uses CreateTemp with rclone.conf and
    // rclone.conf.old as prefixes. Older versions used a dotted suffix.
    let Some(suffix) = name.strip_prefix(CONFIG_FILE) else {
        return false;
    };
    let suffix = suffix.strip_prefix(".old").unwrap_or(suffix);
    let suffix = suffix.strip_prefix('.').unwrap_or(suffix);
    !suffix.is_empty() && suffix.bytes().all(|byte| byte.is_ascii_digit())
}

fn remove_enrollment_files(root: &Path, task_path: &Path) -> io::Result<()> {
    // Preserve unrelated entries, including directories with a matching prefix.
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if entry.file_type()?.is_file() && is_config_temporary(&entry.file_name().to_string_lossy())
        {
            fs::remove_file(entry.path())?;
        }
    }
    for path in [
        root.join(PLAN_FILE),
        root.join(KEY_FILE),
        root.join(CONFIG_FILE),
        root.join("approval.json.pending"),
        task_path.to_owned(),
    ] {
        match fs::remove_file(path) {
            Ok(()) => (),
            Err(err) if err.kind() == io::ErrorKind::NotFound => (),
            Err(err) => return Err(err),
        }
    }
    Ok(())
}

fn replace_approval(root: &Path, approval: &Approval) -> io::Result<()> {
    let pending = root.join("approval.json.pending");
    // Discard a staging file left after a previous interrupted update.
    match fs::remove_file(&pending) {
        Ok(()) => (),
        Err(err) if err.kind() == io::ErrorKind::NotFound => (),
        Err(err) => return Err(err),
    }
    write_new(
        &pending,
        &serde_json::to_vec(approval).map_err(io::Error::other)?,
    )?;
    fs::rename(pending, root.join(PLAN_FILE))
}

fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

mod dpapi;
mod task;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_xml_uses_password_logon_with_least_privilege_and_quotes_paths() {
        let root = Path::new(r"C:\Test & QA\0123456789abcdef\123456789012345678901234");
        let exe = Path::new(r"C:\Program Files\RClone Manager\RClone Manager.exe");
        let sid = "S-1-5-21-1-2-3-1001";
        let xml = task_xml(root, exe, sid, 60).unwrap();
        assert!(xml.contains(
            r"<URI>\RCloneManagerBootSync-0123456789abcdef-123456789012345678901234</URI>"
        ));
        assert!(xml.contains("<BootTrigger>"));
        assert!(xml.contains("<Delay>PT60S</Delay>"));
        assert!(xml.contains("<LogonType>Password</LogonType>"));
        assert!(xml.contains("<RunLevel>LeastPrivilege</RunLevel>"));
        assert!(xml.contains(&format!("<UserId>{sid}</UserId>")));
        assert!(xml.contains(&format!("<Command>{}</Command>", exe.display())));
        assert!(xml.contains(r"-sync &quot;C:\Test &amp; QA\"));
    }

    #[test]
    fn boot_delays_reserve_existing_slots_for_the_user_and_reuse_a_removed_slot() {
        let temp = tempfile::tempdir().unwrap();
        let workspace = temp.path().join(WORKSPACE);
        assert_eq!(available_boot_delay(&workspace).unwrap(), 30);
        let approval = || {
            serde_json::json!({
                "owner_sid": "S-1-5-21-1-2-3-1001",
                "profile": {"path": "C:\\profile.json", "sha256": ""},
                "engine": {"path": "C:\\rclone.exe", "sha256": ""},
                "config_hash": "",
                "plan": {"source": "C:\\Source", "destination": "nas:Mirror", "flags": []},
            })
        };
        let first = workspace.join("0123456789abcdef/000000000000000000000001");
        let second = workspace.join("1123456789abcdef/000000000000000000000002");
        fs::create_dir_all(&first).unwrap();
        fs::create_dir_all(&second).unwrap();
        fs::write(first.join(PLAN_FILE), approval().to_string()).unwrap();
        let _running = lock_runner(&first).unwrap();
        assert!(std::thread::scope(|s| s
            .spawn(|| lock_runner(&first).is_err())
            .join()
            .unwrap()));
        assert_eq!(available_boot_delay(&workspace).unwrap(), 60);
        let mut staggered = approval();
        staggered["boot_delay_secs"] = serde_json::json!(60);
        fs::write(second.join(PLAN_FILE), staggered.to_string()).unwrap();
        assert_eq!(available_boot_delay(&workspace).unwrap(), 90);
        drop(_running);
        fs::remove_dir_all(&first).unwrap();
        assert_eq!(available_boot_delay(&workspace).unwrap(), 30);
    }

    #[test]
    fn clearing_approval_removes_rclone_staging_files_and_keeps_unrelated_entries() {
        let root = tempfile::tempdir().unwrap();
        let task = root.path().join("task.xml");
        let gone = [
            PLAN_FILE,
            KEY_FILE,
            CONFIG_FILE,
            "task.xml",
            "rclone.conf178",
            "rclone.conf.old456",
            "rclone.conf.789",
            "approval.json.pending",
        ];
        for name in gone {
            fs::write(root.path().join(name), []).unwrap();
        }
        fs::write(root.path().join("rclone.conf.notes"), []).unwrap();
        fs::create_dir(root.path().join("rclone.conf555")).unwrap();
        remove_enrollment_files(root.path(), &task).unwrap();
        assert!(gone.iter().all(|name| !root.path().join(name).exists()));
        assert!(root.path().join("rclone.conf.notes").is_file());
        assert!(root.path().join("rclone.conf555").is_dir());
    }

    #[test]
    fn rclone_can_replace_its_encrypted_config_between_runs() {
        for contents in [
            b"# Encrypted\n\nRCLONE_ENCRYPT_V0:\nfirst".as_slice(),
            b"# Encrypted\nRCLONE_ENCRYPT_V0:\nnew ciphertext".as_slice(),
        ] {
            assert!(is_encrypted_config(contents));
        }
        assert!(!is_encrypted_config(b"[remote]\ntype = local"));
    }

    #[test]
    fn sync_only_retries_temporary_or_uncategorized_rclone_failures_within_budget() {
        for code in [1, 5] {
            assert!(should_retry_sync(Some(code), BOOT_SYNC_RETRIES));
            assert!(should_retry_sync(Some(code), 1));
            assert!(!should_retry_sync(Some(code), 0));
        }
        for code in [None, Some(0), Some(2), Some(3), Some(6), Some(7), Some(9)] {
            assert!(!should_retry_sync(code, BOOT_SYNC_RETRIES));
        }
    }

    #[test]
    fn approval_detects_a_changed_profile_or_executable() {
        let root = tempfile::tempdir().unwrap();
        let profile = root.path().join("profile.json");
        let engine = root.path().join("rclone.exe");
        fs::write(&profile, b"saved").unwrap();
        fs::write(&engine, b"original executable").unwrap();
        let approval = Approval {
            owner_sid: String::new(),
            profile: CheckedFile::new(profile.clone()).unwrap(),
            engine: CheckedFile::new(engine.clone()).unwrap(),
            _legacy_config_hash: None,
            executable: None,
            plan: serde_json::from_value(serde_json::json!({
                "source": "C:/Source", "destination": "nas:Mirror", "flags": []
            }))
            .unwrap(),
            boot_delay_secs: initial_boot_delay(),
        };
        assert_eq!(approval.validity(&engine), BootSyncApprovalState::Current);
        assert_eq!(
            approval.validity(&root.path().join("another.exe")),
            BootSyncApprovalState::ReapprovalRequired
        );
        fs::write(&profile, b"changed").unwrap();
        assert_eq!(
            approval.validity(&engine),
            BootSyncApprovalState::ReapprovalRequired
        );
        fs::write(&profile, b"saved").unwrap();
        fs::write(&engine, b"updated executable").unwrap();
        assert_eq!(
            approval.validity(&engine),
            BootSyncApprovalState::ReapprovalRequired
        );
        fs::remove_file(&engine).unwrap();
        assert_eq!(
            approval.validity(&engine),
            BootSyncApprovalState::ReapprovalRequired
        );
    }

    /// Run under the disposable standard account. The test driver imports the
    /// emitted XML as administrator and boots Windows without signing in.
    #[test]
    #[ignore = "requires a Windows VM, rclone, and a standard account with disposable fixtures"]
    fn prepare_cold_boot_fixture() {
        let stage = PathBuf::from(std::env::var_os("RCM_BOOT_SYNC_TEST_STAGE").unwrap());
        let password = std::env::var("RCM_BOOT_SYNC_TEST_CONFIG_KEY").unwrap();
        let local = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap());
        let root = local
            .join(WORKSPACE)
            .join(&digest(stage.to_string_lossy().as_bytes())[..16]);
        let executable = stage.join("RClone Manager Server.exe");
        let engine = stage.join("rclone.exe");
        let config = stage.join("encrypted.conf");
        for (index, label) in ["Live", "Dry"].into_iter().enumerate() {
            let folders = stage.join(label);
            let plan: SyncPlan = serde_json::from_value(serde_json::json!({
                "source": folders.join("Source with spaces"),
                "destination": folders.join("Mirror with spaces"),
                "flags": [
                    "--exclude=skip.txt",
                    format!("--backup-dir={}", folders.join("Archive").display()),
                    format!("--dry-run={}", label == "Dry")
                ]
            }))
            .unwrap();
            plan.validate().unwrap();
            let profile = CheckedFile::new(folders.join("profile.json")).unwrap();
            let task = prepare_files(
                root.join(format!("{index:024x}")),
                plan,
                profile,
                engine.clone(),
                config.clone(),
                password.clone(),
                executable.clone(),
            )
            .unwrap();
            fs::write(
                folders.join("TaskPath.txt"),
                task.to_string_lossy().as_bytes(),
            )
            .unwrap();
        }
    }
}
