use log::info;

/// Localized error for a power action the OS refused, with the OS error as `error`.
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
fn action_failed(action: &str, error: impl std::fmt::Display) -> String {
    let key = match action {
        "shutdown" => "backendErrors.power.shutdownFailed",
        "hibernate" => "backendErrors.power.hibernateFailed",
        "lock" => "backendErrors.power.lockFailed",
        _ => "backendErrors.power.sleepFailed",
    };
    crate::localized_error!(key, "error" => error)
}

/// Executes a native or OS-integrated system power action.
///
/// Supported actions:
/// - `"sleep"`: Suspends/puts the machine to sleep
/// - `"shutdown"`: Powers off the machine
/// - `"hibernate"`: Hibernates the system
/// - `"lock"`: Locks the current user screen/session
pub async fn execute_system_power(action: String) -> Result<(), String> {
    // Platform code treats an unrecognised name as "sleep", so refuse it here.
    if !matches!(action.as_str(), "sleep" | "shutdown" | "hibernate" | "lock") {
        return Err(crate::localized_error!(
            "backendErrors.power.unknownAction",
            "action" => action
        ));
    }
    info!("Executing native system power action: {action}");

    execute_platform_power(&action).await
}

#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
async fn execute_platform_power(_action: &str) -> Result<(), String> {
    Err(crate::localized_error!(
        "backendErrors.power.unsupportedPlatform"
    ))
}

#[cfg(target_os = "linux")]
async fn execute_platform_power(action: &str) -> Result<(), String> {
    #[cfg(feature = "desktop")]
    match crate::utils::dbus::login1().await {
        Ok(proxy) => {
            let res = match action {
                "shutdown" => proxy.call::<_, _, ()>("PowerOff", &(false)).await,
                "hibernate" => proxy.call::<_, _, ()>("Hibernate", &(false)).await,
                "lock" => proxy.call::<_, _, ()>("LockSessions", &()).await,
                _ => proxy.call::<_, _, ()>("Suspend", &(false)).await,
            };
            match res {
                Ok(()) => {
                    info!("D-Bus systemd logind power action '{action}' succeeded");
                    return Ok(());
                }
                Err(e) => log::warn!(
                    "D-Bus login1 power action '{action}' failed: {e}. Falling back to CLI..."
                ),
            }
        }
        Err(e) => {
            log::debug!("System D-Bus unavailable for power action: {e}. Falling back to CLI...");
        }
    }

    // CLI fallback for non-systemd, missing D-Bus, or container/headless environments
    let cmd = match action {
        "shutdown" => "systemctl poweroff || poweroff",
        "hibernate" => "systemctl hibernate",
        "lock" => "loginctl lock-session || xdg-screensaver lock",
        _ => "systemctl suspend || pm-suspend",
    };

    std::process::Command::new("sh")
        .args(["-c", cmd])
        .spawn()
        .map_err(|e| {
            log::error!("Failed to spawn Linux power command '{cmd}': {e}");
            action_failed(action, e)
        })?;

    Ok(())
}

#[cfg(target_os = "windows")]
async fn execute_platform_power(action: &str) -> Result<(), String> {
    match action {
        "lock" => {
            let ret = unsafe { windows_sys::Win32::System::Shutdown::LockWorkStation() };
            if ret == 0 {
                let err = std::io::Error::last_os_error();
                return Err(action_failed(action, err));
            }
            Ok(())
        }
        "sleep" => {
            // SetSuspendState(bHibernate: false, bForce: false, bWakeupEventsDisabled: false)
            let ret =
                unsafe { windows_sys::Win32::System::Power::SetSuspendState(false, false, false) };
            if !ret {
                let err = std::io::Error::last_os_error();
                return Err(action_failed(action, err));
            }
            Ok(())
        }
        "hibernate" => {
            // SetSuspendState(bHibernate: true, bForce: false, bWakeupEventsDisabled: false)
            let ret =
                unsafe { windows_sys::Win32::System::Power::SetSuspendState(true, false, false) };
            if !ret {
                let err = std::io::Error::last_os_error();
                return Err(action_failed(action, err));
            }
            Ok(())
        }
        "shutdown" => {
            std::process::Command::new("shutdown")
                .args(["/s", "/t", "0"])
                .spawn()
                .map_err(|e| action_failed(action, e))?;
            Ok(())
        }
        unknown => Err(crate::localized_error!(
            "backendErrors.power.unknownAction",
            "action" => unknown
        )),
    }
}

#[cfg(target_os = "macos")]
async fn execute_platform_power(action: &str) -> Result<(), String> {
    match action {
        "shutdown" => {
            std::process::Command::new("osascript")
                .args(["-e", "tell app \"System Events\" to shut down"])
                .spawn()
                .map_err(|e| action_failed(action, e))?;
            Ok(())
        }
        "lock" => {
            std::process::Command::new("pmset")
                .arg("displaysleepnow")
                .spawn()
                .map_err(|e| action_failed(action, e))?;
            Ok(())
        }
        _ => {
            std::process::Command::new("pmset")
                .arg("sleepnow")
                .spawn()
                .map_err(|e| action_failed(action, e))?;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    /// Unknown names are rejected before any platform code can act on them; Linux
    /// and macOS would otherwise suspend the machine.
    #[tokio::test]
    async fn unknown_actions_are_rejected_without_side_effects() {
        for action in ["invalid_action", "", "shutdown; other-command", "SLEEP"] {
            let error = super::execute_system_power(action.to_string())
                .await
                .unwrap_err();
            let error: serde_json::Value = serde_json::from_str(&error).unwrap();
            assert_eq!(
                error,
                serde_json::json!({
                    "key": "backendErrors.power.unknownAction",
                    "params": { "action": action }
                })
            );
        }
    }

    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    #[tokio::test]
    async fn unsupported_platform_rejects_power_actions() {
        for action in [
            "sleep",
            "shutdown",
            "hibernate",
            "lock",
            "",
            "invalid_action",
        ] {
            assert_eq!(
                super::execute_system_power(action.to_string())
                    .await
                    .unwrap_err(),
                "backendErrors.power.unsupportedPlatform"
            );
        }
    }

    /// The OS error reaches the user as a parameter of a translated message.
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    #[test]
    fn os_failures_are_localized_keys_with_the_error_as_parameter() {
        for (action, key) in [
            ("shutdown", "backendErrors.power.shutdownFailed"),
            ("sleep", "backendErrors.power.sleepFailed"),
            ("hibernate", "backendErrors.power.hibernateFailed"),
            ("lock", "backendErrors.power.lockFailed"),
        ] {
            let os_error = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
            let error: serde_json::Value =
                serde_json::from_str(&super::action_failed(action, &os_error)).unwrap();
            assert_eq!(
                error,
                serde_json::json!({ "key": key, "params": { "error": os_error.to_string() } })
            );
        }
    }
}
