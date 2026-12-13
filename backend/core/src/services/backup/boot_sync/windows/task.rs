use std::os::windows::fs::MetadataExt;
use std::path::Path;
use std::ptr::{null, null_mut};

use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, VARIANT_TRUE};
use windows::Win32::System::TaskScheduler::{
    IExecAction, IRegisteredTask, TASK_LOGON_PASSWORD, TASK_RUNLEVEL_LUA, TASK_STATE_RUNNING,
};
use windows::Win32::System::Variant::VariantTimeToSystemTime;
use windows::core::{BSTR, Interface};
use windows_sys::Win32::Foundation::{FILETIME, SYSTEMTIME};
use windows_sys::Win32::System::{
    EventLog::*,
    Time::{SystemTimeToFileTime, TzSpecificLocalTimeToSystemTimeEx},
};
use windows_sys::core::w;

use super::super::{BootSyncTaskDetails, BootSyncTaskState};
use crate::utils::app::{windows_scheduler::connect_local, windows_token::account_sid};

/// Call the reader while all COM objects and their apartment are still alive.
pub(super) fn with_registered<T>(
    name: &str,
    read: impl FnOnce(Option<&IRegisteredTask>) -> windows::core::Result<T>,
) -> windows::core::Result<T> {
    let (service, folder, _apartment) = connect_local()?;
    // The folder and service must be released before COM is uninitialised.
    let result = match unsafe { folder.GetTask(&BSTR::from(name)) } {
        Ok(task) => read(Some(&task)),
        Err(error) if error.code() == ERROR_FILE_NOT_FOUND.to_hresult() => read(None),
        Err(error) => Err(error),
    };
    drop(folder);
    drop(service);
    result
}

pub(super) fn matches_details(
    task: &IRegisteredTask,
    expected: &BootSyncTaskDetails,
) -> windows::core::Result<bool> {
    unsafe {
        let definition = task.Definition()?;
        let principal = definition.Principal()?;
        let mut user = BSTR::new();
        let mut logon = Default::default();
        let mut run_level = Default::default();
        principal.UserId(&mut user)?;
        principal.LogonType(&mut logon)?;
        principal.RunLevel(&mut run_level)?;
        if logon != TASK_LOGON_PASSWORD
            || run_level != TASK_RUNLEVEL_LUA
            || !account_sid(&user.to_string()).is_ok_and(|sid| sid == expected.account_sid)
        {
            return Ok(false);
        }

        let actions = definition.Actions()?;
        let mut count = 0;
        actions.Count(&mut count)?;
        if count != 1 {
            return Ok(false);
        }
        let Ok(action) = actions.get_Item(1)?.cast::<IExecAction>() else {
            return Ok(false);
        };
        let mut path = BSTR::new();
        let mut arguments = BSTR::new();
        let mut working_directory = BSTR::new();
        action.Path(&mut path)?;
        action.Arguments(&mut arguments)?;
        action.WorkingDirectory(&mut working_directory)?;
        Ok(path.to_string().eq_ignore_ascii_case(&expected.command)
            && arguments == expected.arguments
            && working_directory.is_empty())
    }
}

pub(super) fn status(
    name: &str,
    expected: &BootSyncTaskDetails,
    approval_file: &Path,
) -> windows::core::Result<(BootSyncTaskState, Option<i32>)> {
    with_registered(name, |task| {
        let Some(task) = task else {
            return Ok((BootSyncTaskState::Missing, None));
        };
        if !matches_details(task, expected)? {
            return Ok((BootSyncTaskState::Mismatch, None));
        }
        unsafe {
            if task.State()? == TASK_STATE_RUNNING {
                return Ok((BootSyncTaskState::Matching, Some(0x41301)));
            }
            if task.Enabled()? != VARIANT_TRUE {
                return Ok((BootSyncTaskState::Disabled, None));
            }
            let last_result = task.LastTaskResult()?;
            let result = approval_file.metadata().ok().and_then(|meta| {
                let approved = meta.last_write_time();
                logon_failure(name, approved).or_else(|| {
                    let last_run = local_date_as_file_time(task.LastRunTime().ok()?)?;
                    (last_run < approved).then_some(0x41303)
                })
            });
            Ok((
                BootSyncTaskState::Matching,
                Some(result.unwrap_or(last_result)),
            ))
        }
    })
}

fn local_date_as_file_time(date: f64) -> Option<u64> {
    let mut local = windows::Win32::Foundation::SYSTEMTIME::default();
    let mut utc = SYSTEMTIME::default();
    let mut file = FILETIME::default();
    unsafe {
        if VariantTimeToSystemTime(date, &mut local) == 0
            || TzSpecificLocalTimeToSystemTimeEx(null(), (&raw const local).cast(), &mut utc) == 0
            || SystemTimeToFileTime(&utc, &mut file) == 0
        {
            return None;
        }
    }
    Some(u64::from(file.dwHighDateTime) << 32 | u64::from(file.dwLowDateTime))
}

struct EventHandle(EVT_HANDLE);

impl EventHandle {
    fn new(handle: EVT_HANDLE) -> Option<Self> {
        (handle != 0).then_some(Self(handle))
    }
}

impl Drop for EventHandle {
    fn drop(&mut self) {
        unsafe { EvtClose(self.0) };
    }
}

// Windows can reject the logon before it updates the task's last run fields.
// Read the latest relevant record, including successful starts and registration
// changes. Its order in the log avoids comparing timestamps from two Windows APIs.
fn logon_failure(name: &str, prepared: u64) -> Option<i32> {
    let query = format!(
        "*[System[(EventID=100 or EventID=101 or EventID=102 or EventID=104 or EventID=106 or EventID=140)] and EventData[Data[@Name='TaskName']='\\{name}']]"
    );
    let query: Vec<_> = query.encode_utf16().chain([0]).collect();
    unsafe {
        let events = EventHandle::new(EvtQuery(
            0,
            w!("Microsoft-Windows-TaskScheduler/Operational"),
            query.as_ptr(),
            EvtQueryChannelPath | EvtQueryReverseDirection,
        ))?;
        let mut event = 0;
        let mut count = 0;
        if EvtNext(events.0, 1, &mut event, 1000, 0, &mut count) == 0 {
            return None;
        }
        let event = EventHandle::new(event)?;
        let paths = [
            w!("Event/System/EventID"),
            w!("Event/System/TimeCreated/@SystemTime"),
            w!("Event/EventData/Data[@Name='ResultCode']"),
        ];
        let context = EventHandle::new(EvtCreateRenderContext(
            paths.len() as u32,
            paths.as_ptr(),
            EvtRenderContextValues,
        ))?;
        let mut size = 0;
        EvtRender(
            context.0,
            event.0,
            EvtRenderEventValues,
            0,
            null_mut(),
            &mut size,
            &mut count,
        );
        if size == 0 || size > 65536 {
            return None;
        }
        let mut buffer =
            vec![EVT_VARIANT::default(); (size as usize).div_ceil(size_of::<EVT_VARIANT>())];
        if EvtRender(
            context.0,
            event.0,
            EvtRenderEventValues,
            size,
            buffer.as_mut_ptr().cast(),
            &mut size,
            &mut count,
        ) == 0
            || count != 3
        {
            return None;
        }
        let [id, time, result, ..] = &buffer[..] else {
            return None;
        };
        if id.Type != EvtVarTypeUInt16 as u32
            || !matches!(id.Anonymous.UInt16Val, 101 | 104)
            || time.Type != EvtVarTypeFileTime as u32
            || time.Anonymous.FileTimeVal < prepared
        {
            return None;
        }
        match result.Type as i32 {
            kind if kind == EvtVarTypeUInt32 || kind == EvtVarTypeHexInt32 => {
                Some(result.Anonymous.UInt32Val as i32)
            }
            kind if kind == EvtVarTypeString && !result.Anonymous.StringVal.is_null() => {
                BSTR::from_wide(windows::core::PCWSTR(result.Anonymous.StringVal).as_wide())
                    .to_string()
                    .parse::<u32>()
                    .ok()
                    .map(|code| code as i32)
            }
            _ => None,
        }
    }
}
