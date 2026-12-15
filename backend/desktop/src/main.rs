#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]
fn main() {
    #[cfg(all(
        windows,
        target_arch = "x86_64",
        feature = "desktop",
        not(feature = "librclone")
    ))]
    rclone_manager_core::services::backup::boot_sync::handle_startup_args();
    #[cfg(all(windows, feature = "desktop"))]
    rclone_manager_core::services::backup::vss::run_helper_command_if_requested();

    rclone_manager_core::services::updates::binary::on_startup();
    rclone_manager_lib::prepare_environment();
    let runtime = rclone_manager_core::utils::init_runtime();
    let _guard = runtime.enter();

    tauri::async_runtime::set(runtime.handle().clone());

    rclone_manager_lib::run();
}
