//! WebKit keeps each site's localStorage and IndexedDB in SQLite databases in
//! write-ahead-log mode, under ~/Library/WebKit/<bundle id> (WebsiteData, and
//! WebsiteDataStore/<id> for each utility space's own store). Its
//! storage process holds a read open on our own pages' localStorage for as
//! long as a window is open, so SQLite never folds that log back into the
//! database, and a checkpoint from outside copies nothing (busy). Each save
//! adds about 25 KB to it (the row is replaced, its index and page 1 rewritten)
//! for as long as the app runs: 113 MB after a day of terminal-title spinners
//! being saved (useBrowseTabs), against 55 KB of data. The process is killed on
//! quit rather than closing the database, so the log outlives the app too.
//!
//! So at launch, before any page has opened storage, every log over [`LIMIT`]
//! is folded back and emptied. That runs in a plugin registered right after
//! single-instance: plugins are set up in order, before the first window, and a
//! second launch exits inside single-instance's. Should anything still hold a
//! database, SQLite's own locks make the checkpoint report busy and change
//! nothing. A healthy log stays near 4 MB (SQLite checkpoints every 1000
//! pages), so those are left alone.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};

pub const LIMIT: u64 = 8 * 1024 * 1024;

/// What launch did, kept for the log: the logger is set up later, in `setup`.
static REPORT: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("webkit-logs")
        .setup(|_app, _api| {
            #[cfg(target_os = "macos")]
            if let Some(home) = dirs::home_dir() {
                let root = home.join("Library/WebKit").join(&_app.config().identifier);
                let lines = trim_logs(&root, LIMIT);
                if let Ok(mut report) = REPORT.lock() {
                    report.extend(lines);
                }
            }
            Ok(())
        })
        .build()
}

/// Writes what launch did to the app's log, once the logger is set up.
pub fn report() {
    if let Ok(mut report) = REPORT.lock() {
        for line in report.drain(..) {
            log::info!("[webkit-logs] {line}");
        }
    }
}

/// Folds back and empties every SQLite log under `root` bigger than `limit`.
/// One line per log looked at, for the app's log.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn trim_logs(root: &Path, limit: u64) -> Vec<String> {
    let mut lines = Vec::new();
    for (wal, size) in big_logs(root, limit) {
        let db = PathBuf::from(wal.to_string_lossy().trim_end_matches("-wal"));
        let name = wal.strip_prefix(root).unwrap_or(&wal).display().to_string();
        let mb = size as f64 / 1_048_576.0;
        let started = std::time::Instant::now();
        match fold_back(&db) {
            Ok(true) => lines.push(format!("{name}: in use, left its {mb:.1} MB log")),
            Ok(false) => {
                let left = std::fs::metadata(&wal).map(|m| m.len()).unwrap_or(0);
                lines.push(format!(
                    "{name}: folded back its {mb:.1} MB log ({} KB left) in {} ms",
                    left / 1024,
                    started.elapsed().as_millis()
                ));
            }
            Err(e) => lines.push(format!("{name}: left its {mb:.1} MB log: {e}")),
        }
    }
    lines
}

/// Logs (`<db>-wal`) over `limit` whose database is beside them.
fn big_logs(root: &Path, limit: u64) -> Vec<(PathBuf, u64)> {
    let mut found = Vec::new();
    let mut dirs = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = dirs.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let path = entry.path();
            if kind.is_dir() {
                // WebsiteDataStore/<id>/Origins/<origin>/<origin>/IndexedDB/<db>/: 7 deep.
                if depth < 8 {
                    dirs.push((path, depth + 1));
                }
            } else if kind.is_file() && path.to_string_lossy().ends_with("-wal") {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let db = PathBuf::from(path.to_string_lossy().trim_end_matches("-wal"));
                if size > limit && db.is_file() {
                    found.push((path, size));
                }
            }
        }
    }
    found
}

/// Copies the log into the database and empties it. `Ok(true)`: busy (another
/// connection is reading or writing), nothing lost and the log kept.
fn fold_back(db: &Path) -> rusqlite::Result<bool> {
    let conn = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(Duration::ZERO)?;
    let busy: i64 = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
    Ok(busy != 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const VALUE: usize = 20_000;

    /// A localStorage-shaped database whose log holds `writes` replacements of
    /// one 20 KB value, left behind as a killed process leaves it. Returns the
    /// database path and what it holds.
    fn leftover(root: &Path, writes: usize) -> (PathBuf, Vec<(String, Vec<u8>)>) {
        let dir = root.join("Default/o/o/LocalStorage");
        std::fs::create_dir_all(&dir).unwrap();
        let work = tempfile::tempdir().unwrap();
        let src = work.path().join("localstorage.sqlite3");
        let conn = Connection::open(&src).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
             CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB NOT NULL ON CONFLICT FAIL);",
        )
        .unwrap();
        for n in 0..writes {
            let mut value = vec![b'x'; VALUE];
            value.extend(n.to_string().as_bytes());
            conn.execute("INSERT INTO ItemTable VALUES ('cooldesk.browse.tabs', ?1)", [&value]).unwrap();
            conn.execute("INSERT INTO ItemTable VALUES (?1, x'76')", [format!("k{}", n % 7)]).unwrap();
        }
        // Copied while the writer still has it open: the files a killed
        // process leaves (its close would fold the log back itself).
        let db = dir.join("localstorage.sqlite3");
        std::fs::copy(&src, &db).unwrap();
        std::fs::copy(work.path().join("localstorage.sqlite3-wal"), dir.join("localstorage.sqlite3-wal")).unwrap();
        drop(conn);
        let rows = contents(&db);
        (db, rows)
    }

    fn contents(db: &Path) -> Vec<(String, Vec<u8>)> {
        let conn = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let mut stmt = conn.prepare("SELECT key, value FROM ItemTable ORDER BY key").unwrap();
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect();
        rows
    }

    fn wal_size(db: &Path) -> u64 {
        std::fs::metadata(format!("{}-wal", db.display())).map(|m| m.len()).unwrap_or(0)
    }

    #[test]
    fn folds_back_a_big_log_and_keeps_every_value() {
        let root = tempfile::tempdir().unwrap();
        let (db, rows) = leftover(root.path(), 60);
        assert!(wal_size(&db) > 1_000_000, "the log should hold the writes: {}", wal_size(&db));
        assert_eq!(rows.len(), 8);

        let lines = trim_logs(root.path(), 512 * 1024);

        assert_eq!(lines.len(), 1, "{lines:?}");
        assert!(lines[0].contains("folded back"), "{lines:?}");
        assert_eq!(wal_size(&db), 0);
        assert_eq!(contents(&db), rows, "every value as the log had it");
        let conn = Connection::open(&db).unwrap();
        let check: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(check, "ok");
    }

    #[test]
    fn leaves_a_log_another_connection_is_reading_and_small_ones() {
        let root = tempfile::tempdir().unwrap();
        let (db, rows) = leftover(root.path(), 60);
        let size = wal_size(&db);

        // Below the limit: not even opened.
        assert!(trim_logs(root.path(), size + 1).is_empty());
        assert_eq!(wal_size(&db), size);

        // A reader mid-transaction, as WebKit's storage process holds one.
        let reader = Connection::open(&db).unwrap();
        reader.execute_batch("BEGIN").unwrap();
        let n: i64 = reader.query_row("SELECT count(*) FROM ItemTable", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 8);

        let lines = trim_logs(root.path(), 512 * 1024);
        assert!(lines[0].contains("in use"), "{lines:?}");
        assert!(wal_size(&db) >= size, "the log is kept while it's read");
        let v: Vec<u8> = reader
            .query_row("SELECT value FROM ItemTable WHERE key = 'cooldesk.browse.tabs'", [], |r| r.get(0))
            .unwrap();
        assert!(v.ends_with(b"59"), "the reader still sees the last write");
        reader.execute_batch("COMMIT").unwrap();
        // The last connection to close folds the log back itself, as WebKit's
        // would if its process weren't killed instead.
        drop(reader);
        assert_eq!(wal_size(&db), 0);
        assert_eq!(contents(&db), rows);
        assert!(trim_logs(root.path(), 512 * 1024).is_empty());
    }

    #[test]
    fn skips_a_log_without_its_database() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("a")).unwrap();
        std::fs::write(root.path().join("a/orphan.sqlite3-wal"), vec![0u8; 2048]).unwrap();
        assert!(trim_logs(root.path(), 1024).is_empty());
    }
}
