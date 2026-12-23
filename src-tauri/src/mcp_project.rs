//! "Add to a project" on the MCP page (src/features/ai/AiConnections.jsx):
//! write the app's MCP servers into a project's own config, where Claude Code
//! (`.mcp.json`) and Codex (`.codex/config.toml`) look when started there.
//!
//! Project config is usually committed, so the browser server's key is never
//! written: the config names an environment variable instead (Claude Code
//! expands `${VAR}` in headers; Codex has `bearer_token_env_var`), and the
//! app's own terminals set that variable, only in folders added here.
//! Anything else in those files is kept as it is.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::Manager;

fn browser_surface() -> bool {
    option_env!("VITE_STANDALONE_SURFACE") == Some("browser")
}

/// The name AI apps list the data server under (the page's MCP_NAME).
fn server_name() -> &'static str {
    if browser_surface() { "kaze-browser" } else { "cooldesk" }
}

/// The variable the project config reads the browser key from.
pub fn token_env() -> &'static str {
    if browser_surface() { "KAZE_AGENT_TOKEN" } else { "COOLDESK_AGENT_TOKEN" }
}

fn base_url() -> String {
    format!("http://127.0.0.1:{}", crate::sidecar::server::port())
}

// ── Folders whose terminals get the key ──────────────────────────────────

static LOCK: Mutex<()> = Mutex::new(());

fn list_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("agent-projects.json"))
}

fn folders(app: &tauri::AppHandle) -> Vec<PathBuf> {
    list_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Vec<PathBuf>>(&s).ok())
        .unwrap_or_default()
}

fn set_folder(app: &tauri::AppHandle, dir: &Path, on: bool) {
    let _guard = LOCK.lock().unwrap();
    let mut list = folders(app);
    list.retain(|p| p != dir);
    if on {
        list.push(dir.to_path_buf());
    }
    if let Some(path) = list_path(app) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(path, serde_json::to_string_pretty(&list).unwrap_or_else(|_| "[]".into()));
    }
}

/// For a terminal starting in `cwd`: the key's variable, if `cwd` is inside a
/// project added here with browser tabs on.
pub fn terminal_env(app: &tauri::AppHandle, cwd: &Path) -> Option<(&'static str, String)> {
    let cwd = cwd.canonicalize().ok()?;
    if !folders(app).iter().any(|dir| cwd.starts_with(dir)) {
        return None;
    }
    crate::browser_pane::agent::token().ok().map(|t| (token_env(), t))
}

// ── Writing the config ───────────────────────────────────────────────────

fn write(path: &Path, text: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't create {}: {e}", parent.display()))?;
    }
    // Whole or not at all: a half-written config would break the AI app.
    let tmp = path.with_extension("kaze-tmp");
    std::fs::write(&tmp, text).map_err(|e| format!("Couldn't write {}: {e}", path.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Couldn't write {}: {e}", path.display()))
}

/// Claude Code: `mcpServers` in `.mcp.json`.
fn claude_config(existing: Option<&str>, data_url: &str, agent_url: Option<&str>, path: &Path) -> Result<String, String> {
    let mut root: Value = match existing.map(str::trim).filter(|s| !s.is_empty()) {
        Some(text) => serde_json::from_str(text)
            .map_err(|e| format!("{} isn't valid JSON ({e}). Fix or remove it, then try again.", path.display()))?,
        None => json!({}),
    };
    let servers = root
        .as_object_mut()
        .ok_or_else(|| format!("{} isn't a JSON object.", path.display()))?
        .entry("mcpServers")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| format!("mcpServers in {} isn't an object.", path.display()))?;
    let name = server_name();
    servers.insert(name.into(), json!({ "type": "http", "url": data_url }));
    let agent = format!("{name}-agent");
    match agent_url {
        Some(url) => {
            servers.insert(agent, json!({
                "type": "http",
                "url": url,
                "headers": { "Authorization": format!("Bearer ${{{}}}", token_env()) },
            }));
        }
        None => {
            servers.remove(&agent);
        }
    }
    Ok(format!("{}\n", serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?))
}

/// `text` without the tables for `names` under `[mcp_servers]` (and their sub-tables).
fn without_tables(text: &str, names: &[String]) -> String {
    let ours = |header: &str| {
        let inner = header.trim().trim_start_matches('[').trim_end_matches(']').trim();
        let key = inner.strip_prefix("mcp_servers.").map(str::trim);
        key.is_some_and(|key| {
            names.iter().any(|n| {
                let quoted = format!("\"{n}\"");
                [n.as_str(), quoted.as_str()].iter().any(|form| key == *form || key.starts_with(&format!("{form}.")))
            })
        })
    };
    let mut skipping = false;
    let mut out = String::new();
    for line in text.lines() {
        if line.trim_start().starts_with('[') {
            skipping = ours(line);
        }
        if !skipping {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

/// Codex: `[mcp_servers.<name>]` tables in `.codex/config.toml`.
fn codex_config(existing: Option<&str>, data_url: &str, agent_url: Option<&str>, path: &Path) -> Result<String, String> {
    let existing = existing.unwrap_or("");
    if !existing.trim().is_empty() {
        existing
            .parse::<toml::Table>()
            .map_err(|e| format!("{} isn't valid TOML ({e}). Fix it, then try again.", path.display()))?;
    }
    let name = server_name();
    let agent = format!("{name}-agent");
    let mut out = without_tables(existing, &[name.to_string(), agent.clone()]).trim_end().to_string();
    if !out.is_empty() {
        out.push_str("\n\n");
    }
    out.push_str(&format!("[mcp_servers.{name}]\nurl = \"{data_url}\"\n"));
    if let Some(url) = agent_url {
        out.push_str(&format!("\n[mcp_servers.{agent}]\nurl = \"{url}\"\nbearer_token_env_var = \"{}\"\n", token_env()));
    }
    out.parse::<toml::Table>().map_err(|e| format!("Couldn't update {} safely ({e}).", path.display()))?;
    Ok(out)
}

fn config_path(dir: &Path, client: &str) -> Result<PathBuf, String> {
    match client {
        "claude" => Ok(dir.join(".mcp.json")),
        "codex" => Ok(dir.join(".codex").join("config.toml")),
        _ => Err("Choose Claude Code or Codex.".into()),
    }
}

fn project_dir(folder: &str) -> Result<PathBuf, String> {
    let dir = PathBuf::from(folder);
    if !dir.is_absolute() || !dir.is_dir() {
        return Err(format!("{folder} isn't a folder on this Mac."));
    }
    dir.canonicalize().map_err(|e| e.to_string())
}

/// Does this project's config (either app's) read the key from the variable?
fn uses_key(dir: &Path) -> bool {
    ["claude", "codex"].iter().filter_map(|c| config_path(dir, c).ok()).any(|p| {
        std::fs::read_to_string(p).is_ok_and(|t| t.contains(token_env()))
    })
}

#[derive(serde::Serialize)]
pub struct Added {
    path: String,
    created: bool,
    env: &'static str,
}

/// Add (or update) the app's servers in `folder`'s config for `client`
/// (claude | codex): the data server (`access` read | edit) and, with
/// `browser`, the browser server; without it, our browser entry is removed.
#[tauri::command]
pub fn mcp_project_add(app: tauri::AppHandle, folder: String, client: String, access: String, browser: bool) -> Result<Added, String> {
    let browser = browser && false;
    let dir = project_dir(&folder)?;
    let path = config_path(&dir, &client)?;
    let base = base_url();
    let data_url = format!("{base}{}", if access == "edit" { "/mcp/edit" } else { "/mcp" });
    let agent_url = browser.then(|| format!("{base}/mcp/browser"));
    let existing = std::fs::read_to_string(&path).ok();
    let text = match client.as_str() {
        "claude" => claude_config(existing.as_deref(), &data_url, agent_url.as_deref(), &path)?,
        _ => codex_config(existing.as_deref(), &data_url, agent_url.as_deref(), &path)?,
    };
    write(&path, &text)?;
    set_folder(&app, &dir, uses_key(&dir));
    log::info!("[MCP] {} {} for {client} (browser tabs {})", if existing.is_some() { "updated" } else { "created" }, path.display(), if browser { "on" } else { "off" });
    Ok(Added { path: path.to_string_lossy().into_owned(), created: existing.is_none(), env: token_env() })
}

/// What `folder` already has: for each app, whether its config lists the data
/// server and the browser server.
#[tauri::command]
pub fn mcp_project_status(folder: String) -> Result<Value, String> {
    let dir = project_dir(&folder)?;
    let name = server_name();
    let agent = format!("{name}-agent");
    let claude = std::fs::read_to_string(dir.join(".mcp.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let has_claude = |n: &str| claude.as_ref().is_some_and(|v| v.get("mcpServers").and_then(|s| s.get(n)).is_some());
    let codex = std::fs::read_to_string(dir.join(".codex").join("config.toml")).ok().and_then(|t| t.parse::<toml::Table>().ok());
    let has_codex = |n: &str| codex.as_ref().is_some_and(|t| t.get("mcp_servers").and_then(|s| s.get(n)).is_some());
    Ok(json!({
        "claude": { "data": has_claude(name), "browser": has_claude(&agent) },
        "codex": { "data": has_codex(name), "browser": has_codex(&agent) },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const DATA: &str = "http://127.0.0.1:4545/mcp/edit";
    const AGENT: &str = "http://127.0.0.1:4545/mcp/browser";

    #[test]
    fn claude_keeps_other_servers_and_never_writes_the_key() {
        let existing = r#"{ "mcpServers": { "github": { "type": "http", "url": "https://x" } }, "other": 1 }"#;
        let out = claude_config(Some(existing), DATA, Some(AGENT), Path::new(".mcp.json")).unwrap();
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["other"], 1);
        assert_eq!(v["mcpServers"]["github"]["url"], "https://x");
        assert_eq!(v["mcpServers"][server_name()]["url"], DATA);
        let auth = v["mcpServers"][format!("{}-agent", server_name())]["headers"]["Authorization"].as_str().unwrap();
        assert_eq!(auth, format!("Bearer ${{{}}}", token_env()));
        // Turning browser tabs off removes only our browser entry.
        let off = claude_config(Some(&out), DATA, None, Path::new(".mcp.json")).unwrap();
        let v: Value = serde_json::from_str(&off).unwrap();
        assert!(v["mcpServers"].get(format!("{}-agent", server_name())).is_none());
        assert!(v["mcpServers"].get("github").is_some());
        assert!(claude_config(Some("not json"), DATA, None, Path::new(".mcp.json")).is_err());
    }

    #[test]
    fn codex_replaces_only_our_tables() {
        let name = server_name();
        let existing = format!(
            "model = \"o3\"\n\n[mcp_servers.{name}]\nurl = \"http://old\"\n\n[mcp_servers.{name}.env]\nX = \"1\"\n\n[mcp_servers.other]\ncommand = \"npx\"\n"
        );
        let out = codex_config(Some(&existing), DATA, Some(AGENT), Path::new("config.toml")).unwrap();
        let t: toml::Table = out.parse().unwrap();
        assert_eq!(t["model"].as_str(), Some("o3"));
        assert_eq!(t["mcp_servers"]["other"]["command"].as_str(), Some("npx"));
        assert_eq!(t["mcp_servers"][name]["url"].as_str(), Some(DATA));
        assert!(t["mcp_servers"][name].get("env").is_none(), "old sub-table removed");
        let agent = &t["mcp_servers"][format!("{name}-agent").as_str()];
        assert_eq!(agent["bearer_token_env_var"].as_str(), Some(token_env()));
        assert!(!out.contains("http://old"));
        // Again, with browser tabs off: idempotent, and our browser table goes.
        let off = codex_config(Some(&out), DATA, None, Path::new("config.toml")).unwrap();
        assert_eq!(off.matches(&format!("[mcp_servers.{name}]")).count(), 1);
        assert!(!off.contains(&format!("{name}-agent")));
        assert!(codex_config(Some("= broken"), DATA, None, Path::new("config.toml")).is_err());
    }
}
