import { useEffect, useState } from 'react';
import { Card } from '../settings/SettingsUI';
import { APP_NAME } from '../../shared/appName';

// The MCP page's Tools section: every tool an agent can call, grouped by the
// connection that brings it, from the same definitions the server sends
// (mcp_tool_docs in src-tauri/src/sidecar/mcp_guide.rs), so it can't drift.

const GROUPS = [
  { id: 'guide', label: 'Guide', on: () => true, note: 'On every connection' },
  { id: 'data', label: 'Your data', on: () => true, note: 'Read only and above' },
  { id: 'workspaces', label: 'Workspaces', on: c => c.access === 'edit', off: 'Choose Read and organize workspaces to add these' },
  { id: 'browser', label: 'Browser tabs', on: c => c.browser, off: 'Turn on Use browser tabs to add these' },
];

function Chevron() {
  return (
    <svg className="mcp-tool-chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M3.5 2 6.5 5l-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Param({ p }) {
  return (
    <li className="mcp-param">
      <div className="mcp-param-head">
        <code>{p.name}</code>
        <span>{p.type}{p.required ? ', required' : ', optional'}</span>
      </div>
      {Array.isArray(p.choices) && p.choices.length > 0 && (
        <div className="mcp-param-text">One of: {p.choices.map((c, i) => <span key={c}>{i > 0 && ', '}<code>{c}</code></span>)}</div>
      )}
      {p.about && <div className="mcp-param-text">{p.about}</div>}
    </li>
  );
}

function Tool({ tool }) {
  const rest = tool.description.startsWith(tool.gist) ? tool.description.slice(tool.gist.length).trim() : tool.description;
  return (
    <details className="mcp-tool">
      <summary>
        <Chevron />
        <code className="mcp-tool-name">{tool.name}</code>
        <span className="mcp-tool-gist">{tool.gist}</span>
      </summary>
      <div className="mcp-tool-body">
        {rest && <p className="mcp-tool-more">{rest}</p>}
        {tool.params.length > 0
          ? <ul className="mcp-params">{tool.params.map(p => <Param key={p.name} p={p} />)}</ul>
          : <p className="mcp-tool-more">Takes nothing.</p>}
      </div>
    </details>
  );
}

/** `choices`: { access: 'read'|'edit', browser: bool }; `browserAvailable` hides the browser group when false. */
export function McpToolDocs({ choices, browserAvailable }) {
  const [docs, setDocs] = useState(null); // null: loading, false: not in the app
  useEffect(() => {
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('mcp_tool_docs'))
      .then(setDocs, () => setDocs(false));
  }, []);

  const groups = docs
    ? GROUPS.filter(g => g.id !== 'browser' || browserAvailable)
      .map(g => ({ ...g, tools: docs[g.id] || [], included: g.on(choices) }))
      .filter(g => g.tools.length > 0)
    : [];
  const count = groups.reduce((n, g) => n + (g.included ? g.tools.length : 0), 0);

  return (
    <section className="mcp-tools" aria-label="Available tools">
      <p className="mcp-how mcp-tools-lede">
        {docs === null ? 'Loading the tool list…'
          : docs === false ? `The tool list shows inside ${APP_NAME}.`
            : `Your current setup includes ${count} tools. Open a tool to see what it does and what it needs.`}
      </p>
      <div className="mcp-tool-groups">
        {groups.map(g => (
          <div key={g.id} className={`mcp-tool-group${g.included ? '' : ' is-off'}`}>
            <h4 className="mcp-tool-group-head">
              <span className="mcp-tool-group-name">{g.label}</span>
              <span className="mcp-tool-group-note">
                {g.tools.length} {g.tools.length === 1 ? 'tool' : 'tools'} · {g.included ? (g.note || 'Included') : g.off}
              </span>
            </h4>
            <Card>
              {g.tools.map(t => <Tool key={t.name} tool={t} />)}
            </Card>
          </div>
        ))}
      </div>
    </section>
  );
}
