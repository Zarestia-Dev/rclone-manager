use crate::context::AppHandle;
#[cfg(target_os = "android")]
use crate::{rclone::backend::BackendManager, utils::types::remotes::OperationType};
use log::debug;

use crate::rclone::backend::{routing_transport::RoutingTransport, types::Backend};
use crate::rclone::endpoints::mount;
use crate::rclone::state::activity::{Activity, Launch, Resource};
use serde_json::Value;

pub async fn list_mounts(app: &AppHandle, backend: &Backend) -> Result<Vec<Activity>, String> {
    // The documents provider's mounts are not in rclone's list.
    #[cfg(target_os = "android")]
    if backend.is_local {
        return Ok(app
            .state::<BackendManager>()
            .activities_for(&backend.name)
            .running(OperationType::Mount));
    }
    RoutingTransport::for_backend(app.clone(), backend.clone())
        .rpc(mount::LISTMOUNTS, None)
        .await
        .map(|list| parse_mounts(&list))
        .map_err(|error| error.to_string())
}

/// The mounts of a `mount/listmounts` response.
pub fn parse_mounts(response: &Value) -> Vec<Activity> {
    let parse = |entry: &Value| {
        let resource = Resource::Mount {
            mount_point: entry["MountPoint"].as_str()?.to_owned(),
            mounted_on: serde_json::from_value(entry["MountedOn"].clone()).ok(),
            mount_type: None,
        };
        Some(Activity::listed(
            entry["Fs"].as_str()?,
            resource,
            Launch::default(),
        ))
    };
    response["mountPoints"]
        .as_array()
        .map(|list| list.iter().filter_map(parse).collect())
        .unwrap_or_default()
}

pub async fn get_mount_types(app: AppHandle) -> Result<Vec<String>, String> {
    let json = crate::rclone::commands::common::transport(&app)
        .rpc(mount::TYPES, None)
        .await;

    let mount_types: Vec<String> = match json {
        Ok(res) => res["mountTypes"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|mt| mt.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
        Err(_) => vec!["mount".to_string(), "cmount".to_string()],
    };

    // SAF is this app's own method, offered only by the built-in rclone on Android. It needs no
    // root, unlike the FUSE methods, so a mount profile that names no method gets it.
    #[cfg(target_os = "android")]
    let mount_types = {
        let mut mount_types = mount_types;
        if !mount_types.contains(&"saf".to_string())
            && app.state::<BackendManager>().is_active_local().await
        {
            mount_types.insert(0, "saf".to_string());
        }
        mount_types
    };

    debug!("📂 Mount Types: {mount_types:?}");
    Ok(mount_types)
}
