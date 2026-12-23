// The Shelf: a temporary holding space for things passing through CoolDesk —
// downloads from the in-app browser, pasted text/images, files dropped in —
// instead of everything landing in ~/Downloads. Items are real files in the
// app-data folder (so preview, native drag-out and "save to…" just work) plus
// a small JSON index. Unpinned items expire after `TTL_DAYS`.
//
// Only CoolDesk's own pages can reach these commands: browser panes are
// refused all app commands (guard_remote_webviews in lib.rs).

use base64::Engine;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "macos")]
use std::collections::HashMap;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

const TTL_DAYS: i64 = 7;
const INDEX: &str = "index.json";

lazy_static::lazy_static! {
    /// Serializes index read-modify-write (downloads finish on WebKit's
    /// thread while the UI may be pinning/removing at the same time).
    static ref LOCK: Mutex<()> = Mutex::new(());
    static ref DOWNLOADS: Mutex<Downloads> = Mutex::new(Downloads::default());
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ShelfItem {
    pub id: String,
    /// Display name (the file's name in the shelf folder).
    pub name: String,
    /// "file" | "text" | "image"
    pub kind: String,
    pub size: u64,
    /// Where it came from: a page URL for downloads, "clipboard", or the
    /// original path for imported files.
    pub source: Option<String>,
    /// Milliseconds since the epoch.
    pub added: i64,
    pub pinned: bool,
    /// Absolute path; filled in when listing, not stored.
    #[serde(default, skip_deserializing)]
    pub path: String,
    /// When it expires (ms), or None if pinned; filled in when listing.
    #[serde(default, skip_deserializing)]
    pub expires: Option<i64>,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn shelf_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("shelf");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Err when it can't be read right now: writing then would lose every pin.
/// A damaged index is rebuilt from the files, all pinned: which ones were is
/// lost with it, and an unpinned file older than TTL_DAYS would be deleted.
fn read_index(dir: &Path) -> Result<Vec<ShelfItem>, String> {
    use crate::store_file::{read_json, Stored};
    Ok(match read_json(&dir.join(INDEX))? {
        Stored::Loaded(items) => items,
        Stored::Missing => Vec::new(),
        Stored::SetAside => {
            let mut items = Vec::new();
            adopt_orphans(dir, &mut items);
            for item in &mut items {
                item.pinned = true;
            }
            // Saved at once, or the pins would last only until the next read.
            write_index(dir, &items)?;
            items
        }
    })
}

fn write_index(dir: &Path, items: &[ShelfItem]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(items).map_err(|e| e.to_string())?;
    // Write-then-rename so a crash can't leave a half-written index.
    let tmp = dir.join(format!("{INDEX}.tmp"));
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(INDEX)).map_err(|e| e.to_string())
}

/// Strip path separators and other troublemakers from a suggested name.
fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if matches!(c, '/' | '\\' | ':' | '\0') || c.is_control() { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.').to_string();
    if trimmed.is_empty() || trimmed == INDEX { "item".into() } else { trimmed }
}

/// `name` in the shelf folder, or `name (1)`, `name (2)`… if taken.
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    DOWNLOADS.lock().unwrap().unique_path(dir, name)
}

impl Downloads {
    fn unique_path(&self, dir: &Path, name: &str) -> PathBuf {
        let name = safe_name(name);
        let (stem, ext) = match name.rsplit_once('.') {
            Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
            _ => (name.clone(), String::new()),
        };
        let mut candidate = dir.join(&name);
        let mut n = 1;
        while candidate.exists() || self.pending.iter().any(|download| download.path == candidate) {
            candidate = dir.join(format!("{stem} ({n}){ext}"));
            n += 1;
        }
        candidate
    }
}

fn kind_for(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "heic" => "image",
        _ => "file",
    }
}

fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// Record a file that's already in the shelf folder.
fn add_entry(app: &tauri::AppHandle, path: &Path, kind: Option<&str>, source: Option<String>) -> Result<ShelfItem, String> {
    let dir = shelf_dir(app)?;
    let _guard = LOCK.lock().unwrap();
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).ok_or("bad path")?;
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let item = ShelfItem {
        id: new_id(),
        kind: kind.unwrap_or_else(|| kind_for(&name)).to_string(),
        name,
        size,
        source,
        added: now_ms(),
        pinned: false,
        path: String::new(),
        expires: None,
    };
    let mut items = read_index(&dir)?;
    // Its file is already here, so a rebuilt index (read_index) lists it.
    items.retain(|it| it.name != item.name);
    items.push(item.clone());
    write_index(&dir, &items)?;
    drop(_guard);
    let _ = app.emit("shelf-changed", ());
    Ok(item)
}

/// Drop expired, unpinned items (and their files), and index entries whose
/// file is gone. Runs on every listing.
fn purge(dir: &Path, items: Vec<ShelfItem>) -> Vec<ShelfItem> {
    let cutoff = now_ms() - TTL_DAYS * 24 * 3600 * 1000;
    items
        .into_iter()
        .filter(|it| {
            let file = dir.join(&it.name);
            if !file.exists() {
                return false;
            }
            if !it.pinned && it.added < cutoff {
                let _ = std::fs::remove_file(&file);
                return false;
            }
            true
        })
        .collect()
}

/// Files in the shelf folder with no index entry (a download whose finish
/// event came without a path, a crash mid-write…) — add them so nothing sits
/// there invisibly. Their age is the file's modified time.
fn adopt_orphans(dir: &Path, items: &mut Vec<ShelfItem>) -> usize {
    let known: std::collections::HashSet<String> = items.iter().map(|i| i.name.clone()).collect();
    let downloads = DOWNLOADS.lock().unwrap();
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    let mut adopted = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(meta) = entry.metadata() else { continue };
        // Skip the index, its temp file, partial downloads and dotfiles.
        if !meta.is_file() || name == INDEX || name.starts_with('.') || name.ends_with(".tmp") || name.ends_with(".download") || known.contains(&name)
            || downloads.pending.iter().any(|download| download.path == entry.path())
        {
            continue;
        }
        let added = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or_else(now_ms);
        items.push(ShelfItem {
            id: new_id(),
            kind: kind_for(&name).to_string(),
            name,
            size: meta.len(),
            source: None,
            added,
            pinned: false,
            path: String::new(),
            expires: None,
        });
        adopted += 1;
    }
    adopted
}

#[tauri::command]
pub fn shelf_list(app: tauri::AppHandle) -> Result<Vec<ShelfItem>, String> {
    let dir = shelf_dir(&app)?;
    let _guard = LOCK.lock().unwrap();
    let before = read_index(&dir)?;
    let count = before.len();
    let mut items = purge(&dir, before);
    let adopted = adopt_orphans(&dir, &mut items);
    let mut changed = items.len() != count || adopted > 0;
    // A file adopted while it was still being written kept that size.
    for it in &mut items {
        if let Ok(meta) = std::fs::metadata(dir.join(&it.name)) {
            if meta.len() != it.size {
                it.size = meta.len();
                changed = true;
            }
        }
    }
    if changed {
        write_index(&dir, &items)?;
    }
    for it in &mut items {
        it.path = dir.join(&it.name).to_string_lossy().into_owned();
        it.expires = (!it.pinned).then(|| it.added + TTL_DAYS * 24 * 3600 * 1000);
    }
    items.sort_by(|a, b| b.added.cmp(&a.added));
    Ok(items)
}

/// Pasted / typed text, saved as a .txt so it can be previewed and dragged
/// onto pages like any file.
#[tauri::command]
pub fn shelf_add_text(app: tauri::AppHandle, text: String, name: Option<String>) -> Result<ShelfItem, String> {
    if text.trim().is_empty() {
        return Err("Nothing to add".into());
    }
    let dir = shelf_dir(&app)?;
    let base = name.unwrap_or_else(|| {
        // First line with real words in it ("{" from pasted JSON makes a
        // useless name), else "Clip <date, time>".
        let first = text
            .lines()
            .map(str::trim)
            .find(|l| l.chars().filter(|c| c.is_alphanumeric()).count() >= 3)
            .map(|l| l.chars().take(40).collect::<String>());
        match first {
            Some(f) => f.trim().to_string(),
            None => format!("Clip {}", chrono::Local::now().format("%-d %b, %-I.%M %p")),
        }
    });
    let path = unique_path(&dir, &format!("{}.txt", base.trim_end_matches(".txt")));
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    add_entry(&app, &path, Some("text"), Some("clipboard".into()))
}

/// Save raw bytes as a new shelf item (screenshots, pasted images).
pub fn add_file_bytes(app: &tauri::AppHandle, name: &str, bytes: &[u8], source: Option<String>) -> Result<ShelfItem, String> {
    let dir = shelf_dir(app)?;
    let path = unique_path(&dir, name);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    add_entry(app, &path, None, source)
}

/// Pasted image / file bytes (base64 from the frontend's clipboard read).
#[tauri::command]
pub fn shelf_add_bytes(app: tauri::AppHandle, name: String, data: String, source: Option<String>) -> Result<ShelfItem, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|e| format!("Bad data: {e}"))?;
    add_file_bytes(&app, &name, &bytes, source.or(Some("clipboard".into())))
}

/// Copy files in (dropped from Finder or the file manager). Folders are
/// skipped — the shelf holds files.
#[tauri::command]
pub fn shelf_import(app: tauri::AppHandle, paths: Vec<String>) -> Result<Vec<ShelfItem>, String> {
    let dir = shelf_dir(&app)?;
    let mut added = Vec::new();
    for p in paths {
        let src = PathBuf::from(&p);
        if !src.is_file() {
            continue;
        }
        let name = src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "item".into());
        let dest = unique_path(&dir, &name);
        std::fs::copy(&src, &dest).map_err(|e| e.to_string())?;
        added.push(add_entry(&app, &dest, None, Some(p))?);
    }
    Ok(added)
}

fn update<F: FnOnce(&mut Vec<ShelfItem>, &Path) -> Result<(), String>>(app: &tauri::AppHandle, f: F) -> Result<(), String> {
    let dir = shelf_dir(app)?;
    {
        let _guard = LOCK.lock().unwrap();
        let mut items = read_index(&dir)?;
        f(&mut items, &dir)?;
        write_index(&dir, &items)?;
    }
    let _ = app.emit("shelf-changed", ());
    Ok(())
}

#[tauri::command]
pub fn shelf_remove(app: tauri::AppHandle, id: String) -> Result<Option<String>, String> {
    let mut removed = None;
    update(&app, |items, dir| {
        if let Some(i) = items.iter().position(|it| it.id == id) {
            if let Err(error) = std::fs::remove_file(dir.join(&items[i].name)) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    return Err(error.to_string());
                }
            }
            removed = Some(items.remove(i).name);
        }
        Ok(())
    })?;
    Ok(removed)
}

#[tauri::command]
pub fn shelf_pin(app: tauri::AppHandle, id: String, pinned: bool) -> Result<(), String> {
    update(&app, |items, _| {
        if let Some(it) = items.iter_mut().find(|it| it.id == id) {
            it.pinned = pinned;
        }
        Ok(())
    })
}

/// Remove everything (pinned items too, only when asked).
#[tauri::command]
pub fn shelf_clear(app: tauri::AppHandle, include_pinned: bool) -> Result<(), String> {
    update(&app, |items, dir| {
        items.retain(|it| {
            let keep = it.pinned && !include_pinned;
            if !keep {
                let _ = std::fs::remove_file(dir.join(&it.name));
            }
            keep
        });
        Ok(())
    })
}

/// Move an item out of the shelf into a real folder (default ~/Downloads),
/// with the same no-overwrite naming. Returns the new path. A rename keeps
/// the file's quarantine attribute, so Gatekeeper still checks downloads.
#[tauri::command]
pub fn shelf_save_to(app: tauri::AppHandle, id: String, dest_dir: Option<String>) -> Result<String, String> {
    let target_dir = match dest_dir {
        Some(d) => PathBuf::from(d),
        None => dirs::download_dir().ok_or("No Downloads folder")?,
    };
    if !target_dir.is_dir() {
        return Err("Destination folder doesn't exist".into());
    }
    let mut moved = String::new();
    update(&app, |items, dir| {
        let i = items.iter().position(|it| it.id == id).ok_or("Item not found")?;
        let src = dir.join(&items[i].name);
        let dest = unique_path(&target_dir, &items[i].name);
        if std::fs::rename(&src, &dest).is_err() {
            // Different volume: copy, then remove.
            std::fs::copy(&src, &dest).map_err(|e| e.to_string())?;
            let _ = std::fs::remove_file(&src);
        }
        moved = dest.to_string_lossy().into_owned();
        items.remove(i);
        Ok(())
    })?;
    Ok(moved)
}

// ── Downloads from browser panes ─────────────────────────────────────────

#[derive(Default)]
struct Downloads {
    pending: Vec<PendingDownload>,
    /// Panes whose tab closed or fell asleep mid-download, kept hidden
    /// until their last download ends (`close_after_downloads`).
    closing: HashSet<String>,
    #[cfg(target_os = "macos")]
    rejected: HashMap<(String, String), usize>,
}

#[derive(Clone)]
struct PendingDownload {
    id: String,
    window: String,
    label: String,
    url: String,
    path: PathBuf,
}

impl Downloads {
    fn close_after(&mut self, label: &str) -> bool {
        if !self.pending.iter().any(|item| item.label == label) {
            return false;
        }
        self.closing.insert(label.to_owned());
        true
    }

    /// Drop download `id` of pane `label`; true if that pane was only kept
    /// for its downloads and this was the last, so it should close now.
    fn finish(&mut self, id: &str, label: &str) -> bool {
        self.pending.retain(|item| item.id != id);
        !self.pending.iter().any(|item| item.label == label) && self.closing.remove(label)
    }

    fn completion(&mut self, label: &str, url: &str, path: Option<&Path>, success: bool) -> Option<PendingDownload> {
        // Cancelling a destination in WebKit also produces a pathless failure.
        // Wait for all rejected requests to be accounted for before treating a
        // failure as the accepted download's. A success always belongs to it.
        #[cfg(target_os = "macos")]
        if !success {
            let key = (label.to_owned(), url.to_owned());
            if let Some(count) = self.rejected.get_mut(&key) {
                *count -= 1;
                if *count == 0 {
                    self.rejected.remove(&key);
                }
                return None;
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = success;

        let mut candidates = self.pending.iter().filter(|item| item.label == label && item.url == url);
        if let Some(path) = path {
            if let Some(item) = candidates.clone().find(|item| item.path == path) {
                return Some(item.clone());
            }
        }
        candidates.next().cloned()
    }
}

#[derive(Clone, Serialize)]
struct DownloadState {
    id: String,
    label: String,
    name: String,
    url: String,
    state: &'static str,
}

fn download_name(path: &Path) -> String {
    path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "Download".into())
}

impl PendingDownload {
    fn emit(&self, app: &tauri::AppHandle, label: &str, state: &'static str) {
        let _ = app.emit_to(self.window.as_str(), "shelf-download", DownloadState {
            id: self.id.clone(),
            label: label.to_owned(),
            name: download_name(&self.path),
            url: self.url.clone(),
            state,
        });
    }
}

/// `browser_pane_close`: true if pane `label` has downloads in flight. It is
/// then marked to close once the last one ends, and the caller keeps it
/// (hidden). WebKit goes on writing a download after its webview closes,
/// but the finish event only reaches `download_handler` while that webview
/// exists: closing it left a finished file nobody indexed, so the Downloads
/// list never showed it until something else refreshed the Shelf.
pub fn close_after_downloads(label: &str) -> bool {
    DOWNLOADS.lock().unwrap().close_after(label)
}

/// Pane `label` was opened again (its tab woke up): keep it.
pub fn keep_pane(label: &str) {
    DOWNLOADS.lock().unwrap().closing.remove(label);
}

pub fn forget_pane_downloads(app: &tauri::AppHandle, label: &str) {
    let closed = {
        let mut downloads = DOWNLOADS.lock().unwrap();
        downloads.closing.remove(label);
        #[cfg(target_os = "macos")]
        downloads.rejected.retain(|(pane, _), _| pane != label);
        let closed: Vec<_> = downloads.pending.iter().filter(|item| item.label == label).cloned().collect();
        downloads.pending.retain(|item| item.label != label);
        closed
    };
    for item in closed {
        item.emit(app, label, "closed");
    }
}

/// `on_download` handler for browser panes: everything a page downloads goes
/// to the shelf instead of ~/Downloads.
pub fn download_handler<R: tauri::Runtime>(
    app: tauri::AppHandle,
) -> impl Fn(tauri::Webview<R>, tauri::webview::DownloadEvent<'_>) -> bool + Send + Sync + 'static {
    move |wv, event| match event {
        tauri::webview::DownloadEvent::Requested { url, destination } => {
            let window = wv.window().label().to_owned();
            let label = wv.label().to_owned();
            let url = url.to_string();
            let mut item = PendingDownload { id: new_id(), window, label, url, path: destination.clone() };
            let mut downloads = DOWNLOADS.lock().unwrap();
            #[cfg(target_os = "macos")]
            if let Some(active) = downloads.pending.iter().find(|active| active.window == item.window && active.url == item.url).cloned() {
                *downloads.rejected.entry((item.label.clone(), item.url)).or_default() += 1;
                drop(downloads);
                active.emit(&app, &item.label, "duplicate");
                return false;
            }
            let Ok(dir) = shelf_dir(&app) else {
                drop(downloads);
                item.emit(&app, &item.label, "failed");
                return false;
            };
            item.path = downloads.unique_path(&dir, &download_name(destination));
            *destination = item.path.clone();
            downloads.pending.push(item.clone());
            drop(downloads);
            item.emit(&app, &item.label, "started");
            true
        }
        tauri::webview::DownloadEvent::Finished { url, path, success } => {
            let item = DOWNLOADS.lock().unwrap().completion(wv.label(), url.as_str(), path.as_deref(), success);
            let Some(mut item) = item else { return true };
            // WebKit leaves the path empty. Keep the destination reserved
            // until indexing finishes so Shelf listing can't adopt it first.
            let saved = success && {
                let path = path.filter(|path| path.parent() == item.path.parent() && path.is_file());
                if let Some(path) = path {
                    item.path = path;
                }
                item.path.is_file() && add_entry(&app, &item.path, None, Some(item.url.clone())).is_ok()
            };
            let close = DOWNLOADS.lock().unwrap().finish(&item.id, &item.label);
            item.emit(&app, &item.label, if saved { "finished" } else { "failed" });
            if close {
                crate::browser_pane::close_kept_pane(&app, &item.label);
            }
            true
        }
        _ => true,
    }
}

#[cfg(test)]
mod index_tests {
    use super::*;

    #[test]
    fn a_damaged_index_keeps_every_file_pinned() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "a").unwrap();
        std::fs::write(dir.path().join("b.png"), "b").unwrap();
        std::fs::write(dir.path().join(INDEX), "[{\"id\":").unwrap();

        let mut names: Vec<String> = read_index(dir.path()).unwrap().into_iter().map(|i| i.name).collect();
        names.sort();
        assert_eq!(names, ["a.txt", "b.png"]);
        // Still pinned at the next read, so purge keeps them.
        let items = read_index(dir.path()).unwrap();
        assert!(items.len() == 2 && items.iter().all(|i| i.pinned));
        assert_eq!(purge(dir.path(), items).len(), 2);
    }

    #[test]
    fn an_unreadable_index_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(INDEX)).unwrap();
        assert!(read_index(dir.path()).is_err());
    }
}

#[cfg(test)]
mod kept_pane_tests {
    use super::*;

    fn pending(id: &str, label: &str) -> PendingDownload {
        PendingDownload {
            id: id.into(),
            window: "main".into(),
            label: label.into(),
            url: format!("https://example.test/{id}"),
            path: PathBuf::from(format!("{id}.bin")),
        }
    }

    #[test]
    fn a_pane_without_downloads_closes_at_once() {
        let mut downloads = Downloads::default();
        downloads.pending.push(pending("a", "other"));
        assert!(!downloads.close_after("pane"));
        assert!(downloads.closing.is_empty());
    }

    #[test]
    fn a_kept_pane_closes_after_its_last_download() {
        let mut downloads = Downloads::default();
        downloads.pending.push(pending("a", "pane"));
        downloads.pending.push(pending("b", "pane"));
        assert!(downloads.close_after("pane"));
        assert!(!downloads.finish("a", "pane"));
        assert!(downloads.finish("b", "pane"));
        assert!(downloads.closing.is_empty());
    }

    #[test]
    fn a_reopened_pane_stays_open() {
        let mut downloads = Downloads::default();
        downloads.pending.push(pending("a", "pane"));
        assert!(downloads.close_after("pane"));
        downloads.closing.remove("pane"); // keep_pane
        assert!(!downloads.finish("a", "pane"));
    }

    #[test]
    fn an_open_pane_is_not_closed_when_its_download_ends() {
        let mut downloads = Downloads::default();
        downloads.pending.push(pending("a", "pane"));
        assert!(!downloads.finish("a", "pane"));
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    const URL: &str = "https://example.test/download";

    fn downloads_with_repeats() -> Downloads {
        let mut downloads = Downloads::default();
        downloads.pending.push(PendingDownload {
            id: "original".into(),
            window: "main".into(),
            label: "pane".into(),
            url: URL.into(),
            path: PathBuf::from("fixture.bin"),
        });
        downloads.rejected.insert(("pane".into(), URL.into()), 2);
        downloads
    }

    #[test]
    fn duplicate_cancellations_can_arrive_after_success() {
        let mut downloads = downloads_with_repeats();
        assert!(downloads.completion("pane", URL, None, false).is_none());
        assert_eq!(downloads.completion("pane", URL, None, true).unwrap().id, "original");
        downloads.pending.clear();
        assert!(downloads.completion("pane", URL, None, false).is_none());
        assert!(downloads.rejected.is_empty());
    }

    #[test]
    fn real_failure_still_finishes_the_original_download() {
        let mut downloads = downloads_with_repeats();
        assert!(downloads.completion("pane", URL, None, false).is_none());
        assert!(downloads.completion("pane", URL, None, false).is_none());
        assert_eq!(downloads.completion("pane", URL, None, false).unwrap().id, "original");
    }
}
