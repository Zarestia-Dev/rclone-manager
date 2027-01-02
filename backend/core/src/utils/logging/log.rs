use std::io::Write;

use crate::context::AppHandle;
use crate::rclone::commands::common::redact_value;
use crate::rclone::state::log::LogCache;
use crate::utils::json_helpers::extract_remote_name_from_fs;
use crate::utils::types::logs::{LogEntry, LogLevel};
use chrono::Utc;
use log::LevelFilter;
use serde_json::Value;

use super::file_writer::write_to_file;

pub struct DynamicLogger;

impl log::Log for DynamicLogger {
    fn enabled(&self, metadata: &log::Metadata) -> bool {
        // zbus (the tray and theme D-Bus calls) records every call, with its whole
        // message, at info level.
        // The level itself is checked by the log macros.
        !(metadata.target().starts_with("zbus") && metadata.level() > log::Level::Warn)
    }

    fn log(&self, record: &log::Record) {
        if self.enabled(record.metadata()) {
            let log_line = format!(
                "[{} [{}] {}]: {}",
                chrono::Local::now().format("%Y/%m/%d %H:%M:%S"),
                record.level(),
                record.target(),
                record.args()
            );

            // Not `println!`, which panics once nobody reads the output any more.
            let _ = writeln!(std::io::stdout(), "{log_line}");
            write_to_file(&log_line);
        }
    }

    fn flush(&self) {}
}

pub fn init_logging(log_level: &str, app_handle: AppHandle) -> Result<(), String> {
    let paths = crate::services::paths::AppPaths::from_app_handle(&app_handle)?;
    super::file_writer::init_file_writer(&paths.get_app_log_dir())
        .map_err(|e| format!("Failed to initialize file logger: {e}"))?;

    // Fails when an earlier call has set it already; then only the level is new.
    if log::set_logger(&DynamicLogger).is_ok() {
        // The default hook prints a panic to stderr only, which nobody sees in a desktop app.
        let print = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            log::error!(
                "Panic: {info}\n{}",
                std::backtrace::Backtrace::force_capture()
            );
            print(info);
        }));
    }
    update_log_level(log_level);
    Ok(())
}

pub fn update_log_level(log_level: &str) {
    log::set_max_level(log_level.parse().unwrap_or(LevelFilter::Info));
}

/// The longest list and text an entry keeps: a job names each of its files, which can be
/// many thousands, and all entries stay in memory.
pub(crate) const MAX_ITEMS: usize = 20;
const MAX_CHARS: usize = 4000;
/// How much of `MAX_CHARS` is the start of a text. The rest is its end, where a command says
/// what went wrong.
const HEAD_CHARS: usize = 1000;

fn shorten_text(text: &mut String) {
    // A character takes a byte or more.
    if text.len() <= MAX_CHARS {
        return;
    }
    let cut = text.chars().count().saturating_sub(MAX_CHARS);
    if cut > 0 {
        let at = |index| {
            text.char_indices()
                .nth(index)
                .map_or(text.len(), |(at, _)| at)
        };
        let range = at(HEAD_CHARS)..at(HEAD_CHARS + cut);
        // On one line, so that an error with a translation key is still valid JSON.
        text.replace_range(range, &format!(" … +{cut} … "));
    }
}

fn shorten_lists(value: &mut Value) {
    match value {
        Value::Array(items) => {
            let more = items.len().saturating_sub(MAX_ITEMS);
            items.truncate(MAX_ITEMS);
            items.iter_mut().for_each(shorten_lists);
            if more > 0 {
                items.push(format!("… +{more}").into());
            }
        }
        Value::Object(fields) => fields.values_mut().for_each(shorten_lists),
        _ => {}
    }
}

fn shorten_texts(value: &mut Value) {
    match value {
        Value::String(text) => shorten_text(text),
        Value::Array(items) => items.iter_mut().for_each(shorten_texts),
        Value::Object(fields) => fields.values_mut().for_each(shorten_texts),
        _ => {}
    }
}

/// What an entry keeps of `context`: no secret, and no more than an entry may hold. The lists
/// are cut first, so a job of thousands of files is not searched for secrets file by file. The
/// texts are cut last: a secret cut in half would not be recognised.
fn entry_context(mut context: Value, app: &AppHandle) -> Value {
    shorten_lists(&mut context);
    let mut context = redact_value(&context, app);
    shorten_texts(&mut context);
    context
}

/// Adds an entry to the log of a remote, which the log window shows. Secrets in `context` are
/// left out here, but not those in `message`.
pub fn log_operation(
    app: &AppHandle,
    backend_name: &str,
    remote_name: &str,
    level: LogLevel,
    message: impl Into<String>,
    context: Option<Value>,
) {
    let remote = extract_remote_name_from_fs(remote_name);
    log_operation_of(app, backend_name, &[remote], level, message, context);
}

/// [`log_operation`] for work that several remotes take part in.
pub fn log_operation_of(
    app: &AppHandle,
    backend_name: &str,
    remotes: &[impl AsRef<str>],
    level: LogLevel,
    message: impl Into<String>,
    context: Option<Value>,
) {
    let Some(cache) = app.try_state::<LogCache>() else {
        return;
    };
    let mut message = message.into();
    shorten_text(&mut message);
    cache.add(
        backend_name,
        remotes,
        LogEntry {
            timestamp: Utc::now(),
            level,
            message,
            context: context.map(|context| entry_context(context, app)),
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use log::{Level, Log, Metadata};
    use serde_json::json;

    #[test]
    fn an_entry_of_a_big_job_stays_small() {
        let app = AppHandle::default();
        app.manage(LogCache::new(10));
        let inputs: Vec<Value> = (0..5000)
            .map(|i| json!({ "srcFs": "drive:", "srcRemote": format!("photos/{i}.jpg") }))
            .collect();
        let context = json!({ "jobid": 7, "arguments": { "inputs": inputs } });
        log_operation(
            &app,
            "NAS",
            "drive",
            LogLevel::Error,
            crate::localized_error!("backendErrors.request.failed", "error" => format!("{}the reason", "é".repeat(MAX_CHARS))),
            Some(context),
        );
        let entry = app.state::<LogCache>().get("NAS", "drive").remove(0);
        assert!(entry.message.chars().count() < MAX_CHARS + 20);
        let message: Value = serde_json::from_str(&entry.message).unwrap();
        let error = message["params"]["error"].as_str().unwrap();
        assert!(error.ends_with("éthe reason"), "{error}");
        let context = entry.context.as_ref().unwrap();
        assert_eq!(context["jobid"], 7);
        let inputs = context["arguments"]["inputs"].as_array().unwrap();
        assert_eq!(inputs.len(), MAX_ITEMS + 1);
        assert_eq!(inputs[0]["srcRemote"], "photos/0.jpg");
        assert_eq!(inputs[MAX_ITEMS], "… +4980");
    }

    #[test]
    fn zbus_records_below_warn_are_dropped() {
        for target in ["zbus", "zbus::object_server", "zbus::connection"] {
            for level in [Level::Info, Level::Debug, Level::Trace] {
                let metadata = Metadata::builder().target(target).level(level).build();
                assert!(!DynamicLogger.enabled(&metadata), "{target} {level}");
            }
        }
        // Only the prefix decides, so a crate merely named alike keeps its records.
        let own = Metadata::builder()
            .target("rclone_manager_core::zbus_helper")
            .level(Level::Error)
            .build();
        assert!(DynamicLogger.enabled(&own));
    }
}
