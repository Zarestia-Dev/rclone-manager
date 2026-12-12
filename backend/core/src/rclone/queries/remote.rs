use std::collections::HashMap;

use crate::context::AppHandle;
use serde_json::Value;

use crate::rclone::backend::{routing_transport::RoutingTransport, types::Backend};
use crate::rclone::endpoints::config;

/// The `source` rclone's `config/listremotes` reports for a remote defined by `RCLONE_CONFIG_*`
/// environment variables. Such a remote has no section in the config file, so `config/dump`
/// leaves it out and rclone cannot edit or delete it.
const ENVIRONMENT_SOURCE: &str = "environment";

/// Whether `config` is a remote that [`add_environment_remotes`] added.
#[must_use]
pub fn is_environment_remote(config: &Value) -> bool {
    config["source"] == ENVIRONMENT_SOURCE
}

/// Adds the remotes `config/listremotes` (with `long`) reports as defined by environment
/// variables, and `config/dump` lacks, to `configs`: each as its `type` and its `source`, the
/// only things rclone tells about it.
fn add_environment_remotes(configs: &mut Value, listed: &Value) {
    let (Some(configs), Some(remotes)) = (configs.as_object_mut(), listed["remotes"].as_array())
    else {
        return;
    };
    for remote in remotes {
        let (Some(name), Some(kind)) = (remote["name"].as_str(), remote["type"].as_str()) else {
            continue;
        };
        if remote["source"] == ENVIRONMENT_SOURCE && !configs.contains_key(name) {
            configs.insert(
                name.to_string(),
                serde_json::json!({ "type": kind, "source": ENVIRONMENT_SOURCE }),
            );
        }
    }
}

pub async fn get_all_remote_configs_for_backend(
    app: AppHandle,
    backend: &Backend,
) -> Result<Value, String> {
    let transport = RoutingTransport::for_backend(app, backend.clone());
    let long = serde_json::json!({ "long": true });
    let (dump, listed) = tokio::join!(
        transport.rpc(config::DUMP, None),
        transport.rpc(config::LISTREMOTES, Some(&long)),
    );
    let mut configs = dump.map_err(|e| format!("❌ Failed to fetch remote configs: {e}"))?;
    let listed = listed.map_err(|e| format!("❌ Failed to list remotes: {e}"))?;
    add_environment_remotes(&mut configs, &listed);

    Ok(configs)
}

/// Fetch all remote types
pub async fn get_remote_types(app: AppHandle) -> Result<HashMap<String, Vec<Value>>, String> {
    let json = crate::rclone::commands::common::transport(&app)
        .rpc(config::PROVIDERS, None)
        .await
        .map_err(|e| format!("❌ Failed to send request: {e}"))?;

    let providers: HashMap<String, Vec<Value>> =
        serde_json::from_value(json).map_err(|e| format!("❌ Failed to parse response: {e}"))?;

    Ok(providers)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn environment_remotes_are_added_with_type_and_source() {
        let mut configs = json!({ "file": { "type": "s3", "region": "eu" } });
        let listed = json!({ "remotes": [
            { "name": "file", "type": "s3", "source": "file" },
            { "name": "fromenv", "type": "sftp", "source": "environment" },
        ]});
        add_environment_remotes(&mut configs, &listed);
        assert_eq!(configs["file"], json!({ "type": "s3", "region": "eu" }));
        assert_eq!(
            configs["fromenv"],
            json!({ "type": "sftp", "source": "environment" })
        );
        assert!(is_environment_remote(&configs["fromenv"]));
        assert!(!is_environment_remote(&configs["file"]));
    }

    #[test]
    fn an_environment_remote_does_not_replace_its_config_file_section() {
        let mut configs = json!({ "both": { "type": "s3", "region": "eu" } });
        let listed = json!({ "remotes": [
            { "name": "both", "type": "s3", "source": "environment" },
        ]});
        add_environment_remotes(&mut configs, &listed);
        assert_eq!(configs["both"], json!({ "type": "s3", "region": "eu" }));
    }

    #[test]
    fn names_only_answers_and_incomplete_entries_add_nothing() {
        // An rclone without `long` answers with names, not objects.
        let mut configs = json!({});
        add_environment_remotes(&mut configs, &json!({ "remotes": ["a", "b"] }));
        add_environment_remotes(
            &mut configs,
            &json!({ "remotes": [{ "name": "x", "source": "environment" }, {}] }),
        );
        add_environment_remotes(&mut configs, &json!({}));
        assert_eq!(configs, json!({}));
    }
}
