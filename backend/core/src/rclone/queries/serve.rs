use log::debug;
use serde_json::Value;

use crate::context::AppHandle;
use crate::rclone::backend::{routing_transport::RoutingTransport, types::Backend};
use crate::rclone::endpoints::serve;
use crate::rclone::state::activity::{Activity, Launch, Resource};

/// The serves of a `serve/list` response.
pub fn parse_serves(response: &Value) -> Vec<Activity> {
    let parse = |entry: &Value| {
        let params = entry.get("params")?.clone();
        let fs = params["fs"].as_str().unwrap_or_default().to_owned();
        let resource = Resource::Serve {
            id: entry["id"].as_str()?.to_owned(),
            addr: entry["addr"].as_str()?.to_owned(),
            params,
        };
        Some(Activity::listed(fs, resource, Launch::default()))
    };
    response["list"]
        .as_array()
        .map(|list| list.iter().filter_map(parse).collect())
        .unwrap_or_default()
}

pub async fn list_serves(app: &AppHandle, backend: &Backend) -> Result<Vec<Activity>, String> {
    RoutingTransport::for_backend(app.clone(), backend.clone())
        .rpc(serve::LIST, None)
        .await
        .map(|list| parse_serves(&list))
        .map_err(|error| error.to_string())
}

/// Get all supported serve types from rclone
pub async fn get_serve_types(app: AppHandle) -> Result<Vec<String>, String> {
    let json = crate::rclone::commands::common::transport(&app)
        .rpc(serve::TYPES, None)
        .await
        .map_err(|e| format!("Failed to fetch serve types: {e}"))?;

    let serve_types = json["types"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|st| st.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    debug!("✅ Serve types: {serve_types:?}");

    Ok(serve_types)
}
