use log::{debug, error, info, warn};
use serde_json::{Map, Value, json};

use crate::{
    rclone::{commands::system::bandwidth_limit, queries::flags::set_rclone_options_bulk},
    services::settings::{rclone_backend::load_backend_options, schema::AppSettings},
};

/// Apply the settings a freshly started engine needs (bandwidth limit and rclone backend options)
pub async fn apply_engine_settings(app_handle: &crate::context::AppHandle, settings: &AppSettings) {
    // Bandwidth Limits
    if !settings.core.bandwidth_limit.is_empty() {
        debug!(
            "🌐 Setting bandwidth limit: {}",
            settings.core.bandwidth_limit
        );

        if let Err(e) = bandwidth_limit(
            app_handle.clone(),
            Some(settings.core.bandwidth_limit.clone()),
        )
        .await
        {
            error!("Failed to set bandwidth limit: {e}");
        }
    }

    // RClone backend settings from backend.json
    if let Err(e) = apply_backend_settings(app_handle).await {
        error!("Failed to apply backend settings: {e}");
    }
}

/// Apply the settings that belong to the application, not to the engine (log level and language)
pub fn apply_app_settings(settings: &AppSettings) {
    crate::utils::logging::log::update_log_level(&settings.developer.log_level);
    crate::utils::i18n::apply_language_change(&settings.general.language);
}

/// Apply `RClone` backend settings from rcman settings in a single bulk API request
pub async fn apply_backend_settings(app_handle: &crate::context::AppHandle) -> Result<(), String> {
    debug!("🔧 Applying RClone backend settings from rcman");

    let backend_options = load_backend_options(app_handle).await?;

    // Only send request if there are options configured
    if let Some(obj) = backend_options.as_object()
        && !obj.is_empty()
    {
        if let Err(error) =
            set_rclone_options_bulk(app_handle.clone(), backend_options.clone()).await
        {
            // rclone sets all of them or none, so one it refuses must not cost the others.
            warn!("Saved RClone options refused together, applying them one by one: {error}");
            for (block, name, option) in single_options(obj) {
                if let Err(error) = set_rclone_options_bulk(app_handle.clone(), option).await {
                    error!("RClone option {block}.{name} was not applied: {error}");
                }
            }
            return Ok(());
        }
        info!("✅ RClone backend settings applied successfully");
    }

    Ok(())
}

/// Each saved option as an `options/set` payload of its own, with its block and name.
fn single_options(blocks: &Map<String, Value>) -> Vec<(&str, &str, Value)> {
    blocks
        .iter()
        .filter_map(|(block, options)| Some((block, options.as_object()?)))
        .flat_map(|(block, options)| {
            options.iter().map(move |(name, value)| {
                (
                    block.as_str(),
                    name.as_str(),
                    json!({ block.as_str(): { name.as_str(): value } }),
                )
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_options_split_into_one_payload_each() {
        let saved = json!({
            "main": {"MetadataMapper": ["x"], "Transfers": 8},
            "vfs": {"CacheMode": "full"},
            "broken": false,
        });
        let payloads: Vec<Value> = single_options(saved.as_object().unwrap())
            .into_iter()
            .map(|(_, _, payload)| payload)
            .collect();
        assert_eq!(
            payloads,
            [
                json!({"main": {"MetadataMapper": ["x"]}}),
                json!({"main": {"Transfers": 8}}),
                json!({"vfs": {"CacheMode": "full"}}),
            ]
        );
    }
}
