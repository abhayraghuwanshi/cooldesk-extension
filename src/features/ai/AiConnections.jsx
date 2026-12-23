import { useEffect, useId, useMemo, useState } from 'react';
import { faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useAgentSetup } from './useAgentSetup';
import { useAgentTabs } from '#browser/agentTabs';
import { HAS_BROWSER } from '#browser/flag';
import { McpToolDocs } from './McpToolDocs';
import { McpProjectSetup } from './McpProjectSetup';
import { Card, SettingRow, SmallBtn, Toggle } from '../settings/SettingsUI';
import { sidecarUrl } from '../../shared/config/sidecar.js';
import { APP_NAME } from '../../shared/appName';
import { AppMark } from '../../shared/components/AppMark';

// The MCP page (the browser's + › MCP; Settings › AI in CoolDesk): which of
// the app's three MCP connections an AI app gets, and the exact setup for
// Claude Code, Codex or anything else, built from those choices.
//
//   /mcp          read-only: tabs, time on sites and apps, performance
//   /mcp/edit     the same, plus workspace edits (src-tauri/src/sidecar/mcp.rs)
//   /mcp/browser  open, read and use tabs; needs the agent key (browser_mcp.rs)
//
// Every connection also has a `guide` tool (docs/AGENT_GUIDE.md).

// The name AI apps list the server under (e.g. `claude mcp list`).
const MCP_NAME = import.meta.env.VITE_STANDALONE_SURFACE === 'browser' ? 'kaze-browser' : 'cooldesk';
const CHOICES_KEY = 'cooldesk.mcp.setup';
const KEY_MASK = '••••••••';

const AI_STATUS = {
  available: 'Ready on this Mac',
  requiresMacOs26: 'Needs macOS 26 or later',
  ineligibleDevice: 'This Mac doesn’t support Apple Intelligence',
  disabled: 'Turned off: turn it on in System Settings › Apple Intelligence & Siri',
  modelNotReady: 'Getting its on-device model ready…',
  sdkUnavailable: `Not included in this build of ${APP_NAME}`,
  unavailable: 'Unavailable on this Mac',
};

const ACCESS = [
  { id: 'read', label: 'Read only', hint: 'Your open tabs, time on sites and apps, and what’s using memory. Changes nothing.' },
  { id: 'edit', label: 'Read and organize workspaces', hint: 'Also creates, renames and fills workspaces. Never deletes one.' },
];

const APPS = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'other', label: 'Other apps' },
];

function loadChoices() {
  try {
    const saved = JSON.parse(localStorage.getItem(CHOICES_KEY) || '{}');
    return {
      access: saved.access === 'read' ? 'read' : 'edit',
      browser: saved.browser !== false,
      app: APPS.some(a => a.id === saved.app) ? saved.app : 'claude',
      scope: saved.scope === 'project' ? 'project' : 'account',
      project: typeof saved.project === 'string' ? saved.project : null,
    };
  } catch {
    return { access: 'edit', browser: true, app: 'claude', scope: 'account', project: null };
  }
}

/** The setup text for `app`, with the key either real (to copy) or masked (to show). */
function setupFor(app, servers, reveal) {
  const url = (s) => (s.key && !reveal ? s.url.replace(s.key, KEY_MASK) : s.url);
  if (app === 'codex') {
    return servers.map(s => `[mcp_servers.${s.name}]\nurl = "${url(s)}"`).join('\n\n');
  }
  if (app === 'claude') {
    return servers.map(s => `claude mcp add --transport http ${s.name} "${url(s)}"`).join('\n');
  }
  return servers.map(s => `${s.name}\n${url(s)}`).join('\n\n');
}

const HOW = {
  claude: 'Paste and run the copied commands in Terminal, then open Claude Code.',
  codex: 'Paste the copied setup into ~/.codex/config.toml, then start a new Codex session.',
  other: 'Add each copied address as an MCP server in your AI app. Choose Streamable HTTP if asked for a connection type.',
};

function McpDisclosure({ label, hint, children }) {
  return (
    <details className="mcp-disclosure">
      <summary>
        <span className="mcp-disclosure-text">
          <span className="mcp-disclosure-label">{label}</span>
          {hint && <span className="mcp-disclosure-hint">{hint}</span>}
        </span>
        <FontAwesomeIcon icon={faChevronRight} className="mcp-disclosure-chevron" aria-hidden="true" />
      </summary>
      <div className="mcp-disclosure-body">{children}</div>
    </details>
  );
}

export function AiConnections() {
  const { tools, recheck } = useAgentSetup();
  const agentTabs = useAgentTabs(true);
  const [ai, setAi] = useState(null);
  const [choices, setChoices] = useState(loadChoices);
  const [agentKey, setAgentKey] = useState(HAS_BROWSER ? null : ''); // string | '' (unavailable) | null (loading)
  const [reveal, setReveal] = useState(false);
  const [copyState, setCopyState] = useState(null);
  const accessName = useId();

  const choose = (patch) => {
    setCopyState(null);
    setChoices(current => {
      const next = { ...current, ...patch };
      try { localStorage.setItem(CHOICES_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const checkAi = async () => {
    setAi(null);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      setAi(await invoke('apple_intelligence_status'));
    } catch { setAi('unavailable'); }
  };
  useEffect(() => { checkAi(); }, []);
  useEffect(() => {
    if (!HAS_BROWSER) return;
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('browser_agent_token'))
      .then(key => setAgentKey(key || ''), () => setAgentKey(''));
  }, []);
  // Agents using Kaze itself (its window, views, workspace notes): off until
  // the user turns it on; the app enforces it (browser_pane/agent.rs).
  const [nativeOn, setNativeOn] = useState(false);
  useEffect(() => {
    if (!HAS_BROWSER) return undefined;
    let off = null;
    let cancelled = false;
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('browser_agent_native'))
      .then(on => { if (!cancelled) setNativeOn(!!on); }, () => { });
    import('@tauri-apps/api/event')
      .then(({ listen }) => listen('browser-agent-native-changed', ({ payload }) => setNativeOn(!!payload)))
      .then(fn => { if (cancelled) fn(); else off = fn; }, () => { });
    return () => { cancelled = true; off?.(); };
  }, []);
  const chooseNative = (on) => {
    setNativeOn(on);
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('browser_agent_set_native', { on }))
      .then(saved => setNativeOn(!!saved), () => setNativeOn(!on));
  };

  const browserOn = choices.browser && agentKey !== '';
  const servers = useMemo(() => [
    { name: MCP_NAME, url: sidecarUrl(choices.access === 'edit' ? 'mcp/edit' : 'mcp') },
    ...(browserOn && agentKey ? [{ name: `${MCP_NAME}-agent`, url: `${sidecarUrl('mcp/browser')}?token=${agentKey}`, key: agentKey }] : []),
  ], [choices.access, browserOn, agentKey]);
  const waitingForKey = browserOn && agentKey === null;
  const inProject = choices.scope === 'project' && choices.app !== 'other';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(setupFor(choices.app, servers, true));
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
  };
  useEffect(() => {
    if (copyState !== 'copied') return undefined;
    const timer = setTimeout(() => setCopyState(null), 1500);
    return () => clearTimeout(timer);
  }, [copyState]);

  const status = tools === null ? 'Checking connection…'
    : tools ? 'Ready to connect'
      : 'Connection unavailable';
  const access = ACCESS.find(option => option.id === choices.access);
  const inUse = agentTabs.ids.size;

  return (
    <div className="mcp-layout">
      <header className="mcp-intro">
        <div className="mcp-intro-title">
          <AppMark kind="mcp" size={40} />
          <div>
            <h2 className="mcp-title">Connect AI apps</h2>
            <p className="mcp-lede">Set up Claude Code, Codex, or another AI app to work with {APP_NAME} on this Mac.</p>
          </div>
        </div>
        <div className="mcp-status-row">
          <div className="mcp-status" role="status">
            <span className={`mcp-dot${tools === null ? ' is-checking' : tools ? ' is-on' : ''}`} aria-hidden="true" />
            <span>{status}</span>
          </div>
          {tools === false && <SmallBtn onClick={recheck}>Check again</SmallBtn>}
        </div>
      </header>

      <section aria-label="Connection setup">
        <Card>
          <div className="mcp-setup">
            <h3 className="mcp-section-title">Set up a connection</h3>
            <div className="mcp-fields">
              <label className="mcp-field">
                <span>AI app</span>
                <select className="mac-select" value={choices.app} onChange={event => choose({ app: event.target.value })}>
                  {APPS.map(app => <option key={app.id} value={app.id}>{app.label}</option>)}
                </select>
              </label>
              {choices.app !== 'other' && (
                <label className="mcp-field">
                  <span>Set up for</span>
                  <select className="mac-select" value={choices.scope} onChange={event => choose({ scope: event.target.value })}>
                    <option value="account">All projects</option>
                    <option value="project">One project</option>
                  </select>
                </label>
              )}
            </div>

            <McpDisclosure label="Permissions" hint={HAS_BROWSER ? `${access.label} · Browser tabs ${browserOn ? 'on' : 'off'}` : access.label}>
              <div role="radiogroup" aria-label="Access to your data">
                {ACCESS.map(option => (
                  <label key={option.id} className="st-row mcp-choice">
                    <input type="radio" name={accessName} checked={choices.access === option.id}
                      onChange={() => choose({ access: option.id })} />
                    <span className="st-row-text">
                      <span className="st-row-label">{option.label}</span>
                      <span className="st-row-hint">{option.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              {HAS_BROWSER && (
                <SettingRow
                  label="Use browser tabs"
                  hint={agentKey === ''
                    ? `Only available inside ${APP_NAME}.`
                    : 'AI can use tabs it opens or tabs you share from the tab’s context menu. Passwords, codes, and card details are excluded.'}
                  right={agentKey !== '' && <Toggle checked={browserOn} label="Use browser tabs" onChange={on => choose({ browser: on })} />}
                />
              )}
              {browserOn && (
                <SettingRow
                  label={`Let AI control ${APP_NAME}`}
                  hint="Lets AI switch views, capture the window with private tabs hidden, and read and edit workspace notes."
                  right={<Toggle checked={nativeOn} label={`Let AI control ${APP_NAME}`} onChange={chooseNative} />}
                />
              )}
            </McpDisclosure>

            {inProject ? (
              <McpProjectSetup app={choices.app} access={choices.access} browser={browserOn} agentKey={agentKey}
                project={choices.project} onProject={project => choose({ project })} />
            ) : (
              <div className="mcp-account">
                <div className="mcp-setup-footer">
                  <p className="mcp-how">{waitingForKey ? 'Getting the browser key…' : HOW[choices.app]}</p>
                  <SmallBtn accent onClick={copy} disabled={waitingForKey}>{copyState === 'copied' ? 'Copied' : 'Copy setup'}</SmallBtn>
                </div>
                <div className="mcp-copy-status" role="status">
                  {copyState === 'error' ? 'Couldn’t copy the setup. Try again or open the preview to copy it manually.'
                    : copyState === 'copied' ? 'Setup copied to the clipboard.' : null}
                </div>
                {browserOn && agentKey && <p className="mcp-note">The copied setup includes a private browser key. Keep it out of shared files and repositories.</p>}
                <McpDisclosure label="Preview setup">
                  {browserOn && agentKey && (
                    <div className="mcp-setup-actions">
                      <SmallBtn onClick={() => setReveal(current => !current)}>{reveal ? 'Hide key' : 'Show key'}</SmallBtn>
                    </div>
                  )}
                  <pre className="mcp-code" aria-label="Setup">
                    {(waitingForKey ? 'Getting the browser key…' : setupFor(choices.app, servers, reveal)).split('\n').map((line, i) => (
                      <span key={i} className={line ? 'mcp-code-line' : 'mcp-code-gap'}>{line}</span>
                    ))}
                  </pre>
                </McpDisclosure>
              </div>
            )}
          </div>
        </Card>
      </section>

      {inUse > 0 && (
        <Card>
          <SettingRow label={`AI has access to ${inUse} ${inUse === 1 ? 'tab' : 'tabs'}`}
            hint="These tabs are underlined in the tab strip."
            right={<SmallBtn onClick={() => agentTabs.ids.forEach(id => agentTabs.allow(id, false))}>Take back all</SmallBtn>} />
        </Card>
      )}

      <div className="mcp-extra" role="group" aria-label="Connection details">
        <McpDisclosure label="Tool reference">
          <McpToolDocs choices={{ access: choices.access, browser: browserOn }} browserAvailable={agentKey !== ''} />
        </McpDisclosure>
        <McpDisclosure label="Diagnostics">
          <SettingRow label="MCP connection" hint={tools === false ? `Restart ${APP_NAME}, then check again.` : status}
            right={<SmallBtn onClick={recheck}>Check connection</SmallBtn>} />
          <SettingRow label="Apple Intelligence"
            hint={ai === null ? 'Checking…' : AI_STATUS[ai] || AI_STATUS.unavailable}
            right={<SmallBtn onClick={checkAi}>Check again</SmallBtn>} />
        </McpDisclosure>
      </div>
    </div>
  );
}
