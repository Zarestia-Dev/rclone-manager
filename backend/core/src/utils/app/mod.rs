pub mod audio;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod autostart;
pub mod notification;
pub mod paths;
pub mod platform;
#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
pub mod system_theme;

#[cfg(all(
    windows,
    any(
        feature = "tray",
        all(target_arch = "x86_64", not(feature = "librclone"))
    )
))]
pub(crate) mod windows_mutex;

#[cfg(all(
    windows,
    any(
        feature = "tray",
        all(target_arch = "x86_64", not(feature = "librclone"))
    )
))]
pub(crate) mod windows_scheduler;
#[cfg(all(
    windows,
    any(
        feature = "tray",
        all(target_arch = "x86_64", not(feature = "librclone"))
    )
))]
pub(crate) mod windows_token;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod send_to;
