#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]
fn main() {
    // The uninstallers need to clean up the login task while the executable still exists.
    #[cfg(all(windows, feature = "tray"))]
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--remove-windows-startup-task")
    {
        let result = rclone_manager_core::utils::app::autostart::remove_windows_startup_task();
        if let Err(error) = &result {
            eprintln!("{error}");
        }
        std::process::exit(i32::from(result.is_err()));
    }

    rclone_manager_core::services::updates::binary::on_startup();
    rclone_manager_lib::prepare_environment();
    let runtime = rclone_manager_core::utils::init_runtime();
    let _guard = runtime.enter();

    tauri::async_runtime::set(runtime.handle().clone());

    rclone_manager_lib::run();
}
