use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

use parking_lot::Mutex;

use crate::context::AppHandle;
use crate::rclone::backend::BackendManager;
use crate::utils::types::logs::LogEntry;

/// The entries of one remote, the oldest first. Another remote can share them.
type RemoteLog = VecDeque<Arc<LogEntry>>;

/// The operation logs of the remotes, kept in memory and shown in the log window.
pub struct LogCache {
    /// By the name of the backend and of the remote: two backends can have a remote of one name.
    logs: Mutex<HashMap<(String, String), RemoteLog>>,
    max_entries: usize,
}

impl LogCache {
    #[must_use]
    pub fn new(max_entries: usize) -> Self {
        Self {
            logs: Mutex::default(),
            max_entries,
        }
    }

    /// Adds one entry to the logs of all `remotes`, which share it in memory.
    pub fn add(&self, backend: &str, remotes: &[impl AsRef<str>], entry: LogEntry) {
        let entry = Arc::new(entry);
        let mut logs = self.logs.lock();
        for remote in remotes {
            logs.entry((backend.to_owned(), remote.as_ref().to_owned()))
                .or_default()
                .push_back(entry.clone());
        }
        // The longest log makes room, so a busy remote does not push out the others.
        while logs.values().map(VecDeque::len).sum::<usize>() > self.max_entries
            && let Some(longest) = logs.values_mut().max_by_key(|log| log.len())
        {
            longest.pop_front();
        }
    }

    pub fn get(&self, backend: &str, remote: &str) -> Vec<Arc<LogEntry>> {
        self.logs
            .lock()
            .get(&(backend.to_owned(), remote.to_owned()))
            .map(|log| log.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn clear(&self, backend: &str, remote: &str) {
        self.logs
            .lock()
            .remove(&(backend.to_owned(), remote.to_owned()));
    }

    pub fn clear_backend(&self, backend: &str) {
        self.logs.lock().retain(|(name, _), _| name != backend);
    }
}

pub async fn get_remote_logs(
    app: AppHandle,
    remote_name: String,
) -> Result<Vec<Arc<LogEntry>>, String> {
    let backend = app.state::<BackendManager>().get_active_name().await;
    Ok(app.state::<LogCache>().get(&backend, &remote_name))
}

pub async fn clear_remote_logs(app: AppHandle, remote_name: String) -> Result<(), String> {
    let backend = app.state::<BackendManager>().get_active_name().await;
    app.state::<LogCache>().clear(&backend, &remote_name);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::types::logs::LogLevel;

    fn add(cache: &LogCache, backend: &str, remote: &str, message: &str) {
        cache.add(
            backend,
            &[remote],
            LogEntry {
                timestamp: chrono::Utc::now(),
                level: LogLevel::Info,
                message: message.to_owned(),
                context: None,
            },
        );
    }

    fn messages(cache: &LogCache, backend: &str, remote: &str) -> Vec<String> {
        let log = cache.get(backend, remote);
        log.iter().map(|entry| entry.message.clone()).collect()
    }

    #[test]
    fn remotes_of_one_name_on_two_backends_keep_their_own_log() {
        let cache = LogCache::new(10);
        add(&cache, "Local", "drive", "here");
        add(&cache, "NAS", "drive", "there");
        assert_eq!(messages(&cache, "Local", "drive"), ["here"]);

        cache.clear("Local", "drive");
        assert!(messages(&cache, "Local", "drive").is_empty());
        assert_eq!(messages(&cache, "NAS", "drive"), ["there"]);

        cache.clear_backend("NAS");
        assert!(messages(&cache, "NAS", "drive").is_empty());
    }

    #[test]
    fn a_busy_remote_drops_its_own_oldest_entries() {
        let cache = LogCache::new(4);
        add(&cache, "Local", "quiet", "kept");
        for message in ["1", "2", "3", "4", "5"] {
            add(&cache, "Local", "busy", message);
        }
        assert_eq!(messages(&cache, "Local", "quiet"), ["kept"]);
        assert_eq!(messages(&cache, "Local", "busy"), ["3", "4", "5"]);
    }

    #[test]
    fn a_transfer_is_one_entry_in_the_logs_of_both_its_remotes() {
        let cache = LogCache::new(4);
        for message in ["1", "2", "3"] {
            cache.add(
                "Local",
                &["drive", "onedrive"],
                LogEntry {
                    timestamp: chrono::Utc::now(),
                    level: LogLevel::Info,
                    message: message.to_owned(),
                    context: None,
                },
            );
        }
        let (source, target) = (cache.get("Local", "drive"), cache.get("Local", "onedrive"));
        assert_eq!(source.len() + target.len(), 4);
        assert!(Arc::ptr_eq(source.last().unwrap(), target.last().unwrap()));
    }
}
