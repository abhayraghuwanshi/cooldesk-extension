use crate::browser_history_store::database_path;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use tauri::Emitter;

const MAX_RUNS: usize = 2_000;
const CHANGED: &str = "project-run-history-changed";

#[derive(Deserialize, Serialize)]
pub struct Launch {
    at: i64,
    folder: String,
    cwd: String,
    label: String,
    command: String,
}

#[derive(Serialize)]
pub struct ProjectRun {
    id: i64,
    #[serde(flatten)]
    launch: Launch,
    port: Option<u16>,
}

fn connect(path: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS project_command_runs (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             ran_at INTEGER NOT NULL,
             folder TEXT NOT NULL,
             cwd TEXT NOT NULL,
             label TEXT NOT NULL,
             command TEXT NOT NULL,
             port INTEGER
         );
         CREATE INDEX IF NOT EXISTS project_runs_by_time ON project_command_runs (ran_at DESC, id DESC);",
    )?;
    Ok(db)
}

fn insert_run(db: &mut Connection, run: Launch) -> rusqlite::Result<i64> {
    let tx = db.transaction()?;
    tx.execute(
        "INSERT INTO project_command_runs (ran_at, folder, cwd, label, command) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![run.at, run.folder, run.cwd, run.label, run.command],
    )?;
    let id = tx.last_insert_rowid();
    tx.execute(
        "DELETE FROM project_command_runs WHERE id IN (
             SELECT id FROM project_command_runs ORDER BY ran_at DESC, id DESC LIMIT -1 OFFSET ?1
         )",
        [MAX_RUNS],
    )?;
    tx.commit()?;
    Ok(id)
}

fn read_runs(db: &Connection) -> rusqlite::Result<Vec<ProjectRun>> {
    let mut statement = db.prepare(
        "SELECT id, ran_at, folder, cwd, label, command, port
         FROM project_command_runs ORDER BY ran_at DESC, id DESC",
    )?;
    let rows = statement.query_map([], |r| {
        Ok(ProjectRun {
            id: r.get(0)?,
            launch: Launch {
                at: r.get(1)?,
                folder: r.get(2)?,
                cwd: r.get(3)?,
                label: r.get(4)?,
                command: r.get(5)?,
            },
            port: r.get(6)?,
        })
    })?;
    rows.collect()
}

#[tauri::command]
pub async fn project_run_record(app: tauri::AppHandle, launch: Launch) -> Result<i64, String> {
    let path = database_path(&app)?;
    let id = tauri::async_runtime::spawn_blocking(move || insert_run(&mut connect(&path)?, launch))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;
    let _ = app.emit(CHANGED, ());
    Ok(id)
}

#[tauri::command]
pub async fn project_run_record_port(
    app: tauri::AppHandle,
    id: i64,
    port: u16,
) -> Result<(), String> {
    let path = database_path(&app)?;
    let updated = tauri::async_runtime::spawn_blocking(move || {
        connect(&path)?.execute(
            "UPDATE project_command_runs SET port = ?1 WHERE id = ?2 AND port IS NULL",
            params![port, id],
        )
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    if updated > 0 {
        let _ = app.emit(CHANGED, ());
    }
    Ok(())
}

#[tauri::command]
pub async fn project_run_list(app: tauri::AppHandle) -> Result<Vec<ProjectRun>, String> {
    let path = database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || read_runs(&connect(&path)?))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_commands_from_distinct_folders_keep_separate_history() {
        let mut db = connect(Path::new(":memory:")).unwrap();
        let run = |at, folder: &str| Launch {
            at,
            folder: folder.into(),
            cwd: format!("{folder}/web"),
            label: "Dev".into(),
            command: "npm run dev".into(),
        };
        let older = insert_run(&mut db, run(1000, "/projects/site")).unwrap();
        let newer = insert_run(&mut db, run(2000, "/work/site")).unwrap();
        db.execute(
            "UPDATE project_command_runs SET port = ?1 WHERE id = ?2",
            params![5173, newer],
        )
        .unwrap();
        let history = read_runs(&db).unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!((history[0].id, history[0].port), (newer, Some(5173)));
        assert_eq!(history[0].launch.folder, "/work/site");
        assert_eq!(history[0].launch.cwd, "/work/site/web");
        assert_eq!((history[1].id, history[1].port), (older, None));
    }
}
