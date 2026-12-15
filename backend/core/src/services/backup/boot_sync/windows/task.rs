use std::os::windows::fs::MetadataExt;
use std::path::Path;
use std::ptr::null_mut;

use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, VARIANT_FALSE, VARIANT_TRUE};
use windows::Win32::System::TaskScheduler::{
    IBootTrigger, IExecAction, IRegisteredTask, ITaskDefinition, ITrigger,
    TASK_INSTANCES_IGNORE_NEW, TASK_LOGON_PASSWORD, TASK_RUNLEVEL_LUA, TASK_STATE_RUNNING,
    TASK_TRIGGER_BOOT,
};
use windows::core::{BSTR, Interface};
use windows_sys::Win32::System::EventLog::*;
use windows_sys::core::w;

use super::super::{BootSyncTaskDetails, BootSyncTaskState};
use super::TASK_EXECUTION_LIMIT;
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
            && working_directory.is_empty()
            && matches_schedule(&definition, expected.boot_delay_secs)?)
    }
}

fn matches_schedule(
    definition: &ITaskDefinition,
    expected_delay: u64,
) -> windows::core::Result<bool> {
    unsafe {
        let triggers = definition.Triggers()?;
        let mut count = 0;
        triggers.Count(&mut count)?;
        if count != 1 || !matches_boot_trigger(&triggers.get_Item(1)?, expected_delay)? {
            return Ok(false);
        }

        let settings = definition.Settings()?;
        let mut instances = Default::default();
        let mut limit = BSTR::new();
        let mut start_on_battery = VARIANT_TRUE;
        let mut stop_on_battery = VARIANT_TRUE;
        let mut idle_only = VARIANT_TRUE;
        let mut network_only = VARIANT_TRUE;
        let mut restarts = 0;
        settings.MultipleInstances(&mut instances)?;
        settings.ExecutionTimeLimit(&mut limit)?;
        settings.DisallowStartIfOnBatteries(&mut start_on_battery)?;
        settings.StopIfGoingOnBatteries(&mut stop_on_battery)?;
        settings.RunOnlyIfIdle(&mut idle_only)?;
        settings.RunOnlyIfNetworkAvailable(&mut network_only)?;
        settings.RestartCount(&mut restarts)?;
        Ok(instances == TASK_INSTANCES_IGNORE_NEW
            && duration_seconds(&limit.to_string()) == duration_seconds(TASK_EXECUTION_LIMIT)
            && [start_on_battery, stop_on_battery, idle_only, network_only]
                .into_iter()
                .all(|flag| flag == VARIANT_FALSE)
            && restarts == 0)
    }
}

fn matches_boot_trigger(trigger: &ITrigger, expected_delay: u64) -> windows::core::Result<bool> {
    unsafe {
        let mut kind = Default::default();
        trigger.Type(&mut kind)?;
        if kind != TASK_TRIGGER_BOOT {
            return Ok(false);
        }
        let mut enabled = VARIANT_FALSE;
        let (mut delay, mut start, mut end, mut repeat_interval, mut limit) = Default::default();
        trigger.Enabled(&mut enabled)?;
        trigger.StartBoundary(&mut start)?;
        trigger.EndBoundary(&mut end)?;
        trigger.Repetition()?.Interval(&mut repeat_interval)?;
        trigger.ExecutionTimeLimit(&mut limit)?;
        trigger.cast::<IBootTrigger>()?.Delay(&mut delay)?;
        Ok(enabled == VARIANT_TRUE
            && start.is_empty()
            && end.is_empty()
            && repeat_interval.is_empty()
            // Windows can return the schema default when the trigger has no explicit limit.
            && (limit.is_empty() || duration_seconds(&limit.to_string()) == Some(72 * 3600))
            && duration_seconds(&delay.to_string()) == Some(expected_delay))
    }
}

// Task Scheduler may serialize PT90S as PT1M30S. Compare the elapsed time.
fn duration_seconds(value: &str) -> Option<u64> {
    let value = value.strip_prefix('P')?;
    let (mut seconds, remainder) = match value.split_once('D') {
        Some((days, rest)) if days.bytes().all(|byte| byte.is_ascii_digit()) => {
            (days.parse::<u64>().ok()?.checked_mul(86_400)?, rest)
        }
        Some(_) => return None,
        None => (0, value),
    };
    if remainder.is_empty() && value.ends_with('D') {
        return Some(seconds);
    }
    let mut time = remainder.strip_prefix('T')?;
    if time.is_empty() {
        return None;
    }
    for (unit, multiplier) in [('H', 3600), ('M', 60), ('S', 1)] {
        if let Some((number, remainder)) = time.split_once(unit) {
            if !number.bytes().all(|byte| byte.is_ascii_digit()) {
                return None;
            }
            seconds = seconds.checked_add(number.parse::<u64>().ok()?.checked_mul(multiplier)?)?;
            time = remainder;
        }
    }
    time.is_empty().then_some(seconds)
}

pub(super) fn status(
    name: &str,
    expected: &BootSyncTaskDetails,
    task_file: &Path,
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
            // Reapproval replaces only the approval, so keep the task's actual run history.
            let result = task_file
                .metadata()
                .ok()
                .and_then(|meta| logon_failure(name, meta.last_write_time()));
            Ok((
                BootSyncTaskState::Matching,
                Some(result.unwrap_or(last_result)),
            ))
        }
    })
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
fn logon_failure(name: &str, task_created: u64) -> Option<i32> {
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
            || time.Anonymous.FileTimeVal < task_created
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_scheduler_durations_in_seconds() {
        assert_eq!(duration_seconds("PT90S"), duration_seconds("PT1M30S"));
        assert_eq!(duration_seconds("PT12H"), Some(43_200));
        assert_eq!(duration_seconds("P3D"), duration_seconds("PT72H"));
        assert_eq!(duration_seconds("P1DT12H"), duration_seconds("PT36H"));
        assert_eq!(duration_seconds("PT0S"), Some(0));
        for invalid in [
            "",
            "PT",
            "PT1S1M",
            "PT+12H",
            "P+1D",
            "PT1.5S",
            "PT18446744073709551615H",
        ] {
            assert_eq!(duration_seconds(invalid), None, "{invalid}");
        }
    }
}
