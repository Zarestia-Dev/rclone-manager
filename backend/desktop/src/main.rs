#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]
fn main() {
    #[cfg(all(windows, feature = "tray"))]
    let _tray_startup = {
        use rclone_manager_core::utils::app::autostart;

        let mut args = std::env::args_os().skip(1);
        match args.next().as_deref() {
            // The uninstallers clean up the task while this executable still exists.
            Some(arg) if arg == "--remove-windows-startup-task" => {
                let result = autostart::remove_windows_startup_task();
                if let Err(error) = &result {
                    eprintln!("{error}");
                }
                std::process::exit(i32::from(result.is_err()));
            }
            Some(arg) if arg == "--tray" && args.next().is_none() => {
                match autostart::claim_tray_startup() {
                    Ok(Some(guard)) => Some(guard),
                    Ok(None) => return,
                    Err(error) => {
                        eprintln!("Could not reserve the Windows tray startup: {error}");
                        None
                    }
                }
            }
            _ => None,
        }
    };

    rclone_manager_core::services::updates::binary::on_startup();
    rclone_manager_lib::prepare_environment();
    let runtime = rclone_manager_core::utils::init_runtime();
    let _guard = runtime.enter();

    tauri::async_runtime::set(runtime.handle().clone());

    rclone_manager_lib::run();
}
