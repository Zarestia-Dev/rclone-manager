//! Desktop window integration.
pub(crate) mod window;

#[cfg(all(windows, feature = "desktop"))]
pub(crate) mod webview_recovery;

pub(crate) mod debug;

#[cfg(target_os = "linux")]
pub(crate) mod graphics;

#[cfg(feature = "portable")]
pub(crate) mod paths;
