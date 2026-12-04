use std::ffi::OsString;
use std::io;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::ptr::null;

use windows::Win32::Foundation::{
    ERROR_ALREADY_EXISTS, ERROR_FILE_NOT_FOUND, ERROR_INVALID_DATA, VARIANT_FALSE, VARIANT_TRUE,
};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
};
use windows::Win32::System::TaskScheduler::*;
use windows::Win32::System::Variant::VARIANT;
use windows::core::{BSTR, Interface};
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE};
use winreg::{RegKey, RegValue};

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVAL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const TASK_PREFIX: &str = "RClone Manager Early Startup ";
const SOURCE: &str = "io.github.zarestia_dev.rclone-manager";
const TRAY_ARGS: &str = "--tray";
// Separate Windows sessions of the same account share one Run value and one task.
struct UserLock(OwnedHandle);

impl UserLock {
    fn acquire(sid: &str) -> io::Result<Self> {
        use windows_sys::Win32::Foundation::{WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT};
        use windows_sys::Win32::System::Threading::{CreateMutexW, WaitForSingleObject};
        let name: Vec<_> = format!(r"Global\{SOURCE}.startup.{sid}")
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            let handle = CreateMutexW(null(), 0, name.as_ptr());
            if handle.is_null() {
                return Err(io::Error::last_os_error());
            }
            let handle = OwnedHandle::from_raw_handle(handle);
            match WaitForSingleObject(handle.as_raw_handle(), 10_000) {
                WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Self(handle)),
                WAIT_TIMEOUT => Err(io::Error::from_raw_os_error(WAIT_TIMEOUT as i32)),
                _ => Err(io::Error::last_os_error()),
            }
        }
    }
}

impl Drop for UserLock {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::System::Threading::ReleaseMutex(self.0.as_raw_handle()) };
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    Off,
    Standard,
    Early,
}

impl Mode {
    pub(crate) fn from_settings(enabled: bool, early: bool) -> Self {
        match (enabled, early) {
            (false, _) => Self::Off,
            (true, false) => Self::Standard,
            (true, true) => Self::Early,
        }
    }
}

struct ComApartment;

impl ComApartment {
    fn initialize() -> windows::core::Result<Self> {
        // This runs on the blocking pool or at entry to the uninstall helper.
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok()? };
        Ok(Self)
    }
}

impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

struct Scheduler {
    service: ITaskService,
    folder: ITaskFolder,
    name: BSTR,
    user: BSTR,
    _apartment: ComApartment,
}

struct Task {
    definition: ITaskDefinition,
    path: PathBuf,
    matches_settings: bool,
}

impl Scheduler {
    fn connect(sid: String) -> windows::core::Result<Self> {
        let apartment = ComApartment::initialize()?;
        // The local Task Scheduler uses the caller's Windows identity.
        unsafe {
            let service: ITaskService =
                CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)?;
            let empty = VARIANT::default();
            service.Connect(&empty, &empty, &empty, &empty)?;
            let folder = service.GetFolder(&BSTR::from("\\"))?;
            let name = BSTR::from(format!("{TASK_PREFIX}{sid}"));
            let user = BSTR::from(sid);
            Ok(Self {
                service,
                folder,
                name,
                user,
                _apartment: apartment,
            })
        }
    }

    fn task(&self) -> Result<Option<Task>, String> {
        let task = match unsafe { self.folder.GetTask(&self.name) } {
            Ok(task) => task,
            Err(error) if error.code() == ERROR_FILE_NOT_FOUND.to_hresult() => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        Task::read(&task)?.map(Some).ok_or_else(|| {
            message(windows::core::Error::from_hresult(
                ERROR_ALREADY_EXISTS.to_hresult(),
            ))
        })
    }

    fn register(&self, definition: &ITaskDefinition) -> windows::core::Result<()> {
        let empty = VARIANT::default();
        unsafe {
            self.folder.RegisterTaskDefinition(
                &self.name,
                definition,
                TASK_CREATE_OR_UPDATE.0,
                &VARIANT::from(self.user.clone()),
                &empty,
                TASK_LOGON_INTERACTIVE_TOKEN,
                &empty,
            )?;
        }
        Ok(())
    }

    fn install(&self, path: &Path) -> windows::core::Result<()> {
        let directory = path.parent().expect("executable has a parent directory");
        unsafe {
            let definition = self.service.NewTask(0)?;
            definition
                .RegistrationInfo()?
                .SetSource(&BSTR::from(SOURCE))?;
            let principal = definition.Principal()?;
            principal.SetUserId(&self.user)?;
            principal.SetLogonType(TASK_LOGON_INTERACTIVE_TOKEN)?;
            principal.SetRunLevel(TASK_RUNLEVEL_LUA)?;

            let trigger: ILogonTrigger =
                definition.Triggers()?.Create(TASK_TRIGGER_LOGON)?.cast()?;
            trigger.SetUserId(&self.user)?;

            let action: IExecAction = definition.Actions()?.Create(TASK_ACTION_EXEC)?.cast()?;
            action.SetPath(&wide_path(path))?;
            action.SetArguments(&BSTR::from(TRAY_ARGS))?;
            action.SetWorkingDirectory(&wide_path(directory))?;

            let settings = definition.Settings()?;
            settings.SetMultipleInstances(TASK_INSTANCES_IGNORE_NEW)?;
            settings.SetExecutionTimeLimit(&BSTR::from("PT0S"))?;
            settings.SetDisallowStartIfOnBatteries(VARIANT_FALSE)?;
            settings.SetStopIfGoingOnBatteries(VARIANT_FALSE)?;
            self.register(&definition)
        }
    }

    fn remove(&self) -> windows::core::Result<()> {
        unsafe { self.folder.DeleteTask(&self.name, 0) }
    }
}

impl Task {
    fn read(task: &IRegisteredTask) -> Result<Option<Self>, String> {
        unsafe {
            let definition = task.Definition().map_err(message)?;
            let mut source = BSTR::new();
            definition
                .RegistrationInfo()
                .and_then(|info| info.Source(&mut source))
                .map_err(message)?;
            if source != SOURCE {
                return Ok(None);
            }

            let actions = definition.Actions().map_err(message)?;
            let mut count = 0;
            actions.Count(&mut count).map_err(message)?;
            if count != 1 {
                return Ok(None);
            }
            let action: IExecAction = actions
                .get_Item(1)
                .and_then(|action| action.cast())
                .map_err(message)?;
            let mut path = BSTR::new();
            let mut arguments = BSTR::new();
            let mut directory = BSTR::new();
            action.Path(&mut path).map_err(message)?;
            action.Arguments(&mut arguments).map_err(message)?;
            action.WorkingDirectory(&mut directory).map_err(message)?;
            let path = PathBuf::from(OsString::from_wide(&path));
            let directory = PathBuf::from(OsString::from_wide(&directory));

            let principal = definition.Principal().map_err(message)?;
            let mut logon_type = TASK_LOGON_TYPE::default();
            let mut level = TASK_RUNLEVEL_TYPE::default();
            principal.LogonType(&mut logon_type).map_err(message)?;
            principal.RunLevel(&mut level).map_err(message)?;
            let triggers = definition.Triggers().map_err(message)?;
            let mut trigger_count = 0;
            triggers.Count(&mut trigger_count).map_err(message)?;
            let logon_trigger = trigger_count == 1
                && triggers
                    .get_Item(1)
                    .and_then(|trigger| trigger.cast::<ILogonTrigger>())
                    .is_ok();

            let matches_settings = task.Enabled().map_err(message)? == VARIANT_TRUE
                && arguments == TRAY_ARGS
                && path
                    .parent()
                    .is_some_and(|parent| same_path(parent, &directory))
                && logon_type == TASK_LOGON_INTERACTIVE_TOKEN
                && level == TASK_RUNLEVEL_LUA
                && logon_trigger;
            Ok(Some(Self {
                definition,
                path,
                matches_settings,
            }))
        }
    }
}

fn wide_path(path: &Path) -> BSTR {
    BSTR::from_wide(&path.as_os_str().encode_wide().collect::<Vec<_>>())
}

fn current_user_sid() -> io::Result<String> {
    use std::ptr::{null_mut, read_unaligned};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::{
        Authorization::ConvertSidToStringSidW, GetTokenInformation, TOKEN_QUERY, TOKEN_USER,
        TokenUser,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return Err(io::Error::last_os_error());
        }
        let token = OwnedHandle::from_raw_handle(token);
        let mut length = 0;
        GetTokenInformation(token.as_raw_handle(), TokenUser, null_mut(), 0, &mut length);
        if length == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut buffer = vec![0usize; (length as usize).div_ceil(size_of::<usize>())];
        if GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            buffer.as_mut_ptr().cast(),
            length,
            &mut length,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let info = read_unaligned(buffer.as_ptr().cast::<TOKEN_USER>());
        let mut sid = null_mut();
        if ConvertSidToStringSidW(info.User.Sid, &mut sid) == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut length = 0;
        while *sid.add(length) != 0 {
            length += 1;
        }
        let string = String::from_utf16_lossy(std::slice::from_raw_parts(sid, length));
        LocalFree(sid.cast());
        Ok(string)
    }
}

fn message(error: windows::core::Error) -> String {
    error.to_string()
}

struct RunEntry<'a> {
    root: RegKey,
    name: &'a str,
    command: Option<RegValue<'static>>,
    approval: Option<RegValue<'static>>,
}

impl<'a> RunEntry<'a> {
    fn snapshot(root: RegKey, name: &'a str) -> io::Result<Self> {
        Ok(Self {
            command: Self::value(&root, RUN_KEY, name)?,
            approval: Self::value(&root, APPROVAL_KEY, name)?,
            root,
            name,
        })
    }

    fn value(root: &RegKey, key: &str, name: &str) -> io::Result<Option<RegValue<'static>>> {
        match root
            .open_subkey_with_flags(key, KEY_READ)
            .and_then(|key| key.get_raw_value(name))
        {
            Ok(value) => Ok(Some(value)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn is_active(&self, command: &str) -> io::Result<bool> {
        let registration = self
            .root
            .open_subkey_with_flags(RUN_KEY, KEY_READ)
            .and_then(|key| key.get_value::<String, _>(self.name));
        let registration = match registration {
            Ok(value) => value,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(error),
        };
        let approved = Self::value(&self.root, APPROVAL_KEY, self.name)?;
        // Explorer records the disable date in the final eight bytes of StartupApproved.
        let enabled = approved.is_none_or(|value| {
            value.bytes.len() < 8 || value.bytes.iter().rev().take(8).all(|byte| *byte == 0)
        });
        Ok(registration == command && enabled)
    }

    fn remove(&self, key: &str) -> io::Result<()> {
        match self
            .root
            .open_subkey_with_flags(key, KEY_SET_VALUE)
            .and_then(|key| key.delete_value(self.name))
        {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            result => result,
        }
    }

    fn restore(&self) {
        for (key, original) in [
            (RUN_KEY, self.command.as_ref()),
            (APPROVAL_KEY, self.approval.as_ref()),
        ] {
            let result = (|| {
                if Self::value(&self.root, key, self.name)?.as_ref() == original {
                    return Ok(());
                }
                match original {
                    Some(value) => self
                        .root
                        .create_subkey(key)
                        .and_then(|(key, _)| key.set_raw_value(self.name, value)),
                    None => self.remove(key),
                }
            })();
            if let Err(error) = result {
                log::error!("Could not restore the previous Windows startup entry: {error}");
            }
        }
    }
}

fn io_message(error: io::Error) -> String {
    error.to_string()
}

fn same_path(left: &Path, right: &Path) -> bool {
    left.as_os_str().eq_ignore_ascii_case(right.as_os_str())
        || matches!((left.canonicalize(), right.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// Keep both original registrations available for rollback, including a different portable copy.
pub(super) fn change<T>(
    name: &str,
    path: &Path,
    mode: impl FnOnce() -> Result<Option<Mode>, String>,
    refresh: bool,
    save: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let sid = current_user_sid().map_err(|error| error.to_string())?;
    let _lock = UserLock::acquire(&sid).map_err(|error| error.to_string())?;
    let Some(mode) = mode()? else {
        return save();
    };
    let scheduler = Scheduler::connect(sid).map_err(message)?;
    let task = scheduler.task()?;
    if refresh
        && task
            .as_ref()
            .is_some_and(|task| !same_path(&task.path, path) && task.path.is_file())
    {
        // Launching a second copy must not replace the selected working executable.
        return save();
    }
    let user = RunEntry::snapshot(RegKey::predef(HKEY_CURRENT_USER), name).map_err(io_message)?;
    let system =
        RunEntry::snapshot(RegKey::predef(HKEY_LOCAL_MACHINE), name).map_err(io_message)?;
    let mut changed_run = false;
    let mut changed_task = false;

    let result = (|| {
        if mode == Mode::Early {
            if !task
                .as_ref()
                .is_some_and(|task| task.matches_settings && same_path(&task.path, path))
            {
                scheduler.install(path).map_err(message)?;
                changed_task = true;
            }
            if !scheduler
                .task()?
                .is_some_and(|task| task.matches_settings && same_path(&task.path, path))
            {
                return Err(message(windows::core::Error::from_hresult(
                    ERROR_INVALID_DATA.to_hresult(),
                )));
            }
        }
        if mode == Mode::Standard {
            let command = format!(
                "{} {TRAY_ARGS}",
                super::quote_path(&path.display().to_string())
            );
            if !user.is_active(&command).map_err(io_message)?
                && !system.is_active(&command).map_err(io_message)?
            {
                changed_run = true;
                // Keep auto-launch's existing scope selection and StartupApproved handling.
                super::entry(name, path, &[TRAY_ARGS])?
                    .enable()
                    .map_err(|error| error.to_string())?;
                if !user.is_active(&command).map_err(io_message)?
                    && !system.is_active(&command).map_err(io_message)?
                {
                    return Err(message(windows::core::Error::from_hresult(
                        ERROR_INVALID_DATA.to_hresult(),
                    )));
                }
            }
        } else {
            // Previous elevated launches may have put the original entry in HKLM.
            for old in [&system, &user] {
                if old.command.is_some() {
                    changed_run = true;
                    old.remove(RUN_KEY).map_err(io_message)?;
                }
            }
        }

        if mode != Mode::Early && task.is_some() {
            scheduler.remove().map_err(message)?;
            changed_task = true;
        }
        save()
    })();

    if result.is_err() {
        if changed_task {
            let restored = match &task {
                Some(task) => scheduler.register(&task.definition),
                None => scheduler.remove(),
            };
            if let Err(error) = restored {
                log::error!("Could not restore the previous Windows startup task: {error}");
            }
        }
        if changed_run {
            user.restore();
            system.restore();
        }
    }

    result
}

/// Installers remove only the task pointing to the executable they are about to delete.
pub(super) fn cleanup(path: &Path) -> Result<(), String> {
    let sid = current_user_sid().map_err(|error| error.to_string())?;
    let scheduler = Scheduler::connect(sid).map_err(message)?;
    // A machine-wide MSI is uninstalled by the installer service and may have
    // registered tasks from several interactive users.
    unsafe {
        let tasks = scheduler
            .folder
            .GetTasks(TASK_ENUM_HIDDEN.0)
            .map_err(message)?;
        for index in 1..=tasks.Count().map_err(message)? {
            let task = tasks.get_Item(&VARIANT::from(index)).map_err(message)?;
            let name = task.Name().map_err(message)?;
            if name.to_string().starts_with(TASK_PREFIX)
                && Task::read(&task)?.is_some_and(|task| same_path(&task.path, path))
            {
                scheduler.folder.DeleteTask(&name, 0).map_err(message)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_startup_ignores_the_saved_early_preference() {
        assert!(Mode::from_settings(false, true) == Mode::Off);
        assert!(Mode::from_settings(false, false) == Mode::Off);
    }

    #[test]
    fn only_enabled_startup_can_select_either_registration() {
        assert!(Mode::from_settings(true, false) == Mode::Standard);
        assert!(Mode::from_settings(true, true) == Mode::Early);
    }

    #[test]
    fn cleaning_an_installation_distinguishes_portable_copies() {
        let base = Path::new(r"C:\RCM QA\prenosná\RClone Manager.exe");
        assert!(same_path(
            base,
            Path::new(r"c:\rcm qa\prenosná\rclone manager.exe")
        ));
        assert!(!same_path(
            base,
            Path::new(r"C:\RCM QA\ďalšia\RClone Manager.exe")
        ));
    }
}
