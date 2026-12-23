// Performance monitor: one snapshot of what is using the machine, for the
// Performance page (src/browser/pane/PerformancePage.jsx) and for the
// sidecar's MCP tools (performance_overview, tab_performance, top_processes),
// so an agent in a CoolDesk shell can answer "which tab is slow?" from the
// same numbers the page shows.
//
// It builds on browser_pane/stats.rs (pane pids, footprint, CoolDesk's own
// pids) but keeps its own sysinfo `System`: CPU% is measured between two
// refreshes of the same System, and the pane guard's System refreshes only a
// handful of pids between its full scans, so sharing it would both skew the
// guard's intervals and leave every other process out of this view.
//
// Nothing here polls on its own. A snapshot is taken when the page asks
// (every couple of seconds while it is open) or an MCP tool is called. If the
// previous refresh is too old to give a fair CPU reading (or there was none),
// it samples twice, a short interval apart.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use sysinfo::{CpuRefreshKind, Pid, ProcessRefreshKind, System, UpdateKind};
use tauri::Manager;

use crate::browser_pane::{stats, LABEL_PREFIX};
use crate::proc_stats;

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

lazy_static::lazy_static! {
    static ref SYS: Mutex<(System, Option<Instant>)> = Mutex::new((System::new(), None));
}

/// Older than this, the last refresh is no baseline for CPU%: sample twice.
const STALE: Duration = Duration::from_secs(10);
/// The gap between those two samples (sysinfo's minimum is ~200 ms).
const SETTLE: Duration = Duration::from_millis(400);
/// Other processes listed: the busiest by CPU plus the biggest by memory.
const TOP_OTHERS: usize = 15;

/// Called once from setup, so the sidecar (which has no AppHandle) can ask.
pub fn init(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
}

#[derive(Serialize, Clone)]
pub struct TabPerf {
    /// Pane id as the frontend knows it (`bt-<tab id>` for Browse tabs).
    pub id: String,
    pub title: Option<String>,
    pub url: Option<String>,
    pub pid: Option<u32>,
    /// Bytes (physical footprint on macOS).
    pub memory: Option<u64>,
    /// Percent of one core.
    pub cpu: Option<f32>,
    pub audible: bool,
    pub capturing: bool,
    /// Its web process died; the tab stays blank until reloaded.
    pub crashed: bool,
}

#[derive(Serialize, Clone)]
pub struct ProcPerf {
    pub pid: u32,
    pub name: String,
    /// What it is to CoolDesk ("Main window", "GPU", "Shell"…), or for other
    /// processes the app it works for when that differs from its own name.
    pub role: Option<String>,
    /// Command line, shortened (shells and dev servers started in CoolDesk).
    pub command: Option<String>,
    pub memory: u64,
    pub cpu: f32,
}

#[derive(Serialize, Clone)]
pub struct PerfSnapshot {
    /// Unix ms.
    pub taken_at: i64,
    pub cpu_count: usize,
    /// Whole machine, percent of all cores (0–100).
    pub system_cpu: f32,
    pub total_memory: u64,
    pub available_memory: u64,
    /// macOS: 1 normal, 2 warning, 4 critical.
    pub memory_pressure: Option<u32>,
    pub tabs: Vec<TabPerf>,
    /// CoolDesk itself, pages excluded, biggest first.
    pub app: Vec<ProcPerf>,
    /// The heaviest other processes on the machine.
    pub others: Vec<ProcPerf>,
    /// Likely problems in plain words (empty when nothing stands out).
    pub notes: Vec<String>,
}

impl PerfSnapshot {
    pub fn app_memory(&self) -> u64 { self.app.iter().map(|p| p.memory).sum() }
    pub fn app_cpu(&self) -> f32 { self.app.iter().map(|p| p.cpu).sum() }
    pub fn tabs_memory(&self) -> u64 {
        // Several tabs can share one web process: count each once.
        let mut seen = HashSet::new();
        self.tabs.iter().filter(|t| t.pid.map_or(false, |p| seen.insert(p))).filter_map(|t| t.memory).sum()
    }
    pub fn tabs_cpu(&self) -> f32 {
        let mut seen = HashSet::new();
        self.tabs.iter().filter(|t| t.pid.map_or(false, |p| seen.insert(p))).filter_map(|t| t.cpu).sum()
    }
}

#[tauri::command]
pub async fn perf_snapshot(app: tauri::AppHandle) -> Result<PerfSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || collect(&app)).await.map_err(|e| e.to_string())
}

/// For the sidecar: None when the app isn't up (no AppHandle yet).
pub async fn snapshot() -> Option<PerfSnapshot> {
    let app = APP.get()?.clone();
    tauri::async_runtime::spawn_blocking(move || collect(&app)).await.ok()
}

fn collect(app: &tauri::AppHandle) -> PerfSnapshot {
    // Probe every webview first (main-thread hops), outside the lock.
    let mut panes = Vec::new();
    let mut windows: Vec<(String, u32)> = Vec::new();
    for (label, wv) in app.webviews() {
        let p = stats::probe(&wv);
        if let Some(id) = label.strip_prefix(LABEL_PREFIX).map(str::to_string) {
            panes.push((label, id, p));
        } else if let Some(pid) = p.pid {
            windows.push((label, pid));
        }
    }
    let pane_pids: Vec<u32> = panes.iter().filter_map(|(_, _, p)| p.pid).collect();

    let mut guard = SYS.lock().unwrap_or_else(|e| e.into_inner());
    let (sys, last) = &mut *guard;
    let refresh = |sys: &mut System| {
        // cwd and cmd only once per process: they let perf_scoped tell which
        // processes belong to a project folder, and cost a syscall each.
        sys.refresh_processes_specifics(
            ProcessRefreshKind::new()
                .with_cpu()
                .with_memory()
                .with_cwd(UpdateKind::OnlyIfNotSet)
                .with_cmd(UpdateKind::OnlyIfNotSet),
        );
        sys.refresh_cpu_specifics(CpuRefreshKind::new().with_cpu_usage());
    };
    if last.map_or(true, |t| t.elapsed() > STALE) {
        refresh(sys);
        std::thread::sleep(SETTLE);
    }
    refresh(sys);
    sys.refresh_memory();
    *last = Some(Instant::now());
    let sys = &*sys;

    let tabs: Vec<TabPerf> = panes
        .into_iter()
        .map(|(label, id, p)| {
            let s = p.pid.and_then(|pid| proc_stats::sample(sys, pid));
            TabPerf {
                id,
                title: p.title,
                url: p.url,
                pid: p.pid,
                memory: s.map(|s| s.0),
                cpu: s.map(|s| s.1),
                audible: p.audible,
                capturing: p.camera || p.microphone,
                crashed: p.pid.is_none() && stats::is_crashed(&label),
            }
        })
        .collect();

    let main_pid = windows.iter().find(|(l, _)| l == "main").map(|(_, p)| *p);
    let own: HashSet<u32> = proc_stats::own_pids(sys, main_pid, &pane_pids)
        .into_iter()
        .chain(windows.iter().map(|(_, p)| *p))
        .filter(|p| !pane_pids.contains(p))
        .collect();
    let window_of: HashMap<u32, &str> = windows.iter().map(|(l, p)| (*p, l.as_str())).collect();
    let me = std::process::id();

    let mut app_procs: Vec<ProcPerf> = own
        .iter()
        .filter_map(|&pid| {
            let proc_ = sys.process(Pid::from_u32(pid))?;
            let (memory, cpu) = proc_stats::sample(sys, pid)?;
            let name = proc_.name().to_string();
            let (role, command) = if pid == me {
                (Some("CoolDesk app".to_string()), None)
            } else if let Some(label) = window_of.get(&pid) {
                (Some(format!("{} window", window_name(label))), None)
            } else if let Some(kind) = webkit_kind(&name) {
                (Some(kind.to_string()), None)
            } else {
                (Some("Started in CoolDesk".to_string()), short_command(proc_.cmd()))
            };
            Some(ProcPerf { pid, name, role, command, memory, cpu })
        })
        .collect();
    app_procs.sort_by(|a, b| b.memory.cmp(&a.memory));

    // Everyone else: rank by CPU and by RSS (cheap), then read the precise
    // footprint only for the ones shown.
    let rest: Vec<&sysinfo::Process> = sys
        .processes()
        .values()
        .filter(|p| {
            let pid = p.pid().as_u32();
            pid != 0 && !own.contains(&pid) && !pane_pids.contains(&pid)
        })
        .collect();
    let mut by_cpu = rest.clone();
    by_cpu.sort_by(|a, b| b.cpu_usage().total_cmp(&a.cpu_usage()));
    let mut by_mem = rest;
    by_mem.sort_by(|a, b| b.memory().cmp(&a.memory()));
    let mut picked = HashSet::new();
    let mut others: Vec<ProcPerf> = by_cpu
        .into_iter()
        .take(TOP_OTHERS)
        .chain(by_mem.into_iter().take(TOP_OTHERS))
        .filter(|p| picked.insert(p.pid()))
        .filter_map(|p| {
            let pid = p.pid().as_u32();
            let (memory, cpu) = proc_stats::sample(sys, pid)?;
            let name = p.name().to_string();
            Some(ProcPerf { pid, role: owner_app(sys, pid, &name), name, command: None, memory, cpu })
        })
        .collect();
    others.sort_by(|a, b| b.cpu.total_cmp(&a.cpu).then(b.memory.cmp(&a.memory)));

    let total_memory = sys.total_memory();
    #[cfg(target_os = "macos")]
    let (available_memory, memory_pressure) = (
        proc_stats::darwin::memory_free_percent().map_or_else(|| sys.available_memory(), |p| total_memory / 100 * p as u64),
        proc_stats::darwin::memory_pressure(),
    );
    #[cfg(not(target_os = "macos"))]
    let (available_memory, memory_pressure) = (sys.available_memory(), None);

    let mut snap = PerfSnapshot {
        taken_at: chrono_ms(),
        cpu_count: sys.cpus().len().max(1),
        system_cpu: sys.global_cpu_info().cpu_usage(),
        total_memory,
        available_memory,
        memory_pressure,
        tabs,
        app: app_procs,
        others,
        notes: Vec::new(),
    };
    snap.notes = findings(&snap);
    snap
}

// ── Scoped to a project folder (Project commands tab) ────────────────────────

/// Processes listed when no folder is chosen: the busiest overall.
const TOP_ALL: usize = 20;
/// At most this many processes for one folder.
const MAX_SCOPED: usize = 40;

#[derive(Serialize, Clone)]
pub struct PerfScoped {
    #[serde(flatten)]
    pub snapshot: PerfSnapshot,
    /// The folder's processes (started in it, or children of those), or with
    /// no folder the busiest processes on the machine, CoolDesk included as
    /// any other app.
    pub processes: Vec<ProcPerf>,
}

#[tauri::command]
pub async fn perf_scoped(app: tauri::AppHandle, folder: Option<String>) -> Result<PerfScoped, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let snapshot = collect(&app);
        let folder = folder.filter(|f| !f.trim().is_empty()).map(std::path::PathBuf::from);
        let guard = SYS.lock().unwrap_or_else(|e| e.into_inner());
        let sys = &guard.0;
        let processes = match folder {
            Some(root) => folder_procs(sys, &root),
            None => busiest(sys),
        };
        PerfScoped { snapshot, processes }
    })
    .await
    .map_err(|e| e.to_string())
}

// ── Per app (Performance page: Watched apps, Other apps) ─────────────────────

/// One app with all its processes added up: Figma and its helpers, Chrome
/// and its renderers. On macOS a process belongs to the app macOS holds
/// responsible for it (what Activity Monitor groups by); elsewhere helpers
/// are matched by name ("Foo Helper (GPU)" → "Foo").
#[derive(Serialize, Clone)]
pub struct AppPerf {
    pub name: String,
    /// The app's own process (the one the others belong to).
    pub pid: u32,
    pub processes: usize,
    pub memory: u64,
    pub cpu: f32,
}

/// Apps returned besides the watched ones: the biggest by memory or CPU.
const TOP_APPS: usize = 60;

lazy_static::lazy_static! {
    /// pid → the pid of the app it belongs to. A process's app never
    /// changes, and asking for hundreds of pids every poll is the cost.
    static ref APP_OF: Mutex<HashMap<u32, u32>> = Mutex::new(HashMap::new());
}

#[cfg(target_os = "macos")]
fn app_root(sys: &System, pid: u32) -> u32 {
    proc_stats::darwin::responsible_for(pid)
        .filter(|r| sys.process(Pid::from_u32(*r)).is_some())
        .unwrap_or(pid)
}

#[cfg(not(target_os = "macos"))]
fn app_root(_sys: &System, pid: u32) -> u32 {
    pid
}

/// The name an app is listed under: helpers fold into their app's name.
fn app_name(name: &str) -> String {
    let base = name.trim_end_matches(".exe");
    let base = base.split(" Helper").next().unwrap_or(base);
    let base = base.split(" Web Content").next().unwrap_or(base);
    base.trim().to_string()
}

/// Process readings for the per-app and per-folder views. Fresh when the
/// last reading is under STALE old; otherwise two passes, so CPU has an
/// interval. Also reads each process's cwd and command once (folder_procs
/// needs them to tell which processes belong to a project).
fn refresh_if_stale(sys: &mut System, last: &mut Option<Instant>) {
    if last.map_or(false, |t| t.elapsed() <= Duration::from_millis(1500)) {
        return;
    }
    let refresh = |sys: &mut System| {
        sys.refresh_processes_specifics(
            ProcessRefreshKind::new()
                .with_cpu()
                .with_memory()
                .with_cwd(UpdateKind::OnlyIfNotSet)
                .with_cmd(UpdateKind::OnlyIfNotSet),
        );
    };
    if last.map_or(true, |t| t.elapsed() > STALE) {
        refresh(sys);
        std::thread::sleep(SETTLE);
    }
    refresh(sys);
    *last = Some(Instant::now());
}

/// What a project folder costs right now: every process started in it (dev
/// servers, watchers, shells and their children), added up.
#[derive(Serialize, Clone)]
pub struct FolderPerf {
    pub folder: String,
    pub processes: usize,
    pub memory: u64,
    pub cpu: f32,
    /// The busiest process, to name what's running ("node", "cargo").
    pub top: Option<String>,
}

#[tauri::command]
pub async fn perf_folders(folders: Vec<String>) -> Result<Vec<FolderPerf>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = SYS.lock().unwrap_or_else(|e| e.into_inner());
        let (sys, last) = &mut *guard;
        refresh_if_stale(sys, last);
        let sys = &*sys;
        folders
            .into_iter()
            .filter(|f| !f.trim().is_empty())
            .take(24)
            .map(|folder| {
                let procs = folder_procs(sys, std::path::Path::new(&folder));
                FolderPerf {
                    processes: procs.len(),
                    memory: procs.iter().map(|p| p.memory).sum(),
                    cpu: procs.iter().map(|p| p.cpu).sum(),
                    top: procs.first().map(|p| p.name.clone()),
                    folder,
                }
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn perf_apps(watch: Option<Vec<String>>) -> Result<Vec<AppPerf>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = SYS.lock().unwrap_or_else(|e| e.into_inner());
        let (sys, last) = &mut *guard;
        refresh_if_stale(sys, last);
        let sys = &*sys;
        // CoolDesk itself (its windows, pages and the shells it started) is
        // on the page already; leave it out of the apps.
        let own: HashSet<u32> = proc_stats::own_pids(sys, None, &[]).into_iter().collect();
        let mut app_of = APP_OF.lock().unwrap_or_else(|e| e.into_inner());
        app_of.retain(|pid, _| sys.process(Pid::from_u32(*pid)).is_some());

        let mut groups: HashMap<String, AppPerf> = HashMap::new();
        for p in sys.processes().values() {
            let pid = p.pid().as_u32();
            if pid == 0 || own.contains(&pid) {
                continue;
            }
            let root = *app_of.entry(pid).or_insert_with(|| app_root(sys, pid));
            if own.contains(&root) {
                continue;
            }
            let root_name = sys.process(Pid::from_u32(root)).map(|r| r.name().to_string()).unwrap_or_else(|| p.name().to_string());
            let name = app_name(&root_name);
            if name.is_empty() {
                continue;
            }
            let (memory, cpu) = proc_stats::sample(sys, pid).unwrap_or((p.memory(), p.cpu_usage()));
            let g = groups.entry(name.to_lowercase()).or_insert_with(|| AppPerf { name: name.clone(), pid: root, processes: 0, memory: 0, cpu: 0.0 });
            g.processes += 1;
            g.memory += memory;
            g.cpu += cpu;
        }

        let watch: HashSet<String> = watch.unwrap_or_default().into_iter().map(|w| w.to_lowercase()).collect();
        let mut all: Vec<AppPerf> = groups.into_values().collect();
        all.sort_by(|a, b| b.memory.cmp(&a.memory));
        let mut by_cpu: Vec<&AppPerf> = all.iter().collect();
        by_cpu.sort_by(|a, b| b.cpu.total_cmp(&a.cpu));
        let busy: HashSet<String> = by_cpu.iter().take(TOP_APPS / 3).map(|a| a.name.to_lowercase()).collect();
        let mut out: Vec<AppPerf> = all
            .into_iter()
            .enumerate()
            .filter(|(i, a)| *i < TOP_APPS || busy.contains(&a.name.to_lowercase()) || watch.contains(&a.name.to_lowercase()))
            .map(|(_, a)| a)
            .collect();
        out.sort_by(|a, b| b.memory.cmp(&a.memory));
        out
    })
    .await
    .map_err(|e| e.to_string())
}

fn in_folder(p: &sysinfo::Process, root: &std::path::Path) -> bool {
    p.cwd().map_or(false, |cwd| cwd.starts_with(root))
        || p.cmd().iter().skip(1).any(|arg| std::path::Path::new(arg).starts_with(root))
}

fn folder_procs(sys: &System, root: &std::path::Path) -> Vec<ProcPerf> {
    let root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let mut hit: HashMap<Pid, bool> = HashMap::new();
    let mut belongs = |pid: Pid| -> bool {
        // Walk up the parents: a dev server's workers run from elsewhere but
        // were started by something in the folder.
        let mut chain = Vec::new();
        let mut cur = Some(pid);
        let mut found = false;
        for _ in 0..12 {
            let Some(id) = cur else { break };
            if let Some(&known) = hit.get(&id) {
                found = known;
                break;
            }
            chain.push(id);
            let Some(p) = sys.process(id) else { break };
            if in_folder(p, &root) {
                found = true;
                break;
            }
            cur = p.parent();
        }
        for id in chain {
            hit.insert(id, found);
        }
        found
    };
    let me = std::process::id();
    let mut out: Vec<ProcPerf> = sys
        .processes()
        .values()
        .filter(|p| p.pid().as_u32() != 0 && belongs(p.pid()))
        .filter_map(|p| {
            let pid = p.pid().as_u32();
            let (memory, cpu) = proc_stats::sample(sys, pid)?;
            let role = (pid == me).then(|| "CoolDesk app".to_string());
            Some(ProcPerf { pid, name: p.name().to_string(), role, command: short_command(p.cmd()), memory, cpu })
        })
        .collect();
    out.sort_by(|a, b| b.cpu.total_cmp(&a.cpu).then(b.memory.cmp(&a.memory)));
    out.truncate(MAX_SCOPED);
    out
}

fn busiest(sys: &System) -> Vec<ProcPerf> {
    let all: Vec<&sysinfo::Process> = sys.processes().values().filter(|p| p.pid().as_u32() != 0).collect();
    let mut by_cpu = all.clone();
    by_cpu.sort_by(|a, b| b.cpu_usage().total_cmp(&a.cpu_usage()));
    let mut by_mem = all;
    by_mem.sort_by(|a, b| b.memory().cmp(&a.memory()));
    let mut picked = HashSet::new();
    let mut out: Vec<ProcPerf> = by_cpu
        .into_iter()
        .take(TOP_ALL)
        .chain(by_mem.into_iter().take(TOP_ALL))
        .filter(|p| picked.insert(p.pid()))
        .filter_map(|p| {
            let pid = p.pid().as_u32();
            let (memory, cpu) = proc_stats::sample(sys, pid)?;
            let name = p.name().to_string();
            Some(ProcPerf { pid, role: owner_app(sys, pid, &name), name, command: short_command(p.cmd()), memory, cpu })
        })
        .collect();
    out.sort_by(|a, b| b.cpu.total_cmp(&a.cpu).then(b.memory.cmp(&a.memory)));
    out.truncate(TOP_ALL);
    out
}

fn chrono_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// "main" → "Main", "main-2" → "Main 2", "spotlight" → "Spotlight".
fn window_name(label: &str) -> String {
    let mut out = String::with_capacity(label.len());
    let mut up = true;
    for c in label.chars() {
        if c == '-' || c == '_' {
            out.push(' ');
            up = true;
        } else if up {
            out.extend(c.to_uppercase());
            up = false;
        } else {
            out.push(c);
        }
    }
    out
}

/// WebKit's helper processes, by name.
fn webkit_kind(name: &str) -> Option<&'static str> {
    if !name.starts_with("com.apple.WebKit") && !name.contains("WebKitWebProcess") && !name.contains("WebKitNetworkProcess") {
        return None;
    }
    Some(if name.contains("GPU") {
        "WebKit GPU"
    } else if name.contains("Networking") || name.contains("Network") {
        "WebKit networking"
    } else {
        "Web content (closed or unattached view)"
    })
}

fn short_command(cmd: &[String]) -> Option<String> {
    if cmd.is_empty() {
        return None;
    }
    // Paths are long; the file name of the program is enough.
    let mut parts: Vec<String> = cmd.iter().take(8).cloned().collect();
    if let Some(first) = parts.first_mut() {
        if let Some(base) = std::path::Path::new(first.as_str()).file_name() {
            *first = base.to_string_lossy().into_owned();
        }
    }
    let mut s = parts.join(" ");
    if s.chars().count() > 140 {
        s = s.chars().take(139).collect::<String>() + "…";
    }
    Some(s)
}

/// macOS: the app a helper works for ("Google Chrome" for a renderer), when
/// it isn't the process itself.
#[cfg(target_os = "macos")]
fn owner_app(sys: &System, pid: u32, name: &str) -> Option<String> {
    let resp = proc_stats::darwin::responsible_for(pid)?;
    if resp == pid {
        return None;
    }
    let owner = sys.process(Pid::from_u32(resp))?.name().to_string();
    (owner != name).then_some(owner)
}

#[cfg(not(target_os = "macos"))]
fn owner_app(_sys: &System, _pid: u32, _name: &str) -> Option<String> {
    None
}

// ── Text for the MCP tools ────────────────────────────────────────────────────

const MB: f64 = 1024.0 * 1024.0;
const GB: f64 = 1024.0 * MB;

fn bytes(b: u64) -> String {
    let b = b as f64;
    if b >= GB { format!("{:.1} GB", b / GB) } else { format!("{:.0} MB", b / MB) }
}

fn pct(c: f32) -> String {
    format!("{:.0}% CPU", c)
}

fn pressure(p: Option<u32>) -> &'static str {
    match p {
        Some(4) => "critical",
        Some(2) => "warning",
        Some(_) => "normal",
        None => "unknown",
    }
}

fn tab_line(t: &TabPerf) -> String {
    let title = t.title.clone().unwrap_or_else(|| "(untitled)".into());
    let url = t.url.clone().unwrap_or_default();
    let usage = if t.crashed {
        "CRASHED (blank until reloaded)".to_string()
    } else {
        match (t.cpu, t.memory) {
            (Some(c), Some(m)) => format!("{}, {}", pct(c), bytes(m)),
            _ => "no process yet".to_string(),
        }
    };
    let mut flags = Vec::new();
    if t.audible { flags.push("playing sound"); }
    if t.capturing { flags.push("using camera/mic"); }
    let flags = if flags.is_empty() { String::new() } else { format!(" [{}]", flags.join(", ")) };
    format!("- {usage} — {title} — {url}{flags} (tab {}, pid {})", t.id, t.pid.map_or("–".into(), |p| p.to_string()))
}

fn proc_line(p: &ProcPerf) -> String {
    let mut s = format!("- {}, {} — {} (pid {})", pct(p.cpu), bytes(p.memory), p.name, p.pid);
    if let Some(r) = &p.role { s.push_str(&format!(" — {r}")); }
    if let Some(c) = &p.command { s.push_str(&format!(" — `{c}`")); }
    s
}

/// Likely problems, plainest first. Thresholds are deliberately loose: the
/// point is to name the culprit, not to alarm.
fn findings(s: &PerfSnapshot) -> Vec<String> {
    let mut out = Vec::new();
    if matches!(s.memory_pressure, Some(p) if p >= 2) {
        out.push(format!("The system is under memory pressure ({}).", pressure(s.memory_pressure)));
    }
    for t in &s.tabs {
        let name = t.title.clone().or_else(|| t.url.clone()).unwrap_or_else(|| t.id.clone());
        if t.crashed {
            out.push(format!("Tab \"{name}\" crashed; it stays blank until it's reloaded."));
        }
        if let Some(c) = t.cpu.filter(|c| *c >= 50.0) {
            out.push(format!("Tab \"{name}\" is using {c:.0}% of a core: a busy script, animation or video on that page."));
        }
        if let Some(m) = t.memory.filter(|m| *m as f64 >= 1.5 * GB) {
            out.push(format!("Tab \"{name}\" holds {}: a heavy or leaking page; reloading it frees that.", bytes(m)));
        }
    }
    for p in &s.app {
        let role = p.role.as_deref().unwrap_or("");
        if role.ends_with("window") && p.memory as f64 >= GB {
            out.push(format!("CoolDesk's own {role} UI is at {} (a fresh one is ~200 MB): the app's interface is growing, not a page.", bytes(p.memory)));
        }
        if p.cpu >= 50.0 {
            out.push(format!("CoolDesk process \"{}\" ({role}) is using {:.0}% of a core.", p.name, p.cpu));
        }
    }
    for p in s.others.iter().filter(|p| p.cpu >= 80.0) {
        out.push(format!("Outside CoolDesk, \"{}\" is using {:.0}% of a core.", p.role.as_deref().unwrap_or(&p.name), p.cpu));
    }
    out
}

pub fn describe_overview(s: &PerfSnapshot) -> String {
    let used = s.total_memory.saturating_sub(s.available_memory);
    let mut out = vec![
        format!(
            "Machine: {:.0}% of {} cores busy; memory {} of {} in use; memory pressure {}.",
            s.system_cpu, s.cpu_count, bytes(used), bytes(s.total_memory), pressure(s.memory_pressure)
        ),
        format!(
            "CoolDesk itself: {}, {} across {} processes. Open tabs: {} live, {}, {}.",
            bytes(s.app_memory()), pct(s.app_cpu()), s.app.len(),
            s.tabs.iter().filter(|t| t.pid.is_some()).count(), bytes(s.tabs_memory()), pct(s.tabs_cpu())
        ),
        "CPU figures are percent of one core (100% = one full core).".into(),
    ];
    let found = s.notes.clone();
    out.push(String::new());
    if found.is_empty() {
        out.push("Nothing stands out: no tab or process is unusually busy or large.".into());
    } else {
        out.push("Likely problems:".into());
        out.extend(found.into_iter().map(|f| format!("- {f}")));
    }
    let mut tabs = s.tabs.clone();
    tabs.sort_by(|a, b| b.cpu.unwrap_or(0.0).total_cmp(&a.cpu.unwrap_or(0.0)).then(b.memory.cmp(&a.memory)));
    if !tabs.is_empty() {
        out.push(String::new());
        out.push("Busiest tabs:".into());
        out.extend(tabs.iter().take(5).map(tab_line));
    }
    if !s.app.is_empty() {
        out.push(String::new());
        out.push("CoolDesk processes:".into());
        out.extend(s.app.iter().take(8).map(proc_line));
    }
    if !s.others.is_empty() {
        out.push(String::new());
        out.push("Busiest other processes:".into());
        out.extend(s.others.iter().take(5).map(proc_line));
    }
    out.join("\n")
}

pub fn describe_tabs(s: &PerfSnapshot, by_memory: bool, limit: usize) -> String {
    if s.tabs.is_empty() {
        return "No web tabs are open (sleeping tabs have no process and aren't listed).".into();
    }
    let mut tabs = s.tabs.clone();
    if by_memory {
        tabs.sort_by(|a, b| b.memory.cmp(&a.memory));
    } else {
        tabs.sort_by(|a, b| b.cpu.unwrap_or(0.0).total_cmp(&a.cpu.unwrap_or(0.0)));
    }
    let mut out = vec![format!(
        "{} open tab{} ({} total, {}), sorted by {}. Sleeping tabs aren't listed. CPU is percent of one core.",
        tabs.len(), if tabs.len() == 1 { "" } else { "s" }, bytes(s.tabs_memory()), pct(s.tabs_cpu()),
        if by_memory { "memory" } else { "CPU" }
    )];
    out.extend(tabs.iter().take(limit).map(tab_line));
    out.join("\n")
}

pub fn describe_processes(s: &PerfSnapshot, by_memory: bool, query: &str, limit: usize) -> String {
    let q = query.to_lowercase();
    let matches = |p: &ProcPerf| {
        q.is_empty()
            || p.name.to_lowercase().contains(&q)
            || p.role.as_deref().map_or(false, |r| r.to_lowercase().contains(&q))
            || p.command.as_deref().map_or(false, |c| c.to_lowercase().contains(&q))
    };
    let mut all: Vec<(bool, &ProcPerf)> = s.app.iter().map(|p| (true, p)).chain(s.others.iter().map(|p| (false, p))).filter(|(_, p)| matches(*p)).collect();
    if by_memory {
        all.sort_by(|a, b| b.1.memory.cmp(&a.1.memory));
    } else {
        all.sort_by(|a, b| b.1.cpu.total_cmp(&a.1.cpu));
    }
    if all.is_empty() {
        return "No matching process among CoolDesk's own and the machine's heaviest.".into();
    }
    let mut out = vec![format!(
        "Machine: {:.0}% of {} cores busy, memory pressure {}. Showing CoolDesk's processes and the {} heaviest others, by {}. CPU is percent of one core.",
        s.system_cpu, s.cpu_count, pressure(s.memory_pressure), TOP_OTHERS, if by_memory { "memory" } else { "CPU" }
    )];
    out.extend(all.into_iter().take(limit).map(|(own, p)| format!("{}{}", proc_line(p), if own { " [CoolDesk]" } else { "" })));
    out.join("\n")
}

