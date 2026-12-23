// Workspace keys: a project's API keys and other secret environment values
// (OPENAI_API_KEY, STRIPE_SECRET_KEY…), kept in the system keychain — the
// macOS Keychain, Windows Credential Manager — never in the workspace
// record. The workspace only lists the key *names*; that record is readable
// by AI agents over MCP, the values are not.
//
// A value goes in once (workspace_key_set) and never comes back out to the
// web side: there is no "get" command. Shells and commands a workspace
// starts ask terminal_open to inject its keys, and the values are read here,
// straight into the child process's environment.
//
// Linux has no keychain backend here yet: setting a key says so.

use zeroize::Zeroizing;

/// The workspace keys a shell should get: read from the keychain at spawn.
#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EnvKeys {
    pub workspace_id: String,
    pub names: Vec<String>,
}

/// An environment variable name: letters, digits and _, not starting with a
/// digit (so it can't smuggle `=` or a newline into the environment).
pub fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        && name.len() <= 128
}

fn service(app: &tauri::AppHandle) -> String {
    format!("{} workspace keys", app.config().identifier)
}

fn account(workspace_id: &str, name: &str) -> String {
    format!("{workspace_id}/{name}")
}

fn check(workspace_id: &str, name: &str) -> Result<(), String> {
    if workspace_id.is_empty() || workspace_id.len() > 200 {
        return Err("Unknown workspace".into());
    }
    if !valid_name(name) {
        return Err("Use letters, digits and _ for the name, like OPENAI_API_KEY".into());
    }
    Ok(())
}

#[cfg(any(target_os = "macos", windows))]
mod store {
    use zeroize::Zeroizing;

    pub fn set(service: &str, account: &str, value: &str) -> Result<(), String> {
        keyring::Entry::new(service, account)
            .and_then(|e| e.set_password(value))
            .map_err(|e| format!("Couldn’t save to the keychain: {e}"))
    }
    /// The value, or None if there's none. Reading it can make macOS prompt.
    pub fn get(service: &str, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        match keyring::Entry::new(service, account).and_then(|e| e.get_password()) {
            Ok(value) => Ok(Some(Zeroizing::new(value))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Couldn’t read it from the keychain: {e}")),
        }
    }
    /// Whether a value is saved. Asks for the item's attributes only: macOS
    /// guards the value, so this never prompts.
    #[cfg(target_os = "macos")]
    pub fn exists(service: &str, account: &str) -> Result<bool, String> {
        use security_framework::item::{ItemClass, ItemSearchOptions};
        const NOT_FOUND: i32 = -25300; // errSecItemNotFound
        let found = ItemSearchOptions::new()
            .class(ItemClass::generic_password())
            .service(service)
            .account(account)
            .load_attributes(true)
            .limit(1i64)
            .search();
        match found {
            Ok(items) => Ok(!items.is_empty()),
            Err(e) if e.code() == NOT_FOUND => Ok(false),
            Err(e) => Err(format!("Couldn’t check the keychain: {e}")),
        }
    }
    /// Credential Manager never prompts, so reading is fine.
    #[cfg(windows)]
    pub fn exists(service: &str, account: &str) -> Result<bool, String> {
        get(service, account).map(|value| value.is_some())
    }
    pub fn delete(service: &str, account: &str) -> Result<(), String> {
        match keyring::Entry::new(service, account).and_then(|e| e.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Couldn’t remove it from the keychain: {e}")),
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod store {
    use zeroize::Zeroizing;
    const UNSUPPORTED: &str = "Workspace keys need a system keychain, which isn’t supported on this system yet";
    pub fn set(_: &str, _: &str, _: &str) -> Result<(), String> { Err(UNSUPPORTED.into()) }
    pub fn get(_: &str, _: &str) -> Result<Option<Zeroizing<String>>, String> { Ok(None) }
    pub fn exists(_: &str, _: &str) -> Result<bool, String> { Ok(false) }
    pub fn delete(_: &str, _: &str) -> Result<(), String> { Ok(()) }
}

/// Save (or replace) a key's value in the keychain.
#[tauri::command]
pub fn workspace_key_set(app: tauri::AppHandle, workspace_id: String, name: String, value: String) -> Result<(), String> {
    let value = Zeroizing::new(value);
    check(&workspace_id, &name)?;
    if value.is_empty() {
        return Err("The value is empty".into());
    }
    store::set(&service(&app), &account(&workspace_id, &name), &value)
}

/// Remove a key's value from the keychain (a missing one is fine).
#[tauri::command]
pub fn workspace_key_delete(app: tauri::AppHandle, workspace_id: String, name: String) -> Result<(), String> {
    check(&workspace_id, &name)?;
    store::delete(&service(&app), &account(&workspace_id, &name))
}

/// Which of `names` have a value saved: one bool per name, or None where the
/// keychain couldn't say. Never reads the values, so opening a workspace's
/// tools never brings up a keychain prompt. (`async`: off the main thread.)
#[tauri::command(async)]
pub fn workspace_key_status(app: tauri::AppHandle, workspace_id: String, names: Vec<String>) -> Vec<Option<bool>> {
    let service = service(&app);
    names
        .iter()
        .map(|name| {
            if check(&workspace_id, name).is_err() {
                return Some(false);
            }
            store::exists(&service, &account(&workspace_id, name))
                .map_err(|e| log::warn!("[Keys] {name}: {e}"))
                .ok()
        })
        .collect()
}

/// The (name, value) pairs to put in a shell's environment. Names without a
/// saved value are skipped, and so (with a warning in the log) are ones the
/// keychain refused.
pub fn env_for(app: &tauri::AppHandle, keys: &EnvKeys) -> Vec<(String, Zeroizing<String>)> {
    let service = service(app);
    keys.names
        .iter()
        .filter(|name| check(&keys.workspace_id, name).is_ok())
        .filter_map(|name| match store::get(&service, &account(&keys.workspace_id, name)) {
            Ok(value) => value.map(|v| (name.clone(), v)),
            Err(e) => {
                log::warn!("[Keys] a shell started without {name}: {e}");
                None
            }
        })
        .collect()
}
