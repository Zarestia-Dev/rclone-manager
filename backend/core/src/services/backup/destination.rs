//! SFTP approval belongs to the Windows user running rclone, never to an exported profile.
use super::vss::{self, unverified_destination};
use crate::{
    context::AppHandle,
    rclone::{
        backend::{RcloneTransport, routing_transport::RoutingTransport},
        commands::common::{self, CommonConfigParams},
        endpoints::{config, operations},
    },
    utils::types::remotes::OperationType,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    net::IpAddr,
    path::{Path, PathBuf},
};

#[derive(serde::Serialize)]
pub struct Review {
    pub(crate) id: String,
    approved: bool,
    pub(crate) server: String,
    destination: String,
    sources: Vec<String>,
    #[serde(skip)]
    pub(crate) fs: String,
    #[serde(skip)]
    host: String,
    #[serde(skip)]
    record: PathBuf,
}

// Serialize record updates so a failed run cannot revoke a different, newer destination.
static RECORD_UPDATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn required() -> String {
    crate::localized_error!("backendErrors.backup.vssReviewRequired")
}
fn connection_error() -> String {
    crate::localized_error!("backendErrors.backup.vssRemoteUnavailable")
}
fn host_key_error() -> String {
    crate::localized_error!("backendErrors.backup.vssHostKey")
}

fn digest(bytes: impl AsRef<[u8]>) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub async fn review_vss_destination(
    app: AppHandle,
    backend_name: String,
    remote: String,
    profile: String,
    operation: OperationType,
    approval: Option<String>,
) -> Result<Review, String> {
    if !matches!(operation, OperationType::Sync | OperationType::Copy) {
        return Err(unverified_destination());
    }
    let resolved =
        common::resolve_profile_settings(&app, &remote, &profile, operation, Some(&backend_name))
            .await
            .map_err(|_| required())?;
    if !vss::is_supported(cfg!(windows), resolved.backend.is_local) || !resolved.params.use_vss {
        return Err(required());
    }
    let sources = vss::validate_sources(
        &resolved.params.source,
        resolved.backend.is_local,
        cfg!(windows),
    )?;
    let rc = RoutingTransport::for_backend(app, resolved.backend);
    let mut review = inspect(
        rc.as_ref(),
        &backend_name,
        &remote,
        &profile,
        operation,
        &resolved.params,
        sources,
    )
    .await?;
    if let Some(expected) = approval {
        review.approve(rc.as_ref(), &expected).await?;
    }
    Ok(review)
}

// Accept configured names only. A single ASCII letter is a drive on Windows.
// Keep the leading slash significant for SFTP, where it selects the server root.
fn split(path: &str) -> Result<(&str, &str), String> {
    let (name, root) = path.split_once(':').ok_or_else(unverified_destination)?;
    if name.len() < 2
        || name.trim() != name
        || name.starts_with('-')
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || " _-.".contains(c))
        || root.chars().any(char::is_control)
        || root.contains([':', '\\', '%', '?', '#'])
        || root.contains("//")
        || root.ends_with('/')
        || root
            .trim_start_matches('/')
            .split('/')
            .any(|s| s.is_empty() || s.trim() != s || s.ends_with('.'))
        || icu_normalizer::ComposingNormalizerBorrowed::new_nfkc().normalize(root) != root
    {
        return Err(unverified_destination());
    }
    Ok((name, root))
}

fn off_host(ip: IpAddr, local: &[IpAddr]) -> bool {
    let ip = ip.to_canonical();
    !ip.is_loopback()
        && !ip.is_unspecified()
        && !ip.is_multicast()
        && !local.is_empty()
        && !local.iter().any(|addr| addr.to_canonical() == ip)
        && match ip {
            IpAddr::V4(v) => !v.is_link_local() && !v.is_broadcast() && v.octets()[0] != 0,
            IpAddr::V6(v) => !v.is_unicast_link_local(),
        }
}

async fn check_host(host: &str) -> Result<(), String> {
    if host.is_empty() || host.contains(['/', '\\', '@', '%']) {
        return Err(unverified_destination());
    }
    let local = crate::utils::spawn_blocking(|| {
        sysinfo::Networks::new_with_refreshed_list()
            .values()
            .flat_map(|data| data.ip_networks().iter().map(|n| n.addr))
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|_| unverified_destination())?;
    let addresses: Vec<_> = tokio::net::lookup_host((host, 0))
        .await
        .map_err(|_| connection_error())?
        .collect();
    if addresses.is_empty() || !addresses.iter().all(|addr| off_host(addr.ip(), &local)) {
        return Err(unverified_destination());
    }
    Ok(())
}

fn setting<'a>(cfg: &'a Value, key: &str) -> &'a str {
    cfg[key].as_str().unwrap_or_default()
}

// Use only the selected server's public keys. Never include a password, token or private key.
// Reject patterns we cannot match exactly instead of treating a file name as a host key.
fn server_keys(text: &str, host: &str, port: u16) -> Result<Vec<String>, String> {
    let target = if port == 22 {
        host.to_owned()
    } else {
        format!("[{host}]:{port}")
    };
    let mut keys = Vec::new();
    for line in text
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with('#'))
    {
        let mut words = line.split_whitespace();
        let names = words.next().ok_or_else(host_key_error)?;
        if names.starts_with(['@', '|']) || names.contains(['*', '?', '!']) {
            return Err(host_key_error());
        }
        if names
            .split(',')
            .any(|name| name.eq_ignore_ascii_case(&target))
        {
            let algorithm = words.next().ok_or_else(host_key_error)?;
            let key = words.next().ok_or_else(host_key_error)?;
            // host_keys is a comma-separated list. One entry must stay one key.
            if algorithm.contains([',', '"']) || key.contains([',', '"']) {
                return Err(host_key_error());
            }
            keys.push(format!("{algorithm} {key}"));
        }
    }
    keys.sort();
    keys.dedup();
    if keys.is_empty() {
        return Err(host_key_error());
    }
    Ok(keys)
}

fn effective(mut cfg: Value, overrides: Option<&Value>) -> Result<Value, String> {
    if cfg["type"] != "sftp" {
        return Err(unverified_destination());
    }
    if let Some(options) = overrides {
        for (key, value) in options.as_object().ok_or_else(unverified_destination)? {
            if !matches!(key.as_str(), "host" | "port" | "user" | "known_hosts_file") {
                return Err(unverified_destination());
            }
            cfg[key] = match value {
                Value::String(_) => value.clone(),
                Value::Number(_) if key == "port" => json!(value.to_string()),
                _ => return Err(unverified_destination()),
            };
        }
    }
    if cfg
        .as_object()
        .is_none_or(|obj| obj.keys().any(|k| k.contains('.')))
        || ["ssh", "socks_proxy", "path_override", "proxy", "remote"]
            .iter()
            .any(|key| !setting(&cfg, key).is_empty())
        || !matches!(setting(&cfg, "pin_host_key"), "" | "false")
        || ["host", "user"]
            .iter()
            .any(|k| setting(&cfg, k).is_empty() || setting(&cfg, k).chars().any(char::is_control))
    {
        return Err(unverified_destination());
    }
    Ok(cfg)
}

fn approval_id(
    slot: &str,
    sources: &[String],
    destination: &str,
    cfg: &Value,
    port: u16,
    keys: &[String],
) -> String {
    digest(
        json!([
            slot,
            sources,
            destination,
            setting(cfg, "host"),
            port,
            setting(cfg, "user"),
            keys,
            setting(cfg, "encoding")
        ])
        .to_string(),
    )
}

pub(crate) async fn inspect(
    rc: &dyn RcloneTransport,
    backend: &str,
    remote: &str,
    profile: &str,
    operation: OperationType,
    params: &CommonConfigParams,
    sources: Vec<String>,
) -> Result<Review, String> {
    let slot = digest(json!([backend, remote, profile, operation]).to_string());
    let record = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or_else(required)?)
        .join("RCloneManager")
        .join("vss-approvals")
        .join(&slot);
    inspect_target(rc, params, sources, record).await
}

pub(crate) async fn inspect_target(
    rc: &dyn RcloneTransport,
    params: &CommonConfigParams,
    sources: Vec<String>,
    record: PathBuf,
) -> Result<Review, String> {
    let (name, _) = split(&params.dest)?;
    let cfg = rc
        .rpc(config::GET, Some(&json!({"name":name})))
        .await
        .map_err(|_| connection_error())?;
    let cfg = effective(
        cfg,
        params
            .runtime_remote_options
            .as_ref()
            .and_then(|map| map.get(name)),
    )?;
    let host = setting(&cfg, "host");
    let user = setting(&cfg, "user");
    let port = match setting(&cfg, "port") {
        "" => 22,
        value => value
            .parse::<u16>()
            .ok()
            .filter(|n| *n > 0)
            .ok_or_else(unverified_destination)?,
    };
    let known = setting(&cfg, "known_hosts_file");
    if !Path::new(known).is_absolute()
        || known.contains(['$', '%'])
        || (cfg!(windows) && known.starts_with(['\\', '/']))
    {
        return Err(host_key_error());
    }
    #[cfg(windows)]
    vss::canonical_windows_path(known).map_err(|_| host_key_error())?;
    let text = tokio::fs::read_to_string(known)
        .await
        .map_err(|_| host_key_error())?;
    let keys = server_keys(&text, host, port)?;
    let slot = record
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(required)?;
    let id = approval_id(slot, &sources, &params.dest, &cfg, port, &keys);
    let approved = tokio::fs::read_to_string(&record)
        .await
        .is_ok_and(|saved| saved == id);
    // rclone ignores host_keys when known_hosts_file is set. Freeze the reviewed
    // keys for this run, even if the file changes while Windows takes the snapshot.
    let route = HashMap::from([(
        name.to_owned(),
        json!({"host":host,"port":port,"user":user,
        "known_hosts_file":"","host_keys":keys.join(","),"ssh":"","pin_host_key":false,"socks_proxy":""}),
    )]);
    let fs = common::connect_path(&params.dest, &common::remote_connections(Some(&route))?);
    Ok(Review {
        host: host.to_owned(),
        id,
        record,
        approved,
        server: format!("{user}@{host}:{port}"),
        destination: params.dest.clone(),
        sources,
        fs,
    })
}

impl Review {
    pub(crate) async fn approve(
        &mut self,
        rc: &dyn RcloneTransport,
        expected: &str,
    ) -> Result<(), String> {
        if self.id != expected {
            return Err(required());
        }
        check_connection(rc, &self.host).await?;
        write_probe(rc, self).await?;
        let _guard = RECORD_UPDATE.lock().await;
        let parent = self.record.parent().ok_or_else(required)?;
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|_| required())?;
        tokio::fs::write(&self.record, &self.id)
            .await
            .map_err(|_| required())?;
        self.approved = true;
        Ok(())
    }

    pub(crate) fn require_approval(&self) -> Result<(), String> {
        if self.approved {
            Ok(())
        } else {
            Err(required())
        }
    }
    pub(crate) async fn admit(
        &self,
        rc: &dyn RcloneTransport,
        dry_run: bool,
    ) -> Result<(), String> {
        self.require_approval()?;
        self.check_record().await?;
        check_connection(rc, &self.host).await?;
        if !dry_run {
            write_probe(rc, self).await?;
            self.check_record().await?;
        }
        Ok(())
    }

    async fn check_record(&self) -> Result<(), String> {
        if tokio::fs::read_to_string(&self.record)
            .await
            .is_ok_and(|saved| saved == self.id)
        {
            Ok(())
        } else {
            Err(required())
        }
    }

    async fn revoke(&self) {
        let _guard = RECORD_UPDATE.lock().await;
        if self.check_record().await.is_ok()
            && tokio::fs::remove_file(&self.record).await.is_err()
            && tokio::fs::write(&self.record, b"").await.is_err()
        {
            log::error!("Failed to revoke VSS destination approval");
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum ProbeError {
    Copy,
    Scan,
    Loop,
    Cleanup,
}

// Never follow directory links into another tree or recurse on the stack. A failed
// enumeration is inconclusive, so it must also stop the job.
fn check_live(sources: &[String], marker: &str) -> Result<(), ProbeError> {
    let mut pending = Vec::new();
    for source in sources {
        let path = Path::new(source);
        let meta = std::fs::symlink_metadata(path).map_err(|_| ProbeError::Scan)?;
        if meta.is_symlink() || (!meta.is_file() && !meta.is_dir()) {
            return Err(ProbeError::Scan);
        }
        let root = if meta.is_dir() {
            pending.push(path.to_owned());
            path
        } else {
            path.parent().ok_or(ProbeError::Scan)?
        };
        for ancestor in root.ancestors() {
            if ancestor
                .join(marker)
                .try_exists()
                .map_err(|_| ProbeError::Scan)?
            {
                return Err(ProbeError::Loop);
            }
        }
    }
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(dir).map_err(|_| ProbeError::Scan)? {
            let entry = entry.map_err(|_| ProbeError::Scan)?;
            if entry.file_name() == marker {
                return Err(ProbeError::Loop);
            }
            let meta = entry.metadata().map_err(|_| ProbeError::Scan)?;
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes()
                    & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
                    != 0
                {
                    continue;
                }
            }
            if meta.is_dir() {
                pending.push(entry.path())
            }
        }
    }
    Ok(())
}

async fn check_connection(rc: &dyn RcloneTransport, host: &str) -> Result<(), String> {
    check_host(host).await?;
    // Older engines may silently ignore unknown connection options.
    let providers = rc
        .rpc(config::PROVIDERS, None)
        .await
        .map_err(|_| connection_error())?;
    if !providers["providers"].as_array().is_some_and(|list| {
        list.iter().any(|provider| {
            provider["Name"] == "sftp"
                && provider["Options"].as_array().is_some_and(|options| {
                    options.iter().any(|option| option["Name"] == "host_keys")
                })
        })
    }) {
        return Err(crate::localized_error!(
            "backendErrors.backup.vssPinningRequired"
        ));
    }
    Ok(())
}

async fn write_probe(rc: &dyn RcloneTransport, review: &Review) -> Result<(), String> {
    let marker = format!(".rcm-probe-{}", uuid::Uuid::new_v4().simple());
    // The local scratch file deliberately has a different name, even if TEMP is backed up.
    let dir = tempfile::tempdir().map_err(|_| connection_error())?;
    std::fs::write(dir.path().join("probe"), marker.as_bytes()).map_err(|_| connection_error())?;
    let source = dir.path().to_str().ok_or_else(unverified_destination)?;
    let guarded = json!({"Immutable":true,"BackupDir":"","Suffix":"","IgnoreErrors":false,"Inplace":false,"DryRun":false});
    let file = json!({"fs":review.fs,"remote":marker,"_config":guarded});
    let stat = rc
        .rpc(operations::STAT, Some(&file))
        .await
        .map_err(|_| connection_error())?;
    if stat.get("item") != Some(&Value::Null) {
        return Err(unverified_destination());
    }
    let copied = rc
        .rpc(
            operations::COPYFILE,
            Some(&json!({"srcFs":source,"srcRemote":"probe",
        "dstFs":review.fs,"dstRemote":marker,"_config":guarded})),
        )
        .await;
    match check_and_remove(rc, review, &file, &marker, copied.is_ok()).await {
        Ok(()) => Ok(()),
        Err(ProbeError::Copy) => Err(connection_error()),
        Err(ProbeError::Scan) => Err(unverified_destination()),
        Err(ProbeError::Loop) => {
            review.revoke().await;
            Err(crate::localized_error!("backendErrors.backup.vssLoop"))
        }
        Err(ProbeError::Cleanup) => {
            review.revoke().await;
            Err(crate::localized_error!(
                "backendErrors.backup.vssProbeCleanup",
                "path" => format!("{}  {}/{}", review.server, review.destination, marker)
            ))
        }
    }
}

async fn check_and_remove(
    rc: &dyn RcloneTransport,
    review: &Review,
    file: &Value,
    marker: &str,
    copied: bool,
) -> Result<(), ProbeError> {
    let stat = rc
        .rpc(operations::STAT, Some(file))
        .await
        .map_err(|_| ProbeError::Cleanup)?;
    // A failed copy does not establish ownership, even if an object has the expected size.
    if !copied
        || stat["item"]["Size"].as_u64() != Some(marker.len() as u64)
        || stat["item"]["IsDir"] != false
    {
        return Err(if stat.get("item") == Some(&Value::Null) {
            ProbeError::Copy
        } else {
            ProbeError::Cleanup
        });
    }
    let sources = review.sources.clone();
    let name = marker.to_owned();
    let checked = crate::utils::spawn_blocking(move || check_live(&sources, &name)).await;
    rc.rpc(operations::DELETEFILE, Some(file))
        .await
        .map_err(|_| ProbeError::Cleanup)?;
    if rc
        .rpc(operations::STAT, Some(file))
        .await
        .map_err(|_| ProbeError::Cleanup)?
        .get("item")
        != Some(&Value::Null)
    {
        return Err(ProbeError::Cleanup);
    }
    checked.map_err(|_| ProbeError::Scan)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rclone::backend::{BackendError, TransportKind};

    #[test]
    fn only_a_named_direct_sftp_folder_can_be_reviewed() {
        for bad in [
            "",
            "C:/folder",
            ":sftp:folder",
            "store,host=other:folder",
            "store:",
            "store:../source",
            "store:/a//b",
            "store:path/..",
            "store:a\\b",
        ] {
            assert!(split(bad).is_err(), "{bad}");
        }
        assert_eq!(split("store:/café").unwrap(), ("store", "/café"));
        for kind in ["local", "alias", "crypt", "s3", "drive"] {
            assert!(
                effective(
                    json!({"type":kind,"host":"example.org","user":"backup"}),
                    None
                )
                .is_err()
            );
        }
        for options in [
            json!({"ssh":"external"}),
            json!({"host":null}),
            json!({"override.backup_dir":"elsewhere"}),
        ] {
            assert!(
                effective(
                    json!({"type":"sftp","host":"example.org","user":"backup"}),
                    Some(&options)
                )
                .is_err()
            );
        }
    }

    #[test]
    fn runtime_host_and_selected_server_key_change_approval_but_unrelated_fields_do_not() {
        let base = json!({"type":"sftp","host":"one.example.org","user":"backup"});
        let id = |cfg: &Value, key: &str| {
            approval_id(
                "profile",
                &["source".into()],
                "store:folder",
                cfg,
                22,
                &[key.into()],
            )
        };
        let approved = id(&base, "first");
        let changed = effective(base.clone(), Some(&json!({"host":"two.example.org"}))).unwrap();
        assert_ne!(id(&changed, "first"), approved);
        assert_ne!(id(&base, "second"), approved);
        let mut unrelated = base;
        unrelated["description"] = json!("new label");
        assert_eq!(id(&unrelated, "first"), approved);
        let lines = "other.example.org algorithm unrelated\n[one.example.org]:2222 algorithm selected # comment";
        assert_eq!(
            server_keys(lines, "one.example.org", 2222).unwrap(),
            ["algorithm selected"]
        );
        assert!(server_keys(lines, "one.example.org", 22).is_err());
        assert!(server_keys("*.example.org algorithm ambiguous", "one.example.org", 22).is_err());
    }

    #[test]
    fn rejects_loopback_and_mapped_local_addresses() {
        let local = ["192.0.2.1".parse().unwrap()];
        for address in ["::1", "127.0.0.1", "::ffff:192.0.2.1", "0.0.0.0"] {
            assert!(!off_host(address.parse().unwrap(), &local));
        }
        assert!(off_host("192.0.2.2".parse().unwrap(), &local));
    }

    struct Mirror {
        folder: PathBuf,
        deny_delete: bool,
    }

    #[async_trait::async_trait]
    impl RcloneTransport for Mirror {
        async fn kind(&self) -> TransportKind {
            TransportKind::HttpDaemon
        }
        async fn rpc(&self, endpoint: &str, body: Option<&Value>) -> Result<Value, BackendError> {
            let body = body.unwrap();
            let name = body
                .get("remote")
                .unwrap_or(&body["dstRemote"])
                .as_str()
                .unwrap();
            assert!(name.starts_with(".rcm-probe-"));
            let path = self.folder.join(name);
            match endpoint {
                operations::STAT if !path.exists() => return Ok(json!({"item":null})),
                operations::STAT => return Ok(json!({"item":{"Size":name.len(),"IsDir":false}})),
                operations::COPYFILE => std::fs::write(path, name)
                    .map_err(|err| BackendError::Other(err.to_string()))?,
                operations::DELETEFILE if self.deny_delete => {
                    return Err(BackendError::Other("denied".into()));
                }
                operations::DELETEFILE => std::fs::remove_file(path).unwrap(),
                _ => panic!("unexpected transfer"),
            }
            Ok(json!({}))
        }
        async fn read_file(
            &self,
            _: &str,
            _: &str,
            _: u64,
            _: u64,
        ) -> Result<Vec<u8>, BackendError> {
            unreachable!()
        }
    }

    fn test_review(root: &Path, operation: OperationType) -> Review {
        Review {
            id: "approved".into(),
            approved: false,
            host: String::new(),
            server: String::new(),
            record: root.join("approval"),
            sources: vec![root.join("live").to_string_lossy().into_owned()],
            destination: format!("store:{operation:?}"),
            fs: format!("store:{operation:?}"),
        }
    }

    #[tokio::test]
    async fn failed_copy_with_no_probe_left_keeps_approval() {
        let tmp = tempfile::tempdir().unwrap();
        let review = test_review(tmp.path(), OperationType::Copy);
        std::fs::create_dir(&review.sources[0]).unwrap();
        std::fs::write(&review.record, &review.id).unwrap();
        let mirror = Mirror {
            folder: tmp.path().join("offline"),
            deny_delete: false,
        };
        assert_eq!(write_probe(&mirror, &review).await, Err(connection_error()));
        review.check_record().await.unwrap();

        std::fs::create_dir(&mirror.folder).unwrap();
        write_probe(&mirror, &review).await.unwrap();
    }

    #[tokio::test]
    async fn incomplete_scan_with_probe_removed_keeps_approval() {
        let tmp = tempfile::tempdir().unwrap();
        let review = test_review(tmp.path(), OperationType::Sync);
        std::fs::write(&review.record, &review.id).unwrap();
        let mirror = Mirror {
            folder: tmp.path().join("destination"),
            deny_delete: false,
        };
        std::fs::create_dir(&mirror.folder).unwrap();
        assert_eq!(
            write_probe(&mirror, &review).await,
            Err(unverified_destination())
        );
        assert!(mirror.folder.read_dir().unwrap().next().is_none());
        review.check_record().await.unwrap();

        std::fs::create_dir(&review.sources[0]).unwrap();
        write_probe(&mirror, &review).await.unwrap();
    }

    #[tokio::test]
    async fn sync_and_copy_detect_the_probe_in_sources_and_parents_and_clean_up() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("live");
        let child = source.join("child");
        std::fs::create_dir_all(&child).unwrap();
        for operation in [OperationType::Sync, OperationType::Copy] {
            let review = test_review(tmp.path(), operation);
            assert!(review.require_approval().is_err());
            for folder in [tmp.path(), source.as_path(), child.as_path()] {
                std::fs::write(&review.record, &review.id).unwrap();
                let mirror = Mirror {
                    folder: folder.into(),
                    deny_delete: false,
                };
                assert!(
                    write_probe(&mirror, &review)
                        .await
                        .unwrap_err()
                        .contains("vssLoop")
                );
                assert!(!review.record.exists());
                assert!(folder.read_dir().unwrap().all(|e| {
                    !e.unwrap()
                        .file_name()
                        .to_string_lossy()
                        .starts_with(".rcm-probe-")
                }));
            }
            let separate = tempfile::tempdir().unwrap();
            let mut mirror = Mirror {
                folder: separate.path().into(),
                deny_delete: false,
            };
            write_probe(&mirror, &review).await.unwrap();
            std::fs::write(&review.record, &review.id).unwrap();
            let marker = ".rcm-probe-unconfirmed";
            let file = json!({"remote":marker});
            let existing = separate.path().join(marker);
            std::fs::write(&existing, marker).unwrap();
            assert_eq!(
                check_and_remove(&mirror, &review, &file, marker, false).await,
                Err(ProbeError::Cleanup)
            );
            assert!(existing.exists());
            mirror.deny_delete = true;
            let error = write_probe(&mirror, &review).await.unwrap_err();
            assert!(!review.record.exists());
            std::fs::write(&review.record, "new destination").unwrap();
            review.revoke().await;
            assert_eq!(
                std::fs::read_to_string(&review.record).unwrap(),
                "new destination"
            );
            assert!(
                error.contains("vssProbeCleanup")
                    && error.contains(&format!("{}/.rcm-probe-", review.destination))
            );
        }
    }
}
