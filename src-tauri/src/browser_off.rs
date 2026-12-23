// Stands in for browser_pane/ in builds without the `browser` feature:
// CoolDesk on its own (sidebar, dock, spotlight) has no in-app browser. Only
// what the shared code calls is here, and all of it means "there are no
// browser tabs".

/// Webviews with this label prefix never get app commands (lib.rs).
pub const LABEL_PREFIX: &str = "browser-pane-";

pub mod popup {
    pub const LABEL_PREFIX: &str = "browser-popup-";
}

pub(crate) fn close_kept_pane(_app: &tauri::AppHandle, _label: &str) {}

pub mod tools {
    pub fn refresh_pages(_app: &tauri::AppHandle, _url: &str) {}
}

pub mod agent {
    pub fn token() -> Result<String, String> {
        Err("CoolDesk has no browser tabs for agents to use.".into())
    }
}

pub mod stats {
    #[derive(Default)]
    pub(crate) struct Probe {
        pub pid: Option<u32>,
        pub audible: bool,
        pub camera: bool,
        pub microphone: bool,
        pub title: Option<String>,
        pub url: Option<String>,
    }

    /// The web process behind one of CoolDesk's own windows, for the
    /// performance monitor (macOS; elsewhere it isn't reported).
    #[cfg(target_os = "macos")]
    pub(crate) fn probe(wv: &tauri::Webview) -> Probe {
        use objc2::{msg_send, runtime::AnyObject};
        let (tx, rx) = std::sync::mpsc::channel();
        let sent = wv.with_webview(move |pw| unsafe {
            let view = pw.inner() as *mut AnyObject;
            if view.is_null() {
                return;
            }
            let has_pid: bool = msg_send![view, respondsToSelector: objc2::sel!(_webProcessIdentifier)];
            let pid: i32 = if has_pid { msg_send![view, _webProcessIdentifier] } else { 0 };
            let _ = tx.send((pid > 0).then_some(pid as u32));
        });
        let pid = sent.ok().and_then(|_| rx.recv_timeout(std::time::Duration::from_millis(500)).ok()).flatten();
        Probe { pid, ..Probe::default() }
    }

    #[cfg(not(target_os = "macos"))]
    pub(crate) fn probe(_wv: &tauri::Webview) -> Probe {
        Probe::default()
    }

    pub(crate) fn is_crashed(_label: &str) -> bool {
        false
    }
}
