//! Start at login, for the desktop app and the server alike.
//!
//! The entry is the Run key on Windows, an XDG autostart file on Linux and a launch agent
//! on macOS (all through `auto-launch`). Inside a Flatpak the sandbox cannot write one, so
//! the Background portal registers it over D-Bus instead. The entry is named after the
//! product and starts this executable with the product's `autostart_args`.
use crate::context::AppHandle;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

#[cfg(all(windows, feature = "tray"))]
mod windows_task;

#[cfg(all(windows, feature = "tray"))]
pub use windows_task::handle_startup_args;
#[cfg(all(windows, feature = "tray"))]
pub(crate) use windows_task::{Mode as WindowsMode, Transition as WindowsTransition};

/// Applies a change of the Windows startup mode around `save`: whether the change itself
/// failed (and was undone) or `save` did, is told apart by the nesting of the result.
#[cfg(all(windows, feature = "tray"))]
pub(crate) fn change_windows<T, E>(
    app: &AppHandle,
    mode: impl FnOnce() -> Result<Option<WindowsTransition>, String>,
    refresh: bool,
    save: impl FnOnce() -> Result<T, E>,
) -> Result<Result<T, E>, String> {
    windows_task::change(app.product(), executable()?, mode, refresh, save)
}

/// Read at start: once a package update replaces the file, Linux names the running
/// executable as deleted.
static EXECUTABLE: LazyLock<Result<PathBuf, String>> =
    LazyLock::new(|| std::env::current_exe().map_err(|error| error.to_string()));

/// Reads the executable's path now, before a package update can replace the file.
pub fn remember_executable() {
    LazyLock::force(&EXECUTABLE);
}

fn executable() -> Result<&'static Path, String> {
    EXECUTABLE.as_deref().map_err(Clone::clone)
}

/// Inside a Flatpak, where only the portal can register the app.
#[cfg(target_os = "linux")]
fn sandboxed() -> bool {
    Path::new("/.flatpak-info").exists()
}

/// What the entry starts: the AppImage itself, which `$APPIMAGE` names (the executable
/// inside it is gone once it exits), or else the executable.
fn launch_path(executable: &Path, appimage: Option<&Path>) -> PathBuf {
    appimage.unwrap_or(executable).to_path_buf()
}

/// `auto-launch` writes the path as it is given, into a command line (the Windows `Run`
/// value) or an `Exec=` line (the Linux autostart file), where an unquoted space ends it.
/// A launch agent lists the path by itself and needs no quotes.
fn quote_path(path: &str) -> String {
    if cfg!(windows) {
        format!("\"{path}\"")
    } else if cfg!(target_os = "macos") {
        path.to_string()
    } else {
        quote_desktop_entry(path)
    }
}

/// The path as one argument of an `Exec=` line. The Desktop Entry specification
/// quotes an argument that has a reserved character, and escapes `"`, `` ` ``, `$` and
/// `\` inside the quotes; `%` starts a field code, and every `\` is doubled once more
/// in the file's string value.
fn quote_desktop_entry(path: &str) -> String {
    const RESERVED: &str = " \t\n\"'\\><~|&;$*?#()`";
    let path = path.replace('%', "%%");
    if !path.contains(|c: char| RESERVED.contains(c)) {
        return path;
    }
    let mut quoted = String::from("\"");
    for c in path.chars() {
        if matches!(c, '"' | '`' | '$' | '\\') {
            quoted.push('\\');
        }
        quoted.push(c);
    }
    quoted.push('"');
    quoted.replace('\\', "\\\\")
}

/// On Windows the entry is the user's own, also when the app runs elevated: a machine-wide
/// one would start the app for every user, and turning it off without elevation fails.
fn entry(name: &str, path: &Path, args: &[&str]) -> Result<auto_launch::AutoLaunch, String> {
    auto_launch::AutoLaunchBuilder::new()
        .set_app_name(name)
        .set_app_path(&quote_path(&path.display().to_string()))
        .set_args(args)
        .set_windows_enable_mode(auto_launch::WindowsEnableMode::CurrentUser)
        .build()
        .map_err(|error| error.to_string())
}

fn app_entry(app: &AppHandle) -> Result<auto_launch::AutoLaunch, String> {
    #[cfg(target_os = "linux")]
    let appimage = (app.host().installation_kind()
        == crate::services::updates::policy::InstallationKind::Appimage)
        .then(|| std::env::var_os("APPIMAGE").map(PathBuf::from))
        .flatten();
    #[cfg(not(target_os = "linux"))]
    let appimage: Option<PathBuf> = None;
    let path = launch_path(executable()?, appimage.as_deref());
    entry(
        app.product().display_name,
        &path,
        app.product().autostart_args,
    )
}

/// Stands in for the real entry in a test, which must not write the machine's own: an app
/// that manages one has its calls recorded, and fails them when `fail` is set.
#[cfg(test)]
pub(crate) struct Recorded {
    pub fail: bool,
    pub calls: std::sync::Mutex<Vec<bool>>,
}

/// Adds or removes the start-at-login entry. A development build writes it too, so that it
/// can be tried; see [`sync`] for the start.
pub async fn set(app: &AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(test)]
    if let Some(recorded) = app.try_state::<Recorded>() {
        recorded.calls.lock().unwrap().push(enabled);
        return if recorded.fail {
            Err("Access is denied. (os error 5)".into())
        } else {
            Ok(())
        };
    }
    #[cfg(target_os = "linux")]
    if sandboxed() {
        return request_background(app, enabled).await;
    }
    write(&app_entry(app)?, enabled)
}

fn write(entry: &auto_launch::AutoLaunch, enabled: bool) -> Result<(), String> {
    if enabled {
        entry.enable()
    } else {
        match entry.disable() {
            Err(auto_launch::Error::Io(error)) if error.kind() == std::io::ErrorKind::NotFound => {
                Ok(())
            }
            result => result,
        }
    }
    .map_err(|error| error.to_string())
}

/// Writes the entry again at start while the setting is on, so that one that is gone (an
/// uninstall removed it) or names an old path or arguments starts this executable. A
/// development build leaves it: it would point the installed app's entry at the
/// development executable on every run. The portal keeps its own record of a Flatpak.
pub async fn sync(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if sandboxed() {
        return Ok(());
    }
    if cfg!(debug_assertions) {
        return Ok(());
    }
    #[cfg(all(windows, feature = "tray"))]
    {
        change_windows_to_saved(app, true, |saved| {
            let mode =
                WindowsMode::from_settings(saved.start_on_startup, saved.start_on_startup_early);
            (mode != WindowsMode::Off).then_some(WindowsTransition {
                from: mode,
                to: mode,
            })
        })
        .await
    }
    #[cfg(not(all(windows, feature = "tray")))]
    {
        set(app, true).await
    }
}

/// Applies the change `transition` picks from the saved settings, with nothing more to save.
#[cfg(all(windows, feature = "tray"))]
async fn change_windows_to_saved(
    app: &AppHandle,
    refresh: bool,
    transition: impl FnOnce(
        &crate::services::settings::schema::GeneralSettings,
    ) -> Option<WindowsTransition>
    + Send
    + 'static,
) -> Result<(), String> {
    use crate::services::settings::{AppSettingsManager, blocking};
    let startup_app = app.clone();
    blocking(app, move |manager: &AppSettingsManager| {
        change_windows(
            &startup_app,
            || {
                let saved = manager.get_all().map_err(|error| error.to_string())?;
                Ok(transition(&saved.general))
            },
            refresh,
            || Ok::<_, String>(()),
        )
    })
    .await??
}

/// Moves the entry along with start-at-login settings that changed without the preferences,
/// such as by restoring a backup: `before` holds what they were. Unchanged settings leave
/// the entry alone, which another copy of the app may share.
pub async fn apply_restored(
    app: &AppHandle,
    before: crate::services::settings::schema::GeneralSettings,
) -> Result<(), String> {
    #[cfg(all(windows, feature = "tray"))]
    {
        change_windows_to_saved(app, false, move |after| {
            let from =
                WindowsMode::from_settings(before.start_on_startup, before.start_on_startup_early);
            let to =
                WindowsMode::from_settings(after.start_on_startup, after.start_on_startup_early);
            (from != to).then_some(WindowsTransition { from, to })
        })
        .await
    }
    #[cfg(not(all(windows, feature = "tray")))]
    {
        use crate::services::settings::AppSettingsManager;
        let after = app
            .state::<AppSettingsManager>()
            .get_all()
            .map_err(|error| error.to_string())?
            .general
            .start_on_startup;
        if after == before.start_on_startup {
            return Ok(());
        }
        set(app, after).await
    }
}

/// Removes the entry another product left under `name` (for example the app this one
/// replaced), which started a path and arguments that are no longer there. A development
/// build leaves it.
pub fn remove_entry(name: &str) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Ok(());
    }
    let entry = entry(name, executable()?, &[])?;
    if entry.is_enabled().map_err(|error| error.to_string())? {
        entry.disable().map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// The command the portal starts inside the sandbox: the executable's name, then its arguments.
#[cfg(target_os = "linux")]
fn portal_command(executable: &Path, args: &[&str]) -> Vec<String> {
    let name = executable
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    std::iter::once(name)
        .chain(args.iter().map(|arg| (*arg).to_string()))
        .collect()
}

/// Registers or removes the app with the Background portal, which writes the autostart
/// entry on the host.
#[cfg(target_os = "linux")]
async fn request_background(app: &AppHandle, enabled: bool) -> Result<(), String> {
    use std::collections::HashMap;
    use zbus::Variant as Value;

    let connection = crate::utils::dbus::session()
        .await
        .map_err(|error| error.to_string())?;
    let proxy = zbus::Proxy::new(
        connection,
        "org.freedesktop.portal.Desktop",
        "/org/freedesktop/portal/desktop",
        "org.freedesktop.portal.Background",
    )
    .await
    .map_err(|error| error.to_string())?;
    let reason = format!(
        "{} needs to run in the background to handle scheduled jobs and serve remotes.",
        app.product().display_name
    );
    let mut options: HashMap<&str, Value<'_>> = HashMap::new();
    options.insert("reason", Value::from(reason));
    options.insert("autostart", Value::from(enabled));
    options.insert("dbus-activatable", Value::from(false));
    options.insert(
        "commandline",
        Value::from(portal_command(executable()?, app.product().autostart_args)),
    );
    // The parent window is empty: no X11 or Wayland window is tracked here.
    let request = proxy
        .call::<_, _, zbus::OwnedObjectPath>("RequestBackground", &("", &options))
        .await
        .map_err(|error| error.to_string())?;
    log::debug!(
        "Background portal request sent. Request path: {}",
        request.as_str()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_without_reserved_characters_is_left_as_it_is() {
        assert_eq!(
            quote_desktop_entry("/usr/bin/rclone-manager-server"),
            "/usr/bin/rclone-manager-server"
        );
    }

    #[test]
    fn a_path_with_a_space_is_one_quoted_argument() {
        assert_eq!(
            quote_desktop_entry("/home/me/My Apps/rclone-manager-server"),
            "\"/home/me/My Apps/rclone-manager-server\""
        );
    }

    #[test]
    fn escapes_and_percent_signs_survive_both_levels_of_the_format() {
        assert_eq!(
            quote_desktop_entry("/opt/a \"b\" $c `d` \\e 100%"),
            "\"/opt/a \\\\\"b\\\\\" \\\\$c \\\\`d\\\\` \\\\\\\\e 100%%\""
        );
        assert_eq!(quote_desktop_entry("/opt/100%/x"), "/opt/100%%/x");
    }

    #[test]
    fn a_unicode_path_with_a_space_keeps_its_characters() {
        assert_eq!(
            quote_desktop_entry("/home/özel kullanıcı/旅行/server"),
            "\"/home/özel kullanıcı/旅行/server\""
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_windows_path_is_quoted_whole() {
        assert_eq!(
            quote_path(r"C:\Program Files\RClone Manager Server\rclone-manager-server.exe"),
            r#""C:\Program Files\RClone Manager Server\rclone-manager-server.exe""#
        );
    }

    #[test]
    fn an_appimage_is_what_the_entry_starts() {
        let inside = Path::new("/tmp/.mount_abc/usr/bin/rclone-manager");
        let image = Path::new("/home/me/Apps/RClone Manager.AppImage");
        assert_eq!(launch_path(inside, Some(image)), image);
        assert_eq!(launch_path(inside, None), inside);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_portal_starts_the_executable_by_name_with_the_arguments() {
        assert_eq!(
            portal_command(Path::new("/app/bin/rclone-manager"), &["--tray"]),
            ["rclone-manager", "--tray"]
        );
        assert_eq!(
            portal_command(Path::new("/app/bin/rclone-manager-server"), &[]),
            ["rclone-manager-server"]
        );
    }
}
