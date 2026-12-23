use crate::sidecar::cooldesk::{default_roots, display_path, walk_project_dirs};
use serde::Serialize;
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
};

const SOURCES: &[&str] = &[
    "package.json",
    ".vscode/tasks.json",
    ".cursor/tasks.json",
    ".zed/tasks.json",
    ".cooldesk/commands.json",
];
const MAX_BYTES: u64 = 512 * 1024;

#[derive(Serialize)]
pub struct CommandSource {
    path: &'static str,
    content: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
pub struct ProjectSources {
    folder: String,
    sources: Vec<CommandSource>,
    package_manager: &'static str,
    extra_commands: Vec<ProjectCommand>,
}

fn read_source(folder: &Path, path: &'static str) -> Option<CommandSource> {
    let target = folder.join(path);
    let metadata = match fs::metadata(&target) {
        Ok(metadata) => Ok(metadata),
        Err(error) if error.kind() == ErrorKind::NotFound => return None,
        Err(error) => Err(error.to_string()),
    };

    let content = metadata.and_then(|metadata| {
        if !metadata.is_file() || metadata.len() > MAX_BYTES {
            return Err("Expected a regular file up to 512 KB".into());
        }
        let mut bytes = Vec::new();
        File::open(&target)
            .and_then(|file| file.take(MAX_BYTES + 1).read_to_end(&mut bytes))
            .map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("File exceeds 512 KB".into());
        }
        String::from_utf8(bytes).map_err(|_| "File is not valid UTF-8".into())
    });

    Some(match content {
        Ok(content) => CommandSource {
            path,
            content: Some(content),
            error: None,
        },
        Err(error) => CommandSource {
            path,
            content: None,
            error: Some(error),
        },
    })
}

#[derive(Serialize)]
struct ProjectCommand {
    label: String,
    command: String,
    source: &'static str,
}

fn plain_target(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        && name.bytes().all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}

fn extra_commands(folder: &Path) -> Vec<ProjectCommand> {
    let mut commands = Vec::new();
    if let Some(text) = read_source(folder, "Makefile").and_then(|s| s.content) {
        let mut targets = BTreeSet::new();
        for line in text.lines().filter(|s| !s.starts_with(['\t', '#'])) {
            if let Some((names, deps)) = line.split_once(':') {
                if deps.starts_with('=') || names.contains('=') { continue; }
                targets.extend(names.split_whitespace().filter(|n| plain_target(n)));
            }
        }
        commands.extend(targets.into_iter().map(|name| ProjectCommand {
            label: name.into(), command: format!("make {name}"), source: "Makefile",
        }));
    }
    if let Some(config) = read_source(folder, "Cargo.toml").and_then(|s| s.content)
        .and_then(|s| s.parse::<toml::Value>().ok()) {
        let mut bins = BTreeSet::new();
        if let Some(declared) = config.get("bin").and_then(toml::Value::as_array) {
            bins.extend(declared.iter().filter_map(|b| b.get("name")?.as_str().map(String::from)));
        }
        if let Some(pkg) = config.get("package").filter(|p| p.get("autobins").and_then(toml::Value::as_bool) != Some(false)) {
            if folder.join("src/main.rs").is_file() {
                if let Some(name) = pkg.get("name").and_then(toml::Value::as_str) { bins.insert(name.into()); }
            }
            if let Ok(entries) = fs::read_dir(folder.join("src/bin")) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let name = if path.is_file() && path.extension().is_some_and(|ext| ext == "rs") { path.file_stem() }
                        else if path.join("main.rs").is_file() { path.file_name() } else { None };
                    if let Some(name) = name.and_then(|n| n.to_str()) { bins.insert(name.into()); }
                }
            }
        }
        commands.extend(bins.into_iter().filter(|n| plain_target(n)).map(|name| ProjectCommand {
            command: format!("cargo run --bin {name}"), label: name, source: "Cargo.toml",
        }));
    }
    commands
}

fn scan_folder(folder: &Path) -> Result<ProjectSources, String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Choose an existing project folder.".into());
    }
    let package_manager = [
        ("pnpm-lock.yaml", "pnpm"),
        ("yarn.lock", "yarn"),
        ("bun.lock", "bun"),
        ("bun.lockb", "bun"),
    ]
    .into_iter()
    .find(|(lockfile, _)| folder.join(lockfile).is_file())
    .map_or("npm", |(_, manager)| manager);

    Ok(ProjectSources {
        folder: folder.to_string_lossy().into_owned(),
        sources: SOURCES
            .iter()
            .filter_map(|path| read_source(folder, path))
            .collect(),
        package_manager,
        extra_commands: extra_commands(folder),
    })
}

const DISCOVERY_BUDGET: usize = 2_000;

fn discover_folders(context: Option<PathBuf>, mut roots: Vec<PathBuf>) -> Vec<String> {
    // Common project directories get priority over the home directory itself.
    let home = if roots.is_empty() {
        None
    } else {
        Some(roots.remove(0))
    };
    let mut found = BTreeSet::new();
    let mut budget = DISCOVERY_BUDGET;
    let mut visit = |dir: &Path| {
        if SOURCES.iter().chain(["Makefile", "Cargo.toml"].iter()).any(|source| dir.join(source).is_file()) {
            let canonical = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
            found.insert(display_path(&canonical));
        }
    };
    if let Some(folder) = context.filter(|path| path.is_absolute() && path.is_dir()) {
        walk_project_dirs(&folder, 1, &mut budget, &mut visit);
    }
    for root in roots {
        walk_project_dirs(&root, 2, &mut budget, &mut visit);
    }
    if let Some(home) = home {
        walk_project_dirs(&home, 1, &mut budget, &mut visit);
    }
    found.into_iter().collect()
}

#[tauri::command]
pub async fn discover_command_projects(context: Option<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        discover_folders(context.map(PathBuf::from), default_roots())
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn scan_project_commands(folder: String) -> Result<ProjectSources, String> {
    tauri::async_runtime::spawn_blocking(move || scan_folder(Path::new(&folder)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn validate_project_command_cwd(folder: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&folder);
        if path.is_absolute() && path.is_dir() {
            Ok(())
        } else {
            Err(format!("Working directory is unavailable: {folder}"))
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_make_targets_and_cargo_binaries_without_executing_project_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("Makefile"), ".PHONY: test\nbuild test: inputs\n\ttool: --flag\nVAR := value\n").unwrap();
        fs::write(root.join("Cargo.toml"), "[package]\nname = 'atlas'\nversion = '0.1.0'\n[[bin]]\nname = 'watch'\npath = 'watch.rs'\n").unwrap();
        fs::create_dir(root.join("src")).unwrap();
        fs::write(root.join("src/main.rs"), "").unwrap();
        let commands: Vec<_> = extra_commands(root).into_iter().map(|row| row.command).collect();
        assert_eq!(commands, ["make build", "make test", "cargo run --bin atlas", "cargo run --bin watch"]);
    }

    #[test]
    fn discovery_finds_project_configs_and_skips_dependency_directories() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().join("home");
        let projects = home.join("projects");
        let app = projects.join("app");
        let editor = projects.join("editor");
        let dependency = app.join("node_modules/dependency");
        fs::create_dir_all(editor.join(".vscode")).unwrap();
        fs::create_dir_all(&dependency).unwrap();
        fs::write(app.join("package.json"), r#"{"scripts":{"dev":"vite"}}"#).unwrap();
        fs::write(editor.join(".vscode/tasks.json"), "{}").unwrap();
        fs::write(dependency.join("package.json"), "{}").unwrap();

        let found = discover_folders(Some(app.clone()), vec![home, projects]);
        assert_eq!(
            found,
            [app, editor].map(|path| display_path(&path.canonicalize().unwrap()))
        );
    }
}
