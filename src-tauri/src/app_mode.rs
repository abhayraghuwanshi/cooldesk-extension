/// Bundle identity selects which surface a standalone executable starts.
pub(crate) fn standalone_surface(app: &tauri::AppHandle) -> Option<&'static str> {
    let id = app.config().identifier.as_str();
    if id.ends_with(".sidebar") {
        Some("sidebar")
    } else if id.ends_with(".dock") {
        Some("bar")
    } else if id.ends_with(".browser") {
        Some("browser")
    } else if id.ends_with(".spotlight") {
        // Just the spotlight overlay: no main window, sidebar or dock.
        Some("spotlight")
    } else {
        None
    }
}

pub(crate) fn tray_labels(surface: Option<&str>) -> (&'static str, &'static str) {
    match surface {
        Some("sidebar") => ("Show Sidebar", "CoolDesk Sidebar"),
        Some("bar") => ("Show CoolDesk Dock", "CoolDesk Dock"),
        Some("browser") => ("Show Kaze Browser", "Kaze Browser"),
        Some("spotlight") => ("Show Spotlight", "CoolDesk Spotlight"),
        _ => ("Show CoolDesk", "CoolDesk"),
    }
}

/// Ask the OS to open the combined app, including when it is already running.
pub(crate) fn launch_combined_app() -> Result<(), String> {
    use std::process::Command;

    #[cfg(target_os = "macos")]
    let opened = Command::new("open").args(["-b", "com.cooldesk.desktop"])
        .output().is_ok_and(|output| output.status.success());

    #[cfg(target_os = "windows")]
    let opened = [dirs::data_dir(), std::env::var_os("ProgramData").map(std::path::PathBuf::from)]
        .into_iter().flatten()
        .map(|dir| dir.join("Microsoft/Windows/Start Menu/Programs/CoolDesk.lnk"))
        .find(|path| path.is_file())
        .is_some_and(|path| open::that(path).is_ok());

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let opened = ["CoolDesk", "cooldesk"].iter().any(|id| {
        Command::new("gtk-launch").arg(id)
            .output().is_ok_and(|output| output.status.success())
    });

    if opened {
        Ok(())
    } else {
        Err("Couldn’t open the combined CoolDesk app. Install CoolDesk or open it from your app launcher.".into())
    }
}
