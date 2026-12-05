//! Core settings operations using rcman

use std::sync::Arc;

use crate::context::AppHandle;
use crate::services::settings::access::VaultAccess;
use crate::services::settings::blocking;
use log::{debug, info};
use serde_json::json;

use crate::utils::types::events::SYSTEM_SETTINGS_CHANGED;

/// Load all settings with metadata (for UI)
pub async fn load_settings(app: AppHandle) -> Result<serde_json::Value, String> {
    let metadata = blocking(&app, |manager| manager.metadata())
        .await?
        .map_err(|e: rcman::Error| crate::localized_error!("backendErrors.settings.loadFailed", "error" => e))?;

    let response = json!({
        "options": metadata
    });

    debug!("Settings loaded and merged successfully.");
    Ok(response)
}

/// Adds or removes the start-at-login entry when `general.start_on_startup` takes a value.
/// A failure reaches the user, who is told the entry could not be changed.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
async fn apply_start_on_startup(
    app: &AppHandle,
    category: &str,
    key: &str,
    value: &serde_json::Value,
) -> Result<(), String> {
    if category == "general"
        && key == "start_on_startup"
        && let Some(enabled) = value.as_bool()
    {
        crate::utils::app::autostart::set(app, enabled)
            .await
            .map_err(
                |e| crate::localized_error!("backendErrors.settings.autostartFailed", "error" => e),
            )?;
    }
    Ok(())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
async fn apply_start_on_startup(
    _app: &AppHandle,
    _category: &str,
    _key: &str,
    _value: &serde_json::Value,
) -> Result<(), String> {
    Ok(())
}

#[cfg(all(windows, feature = "tray"))]
fn windows_startup_change<T>(
    app: &AppHandle,
    manager: &crate::services::settings::AppSettingsManager,
    startup: Option<bool>,
    early: Option<bool>,
    persist: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    use crate::utils::app::autostart::{WindowsMode, WindowsTransition, change_windows};

    change_windows(
        app,
        || {
            let settings = manager.get_all().map_err(|error| error.to_string())?;
            let enabled = startup.unwrap_or(settings.general.start_on_startup);
            // Selecting a preferred mode while startup is off only saves the preference.
            if startup.is_none() && !enabled {
                return Ok(None);
            }
            Ok(Some(WindowsTransition {
                from: WindowsMode::from_settings(
                    settings.general.start_on_startup,
                    settings.general.start_on_startup_early,
                ),
                to: WindowsMode::from_settings(
                    enabled,
                    early.unwrap_or(settings.general.start_on_startup_early),
                ),
            }))
        },
        false,
        persist,
    )
    .map_err(
        |error| crate::localized_error!("backendErrors.settings.autostartFailed", "error" => error),
    )
}

#[cfg(all(windows, feature = "tray"))]
fn windows_startup_setting(app: &AppHandle, category: &str, key: &str) -> bool {
    app.product().mode == "desktop"
        && category == "general"
        && matches!(key, "start_on_startup" | "start_on_startup_early")
}

/// Save a single setting
pub async fn save_setting(
    app: AppHandle,
    category: String,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    #[cfg(all(windows, feature = "tray"))]
    let windows_startup = windows_startup_setting(&app, &category, &key) && value.is_boolean();
    #[cfg(not(all(windows, feature = "tray")))]
    let windows_startup = false;
    if !windows_startup {
        // Before saving: a setting that could not take effect is not left saved as on.
        apply_start_on_startup(&app, &category, &key, &value).await?;
    }
    let (saved_category, saved_key, saved_value) = (category.clone(), key.clone(), value.clone());
    #[cfg(all(windows, feature = "tray"))]
    let startup_app = app.clone();
    blocking(&app, move |manager| {
        let persist = || manager.save_setting(&saved_category, &saved_key, &saved_value);
        #[cfg(all(windows, feature = "tray"))]
        if windows_startup {
            return windows_startup_change(
                &startup_app,
                manager,
                (saved_key == "start_on_startup")
                    .then(|| saved_value.as_bool())
                    .flatten(),
                (saved_key == "start_on_startup_early")
                    .then(|| saved_value.as_bool())
                    .flatten(),
                || persist().map_err(|error| error.to_string()),
            );
        }
        persist()
            .map_err(|e| crate::localized_error!("backendErrors.settings.saveFailed", "error" => e))
    })
    .await??;

    if category == "general" && key == "language" {
        sync_interface_language(&app).await;
    }

    crate::services::bridge::emit(
        SYSTEM_SETTINGS_CHANGED,
        crate::utils::types::events::SettingsChangeEvent {
            category: category.clone(),
            key: key.clone(),
            value,
        },
    );

    info!("Setting {category}.{key} saved successfully.");
    Ok(())
}

/// Reset a single setting to its default value
pub async fn reset_setting(
    app: AppHandle,
    category: String,
    key: String,
) -> Result<serde_json::Value, String> {
    #[cfg(all(windows, feature = "tray"))]
    let windows_startup = windows_startup_setting(&app, &category, &key);
    #[cfg(not(all(windows, feature = "tray")))]
    let windows_startup = false;
    let (reset_category, reset_key) = (category.clone(), key.clone());
    #[cfg(all(windows, feature = "tray"))]
    let startup_app = app.clone();
    let default_value = blocking(&app, move |manager| {
        let persist = || manager.reset_setting(&reset_category, &reset_key);
        #[cfg(all(windows, feature = "tray"))]
        if windows_startup {
            return windows_startup_change(
                &startup_app,
                manager,
                (reset_key == "start_on_startup").then_some(false),
                (reset_key == "start_on_startup_early").then_some(false),
                || persist().map_err(|error| error.to_string()),
            );
        }
        persist().map_err(
            |e| crate::localized_error!("backendErrors.settings.resetFailed", "error" => e),
        )
    })
    .await??;

    if category == "general" && key == "language" {
        sync_interface_language(&app).await;
    }

    crate::services::bridge::emit(
        SYSTEM_SETTINGS_CHANGED,
        crate::utils::types::events::SettingsChangeEvent {
            category: category.clone(),
            key: key.clone(),
            value: default_value.clone(),
        },
    );

    if !windows_startup {
        apply_start_on_startup(&app, &category, &key, &default_value).await?;
    }

    info!("Setting {category}.{key} reset to default.");
    Ok(default_value)
}

/// Reset all settings to defaults
pub async fn reset_settings(app: AppHandle) -> Result<(), String> {
    #[cfg(all(windows, feature = "tray"))]
    let windows_startup = app.product().mode == "desktop";
    #[cfg(not(all(windows, feature = "tray")))]
    let windows_startup = false;
    #[cfg(all(windows, feature = "tray"))]
    let startup_app = app.clone();
    let changes = blocking(&app, move |manager| {
        #[cfg(all(windows, feature = "tray"))]
        if windows_startup {
            use crate::utils::app::autostart::{WindowsMode, WindowsTransition, change_windows};
            return change_windows(&startup_app, || {
                let settings = manager.get_all().map_err(|error| error.to_string())?;
                let enabled = settings.general.start_on_startup;
                Ok(enabled.then_some(WindowsTransition {
                    from: WindowsMode::from_settings(enabled, settings.general.start_on_startup_early),
                    to: WindowsMode::Off,
                }))
            }, false, || manager.reset_all().map_err(|error| error.to_string()))
            .map_err(|error| crate::localized_error!("backendErrors.settings.resetAllFailed", "error" => error));
        }
        manager.reset_all().map_err(|e| crate::localized_error!("backendErrors.settings.resetAllFailed", "error" => e))
    })
    .await??;

    sync_interface_language(&app).await;

    let payload = reset_changes_payload(changes);
    crate::services::bridge::emit(
        SYSTEM_SETTINGS_CHANGED,
        crate::utils::types::events::SettingsChangeEvent {
            category: "*".to_string(),
            key: "*".to_string(),
            value: payload.clone(),
        },
    );

    if !windows_startup && let Some(value) = payload.get("general.start_on_startup") {
        apply_start_on_startup(&app, "general", "start_on_startup", value).await?;
    }

    info!("All settings have been reset to default.");
    Ok(())
}

/// The settings a reset changed, as `{"category.key": new value}`, so backend listeners
/// can apply them the way they apply a single saved setting.
fn reset_changes_payload(changes: Vec<rcman::SettingChange>) -> serde_json::Value {
    changes
        .into_iter()
        .map(|change| (change.key, change.new))
        .collect::<serde_json::Map<_, _>>()
        .into()
}

/// Mirror the saved language into the public cache the locked screen reads.
async fn sync_interface_language(app: &AppHandle) {
    let Some(access) = app
        .try_state::<Arc<VaultAccess>>()
        .map(|access| Arc::clone(access.inner()))
    else {
        return;
    };
    let synced = blocking(app, move |manager| {
        match manager.get::<String>("general.language") {
            Ok(language) => access.set_language(&language, manager.is_vault_enabled()),
            Err(error) => log::warn!("Could not refresh public language cache: {error}"),
        }
    })
    .await;
    if let Err(error) = synced {
        log::warn!("Could not refresh public language cache: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(key: &str, old: serde_json::Value, new: serde_json::Value) -> rcman::SettingChange {
        rcman::SettingChange {
            key: key.to_string(),
            old,
            new,
        }
    }

    #[test]
    fn reset_payload_maps_each_changed_key_to_its_new_value() {
        let payload = reset_changes_payload(vec![
            change("general.tray_enabled", json!(false), json!(true)),
            change("developer.log_level", json!("debug"), json!("info")),
            change("core.bandwidth_limit", json!("10M & 旅行"), json!("")),
            change("core.rclone_additional_flags", json!(["-v"]), json!([])),
        ]);
        assert_eq!(
            payload,
            json!({
                "general.tray_enabled": true,
                "developer.log_level": "info",
                "core.bandwidth_limit": "",
                "core.rclone_additional_flags": [],
            })
        );
    }

    #[test]
    fn reset_payload_is_an_empty_object_when_nothing_changed() {
        assert_eq!(reset_changes_payload(Vec::new()), json!({}));
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    mod start_on_startup {
        use super::*;
        use crate::utils::app::autostart::Recorded;

        fn app(directory: &std::path::Path, fail: bool) -> AppHandle {
            let app = AppHandle::default();
            app.manage(
                crate::services::settings::manager::create_settings_manager(directory).unwrap(),
            );
            app.manage(Recorded {
                fail,
                calls: Default::default(),
            });
            app
        }

        fn saved(app: &AppHandle) -> bool {
            app.state::<crate::services::settings::AppSettingsManager>()
                .get::<bool>("general.start_on_startup")
                .unwrap()
        }

        fn calls(app: &AppHandle) -> Vec<bool> {
            app.state::<Recorded>().calls.lock().unwrap().clone()
        }

        #[tokio::test]
        async fn an_entry_that_cannot_be_written_is_reported_and_the_setting_stays_off() {
            let directory = tempfile::tempdir().unwrap();
            let app = app(directory.path(), true);
            let error = save_setting(
                app.clone(),
                "general".into(),
                "start_on_startup".into(),
                json!(true),
            )
            .await
            .unwrap_err();
            assert!(error.contains("backendErrors.settings.autostartFailed"));
            assert!(error.contains("Access is denied. (os error 5)"));
            assert_eq!(calls(&app), [true]);
            assert!(!saved(&app));
        }

        #[tokio::test]
        async fn the_entry_follows_the_setting_when_it_is_saved_and_reset() {
            let directory = tempfile::tempdir().unwrap();
            let app = app(directory.path(), false);
            save_setting(
                app.clone(),
                "general".into(),
                "start_on_startup".into(),
                json!(true),
            )
            .await
            .unwrap();
            assert!(saved(&app));
            reset_setting(app.clone(), "general".into(), "start_on_startup".into())
                .await
                .unwrap();
            assert!(!saved(&app));
            assert_eq!(calls(&app), [true, false]);
        }

        #[tokio::test]
        async fn other_settings_leave_the_entry_alone() {
            let directory = tempfile::tempdir().unwrap();
            let app = app(directory.path(), true);
            save_setting(
                app.clone(),
                "general".into(),
                "restrict".into(),
                json!(true),
            )
            .await
            .unwrap();
            assert!(calls(&app).is_empty());
        }
    }
}
