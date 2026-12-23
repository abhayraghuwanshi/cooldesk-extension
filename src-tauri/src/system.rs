use serde::Serialize;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "linux")]
mod linux;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RunningApp {
    pub id: String,
    pub name: String,
    pub title: String,
    pub path: String,
    pub pid: u32,
    pub icon: Option<String>,
    pub handle: String, // HWND as string
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub desktop_id: Option<String>,      // Virtual desktop GUID
    pub desktop_number: Option<u32>,      // Desktop number (1, 2, 3, etc.)
    pub is_on_current_desktop: bool,      // Whether window is on current virtual desktop
}

pub async fn get_focused_app_info() -> Option<RunningApp> {
    #[cfg(target_os = "macos")]
    return mac::get_focused_app_info();

    #[cfg(target_os = "windows")]
    return windows::get_focused_app_info();

    #[cfg(target_os = "linux")]
    return linux::get_focused_app_info();

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    None
}

pub async fn get_visible_apps_info() -> Vec<RunningApp> {
    #[cfg(target_os = "windows")]
    return windows::get_visible_apps_info();

    #[cfg(target_os = "macos")]
    return mac::get_visible_apps_info();

    #[cfg(target_os = "linux")]
    return linux::get_visible_apps_info();

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    Vec::new()
}

/// Get ALL apps across all virtual desktops (removes cloaked filter)
pub async fn get_all_desktop_apps_info() -> Vec<RunningApp> {
    #[cfg(target_os = "windows")]
    return windows::get_all_desktop_apps_info();

    #[cfg(not(target_os = "windows"))]
    Vec::new()
}

pub fn is_browser(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("chrome") ||
    lower.contains("msedge") ||
    lower.contains("firefox") ||
    lower.contains("brave") ||
    lower.contains("opera") ||
    lower.contains("safari")
}

/// The first name on this computer's account, for the new tab's hello:
/// macOS gives the account's full name ("Abhay Raghuwanshi" → "Abhay"),
/// Linux its passwd full-name field; else the login name, capitalised.
/// Empty when there's none.
#[tauri::command]
pub async fn user_first_name() -> String {
    let full = full_user_name();
    full.split_whitespace().next().unwrap_or("").to_string()
}

fn full_user_name() -> String {
    let login = std::env::var("USER").or_else(|_| std::env::var("USERNAME")).unwrap_or_default();
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("/usr/bin/id").arg("-F").output() {
            let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if out.status.success() && !name.is_empty() {
                return name;
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(passwd) = std::fs::read_to_string("/etc/passwd") {
            let prefix = format!("{login}:");
            if let Some(gecos) = passwd.lines().find(|l| l.starts_with(&prefix)).and_then(|l| l.split(':').nth(4)) {
                let name = gecos.split(',').next().unwrap_or("").trim();
                if !name.is_empty() {
                    return name.to_string();
                }
            }
        }
    }
    let mut chars = login.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}
