import { SidebarToolPanel } from '../dock/SidebarToolPanel';
import { createPortal } from 'react-dom';
import { AppMark } from '../../shared/components/AppMark';
import { faChevronDown, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef, useState } from 'react';
import { workspaceActivityService } from '../../services/workspaceActivityService';
import { IS_TAURI } from '../../utils/nativeDrag.js';
import { quotePath, registerTerminalHost } from './runInTerminal';
import { TerminalTab } from './TerminalTab';
import '../../styles/browse.css';
import '../clipboard/clipboard.css';
import './terminal.css';
import { useT } from '../../shared/i18n';

// A shell in the side dock, below the clipboard: the docked sidebar has no
// room for Browse's terminal tabs, so it gets one shell of its own. It starts
// the first time the card is opened and keeps running while it's collapsed.
// While it's mounted it is the terminal host (runInTerminal.js): spotlight's
// "> cmd" and project commands are typed into this shell, as you would,
// instead of opening the system's terminal.

const COLLAPSED_KEY = 'cooldesk.shell.collapsed';

function readCollapsed() {
  try { return localStorage.getItem(COLLAPSED_KEY) !== 'false'; } catch { return true; }
}

export function ShellSection({ workspaceTile = false, panelHost = null, open, onOpenChange }) {
  const t = useT();
  const [storedCollapsed, setCollapsedState] = useState(readCollapsed);
  const collapsed = open === undefined ? storedCollapsed : !open;
  const [started, setStarted] = useState(() => !collapsed);
  useEffect(() => { if (!collapsed) setStarted(true); }, [collapsed]);
  const [input, setInput] = useState(null);
  const sectionRef = useRef(null);

  const setCollapsed = (next) => {
    if (onOpenChange) onOpenChange(!next);
    else setCollapsedState(next);
    if (!next) setStarted(true);
    try { localStorage.setItem(COLLAPSED_KEY, String(next)); } catch { /* ignore */ }
  };
  const setCollapsedRef = useRef(setCollapsed);
  setCollapsedRef.current = setCollapsed;

  useEffect(() => {
    if (!IS_TAURI) return undefined;
    return registerTerminalHost(({ command, cwd }) => {
      setCollapsedRef.current(false);
      setInput(prev => ({ text: cwd ? `cd ${quotePath(cwd)} && ${command}` : command, n: (prev?.n || 0) + 1 }));
      requestAnimationFrame(() => sectionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    });
  }, []);

  if (!IS_TAURI) return null;

  const panel = (started || !collapsed) && (
    <div className="cb-card bp-root sh-card" hidden={collapsed}>
      <TerminalTab
        variant="panel"
        sidebarPanel={workspaceTile}
        tabId="dock-shell"
        input={input}
        compact
        active={!collapsed}
        onHide={() => setCollapsed(true)}
        onOpenUrl={(url) => workspaceActivityService.activate({ url })}
      />
    </div>
  );

  if (workspaceTile) {
    return (
      <>
        <button ref={sectionRef} type="button" aria-expanded={!collapsed} title={t('dk.shell')}
          onClick={() => setCollapsed(!collapsed)}>
          <span className="compact-workspace-icon"><AppMark kind="shell" size={25} /></span>
          <span className="compact-workspace-label">{t('dk.shell')}</span>
        </button>
        {panel && panelHost && createPortal(
          <SidebarToolPanel label={t('dk.shell')} className="sidebar-shell-panel" hidden={collapsed}>
            {panel}
          </SidebarToolPanel>, panelHost,
        )}
      </>
    );
  }

  return (
    <section ref={sectionRef} className="home-stack-shell cb-section">
      <div className="cb-header">
        <div
          className="cb-header-toggle"
          role="button"
          tabIndex={0}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCollapsed(!collapsed); } }}
        >
          <h3 className="cb-title">
            <AppMark kind="shell" size={22} />
            {t('dk.shell')}
            <FontAwesomeIcon icon={collapsed ? faChevronRight : faChevronDown} className="cb-chevron" />
          </h3>
        </div>
      </div>
      {panel}
    </section>
  );
}
