//! The app's log file, rotated by size into backups named like rclone's:
//! `rclone-manager-2025-04-11T17-15-29.998.log`.

use chrono::Utc;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const MAX_FILE_SIZE: u64 = 5 * 1024 * 1024;
const MAX_BACKUP_FILES: usize = 5;
const FILE_STEM: &str = "rclone-manager";

struct RotatingFileWriter {
    log_dir: PathBuf,
    file: File,
    size: u64,
    max_size: u64,
}

impl RotatingFileWriter {
    fn new(log_dir: &Path, max_size: u64) -> io::Result<Self> {
        let file = open_log(log_dir)?;
        Ok(Self {
            log_dir: log_dir.to_owned(),
            size: file.metadata()?.len(),
            file,
            max_size,
        })
    }

    /// Goes on in the current file when it cannot be moved (another program may hold it open),
    /// and tries again after another `max_size`.
    fn rotate(&mut self) -> io::Result<()> {
        self.size = 0;
        let timestamp = Utc::now().format("%Y-%m-%dT%H-%M-%S%.3f");
        let moved = fs::rename(
            log_path(&self.log_dir),
            self.log_dir.join(format!("{FILE_STEM}-{timestamp}.log")),
        );
        self.file = open_log(&self.log_dir)?;
        moved?;
        self.remove_old_backups()
    }

    fn remove_old_backups(&self) -> io::Result<()> {
        let prefix = format!("{FILE_STEM}-");
        let mut backups: Vec<PathBuf> = fs::read_dir(&self.log_dir)?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with(&prefix) && name.ends_with(".log"))
            })
            .collect();
        // The names carry the time, so this is the newest first.
        backups.sort_unstable_by(|a, b| b.cmp(a));
        for old in backups.iter().skip(MAX_BACKUP_FILES) {
            let _ = fs::remove_file(old);
        }
        Ok(())
    }

    fn write_line(&mut self, line: &str) -> io::Result<()> {
        let len = line.len() as u64 + 1;
        let rotated = if self.size + len > self.max_size {
            self.rotate()
        } else {
            Ok(())
        };
        writeln!(self.file, "{line}")?;
        self.size += len;
        rotated
    }
}

fn log_path(log_dir: &Path) -> PathBuf {
    log_dir.join(format!("{FILE_STEM}.log"))
}

fn open_log(log_dir: &Path) -> io::Result<File> {
    fs::create_dir_all(log_dir)?;
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path(log_dir))
}

static FILE_WRITER: OnceLock<Mutex<RotatingFileWriter>> = OnceLock::new();

pub fn init_file_writer(log_dir: &Path) -> io::Result<()> {
    if FILE_WRITER.get().is_none() {
        let _ = FILE_WRITER.set(Mutex::new(RotatingFileWriter::new(log_dir, MAX_FILE_SIZE)?));
    }
    Ok(())
}

pub fn write_to_file(line: &str) {
    if let Some(writer) = FILE_WRITER.get()
        && let Ok(mut guard) = writer.lock()
        && let Err(e) = guard.write_line(line)
    {
        let _ = writeln!(io::stderr(), "Failed to write to log file: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn backups(dir: &Path) -> usize {
        fs::read_dir(dir).unwrap().count() - 1
    }

    #[test]
    fn keeps_five_backups_and_the_newest_lines() {
        let dir = tempfile::tempdir().unwrap();
        let mut writer = RotatingFileWriter::new(dir.path(), 10).unwrap();
        for i in 0..9 {
            writer.write_line(&format!("line {i}")).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(3));
        }
        assert_eq!(backups(dir.path()), MAX_BACKUP_FILES);
        assert_eq!(
            fs::read_to_string(log_path(dir.path())).unwrap(),
            "line 8\n"
        );
    }

    #[test]
    fn logs_on_after_its_folder_was_deleted() {
        let parent = tempfile::tempdir().unwrap();
        let dir = parent.path().join("logs");
        let mut writer = RotatingFileWriter::new(&dir, 10).unwrap();
        writer.write_line("line 0").unwrap();
        fs::remove_dir_all(&dir).unwrap();
        assert!(writer.write_line("line 1").is_err());
        writer.write_line("2").unwrap();
        assert_eq!(fs::read_to_string(log_path(&dir)).unwrap(), "line 1\n2\n");
    }
}
