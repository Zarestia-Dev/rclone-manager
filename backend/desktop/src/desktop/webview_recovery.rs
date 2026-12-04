//! Recovers windows whose WebView2 browser process exited (Windows only).
//!
//! WebView2 does not restart its browser process. When it exits, for example after the GPU
//! is lost on resume from hibernation, the webview stops drawing. Our windows are frameless
//! and transparent, so the window turns invisible while the app keeps running, and its close
//! button, drawn by the page, is gone with it (issue #400). The renderer and GPU processes
//! need nothing from us: WebView2 restarts the GPU process itself and shows a page with a
//! Refresh button when the renderer exits.

/// What to do with a window whose webview can no longer draw.
#[cfg(any(all(windows, feature = "desktop"), test))]
#[derive(Debug, PartialEq, Eq)]
enum Recovery {
    /// Destroy the main window and build a new one in its place.
    RecreateMain,
    /// Destroy the window. The main window is built again when it is next opened from the
    /// tray, as after `destroy_window_on_close`; other windows are opened again by the user.
    Destroy,
}

#[cfg(any(all(windows, feature = "desktop"), test))]
fn recovery_for(label: &str, was_visible: bool) -> Recovery {
    if label == "main" && was_visible {
        Recovery::RecreateMain
    } else {
        Recovery::Destroy
    }
}

/// Watches the window's webview for a browser process exit and recovers the window.
#[cfg(all(windows, feature = "desktop"))]
pub(crate) fn watch(window: &tauri::WebviewWindow) {
    use tauri::Manager;

    let app = window.app_handle().clone();
    let label = window.label().to_string();
    let registered = window.with_webview(move |webview| {
        // SAFETY: called on the main thread with the window's live WebView2 controller.
        if let Err(error) = unsafe { register(&webview.controller(), app, label.clone()) } {
            log::warn!("Could not watch the webview processes of {label}: {error}");
        }
    });
    if let Err(error) = registered {
        log::warn!("Could not reach the webview of {}: {error}", window.label());
    }
}

#[cfg(all(windows, feature = "desktop"))]
unsafe fn register(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    app: tauri::AppHandle,
    label: String,
) -> windows::core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    };
    use webview2_com::ProcessFailedEventHandler;

    let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else {
            return Ok(());
        };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        // SAFETY: `args` is the live event argument WebView2 passed to this handler.
        unsafe { args.ProcessFailedKind(&mut kind)? };
        if kind != COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
            log::warn!("A WebView2 process of {label} failed (kind {})", kind.0);
            return Ok(());
        }
        log::error!("The WebView2 browser process of {label} exited; rebuilding the window");
        recover(&app, &label);
        Ok(())
    }));
    let mut token = 0i64;
    // SAFETY: the controller is live, and the handler only captures owned values.
    unsafe {
        controller
            .CoreWebView2()?
            .add_ProcessFailed(&handler, &mut token)
    }
}

#[cfg(all(windows, feature = "desktop"))]
fn recover(app: &tauri::AppHandle, label: &str) {
    use tauri::Manager;

    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let was_visible = window.is_visible().unwrap_or(false);
    if recovery_for(label, was_visible) == Recovery::RecreateMain {
        // The label stays taken until the old window is gone, so build the new one after.
        let app = app.clone();
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let app_for_build = app.clone();
                let _ = app.run_on_main_thread(move || {
                    super::window::present_main_window(&app_for_build);
                });
            }
        });
    }
    if let Err(error) = window.destroy() {
        log::error!("Failed to destroy {label} after its webview failed: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::{Recovery, recovery_for};

    #[test]
    fn a_visible_main_window_is_rebuilt() {
        assert_eq!(recovery_for("main", true), Recovery::RecreateMain);
    }

    #[test]
    fn a_hidden_main_window_waits_for_the_tray() {
        // Rebuilding would show a window the user had sent to the tray.
        assert_eq!(recovery_for("main", false), Recovery::Destroy);
    }

    #[test]
    fn other_windows_are_closed() {
        assert_eq!(recovery_for("nautilus-My_Drive", true), Recovery::Destroy);
        assert_eq!(recovery_for("flow", true), Recovery::Destroy);
        assert_eq!(recovery_for("", false), Recovery::Destroy);
    }
}
