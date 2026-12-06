use std::ffi::OsString;
use std::io;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::ptr::null;

use crate::context::ProductInfo;

use windows::Win32::Foundation::{
    ERROR_ALREADY_EXISTS, ERROR_FILE_NOT_FOUND, ERROR_INVALID_DATA, VARIANT_FALSE, VARIANT_TRUE,
};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
};
use windows::Win32::System::TaskScheduler::*;
use windows::Win32::System::Variant::VARIANT;
use windows::core::{BSTR, Interface};
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
use winreg::{RegKey, RegValue};

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVAL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

/// How long a second launch waits for the first one to end before it leaves.
const CLAIM_WAIT_MS: u32 = 3_000;
/// What the installers start the executable with, while it still exists, to remove the task.
const REMOVE_TASK_ARG: &str = "--remove-windows-startup-task";

/// Acts on what the Windows startup asks of this process, before anything else starts. The
/// installers' cleanup ends it here. A start with the arguments of the startup entry holds a
/// name for the life of the process, and one that finds it taken ends: a machine-wide Run
/// entry and a per-user task can launch together, before either instance has created
/// Tauri's window for receiving single-instance events. A restart starts the new process
/// while the old one is still ending, so a launch waits for it.
pub fn handle_startup_args(product: &ProductInfo) -> Option<OwnedHandle> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args == [REMOVE_TASK_ARG] {
        let result = super::executable().and_then(|path| cleanup(product, path));
        if let Err(error) = &result {
            eprintln!("{error}");
        }
        std::process::exit(i32::from(result.is_err()));
    }
    if args.is_empty() || args != product.autostart_args {
        return None;
    }
    let profile = if cfg!(debug_assertions) {
        "dev"
    } else {
        "release"
    };
    let name = format!(r"Local\{}.startup.{profile}", product.flatpak_id);
    match lock_named(&name, CLAIM_WAIT_MS) {
        Ok(Some(guard)) => Some(guard),
        Ok(None) => std::process::exit(0),
        Err(error) => {
            eprintln!("Could not reserve the Windows startup: {error}");
            None
        }
    }
}

/// Takes a named mutex, waiting up to `wait_ms` for its owner to release it or end. It stays
/// taken for as long as the handle (and the thread that took it) lives.
fn lock_named(name: &str, wait_ms: u32) -> io::Result<Option<OwnedHandle>> {
    use windows_sys::Win32::Foundation::{WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT};
    use windows_sys::Win32::System::Threading::{CreateMutexW, WaitForSingleObject};

    let name: Vec<_> = name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let handle = CreateMutexW(null(), 0, name.as_ptr());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let handle = OwnedHandle::from_raw_handle(handle);
        match WaitForSingleObject(handle.as_raw_handle(), wait_ms) {
            WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Some(handle)),
            WAIT_TIMEOUT => Ok(None),
            _ => Err(io::Error::last_os_error()),
        }
    }
}

// Separate Windows sessions of the same account share one Run value and one task.
struct UserLock(OwnedHandle);

impl UserLock {
    fn acquire(product: &ProductInfo, sid: &str) -> io::Result<Self> {
        use windows_sys::Win32::Foundation::WAIT_TIMEOUT;
        lock_named(
            &format!(r"Global\{}.startup.{sid}", product.flatpak_id),
            10_000,
        )?
        .map(Self)
        .ok_or_else(|| io::Error::from_raw_os_error(WAIT_TIMEOUT as i32))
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

pub(crate) struct Transition {
    pub from: Mode,
    pub to: Mode,
}

impl Transition {
    fn scheduler_state<T>(&self, result: Result<T, String>) -> Result<Option<T>, String> {
        match result {
            Ok(state) => Ok(Some(state)),
            Err(error) if self.from == Mode::Early || self.to == Mode::Early => Err(error),
            Err(error) => {
                log::debug!(
                    "Could not inspect Task Scheduler for regular Windows startup: {error}"
                );
                Ok(None)
            }
        }
    }
}

/// Tasks of a product share this beginning, then the sid of the user they belong to.
fn task_prefix(product: &ProductInfo) -> String {
    format!("{} Early Startup ", product.display_name)
}

/// What the task passes to the executable: what the regular startup entry does.
fn task_arguments(product: &ProductInfo) -> String {
    product.autostart_args.join(" ")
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
    product: ProductInfo,
    _apartment: ComApartment,
}

struct Task {
    definition: ITaskDefinition,
    path: PathBuf,
    matches_settings: bool,
}

struct Registration {
    // Drop the task's COM reference before the scheduler uninitializes COM.
    task: Option<Task>,
    scheduler: Scheduler,
}

impl Scheduler {
    fn connect(product: &ProductInfo, sid: String) -> windows::core::Result<Self> {
        let apartment = ComApartment::initialize()?;
        // The local Task Scheduler uses the caller's Windows identity.
        unsafe {
            let service: ITaskService =
                CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)?;
            let empty = VARIANT::default();
            service.Connect(&empty, &empty, &empty, &empty)?;
            let folder = service.GetFolder(&BSTR::from("\\"))?;
            let name = BSTR::from(format!("{}{sid}", task_prefix(product)));
            let user = BSTR::from(sid);
            Ok(Self {
                service,
                folder,
                name,
                user,
                product: *product,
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
        Task::read(&task, &self.product)?.map(Some).ok_or_else(|| {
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
                .SetSource(&BSTR::from(self.product.flatpak_id))?;
            let principal = definition.Principal()?;
            principal.SetUserId(&self.user)?;
            principal.SetLogonType(TASK_LOGON_INTERACTIVE_TOKEN)?;
            principal.SetRunLevel(TASK_RUNLEVEL_LUA)?;

            let trigger: ILogonTrigger =
                definition.Triggers()?.Create(TASK_TRIGGER_LOGON)?.cast()?;
            trigger.SetUserId(&self.user)?;

            let action: IExecAction = definition.Actions()?.Create(TASK_ACTION_EXEC)?.cast()?;
            action.SetPath(&wide_path(path))?;
            action.SetArguments(&BSTR::from(task_arguments(&self.product)))?;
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
    fn read(task: &IRegisteredTask, product: &ProductInfo) -> Result<Option<Self>, String> {
        unsafe {
            let definition = task.Definition().map_err(message)?;
            let mut source = BSTR::new();
            definition
                .RegistrationInfo()
                .and_then(|info| info.Source(&mut source))
                .map_err(message)?;
            if source != product.flatpak_id {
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
                && arguments == task_arguments(product).as_str()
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

fn message(error: impl ToString) -> String {
    error.to_string()
}

struct RunEntry<'a> {
    root: RegKey,
    name: &'a str,
    command: Option<RegValue<'static>>,
    approval: Option<RegValue<'static>>,
}

impl<'a> RunEntry<'a> {
    fn snapshot(name: &'a str) -> io::Result<Self> {
        let root = RegKey::predef(HKEY_CURRENT_USER);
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

    /// Explorer records the date it was turned off in the last eight bytes of the approval.
    fn turned_off(&self) -> bool {
        self.approval.as_ref().is_some_and(|value| {
            value.bytes.len() >= 8 && value.bytes.iter().rev().take(8).any(|byte| *byte != 0)
        })
    }

    /// Whether the entry is on and runs what `entry` writes (`auto-launch` joins the
    /// path and the arguments with a space).
    fn starts(&self, entry: &auto_launch::AutoLaunch) -> bool {
        use winreg::types::FromRegValue;
        let expected = format!("{} {}", entry.get_app_path(), entry.get_args().join(" "));
        !self.turned_off()
            && self
                .command
                .as_ref()
                .and_then(|value| String::from_reg_value(value).ok())
                .is_some_and(|command| command == expected)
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

fn same_path(left: &Path, right: &Path) -> bool {
    left.as_os_str().eq_ignore_ascii_case(right.as_os_str())
        || matches!((left.canonicalize(), right.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// Keep both original registrations available for rollback, including a different portable copy.
/// The outer error is the registration's, the inner one `save`'s; either undoes the change.
pub(super) fn change<T, E>(
    product: &ProductInfo,
    path: &Path,
    mode: impl FnOnce() -> Result<Option<Transition>, String>,
    refresh: bool,
    save: impl FnOnce() -> Result<T, E>,
) -> Result<Result<T, E>, String> {
    let sid = current_user_sid().map_err(message)?;
    let _lock = UserLock::acquire(product, &sid).map_err(message)?;
    let Some(transition) = mode()? else {
        return Ok(save());
    };
    let mode = transition.to;
    let registration = transition.scheduler_state((|| {
        let scheduler = Scheduler::connect(product, sid).map_err(message)?;
        let task = scheduler.task()?;
        Ok(Registration { task, scheduler })
    })())?;
    let (scheduler, task) = match &registration {
        Some(registration) => (Some(&registration.scheduler), registration.task.as_ref()),
        None => (None, None),
    };
    if refresh && task.is_some_and(|task| !same_path(&task.path, path) && task.path.is_file()) {
        // Launching a second copy must not replace the selected working executable.
        return Ok(save());
    }
    let user = RunEntry::snapshot(product.display_name).map_err(message)?;
    let run = super::entry(product.display_name, path, product.autostart_args)?;
    let mut changed_run = false;
    let mut changed_task = false;

    let result = (|| {
        if let Some(scheduler) = scheduler.filter(|_| mode == Mode::Early) {
            if !task.is_some_and(|task| task.matches_settings && same_path(&task.path, path)) {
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
        // Only this user's entry changes: a machine-wide one also starts the app for others.
        // A refresh leaves an entry that is current, or that the user turned off in Task
        // Manager, as it is; writing it would turn it back on.
        if mode == Mode::Standard {
            if !user.starts(&run) && !(refresh && user.turned_off()) {
                changed_run = true;
                super::write(&run, true)?;
            }
        } else if user.command.is_some() {
            changed_run = true;
            user.remove(RUN_KEY).map_err(message)?;
        }

        if let Some(scheduler) = scheduler.filter(|_| mode != Mode::Early && task.is_some()) {
            scheduler.remove().map_err(message)?;
            changed_task = true;
        }
        Ok(save())
    })();

    if !matches!(result, Ok(Ok(_))) {
        if let Some(scheduler) = scheduler.filter(|_| changed_task) {
            let restored = match task {
                Some(task) => scheduler.register(&task.definition),
                None => scheduler.remove(),
            };
            if let Err(error) = restored {
                log::error!("Could not restore the previous Windows startup task: {error}");
            }
        }
        if changed_run {
            user.restore();
        }
    }

    result
}

/// Installers remove only the task pointing to the executable they are about to delete.
fn cleanup(product: &ProductInfo, path: &Path) -> Result<(), String> {
    let sid = current_user_sid().map_err(message)?;
    let scheduler = Scheduler::connect(product, sid).map_err(message)?;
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
            if name.to_string().starts_with(&task_prefix(product))
                && Task::read(&task, product)?.is_some_and(|task| same_path(&task.path, path))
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

    fn desktop() -> ProductInfo {
        ProductInfo {
            display_name: "RClone Manager",
            flatpak_id: "io.github.zarestia_dev.rclone-manager",
            autostart_args: &["--tray"],
            ..Default::default()
        }
    }

    fn server() -> ProductInfo {
        ProductInfo {
            display_name: "RClone Manager Server",
            flatpak_id: "io.github.zarestia_dev.rclone-manager.server",
            ..Default::default()
        }
    }

    #[test]
    fn each_product_has_its_own_task_and_arguments() {
        assert_eq!(task_prefix(&desktop()), "RClone Manager Early Startup ");
        // One product's tasks never begin like the other's.
        assert!(!task_prefix(&server()).starts_with(&task_prefix(&desktop())));
        assert_eq!(task_arguments(&desktop()), "--tray");
        assert_eq!(task_arguments(&server()), "");
    }

    #[test]
    fn overlapping_tray_launches_share_one_session_reservation() {
        let name = format!(
            r"Local\rclone-manager-test.tray-start.{}",
            std::process::id()
        );
        let first = lock_named(&name, 0).unwrap().unwrap();
        // A mutex belongs to the thread that took it, so another launch is another thread.
        let second =
            std::thread::scope(|scope| scope.spawn(|| lock_named(&name, 50)).join().unwrap());
        assert!(second.unwrap().is_none());
        drop(first);
        assert!(lock_named(&name, 0).unwrap().is_some());
    }

    #[test]
    fn a_restart_takes_over_from_the_launch_that_is_ending() {
        let name = format!(r"Local\rclone-manager-test.restart.{}", std::process::id());
        // The ending launch no longer runs, but its handle still names the mutex.
        let ending =
            std::thread::scope(|scope| scope.spawn(|| lock_named(&name, 0)).join().unwrap());
        let ending = ending.unwrap().unwrap();
        assert!(lock_named(&name, 50).unwrap().is_some());
        drop(ending);
    }

    #[test]
    fn regular_startup_can_change_with_an_unavailable_scheduler() {
        for (from, to) in [(Mode::Off, Mode::Standard), (Mode::Standard, Mode::Off)] {
            let state = Transition { from, to }.scheduler_state::<()>(Err("unavailable".into()));
            assert_eq!(state, Ok(None));
        }
    }

    #[test]
    fn entering_and_leaving_early_startup_requires_a_working_scheduler() {
        for (from, to) in [
            (Mode::Off, Mode::Early),
            (Mode::Standard, Mode::Early),
            (Mode::Early, Mode::Standard),
            (Mode::Early, Mode::Off),
        ] {
            let state = Transition { from, to }.scheduler_state::<()>(Err("unavailable".into()));
            assert_eq!(state, Err("unavailable".into()));
        }
    }

    #[test]
    #[ignore = "uses a disposable Run value on a Windows test machine"]
    fn regular_startup_updates_the_registry_when_scheduler_com_cannot_initialize() {
        use windows::Win32::System::Com::COINIT_APARTMENTTHREADED;

        std::thread::spawn(|| {
            // Scheduler::connect requires MTA. Establish an incompatible COM apartment
            // on this thread to exercise its real failure without stopping a system service.
            let _apartment = unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
                ComApartment
            };
            assert!(Scheduler::connect(&desktop(), current_user_sid().unwrap()).is_err());

            let name: &'static str =
                Box::leak(format!("RClone Manager Startup Test {}", std::process::id()).into());
            let product = ProductInfo {
                display_name: name,
                ..desktop()
            };
            // A concurrent sign-in must never execute anything from this test value.
            let path = std::env::temp_dir().join(format!("{name} - nonexistent.exe"));
            assert!(!path.exists());
            let run = super::super::entry(name, &path, product.autostart_args).unwrap();
            let initial = RunEntry::snapshot(name).unwrap();
            assert!(initial.command.is_none() && initial.approval.is_none());

            struct RestoreRun<'a>(RunEntry<'a>);
            impl Drop for RestoreRun<'_> {
                fn drop(&mut self) {
                    self.0.restore();
                }
            }
            let restore = RestoreRun(initial);
            let change_mode = |from, to, refresh| {
                change(
                    &product,
                    &path,
                    || Ok(Some(Transition { from, to })),
                    refresh,
                    || Ok::<_, String>(()),
                )
            };
            let user = || RunEntry::snapshot(name).unwrap();

            assert!(
                change_mode(Mode::Off, Mode::Standard, false)
                    .unwrap()
                    .is_ok()
            );
            assert!(user().starts(&run));
            assert!(change_mode(Mode::Standard, Mode::Early, false).is_err());
            assert!(user().starts(&run));
            // Off in Task Manager: a refresh keeps it off, the user's own choice turns it on.
            let mut off = vec![3, 0, 0, 0];
            off.extend_from_slice(&[1; 8]);
            restore
                .0
                .root
                .create_subkey(APPROVAL_KEY)
                .unwrap()
                .0
                .set_raw_value(
                    name,
                    &RegValue {
                        bytes: off.into(),
                        vtype: winreg::enums::REG_BINARY,
                    },
                )
                .unwrap();
            assert!(
                change_mode(Mode::Standard, Mode::Standard, true)
                    .unwrap()
                    .is_ok()
            );
            assert!(user().turned_off());
            assert!(
                change_mode(Mode::Off, Mode::Standard, false)
                    .unwrap()
                    .is_ok()
            );
            assert!(user().starts(&run));
            assert!(
                change_mode(Mode::Standard, Mode::Off, false)
                    .unwrap()
                    .is_ok()
            );
            assert!(user().command.is_none());
        })
        .join()
        .unwrap();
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
