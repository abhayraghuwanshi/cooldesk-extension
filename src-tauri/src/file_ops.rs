//! File operations for Browse's file / folder tabs (FileToolStrip): rename,
//! duplicate, copy / move to a folder, Move to Trash, reveal in the OS file
//! manager, new file / folder.
//!
//! Nothing here overwrites: a name that's taken is an error for rename and
//! move (the user picks another), and copies get a free "name copy" /
//! "name copy 2" like Finder. Deleting only ever goes to the Trash.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn path_string(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// A single file name: not empty, no separators, not `.` / `..`.
fn check_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Name can’t be empty".into());
    }
    if name == "." || name == ".." || name.contains('/') || (cfg!(windows) && name.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])) {
        return Err(format!("“{name}” isn’t a valid name"));
    }
    Ok(name)
}

fn existing(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    // symlink_metadata: a broken symlink is still something to rename / trash.
    fs::symlink_metadata(&p).map_err(|_| format!("{path} no longer exists"))?;
    Ok(p)
}

fn dest_dir(dir: &str) -> Result<PathBuf, String> {
    let d = PathBuf::from(dir);
    if !d.is_dir() {
        return Err(format!("{dir} isn’t a folder"));
    }
    Ok(d)
}

/// `stem` + `ext` split the way Finder does for copies ("a.tar.gz" keeps
/// ".gz"; folders and dotfiles have no extension).
fn split_name(name: &str, is_dir: bool) -> (&str, &str) {
    if is_dir {
        return (name, "");
    }
    match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    }
}

/// A name in `dir` that isn't taken: `name`, else "stem copy.ext",
/// "stem copy 2.ext", …  (`always_copy`: skip plain `name`, for duplicates.
/// `numbered`: "stem 2.ext", "stem 3.ext" instead — new files / folders.)
fn free_name(dir: &Path, name: &str, is_dir: bool, always_copy: bool, numbered: bool) -> PathBuf {
    if !always_copy {
        let p = dir.join(name);
        if fs::symlink_metadata(&p).is_err() {
            return p;
        }
    }
    let (stem, ext) = split_name(name, is_dir);
    for n in 1.. {
        let candidate = if numbered {
            if n == 1 { continue; }
            format!("{stem} {n}{ext}")
        } else if n == 1 {
            format!("{stem} copy{ext}")
        } else {
            format!("{stem} copy {n}{ext}")
        };
        let p = dir.join(candidate);
        if fs::symlink_metadata(&p).is_err() {
            return p;
        }
    }
    unreachable!()
}

/// Copy a file, symlink or folder tree.
fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(from)?;
    if meta.file_type().is_symlink() {
        let target = fs::read_link(from)?;
        #[cfg(unix)]
        return std::os::unix::fs::symlink(target, to);
        #[cfg(windows)]
        return if from.is_dir() { std::os::windows::fs::symlink_dir(target, to) } else { std::os::windows::fs::symlink_file(target, to) };
    }
    if meta.is_dir() {
        fs::create_dir(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            copy_tree(&entry.path(), &to.join(entry.file_name()))?;
        }
        fs::set_permissions(to, meta.permissions())?;
        Ok(())
    } else {
        fs::copy(from, to).map(|_| ())
    }
}

/// A copy failed halfway: don't leave a partial copy behind.
fn copy_or_clean(from: &Path, to: &Path) -> Result<(), String> {
    copy_tree(from, to).map_err(|e| {
        let _ = if to.is_dir() { fs::remove_dir_all(to) } else { fs::remove_file(to) };
        err(e)
    })
}

/// Moving or copying a folder into itself (or below itself) would never end.
fn check_not_inside(src: &Path, dir: &Path) -> Result<(), String> {
    let (Ok(src), Ok(dir)) = (src.canonicalize(), dir.canonicalize()) else { return Ok(()) };
    if src.is_dir() && dir.starts_with(&src) {
        return Err("Can’t put a folder inside itself".into());
    }
    Ok(())
}

/// Rename in place. Returns the new path.
#[tauri::command]
pub async fn file_rename(path: String, new_name: String) -> Result<String, String> {
    let src = existing(&path)?;
    let name = check_name(&new_name)?;
    let parent = src.parent().ok_or("Can’t rename this")?;
    let to = parent.join(name);
    if to == src {
        return Ok(path);
    }
    // Case-only rename ("readme" → "README") on a case-insensitive disk: the
    // "other" file is this one, so it isn't a clash.
    let same_file = to.canonicalize().ok() == src.canonicalize().ok();
    if !same_file && fs::symlink_metadata(&to).is_ok() {
        return Err(format!("There’s already a “{name}” here"));
    }
    fs::rename(&src, &to).map_err(err)?;
    Ok(path_string(&to))
}

/// A copy next to the original ("name copy"). Returns the copy's path.
#[tauri::command]
pub async fn file_duplicate(path: String) -> Result<String, String> {
    let src = existing(&path)?;
    let parent = src.parent().ok_or("Can’t duplicate this")?;
    let name = src.file_name().ok_or("Can’t duplicate this")?.to_string_lossy().into_owned();
    let to = free_name(parent, &name, src.is_dir(), true, false);
    copy_or_clean(&src, &to)?;
    Ok(path_string(&to))
}

/// Copy into `dest_dir` (a free name if it's taken). Returns the copy's path.
#[tauri::command]
pub async fn file_copy(path: String, dest_dir: String) -> Result<String, String> {
    let src = existing(&path)?;
    let dir = self::dest_dir(&dest_dir)?;
    check_not_inside(&src, &dir)?;
    let name = src.file_name().ok_or("Can’t copy this")?.to_string_lossy().into_owned();
    let to = free_name(&dir, &name, src.is_dir(), false, false);
    copy_or_clean(&src, &to)?;
    Ok(path_string(&to))
}

/// Move into `dest_dir`; never replaces something already there. Returns
/// the new path.
#[tauri::command]
pub async fn file_move(path: String, dest_dir: String) -> Result<String, String> {
    let src = existing(&path)?;
    let dir = self::dest_dir(&dest_dir)?;
    check_not_inside(&src, &dir)?;
    let name = src.file_name().ok_or("Can’t move this")?;
    let to = dir.join(name);
    if src.parent().and_then(|p| p.canonicalize().ok()) == dir.canonicalize().ok() {
        return Ok(path); // already there
    }
    if fs::symlink_metadata(&to).is_ok() {
        return Err(format!("{} already has a “{}”", path_string(&dir), name.to_string_lossy()));
    }
    match fs::rename(&src, &to) {
        Ok(()) => {}
        // Another disk: copy, then remove the original once the copy is whole.
        Err(_) => {
            copy_or_clean(&src, &to)?;
            let removed = if src.is_dir() && !src.is_symlink() { fs::remove_dir_all(&src) } else { fs::remove_file(&src) };
            removed.map_err(|e| format!("Copied, but couldn’t remove the original: {e}"))?;
        }
    }
    Ok(path_string(&to))
}

/// A new empty file or folder in `dir` ("untitled folder 2" if taken).
/// Returns its path.
#[tauri::command]
pub async fn file_create(dir: String, name: String, is_dir: bool) -> Result<String, String> {
    let dir = self::dest_dir(&dir)?;
    let name = check_name(&name)?;
    let to = free_name(&dir, name, is_dir, false, true);
    if is_dir {
        fs::create_dir(&to).map_err(err)?;
    } else {
        fs::OpenOptions::new().write(true).create_new(true).open(&to).map_err(err)?;
    }
    Ok(path_string(&to))
}

/// Move to the Trash / Recycle Bin (recoverable — never a hard delete).
#[tauri::command]
pub async fn file_trash(path: String) -> Result<(), String> {
    let src = existing(&path)?;
    trash(&src)
}

#[cfg(target_os = "macos")]
fn trash(p: &Path) -> Result<(), String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path_string(p)));
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, None)
        .map_err(|e| e.localizedDescription().to_string())
}

#[cfg(windows)]
fn trash(p: &Path) -> Result<(), String> {
    // VisualBasic's FileSystem is the simplest built-in route to the Recycle Bin.
    let kind = if p.is_dir() { "DeleteDirectory" } else { "DeleteFile" };
    let script = format!(
        "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::{kind}($env:CD_TRASH_PATH, 'OnlyErrorDialogs', 'SendToRecycleBin')"
    );
    let status = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .env("CD_TRASH_PATH", p)
        .status()
        .map_err(err)?;
    status.success().then_some(()).ok_or_else(|| "Couldn’t move it to the Recycle Bin".into())
}

#[cfg(not(any(target_os = "macos", windows)))]
fn trash(p: &Path) -> Result<(), String> {
    let status = std::process::Command::new("gio").arg("trash").arg(p).status().map_err(err)?;
    status.success().then_some(()).ok_or_else(|| "Couldn’t move it to the Trash".into())
}

/// Show it selected in Finder / Explorer (the folder itself on Linux).
#[tauri::command]
pub async fn file_reveal(path: String) -> Result<(), String> {
    let p = existing(&path)?;
    #[cfg(target_os = "macos")]
    std::process::Command::new("open").arg("-R").arg(&p).spawn().map_err(err)?;
    #[cfg(windows)]
    std::process::Command::new("explorer").arg(format!("/select,{}", path_string(&p))).spawn().map_err(err)?;
    #[cfg(not(any(target_os = "macos", windows)))]
    std::process::Command::new("xdg-open").arg(p.parent().unwrap_or(&p)).spawn().map_err(err)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("cd-fileops-{}-{}", std::process::id(), rand_suffix()));
        fs::create_dir_all(&d).unwrap();
        d
    }
    // Tests run in parallel and the clock only ticks in µs: a counter keeps dirs apart.
    fn rand_suffix() -> usize {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    }
    fn run<F: std::future::Future>(f: F) -> F::Output {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn duplicate_names_like_finder() {
        let d = tmp();
        let f = d.join("a.txt");
        fs::write(&f, "x").unwrap();
        let s = path_string(&f);
        assert!(run(file_duplicate(s.clone())).unwrap().ends_with("a copy.txt"));
        assert!(run(file_duplicate(s)).unwrap().ends_with("a copy 2.txt"));
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn rename_refuses_clash_and_bad_names() {
        let d = tmp();
        fs::write(d.join("a"), "").unwrap();
        fs::write(d.join("b"), "").unwrap();
        let a = path_string(&d.join("a"));
        assert!(run(file_rename(a.clone(), "b".into())).is_err());
        assert!(run(file_rename(a.clone(), "x/y".into())).is_err());
        assert!(run(file_rename(a.clone(), "  ".into())).is_err());
        assert!(run(file_rename(a, "c".into())).unwrap().ends_with("/c"));
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn move_and_copy_folders() {
        let d = tmp();
        let src = d.join("src");
        fs::create_dir_all(src.join("inner")).unwrap();
        fs::write(src.join("inner/f"), "hi").unwrap();
        let dest = d.join("dest");
        fs::create_dir(&dest).unwrap();
        // Into itself: refused.
        assert!(run(file_move(path_string(&src), path_string(&src.join("inner")))).is_err());
        let copied = run(file_copy(path_string(&src), path_string(&dest))).unwrap();
        assert_eq!(fs::read_to_string(Path::new(&copied).join("inner/f")).unwrap(), "hi");
        // A second copy into the same place gets a free name.
        assert!(run(file_copy(path_string(&src), path_string(&dest))).unwrap().ends_with("src copy"));
        // Moving onto an existing name: refused, nothing lost.
        assert!(run(file_move(path_string(&src), path_string(&dest))).is_err());
        assert!(src.exists());
        fs::rename(dest.join("src"), dest.join("other")).unwrap();
        fs::remove_dir_all(dest.join("src copy")).unwrap();
        let moved = run(file_move(path_string(&src), path_string(&dest))).unwrap();
        assert!(!src.exists() && Path::new(&moved).join("inner/f").exists());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn create_picks_a_free_name() {
        let d = tmp();
        let a = run(file_create(path_string(&d), "untitled folder".into(), true)).unwrap();
        let b = run(file_create(path_string(&d), "untitled folder".into(), true)).unwrap();
        assert!(a.ends_with("untitled folder") && b.ends_with("untitled folder 2"));
        fs::remove_dir_all(d).unwrap();
    }
}
