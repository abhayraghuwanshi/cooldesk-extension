// JSON file-based persistence for sync data

use crate::sidecar::data::SyncData;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

static STANDALONE_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

/// One save at a time: they share a temp file, so two at once (two windows
/// connecting) had one rename it from under the other, failing its save, and
/// could mix their contents.
static SAVING: Mutex<()> = Mutex::new(());

/// The data file is there but couldn't be read or set aside, so what's in
/// memory isn't what's on disk: saving would replace the real data with it.
static SAVES_BLOCKED: AtomicBool = AtomicBool::new(false);

/// Called during native startup, before the sidecar or its workers start.
pub(crate) fn use_standalone_storage(app_data_dir: PathBuf) {
    STANDALONE_DATA_DIR
        .set(app_data_dir.join("sync-data"))
        .expect("standalone storage must be configured once");
}

/// The combined app retains its existing data directory. Standalone apps
/// use their bundle-specific directory, regardless of their sidecar port.
pub fn get_data_dir() -> PathBuf {
    if let Some(dir) = STANDALONE_DATA_DIR.get() {
        return dir.clone();
    }
    dirs::data_dir()
        .map(|dir| dir.join("CoolDesk").join("sync-data"))
        .unwrap_or_else(|| {
            std::env::current_dir()
                .unwrap_or_else(|_| PathBuf::from("."))
                .join("sync-data")
        })
}

/// Find a pre-shared-store snapshot from older builds. The sidecar used the
/// process working directory, which differs between a dev run and launching
/// a packaged app from Finder. Looking beside the executable also covers a
/// local app bundle built under `src-tauri/target/...` without baking a
/// developer's absolute source path into the binary.
fn legacy_data_file() -> Option<PathBuf> {
    // Older snapshots belonged to the combined store. Never import or move
    // one when opening a standalone app for the first time.
    if STANDALONE_DATA_DIR.get().is_some() {
        return None;
    }
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("sync-data").join("sync-data.json"));
        candidates.push(cwd.join("src-tauri").join("sync-data").join("sync-data.json"));
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors() {
            candidates.push(ancestor.join("sync-data").join("sync-data.json"));
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

/// Get the data file path
pub fn get_data_file() -> PathBuf {
    get_data_dir().join("sync-data.json")
}

/// Ensure data directory exists
pub fn ensure_data_dir() -> std::io::Result<()> {
    let dir = get_data_dir();
    if !dir.exists() {
        fs::create_dir_all(&dir)?;
    }
    Ok(())
}

/// What reading the data file came to.
enum Stored {
    /// No file: a first run.
    Missing,
    Loaded(Box<SyncData>),
    /// Damaged, and moved aside for recovery: starting empty is safe.
    SetAside,
    /// Still there but unreadable: nothing may be saved over it.
    Unreadable,
}

/// Read the data file. Damaged contents are moved aside; a file that can't be
/// read right now (permissions, an I/O error) is left where it is, so the
/// next launch can load it.
fn read_stored(path: &Path) -> Stored {
    const TRIES: u32 = 3;
    let mut tried = 0;
    let content = loop {
        tried += 1;
        match fs::read(path) {
            Ok(bytes) => break bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Stored::Missing,
            Err(e) if tried == TRIES => {
                log::error!("[Sidecar] Can't read sync data, leaving the file as it is: {}", e);
                return Stored::Unreadable;
            }
            Err(_) => std::thread::sleep(std::time::Duration::from_millis(100)),
        }
    };
    match serde_json::from_slice::<SyncData>(&content) {
        Ok(data) => Stored::Loaded(Box::new(data)),
        Err(e) => {
            log::warn!("[Sidecar] Failed to parse sync data: {}", e);
            // Preserve the damaged file instead of leaving it to be silently
            // overwritten by the next save, which would start from an empty
            // SyncData::default() and destroy whatever is still on disk.
            let backup_path = path.with_file_name(format!(
                "sync-data.corrupt-{}.json",
                chrono::Utc::now().timestamp_millis()
            ));
            match fs::rename(path, &backup_path) {
                Ok(()) => {
                    log::warn!("[Sidecar] Backed up unreadable sync data to {:?} for manual recovery", backup_path);
                    Stored::SetAside
                }
                Err(e) => {
                    log::error!("[Sidecar] Failed to back up damaged sync data, leaving the file as it is: {}", e);
                    Stored::Unreadable
                }
            }
        }
    }
}

/// Load sync data from disk, to keep in memory and save from then on.
pub fn load_data() -> SyncData {
    load(true)
}

/// Read what's saved without taking charge of it: never blocks saving (the
/// copy that gets saved may have loaded fine) and migrates nothing.
pub fn peek_data() -> SyncData {
    load(false)
}

fn load(keep: bool) -> SyncData {
    let mut stored = read_stored(&get_data_file());
    let mut migrate_legacy = false;
    if matches!(stored, Stored::Missing) {
        if let Some(legacy) = legacy_data_file() {
            log::info!("[Sidecar] Migrating legacy sync data from {:?}", legacy);
            // An unreadable legacy file isn't where we save, so it's in no
            // danger: carry on as a first run.
            if let Stored::Loaded(data) = read_stored(&legacy) {
                stored = Stored::Loaded(data);
                migrate_legacy = keep;
            }
        }
    }
    let mut data = match stored {
        Stored::Loaded(data) => *data,
        Stored::Missing => {
            log::info!("[Sidecar] No existing data file, starting fresh");
            return SyncData::default();
        }
        Stored::SetAside => return SyncData::default(),
        Stored::Unreadable => {
            if keep {
                SAVES_BLOCKED.store(true, Ordering::SeqCst);
                log::error!("[Sidecar] Nothing will be saved this session, to keep the sync data on disk");
            }
            return SyncData::default();
        }
    };
    log::info!("[Sidecar] Loaded sync data from disk: {} notes, {} workspaces, {} urls, {} pins, {} urlNotes",
        data.notes.len(), data.workspaces.len(), data.urls.len(),
        data.pins.len(), data.url_notes.len());
    // Clear all tab state on startup — tabs are live data, not persistent.
    // Fresh tabs arrive within seconds once the extension reconnects.
    data.tabs.clear();
    data.device_tabs_map.clear();
    data.client_to_device.clear();
    if migrate_legacy {
        if let Err(e) = save_data(&data) {
            log::warn!("[Sidecar] Could not migrate sync data to shared storage: {}", e);
        }
    }
    data
}

/// Save sync data to disk.
///
/// Writes to a temp file in the same directory and renames it into place so a
/// crash or power loss mid-write can never leave `sync-data.json` truncated —
/// the rename is atomic, so readers only ever see the old complete file or the
/// new complete file, never a partial one.
pub fn save_data(data: &SyncData) -> std::io::Result<()> {
    if SAVES_BLOCKED.load(Ordering::SeqCst) {
        return Err(io::Error::new(io::ErrorKind::Other, "the saved data couldn't be read at startup; not replacing it"));
    }
    ensure_data_dir()?;
    let file_path = get_data_file();
    log::debug!("[Sidecar] Saving sync data: {} notes, {} workspaces to {:?}",
        data.notes.len(), data.workspaces.len(), file_path);
    let content = serde_json::to_string_pretty(data)?;
    let content_len = content.len();
    write_whole(&file_path, &content)?;
    log::debug!("[Sidecar] Save complete: {} bytes written", content_len);
    Ok(())
}


/// Replace `path` with `content` through a temp file beside it, one caller at
/// a time (see SAVING).
fn write_whole(path: &Path, content: &str) -> io::Result<()> {
    let _one = SAVING.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path)
}

/// Simple hash for change detection (mirrors Node.js implementation)
pub fn simple_hash(data: &str) -> String {
    let mut hash: i32 = 0;
    for c in data.chars() {
        let char_code = c as i32;
        hash = ((hash << 5).wrapping_sub(hash)).wrapping_add(char_code);
        hash &= hash; // Convert to 32bit integer
    }
    format!("{:x}", hash)
}

/// Change detection tracker
#[derive(Default)]
pub struct ChangeTracker {
    last_hashes: std::collections::HashMap<String, String>,
}

// ==========================================
// Agent Memory Persistence
// ==========================================

#[cfg(feature = "llm")]
use crate::sidecar::llm_v2::memory::{ConversationSession, LongTermMemory};

/// Agent memory file path
#[cfg(feature = "llm")]
fn get_agent_memory_file() -> PathBuf {
    get_data_dir().join("agent-memory.json")
}

/// Agent conversations file path
#[cfg(feature = "llm")]
fn get_agent_conversations_file() -> PathBuf {
    get_data_dir().join("agent-conversations.json")
}

/// Saved agent memory state
#[cfg(feature = "llm")]
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SavedAgentState {
    pub long_term_memory: LongTermMemory,
    pub conversations: Vec<ConversationSession>,
    pub saved_at: i64,
}

/// Load agent state from disk
#[cfg(feature = "llm")]
pub fn load_agent_state() -> SavedAgentState {
    let memory_file = get_agent_memory_file();

    if !memory_file.exists() {
        log::info!("[Agent Storage] No existing agent memory, starting fresh");
        return SavedAgentState::default();
    }

    match fs::read_to_string(&memory_file) {
        Ok(content) => {
            match serde_json::from_str::<SavedAgentState>(&content) {
                Ok(state) => {
                    log::info!(
                        "[Agent Storage] Loaded agent state: {} facts, {} conversations",
                        state.long_term_memory.facts.len(),
                        state.conversations.len()
                    );
                    state
                }
                Err(e) => {
                    log::warn!("[Agent Storage] Failed to parse agent state: {}", e);
                    SavedAgentState::default()
                }
            }
        }
        Err(e) => {
            log::warn!("[Agent Storage] Failed to read agent state: {}", e);
            SavedAgentState::default()
        }
    }
}

/// Save agent state to disk
#[cfg(feature = "llm")]
pub fn save_agent_state(state: &SavedAgentState) -> std::io::Result<()> {
    ensure_data_dir()?;
    let file_path = get_agent_memory_file();

    log::debug!(
        "[Agent Storage] Saving agent state: {} facts, {} conversations",
        state.long_term_memory.facts.len(),
        state.conversations.len()
    );

    let content = serde_json::to_string_pretty(state)?;
    fs::write(&file_path, content)?;

    Ok(())
}

/// Save just the long-term memory
#[cfg(feature = "llm")]
pub fn save_long_term_memory(memory: &LongTermMemory) -> std::io::Result<()> {
    let mut state = load_agent_state();
    state.long_term_memory = memory.clone();
    state.saved_at = chrono::Utc::now().timestamp_millis();
    save_agent_state(&state)
}

/// Save just the conversations
#[cfg(feature = "llm")]
pub fn save_conversations(conversations: &[ConversationSession]) -> std::io::Result<()> {
    let mut state = load_agent_state();
    state.conversations = conversations.to_vec();
    state.saved_at = chrono::Utc::now().timestamp_millis();
    save_agent_state(&state)
}

impl ChangeTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// Check if data has changed since last broadcast
    pub fn has_changed(&mut self, data_type: &str, data: &serde_json::Value) -> bool {
        let data_str = serde_json::to_string(data).unwrap_or_default();
        let current_hash = simple_hash(&data_str);

        let last_hash = self.last_hashes.get(data_type);
        if last_hash == Some(&current_hash) {
            return false;
        }

        self.last_hashes.insert(data_type.to_string(), current_hash);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_simple_hash() {
        let hash1 = simple_hash("test");
        let hash2 = simple_hash("test");
        let hash3 = simple_hash("different");

        assert_eq!(hash1, hash2);
        assert_ne!(hash1, hash3);
    }

    #[test]
    fn test_change_tracker() {
        let mut tracker = ChangeTracker::new();
        let data = serde_json::json!({"key": "value"});

        // First check should return true (changed)
        assert!(tracker.has_changed("test", &data));

        // Same data should return false
        assert!(!tracker.has_changed("test", &data));

        // Different data should return true
        let new_data = serde_json::json!({"key": "new_value"});
        assert!(tracker.has_changed("test", &new_data));
    }

    #[test]
    fn saves_at_once_all_succeed_and_stay_whole() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sync-data.json");
        std::thread::scope(|scope| {
            for n in 0..8 {
                let path = &path;
                scope.spawn(move || {
                    let content = format!("[{}]", vec![n.to_string(); 20_000].join(","));
                    for _ in 0..20 {
                        write_whole(path, &content).unwrap();
                    }
                });
            }
        });
        let saved: Vec<u32> = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert!(saved.len() == 20_000 && saved.iter().all(|n| *n == saved[0]));
    }

    #[test]
    fn stored_data_is_never_mistaken_for_a_first_run() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sync-data.json");
        assert!(matches!(read_stored(&path), Stored::Missing));

        fs::write(&path, "{}").unwrap();
        assert!(matches!(read_stored(&path), Stored::Loaded(_)));

        // Damaged (not even text): moved aside, contents kept.
        fs::write(&path, b"{\"notes\": \xff\xfe").unwrap();
        assert!(matches!(read_stored(&path), Stored::SetAside));
        assert!(!path.exists());
        let kept = fs::read_dir(dir.path()).unwrap().next().unwrap().unwrap().path();
        assert_eq!(fs::read(kept).unwrap(), b"{\"notes\": \xff\xfe");

        // There, but reading it fails (a folder stands in for an I/O error).
        fs::create_dir(&path).unwrap();
        assert!(matches!(read_stored(&path), Stored::Unreadable));
        assert!(path.exists());
    }
}
