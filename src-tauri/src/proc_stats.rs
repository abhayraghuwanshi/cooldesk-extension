// Memory and CPU of processes, and which of them make up CoolDesk itself.
// Used by the performance monitor (perf.rs).
//
// Memory is the physical footprint on macOS (what Activity Monitor shows),
// not RSS, which leaves out compressed pages and GPU surfaces.

#[cfg(target_os = "macos")]
use std::{collections::HashMap, sync::Mutex};
use sysinfo::{Pid, System};

#[cfg(target_os = "macos")]
lazy_static::lazy_static! {
    /// pid -> whether CoolDesk is responsible for it (macOS, see own_pids).
    static ref RESPONSIBLE: Mutex<HashMap<u32, bool>> = Mutex::new(HashMap::new());
}

#[cfg(target_os = "macos")]
pub(crate) mod darwin {
    /// Leading fields of `struct rusage_info_v2` (<sys/resource.h>), up to the
    /// footprint; the kernel writes the whole struct, so the buffer is padded.
    #[repr(C)]
    struct RusageInfoV2 {
        uuid: [u8; 16],
        user_time: u64,
        system_time: u64,
        pkg_idle_wkups: u64,
        interrupt_wkups: u64,
        pageins: u64,
        wired_size: u64,
        resident_size: u64,
        phys_footprint: u64,
        _rest: [u64; 10],
    }
    const RUSAGE_INFO_V2: i32 = 2;

    extern "C" {
        fn proc_pid_rusage(pid: i32, flavor: i32, buffer: *mut RusageInfoV2) -> i32;
        // libquarantine (part of libSystem): the app an XPC service such as
        // a WebKit process works for. Private, but what Activity Monitor uses.
        fn responsibility_get_pid_responsible_for_pid(pid: i32) -> i32;
    }

    pub fn footprint(pid: u32) -> Option<u64> {
        let mut ri: RusageInfoV2 = unsafe { std::mem::zeroed() };
        (unsafe { proc_pid_rusage(pid as i32, RUSAGE_INFO_V2, &mut ri) } == 0).then_some(ri.phys_footprint)
    }

    pub fn responsible_for(pid: u32) -> Option<u32> {
        let r = unsafe { responsibility_get_pid_responsible_for_pid(pid as i32) };
        (r > 0).then_some(r as u32)
    }

    extern "C" {
        fn sysctlbyname(name: *const std::os::raw::c_char, oldp: *mut std::ffi::c_void, oldlenp: *mut usize,
            newp: *mut std::ffi::c_void, newlen: usize) -> i32;
    }

    fn sysctl_u32(name: &std::ffi::CStr) -> Option<u32> {
        let mut v: u32 = 0;
        let mut len = std::mem::size_of::<u32>();
        let ok = unsafe { sysctlbyname(name.as_ptr(), &mut v as *mut u32 as *mut _, &mut len, std::ptr::null_mut(), 0) } == 0;
        ok.then_some(v)
    }

    /// Percent of memory the kernel counts as available — the "System-wide
    /// memory free percentage" of `memory_pressure`. sysinfo's
    /// `available_memory` subtracts the compressor's pages from free +
    /// inactive, which on a Mac (which compresses as a matter of course) reads
    /// ~10% while the kernel says 60%+ — so CoolDesk said the Mac was low on
    /// memory, and slept tabs, when it wasn't.
    pub fn memory_free_percent() -> Option<u32> {
        sysctl_u32(c"kern.memorystatus_level").filter(|&p| p <= 100)
    }

    /// 1 normal, 2 warning, 4 critical.
    pub fn memory_pressure() -> Option<u32> {
        sysctl_u32(c"kern.memorystatus_vm_pressure_level").filter(|&l| l > 0)
    }
}

/// Memory (physical footprint on macOS, RSS elsewhere) and CPU% of `pid`.
pub(crate) fn sample(sys: &System, pid: u32) -> Option<(u64, f32)> {
    let p = sys.process(Pid::from_u32(pid))?;
    #[cfg(target_os = "macos")]
    let memory = darwin::footprint(pid).unwrap_or_else(|| p.memory());
    #[cfg(not(target_os = "macos"))]
    let memory = p.memory();
    Some((memory, p.cpu_usage()))
}

/// Pids that make up CoolDesk itself, pages excluded.
#[cfg(target_os = "macos")]
pub(crate) fn own_pids(sys: &System, _main_pid: Option<u32>, pane_pids: &[u32]) -> Vec<u32> {
    let me = std::process::id();
    // Who macOS holds responsible for us: ourselves when opened from Finder,
    // but the terminal when started from one (`npm run dev:tauri`), and then
    // every WebKit helper and shell of ours reports that terminal too, so
    // only the app process itself was counted (~100 MB).
    let my_resp = darwin::responsible_for(me).unwrap_or(me);
    // Whether each pid works for us, remembered: a process's responsible app
    // doesn't change, and asking for every process on the system (hundreds)
    // on every poll was most of the poll's cost. Pids that exited are dropped.
    let mut known = RESPONSIBLE.lock().unwrap();
    known.retain(|pid, _| sys.process(Pid::from_u32(*pid)).is_some());
    // Our own process tree: shells, dev servers and agent runs started here.
    let descends = |pid: Pid| {
        let mut cur = sys.process(pid).and_then(|p| p.parent());
        for _ in 0..32 {
            match cur {
                Some(p) if p.as_u32() == me => return true,
                Some(p) => cur = sys.process(p).and_then(|q| q.parent()),
                None => return false,
            }
        }
        false
    };
    sys.processes()
        .iter()
        .filter(|(pid, proc_)| {
            let pid_u = pid.as_u32();
            if pid_u == me {
                return true;
            }
            if pane_pids.contains(&pid_u) {
                return false;
            }
            let ours = *known.entry(pid_u).or_insert_with(|| {
                let resp = darwin::responsible_for(pid_u);
                resp == Some(me)
                    // Started from a terminal: WebKit's helpers answer to
                    // the same responsible app we do.
                    || (my_resp != me && resp == Some(my_resp)
                        && proc_.name().starts_with("com.apple.WebKit"))
            });
            ours || descends(**pid)
        })
        .map(|(pid, _)| pid.as_u32())
        .collect()
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn own_pids(_sys: &System, main_pid: Option<u32>, _pane_pids: &[u32]) -> Vec<u32> {
    std::iter::once(std::process::id()).chain(main_pid).collect()
}
