//! Native plugin registration.
#[cfg(feature = "tauri-plugin-single-instance")]
use crate::context::BackendContext;
#[cfg(feature = "tauri-plugin-single-instance")]
use rclone_manager_core::app::send_to;

/// `single_instance` is false for a start that only asks a question
/// (`--print-paths`): it must answer itself, not hand over to the running app.
pub(super) fn register(
    builder: tauri::Builder<tauri::Wry>,
    single_instance: bool,
) -> tauri::Builder<tauri::Wry> {
    #[cfg(feature = "tauri-plugin-single-instance")]
    let builder = if single_instance {
        register_single_instance(builder)
    } else {
        builder
    };
    #[cfg(not(feature = "tauri-plugin-single-instance"))]
    let _ = single_instance;

    #[cfg(feature = "tauri-plugin-deep-link")]
    let builder = builder.plugin(tauri_plugin_deep_link::init());

    #[cfg(feature = "tauri-plugin-notification")]
    let builder = builder.plugin(tauri_plugin_notification::init());

    #[cfg(feature = "tauri-plugin-opener")]
    let builder = builder.plugin(tauri_plugin_opener::init());

    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_clipboard_manager::init());

    #[cfg(feature = "tauri-plugin-window-state")]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::default()
            .with_filter(remembers_window_state)
            .build(),
    );

    builder
}

#[cfg(feature = "tauri-plugin-single-instance")]
fn register_single_instance(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    let si_builder = tauri_plugin_single_instance::Builder::new();

    #[cfg(target_os = "linux")]
    let si_builder = si_builder.dbus_id(if cfg!(debug_assertions) {
        crate::app::APP_ID_DEV
    } else {
        crate::app::APP_ID
    });

    builder.plugin(
        si_builder
            .callback(|app: &crate::context::AppHandle, argv, cwd| {
                let parsed = <crate::cli::CliArgs as clap::Parser>::try_parse_from(&argv);
                // A machine-wide Windows startup entry can still launch a second copy in the tray.
                #[cfg(windows)]
                if parsed
                    .as_ref()
                    .is_ok_and(|args| args.start_in_tray() && args.general.send_to_remote.is_none())
                {
                    return;
                }

                if let Ok(cli_args) = parsed
                    && let Some(remote) = cli_args.general.send_to_remote
                {
                    let core = app.backend().clone();
                    let (path, sources) = (
                        cli_args.general.send_to_path,
                        cli_args.general.send_to_sources,
                    );
                    let cwd = std::path::PathBuf::from(cwd);
                    crate::utils::spawn(async move {
                        match send_to::execute_when_ready(&core, remote, path, sources, Some(&cwd))
                            .await
                        {
                            Ok(jobid) => log::info!("SendTo transfer finished. Job ID: {jobid}"),
                            Err(e) => {
                                log::error!("SendTo transfer failed in running instance: {e}")
                            }
                        }
                    });
                    return;
                }

                let app_clone = app.clone();
                crate::utils::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;

                    #[cfg(windows)]
                    {
                        log::info!("Second instance detected, presenting main window");
                        crate::desktop::window::request_main_window(&app_clone);
                    }
                    #[cfg(not(windows))]
                    {
                        let app_for_main = app_clone.clone();
                        let _ = app_clone.run_on_main_thread(move || {
                            log::info!("Second instance detected, presenting main window");
                            crate::desktop::window::present_main_window(&app_for_main);
                        });
                    }
                });
            })
            .build(),
    )
}

/// Only long-lived windows keep their position and size. File-browser windows get a new
/// random label every time (so remembering them would grow the state file forever), and
/// dialogs are sized by their content.
#[cfg(feature = "tauri-plugin-window-state")]
fn remembers_window_state(label: &str) -> bool {
    !label.starts_with("nautilus-") && !label.starts_with("dialog-")
}

#[cfg(test)]
mod tests {
    #[cfg(feature = "tauri-plugin-window-state")]
    #[test]
    fn only_long_lived_windows_remember_their_state() {
        for label in ["main", "main-standalone", "flow", "nautilus"] {
            assert!(super::remembers_window_state(label), "{label}");
        }
        for label in [
            "nautilus-lx3k9a-001-ab12",
            "nautilus-gdrive",
            "dialog-settings",
        ] {
            assert!(!super::remembers_window_state(label), "{label}");
        }
    }
}
