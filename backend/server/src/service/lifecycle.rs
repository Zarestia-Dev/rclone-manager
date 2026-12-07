use rclone_manager_core::context::AppHandle;

/// Read at startup: once a package update replaces the file, Linux names the
/// running executable as deleted.
static EXECUTABLE: std::sync::LazyLock<std::io::Result<std::path::PathBuf>> =
    std::sync::LazyLock::new(std::env::current_exe);

/// The executable this process was started from.
pub(super) fn executable() -> Result<&'static std::path::Path, String> {
    EXECUTABLE.as_deref().map_err(|error| error.to_string())
}

fn relaunch_command() -> Result<std::process::Command, String> {
    let mut command = std::process::Command::new(executable()?);
    command.args(std::env::args_os().skip(1));
    Ok(command)
}

#[cfg(unix)]
pub(crate) fn restart(_app: &AppHandle) -> Result<(), String> {
    // The tray's D-Bus name holds the PID, which `exec` keeps. GNOME's AppIndicator
    // extension forgets a vanished name only after half a second, and a new tray
    // registered under the same name before then is lost. Remove it and wait.
    #[cfg(not(target_os = "macos"))]
    if rclone_manager_core::services::tray::native::remove_before_exit(_app) {
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
    // Replace the process so containers keep their PID and listening sockets
    // close before the new server starts binding its ports.
    use std::os::unix::process::CommandExt;
    Err(relaunch_command()?.exec().to_string())
}

/// Set once a restart is requested; the process relaunches after its HTTP
/// listener has closed, otherwise the new instance cannot bind the same port.
#[cfg(not(unix))]
static RESTART_PENDING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(not(unix))]
pub(crate) fn restart(app: &AppHandle) -> Result<(), String> {
    RESTART_PENDING.store(true, std::sync::atomic::Ordering::SeqCst);
    app.exit(0);
    Ok(())
}

/// Starts the replacement process when a restart was requested. Call it once the
/// listener has stopped.
#[cfg(not(unix))]
pub(crate) fn spawn_pending_restart() -> Result<(), String> {
    if RESTART_PENDING.swap(false, std::sync::atomic::Ordering::SeqCst) {
        relaunch_command()?
            .spawn()
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}
