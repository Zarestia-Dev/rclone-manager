use std::collections::BTreeSet;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{
    BootSyncRequest, BootSyncStatus,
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
const TASK_STATUS: &str = include_str!("../../../../resources/windows-boot-sync-status.ps1");

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CheckedFile {
    path: PathBuf,
    sha256: String,
}

impl CheckedFile {
    fn new(path: PathBuf) -> Result<Self, String> {
        let sha256 = compute_sha256(&path)?;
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
    config_hash: String,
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
    if !active.is_local {
        return Ok(BootSyncStatus {
            supported: false,
            prepared: false,
            task_path: None,
            task_result: None,
        });
    }
    let root = profile_dir(app, remote, profile)?;
    crate::utils::spawn_blocking(move || {
        let prepared = root.join(PLAN_FILE).is_file();
        let task_result = if prepared { task_result(&root)? } else { None };
        Ok(BootSyncStatus {
            supported: true,
            prepared,
            task_path: if prepared {
                Some(task_file(&root)?)
            } else {
                None
            },
            task_result,
        })
    })
    .await
    .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?
}

fn task_result(root: &Path) -> Result<Option<i32>, String> {
    let output = powershell()?
        .args(["-Command", TASK_STATUS])
        .env("RCM_BOOT_SYNC_TASK", task_name(root)?)
        .env("RCM_BOOT_SYNC_APPROVAL", root.join(PLAN_FILE))
        .output()
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    if output.status.code() == Some(3) {
        return Ok(None);
    }
    if !output.status.success() {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.setupFailed"
        ));
    }
    String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<i64>()
        .map(|code| Some(code as i32))
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))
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
        if task_result(&root)?.is_some() {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.removeTaskFirst"
            ));
        }
        // Remove only the enrollment files. Any unknown entry is kept for inspection.
        for file in [
            root.join(PLAN_FILE),
            root.join(KEY_FILE),
            root.join(CONFIG_FILE),
            task_file(&root)?,
        ] {
            match fs::remove_file(file) {
                Ok(()) => (),
                Err(err) if err.kind() == io::ErrorKind::NotFound => (),
                Err(_) => {
                    return Err(crate::localized_error!(
                        "backendErrors.bootSync.setupFailed"
                    ));
                }
            }
        }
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
    if !active.is_local || !valid_entry(&remote) || config_password.is_empty() {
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
    let remote_settings = RemoteSettings::load(settings.inner(), &remote)?;
    let saved = remote_settings
        .get_configs(OperationType::Sync)
        .and_then(|profiles| profiles.get(&profile))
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
        resolve_profile_settings(app, &remote, &profile, OperationType::Sync, Some(&backend))
            .await?;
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

    let engine = crate::services::check_binaries::read_rclone_binary(app);
    let root = profile_dir(app, &remote, &profile)?;
    let exe = std::env::current_exe()
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    crate::utils::spawn_blocking(move || {
        prepare_files(
            root,
            plan,
            approved_profile,
            engine,
            config_path,
            config_password,
            exe,
        )
    })
    .await
    .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?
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
    let text = std::str::from_utf8(&config)
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.unsupported"))?;
    if text
        .lines()
        .find(|line| !line.is_empty() && !line.starts_with('#'))
        != Some("RCLONE_ENCRYPT_V0:")
    {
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
        config_hash: digest(&config),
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
    fs::create_dir(&root)
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.setupFailed"))?;
    let result = (|| -> Result<(), String> {
        let failed = || crate::localized_error!("backendErrors.bootSync.setupFailed");
        restrict_directory(&root, &approval.owner_sid).map_err(|_| failed())?;
        let boot_config = root.join(CONFIG_FILE);
        write_new(&boot_config, &config).map_err(|_| failed())?;
        // listremotes reads the config without connecting to any of its remote endpoints.
        if !rclone_command(&approval.engine.path, &root, &boot_config, &config_password)
            .arg("listremotes")
            .status()
            .is_ok_and(|status| status.success())
        {
            return Err(crate::localized_error!(
                "backendErrors.bootSync.configPasswordInvalid"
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
            if let Ok(bytes) = read_limited(&profile.path().join(PLAN_FILE), MAX_PLAN)
                && let Ok(approval) = serde_json::from_slice::<Approval>(&bytes)
            {
                reserved.insert(approval.boot_delay_secs);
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

pub fn startup_owns_profile(app: &AppHandle, remote: &str, profile: &str) -> bool {
    profile_dir(app, remote, profile).is_ok_and(|root| root.join(PLAN_FILE).is_file())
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
    let Ok(file) = OpenOptions::new()
        .read(true)
        .write(true)
        .open(root.join(PLAN_FILE))
    else {
        return Exit::InvalidApproval;
    };
    if file.try_lock().is_err() {
        return Exit::AlreadyRunning;
    }
    let Ok(data) = read_limited_from(&file, MAX_PLAN) else {
        return Exit::InvalidApproval;
    };
    let Ok(approval) = serde_json::from_slice::<Approval>(&data) else {
        return Exit::InvalidApproval;
    };
    if approval.owner_sid != owner_sid || approval.plan.validate().is_err() {
        return Exit::InvalidApproval;
    }
    if !approval.profile.matches() {
        return Exit::ChangedProfile;
    }
    if !approval.engine.matches() {
        return Exit::ChangedExecutable;
    }
    let config = root.join(CONFIG_FILE);
    if !read_limited(&config, MAX_CONFIG)
        .is_ok_and(|content| digest(&content) == approval.config_hash)
    {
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

    if rclone_command(&approval.engine.path, root, &config, key)
        .args(approval.plan.args())
        .status()
        .is_ok_and(|status| status.success())
    {
        Exit::Success
    } else {
        Exit::SyncFailed
    }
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

fn task_xml(root: &Path, exe: &Path, sid: &str, delay: u64) -> Result<String, String> {
    let task = task_name(root)?;
    let command = xml_escape(
        exe.to_str()
            .ok_or_else(|| crate::localized_error!("backendErrors.bootSync.setupFailed"))?,
    );
    let args = xml_escape(&format!(r#"{RUN_ARG} "{root}""#, root = root.display()));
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
    <ExecutionTimeLimit>PT12H</ExecutionTimeLimit>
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
    let output = powershell()?
        .args([
            "-Command",
            r#"
          $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
          if ($identity.User.Value -notlike 'S-1-5-21-*' -or
              $identity.Groups.Value -contains 'S-1-5-32-544' -or
              $identity.Groups.Value -contains 'S-1-5-32-551') { exit 1 }
          [Console]::Write($identity.User.Value)
        "#,
        ])
        .output()
        .map_err(|_| crate::localized_error!("backendErrors.bootSync.standardAccountRequired"))?;
    let sid = String::from_utf8_lossy(&output.stdout);
    if !output.status.success()
        || !sid.starts_with("S-1-5-21-")
        || !sid
            .bytes()
            .all(|byte| byte.is_ascii_digit() || matches!(byte, b'S' | b'-'))
    {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.standardAccountRequired"
        ));
    }
    Ok(sid.into_owned())
}

fn powershell() -> Result<Command, String> {
    use std::os::windows::process::CommandExt;
    use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
    let mut buffer = [0u16; 260];
    let len = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    if len == 0 || len >= buffer.len() {
        return Err(crate::localized_error!(
            "backendErrors.bootSync.setupFailed"
        ));
    }
    let directory = PathBuf::from(String::from_utf16_lossy(&buffer[..len]));
    let mut command = Command::new(directory.join(r"WindowsPowerShell\v1.0\powershell.exe"));
    command
        .creation_flags(0x0800_0000)
        .args(["-NoLogo", "-NoProfile", "-NonInteractive"]);
    Ok(command)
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

fn restrict_directory(path: &Path, sid: &str) -> io::Result<()> {
    let status = powershell()
        .map_err(io::Error::other)?
        .args([
            "-Command",
            r#"
          $ErrorActionPreference = 'Stop'
          $acl = [Security.AccessControl.DirectorySecurity]::new()
          $acl.SetAccessRuleProtection($true, $false)
          foreach ($sid in @($env:RCM_BOOT_SYNC_SID, 'S-1-5-18', 'S-1-5-32-544')) {
              $identity = [Security.Principal.SecurityIdentifier]::new($sid)
              $rule = [Security.AccessControl.FileSystemAccessRule]::new(
                  $identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
              $acl.AddAccessRule($rule)
          }
          Set-Acl -LiteralPath $env:RCM_BOOT_SYNC_DIR -AclObject $acl
        "#,
        ])
        .env("RCM_BOOT_SYNC_DIR", path)
        .env("RCM_BOOT_SYNC_SID", sid)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(
            "Could not protect the boot Sync directory",
        ))
    }
}

fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

mod dpapi;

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
        assert_eq!(available_boot_delay(&workspace).unwrap(), 60);
        let mut staggered = approval();
        staggered["boot_delay_secs"] = serde_json::json!(60);
        fs::write(second.join(PLAN_FILE), staggered.to_string()).unwrap();
        assert_eq!(available_boot_delay(&workspace).unwrap(), 90);
        fs::remove_dir_all(&first).unwrap();
        assert_eq!(available_boot_delay(&workspace).unwrap(), 30);
    }

    #[test]
    fn approval_detects_a_changed_profile_or_executable() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("approved");
        fs::write(&file, b"saved").unwrap();
        let check = CheckedFile::new(file.clone()).unwrap();
        assert!(check.matches());
        fs::write(&file, b"changed").unwrap();
        assert!(!check.matches());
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
