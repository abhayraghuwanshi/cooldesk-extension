// The `guide` tool on every MCP connection (/mcp, /mcp/edit, /mcp/browser):
// what an agent can do in the app, as docs it can ask for one topic at a time.
//
// The prose is docs/AGENT_GUIDE.md (people read the same file); each `## topic`
// section is one answer. The tool reference is built from the connection's
// live tool list, so it can't drift from what the server really offers.

use serde_json::{json, Value};

const GUIDE: &str = include_str!("../../../docs/AGENT_GUIDE.md");
const BROWSER_GUIDE: &str = "";

/// Which connection is asking: the guide says what's here and what's not.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Here {
    Read,
    Edit,
}

impl Here {
    fn path(self) -> &'static str {
        match self {
            Here::Read => "/mcp",
            Here::Edit => "/mcp/edit",
        }
    }
    fn tools(self) -> Value {
        match self {
            Here::Read => crate::sidecar::mcp::tool_list(false),
            Here::Edit => crate::sidecar::mcp::tool_list(true),
        }
    }
}

fn app_name() -> &'static str {
    if option_env!("VITE_STANDALONE_SURFACE") == Some("browser") { "Kaze Browser" } else { "CoolDesk" }
}

/// The written topics, in file order: (id, text without its heading).
fn sections() -> Vec<(&'static str, &'static str)> {
    // A browser topic replaces the shared one of the same name.
    let mut seen = std::collections::HashSet::new();
    [BROWSER_GUIDE, GUIDE]
        .into_iter()
        .flat_map(|guide| guide.split("\n## ").skip(1))
        .filter_map(|part| {
            let (head, body) = part.split_once('\n')?;
            Some((head.split_whitespace().next()?, body.trim()))
        })
        .filter(|(id, _)| seen.insert(*id))
        .collect()
}

fn topics() -> Vec<&'static str> {
    let mut all: Vec<&str> = sections().into_iter().map(|(id, _)| id).collect();
    all.push("tools");
    all
}

pub fn tool() -> Value {
    json!({
        "name": "guide",
        "description": format!("Start here: what you can do in {} through this connection and the others, \
how to use the tools well, and what's off limits. Without a topic: an overview and this connection's tools.", app_name()),
        "inputSchema": { "type": "object", "properties": {
            "topic": { "type": "string", "enum": topics(), "description": "One part of the guide; tools lists every tool here with its parameters." },
        } },
        "annotations": { "readOnlyHint": true },
    })
}

/// First sentence of a tool description, for the overview's list.
fn gist(description: &str) -> String {
    let end = description.find(". ").map(|i| i + 1).unwrap_or(description.len());
    let first = &description[..end];
    if first.chars().count() > 160 { format!("{}…", first.chars().take(159).collect::<String>()) } else { first.to_string() }
}

fn tool_names(here: Here) -> Vec<(String, String)> {
    here.tools()
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| Some((t.get("name")?.as_str()?.to_string(), t.get("description").and_then(|d| d.as_str()).unwrap_or("").to_string())))
        .filter(|(name, _)| name != "guide")
        .collect()
}

/// Every tool on this connection with its parameters.
fn reference(here: Here) -> String {
    let mut out = vec![format!("Tools on {} ({}):", here.path(), app_name())];
    for tool in here.tools().as_array().into_iter().flatten() {
        let name = tool.get("name").and_then(|v| v.as_str()).unwrap_or("");
        if name == "guide" {
            continue;
        }
        out.push(format!("\n### {name}\n{}", tool.get("description").and_then(|v| v.as_str()).unwrap_or("")));
        let schema = tool.get("inputSchema").cloned().unwrap_or(Value::Null);
        let required: Vec<&str> = schema.get("required").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|v| v.as_str()).collect();
        let Some(props) = schema.get("properties").and_then(|v| v.as_object()).filter(|p| !p.is_empty()) else {
            out.push("No parameters.".into());
            continue;
        };
        for (param, spec) in props {
            let kind = spec.get("type").and_then(|v| v.as_str()).unwrap_or("any");
            let choices = spec.get("enum").and_then(|v| v.as_array()).map(|e| {
                format!(" one of {}", e.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join(", "))
            });
            let about = spec.get("description").and_then(|v| v.as_str()).map(|d| format!(": {d}")).unwrap_or_default();
            out.push(format!(
                "- `{param}` ({kind}{}{}){about}",
                if required.contains(&param.as_str()) { ", required" } else { "" },
                choices.unwrap_or_default()
            ));
        }
    }
    out.join("\n")
}

pub fn render(here: Here, topic: Option<&str>) -> String {
    let topic = topic.map(str::trim).filter(|t| !t.is_empty()).unwrap_or("overview").to_lowercase();
    let text = if topic == "tools" {
        reference(here)
    } else if let Some((_, body)) = sections().into_iter().find(|(id, _)| *id == topic) {
        let mut text = body.to_string();
        if topic == "overview" {
            text.push_str(&format!("\n\nYou are on `{}`. Its tools:\n", here.path()));
            for (name, description) in tool_names(here) {
                text.push_str(&format!("- `{name}`: {}\n", gist(&description)));
            }
        }
        text
    } else {
        format!("No topic \"{topic}\". Topics: {}.", topics().join(", "))
    };
    text.replace("{app}", app_name())
}

// ── The same tools, for the MCP page (AiConnections' Tools section) ───────
// The page can't ask the server itself (any request with an Origin is
// refused), so the app hands it the live lists.

/// The app's own name in a description shown to the user. The literal
/// `[CoolDesk]` marker stays: it's what top_processes prints.
fn brand(text: &str) -> String {
    if app_name() == "CoolDesk" {
        return text.to_string();
    }
    text.replace("[CoolDesk]", "\u{0}").replace("CoolDesk", "Kaze").replace('\u{0}', "[CoolDesk]")
}

fn docs_of(tools: &Value, skip: &[String]) -> Vec<Value> {
    tools
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|tool| {
            let name = tool.get("name")?.as_str()?;
            if skip.iter().any(|s| s == name) {
                return None;
            }
            let schema = tool.get("inputSchema").cloned().unwrap_or(Value::Null);
            let required: Vec<&str> = schema.get("required").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|v| v.as_str()).collect();
            let params: Vec<Value> = schema
                .get("properties")
                .and_then(|v| v.as_object())
                .into_iter()
                .flatten()
                .map(|(param, spec)| json!({
                    "name": param,
                    "type": spec.get("type").and_then(|v| v.as_str()).unwrap_or("any"),
                    "required": required.contains(&param.as_str()),
                    "choices": spec.get("enum").cloned().unwrap_or(Value::Null),
                    "about": spec.get("description").and_then(|v| v.as_str()).map(brand),
                }))
                .collect();
            let description = brand(tool.get("description").and_then(|v| v.as_str()).unwrap_or(""));
            Some(json!({ "name": name, "gist": gist(&description), "description": description, "params": params }))
        })
        .collect()
}

/// Every tool, grouped the way the MCP page offers them: `data` (on every
/// connection but the browser one), `workspaces` (only on /mcp/edit),
/// `browser` (/mcp/browser) and `guide` (on all three).
#[tauri::command]
pub fn mcp_tool_docs() -> Value {
    let read = crate::sidecar::mcp::tool_list(false);
    let edit = crate::sidecar::mcp::tool_list(true);
    let names = |list: &Value| -> Vec<String> {
        list.as_array().into_iter().flatten().filter_map(|t| t.get("name")?.as_str().map(str::to_string)).collect()
    };
    let guide = vec!["guide".to_string()];
    let mut read_names = names(&read);
    read_names.push("guide".into());
    let browser = json!([]);
    json!({
        "guide": docs_of(&json!([tool()]), &[]),
        "data": docs_of(&read, &guide),
        "workspaces": docs_of(&edit, &read_names),
        "browser": browser,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_topic_renders_on_every_connection() {
        for here in [Here::Read, Here::Edit, ] {
            for topic in topics() {
                let text = render(here, Some(topic));
                assert!(text.len() > 200, "{topic} on {here:?} is too short");
                assert!(!text.contains("{app}") && !text.starts_with("No topic"), "{topic} on {here:?}");
            }
        }
    }




    #[test]
    fn without_the_browser_the_guide_never_mentions_it() {
        assert!(!topics().iter().any(|t| ["browser", "testing", "kaze"].contains(t)));
        assert_eq!(mcp_tool_docs()["browser"], json!([]));
        for topic in topics() {
            let text = render(Here::Edit, Some(topic));
            assert!(!text.contains("browser_open") && !text.contains("/mcp/browser") && !text.contains("Kaze"), "{topic}");
        }
    }
}
