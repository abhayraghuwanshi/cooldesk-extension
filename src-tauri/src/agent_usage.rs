//! What an AI CLI running in a Kaze shell has used since it started there:
//! tokens, and cost or plan limits where the CLI records them. Read from the
//! CLI's own local logs (only their usage numbers, never what was said), for
//! the home page's Shells cards (terminal.rs terminal_overview).
//!
//! - Claude Code: `~/.claude/projects/<folder>/*.jsonl`, one line per API
//!   reply with its `usage`. A reply is written several times as it streams,
//!   so each (message id, request id) counts once.
//! - Codex: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`: a running
//!   session total per `token_count` event, and the plan's rate limits.
//! - opencode: `~/.local/share/opencode/opencode.db`, per-session totals
//!   (with cost) in `session_v2`.
//!
//! Logs are read incrementally (only bytes added since the last look) so the
//! home page can ask every few seconds. A format this doesn't know gives no
//! usage rather than a wrong one.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

#[derive(Serialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentUsage {
    /// Fresh input (not read from the prompt cache).
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    /// US dollars, only when the CLI records it (opencode).
    pub cost: Option<f64>,
    /// Sessions it covers (a new chat or /clear starts another).
    pub sessions: u32,
    /// The plan's rolling limits, when the CLI logs them (Codex): account-wide,
    /// not this shell's.
    pub limits: Vec<PlanLimit>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanLimit {
    pub used_percent: f32,
    pub window_minutes: u32,
    /// Unix seconds.
    pub resets_at: Option<i64>,
}

/// `cli` is the launcher's name (claude, codex, opencode), `cwd` the folder
/// it runs in, `since_ms` when it started (Unix ms).
pub fn usage(cli: &str, cwd: &str, since_ms: i64) -> Option<AgentUsage> {
    let home = dirs::home_dir()?;
    match cli {
        "claude" => claude(&home.join(".claude").join("projects"), cwd, since_ms),
        "codex" => codex(&home.join(".codex").join("sessions"), cwd, since_ms),
        "opencode" => opencode(&home.join(".local/share/opencode/opencode.db"), cwd, since_ms),
        _ => None,
    }
}

fn modified_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn rfc3339_ms(value: &serde_json::Value) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(value.as_str()?).ok().map(|t| t.timestamp_millis())
}

fn num(value: &serde_json::Value, key: &str) -> u64 {
    value.get(key).and_then(|v| v.as_u64()).unwrap_or(0)
}

/// A log shorter than what was read of it was rewritten: read it afresh.
fn rewritten(meta: &std::fs::Metadata, offset: u64) -> bool {
    meta.len() < offset
}

/// Feeds each complete line added to `path` since `offset` to `line`, and
/// moves `offset` past them (a half-written last line waits for next time).
fn read_new_lines(path: &Path, offset: &mut u64, mut line: impl FnMut(&str)) {
    let Ok(mut file) = std::fs::File::open(path) else { return };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    if len <= *offset || file.seek(SeekFrom::Start(*offset)).is_err() {
        return;
    }
    let mut buf = Vec::with_capacity((len - *offset).min(64 << 20) as usize);
    if file.take(64 << 20).read_to_end(&mut buf).is_err() {
        return;
    }
    let Some(end) = buf.iter().rposition(|b| *b == b'\n') else { return };
    for raw in buf[..end].split(|b| *b == b'\n') {
        if let Ok(text) = std::str::from_utf8(raw) {
            line(text);
        }
    }
    *offset += end as u64 + 1;
}

// ── Claude Code ─────────────────────────────────────────────────────────────

#[derive(Default)]
struct ClaudeFile {
    offset: u64,
    seen: HashSet<String>,
    /// (when, input, output, cache read, cache write) per reply.
    replies: Vec<(i64, u64, u64, u64, u64)>,
}

fn claude_files() -> &'static Mutex<HashMap<PathBuf, ClaudeFile>> {
    static FILES: OnceLock<Mutex<HashMap<PathBuf, ClaudeFile>>> = OnceLock::new();
    FILES.get_or_init(Default::default)
}

/// Claude Code's folder for a project: its path with every character but
/// letters, digits and '-' made '-' (`/Users/me/site` → `-Users-me-site`).
fn claude_dir_name(cwd: &str) -> String {
    cwd.trim_end_matches('/').chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '-' }).collect()
}

fn claude_reply(line: &str) -> Option<(String, (i64, u64, u64, u64, u64))> {
    // Most lines aren't replies: skip them before parsing.
    if !line.contains("\"usage\"") || !line.contains("\"assistant\"") {
        return None;
    }
    let entry: serde_json::Value = serde_json::from_str(line).ok()?;
    if entry.get("type")?.as_str()? != "assistant" {
        return None;
    }
    let message = entry.get("message")?;
    let usage = message.get("usage")?;
    let id = format!(
        "{}|{}",
        message.get("id").and_then(|v| v.as_str()).unwrap_or(""),
        entry.get("requestId").and_then(|v| v.as_str()).unwrap_or("")
    );
    let at = entry.get("timestamp").and_then(rfc3339_ms)?;
    Some((
        id,
        (at, num(usage, "input_tokens"), num(usage, "output_tokens"), num(usage, "cache_read_input_tokens"), num(usage, "cache_creation_input_tokens")),
    ))
}

fn claude(root: &Path, cwd: &str, since_ms: i64) -> Option<AgentUsage> {
    let dir = root.join(claude_dir_name(cwd));
    let mut total = AgentUsage::default();
    let mut files = claude_files().lock().ok()?;
    for entry in std::fs::read_dir(&dir).ok()?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|x| x.to_str()) != Some("jsonl") {
            continue;
        }
        // A session last written before the CLI started isn't this run's.
        let Ok(meta) = entry.metadata() else { continue };
        if modified_ms(&meta) < since_ms {
            continue;
        }
        let file = files.entry(path.clone()).or_default();
        if rewritten(&meta, file.offset) {
            *file = ClaudeFile::default();
        }
        let ClaudeFile { offset, seen, replies } = file;
        read_new_lines(&path, offset, |line| {
            if let Some((id, reply)) = claude_reply(line) {
                if seen.insert(id) {
                    replies.push(reply);
                }
            }
        });
        let mut counted = false;
        for (at, input, output, cache_read, cache_write) in &file.replies {
            if *at >= since_ms {
                total.input += input;
                total.output += output;
                total.cache_read += cache_read;
                total.cache_write += cache_write;
                counted = true;
            }
        }
        total.sessions += counted as u32;
    }
    (total.sessions > 0).then_some(total)
}

// ── Codex ───────────────────────────────────────────────────────────────────

#[derive(Default, Clone, Copy)]
struct CodexTotals {
    input: u64,
    cached: u64,
    cache_write: u64,
    output: u64,
}

#[derive(Default)]
struct CodexFile {
    offset: u64,
    cwd: Option<String>,
    /// The session's running total at each `token_count`, by time.
    totals: Vec<(i64, CodexTotals)>,
    limits: Option<(i64, Vec<PlanLimit>)>,
}

fn codex_files() -> &'static Mutex<HashMap<PathBuf, CodexFile>> {
    static FILES: OnceLock<Mutex<HashMap<PathBuf, CodexFile>>> = OnceLock::new();
    FILES.get_or_init(Default::default)
}

fn codex_line(file: &mut CodexFile, line: &str) {
    let is_meta = line.contains("\"session_meta\"");
    if !is_meta && !line.contains("\"token_count\"") {
        return;
    }
    let Ok(entry) = serde_json::from_str::<serde_json::Value>(line) else { return };
    let Some(payload) = entry.get("payload") else { return };
    if is_meta && entry.get("type").and_then(|v| v.as_str()) == Some("session_meta") {
        file.cwd = payload.get("cwd").and_then(|v| v.as_str()).map(str::to_string);
        return;
    }
    if payload.get("type").and_then(|v| v.as_str()) != Some("token_count") {
        return;
    }
    let at = entry.get("timestamp").and_then(rfc3339_ms).unwrap_or(0);
    if let Some(t) = payload.get("info").and_then(|i| i.get("total_token_usage")) {
        file.totals.push((
            at,
            CodexTotals {
                input: num(t, "input_tokens"),
                cached: num(t, "cached_input_tokens"),
                cache_write: num(t, "cache_write_input_tokens"),
                output: num(t, "output_tokens"),
            },
        ));
    }
    if let Some(rates) = payload.get("rate_limits") {
        let limits: Vec<PlanLimit> = ["primary", "secondary"]
            .iter()
            .filter_map(|k| rates.get(*k))
            .filter_map(|r| {
                Some(PlanLimit {
                    used_percent: r.get("used_percent")?.as_f64()? as f32,
                    window_minutes: r.get("window_minutes")?.as_u64()? as u32,
                    resets_at: r.get("resets_at").and_then(|v| v.as_i64()),
                })
            })
            .collect();
        if !limits.is_empty() {
            file.limits = Some((at, limits));
        }
    }
}

fn codex(root: &Path, cwd: &str, since_ms: i64) -> Option<AgentUsage> {
    use chrono::{Duration, Local, TimeZone};
    // Rollouts are filed by local date: the days since the CLI started (a
    // day early for the time zone), at most two weeks.
    let today = Local::now().date_naive();
    let start = Local.timestamp_millis_opt(since_ms).single().map(|t| t.date_naive()).unwrap_or(today) - Duration::days(1);
    let start = start.max(today - Duration::days(14));
    let mut total = AgentUsage::default();
    let mut latest_limits: Option<(i64, Vec<PlanLimit>)> = None;
    let mut files = codex_files().lock().ok()?;
    let mut day = start;
    while day <= today {
        let dir = root.join(day.format("%Y/%m/%d").to_string());
        day += Duration::days(1);
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|x| x.to_str()) != Some("jsonl") {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            if modified_ms(&meta) < since_ms {
                continue;
            }
            let file = files.entry(path.clone()).or_default();
            if rewritten(&meta, file.offset) {
                *file = CodexFile::default();
            }
            let mut offset = file.offset;
            read_new_lines(&path, &mut offset, |line| codex_line(file, line));
            file.offset = offset;
            if file.cwd.as_deref().map(|c| c.trim_end_matches('/')) != Some(cwd.trim_end_matches('/')) {
                continue;
            }
            // This run's share: the last total less the one before it started
            // (a resumed session carries its earlier use).
            let Some((_, last)) = file.totals.last().copied() else { continue };
            let before = file.totals.iter().rev().find(|(at, _)| *at < since_ms).map(|(_, t)| *t).unwrap_or_default();
            if file.totals.iter().all(|(at, _)| *at < since_ms) {
                continue;
            }
            let fresh_input = |t: CodexTotals| t.input.saturating_sub(t.cached);
            total.input += fresh_input(last).saturating_sub(fresh_input(before));
            total.cache_read += last.cached.saturating_sub(before.cached);
            total.cache_write += last.cache_write.saturating_sub(before.cache_write);
            total.output += last.output.saturating_sub(before.output);
            total.sessions += 1;
            if let Some((at, limits)) = &file.limits {
                if latest_limits.as_ref().map_or(true, |(seen, _)| at > seen) {
                    latest_limits = Some((*at, limits.clone()));
                }
            }
        }
    }
    total.limits = latest_limits.map(|(_, l)| l).unwrap_or_default();
    (total.sessions > 0).then_some(total)
}

// ── opencode ────────────────────────────────────────────────────────────────

fn opencode(db: &Path, cwd: &str, since_ms: i64) -> Option<AgentUsage> {
    use rusqlite::{params, Connection, OpenFlags};
    if !db.exists() {
        return None;
    }
    let conn = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok()?;
    let _ = conn.busy_timeout(std::time::Duration::from_millis(250));
    let cwd = cwd.trim_end_matches('/');
    conn.query_row(
        "SELECT count(*), coalesce(sum(cost), 0), coalesce(sum(tokens_input), 0),
                coalesce(sum(tokens_output) + sum(tokens_reasoning), 0),
                coalesce(sum(tokens_cache_read), 0), coalesce(sum(tokens_cache_write), 0)
         FROM session_v2 WHERE (directory = ?1 OR directory = ?1 || '/') AND time_updated >= ?2",
        params![cwd, since_ms],
        |r| {
            Ok(AgentUsage {
                sessions: r.get::<_, i64>(0)? as u32,
                cost: Some(r.get::<_, f64>(1)?),
                input: r.get::<_, i64>(2)? as u64,
                output: r.get::<_, i64>(3)? as u64,
                cache_read: r.get::<_, i64>(4)? as u64,
                cache_write: r.get::<_, i64>(5)? as u64,
                limits: vec![],
            })
        },
    )
    .ok()
    .filter(|u| u.sessions > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kaze-usage-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn claude_counts_each_reply_once_and_only_since_start() {
        let root = scratch("claude");
        let dir = root.join(claude_dir_name("/Users/me/my.site"));
        assert!(dir.ends_with("-Users-me-my-site"));
        std::fs::create_dir_all(&dir).unwrap();
        let reply = |id: &str, at: &str, out: u64| {
            format!(r#"{{"type":"assistant","requestId":"r-{id}","timestamp":"{at}","message":{{"id":"m-{id}","usage":{{"input_tokens":2,"output_tokens":{out},"cache_read_input_tokens":100,"cache_creation_input_tokens":10}}}}}}"#)
        };
        let file = dir.join("s1.jsonl");
        let lines = [
            reply("old", "2026-12-18T10:00:00Z", 999), // before the CLI started
            r#"{"type":"user","message":{"content":"hi"}}"#.to_string(),
            reply("a", "2026-12-18T12:00:00Z", 30),
            reply("a", "2026-12-18T12:00:00Z", 30), // the same reply, written again
            reply("b", "2026-12-18T12:01:00Z", 50),
        ];
        std::fs::write(&file, lines.join("\n") + "\n").unwrap();
        let since = chrono::DateTime::parse_from_rfc3339("2026-12-18T11:00:00Z").unwrap().timestamp_millis();
        let u = claude(&root, "/Users/me/my.site", since).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.sessions), (4, 80, 200, 20, 1));
        // Appended later, half a line at first: only whole lines count.
        let mut f = std::fs::OpenOptions::new().append(true).open(&file).unwrap();
        std::io::Write::write_all(&mut f, reply("c", "2026-12-18T12:02:00Z", 20).as_bytes()).unwrap();
        assert_eq!(claude(&root, "/Users/me/my.site", since).unwrap().output, 80);
        std::io::Write::write_all(&mut f, b"\n").unwrap();
        assert_eq!(claude(&root, "/Users/me/my.site", since).unwrap().output, 100);
        assert!(claude(&root, "/Users/me/elsewhere", since).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn codex_takes_this_runs_share_of_the_session_total() {
        let root = scratch("codex");
        let today = chrono::Local::now();
        let dir = root.join(today.format("%Y/%m/%d").to_string());
        std::fs::create_dir_all(&dir).unwrap();
        let at = |mins: i64| (today - chrono::Duration::minutes(mins)).to_rfc3339();
        let count = |mins: i64, input: u64, cached: u64, output: u64| {
            format!(r#"{{"timestamp":"{}","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":{input},"cached_input_tokens":{cached},"output_tokens":{output}}}}},"rate_limits":{{"primary":{{"used_percent":42.0,"window_minutes":300,"resets_at":1797618511}}}}}}}}"#, at(mins))
        };
        let lines = [
            format!(r#"{{"timestamp":"{}","type":"session_meta","payload":{{"cwd":"/Users/me/app","id":"x"}}}}"#, at(120)),
            count(90, 1000, 800, 50), // before this run (a resumed session)
            count(10, 3000, 2000, 150),
            count(5, 5000, 3500, 250),
        ];
        std::fs::write(dir.join("rollout-x.jsonl"), lines.join("\n") + "\n").unwrap();
        let since = (today - chrono::Duration::minutes(30)).timestamp_millis();
        let u = codex(&root, "/Users/me/app", since).unwrap();
        // Fresh input 1500 - 200, cached 3500 - 800, output 250 - 50.
        assert_eq!((u.input, u.cache_read, u.output, u.sessions), (1300, 2700, 200, 1));
        assert_eq!(u.limits, vec![PlanLimit { used_percent: 42.0, window_minutes: 300, resets_at: Some(1797618511) }]);
        assert!(codex(&root, "/Users/me/other", since).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn opencode_sums_the_folders_sessions_since_start() {
        let root = scratch("opencode");
        let db = root.join("opencode.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE session_v2 (id text, directory text, cost real, tokens_input integer, tokens_output integer,
               tokens_reasoning integer, tokens_cache_read integer, tokens_cache_write integer, time_updated integer);
             INSERT INTO session_v2 VALUES
               ('a', '/Users/me/app', 0.25, 100, 40, 10, 500, 20, 2000),
               ('b', '/Users/me/app', 0.10, 50, 10, 0, 100, 0, 3000),
               ('old', '/Users/me/app', 9.0, 9, 9, 9, 9, 9, 500),
               ('c', '/Users/me/other', 1.0, 1, 1, 1, 1, 1, 3000);",
        )
        .unwrap();
        drop(conn);
        let u = opencode(&db, "/Users/me/app", 1000).unwrap();
        assert_eq!((u.sessions, u.input, u.output, u.cache_read, u.cache_write), (2, 150, 60, 600, 20));
        assert!((u.cost.unwrap() - 0.35).abs() < 1e-9);
        assert!(opencode(&db, "/Users/me/none", 1000).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }
}
