use crate::utils::io::file_stream::decode_file_chunk;
use async_trait::async_trait;
use serde_json::{Map, Value};

use crate::rclone::backend::transport::{BackendError, TransportKind};
use crate::rclone::backend::{RcloneTransport, rclone_ffi};

#[derive(Clone)]
pub struct RcloneLibBackend;

#[async_trait]
impl RcloneTransport for RcloneLibBackend {
    async fn kind(&self) -> TransportKind {
        TransportKind::Librclone
    }

    async fn rpc(&self, endpoint: &str, payload: Option<&Value>) -> Result<Value, BackendError> {
        let mut input = payload
            .cloned()
            .unwrap_or_else(|| Value::Object(Map::new()));

        if let Value::Object(ref mut map) = input {
            map.insert("_path".into(), Value::String(endpoint.to_string()));
        } else {
            let mut wrapper = Map::new();
            wrapper.insert("_path".into(), Value::String(endpoint.to_string()));
            wrapper.insert("input".into(), input);
            input = Value::Object(wrapper);
        }

        crate::utils::spawn_blocking(move || rclone_ffi::rpc(&input))
            .await
            .map_err(|e| BackendError::Other(format!("librclone FFI join error: {e}")))?
    }

    async fn read_file(
        &self,
        remote: &str,
        path: &str,
        offset: u64,
        count: u64,
    ) -> Result<Vec<u8>, BackendError> {
        // This transport always addresses the in-process local engine. Routing
        // decisions belong to RoutingTransport, including during backend switches.
        let (remote, path) = crate::utils::io::file_stream::file_location(remote, path);
        let full_path = crate::utils::json_helpers::build_full_path(remote, path);
        let token = uuid::Uuid::new_v4().to_string();
        let mut cancel = CancelFileRead {
            transport: self.clone(),
            token: token.clone(),
            armed: true,
        };
        let response = self
            .rpc(
                crate::rclone::endpoints::operations::GETFILE,
                Some(&serde_json::json!({
                    "fs": full_path, "offset": offset, "count": count,
                    "base64": true, "readToken": token,
                })),
            )
            .await;
        cancel.armed = false;
        decode_file_chunk(&response?, count)
    }
}

struct CancelFileRead {
    transport: RcloneLibBackend,
    token: String,
    armed: bool,
}

impl Drop for CancelFileRead {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let transport = self.transport.clone();
        let token = self.token.clone();
        crate::utils::spawn(async move {
            if let Err(error) = transport
                .rpc(
                    "operations/cancelread",
                    Some(&serde_json::json!({"readToken": token})),
                )
                .await
            {
                log::warn!("Failed to cancel media read: {error}");
            }
        });
    }
}
