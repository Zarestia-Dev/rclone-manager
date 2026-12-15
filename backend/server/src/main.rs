// Started from the Start menu or at login, so a release opens no console window.
#![cfg_attr(all(not(debug_assertions), windows), windows_subsystem = "windows")]
fn main() {
    #[cfg(all(windows, target_arch = "x86_64"))]
    rclone_manager_core::services::backup::boot_sync::handle_startup_args();
    #[cfg(windows)]
    rclone_manager_core::services::backup::vss::run_helper_command_if_requested();

    rclone_manager_core::services::updates::binary::on_startup();
    let runtime = rclone_manager_core::utils::init_runtime();
    let _guard = runtime.enter();

    rclone_manager_server::run();
}
