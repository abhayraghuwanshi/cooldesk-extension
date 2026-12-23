use rusqlite::{params, Connection};
use serde_json::Value;
use std::{collections::HashSet, path::PathBuf, time::Duration};
use tauri::{Emitter, Manager};

pub(crate) fn database_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("browser.sqlite3"))
}

pub(crate) fn connect(path: PathBuf) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS history_events (
             id TEXT PRIMARY KEY,
             occurred_at INTEGER NOT NULL,
             entry_json TEXT NOT NULL
         );
         CREATE INDEX IF NOT EXISTS history_by_time ON history_events (occurred_at DESC, id DESC);",
    )?;
    Ok(db)
}

#[tauri::command]
pub async fn browser_history_store(
    app: tauri::AppHandle,
    entries: Vec<Value>,
) -> Result<(), String> {
    if entries.len() > 300 {
        return Err("History batch is too large".into());
    }
    let path = database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let write = || -> rusqlite::Result<()> {
            let mut db = connect(path)?;
            let tx = db.transaction()?;
            for entry in entries {
                let Some(id) = entry.get("id").and_then(Value::as_str) else { continue };
                let Some(at) = entry.get("at").and_then(Value::as_i64) else { continue };
                let Some(label) = entry.get("label").and_then(Value::as_str) else { continue };
                if !id.starts_with("cooldesk.browse.change.v1.") || id.len() > 128 || label.trim().is_empty() {
                    continue;
                }
                tx.execute(
                    "INSERT OR IGNORE INTO history_events (id, occurred_at, entry_json) VALUES (?1, ?2, ?3)",
                    params![id, at, entry.to_string()],
                )?;
            }
            trim_history(&tx)?;
            tx.commit()
        };
        write().map_err(|error| error.to_string())
    }).await.map_err(|error| error.to_string())??;
    let _ = app.emit("browser-history-changed", ());
    Ok(())
}

#[tauri::command]
pub async fn browser_history_list(
    app: tauri::AppHandle,
    visit_limit: Option<usize>,
) -> Result<Vec<Value>, String> {
    let path = database_path(&app)?;
    let visit_limit = visit_limit.map(|limit| limit.clamp(1, 50));
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<Value>, String> {
        connect(path)
            .and_then(|db| read_history(&db, visit_limit))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn read_history(db: &Connection, visit_limit: Option<usize>) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT entry_json FROM history_events ORDER BY occurred_at DESC, id DESC",
    )?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    for row in rows {
        let Ok(entry) = serde_json::from_str::<Value>(&row?) else { continue };
        if visit_limit.is_some() {
            if entry["kind"].as_str() != Some("visit") {
                continue;
            }
            let Some(url) = entry["url"].as_str() else { continue };
            if !seen.insert(url.to_owned()) {
                continue;
            }
        }
        entries.push(entry);
        if visit_limit.is_some_and(|limit| entries.len() == limit) {
            break;
        }
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn recent_visits_take_the_newest_distinct_pages() {
        let db = connect(":memory:".into()).unwrap();
        for (id, at, kind, url) in [
            ("older", 1, "visit", "https://example.test/c"),
            ("other", 2, "visit", "https://example.test/b"),
            ("repeat", 3, "visit", "https://example.test/a"),
            ("recent", 4, "visit", "https://example.test/a"),
            ("tab", 5, "tab", "https://example.test/ignored"),
        ] {
            let entry = json!({ "id": id, "kind": kind, "url": url });
            db.execute(
                "INSERT INTO history_events (id, occurred_at, entry_json) VALUES (?1, ?2, ?3)",
                params![id, at, entry.to_string()],
            ).unwrap();
        }
        let visits = read_history(&db, Some(2)).unwrap();
        assert_eq!(visits.len(), 2);
        assert_eq!(visits[0]["id"], "recent");
        assert_eq!(visits[1]["id"], "other");
        assert_eq!(read_history(&db, None).unwrap().len(), 5);
    }
}

pub(crate) fn trim_history(tx: &rusqlite::Transaction<'_>) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM history_events WHERE id IN (
             SELECT id FROM history_events ORDER BY occurred_at DESC, id DESC LIMIT -1 OFFSET 10000
         )",
        [],
    )?;
    Ok(())
}
