//! Built-in terminal: a real login shell in a pseudo-terminal per Browse
//! terminal tab. The frontend (xterm.js, `features/terminal/`) draws it;
//! here we spawn the shell, pipe keystrokes in and stream output back.
//!
//! Output goes over a Tauri `Channel` in base64 chunks of at most
//! OUTPUT_CHUNK bytes, each with an offset into the PTY stream. The page can
//! recover missing bytes from the log and xterm decodes UTF-8 across chunks.
//! When the shell exits the same channel gets `{ "exit": code }`.
//!
//! A shell outlives a reload of the page that opened it: the page asks for it
//! back (`terminal_open` with `attach`), gets the log replayed and takes over
//! its output; one nobody asks for within RELOAD_GRACE is ended.
//!
//! Only CoolDesk's own UI may drive a shell: `guard_remote_webviews` already
//! rejects every app command from web content, and each command here also
//! checks the caller is one of CoolDesk's own windows — the main window
//! (Browse tabs), the sidebar and bar windows (the docked shell card; they
//! became separate windows in 2.0.19) or the spotlight (`/shell`).

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};
use zeroize::Zeroizing;

/// Feed a shell's input from a thread of its own. A write to a pty waits
/// while the program isn't reading and its input buffer is full (a big paste
/// into a busy program): on the main thread, holding the sessions lock, that
/// froze the whole app. Input keeps its order. The thread ends when the
/// session is dropped, or when the pty is gone (sends then fail).
fn spawn_writer(id: &str, mut writer: Box<dyn Write + Send>) -> std::io::Result<Sender<Vec<u8>>> {
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    std::thread::Builder::new()
        .name(format!("terminal-write-{id}"))
        .spawn(move || {
            while let Ok(data) = rx.recv() {
                if writer.write_all(&data).and_then(|_| writer.flush()).is_err() {
                    break;
                }
            }
        })?;
    Ok(tx)
}

struct Session {
    /// Its input, written by spawn_writer's thread.
    input: Sender<Vec<u8>>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
    /// The folder it started in (its current one is asked of the OS).
    cwd: Option<String>,
    /// The last of its output, for agents the user lets read it (`shared`).
    log: Arc<Mutex<OutputLog>>,
    /// "Share with agents" (the shell's toolbar): MCP's terminal_output may
    /// read this shell. Off for every new shell; never saved.
    shared: bool,
    /// Values put into its environment (workspace keys, the Kaze browser
    /// key), blanked out of anything an agent reads.
    secrets: Vec<(String, Zeroizing<String>)>,
    /// Where its output goes: the tab's channel. Swapped when a reloaded
    /// page reattaches (terminal_open with attach); None while no page
    /// listens, and the shell keeps running and its output is still logged.
    output: Arc<Mutex<Option<Channel<InvokeResponseBody>>>>,
    /// Its page reloaded at this moment and hasn't asked for it back yet.
    detached: Option<Instant>,
}

/// How long a shell waits for its reloaded page to ask for it back.
const RELOAD_GRACE: std::time::Duration = std::time::Duration::from_secs(60);

/// The tab a shell id belongs to: the page numbers each restart of a tab's
/// shell (`<tab>-<n>`), and a reloaded page starts counting again.
fn tab_of(id: &str) -> &str {
    match id.rsplit_once('-') {
        Some((tab, n)) if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => tab,
        _ => id,
    }
}

/// A page of one of CoolDesk's windows started loading (a reload, or HMR's
/// full reload in a dev build): its shells keep running, waiting for it to
/// ask for them back. Those still unclaimed after RELOAD_GRACE are ended,
/// like the shells of a closed tab.
pub fn page_loading(label: &str) {
    let prefix = format!("{label}:");
    let now = Instant::now();
    let mut marked = false;
    if let Ok(mut map) = sessions().lock() {
        for (key, s) in map.iter_mut() {
            if key.starts_with(&prefix) {
                s.detached = Some(now);
                // Under the log's lock, so no output is mid-send.
                let _log = s.log.lock();
                *s.output.lock().unwrap() = None;
                marked = true;
            }
        }
    }
    if !marked {
        return;
    }
    let _ = std::thread::Builder::new().name("terminal-reload-grace".into()).spawn(move || {
        std::thread::sleep(RELOAD_GRACE);
        let Ok(mut map) = sessions().lock() else { return };
        let gone: Vec<String> = map
            .iter()
            .filter(|(key, s)| key.starts_with(&prefix) && s.detached == Some(now))
            .map(|(key, _)| key.clone())
            .collect();
        for key in gone {
            if let Some(mut s) = map.remove(&key) {
                log::info!("[Terminal] {key}: no page asked for it after a reload, ending it");
                let _ = s.killer.kill();
            }
        }
    });
}

/// What terminal_open did: started a shell, or handed back a running one
/// (and whether that one is shared with agents, for its toolbar).
#[derive(serde::Serialize, Default)]
pub struct Opened {
    attached: bool,
    shared: bool,
    replay: Option<OutputSnapshot>,
}

#[derive(serde::Serialize)]
pub struct OutputSnapshot {
    offset: u64,
    data: String,
    reset: bool,
}

/// Hand a reloaded page its tab's shell: the one under `id`, or a restart of
/// it under an earlier number, which is filed under `id` from now on. Take
/// the replay snapshot and replace the live channel under the same lock.
fn reattach(id: &str, cols: u16, rows: u16, output: &Channel<InvokeResponseBody>) -> Option<Opened> {
    let mut map = sessions().lock().unwrap();
    let key = if map.contains_key(id) {
        id.to_string()
    } else {
        // One waiting for its page first (there's one shell per tab).
        let tab = tab_of(id);
        let mut same_tab: Vec<(&String, &Session)> = map.iter().filter(|(k, _)| tab_of(k) == tab).collect();
        same_tab.sort_by_key(|(_, s)| s.detached.is_none());
        match same_tab.first() {
            Some((k, _)) => (*k).clone(),
            None => return None,
        }
    };
    let mut session = map.remove(&key)?;
    session.detached = None;
    let replay = {
        let log = session.log.lock().unwrap();
        let replay = log.snapshot();
        *session.output.lock().unwrap() = Some(output.clone());
        replay
    };
    // The page's size now; a full-screen program redraws for it.
    let _ = session.master.resize(size(cols, rows));
    log::info!("[Terminal] {key}: reattached to its reloaded page as {id}");
    let opened = Opened { attached: true, shared: session.shared, replay: Some(replay) };
    map.insert(id.to_string(), session);
    Some(opened)
}

/// A shell's recent output, raw (escapes and all), and when it last printed.
#[derive(Default)]
struct OutputLog {
    bytes: VecDeque<u8>,
    /// Total PTY bytes, including the ones that have fallen out of the log.
    offset: u64,
    last: Option<Instant>,
    /// Bytes have been dropped off the front (past LOG_CAP).
    truncated: bool,
    /// Terminal modes a program switched on (DECSET), so a reattached page
    /// is put back in them: the alternate screen, mouse, bracketed paste…
    modes: Vec<(u16, bool)>,
}

/// About a few thousand lines of a dev server's log.
const LOG_CAP: usize = 256 * 1024;

/// Most output bytes in one message to the page: the base64 and its offset
/// stay under the 8 KiB up to which Tauri hands a message straight to the page.
const OUTPUT_CHUNK: usize = 6000;
/// Most output `gather` holds back for one batch.
const OUTPUT_BATCH: usize = 64 * 1024;
/// A read this long probably wasn't the last of a burst: a macOS pty hands
/// over at most 1 KiB per read.
const FULL_READ: usize = 1024;
/// How long `gather` waits for the next read of a burst.
const BURST_WAIT: Duration = Duration::from_millis(3);

/// Send output to the page as base64 chunks of at most OUTPUT_CHUNK bytes.
///
/// Not as raw bytes: Tauri hands a raw message of 1 KiB or more (every full
/// macOS pty read, so most of a TUI's screen) to the page through a second
/// request the page has to fetch, and it delivers a channel's messages in
/// order. One of those fetches failing left every later message waiting
/// behind it for good: opencode started, answered its first (small)
/// terminal queries, and its screen never came; only a reload, with a new
/// channel, got output going again. JSON under 8 KiB is evaluated in the
/// page directly, with no second request.
fn send_output(ch: &Channel<InvokeResponseBody>, mut offset: u64, bytes: &[u8]) -> tauri::Result<()> {
    for piece in bytes.chunks(OUTPUT_CHUNK) {
        let data = encode_output(piece);
        ch.send(InvokeResponseBody::Json(format!("{{\"offset\":{offset},\"data\":\"{data}\"}}")))?;
        offset += piece.len() as u64;
    }
    Ok(())
}

fn encode_output(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// The rest of a burst that's still arriving, added to `batch`. A TUI's
/// frame comes as dozens of reads, and each message to the page is a trip
/// through the main thread: take whatever has been read already, and while
/// reads keep coming back full, wait a moment for the next. A keystroke's
/// echo (one short read) goes out at once.
fn gather(chunks: &Receiver<Vec<u8>>, batch: &mut Vec<u8>) {
    let mut last = batch.len();
    while batch.len() < OUTPUT_BATCH {
        let next = if last >= FULL_READ { chunks.recv_timeout(BURST_WAIT).ok() } else { chunks.try_recv().ok() };
        let Some(more) = next else { break };
        last = more.len();
        batch.extend_from_slice(&more);
    }
}

/// The private modes worth restoring on reattach: cursor keys, cursor shown,
/// alternate screen, mouse reporting and its encodings, focus events,
/// bracketed paste.
const TRACKED_MODES: &[u16] = &[1, 25, 1049, 1000, 1002, 1003, 1004, 1006, 1015, 2004];

impl OutputLog {
    fn new() -> Self {
        OutputLog { last: Some(Instant::now()), ..Default::default() }
    }

    fn push(&mut self, chunk: &[u8]) {
        self.track_modes(chunk);
        self.offset += chunk.len() as u64;
        self.bytes.extend(chunk);
        let over = self.bytes.len().saturating_sub(LOG_CAP);
        if over > 0 {
            self.bytes.drain(..over);
            self.truncated = true;
        }
        self.last = Some(Instant::now());
    }

    fn snapshot(&self) -> OutputSnapshot {
        OutputSnapshot { offset: self.offset, data: encode_output(&self.replay()), reset: true }
    }

    fn since(&self, offset: u64) -> Option<OutputSnapshot> {
        if offset == self.offset {
            return None;
        }
        let start = self.offset - self.bytes.len() as u64;
        if !(start..self.offset).contains(&offset) {
            return Some(self.snapshot());
        }
        let data: Vec<u8> = self.bytes.range((offset - start) as usize..).copied().collect();
        Some(OutputSnapshot { offset: self.offset, data: encode_output(&data), reset: false })
    }

    fn idle_ms(&self) -> u64 {
        self.last.map(|t| t.elapsed().as_millis() as u64).unwrap_or(0)
    }

    fn mode(&self, n: u16) -> Option<bool> {
        self.modes.iter().find(|(m, _)| *m == n).map(|(_, on)| *on)
    }

    fn set_mode(&mut self, n: u16, on: bool) {
        match self.modes.iter_mut().find(|(m, _)| *m == n) {
            Some(entry) => entry.1 = on,
            None => self.modes.push((n, on)),
        }
    }

    /// `ESC [ ? n ; m h|l` sets or resets modes; `ESC c` resets them all.
    /// (One split across two reads is missed: rare, and only cosmetic.)
    fn track_modes(&mut self, chunk: &[u8]) {
        let mut i = 0;
        while i + 1 < chunk.len() {
            if chunk[i] != 0x1b {
                i += 1;
                continue;
            }
            if chunk[i + 1] == b'c' {
                self.modes.clear();
                i += 2;
                continue;
            }
            if i + 2 >= chunk.len() || chunk[i + 1] != b'[' || chunk[i + 2] != b'?' {
                i += 1;
                continue;
            }
            let mut j = i + 3;
            while j < chunk.len() && (chunk[j].is_ascii_digit() || chunk[j] == b';') {
                j += 1;
            }
            if j < chunk.len() && (chunk[j] == b'h' || chunk[j] == b'l') {
                let on = chunk[j] == b'h';
                for part in chunk[i + 3..j].split(|b| *b == b';') {
                    let n = std::str::from_utf8(part).ok().and_then(|p| p.parse::<u16>().ok());
                    // 47 and 1047 are older spellings of the alternate screen.
                    let n = match n {
                        Some(47 | 1047) => Some(1049),
                        other => other,
                    };
                    if let Some(n) = n.filter(|n| TRACKED_MODES.contains(n)) {
                        self.set_mode(n, on);
                    }
                }
            }
            i = j.max(i + 1);
        }
    }

    /// What a reattached page writes to rebuild the screen: the log (from a
    /// line start, if its front was cut mid-sequence), entered in the
    /// alternate screen first when a full-screen program is up, then the
    /// modes left on.
    fn replay(&self) -> Vec<u8> {
        let bytes: Vec<u8> = self.bytes.iter().copied().collect();
        let start = if self.truncated { bytes.iter().position(|b| *b == b'\n').map_or(0, |i| i + 1) } else { 0 };
        let mut body = &bytes[start..];
        let mut out = Vec::with_capacity(body.len() + 64);
        if self.mode(1049) == Some(true) {
            const ALT: &[u8] = b"\x1b[?1049h";
            match body.windows(ALT.len()).rposition(|w| w == ALT) {
                Some(at) => body = &body[at..],
                None => out.extend_from_slice(ALT),
            }
        }
        out.extend_from_slice(body);
        for (n, on) in &self.modes {
            if *n != 1049 && *n != 25 && *on {
                out.extend_from_slice(format!("\x1b[?{n}h").as_bytes());
            }
        }
        if self.mode(25) == Some(false) {
            out.extend_from_slice(b"\x1b[?25l");
        }
        out
    }
}

fn sessions() -> &'static Mutex<HashMap<String, Session>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Windows allowed to run a shell: all load CoolDesk's own bundled pages
/// (surfaces.rs `panel_label` for sidebar/bar).
const TERMINAL_WINDOWS: &[&str] = &["main", "sidebar", "bar", "spotlight"];

fn require_main(webview: &tauri::Webview) -> Result<(), String> {
    if TERMINAL_WINDOWS.contains(&webview.label()) || crate::is_app_window(webview.label()) {
        Ok(())
    } else {
        Err("Terminal is only available in CoolDesk's own windows".into())
    }
}

/// Session key: the page's terminal id, scoped to the webview that owns it.
/// Ids are only unique within one page (the Browse drawer is always
/// `drawer-<n>`), so with several app windows open ("New Window") an unscoped
/// id let one window's drawer replace — and kill — another window's shell.
fn scoped(webview: &tauri::Webview, id: &str) -> String {
    format!("{}:{id}", webview.label())
}

/// A window closed: end the shells its page started.
pub fn close_window(label: &str) {
    let prefix = format!("{label}:");
    if let Ok(mut map) = sessions().lock() {
        let gone: Vec<String> = map.keys().filter(|k| k.starts_with(&prefix)).cloned().collect();
        for k in gone {
            if let Some(mut s) = map.remove(&k) {
                let _ = s.killer.kill();
            }
        }
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.max(2), cols: cols.max(2), pixel_width: 0, pixel_height: 0 }
}

/// The user's shell, started as a login shell so PATH, aliases and the
/// prompt match their own terminal (an app opened from Finder doesn't get
/// the shell profile's environment otherwise).
/// zsh startup files that load the user's own (same order, same ZDOTDIR
/// they'd normally see) and then, only if the prompt is still macOS's
/// stock `user@host dir %`, shorten it to `dir %` — the user@host part ate
/// half a narrow panel. A prompt the user set themselves is left alone —
/// except in a compact shell (the docked sidebar's, a few dozen columns
/// wide), which always gets a bare `>` (`#` as root): a themed prompt's path and git
/// segments wrapped every line there, and even one long folder name took a
/// third of it. The folder goes in the terminal title instead, which the
/// panel's bar shows. It's re-applied before each prompt so themes that
/// rebuild PROMPT in their own precmd (p10k, …) don't win.
/// (The same wrapper trick VS Code's terminal uses.)
const ZSH_FORWARD: &str = r#"if [[ -f "$COOLDESK_USER_ZDOTDIR/FILE" ]]; then
  COOLDESK_ZDOTDIR=$ZDOTDIR
  ZDOTDIR=$COOLDESK_USER_ZDOTDIR
  . "$COOLDESK_USER_ZDOTDIR/FILE"
  COOLDESK_USER_ZDOTDIR=$ZDOTDIR
  ZDOTDIR=$COOLDESK_ZDOTDIR
fi
"#;
const ZSH_RC_TAIL: &str = r#"[[ "$PROMPT" == '%n@%m %1~ %# ' ]] && PROMPT='%1~ %# '
if [[ -n "$COOLDESK_COMPACT_PROMPT" ]]; then
  # BSD ls colors its terminal output with CLICOLOR, without an alias or
  # changes to the actual file names, columns, or piped output.
  if [[ "$OSTYPE" == darwin* && ! -v CLICOLOR && ! -v NO_COLOR ]]; then
    export CLICOLOR=1
    export LSCOLORS="${LSCOLORS-Exfxbxdxcxegedabagacad}"
  fi
  _cooldesk_mark_command() {
    _cooldesk_command_ran=1
    if [[ "$PWD" != *[[:cntrl:]]* ]]; then
      printf '\033]633;cooldesk-command-start;%s\007' "$PWD"
    fi
    local -a words
    words=(${(z)1})
    [[ "${words[1]}" == ls ]] || return 0
    local word path="$PWD" operand='' flags='' long=0 recursive=0 options=1
    for word in "${words[@]:1}"; do
      if (( options )) && [[ "$word" == -- ]]; then
        options=0
      elif (( options )) && [[ "$word" == -* ]]; then
        flags="${word#-}"
        [[ -n "$flags" && "$flags" != *[^aAlh1CGFprStUuR]* ]] || return 0
        [[ "$flags" == *l* ]] && long=1
        [[ "$flags" == *R* ]] && recursive=1
      else
        [[ -z "$operand" && "$word" != *[\$\*\?\[\]\|\;\&\<\>\(\)\`]* ]] || return 0
        operand="${(Q)word}"
      fi
    done
    if [[ -n "$operand" ]]; then
      [[ "$operand" == '~' || "$operand" == '~/'* ]] && operand="$HOME${operand#\~}"
      [[ -d "$operand" ]] || return 0
      path="${operand:a}"
    fi
    [[ "$path" != *[[:cntrl:]]* ]] || return 0
    local heading="${operand:-.}"
    [[ "$heading" != *[[:cntrl:]]* ]] || return 0
    heading="${heading//\%/%25}"
    heading="${heading//\;/%3B}"
    printf '\033]633;cooldesk-ls;%d%d;%s;%s\007' "$long" "$recursive" "$heading" "$path"
    _cooldesk_listing=1
  }
  _cooldesk_finish_command() {
    local exit_code=$?
    if [[ -n "${_cooldesk_command_ran:-}" ]]; then
      printf '\033]633;cooldesk-command-end;%d\007' "$exit_code"
    fi
    return 0
  }
  _cooldesk_compact_prompt() {
    if [[ -n "${_cooldesk_listing:-}" ]]; then
      printf '\033]633;cooldesk-ls-end\007'
      unset _cooldesk_listing
    fi
    if [[ -n "${_cooldesk_command_ran:-}" ]]; then
      print
      unset _cooldesk_command_ran
    fi
    PROMPT='%F{cyan}%1~%f %B%F{green}%(!.#.❯)%f%b '
    RPROMPT=''
    print -Pn '\e]0;%~\a'
  }
  preexec_functions+=(_cooldesk_mark_command)
  precmd_functions=(_cooldesk_finish_command "${precmd_functions[@]}")
  precmd_functions+=(_cooldesk_compact_prompt)
  _cooldesk_compact_prompt
fi
unset COOLDESK_COMPACT_PROMPT
"#;
const ZSH_LOGIN_TAIL: &str = r#"ZDOTDIR=$COOLDESK_USER_ZDOTDIR
unset COOLDESK_ZDOTDIR COOLDESK_USER_ZDOTDIR
"#;

#[tauri::command]
pub async fn terminal_commit_link(cwd: String, hash: String) -> Option<String> {
    if !(7..=40).contains(&hash.len()) || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let directory = std::path::Path::new(&cwd);
        if !directory.is_absolute() { return None; }
        let remote = crate::sidecar::cooldesk::git_remote(directory)?;
        let remote = if let Some((host, path)) = remote.strip_prefix("git@").and_then(|value| value.split_once(':')) {
            format!("https://{host}/{path}")
        } else {
            remote
        };
        let url = tauri::Url::parse(&remote).ok()?;
        if !matches!(url.scheme(), "https" | "ssh") || url.port().is_some() { return None; }
        let host = url.host_str()?;
        let commit_path = match host {
            "github.com" => "commit",
            "gitlab.com" => "-/commit",
            "bitbucket.org" => "commits",
            _ => return None,
        };
        let repo = url.path().trim_matches('/').trim_end_matches(".git");
        if !repo.contains('/') { return None; }
        let output = crate::proc::command("git")
            .args(["rev-parse", "--verify", &format!("{hash}^{{commit}}")])
            .current_dir(directory).output().ok()?;
        let full = std::str::from_utf8(&output.stdout).ok()?.trim();
        if !output.status.success() || full.len() != 40 || !full.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return None;
        }
        Some(format!("https://{host}/{repo}/{commit_path}/{full}"))
    }).await.ok().flatten()
}

/// Write the wrapper files (cheap; rewritten each time so an app update
/// takes effect). Returns the folder to use as ZDOTDIR.
fn zsh_wrapper(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    let dir = app.path().app_data_dir().ok()?.join("shell").join("zsh");
    std::fs::create_dir_all(&dir).ok()?;
    for file in [".zshenv", ".zprofile", ".zshrc", ".zlogin"] {
        let mut body = ZSH_FORWARD.replace("FILE", file);
        if file == ".zshrc" {
            body.push_str(ZSH_RC_TAIL);
        }
        if file == ".zlogin" {
            body.push_str(ZSH_LOGIN_TAIL);
        }
        std::fs::write(dir.join(file), body).ok()?;
    }
    Some(dir)
}

/// The shell to start, and the secret values put into its environment
/// (blanked out of what agents may read, see `Session::secrets`).
fn shell_command(app: &tauri::AppHandle, cwd: Option<&str>, compact: bool, env_keys: Option<&crate::workspace_keys::EnvKeys>) -> (CommandBuilder, Vec<(String, Zeroizing<String>)>) {
    let mut secrets = Vec::new();
    #[cfg(windows)]
    let mut cmd = {
        let mut c = CommandBuilder::new("powershell.exe");
        c.arg("-NoLogo");
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/zsh".to_string());
        let is_zsh = std::path::Path::new(&shell).file_name().map(|n| n == "zsh").unwrap_or(false);
        let mut c = CommandBuilder::new(&shell);
        c.arg("-l");
        if is_zsh {
            if let Some(dir) = zsh_wrapper(app) {
                let user = std::env::var("ZDOTDIR").ok().filter(|s| !s.is_empty())
                    .or_else(|| dirs::home_dir().map(|h| h.to_string_lossy().into_owned()));
                if let Some(user) = user {
                    c.env("COOLDESK_USER_ZDOTDIR", user);
                    c.env("ZDOTDIR", dir);
                }
            }
        }
        c
    };

    let home = dirs::home_dir();
    let dir = cwd
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_dir())
        .or(home);
    // A project added on the MCP page reads the browser key from this
    // variable (mcp_project.rs); only its own terminals get it.
    let mut project_key = None;
    if let Some(dir) = dir {
        project_key = crate::mcp_project::terminal_env(app, &dir);
        cmd.cwd(dir);
    }
    // Don't hand the shell the environment of whatever launched CoolDesk:
    // in development that's `npm run tauri dev` (npm_*, TAURI_*, CARGO_*)
    // and often a Claude Code session (CLAUDE*), whose markers make a
    // `claude` run in this terminal think it's a child session (transcript
    // saving off). A login shell rebuilds the rest from the profile.
    for (key, _) in std::env::vars_os() {
        let k = key.to_string_lossy();
        if ["CLAUDE", "npm_", "TAURI_", "CARGO", "RUST_BACKTRACE", "VITE_"].iter().any(|p| k.starts_with(p)) {
            cmd.env_remove(&key);
        }
    }
    if let Some((name, value)) = project_key {
        cmd.env(name, &value);
        secrets.push((name.to_string(), Zeroizing::new(value)));
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "CoolDesk");
    if compact {
        cmd.env("COOLDESK_COMPACT_PROMPT", "1");
    }
    if std::env::var("LANG").map(|v| v.is_empty()).unwrap_or(true) {
        cmd.env("LANG", "en_US.UTF-8");
    }
    // A workspace's keys (workspace_keys.rs), read from the keychain right
    // into the shell's environment; the values never pass through the page.
    if let Some(keys) = env_keys {
        for (name, value) in crate::workspace_keys::env_for(app, keys) {
            cmd.env(&name, value.as_str());
            secrets.push((name, value));
        }
    }
    (cmd, secrets)
}

/// Start a shell for terminal `id` (one per tab mount) in `cwd`. `compact`:
/// a very narrow terminal, which gets a short prompt (see ZSH_RC_TAIL).
///
/// On a worker thread (`async`), not the main one, where a plain command
/// runs: opening a pty, spawning the shell and reading a workspace's keys
/// from the keychain (which can wait on a prompt) would otherwise hold up
/// every window and page until it's done.
#[tauri::command(async)]
pub fn terminal_open(
    webview: tauri::Webview,
    id: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    compact: Option<bool>,
    env_keys: Option<crate::workspace_keys::EnvKeys>,
    output: Channel<InvokeResponseBody>,
    attach: Option<bool>,
) -> Result<Opened, String> {
    require_main(&webview)?;
    let started = std::time::Instant::now();
    let id = scoped(&webview, &id);
    // The page reloaded and wants its shell back.
    if attach.unwrap_or(false) {
        if let Some(opened) = reattach(&id, cols, rows, &output) {
            return Ok(opened);
        }
    }
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| format!("openpty: {e}"))?;
    let (command, secrets) = shell_command(tauri::Manager::app_handle(&webview), cwd.as_deref(), compact.unwrap_or(false), env_keys.as_ref());
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|e| format!("spawn shell: {e}"))?;
    // The slave end belongs to the shell now; holding it open here would
    // keep the reader from seeing EOF when the shell exits.
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let input = spawn_writer(&id, pair.master.take_writer().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let killer = child.clone_killer();
    let pid = child.process_id();
    let log = Arc::new(Mutex::new(OutputLog::new()));
    let output_log = log.clone();
    let output = Arc::new(Mutex::new(Some(output)));
    let reader_output = output.clone();

    // Replace (and end) any session left under the same id.
    if let Some(mut old) = sessions().lock().unwrap().insert(
        id.clone(),
        Session { input, master: pair.master, killer, pid, cwd: cwd.clone(), log, shared: false, secrets, output, detached: None },
    ) {
        let _ = old.killer.kill();
    }

    let shell_id = id.clone();
    // Read on a thread of its own, so the one below can batch what arrives
    // while it waits (`gather`). It ends at the shell's EOF, and so the
    // channel, which ends the other.
    let (chunks_tx, chunks) = std::sync::mpsc::channel::<Vec<u8>>();
    std::thread::Builder::new()
        .name(format!("terminal-read-{id}"))
        .spawn(move || {
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if chunks_tx.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;
    std::thread::Builder::new()
        .name(format!("terminal-{id}"))
        .spawn(move || {
            while let Ok(first) = chunks.recv() {
                let mut batch = first;
                gather(&chunks, &mut batch);
                // Logged and sent under the log's lock, so a page
                // reattaching (its replay, then the swap) sees each batch
                // exactly once. With no page listening the shell keeps
                // running and only the log grows.
                let Ok(mut log) = output_log.lock() else { break };
                let offset = log.offset;
                log.push(&batch);
                let mut out = reader_output.lock().unwrap();
                if out.as_ref().is_some_and(|ch| send_output(ch, offset, &batch).is_err()) {
                    *out = None;
                }
            }
            let code = child.wait().map(|s| s.exit_code() as i64).unwrap_or(-1);
            if let Some(ch) = reader_output.lock().unwrap().as_ref() {
                let _ = ch.send(InvokeResponseBody::Json(format!("{{\"exit\":{code}}}")));
            }
            // Only drop the entry if it's still ours (a reopen may have
            // replaced it under the same id; a reattach may have moved it to
            // a new one).
            let mut map = sessions().lock().unwrap();
            let ours = match pid {
                Some(_) => map.iter().find(|(_, s)| s.pid == pid).map(|(k, _)| k.clone()),
                None => map.get(&id).filter(|s| s.pid.is_none()).map(|_| id.clone()),
            };
            if let Some(key) = ours {
                map.remove(&key);
            }
        })
        .map_err(|e| e.to_string())?;
    let ms = started.elapsed().as_millis();
    if ms >= 500 {
        log::warn!("[Terminal] {shell_id}: starting the shell took {ms} ms");
    } else {
        log::info!("[Terminal] {shell_id}: shell started in {ms} ms");
    }
    Ok(Opened::default())
}

/// Give the visible terminal a way to detect an undelivered live callback,
/// even when it was the last packet and there are no later offsets to compare.
#[tauri::command(async)]
pub fn terminal_output_position(webview: tauri::Webview, id: String) -> Result<Option<u64>, String> {
    require_main(&webview)?;
    let log = sessions().lock().unwrap().get(&scoped(&webview, &id)).map(|s| s.log.clone());
    Ok(log.map(|log| log.lock().unwrap().offset))
}

/// A missed callback can block every later message on the old Tauri channel.
/// Return the missing bytes in the invoke reply and switch to a fresh channel
/// under the log lock, so no output can fall between the two.
#[tauri::command(async)]
pub fn terminal_restore_output(
    webview: tauri::Webview,
    id: String,
    offset: u64,
    previous_id: u32,
    output: Channel<InvokeResponseBody>,
) -> Result<Option<OutputSnapshot>, String> {
    require_main(&webview)?;
    let map = sessions().lock().unwrap();
    let session = map.get(&scoped(&webview, &id)).ok_or("No such terminal")?;
    let log = session.log.lock().unwrap();
    let mut current = session.output.lock().unwrap();
    if current.as_ref().is_some_and(|channel| channel.id() != previous_id) {
        return Err("Terminal output channel has changed".into());
    }
    *current = Some(output);
    Ok(log.since(offset))
}

/// A port one of this terminal's own programs listens on.
#[derive(serde::Serialize)]
pub struct ShellServer {
    port: u16,
    pid: u32,
    process: String,
}

/// The ports this terminal's programs listen on — a dev server started in
/// it: listening sockets whose process descends from the shell, or that the
/// shell's AI CLI started through its background service (claim_servers). Read-only;
/// the tab asks when its output prints a localhost address, to offer the page
/// beside the shell, so a `curl localhost:3000` or another project's server
/// is never mistaken for this shell's. Empty on Windows (no process table).
#[tauri::command]
pub async fn terminal_servers(webview: tauri::Webview, id: String) -> Result<Vec<ShellServer>, String> {
    require_main(&webview)?;
    let id = scoped(&webview, &id);
    let Some(shell) = sessions().lock().unwrap().get(&id).and_then(|s| s.pid) else {
        return Ok(vec![]);
    };
    tauri::async_runtime::spawn_blocking(move || shell_servers(shell))
        .await
        .map_err(|e| e.to_string())
}

fn shell_servers(shell: u32) -> Vec<ShellServer> {
    use crate::sidecar::local_servers::{cwds, listening, process_table};
    let table = process_table();
    claim_servers(shell, &table, listening(), cwds)
}

/// Which listeners are this shell's: those whose process descends from it,
/// and, while an AI CLI runs in it, those its background service started in
/// the folder that CLI works in. opencode's TUI is only a client: the
/// commands it runs (`npm run dev`) are children of `opencode serve
/// --service`, a daemon launchd started, never of the shell. A service
/// counts only if nothing but launchd started it (so an opencode in another
/// terminal, with its server in-process, keeps its own), and only servers in
/// the CLI's folder (one service runs every project's sessions).
fn claim_servers(
    shell: u32,
    table: &HashMap<u32, (u32, String, Option<u64>)>,
    listeners: Vec<(u16, u32, String)>,
    cwd_of: impl FnOnce(&[u32]) -> HashMap<u32, String>,
) -> Vec<ShellServer> {
    use crate::sidecar::local_servers::{EPHEMERAL_FROM, IGNORED_PORTS, LAUNCHERS};
    let parent = |pid: u32| table.get(&pid).map(|(ppid, _, _)| *ppid).filter(|p| *p > 1 && *p != pid);
    let launcher = |pid: u32| {
        table.get(&pid).map(|(_, name, _)| name.to_lowercase()).filter(|n| LAUNCHERS.contains(&n.as_str()))
    };
    let descends = |pid: u32| {
        let mut cur = pid;
        for _ in 0..32 {
            if cur == shell {
                return true;
            }
            match parent(cur) {
                Some(p) => cur = p,
                None => return false,
            }
        }
        false
    };
    // The AI CLI running in this shell: the nearest one under it.
    let agent = {
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        for (pid, (ppid, _, _)) in table {
            children.entry(*ppid).or_default().push(*pid);
        }
        let mut queue = VecDeque::from([shell]);
        let mut found = None;
        let mut steps = 0;
        while let Some(pid) = queue.pop_front() {
            steps += 1;
            if steps > 512 {
                break;
            }
            if pid != shell {
                if let Some(kind) = launcher(pid) {
                    found = Some((pid, kind));
                    break;
                }
            }
            queue.extend(children.get(&pid).into_iter().flatten().copied());
        }
        found
    };
    // Started by a launchd-run service of the same CLI: its nearest CLI
    // ancestor is that kind and has no parent but launchd.
    let from_service = |pid: u32, kind: &str| {
        let mut cur = pid;
        for _ in 0..32 {
            let Some(p) = parent(cur) else { return false };
            if let Some(name) = launcher(p) {
                return name == kind && parent(p).is_none();
            }
            cur = p;
        }
        false
    };
    let wanted = |port: u16| port < EPHEMERAL_FROM && !IGNORED_PORTS.contains(&port);
    let mut own = vec![];
    let mut maybe = vec![];
    for (port, pid, process) in listeners {
        if !wanted(port) {
            continue;
        }
        if descends(pid) {
            own.push(ShellServer { port, pid, process });
        } else if let Some((_, kind)) = &agent {
            if from_service(pid, kind) {
                maybe.push(ShellServer { port, pid, process });
            }
        }
    }
    if let (Some((agent_pid, _)), false) = (&agent, maybe.is_empty()) {
        let mut pids: Vec<u32> = maybe.iter().map(|s| s.pid).collect();
        pids.push(*agent_pid);
        let dirs = cwd_of(&pids);
        if let Some(root) = dirs.get(agent_pid).cloned() {
            let inside = |dir: &String| *dir == root || dir.starts_with(&format!("{}/", root.trim_end_matches('/')));
            own.extend(maybe.into_iter().filter(|s| dirs.get(&s.pid).is_some_and(inside)));
        }
    }
    let mut seen = std::collections::HashSet::new();
    own.retain(|s| seen.insert(s.port));
    own.sort_by_key(|s| s.port);
    own
}

/// "Share with agents" on or off for one shell (its toolbar). While on, the
/// MCP tool terminal_output may read what it printed; off again at once.
#[tauri::command]
pub fn terminal_share(webview: tauri::Webview, id: String, on: bool) -> Result<bool, String> {
    require_main(&webview)?;
    let id = scoped(&webview, &id);
    let mut map = sessions().lock().unwrap();
    let s = map.get_mut(&id).ok_or("No such terminal")?;
    s.shared = on;
    Ok(on)
}

/// An AI CLI running in one of this window's shells, and how long the shell
/// has been quiet: an agent that's working streams output (its spinner), one
/// waiting for you has gone still.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellAgent {
    id: String,
    agent: Option<String>,
    idle_ms: u64,
}

/// This window's shells: which run an AI CLI (claude, codex, opencode…) and
/// how long each has printed nothing. One process-table read for all of them.
#[tauri::command]
pub async fn terminal_agents(webview: tauri::Webview) -> Result<Vec<ShellAgent>, String> {
    require_main(&webview)?;
    let prefix = format!("{}:", webview.label());
    let shells: Vec<(String, Option<u32>, u64)> = sessions().lock().unwrap().iter()
        .filter_map(|(key, s)| {
            let id = key.strip_prefix(&prefix)?.to_string();
            let idle = s.log.lock().map(|l| l.idle_ms()).unwrap_or(0);
            Some((id, s.pid, idle))
        })
        .collect();
    if shells.is_empty() {
        return Ok(vec![]);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let tree = ProcessTree::read();
        shells.into_iter()
            .map(|(id, pid, idle_ms)| ShellAgent { id, agent: pid.and_then(|p| tree.agent_under(p)), idle_ms })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// One shell as the home page lists it: where it is now, what runs in it,
/// the dev servers it started, and what it all costs. Never any output.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellOverview {
    id: String,
    cwd: Option<String>,
    agent: Option<String>,
    /// The programs the shell itself started (none at its prompt).
    jobs: Vec<String>,
    /// How long its oldest running program has been up.
    running_secs: Option<u64>,
    idle_ms: u64,
    shared: bool,
    servers: Vec<ShellServer>,
    /// Memory (resident) and CPU of everything under the shell, plus the
    /// servers it claims that run elsewhere (an agent's service).
    mem_kb: u64,
    cpu: f32,
    /// What its AI CLI has used since it started here (agent_usage.rs).
    usage: Option<crate::agent_usage::AgentUsage>,
}

/// This window's shells for the home page's Shells section, polled while
/// it's on screen: one process-table, one listening-socket and one folder
/// read for all of them. Read-only.
#[tauri::command]
pub async fn terminal_overview(webview: tauri::Webview) -> Result<Vec<ShellOverview>, String> {
    require_main(&webview)?;
    let prefix = format!("{}:", webview.label());
    let shells: Vec<ShellRow> = sessions().lock().unwrap().iter()
        .filter_map(|(key, s)| {
            let id = key.strip_prefix(&prefix)?.to_string();
            let idle = s.log.lock().map(|l| l.idle_ms()).unwrap_or(0);
            Some(ShellRow { id, pid: s.pid, cwd: s.cwd.clone(), idle_ms: idle, shared: s.shared })
        })
        .collect();
    if shells.is_empty() {
        return Ok(vec![]);
    }
    tauri::async_runtime::spawn_blocking(move || overview(shells))
        .await
        .map_err(|e| e.to_string())
}

struct ShellRow {
    id: String,
    pid: Option<u32>,
    cwd: Option<String>,
    idle_ms: u64,
    shared: bool,
}

fn overview(shells: Vec<ShellRow>) -> Vec<ShellOverview> {
    use crate::sidecar::local_servers::{cwds, listening, process_table};
    let table = process_table();
    let listeners = listening();
    let usage = process_usage();
    let tree = ProcessTree::from_table(&table);
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (pid, (ppid, _, _)) in &table {
        children.entry(*ppid).or_default().push(*pid);
    }
    let subtree = |root: u32, into: &mut std::collections::HashSet<u32>| {
        let mut queue = VecDeque::from([root]);
        while let Some(pid) = queue.pop_front() {
            if into.len() > 2048 || !into.insert(pid) {
                continue;
            }
            queue.extend(children.get(&pid).into_iter().flatten().copied());
        }
    };
    let agents: HashMap<u32, (u32, String)> = shells.iter()
        .filter_map(|s| s.pid)
        .filter_map(|shell| tree.agent_proc(shell).map(|a| (shell, a)))
        .collect();
    let mut asked: Vec<u32> = shells.iter().filter_map(|s| s.pid).collect();
    asked.extend(agents.values().map(|(pid, _)| *pid));
    let now_in = cwds(&asked);
    let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    shells
        .into_iter()
        .map(|row| {
            let ShellRow { id, pid, cwd, idle_ms, shared } = row;
            let Some(shell) = pid else {
                return ShellOverview { id, cwd, agent: None, jobs: vec![], running_secs: None, idle_ms, shared, servers: vec![], mem_kb: 0, cpu: 0.0, usage: None };
            };
            let servers = claim_servers(shell, &table, listeners.clone(), cwds);
            let mut mine = std::collections::HashSet::new();
            subtree(shell, &mut mine);
            for s in &servers {
                subtree(s.pid, &mut mine);
            }
            let (mem_kb, cpu) = mine.iter().filter_map(|p| usage.get(p)).fold((0u64, 0f32), |(m, c), (rss, pc)| (m + rss, c + pc));
            let running_secs = children.get(&shell).into_iter().flatten().filter_map(|c| table.get(c).and_then(|t| t.2)).max();
            // Its AI CLI's use since it started, in the folder it runs in.
            let usage = agents.get(&shell).and_then(|(pid, cli)| {
                let since = now_ms - table.get(pid)?.2? as i64 * 1000 - 2000;
                crate::agent_usage::usage(cli, now_in.get(pid)?, since)
            });
            ShellOverview {
                id,
                cwd: now_in.get(&shell).cloned().or(cwd),
                agent: tree.agent_under(shell),
                jobs: tree.jobs(shell),
                running_secs,
                idle_ms,
                shared,
                servers,
                mem_kb,
                cpu,
                usage,
            }
        })
        .collect()
}

/// pid → (resident KB, CPU %) for every process. Empty on Windows.
#[cfg(not(target_os = "windows"))]
fn process_usage() -> HashMap<u32, (u64, f32)> {
    let Ok(out) = std::process::Command::new("ps").args(["-A", "-o", "pid=,rss=,%cpu="]).output() else {
        return HashMap::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let mut it = line.split_whitespace();
            let pid = it.next()?.parse().ok()?;
            let rss = it.next()?.parse().ok()?;
            let cpu = it.next()?.replace(',', ".").parse().ok()?;
            Some((pid, (rss, cpu)))
        })
        .collect()
}

#[cfg(target_os = "windows")]
fn process_usage() -> HashMap<u32, (u64, f32)> {
    HashMap::new()
}

/// The process table as a tree, for "what runs in this shell".
struct ProcessTree {
    children: HashMap<u32, Vec<(u32, String)>>,
}

impl ProcessTree {
    fn read() -> Self {
        Self::from_table(&crate::sidecar::local_servers::process_table())
    }

    fn from_table(table: &HashMap<u32, (u32, String, Option<u64>)>) -> Self {
        let mut children: HashMap<u32, Vec<(u32, String)>> = HashMap::new();
        for (pid, (ppid, name, _)) in table {
            children.entry(*ppid).or_default().push((*pid, name.clone()));
        }
        ProcessTree { children }
    }

    /// The programs the shell itself started (its foreground job and any
    /// background ones), by name.
    fn jobs(&self, shell: u32) -> Vec<String> {
        let mut names: Vec<String> = self.children.get(&shell).into_iter().flatten().map(|(_, n)| n.clone()).collect();
        names.sort();
        names.dedup();
        names
    }

    /// The first AI CLI anywhere under the shell, as its product name.
    fn agent_under(&self, shell: u32) -> Option<String> {
        self.agent_proc(shell).map(|(_, cli)| agent_name(&cli).to_string())
    }

    /// The first AI CLI under the shell: its pid and launcher name (claude,
    /// codex, opencode…).
    fn agent_proc(&self, shell: u32) -> Option<(u32, String)> {
        let mut queue = VecDeque::from([shell]);
        let mut seen = 0;
        while let Some(pid) = queue.pop_front() {
            seen += 1;
            if seen > 512 {
                break;
            }
            for (child, name) in self.children.get(&pid).into_iter().flatten() {
                let lower = name.to_lowercase();
                if crate::sidecar::local_servers::LAUNCHERS.contains(&lower.as_str()) {
                    return Some((*child, lower));
                }
                queue.push_back(*child);
            }
        }
        None
    }
}

fn agent_name(cli: &str) -> &str {
    match cli {
        "claude" => "Claude Code",
        "codex" => "Codex",
        "opencode" => "opencode",
        "aider" => "Aider",
        "gemini" => "Gemini CLI",
        "cursor-agent" => "Cursor Agent",
        other => other,
    }
}

// ── For agents (MCP: list_terminals, terminal_output) ────────────────────────

fn tilde(path: &str) -> String {
    match dirs::home_dir().map(|h| h.to_string_lossy().into_owned()) {
        Some(home) if path == home => "~".into(),
        Some(home) if path.starts_with(&format!("{home}/")) => format!("~{}", &path[home.len()..]),
        _ => path.to_string(),
    }
}

fn ago(ms: u64) -> String {
    let s = ms / 1000;
    if s < 60 { format!("{s} s ago") } else if s < 3600 { format!("{} min ago", s / 60) } else { format!("{} h ago", s / 3600) }
}

/// MCP list_terminals: every shell open in Kaze, where it is, what runs in
/// it, and whether the user shares it with agents. Never any output.
pub(crate) fn mcp_list_terminals() -> String {
    struct Row { key: String, pid: Option<u32>, cwd: Option<String>, shared: bool, idle: u64 }
    let rows: Vec<Row> = sessions().lock().unwrap().iter().map(|(key, s)| Row {
        key: key.clone(), pid: s.pid, cwd: s.cwd.clone(), shared: s.shared,
        idle: s.log.lock().map(|l| l.idle_ms()).unwrap_or(0),
    }).collect();
    if rows.is_empty() {
        return "No shells are open in Kaze.".into();
    }
    let pids: Vec<u32> = rows.iter().filter_map(|r| r.pid).collect();
    let now_cwd = crate::sidecar::local_servers::cwds(&pids);
    let tree = ProcessTree::read();
    let mut rows = rows;
    rows.sort_by(|a, b| a.key.cmp(&b.key));
    let mut out = vec![format!("{} shell{} open in Kaze:", rows.len(), if rows.len() == 1 { "" } else { "s" })];
    for r in &rows {
        let folder = r.pid.and_then(|p| now_cwd.get(&p).cloned()).or_else(|| r.cwd.clone()).map(|d| tilde(&d)).unwrap_or_else(|| "~".into());
        let mut line = format!("- terminal \"{}\" · {folder}", r.key);
        if let Some(pid) = r.pid {
            if let Some(agent) = tree.agent_under(pid) {
                line.push_str(&format!(" · {agent} running"));
            } else {
                let jobs = tree.jobs(pid);
                if !jobs.is_empty() {
                    line.push_str(&format!(" · running {}", jobs.join(", ")));
                }
            }
        }
        line.push_str(&format!(" · last output {}", ago(r.idle)));
        line.push_str(if r.shared { " · shared with agents" } else { " · not shared" });
        out.push(line);
    }
    out.push("terminal_output reads a shared one. A shell that isn't shared can only be read once the user turns on \"Share with agents\" in its toolbar; ask them to.".into());
    out.join("\n")
}

/// MCP terminal_output: the last `lines` lines a shared shell printed, as
/// plain text (colours and cursor moves removed), the shell's own secret
/// values blanked out. `query` keeps only lines containing it.
pub(crate) fn mcp_terminal_output(terminal: &str, lines: usize, query: &str) -> Result<String, String> {
    let (raw, secrets) = {
        let map = sessions().lock().unwrap();
        let s = map.get(terminal).ok_or_else(|| format!("No terminal \"{terminal}\". list_terminals shows the open ones."))?;
        if !s.shared {
            return Err(format!("Terminal \"{terminal}\" isn't shared with agents. Ask the user to turn on \"Share with agents\" in that shell's toolbar."));
        }
        let raw: Vec<u8> = s.log.lock().map(|l| l.bytes.iter().copied().collect()).unwrap_or_default();
        let secrets: Vec<(String, Zeroizing<String>)> = s.secrets.iter().map(|(n, v)| (n.clone(), v.clone())).collect();
        (raw, secrets)
    };
    let full_screen = raw.windows(8).any(|w| w == b"\x1b[?1049h");
    let mut text = plain_lines(&raw);
    for line in text.iter_mut() {
        *line = redact(line, &secrets);
    }
    let query = query.to_lowercase();
    let picked: Vec<&String> = if query.is_empty() {
        text.iter().collect()
    } else {
        text.iter().filter(|l| l.to_lowercase().contains(&query)).collect()
    };
    let start = picked.len().saturating_sub(lines);
    let shown = &picked[start..];
    if shown.is_empty() {
        return Ok(if query.is_empty() { "Nothing printed yet.".into() } else { format!("No line contains \"{query}\".") });
    }
    let mut out = String::new();
    if full_screen {
        out.push_str("(A full-screen program ran here: its screens may read as jumbled text.)\n");
    }
    out.push_str(&shown.iter().map(|l| l.as_str()).collect::<Vec<_>>().join("\n"));
    Ok(out)
}

/// Raw terminal output → lines of plain text: escape sequences (colours,
/// cursor moves, titles) dropped, `\r` rewriting the line (progress bars keep
/// their last state), backspace honoured, blank runs squeezed.
fn plain_lines(raw: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(raw);
    let mut chars = text.chars().peekable();
    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    while let Some(c) = chars.next() {
        match c {
            '\x1b' => match chars.next() {
                // CSI: parameters, then one final byte @–~.
                Some('[') => {
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                // OSC / DCS / APC …: up to BEL or ESC \.
                Some(']') | Some('P') | Some('_') | Some('^') | Some('X') => {
                    while let Some(c) = chars.next() {
                        if c == '\x07' {
                            break;
                        }
                        if c == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                // Charset picks take one more byte (ESC ( B).
                Some('(') | Some(')') | Some('*') | Some('+') => {
                    chars.next();
                }
                _ => {}
            },
            '\r' => {
                if chars.peek() != Some(&'\n') {
                    line.clear();
                }
            }
            '\n' => lines.push(std::mem::take(&mut line)),
            '\x08' => {
                line.pop();
            }
            '\t' => line.push('\t'),
            c if (c as u32) < 0x20 || c == '\x7f' => {}
            c => line.push(c),
        }
    }
    if !line.trim().is_empty() {
        lines.push(line);
    }
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    for l in lines {
        let l = l.trim_end().to_string();
        if l.is_empty() && out.last().map_or(true, |p: &String| p.is_empty()) {
            continue;
        }
        out.push(l);
    }
    out
}

/// A shell's own secret values (its workspace keys) replaced by their names.
/// Short values are left: blanking "1" would wreck the log, not guard a key.
fn redact(line: &str, secrets: &[(String, Zeroizing<String>)]) -> String {
    let mut out = line.to_string();
    for (name, value) in secrets {
        if value.len() >= 6 && out.contains(value.as_str()) {
            out = out.replace(value.as_str(), &format!("[{name}]"));
        }
    }
    out
}

/// Keystrokes / pasted text from xterm. Queued, never waited for (see
/// spawn_writer): this runs on the main thread, which keeps keys in order.
#[tauri::command]
pub fn terminal_write(webview: tauri::Webview, id: String, data: String) -> Result<(), String> {
    require_main(&webview)?;
    let id = scoped(&webview, &id);
    let map = sessions().lock().unwrap();
    let s = map.get(&id).ok_or("No such terminal")?;
    s.input.send(data.into_bytes()).map_err(|_| "The terminal has ended".to_string())
}

#[tauri::command]
pub fn terminal_resize(webview: tauri::Webview, id: String, cols: u16, rows: u16) -> Result<(), String> {
    require_main(&webview)?;
    let id = scoped(&webview, &id);
    let map = sessions().lock().unwrap();
    let s = map.get(&id).ok_or("No such terminal")?;
    s.master.resize(size(cols, rows)).map_err(|e| e.to_string())
}

/// Give the keyboard back to the app's own webview when a terminal is shown.
/// A web tab is a native child webview: switching away hides it, but it can
/// stay the window's first responder, so xterm's DOM focus() lands while the
/// keys still go nowhere until you click the terminal. Only while the window
/// is already focused — this must never pull CoolDesk in front of another app.
#[tauri::command]
pub fn terminal_focus(webview: tauri::Webview) -> Result<(), String> {
    require_main(&webview)?;
    if !webview.window().is_focused().unwrap_or(false) {
        return Ok(());
    }
    webview.set_focus().map_err(|e| e.to_string())
}

/// End the shell (tab closed). Dropping the master hangs up the pty, which
/// ends most shells on its own; the kill covers anything ignoring SIGHUP.
#[tauri::command]
pub fn terminal_close(webview: tauri::Webview, id: String) -> Result<(), String> {
    require_main(&webview)?;
    let id = scoped(&webview, &id);
    if let Some(mut s) = sessions().lock().unwrap().remove(&id) {
        let _ = s.killer.kill();
    }
    Ok(())
}

/// App quit: end every shell.
pub fn close_all() {
    if let Ok(mut map) = sessions().lock() {
        for (_, mut s) in map.drain() {
            let _ = s.killer.kill();
        }
    }
}

#[cfg(test)]
mod text_tests {
    use super::{plain_lines, redact};
    use zeroize::Zeroizing;

    #[test]
    fn plain_lines_drops_escapes_and_keeps_the_last_progress_state() {
        let raw = b"\x1b]0;~/app\x07\x1b[1;32m\xe2\x9e\x9c\x1b[0m  Local:   http://localhost:\x1b[1m5173\x1b[22m/\r\n\
\r\n\r\n\r\n\
building 10%\rbuilding 60%\rbuilding 100%\r\n\
typo\x08\x08\x08\x08done\n\x1b(B\x1b[?25hlast";
        assert_eq!(plain_lines(raw), vec![
            "\u{279c}  Local:   http://localhost:5173/".to_string(),
            String::new(),
            "building 100%".to_string(),
            "done".to_string(),
            "last".to_string(),
        ]);
    }

    #[test]
    fn redact_blanks_only_real_secret_values() {
        let secrets = vec![
            ("STRIPE_KEY".to_string(), Zeroizing::new("sk_test_abc123".to_string())),
            ("SHORT".to_string(), Zeroizing::new("1".to_string())),
        ];
        assert_eq!(redact("key=sk_test_abc123 retries=1", &secrets), "key=[STRIPE_KEY] retries=1");
    }
}

#[cfg(test)]
mod output_tests {
    use super::{gather, send_output, OutputLog, BURST_WAIT, FULL_READ, LOG_CAP, OUTPUT_BATCH};
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::sync::{mpsc, Arc, Mutex};
    use std::time::Instant;
    use tauri::ipc::{Channel, InvokeResponseBody};

    /// Every message is JSON the page is handed directly (under Tauri's
    /// 8 KiB), never raw bytes it has to fetch, and the pieces add back up
    /// to the output.
    #[test]
    fn output_reaches_the_page_in_pieces_it_is_handed_directly() {
        let bytes: Vec<u8> = (0..20_000u32).map(|i| (i * 7 % 256) as u8).collect();
        let got = Arc::new(Mutex::new(Vec::new()));
        let sink = got.clone();
        let channel = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else { panic!("expected JSON") };
            assert!(json.len() < 8192);
            let msg: serde_json::Value = serde_json::from_str(&json).unwrap();
            let mut sink = sink.lock().unwrap();
            assert_eq!(msg["offset"].as_u64(), Some(40 + sink.len() as u64));
            sink.extend(STANDARD.decode(msg["data"].as_str().unwrap()).unwrap());
            Ok(())
        });
        send_output(&channel, 40, &bytes).unwrap();
        assert_eq!(*got.lock().unwrap(), bytes);
    }

    #[test]
    fn recovery_returns_missing_output_or_replays_if_the_log_wrapped() {
        let mut log = OutputLog::new();
        log.push(b"prompt\r\n");
        let seen = log.offset;
        let screen = b"\x1b[?1049hOpenCode";
        log.push(screen);
        let delta = log.since(seen).unwrap();
        assert!(!delta.reset);
        assert_eq!(STANDARD.decode(delta.data).unwrap(), screen);
        assert!(log.since(delta.offset).is_none());

        log.push(&vec![b'x'; LOG_CAP]);
        let replay = log.since(seen).unwrap();
        assert!(replay.reset);
        assert_eq!(replay.offset, log.offset);
        assert!(STANDARD.decode(replay.data).unwrap().starts_with(b"\x1b[?1049h"));
    }

    /// A TUI's frame (full reads, then a short one) goes out as one batch.
    #[test]
    fn a_burst_goes_out_as_one_batch() {
        let (tx, rx) = mpsc::channel();
        for _ in 0..5 {
            tx.send(vec![b'x'; FULL_READ]).unwrap();
        }
        tx.send(b"end".to_vec()).unwrap();
        let mut batch = rx.recv().unwrap();
        gather(&rx, &mut batch);
        assert_eq!(batch.len(), 5 * FULL_READ + 3);
    }

    /// A keystroke's echo isn't held back waiting for more.
    #[test]
    fn an_echo_goes_out_at_once() {
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        tx.send(b"l".to_vec()).unwrap();
        let mut batch = rx.recv().unwrap();
        let started = Instant::now();
        gather(&rx, &mut batch);
        assert!(started.elapsed() < BURST_WAIT);
        assert_eq!(batch, b"l");
        drop(tx);
    }

    /// A program that never stops printing still gets its output out.
    #[test]
    fn a_batch_has_a_ceiling() {
        let (tx, rx) = mpsc::channel();
        for _ in 0..(OUTPUT_BATCH / FULL_READ + 20) {
            tx.send(vec![b'x'; FULL_READ]).unwrap();
        }
        let mut batch = rx.recv().unwrap();
        gather(&rx, &mut batch);
        assert!(batch.len() >= OUTPUT_BATCH && batch.len() < OUTPUT_BATCH + FULL_READ);
    }
}

#[cfg(all(test, not(target_os = "windows")))]
mod mcp_tests {
    use super::*;

    /// A real pty session, as terminal_open would leave it, with output and
    /// a workspace key: unshared it can be listed but not read; shared, it
    /// reads as plain text with the key blanked out.
    #[test]
    fn agents_read_only_shared_shells_with_keys_blanked() {
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let child = pair.slave.spawn_command(CommandBuilder::new("/bin/sleep").tap_arg("5")).unwrap();
        let pid = child.process_id();
        let log = Arc::new(Mutex::new(OutputLog::new()));
        log.lock().unwrap().push(b"\x1b[32mready\x1b[0m on http://localhost:3000\r\nconnecting with sk_live_secret99\r\nERROR: db timeout\r\n");
        let key = "test-window:mcp-tab-1".to_string();
        sessions().lock().unwrap().insert(key.clone(), Session {
            input: spawn_writer("test", pair.master.take_writer().unwrap()).unwrap(),
            killer: child.clone_killer(),
            master: pair.master,
            pid,
            cwd: Some("/tmp".into()),
            log,
            shared: false,
            secrets: vec![("DB_KEY".into(), Zeroizing::new("sk_live_secret99".into()))],
            output: Arc::new(Mutex::new(None)),
            detached: None,
        });

        let list = mcp_list_terminals();
        assert!(list.contains(&format!("terminal \"{key}\"")) && list.contains("not shared"), "{list}");
        let refused = mcp_terminal_output(&key, 80, "").unwrap_err();
        assert!(refused.contains("isn't shared"), "{refused}");

        sessions().lock().unwrap().get_mut(&key).unwrap().shared = true;
        assert!(mcp_list_terminals().contains("shared with agents"));
        let text = mcp_terminal_output(&key, 80, "").unwrap();
        assert_eq!(text, "ready on http://localhost:3000\nconnecting with [DB_KEY]\nERROR: db timeout");
        assert_eq!(mcp_terminal_output(&key, 80, "error").unwrap(), "ERROR: db timeout");
        assert_eq!(mcp_terminal_output(&key, 1, "").unwrap(), "ERROR: db timeout");
        assert!(mcp_terminal_output("nope", 10, "").unwrap_err().contains("No terminal"));

        if let Some(mut s) = sessions().lock().unwrap().remove(&key) {
            let _ = s.killer.kill();
        }
    }

    /// The page reloaded while a tab's restarted shell (its 3rd) ran: the new
    /// page asks for `-1`, gets that shell under the new id with its screen
    /// replayed, and an unknown tab gets nothing (a fresh shell is started).
    #[test]
    fn a_reloaded_page_gets_its_tabs_shell_back() {
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let mut child = pair.slave.spawn_command(CommandBuilder::new("/bin/sleep").tap_arg("5")).unwrap();
        let pid = child.process_id();
        let log = Arc::new(Mutex::new(OutputLog::new()));
        log.lock().unwrap().push(b"\x1b[?2004h~/app $ npm run dev\r\n  ready on :5173\r\n");
        let old = "reload-test:t-42-3".to_string();
        sessions().lock().unwrap().insert(old.clone(), Session {
            input: spawn_writer("test", pair.master.take_writer().unwrap()).unwrap(),
            killer: child.clone_killer(),
            master: pair.master,
            pid,
            cwd: None,
            log,
            shared: true,
            secrets: vec![],
            output: Arc::new(Mutex::new(None)),
            detached: None,
        });
        page_loading("reload-test");
        assert!(sessions().lock().unwrap()[&old].detached.is_some());

        let channel = Channel::new(|_| Ok(()));
        assert!(reattach("reload-test:other-1", 100, 30, &channel).is_none());
        let opened = reattach("reload-test:t-42-1", 100, 30, &channel).unwrap();
        assert!(opened.attached && opened.shared);
        use base64::{engine::general_purpose::STANDARD, Engine};
        let replay = String::from_utf8(STANDARD.decode(opened.replay.unwrap().data).unwrap()).unwrap();
        assert!(replay.contains("ready on :5173") && replay.ends_with("\x1b[?2004h"), "{replay:?}");

        let mut map = sessions().lock().unwrap();
        assert!(!map.contains_key(&old));
        let s = map.get_mut("reload-test:t-42-1").unwrap();
        assert!(s.detached.is_none() && s.shared && s.pid == pid);
        assert!(s.output.lock().unwrap().is_some());
        assert_eq!(s.master.get_size().unwrap().cols, 100);
        let _ = s.killer.kill();
        map.remove("reload-test:t-42-1");
        drop(map);
        let _ = child.wait();
    }

    /// A paste far bigger than the pty's buffer, into a program that never
    /// reads it, returns at once (the write itself waits on its thread).
    #[test]
    fn a_big_paste_never_waits_for_the_program() {
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let mut child = pair.slave.spawn_command(CommandBuilder::new("/bin/sleep").tap_arg("5")).unwrap();
        drop(pair.slave);
        let input = spawn_writer("test-paste", pair.master.take_writer().unwrap()).unwrap();
        let started = Instant::now();
        input.send(vec![b'x'; 1024 * 1024]).unwrap();
        input.send(b"more".to_vec()).unwrap();
        assert!(started.elapsed() < Duration::from_secs(1));
        let _ = child.kill();
        let _ = child.wait();
    }

    trait TapArg { fn tap_arg(self, a: &str) -> Self; }
    impl TapArg for CommandBuilder {
        fn tap_arg(mut self, a: &str) -> Self { self.arg(a); self }
    }
}

#[cfg(all(test, not(target_os = "windows")))]
mod tests {
    use super::{claim_servers, overview, shell_servers, tab_of, HashMap, OutputLog, ShellRow, LOG_CAP};

    #[test]
    fn a_restarted_shell_belongs_to_the_same_tab() {
        assert_eq!(tab_of("main:t-17000-3"), "main:t-17000");
        assert_eq!(tab_of("main:t-17000-1"), tab_of("main:t-17000-12"));
        assert_eq!(tab_of("main:drawer"), "main:drawer");
        assert_eq!(tab_of("main:odd-"), "main:odd-");
    }

    /// A reloaded page rebuilds the screen from the replay: a shell prompt
    /// as it was; a full-screen program from its own screen, with the modes
    /// it left on (bracketed paste, mouse, app cursor keys, hidden cursor).
    #[test]
    fn replay_puts_a_reloaded_page_back_where_it_was() {
        let mut log = OutputLog::new();
        log.push(b"$ ls\r\nsrc  docs\r\n\x1b[?2004h$ ");
        assert_eq!(log.replay(), b"$ ls\r\nsrc  docs\r\n\x1b[?2004h$ \x1b[?2004h");

        // An agent's TUI takes the alternate screen; split across reads.
        log.push(b"\x1b[?2004l\x1b[?1049h\x1b[?1;1000;1006h\x1b[2J");
        log.push(b"\x1b[?25l Do you want to proceed?");
        let replay = log.replay();
        assert!(replay.starts_with(b"\x1b[?1049h\x1b[?1;1000;1006h\x1b[2J"), "{:?}", String::from_utf8_lossy(&replay));
        assert!(!replay.windows(4).any(|w| w == b"$ ls"), "the main screen isn't drawn over the TUI");
        let tail = String::from_utf8_lossy(&replay[replay.len() - 40..]).to_string();
        assert!(tail.ends_with("\x1b[?1h\x1b[?1000h\x1b[?1006h\x1b[?25l"), "{tail:?}");

        // It quits: back on the main screen, modes off.
        log.push(b"\x1b[?1;1000;1006l\x1b[?25h\x1b[?1049l$ ");
        let replay = log.replay();
        assert!(replay.ends_with(b"\x1b[?1049l$ "), "{:?}", String::from_utf8_lossy(&replay));
    }

    /// Past the cap the front is cut mid-line or mid-escape: the replay starts
    /// at the next line, and a TUI whose entry was cut off is still entered.
    #[test]
    fn replay_of_a_long_log_starts_on_a_whole_line() {
        let mut log = OutputLog::new();
        log.push(b"\x1b[?1049h");
        let line = b"\x1b[31mbuilding module 0123456789\x1b[0m\r\n";
        while log.bytes.len() < LOG_CAP {
            log.push(line);
        }
        log.push(b"x");
        let replay = log.replay();
        assert!(replay.starts_with(b"\x1b[?1049h\x1b[31mbuilding"), "{:?}", String::from_utf8_lossy(&replay[..40]));
        assert!(replay.len() <= LOG_CAP + 16);
    }

    /// A server started under a shell is found from the shell's pid; one
    /// that isn't (another process tree) is not. Needs python3 and lsof:
    /// `cargo test -- --ignored shell_servers`.
    #[test]
    #[ignore]
    fn shell_servers_finds_only_the_shells_own_listeners() {
        let mut shell = std::process::Command::new("/bin/sh")
            .args(["-c", "python3 -m http.server 18765 --bind 127.0.0.1 >/dev/null 2>&1"])
            .spawn()
            .unwrap();
        let mut other = std::process::Command::new("python3")
            .args(["-m", "http.server", "18766", "--bind", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let ports: Vec<u16> = shell_servers(shell.id()).iter().map(|s| s.port).collect();
        let _ = std::process::Command::new("pkill").args(["-f", "http.server 1876"]).status();
        let _ = shell.kill();
        let _ = other.kill();
        assert_eq!(ports, vec![18765]);
    }

    /// opencode's TUI in a shell, its commands run by a launchd-started
    /// `opencode serve`: that service's servers in the TUI's folder are the
    /// shell's; another project's, the service's own port, and an opencode
    /// in another terminal are not.
    #[test]
    fn claims_servers_an_agent_service_started_in_its_folder() {
        let table: HashMap<u32, (u32, String, Option<u64>)> = [
            (85771, 81164, "cooldesk"),
            (86193, 85771, "zsh"),     // the Kaze shell…
            (4248, 86193, "opencode"), // …running opencode's TUI
            (4300, 86193, "node"),     // …and its own server
            (96306, 85771, "zsh"),     // another Kaze shell, no agent
            (74181, 1, "opencode"),    // opencode serve --service
            (4633, 74181, "npm"),
            (4647, 4633, "node"),      // vite, in the project
            (5000, 74181, "node"),     // another project's server
            (7000, 1, "zsh"),          // another terminal app's shell
            (7001, 7000, "opencode"),
            (7002, 7001, "node"),      // its opencode's server, same folder
        ]
        .into_iter()
        .map(|(pid, ppid, name)| (pid, (ppid, name.to_string(), None)))
        .collect();
        let listeners = || {
            vec![
                (8080, 4647, "node".to_string()),
                (4000, 4300, "node".to_string()),
                (3000, 5000, "node".to_string()),
                (5173, 7002, "node".to_string()),
                (4096, 74181, "opencode".to_string()),  // the service itself
                (49374, 74181, "opencode".to_string()), // ephemeral
            ]
        };
        let project = "/Users/me/projects/site".to_string();
        let cwds = |pids: &[u32]| -> HashMap<u32, String> {
            pids.iter()
                .map(|pid| (*pid, match pid { 5000 => "/Users/me/projects/other".to_string(), 4647 => format!("{project}/web"), _ => project.clone() }))
                .collect()
        };
        let ports = |shell| claim_servers(shell, &table, listeners(), cwds).iter().map(|s| s.port).collect::<Vec<_>>();
        assert_eq!(ports(86193), vec![4000, 8080]);
        assert_eq!(ports(96306), Vec::<u16>::new());
        assert!(ports(7000).contains(&5173));
    }

    /// The home page's overview of a shell running a server: the program,
    /// its port, and some memory. `cargo test -- --ignored overview_of`.
    #[test]
    #[ignore]
    fn overview_of_a_shell_running_a_server() {
        let mut shell = std::process::Command::new("/bin/sh")
            .args(["-c", "python3 -m http.server 18790 --bind 127.0.0.1 >/dev/null 2>&1; true"])
            .spawn()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let rows = vec![ShellRow { id: "t-0".into(), pid: Some(shell.id()), cwd: None, idle_ms: 0, shared: true }];
        let list = overview(rows);
        let _ = std::process::Command::new("pkill").args(["-f", "http.server 18790"]).status();
        let _ = shell.kill();
        let o = &list[0];
        assert_eq!(o.servers.iter().map(|s| s.port).collect::<Vec<_>>(), vec![18790]);
        assert!(!o.jobs.is_empty() && o.mem_kb > 1000 && o.shared && o.cwd.is_some() && o.running_secs.is_some());
        println!("jobs {:?} mem {} KB cpu {} cwd {:?}", o.jobs, o.mem_kb, o.cpu, o.cwd);
    }
}
