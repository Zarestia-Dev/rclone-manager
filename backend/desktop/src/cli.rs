//! Native options; HTTP arguments exist only in the standalone server.
use crate::services::cli::{GeneralArgs, version_report};
use clap::Parser;

/// The web view's version. Android answers only once an activity exists and waits
/// for one until then, which would hold the start of the app back.
fn webview_version() -> Option<String> {
    #[cfg(desktop)]
    return tauri::webview_version().ok();
    #[cfg(not(desktop))]
    None
}

#[derive(Parser, Debug, Clone)]
#[command(
    name = "rclone-manager",
    about = "RClone Manager - Desktop GUI for Rclone",
    version = version_report(webview_version())
)]
pub(crate) struct CliArgs {
    #[command(flatten)]
    pub general: GeneralArgs,
    /// Start in system tray
    #[cfg(feature = "tray")]
    #[arg(long)]
    pub tray: bool,
}
impl CliArgs {
    /// `--tray`: start in the tray (hidden, and shown even if the setting is off).
    /// Builds without a tray never do. Used by the desktop window and the tray setup.
    #[cfg(desktop)]
    pub fn start_in_tray(&self) -> bool {
        #[cfg(feature = "tray")]
        {
            self.tray
        }
        #[cfg(not(feature = "tray"))]
        {
            false
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        self.general.validate()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_prints_the_system_and_stops_before_the_app_starts() {
        for flag in ["--version", "-V"] {
            let shown = CliArgs::try_parse_from(["app", flag]).unwrap_err();
            assert_eq!(shown.kind(), clap::error::ErrorKind::DisplayVersion);
            assert!(shown.to_string().contains("- os/kernel: "));
        }
    }

    #[test]
    fn desktop_does_not_accept_http_options() {
        for flag in [
            "--host",
            "--port",
            "--user",
            "--pass",
            "--tls-cert",
            "--tls-key",
        ] {
            assert!(CliArgs::try_parse_from(["app", flag, "value"]).is_err());
        }
        assert!(CliArgs::try_parse_from(["app"]).unwrap().validate().is_ok());
    }
}
