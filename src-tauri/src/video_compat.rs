// Videos the webview can't play, played anyway.
//
// WebKit (and AVFoundation, so QuickTime too) decodes AV1 only on a Mac with
// an AV1 hardware decoder, M3 and later, and can't open containers like MKV,
// AVI or WMV at all. When a video fails, the player streams it through ffmpeg
// instead (src/features/player/videoStream.js):
//   - `video_stream_open` starts ffmpeg at a time in the file, converting to
//     H.264/AAC as fragmented MP4 on a pipe; `video_stream_read` hands over
//     the next piece, which the player feeds to Media Source Extensions;
//     `video_stream_close` stops it. Nothing is written to disk. ffmpeg runs
//     only as far ahead as the player reads: when it stops reading (enough is
//     ready, or playback is paused) the pipe fills and ffmpeg waits. A seek
//     outside what's ready closes the stream and opens one there.
//   - `video_duration`: the length, for the player's timeline.
//   - `video_poster`: one frame as a small JPEG, for thumbnails (cached).
//   - `video_codec`: what the video track is ("av01", "avc1", "hvc1"…), read
//     from the file's MP4 boxes, so the player can say why it can't play.
// The ffmpeg is Kaze's own on macOS: a trimmed LGPL build with dav1d for AV1
// (scripts/build-ffmpeg.sh, bundled by tauri.macos.conf.json). Without it
// (a dev build that hasn't run the script) a Homebrew or MacPorts one works;
// with none at all the commands fail with "no-converter".

use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Once};
use std::time::{Duration, Instant, SystemTime};

use tauri::Manager;
use tokio::io::AsyncReadExt;
use tokio::process::{Child, ChildStdout, Command};
use tokio::sync::{Notify, Semaphore};
use tokio::task::JoinHandle;

const CACHE_DIR: &str = "video-playable";
/// Thumbnails only (about 15 KB each).
const CACHE_MAX: u64 = 200 * 1024 * 1024;
/// The most one read hands over, and how long it waits to fill up once it
/// has something.
const READ_MAX: usize = 512 * 1024;
const READ_FILL: Duration = Duration::from_millis(250);
/// A stream nobody has read for this long is stopped (its page went away).
const STREAM_IDLE: Duration = Duration::from_secs(300);

/// Thumbnail frames: a strip can ask for dozens at once.
static POSTERS: Semaphore = Semaphore::const_new(2);
static CLEANED: Once = Once::new();

/// ffmpeg, and whether it's Kaze's own. Tauri puts a bundled binary next to
/// the app's (Contents/MacOS, or target/… in a dev build). Otherwise look
/// where Homebrew and MacPorts install too: apps opened from the Dock get a
/// bare PATH.
fn find_ffmpeg() -> Option<(PathBuf, bool)> {
    let file = format!("ffmpeg{}", std::env::consts::EXE_SUFFIX);
    let bundled = std::env::current_exe().ok().and_then(|exe| Some(exe.parent()?.join(&file)));
    if let Some(p) = bundled.filter(|p| p.is_file()) {
        return Some((p, true));
    }
    let mut dirs: Vec<PathBuf> = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin"].iter().map(PathBuf::from).collect();
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    dirs.into_iter().map(|d| d.join(&file)).find(|p| p.is_file()).map(|p| (p, false))
}

/// The cache name for `src` as it is now: its path, size and modified time.
fn cache_key(src: &Path) -> Result<String, String> {
    let meta = std::fs::metadata(src).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Not a file".into());
    }
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (src, meta.len(), meta.modified().ok()).hash(&mut h);
    Ok(format!("{:016x}", h.finish()))
}

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join(CACHE_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    CLEANED.call_once(|| clean(&dir));
    Ok(dir)
}

/// Once a run: drop the playable copies kept before videos streamed, and
/// leftovers of interrupted thumbnails, then keep the thumbnails under
/// CACHE_MAX, oldest first.
fn clean(dir: &Path) {
    let Ok(read) = std::fs::read_dir(dir) else { return };
    let mut posters: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut freed = 0u64;
    for e in read.flatten() {
        let p = e.path();
        let Ok(m) = e.metadata() else { continue };
        let name = e.file_name().to_string_lossy().into_owned();
        if name.ends_with(".mp4") || name.contains(".part.") {
            if std::fs::remove_file(&p).is_ok() {
                freed += m.len();
            }
            continue;
        }
        posters.push((p, m.len(), m.modified().unwrap_or(SystemTime::UNIX_EPOCH)));
    }
    if freed > 0 {
        log::info!("[Video] removed {} MB of old playable copies", freed / 1_048_576);
    }
    let mut total: u64 = posters.iter().map(|f| f.1).sum();
    posters.sort_by_key(|f| f.2);
    for (p, len, _) in posters {
        if total <= CACHE_MAX {
            break;
        }
        if std::fs::remove_file(&p).is_ok() {
            total = total.saturating_sub(len);
        }
    }
}

fn ready(p: &Path) -> bool {
    p.metadata().map(|m| m.len() > 0).unwrap_or(false)
}

/// The source's length in seconds, from the summary `ffmpeg -i` prints (the
/// bundled build has no ffprobe).
async fn probe_duration(ffmpeg: &Path, src: &Path) -> Option<f64> {
    let out = Command::new(ffmpeg)
        .args(["-nostdin", "-hide_banner", "-i"])
        .arg(src)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output()
        .await
        .ok()?;
    parse_duration(&String::from_utf8_lossy(&out.stderr))
}

/// "  Duration: 00:01:02.50, start: 0.000000, …" → 62.5. None for "N/A".
fn parse_duration(summary: &str) -> Option<f64> {
    let stamp = summary.split("Duration: ").nth(1)?.split(',').next()?.trim();
    let mut secs = 0.0;
    for part in stamp.split(':') {
        secs = secs * 60.0 + part.parse::<f64>().ok()?;
    }
    (secs > 0.0).then_some(secs)
}

/// The length of `path` in seconds, for the streaming player's timeline.
#[tauri::command]
pub async fn video_duration(path: String) -> Option<f64> {
    let (ffmpeg, _) = find_ffmpeg()?;
    probe_duration(&ffmpeg, Path::new(&path)).await
}

// ── Streams ────────────────────────────────────────────────────────────────

/// One way to convert: VideoToolbox's H.264 encoder (else libx264), with or
/// without the sound.
#[derive(Clone, Copy, Debug)]
struct Attempt {
    hardware: bool,
    audio: bool,
}

/// The ways to try, in order, when ffmpeg fails before giving any output.
/// Kaze's ffmpeg has only VideoToolbox, which takes any picture: what fails
/// is sound it can't decode, so the video plays silent rather than not at
/// all. Someone else's may lack VideoToolbox (or not be on a Mac): libx264.
fn attempts(bundled: bool) -> Vec<Attempt> {
    let (hw, sw) = (|audio| Attempt { hardware: true, audio }, |audio| Attempt { hardware: false, audio });
    match (cfg!(target_os = "macos"), bundled) {
        (true, true) => vec![hw(true), hw(false)],
        (true, false) => vec![hw(true), sw(true), sw(false)],
        (false, _) => vec![sw(true), sw(false)],
    }
}

struct Stream {
    ffmpeg: PathBuf,
    src: PathBuf,
    start: f64,
    /// Ways still to try if this one fails before any output.
    next: Vec<Attempt>,
    child: Child,
    stdout: ChildStdout,
    errors: Option<JoinHandle<String>>,
    produced: bool,
}

#[derive(Clone)]
struct Entry {
    stream: Arc<tokio::sync::Mutex<Stream>>,
    /// Ends a read waiting on ffmpeg when the stream is closed.
    stop: Arc<Notify>,
    used: Arc<Mutex<Instant>>,
}

static STREAMS: Mutex<Option<HashMap<u64, Entry>>> = Mutex::new(None);
static NEXT_STREAM: AtomicU64 = AtomicU64::new(1);

/// ffmpeg converting `src` from `start` seconds to fragmented MP4 on stdout.
fn spawn(ffmpeg: &Path, src: &Path, start: f64, how: Attempt) -> Result<(Child, ChildStdout, JoinHandle<String>), String> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-nostdin", "-hide_banner", "-v", "error"]);
    if start > 0.0 {
        // Before -i: jump near the time, then decode just the last stretch
        // up to it. The output starts at 0; the player places it at `start`.
        cmd.args(["-ss", &format!("{start:.3}")]);
    }
    cmd.arg("-i").arg(src);
    // V, not v: the first real video track, never a cover picture.
    cmd.args(["-map", "0:V:0"]);
    if how.audio {
        cmd.args(["-map", "0:a:0?"]);
    }
    cmd.args(["-sn", "-dn"]);
    // H.264 wants even dimensions and 8-bit 4:2:0.
    cmd.args(["-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p"]);
    if how.hardware {
        cmd.args(["-c:v", "h264_videotoolbox", "-b:v", "5M", "-allow_sw", "1"]);
    } else {
        cmd.args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "21"]);
    }
    // A keyframe every 2 seconds, each starting a fragment the player can use.
    cmd.args(["-force_key_frames", "expr:gte(t,n_forced*2)"]);
    if how.audio {
        cmd.args(["-c:a", "aac", "-b:a", "160k", "-ac", "2"]);
    } else {
        cmd.arg("-an");
    }
    cmd.args(["-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"]);
    cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    cmd.kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start ffmpeg: {e}"))?;
    let stdout = child.stdout.take().ok_or("ffmpeg has no output")?;
    let mut stderr = child.stderr.take();
    let errors = tokio::spawn(async move {
        let mut s = String::new();
        if let Some(e) = stderr.as_mut() {
            let _ = e.read_to_string(&mut s).await;
        }
        s
    });
    Ok((child, stdout, errors))
}

fn last_line(errors: &str) -> String {
    errors.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("ffmpeg failed").trim().to_string()
}

/// The next piece of output: up to READ_MAX bytes, whatever arrived within
/// READ_FILL of the first. Empty at the end of the file.
async fn read_chunk(s: &mut Stream) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut deadline = None;
    loop {
        let room = buf.len().min(READ_MAX - out.len());
        // read is cancel safe: a timed-out read has taken nothing.
        let read = match deadline {
            None => s.stdout.read(&mut buf[..room]).await,
            Some(at) => match tokio::time::timeout_at(at, s.stdout.read(&mut buf[..room])).await {
                Ok(read) => read,
                Err(_) => break,
            },
        };
        let n = read.map_err(|e| e.to_string())?;
        if n > 0 {
            s.produced = true;
            out.extend_from_slice(&buf[..n]);
            if out.len() >= READ_MAX {
                break;
            }
            deadline.get_or_insert_with(|| tokio::time::Instant::now() + READ_FILL);
            continue;
        }
        if !out.is_empty() {
            break; // hand this over; the next read meets the end
        }
        let status = s.child.wait().await.map_err(|e| e.to_string())?;
        let errors = match s.errors.take() {
            Some(task) => task.await.unwrap_or_default(),
            None => String::new(),
        };
        if status.success() {
            return Ok(Vec::new());
        }
        if s.produced {
            // Broken partway (a damaged file): play what there was.
            log::warn!("[Video] stream of {} stopped early: {}", s.src.display(), last_line(&errors));
            return Ok(Vec::new());
        }
        if s.next.is_empty() {
            return Err(last_line(&errors));
        }
        let how = s.next.remove(0);
        log::warn!("[Video] couldn't stream {}: {}; trying {how:?}", s.src.display(), last_line(&errors));
        let (child, stdout, errors) = spawn(&s.ffmpeg, &s.src, s.start, how)?;
        (s.child, s.stdout, s.errors) = (child, stdout, Some(errors));
    }
    Ok(out)
}

/// Stop streams nobody has read for STREAM_IDLE (their page went away).
fn reap_idle() {
    let mut streams = STREAMS.lock().unwrap();
    let Some(map) = streams.as_mut() else { return };
    map.retain(|id, e| {
        let idle = e.used.lock().unwrap().elapsed() > STREAM_IDLE;
        if idle {
            log::info!("[Video] stopping stream {id}: unused");
            e.stop.notify_one();
        }
        !idle
    });
}

/// Start streaming `path` from `start` seconds; the id is for reading and closing.
#[tauri::command]
pub async fn video_stream_open(app: tauri::AppHandle, path: String, start: f64) -> Result<u64, String> {
    // The first use this run also clears the copies older versions kept.
    let _ = cache_dir(&app);
    open_stream(path, start).await
}

async fn open_stream(path: String, start: f64) -> Result<u64, String> {
    let src = PathBuf::from(&path);
    if !src.is_file() {
        return Err("Not a file".into());
    }
    let (ffmpeg, bundled) = find_ffmpeg().ok_or_else(|| "no-converter".to_string())?;
    reap_idle();
    let start = if start.is_finite() { start.max(0.0) } else { 0.0 };
    let mut next = attempts(bundled);
    let first = next.remove(0);
    let (child, stdout, errors) = spawn(&ffmpeg, &src, start, first)?;
    log::info!("[Video] streaming {path} from {start:.1}s with {}", ffmpeg.display());
    let stream = Stream { ffmpeg, src, start, next, child, stdout, errors: Some(errors), produced: false };
    let entry = Entry { stream: Arc::new(tokio::sync::Mutex::new(stream)), stop: Arc::new(Notify::new()), used: Arc::new(Mutex::new(Instant::now())) };
    let id = NEXT_STREAM.fetch_add(1, Ordering::Relaxed);
    STREAMS.lock().unwrap().get_or_insert_with(Default::default).insert(id, entry);
    Ok(id)
}

/// The next piece of stream `id` as raw bytes (an ArrayBuffer in JS); empty
/// at the end. "unknown stream" once it's closed or was stopped for idling.
#[tauri::command]
pub async fn video_stream_read(id: u64) -> Result<tauri::ipc::Response, String> {
    read_stream(id).await.map(tauri::ipc::Response::new)
}

async fn read_stream(id: u64) -> Result<Vec<u8>, String> {
    let entry = STREAMS.lock().unwrap().as_ref().and_then(|m| m.get(&id).cloned()).ok_or_else(|| "unknown stream".to_string())?;
    *entry.used.lock().unwrap() = Instant::now();
    let bytes = tokio::select! {
        bytes = async { read_chunk(&mut *entry.stream.lock().await).await } => bytes?,
        _ = entry.stop.notified() => return Err("unknown stream".into()),
    };
    *entry.used.lock().unwrap() = Instant::now();
    Ok(bytes)
}

/// Stop stream `id` (the player moved on, or seeks elsewhere).
#[tauri::command]
pub async fn video_stream_close(id: u64) {
    let entry = STREAMS.lock().unwrap().as_mut().and_then(|m| m.remove(&id));
    if let Some(entry) = entry {
        entry.stop.notify_one();
    }
}

/// One frame of `path` as a small JPEG, for a thumbnail (cached).
#[tauri::command]
pub async fn video_poster(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let src = PathBuf::from(&path);
    let key = cache_key(&src)?;
    let dir = cache_dir(&app)?;
    let out = dir.join(format!("{key}.poster.jpg"));
    if ready(&out) {
        return Ok(out.to_string_lossy().into_owned());
    }
    let (ffmpeg, _) = find_ffmpeg().ok_or_else(|| "no-converter".to_string())?;
    let _slot = POSTERS.acquire().await.map_err(|e| e.to_string())?;
    if ready(&out) {
        return Ok(out.to_string_lossy().into_owned());
    }
    let tmp = dir.join(format!("{key}.part.poster.jpg"));
    let status = Command::new(ffmpeg)
        .args(["-nostdin", "-hide_banner", "-v", "error", "-y", "-i"])
        .arg(&src)
        // -ss after -i: decode from the start and skip 0.1s. Before -i it
        // jumps to a keyframe instead, and in a file without an index
        // (camcorder .mts) can land past the only one and get no frame.
        .args(["-ss", "0.1", "-frames:v", "1", "-map", "0:V:0", "-an"])
        // JPEG needs full-range colour; camera files are often limited range.
        .args(["-vf", "scale=320:-2:out_range=full,format=yuv420p", "-q:v", "4", "-update", "1", "-f", "image2"])
        .arg(&tmp)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .status()
        .await
        .map_err(|e| e.to_string())?;
    if status.success() && ready(&tmp) {
        std::fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
        Ok(out.to_string_lossy().into_owned())
    } else {
        let _ = std::fs::remove_file(&tmp);
        Err("Couldn't read a frame".into())
    }
}

/// The video track's codec as its MP4 sample entry ("av01", "avc1", "hvc1",
/// "vp09"…), or None (not MP4/MOV, or no video track).
#[tauri::command]
pub fn video_codec(path: String) -> Option<String> {
    mp4_video_codec(Path::new(&path))
}

/// The next box in `start..end`: (type, content start, box end).
fn next_box(f: &mut std::fs::File, start: u64, end: u64) -> Option<([u8; 4], u64, u64)> {
    if start + 8 > end {
        return None;
    }
    f.seek(SeekFrom::Start(start)).ok()?;
    let mut head = [0u8; 8];
    f.read_exact(&mut head).ok()?;
    let size32 = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as u64;
    let kind = [head[4], head[5], head[6], head[7]];
    let (size, header) = match size32 {
        0 => (end - start, 8),
        1 => {
            let mut big = [0u8; 8];
            f.read_exact(&mut big).ok()?;
            (u64::from_be_bytes(big), 16)
        }
        n => (n, 8),
    };
    if size < header || start + size > end {
        return None;
    }
    Some((kind, start + header, start + size))
}

/// The first box of `kind` directly inside `start..end`: (content start, end).
fn child(f: &mut std::fs::File, start: u64, end: u64, kind: &[u8; 4]) -> Option<(u64, u64)> {
    let mut pos = start;
    while let Some((k, content, stop)) = next_box(f, pos, end) {
        if &k == kind {
            return Some((content, stop));
        }
        pos = stop;
    }
    None
}

fn read4(f: &mut std::fs::File, at: u64) -> Option<[u8; 4]> {
    f.seek(SeekFrom::Start(at)).ok()?;
    let mut b = [0u8; 4];
    f.read_exact(&mut b).ok()?;
    Some(b)
}

fn mp4_video_codec(path: &Path) -> Option<String> {
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let (moov, moov_end) = child(&mut f, 0, len, b"moov")?;
    let mut pos = moov;
    while let Some((kind, content, stop)) = next_box(&mut f, pos, moov_end) {
        pos = stop;
        if &kind != b"trak" {
            continue;
        }
        let Some((mdia, mdia_end)) = child(&mut f, content, stop, b"mdia") else { continue };
        // hdlr: version/flags (4), pre_defined (4), then the handler type.
        let Some((hdlr, _)) = child(&mut f, mdia, mdia_end, b"hdlr") else { continue };
        if read4(&mut f, hdlr + 8)? != *b"vide" {
            continue;
        }
        let (minf, minf_end) = child(&mut f, mdia, mdia_end, b"minf")?;
        let (stbl, stbl_end) = child(&mut f, minf, minf_end, b"stbl")?;
        let (stsd, _) = child(&mut f, stbl, stbl_end, b"stsd")?;
        // stsd: version/flags (4), entry count (4), then the first entry's size (4) and type.
        let entry = read4(&mut f, stsd + 12)?;
        return Some(String::from_utf8_lossy(&entry).trim().to_string());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_duration_ffmpeg_prints() {
        let summary = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mp4':\n  Duration: 00:00:48.93, start: 0.000000, bitrate: 1093 kb/s\n";
        assert_eq!(parse_duration(summary), Some(48.93));
        assert_eq!(parse_duration("  Duration: 01:02:03.50, start: 1.4"), Some(3723.5));
        assert_eq!(parse_duration("  Duration: N/A, start: 0.000000"), None);
        assert_eq!(parse_duration("no such file"), None);
    }

    /// Streams a small MKV from the start and from 3s with whatever ffmpeg
    /// this machine has (skipped without one that can make the sample).
    #[tokio::test]
    async fn streams_fragmented_mp4_from_a_start_time() {
        let Some((ffmpeg, _)) = find_ffmpeg() else { return };
        let dir = std::env::temp_dir().join(format!("kaze-video-stream-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("clip.mkv");
        let made = Command::new(&ffmpeg)
            .args(["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=6"])
            .args(["-f", "lavfi", "-i", "sine=duration=6", "-c:v", "mpeg4", "-c:a", "mp2"])
            .arg(&src)
            .status()
            .await;
        if !made.map(|s| s.success()).unwrap_or(false) {
            return;
        }
        let path = src.to_string_lossy().into_owned();
        assert!(probe_duration(&ffmpeg, &src).await.is_some_and(|d| (d - 6.0).abs() < 0.2));
        for start in [0.0, 3.0] {
            let id = open_stream(path.clone(), start).await.unwrap();
            let mut bytes = Vec::new();
            loop {
                let chunk = read_stream(id).await.unwrap();
                if chunk.is_empty() {
                    break;
                }
                assert!(chunk.len() <= READ_MAX);
                bytes.extend(chunk);
            }
            assert_eq!(&bytes[4..8], b"ftyp", "from {start}s");
            let has = |kind: &[u8]| bytes.windows(4).any(|w| w == kind);
            assert!(has(b"moov") && has(b"moof") && has(b"avcC") && has(b"mp4a"), "from {start}s");
            video_stream_close(id).await;
        }
        // A closed stream is gone, even mid-file.
        let id = open_stream(path, 0.0).await.unwrap();
        assert!(!read_stream(id).await.unwrap().is_empty());
        video_stream_close(id).await;
        assert_eq!(read_stream(id).await.unwrap_err(), "unknown stream");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cleaning_drops_old_copies_and_leftovers_but_keeps_thumbnails() {
        let dir = std::env::temp_dir().join(format!("kaze-video-clean-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["0a1b.mp4", "0a1b.part.mp4", "2c3d.part.poster.jpg", "2c3d.poster.jpg"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        clean(&dir);
        let mut left: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["2c3d.poster.jpg"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
