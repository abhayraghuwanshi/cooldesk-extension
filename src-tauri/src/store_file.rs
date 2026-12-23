//! Reading the small JSON files the app rewrites whole (the Shelf's and
//! clipboard's indexes, page highlights). Reading one as empty when it only
//! couldn't be read loses everything in it: the next change saves the empty
//! version over it. So a failed read is an error, never an empty file.

use serde::de::DeserializeOwned;
use std::io::ErrorKind;
use std::path::Path;
use std::time::Duration;

pub(crate) enum Stored<T> {
    /// No file yet.
    Missing,
    Loaded(T),
    /// Damaged. The file was moved aside (`.<name>.damaged-<ms>`), so saving
    /// a new one loses nothing.
    SetAside,
}

impl<T: Default> Stored<T> {
    pub(crate) fn or_empty(self) -> T {
        match self {
            Stored::Loaded(value) => value,
            Stored::Missing | Stored::SetAside => T::default(),
        }
    }
}

/// Read `path`. Err: it's there but can't be read (or moved aside) now, and
/// must not be written over.
pub(crate) fn read_json<T: DeserializeOwned>(path: &Path) -> Result<Stored<T>, String> {
    const TRIES: u32 = 3;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut tried = 0;
    let bytes = loop {
        tried += 1;
        match std::fs::read(path) {
            Ok(bytes) => break bytes,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Stored::Missing),
            Err(e) if tried == TRIES => {
                log::warn!("[Store] can't read {name}, leaving it as it is: {e}");
                return Err(format!("Couldn't read {name}: {e}"));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(50)),
        }
    };
    match serde_json::from_slice(&bytes) {
        Ok(value) => Ok(Stored::Loaded(value)),
        Err(e) => {
            let aside = path.with_file_name(format!(".{name}.damaged-{}", chrono::Utc::now().timestamp_millis()));
            log::warn!("[Store] {name} is damaged ({e}), moving it to {}", aside.display());
            std::fs::rename(path, &aside).map_err(|e| format!("{name} is damaged and couldn't be moved aside: {e}"))?;
            Ok(Stored::SetAside)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_read_is_never_an_empty_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("index.json");
        assert!(matches!(read_json::<Vec<u32>>(&path), Ok(Stored::Missing)));

        std::fs::write(&path, "[1,2]").unwrap();
        assert_eq!(read_json::<Vec<u32>>(&path).unwrap().or_empty(), vec![1, 2]);

        // Damaged: moved aside with its contents.
        std::fs::write(&path, "[1,2").unwrap();
        assert!(matches!(read_json::<Vec<u32>>(&path), Ok(Stored::SetAside)));
        assert!(!path.exists());
        let kept = std::fs::read_dir(dir.path()).unwrap().next().unwrap().unwrap().path();
        assert_eq!(std::fs::read_to_string(kept).unwrap(), "[1,2");

        // There, but unreadable (a folder stands in for an I/O error).
        std::fs::create_dir(&path).unwrap();
        assert!(read_json::<Vec<u32>>(&path).is_err());
        assert!(path.exists());
    }
}
