pub mod connectivity;
pub mod http_transport;
pub mod manager;
pub mod routing_transport;
pub mod runtime;
pub mod transport;
pub mod types;

#[cfg(feature = "librclone")]
pub mod librclone_transport;
#[cfg(feature = "librclone")]
pub mod rclone_ffi;
#[cfg(target_os = "android")]
pub mod saf_bridge;

pub use manager::{BackendManager, CopySources};
pub use transport::{BackendError, READ_GROUP, RcloneTransport, TransportKind};
