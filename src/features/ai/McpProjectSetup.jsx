import { useEffect, useMemo, useState } from 'react';
import { SmallBtn } from '../settings/SettingsUI';
import { listWorkspaces } from '../../db/unified-api';
import { projectFolderOf } from '../../shared/hooks/useCooldeskItems';
import { workspaceFolders, tildePath } from '../../shared/workspaceDev';
import { sidecarUrl } from '../../shared/config/sidecar.js';
import { APP_NAME } from '../../shared/appName';

// The MCP page's "A project" setup: write the servers into one project's own
// config (mcp_project_add in src-tauri/src/mcp_project.rs). The browser key
// never goes into the project: the config names TOKEN_ENV, which the app's
// terminals in that project set.

const BROWSER = import.meta.env.VITE_STANDALONE_SURFACE === 'browser';
const MCP_NAME = BROWSER ? 'kaze-browser' : 'cooldesk';
const TOKEN_ENV = BROWSER ? 'KAZE_AGENT_TOKEN' : 'COOLDESK_AGENT_TOKEN';
const FILE = { claude: '.mcp.json', codex: '.codex/config.toml' };
const APP = { claude: 'Claude Code', codex: 'Codex' };

/** The entries written for `app`, in that file's own format (mirrors mcp_project.rs). */
function entries(app, access, browser) {
  const data = sidecarUrl(access === 'edit' ? 'mcp/edit' : 'mcp');
  const agent = sidecarUrl('mcp/browser');
  if (app === 'codex') {
    return `[mcp_servers.${MCP_NAME}]\nurl = "${data}"`
      + (browser ? `\n\n[mcp_servers.${MCP_NAME}-agent]\nurl = "${agent}"\nbearer_token_env_var = "${TOKEN_ENV}"` : '');
  }
  const servers = { [MCP_NAME]: { type: 'http', url: data } };
  if (browser) servers[`${MCP_NAME}-agent`] = { type: 'http', url: agent, headers: { Authorization: `Bearer \${${TOKEN_ENV}}` } };
  return JSON.stringify({ mcpServers: servers }, null, 2);
}

async function loadProjects() {
  const result = await listWorkspaces();
  const list = Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : [];
  const seen = new Set();
  const out = [];
  for (const ws of list) {
    const folder = projectFolderOf(ws) || workspaceFolders(ws)[0];
    if (!folder || seen.has(folder)) continue;
    seen.add(folder);
    out.push({ folder, name: ws.name || tildePath(folder) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function McpProjectSetup({ app, access, browser, agentKey, project, onProject }) {
  const [projects, setProjects] = useState(null); // null: loading
  const [status, setStatus] = useState(null); // what the project already has
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { ok, text }
  const [copied, setCopied] = useState('');

  useEffect(() => {
    loadProjects().then(setProjects, () => setProjects([]));
  }, []);
  const folder = projects?.some(p => p.folder === project) ? project : projects?.[0]?.folder || null;

  useEffect(() => {
    setResult(null);
    setStatus(null);
    if (!folder) return;
    let live = true;
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('mcp_project_status', { folder }))
      .then(s => { if (live) setStatus(s); }, () => { });
    return () => { live = false; };
  }, [folder, app]);

  const text = useMemo(() => entries(app, access, browser), [app, access, browser]);
  const has = status?.[app];
  const already = has?.data;

  const copy = (what, value) => navigator.clipboard?.writeText(value)
    .then(() => { setCopied(what); setTimeout(() => setCopied(''), 1500); }, () => { });

  const add = async () => {
    setBusy(true);
    setResult(null);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const done = await invoke('mcp_project_add', { folder, client: app, access, browser });
      setStatus(await invoke('mcp_project_status', { folder }));
      setResult({ ok: true, text: `${done.created ? 'Created' : 'Updated'} ${tildePath(done.path)}.` });
    } catch (err) {
      setResult({ ok: false, text: String(err?.message || err) });
    } finally {
      setBusy(false);
    }
  };

  if (projects === null) return <p className="mcp-how">Loading your projects…</p>;
  if (!projects.length) {
    return (
      <p className="mcp-how">
        None of your workspaces has a project folder yet. Add a folder to a workspace, then pick it here.
      </p>
    );
  }

  const path = `${tildePath(folder)}/${FILE[app]}`;
  return (
    <>
      <div className="mcp-project-row">
        <select className="mac-select mcp-project-select" aria-label="Project" value={folder}
          onChange={e => onProject(e.target.value)}>
          {projects.map(p => <option key={p.folder} value={p.folder}>{p.name} — {tildePath(p.folder)}</option>)}
        </select>
        <div className="mcp-setup-actions">
          <SmallBtn accent onClick={add} disabled={busy || !folder}>
            {busy ? 'Saving…' : already ? 'Update project' : 'Add to project'}
          </SmallBtn>
        </div>
      </div>
      <p className="mcp-how" role="status">
        {result ? <span className={result.ok ? '' : 'mcp-error'}>{result.text} </span> : null}
        {already
          ? `${APP[app]} is set up in ${path}${has.browser ? ', with browser tabs' : ''}. ${APP_NAME} only changes its own entries there.`
          : `${APP_NAME} adds these to ${path}, keeping anything else in it.`}
        {' '}
        {app === 'codex'
          ? 'Codex reads a project’s config once you trust the project.'
          : 'Claude Code asks once before using a project’s servers.'}
      </p>
      <details className="mcp-project-preview">
        <summary>Preview project setup</summary>
        <div className="mcp-setup-actions">
          <SmallBtn onClick={() => copy('entries', text)}>{copied === 'entries' ? 'Copied' : 'Copy setup'}</SmallBtn>
        </div>
        <pre className="mcp-code" aria-label={`Entries for ${FILE[app]}`}>
          {text.split('\n').map((line, i) => <span key={i} className={line ? 'mcp-code-line' : 'mcp-code-gap'}>{line}</span>)}
        </pre>
        {browser && (
          <div className="mcp-keynote">
            <p className="mcp-note">
              The browser key stays out of the project: {APP[app]} reads it from <code>{TOKEN_ENV}</code>,
              which {APP_NAME}’s terminals in this project set for you. If you start {APP[app]} from another terminal, set this variable there before launching it.
            </p>
            {agentKey && (
              <SmallBtn onClick={() => copy('export', `export ${TOKEN_ENV}=${agentKey}`)}>
                {copied === 'export' ? 'Copied' : 'Copy export line'}
              </SmallBtn>
            )}
          </div>
        )}
      </details>
    </>
  );
}
