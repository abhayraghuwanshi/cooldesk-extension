use kuchikiki::traits::TendrilSink;
use serde::Serialize;
use std::{collections::HashSet, time::Duration};
use url::Url;

const SEARCH_ENDPOINT: &str = "https://lite.duckduckgo.com/lite/";
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

#[derive(Serialize)]
pub struct WebSearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

#[tauri::command]
pub async fn web_search(query: String) -> Result<Vec<WebSearchResult>, String> {
    search(&query, 8).await
}

pub(crate) async fn search(query: &str, limit: usize) -> Result<Vec<WebSearchResult>, String> {
    let query = query.trim();
    if query.is_empty() || query.chars().take(401).count() > 400 {
        return Err("Enter a search query between 1 and 400 characters.".into());
    }

    let endpoint = Url::parse(SEARCH_ENDPOINT).expect("DuckDuckGo search URL");
    let client = reqwest::Client::builder()
        .user_agent("CoolDesk Browser")
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not start web search.")?;
    let mut response = client
        .get(SEARCH_ENDPOINT)
        .query(&[("q", query)])
        .send()
        .await
        .map_err(|_| "Could not reach DuckDuckGo.")?;

    if response.status() != reqwest::StatusCode::OK {
        return Err("DuckDuckGo did not return search results to CoolDesk.".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read the search results.")?
    {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("The search response was too large.".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(parse_results(
        &String::from_utf8_lossy(&body),
        &endpoint,
        limit,
    ))
}

fn result_url(endpoint: &Url, href: &str) -> Option<Url> {
    let url = endpoint.join(href).ok()?;
    let destination = match url.host_str() {
        Some("duckduckgo.com" | "www.duckduckgo.com" | "lite.duckduckgo.com")
            if url.path() == "/l/" =>
        {
            let (_, target) = url.query_pairs().find(|(key, _)| key == "uddg")?;
            Url::parse(&target).ok()?
        }
        _ => url,
    };
    (matches!(destination.scheme(), "http" | "https")
        && destination.has_host()
        && destination.username().is_empty()
        && destination.password().is_none()
        && destination.host_str() != endpoint.host_str())
    .then_some(destination)
}

fn plain_text(text: &str, limit: usize) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(limit)
        .collect()
}

fn parse_results(html: &str, endpoint: &Url, limit: usize) -> Vec<WebSearchResult> {
    let doc = kuchikiki::parse_html().one(html).document_node;
    let Ok(nodes) = doc.select("a.result-link, td.result-snippet") else {
        return Vec::new();
    };
    let mut results: Vec<WebSearchResult> = Vec::new();
    let mut seen = HashSet::new();
    let mut current: Option<usize> = None;

    for node in nodes {
        if node.name.local.as_ref() == "a" {
            if results.len() >= limit {
                break;
            }
            current = None;
            let attrs = node.attributes.borrow();
            let Some(url) = attrs
                .get("href")
                .and_then(|href| result_url(endpoint, href))
            else {
                continue;
            };
            let title = plain_text(&node.text_contents(), 200);
            if title.is_empty() || !seen.insert(url.clone()) {
                continue;
            }
            current = Some(results.len());
            results.push(WebSearchResult {
                title,
                url: url.into(),
                snippet: String::new(),
            });
        } else if let Some(index) = current.take() {
            results[index].snippet = plain_text(&node.text_contents(), 400);
        }
    }
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_unique_web_links_and_matches_plain_text_snippets() {
        let endpoint = Url::parse(SEARCH_ENDPOINT).unwrap();
        let html = r#"<table>
            <tr><td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.test%2Fa%3Fx%3D1%26y%3D2&amp;rut=ignored">Example &amp; <b>tools</b></a></td></tr>
            <tr><td class="result-snippet">A <b>plain</b> &quot;snippet&quot;</td></tr>
            <tr><td><a class="result-link" href="javascript:alert(1)">Unsafe link</a></td></tr>
            <tr><td class="result-snippet">Unrelated</td></tr>
            <tr><td><a class="result-link" href="https://example.test/a?x=1&amp;y=2">Duplicate</a></td></tr>
            <tr><td><a class="result-link" href="https://example.test/b">Second</a></td></tr>
            <tr><td class="result-snippet">Second snippet</td></tr>
        </table>"#;
        let results = parse_results(html, &endpoint, 2);
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].title, "Example & tools");
        assert_eq!(results[0].url, "https://example.test/a?x=1&y=2");
        assert_eq!(results[0].snippet, "A plain \"snippet\"");
        assert_eq!(results[1].snippet, "Second snippet");
    }
}
