use std::os::windows::io::AsRawHandle;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient};
use tokio::sync::{Mutex, oneshot};
use tokio::task::JoinHandle;

use super::{HelperStatus, invalid_source};

static SLOT: std::sync::LazyLock<std::sync::Arc<Mutex<()>>> =
    std::sync::LazyLock::new(Default::default);

const POLICY: &[u8] = include_bytes!("../../../../resources/vss/VssPolicy.psm1");
const BROKER: &[u8] = include_bytes!("../../../../resources/vss/Broker.ps1");
const NATIVE: &[u8] = include_bytes!("../../../../resources/vss/Native.cs");
const INSTALL: &str = include_str!("../../../../resources/vss/Install.ps1");
const REMOVE: &str = include_str!("../../../../resources/vss/Remove.ps1");

#[derive(Debug, Deserialize)]
struct Identity {
    sid: String,
    root: PathBuf,
}

#[derive(Deserialize)]
struct TaskStatus {
    ready: bool,
    busy: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Receipt {
    version: u8,
    id: String,
    sid: String,
    shadow_id: Option<String>,
    volume: String,
    device: String,
    ready: bool,
    removed: bool,
    end_reason: Option<String>,
}

#[derive(Debug)]
struct Connection {
    finish: oneshot::Sender<()>,
    task: JoinHandle<Result<(), String>>,
}

#[derive(Debug)]
pub(super) struct Lease {
    connection: Mutex<Option<Connection>>,
    receipt: PathBuf,
    id: String,
    sid: String,
    _slot: tokio::sync::OwnedMutexGuard<()>,
}

/// Verify the owner of the connected pipe handle before writing any private paths.
fn is_system_pipe(client: &NamedPipeClient) -> bool {
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{ERROR_SUCCESS, LocalFree};
    use windows_sys::Win32::Security::{
        Authorization::{GetSecurityInfo, SE_FILE_OBJECT},
        IsWellKnownSid, OWNER_SECURITY_INFORMATION, WinLocalSystemSid,
    };

    let mut owner = null_mut();
    let mut descriptor = null_mut();
    // The returned owner points into the descriptor and is used only while it is allocated.
    unsafe {
        let status = GetSecurityInfo(
            client.as_raw_handle(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            null_mut(),
            null_mut(),
            &mut descriptor,
        );
        let trusted = status == ERROR_SUCCESS
            && !owner.is_null()
            && IsWellKnownSid(owner, WinLocalSystemSid) != 0;
        if !descriptor.is_null() {
            LocalFree(descriptor);
        }
        trusted
    }
}

fn failed() -> String {
    crate::localized_error!("backendErrors.backup.vssHelperFailed")
}
fn cleanup_failed() -> String {
    crate::localized_error!("backendErrors.backup.vssCleanupFailed")
}

fn valid_sid(sid: &str) -> bool {
    let parts: Vec<_> = sid.split('-').collect();
    parts.len() == 8
        && parts[..4] == ["S", "1", "5", "21"]
        && parts[4..]
            .iter()
            .all(|part| !part.is_empty() && part.parse::<u32>().is_ok())
}

fn powershell() -> Result<PathBuf, String> {
    use std::os::windows::ffi::OsStringExt;
    let mut path = vec![0u16; 32768];
    let len = unsafe {
        windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW(
            path.as_mut_ptr(),
            u32::try_from(path.len()).map_err(|_| failed())?,
        )
    };
    let len = usize::try_from(len).map_err(|_| failed())?;
    if len == 0 || len >= path.len() {
        return Err(failed());
    }
    Ok(PathBuf::from(std::ffi::OsString::from_wide(&path[..len]))
        .join("WindowsPowerShell/v1.0/powershell.exe"))
}

fn command() -> Result<tokio::process::Command, String> {
    let exe = powershell()?;
    let home = exe.parent().ok_or_else(failed)?;
    let mut command = crate::utils::process::command::command(&exe);
    command.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "RemoteSigned",
    ]);
    // Never load user-controlled modules while running the elevated installer.
    let system = home
        .parent()
        .and_then(std::path::Path::parent)
        .ok_or_else(failed)?;
    let windows = system.parent().ok_or_else(failed)?;
    command
        .env_clear()
        .env("PSModulePath", home.join("Modules"))
        .env("SystemRoot", windows)
        .env("windir", windows)
        .env("PATH", system)
        .current_dir(system);
    Ok(command)
}

async fn ps(script: &str) -> Result<Vec<u8>, String> {
    let script = format!(
        "[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false); $OutputEncoding = [Console]::OutputEncoding; {script}"
    );
    let output = tokio::time::timeout(
        Duration::from_secs(30),
        command()?
            .kill_on_drop(true)
            .args(["-Command", &script])
            .output(),
    )
    .await
    .map_err(|_| failed())?
    .map_err(|_| failed())?;
    if !output.status.success() {
        return Err(failed());
    }
    Ok(output.stdout)
}

async fn identity() -> Result<Identity, String> {
    let bytes = ps("$ErrorActionPreference='Stop'; @{sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; root=(Join-Path  (Get-ItemPropertyValue -LiteralPath 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders' -Name 'Common AppData') 'RCloneManagerVss')} | ConvertTo-Json -Compress").await?;
    let mut identity: Identity = serde_json::from_slice(&bytes).map_err(|_| failed())?;
    if !valid_sid(&identity.sid) {
        return Err(failed());
    }
    identity.root.push(&identity.sid);
    Ok(identity)
}

async fn check(identity: &Identity) -> Result<HelperStatus, String> {
    let encoded = base64::engine::general_purpose::STANDARD.encode(
        serde_json::to_vec(&serde_json::json!({"sid": identity.sid, "root": identity.root}))
            .map_err(|_| failed())?,
    );
    let policy = std::str::from_utf8(POLICY).map_err(|_| failed())?;
    let script = format!(
        r#"$ErrorActionPreference='Stop';
$m=New-Module -ScriptBlock ([scriptblock]::Create(@'
{policy}
'@)); Import-Module $m;
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded}'))|ConvertFrom-Json;
if(-not (Test-Path -LiteralPath $p.root)){{@{{ready=$false;busy=$false}}|ConvertTo-Json -Compress;return}};
Assert-VssProtectedRoot ([IO.Path]::GetDirectoryName($p.root)) $p.sid;
Assert-VssProtectedRoot $p.root $p.sid;
$service=New-Object -ComObject 'Schedule.Service'; $service.Connect();
try{{$t=$service.GetFolder('\').GetTask('RClone Manager VSS '+$p.sid)}}catch{{@{{ready=$false;busy=$false}}|ConvertTo-Json -Compress;return}};
$manifestPath=Join-Path $p.root 'manifest.json';
if(-not (Test-Path -LiteralPath $manifestPath)){{@{{ready=$false;busy=($t.State -in @(2,4))}}|ConvertTo-Json -Compress;return}};
Assert-VssProtectedFile $manifestPath;
$manifest=Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8|ConvertFrom-Json;
$filesValid=$manifest.Protocol -eq 2;
foreach($name in @('VssPolicy.psm1','Broker.ps1','Native.cs')){{
  $file=Join-Path $p.root $name; Assert-VssProtectedFile $file;
  $filesValid=$filesValid -and (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ieq $manifest.Files.$name
}};
$security=[Security.AccessControl.RawSecurityDescriptor]::new($t.GetSecurityDescriptor(7));
$trusted=@('S-1-5-18','S-1-5-32-544');
$taskAcl=$security.Owner.Value -in $trusted -and $null -ne $security.DiscretionaryAcl;
foreach($ace in $security.DiscretionaryAcl){{
  if($ace.AceType -eq 'AccessAllowed' -and $ace.SecurityIdentifier.Value -notin $trusted){{
    $taskAcl=$taskAcl -and $ace.SecurityIdentifier.Value -eq $p.sid -and
      $ace.AccessMask -in @(2684354560,-1610612736,1179817);
  }}
}};
$d=$t.Definition; $a=$null; if($d.Actions.Count -eq 1){{$a=$d.Actions.Item(1)}};
$expected='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "'+(Join-Path $p.root 'Broker.ps1')+'" -Sid '+$p.sid;
$valid=$filesValid -and $taskAcl -and $d.Actions.Count -eq 1 -and $a.Type -eq 0 -and $a.Path -ieq (Join-Path $PSHOME 'powershell.exe') -and $a.Arguments -ceq $expected -and $a.WorkingDirectory -ieq $p.root -and $d.Triggers.Count -eq 0 -and $d.Principal.UserId -in @('SYSTEM','NT AUTHORITY\SYSTEM','S-1-5-18') -and $d.Principal.LogonType -eq 5 -and $d.Principal.RunLevel -eq 1 -and $d.Settings.MultipleInstances -eq 2 -and $d.Settings.Enabled -and ([Xml.XmlConvert]::ToTimeSpan($d.Settings.ExecutionTimeLimit).TotalSeconds -eq 0);
@{{ready=[bool]$valid;busy=($t.State -in @(2,4))}}|ConvertTo-Json -Compress"#
    );
    let bytes = ps(&script).await?;
    let task: TaskStatus = serde_json::from_slice(&bytes).map_err(|_| failed())?;
    Ok(HelperStatus {
        ready: task.ready,
        busy: task.busy,
    })
}

pub(super) async fn status() -> Result<HelperStatus, String> {
    check(&identity().await?).await
}

// Only the UI hint is cached. Setup and removal always repeat the security check.
pub(super) async fn setup_allowed() -> bool {
    static CACHE: Mutex<Option<(Instant, bool)>> = Mutex::const_new(None);
    let mut cached = CACHE.lock().await;
    if let Some((checked, allowed)) = *cached
        && checked.elapsed() < Duration::from_secs(30)
    {
        return allowed;
    }
    let allowed = require_protected_executable().await.is_ok();
    *cached = Some((Instant::now(), allowed));
    allowed
}

async fn require_protected_executable() -> Result<(), String> {
    let path = std::env::current_exe().map_err(|_| failed())?;
    let encoded = base64::engine::general_purpose::STANDARD
        .encode(path.to_str().ok_or_else(failed)?.as_bytes());
    let script = format!(
        r#"$ErrorActionPreference='Stop';
$exe=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded}'));
$folders=@([Environment]::GetFolderPath('ProgramFiles'),[Environment]::GetFolderPath('ProgramFilesX86'));
$base=$folders|Where-Object {{ $_ -and $exe.StartsWith(($_+'\'),[StringComparison]::OrdinalIgnoreCase) }}|Select-Object -First 1;
if(-not $base){{throw 'INSTALL_IN_PROGRAM_FILES'}};
$trusted=@('S-1-5-18','S-1-5-32-544','S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464');
for($p=$exe;;$p=[IO.Path]::GetDirectoryName($p)){{
  $item=Get-Item -LiteralPath $p -Force;
  $acl=Get-Acl -LiteralPath $p;
  if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted){{throw 'UNSAFE_EXECUTABLE'}};
  foreach($ace in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){{
    if($ace.AccessControlType -eq 'Allow' -and ($ace.FileSystemRights -band 0xD0156) -and
       $ace.IdentityReference.Value -notin $trusted){{throw 'UNSAFE_EXECUTABLE_ACCESS'}}
  }};
  if($p -ieq $base){{break}}
}}
'PROTECTED'"#
    );
    ps(&script)
        .await
        .map_err(|_| crate::localized_error!("backendErrors.backup.vssProtectedSetupRequired"))?;
    Ok(())
}

#[cfg(feature = "desktop")]
pub(super) async fn enable() -> Result<HelperStatus, String> {
    let identity = identity().await?;
    if let Ok(before) = check(&identity).await {
        if before.ready {
            return Ok(before);
        }
        if before.busy {
            return Err(crate::localized_error!(
                "backendErrors.backup.vssHelperBusy"
            ));
        }
    }
    require_protected_executable().await?;
    let sid = identity.sid.clone();
    crate::utils::spawn_blocking(move || elevate_install(&sid))
        .await
        .map_err(|_| failed())??;
    let after = check(&identity).await?;
    if !after.ready {
        return Err(failed());
    }
    Ok(after)
}

#[cfg(feature = "desktop")]
fn elevate_install(sid: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError},
        System::Threading::{GetExitCodeProcess, WaitForSingleObject},
        UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW},
    };
    if !valid_sid(sid) {
        return Err(failed());
    }
    let exe = std::env::current_exe().map_err(|_| failed())?;
    let file: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
    let verb: Vec<u16> = "runas".encode_utf16().chain(Some(0)).collect();
    let args: Vec<u16> = format!("--install-vss-helper {sid}")
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = u32::try_from(std::mem::size_of::<SHELLEXECUTEINFOW>()).map_err(|_| failed())?;
    info.fMask = SEE_MASK_NOCLOSEPROCESS;
    info.lpVerb = verb.as_ptr();
    info.lpFile = file.as_ptr();
    info.lpParameters = args.as_ptr();
    if unsafe { ShellExecuteExW(&mut info) } == 0 {
        if unsafe { GetLastError() } == 1223 {
            return Err(crate::localized_error!(
                "backendErrors.backup.vssSetupCancelled"
            ));
        }
        return Err(failed());
    }
    if info.hProcess.is_null() {
        return Err(failed());
    }
    let wait = unsafe { WaitForSingleObject(info.hProcess, 120_000) };
    let mut code = 1;
    let read = unsafe { GetExitCodeProcess(info.hProcess, &mut code) };
    unsafe {
        CloseHandle(info.hProcess);
    }
    if wait != 0 || read == 0 {
        return Err(failed());
    }
    if code != 0 {
        return Err(crate::localized_error!("backendErrors.backup.vssSetupFailed", "code" => code));
    }
    Ok(())
}

pub(super) fn run_helper_command_if_requested() {
    let mut args = std::env::args_os().skip(1);
    let script = match args.next().as_deref().and_then(std::ffi::OsStr::to_str) {
        Some("--install-vss-helper") => INSTALL,
        Some("--remove-vss-helper") => REMOVE,
        _ => return,
    };
    let sid = args.next();
    let Some(sid) = sid
        .as_deref()
        .and_then(std::ffi::OsStr::to_str)
        .filter(|sid| valid_sid(sid))
    else {
        std::process::exit(100);
    };
    if args.next().is_some() {
        std::process::exit(100);
    }

    // Only the helper commands need this runtime. Normal startup must set its
    // process environment before the application runtime starts worker threads.
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        std::process::exit(100);
    };
    let status = runtime.block_on(async {
        if require_protected_executable().await.is_err() {
            eprintln!(
                "Run VSS setup or removal using an administrator-protected copy under Program Files."
            );
            return 101;
        }
        run_helper_script(script, sid).await.unwrap_or(100)
    });
    std::process::exit(status);
}

async fn run_helper_script(template: &str, sid: &str) -> Result<i32, String> {
    let encode = |bytes| base64::engine::general_purpose::STANDARD.encode(bytes);
    let payload = serde_json::json!({"sid":sid,"policy":encode(POLICY),"broker":encode(BROKER),"native":encode(NATIVE)});
    let script = template.replace(
        "__PAYLOAD__",
        &encode(&serde_json::to_vec(&payload).map_err(|_| failed())?),
    );
    let mut child = command()?
        .args([
            "-Command",
            "& ([scriptblock]::Create([Console]::In.ReadToEnd()))",
        ])
        .spawn()
        .map_err(|_| failed())?;
    let mut input = child.stdin.take().ok_or_else(failed)?;
    input
        .write_all(script.as_bytes())
        .await
        .map_err(|_| failed())?;
    input.shutdown().await.map_err(|_| failed())?;
    drop(input);
    let output = child.wait_with_output().await.map_err(|_| failed())?;
    if !output.stdout.is_empty() {
        use std::io::Write;
        let _ = std::io::stdout().write_all(&output.stdout);
    }
    Ok(output.status.code().unwrap_or(100))
}

async fn line(reader: &mut BufReader<NamedPipeClient>) -> Result<serde_json::Value, String> {
    let mut bytes = Vec::new();
    loop {
        let available = reader.fill_buf().await.map_err(|_| failed())?;
        if available.is_empty() {
            return Err(failed());
        }
        let end = available
            .iter()
            .position(|byte| *byte == b'\n')
            .map_or(available.len(), |end| end + 1);
        if bytes.len() + end > 4096 {
            return Err(failed());
        }
        bytes.extend_from_slice(&available[..end]);
        reader.consume(end);
        if bytes.last() == Some(&b'\n') {
            return serde_json::from_slice(&bytes).map_err(|_| failed());
        }
    }
}

fn receipt(path: &std::path::Path, id: &str, sid: &str) -> Result<Receipt, String> {
    let value: Receipt = serde_json::from_slice(&std::fs::read(path).map_err(|_| failed())?)
        .map_err(|_| failed())?;
    if value.version != 1
        || value.id != id
        || value.sid != sid
        || value.volume.is_empty()
        || value
            .shadow_id
            .as_deref()
            .is_none_or(|id| uuid::Uuid::parse_str(id.trim_matches(['{', '}'])).is_err())
        || !value
            .device
            .starts_with("\\\\?\\GLOBALROOT\\Device\\HarddiskVolumeShadowCopy")
    {
        return Err(failed());
    }
    Ok(value)
}

fn busy() -> String {
    crate::localized_error!("backendErrors.backup.vssHelperBusy")
}

async fn wait_for_task(identity: &Identity, wait: bool) -> Result<bool, String> {
    let stop = tokio::time::Instant::now() + Duration::from_secs(120);
    loop {
        let state = check(identity).await?;
        if !state.busy {
            return Ok(state.ready);
        }
        if !wait || tokio::time::Instant::now() >= stop {
            return Err(busy());
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}

async fn request(
    identity: &Identity,
    id: &str,
    operation: &str,
    sources: &[String],
) -> Result<BufReader<NamedPipeClient>, String> {
    #[derive(Serialize)]
    #[serde(rename_all = "PascalCase")]
    struct Request<'a> {
        version: u8,
        id: &'a str,
        sid: &'a str,
        sources: &'a [String],
        operation: &'a str,
    }
    let mut request = serde_json::to_vec(&Request {
        version: 2,
        id,
        sid: &identity.sid,
        sources,
        operation,
    })
    .map_err(|_| invalid_source())?;
    if request.len() > 16384 {
        return Err(invalid_source());
    }
    request.push(b'\n');
    let script = format!(
        "$ErrorActionPreference='Stop'; $service=New-Object -ComObject 'Schedule.Service'; $service.Connect(); $null=$service.GetFolder('\\').GetTask('RClone Manager VSS {}').Run($null)",
        identity.sid
    );
    ps(&script).await?;
    let name = format!(r"\\.\pipe\rclone-manager-vss-{}", identity.sid);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    let client = loop {
        match ClientOptions::new()
            .security_qos_flags(windows_sys::Win32::Storage::FileSystem::SECURITY_IDENTIFICATION)
            .open(&name)
        {
            Ok(client) => break client,
            Err(_) if tokio::time::Instant::now() < deadline => {
                tokio::time::sleep(Duration::from_millis(150)).await
            }
            Err(_) => return Err(failed()),
        }
    };
    if !is_system_pipe(&client) {
        return Err(failed());
    }
    let mut client = BufReader::new(client);
    write_message(client.get_mut(), &request)
        .await
        .map_err(|_| failed())?;
    let reply = tokio::time::timeout(Duration::from_secs(120), line(&mut client))
        .await
        .map_err(|_| failed())??;
    match reply.get("error").and_then(serde_json::Value::as_str) {
        Some("RECOVERY_REQUIRED") => {
            return Err(crate::localized_error!(
                "backendErrors.backup.vssRecoveryRequired"
            ));
        }
        Some("CREATE_FAILED" | "SHADOW_STORAGE_FULL") => {
            return Err(crate::localized_error!(
                "backendErrors.backup.vssCreateFailed"
            ));
        }
        _ if reply.get("ready").and_then(serde_json::Value::as_bool) == Some(true) => {}
        _ => return Err(failed()),
    }
    if let Some(count) = reply.get("reviewCount").and_then(serde_json::Value::as_u64)
        && count > 0
    {
        log::warn!(
            "VSS has {count} journal(s) for administrator review in {:?}",
            identity.root.join("review")
        );
    }
    Ok(client)
}

pub(super) async fn maintain() -> Result<(), String> {
    let identity = identity().await?;
    // A missing installation has nothing to maintain. Avoid reporting it as busy
    // to the first interactive launch while the startup check is in progress.
    if !check(&identity).await?.ready {
        return Ok(());
    }
    let _slot = tokio::time::timeout(Duration::from_secs(120), SLOT.clone().lock_owned())
        .await
        .map_err(|_| busy())?;
    if wait_for_task(&identity, true).await? {
        request(&identity, "", "maintenance", &[]).await?;
    }
    Ok(())
}

pub(super) async fn prepare(
    sources: &[String],
    wait: bool,
) -> Result<(Lease, Vec<String>), String> {
    let slot = if wait {
        tokio::time::timeout(Duration::from_secs(120), SLOT.clone().lock_owned())
            .await
            .map_err(|_| busy())?
    } else {
        SLOT.clone().try_lock_owned().map_err(|_| busy())?
    };
    let identity = identity().await?;
    if !wait_for_task(&identity, wait).await? {
        return Err(crate::localized_error!(
            "backendErrors.backup.vssHelperRequired"
        ));
    }
    for source in sources {
        verify_source_path(std::path::Path::new(&source[..3]), &source[3..], false)?;
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    let client = request(&identity, &id, "backup", sources).await?;
    let directory = identity.root.join("sessions").join(&id);
    let path = directory.join("receipt.json");
    // The nonce must also exist in the SYSTEM-owned directory: a forged pipe is insufficient.
    let proof = receipt(&path, &id, &identity.sid)?;
    if !proof.ready || proof.removed {
        return Err(failed());
    }
    let snapshot = directory.join("snapshot");
    let paths = sources
        .iter()
        .map(|source| {
            verify_source_path(&snapshot, &source[3..], true)?;
            // A local connection string overrides daemon/env link options, so nothing can escape the snapshot.
            let path = snapshot.join(&source[3..]);
            Ok(format!(
                ":local,copy_links=false,links=false,no_check_updated=false:{}",
                path.display()
            ))
        })
        .collect::<Result<Vec<_>, String>>()?;
    let (finish, signal) = oneshot::channel();
    let task = crate::utils::spawn(maintain_connection(client, signal));
    Ok((
        Lease {
            connection: Mutex::new(Some(Connection { finish, task })),
            receipt: path,
            id,
            sid: identity.sid,
            _slot: slot,
        },
        paths,
    ))
}

fn verify_source_path(
    base: &std::path::Path,
    relative: &str,
    check_readable: bool,
) -> Result<(), String> {
    use std::os::windows::fs::MetadataExt;
    let mut path = base.to_path_buf();
    for component in std::path::Path::new(relative).components() {
        let std::path::Component::Normal(name) = component else {
            return Err(invalid_source());
        };
        path.push(name);
        let info = std::fs::symlink_metadata(&path).map_err(|_| invalid_source())?;
        if info.file_attributes() & 0x400 != 0 {
            return Err(invalid_source());
        }
    }
    let info = std::fs::metadata(&path).map_err(|_| invalid_source())?;
    if info.is_dir() {
        std::fs::read_dir(path).map_err(|_| invalid_source())?;
    } else if check_readable {
        std::fs::File::open(path).map_err(|_| invalid_source())?;
    }
    Ok(())
}

async fn write_message(client: &mut NamedPipeClient, payload: &[u8]) -> Result<(), String> {
    tokio::time::timeout(Duration::from_secs(10), client.write_all(payload))
        .await
        .map_err(|_| cleanup_failed())?
        .map_err(|_| cleanup_failed())
}

async fn maintain_connection(
    mut client: BufReader<NamedPipeClient>,
    mut finish: oneshot::Receiver<()>,
) -> Result<(), String> {
    let interval = Duration::from_secs(15);
    let mut heartbeat = tokio::time::interval_at(tokio::time::Instant::now() + interval, interval);
    loop {
        tokio::select! {
            result = &mut finish => {
                if result.is_err() {
                    // Lease dropped with no finish request. Closing the pipe releases the helper.
                    return Ok(());
                }
                break;
            }
            _ = heartbeat.tick() => {
                write_message(client.get_mut(), b"keepalive\n").await?;
                let reply = tokio::time::timeout(Duration::from_secs(15), line(&mut client))
                    .await.map_err(|_| cleanup_failed())??;
                if reply["alive"] != true {
                    return Err(cleanup_failed());
                }
            }
        }
    }

    write_message(client.get_mut(), b"finish\n").await?;
    let reply = tokio::time::timeout(Duration::from_secs(60), line(&mut client))
        .await
        .map_err(|_| cleanup_failed())?
        .map_err(|_| cleanup_failed())?;
    if reply.get("removed").and_then(serde_json::Value::as_bool) != Some(true) {
        return Err(cleanup_failed());
    }
    Ok(())
}

impl Lease {
    pub(super) async fn interrupted(&self) -> bool {
        self.connection
            .lock()
            .await
            .as_ref()
            .is_some_and(|connection| connection.task.is_finished())
    }

    pub(super) async fn finish(&self) -> Result<(), String> {
        let mut connection = self.connection.lock().await;
        if let Some(Connection { finish, task }) = connection.take() {
            let _ = finish.send(());
            let _ = task.await;
        }
        let until = tokio::time::Instant::now() + Duration::from_secs(20);
        loop {
            let proof =
                receipt(&self.receipt, &self.id, &self.sid).map_err(|_| cleanup_failed())?;
            if proof.removed {
                return match proof.end_reason.as_deref() {
                    Some("finished") => Ok(()),
                    Some("expired") => Err(crate::localized_error!(
                        "backendErrors.backup.vssLeaseExpired"
                    )),
                    _ => Err(crate::localized_error!("backendErrors.backup.vssLeaseLost")),
                };
            }
            if tokio::time::Instant::now() >= until {
                return Err(cleanup_failed());
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn private_user_owned_pipe_is_not_a_system_helper() {
        let name = format!(
            r"\\.\pipe\rclone-manager-owner-test-{}",
            uuid::Uuid::new_v4().simple()
        );
        let server = tokio::net::windows::named_pipe::ServerOptions::new()
            .first_pipe_instance(true)
            .create(&name)
            .unwrap();
        let client = ClientOptions::new().open(&name).unwrap();
        server.connect().await.unwrap();
        assert!(!is_system_pipe(&client));
    }

    #[test]
    fn protected_receipt_must_belong_to_the_requested_job_and_account() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("receipt.json");
        let job = "e9ad5368d54f41aea9fbc97b7674c4a0";
        let sid = "S-1-5-21-123-456-789-1001";
        let proof = serde_json::json!({
            "Version": 1,
            "Id": job,
            "Sid": sid,
            "ShadowId": "4c95dd5f-42ab-4e00-b2a8-19b8ca802684",
            "Volume": r"\\?\Volume{022acb7b-8173-4f4e-bdd2-5d04edfa704c}\",
            "Device": r"\\?\GLOBALROOT\Device\HarddiskVolumeShadowCopy42",
            "Ready": true,
            "Removed": false,
        });
        std::fs::write(&path, serde_json::to_vec(&proof).unwrap()).unwrap();

        assert!(receipt(&path, job, sid).is_ok());
        assert!(receipt(&path, "3a0c81842a86435185dbea6e5acc85f5", sid).is_err());
        assert!(receipt(&path, job, "S-1-5-21-123-456-789-1002").is_err());
    }

    #[tokio::test]
    async fn broken_pipe_uses_the_protected_expiry_receipt() {
        let directory = tempfile::tempdir().unwrap();
        let lease = Lease {
            connection: Mutex::new(Some(Connection {
                finish: oneshot::channel().0,
                task: tokio::spawn(async { Err(cleanup_failed()) }),
            })),
            receipt: directory.path().join("receipt.json"),
            id: "e9ad5368d54f41aea9fbc97b7674c4a0".into(),
            sid: "S-1-5-21-123-456-789-1001".into(),
            _slot: std::sync::Arc::new(Mutex::new(())).lock_owned().await,
        };
        let record = serde_json::json!({
            "Version": 1,
            "Id": lease.id,
            "Sid": lease.sid,
            "ShadowId": "4c95dd5f-42ab-4e00-b2a8-19b8ca802684",
            "Volume": r"\\?\Volume{022acb7b-8173-4f4e-bdd2-5d04edfa704c}\",
            "Device": r"\\?\GLOBALROOT\Device\HarddiskVolumeShadowCopy42",
            "Ready": false,
            "Removed": true,
            "EndReason": "expired",
        });
        std::fs::write(&lease.receipt, serde_json::to_vec(&record).unwrap()).unwrap();
        assert!(
            lease
                .finish()
                .await
                .unwrap_err()
                .contains("vssLeaseExpired")
        );
    }

    #[test]
    fn helper_identity_is_only_an_individual_windows_account() {
        assert!(valid_sid("S-1-5-21-123-456-789-1001"));
        for sid in [
            "",
            "S-1-5-18",
            "S-1-5-32-544",
            "S-1-5-21-1-2-3-4;anything",
            "S-1-5-21-1-2-3-4294967296",
        ] {
            assert!(!valid_sid(sid));
        }
    }
}
