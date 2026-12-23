import { AppMark } from '../../../shared/components/AppMark';
import { faFolderOpen, faPowerOff, faRotateRight, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../../shared/i18n';
import { fetchLocalServers, stopLocalServer } from '../../../shared/devServers';
import { runningServerFor } from '../../../shared/savedServers';
import { stackLogo, useFolderIdentity } from '../../../shared/hooks/useFolderIdentity.js';
import { SectionHeader } from './SectionHeader';
import { SidebarCommands } from '../../../features/terminal/SidebarCommands.jsx';
import { useProjectRuns } from '../../../features/terminal/projectRunHistory.js';

// The list refreshes on its own this often while it's on screen.
const POLL_MS = 15000;
const START_POLL_MS = 2000;
const START_TIMEOUT_MS = 30000;

/** A server's project: its stack logo, else a folder. */
function ServerLogo({ stack }) {
  const [failed, setFailed] = useState(false);
  const logo = failed ? null : stackLogo(stack);
  return (
    <span className="dev-server-logo">
      {logo
        ? <img className={logo.invert ? 'is-inverted' : ''} src={logo.src} alt="" onError={() => setFailed(true)} />
        : <FontAwesomeIcon icon={faFolderOpen} />}
    </span>
  );
}

/**
 * DevServersPanel — the dev servers running on this machine, drawn like
 * Browse's Local servers and the dock's folder tiles: the project's stack
 * logo, its name, the port in green. Click opens it (or its open tab); the
 * stop button (on hover) asks once more before killing the process.
 * Same source as those (sidecar /local/servers, shared/devServers.js).
 * Tauri desktop only.
 *
 * @param {Array} tabs - localhost tabs, used to link a port back to its open tab
 * @param {Function} onTabClick - jump to an existing tab (tab) => void
 */
export function DevServersPanel({ tabs = [], onTabClick, onClose, projectFolder }) {
  const t = useT();
  const [servers, setServers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [armed, setArmed] = useState(null);
  const [stopping, setStopping] = useState(null);
  const runHistory = useProjectRuns(!!onClose);
  const [scanFailed, setScanFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const [launch, setLaunch] = useState(null);
  const refreshing = useRef(false);

  // Map port -> open localhost tab.
  const tabByPort = useMemo(() => {
    const map = new Map();
    for (const tab of tabs) {
      try {
        const u = new URL(tab.url);
        if (u.port && !map.has(u.port)) map.set(u.port, tab);
      } catch { /* ignore unparseable urls */ }
    }
    return map;
  }, [tabs]);

  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    setLoading(true);
    try {
      setServers(await fetchLocalServers());
      setScanFailed(false);
    } catch {
      setScanFailed(true);
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, launch ? START_POLL_MS : POLL_MS);
    return () => clearInterval(timer);
  }, [launch, refresh]);

  useEffect(() => {
    if (!launch) return;
    const timer = setTimeout(() => {
      setNotice(`No new port detected for ${launch.label}. Check its terminal for output.`);
      setLaunch(null);
    }, START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [launch]);

  useEffect(() => {
    if (!launch || scanFailed) return;
    const newPorts = servers.filter(server => !launch.ports.has(server.port));
    const match = runningServerFor(launch, newPorts);
    if (match) {
      setNotice(`New port in ${launch.label}’s folder. Open localhost:${match.port} above.`);
      setLaunch(null);
    }
  }, [launch, scanFailed, servers]);

  const folderIdentity = useFolderIdentity(servers.map(s => s.dir).filter(Boolean));

  const open = useCallback(async (server) => {
    const tab = tabByPort.get(String(server.port));
    if (tab && onTabClick) return onTabClick(tab);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_url', { url: `http://localhost:${server.port}` });
    } catch (err) {
      console.warn('[DevServersPanel] open failed:', err);
    }
  }, [tabByPort, onTabClick]);

  const stop = useCallback(async (port) => {
    if (armed !== port) {
      setArmed(port);
      setTimeout(() => setArmed(p => (p === port ? null : p)), 3000);
      return;
    }
    setArmed(null);
    setStopping(port);
    try {
      await stopLocalServer(port);
      setServers(list => list.filter(s => s.port !== port));
    } catch (err) {
      console.warn('[DevServersPanel] stop failed for port', port, err);
    } finally {
      setStopping(null);
      refresh();
    }
  }, [armed, refresh]);

  const runProjectCommand = async ({ command, cwd, label }) => {
    const { invoke } = await import('@tauri-apps/api/core');
    const ports = new Set(servers.map(server => server.port));
    await invoke('run_project_command', { command, cwd, powerShell: true });
    setNotice('');
    setLaunch({ cwd, label, ports });
  };

  // Nothing running: no section at all.
  if (!servers.length && !onClose) return null;

  const refreshButton = (
    <button type="button" className="dev-servers-refresh" onClick={refresh} disabled={loading}
      title={t('tm.refreshPorts')} aria-label={t('tm.refreshPorts')}>
      <FontAwesomeIcon icon={faRotateRight} spin={loading} />
    </button>
  );

  return (
    <div className="dev-servers">
      {onClose ? (
        <header className="sidebar-server-header">
          <h3 className="sidebar-tool-panel-title"><AppMark kind="server" size={18} /> Servers</h3>
          <span className="sidebar-server-count">{servers.length}</span>
          {refreshButton}
          <button type="button" className="sidebar-tool-close" onClick={onClose} aria-label="Close Servers">
            <FontAwesomeIcon icon={faXmark} />
          </button>
        </header>
      ) : <SectionHeader>{t('tm.devServers', { n: servers.length })}{refreshButton}</SectionHeader>}
      {onClose && scanFailed && (
        <p className="sidebar-server-empty" role="status">
          {servers.length ? 'Couldn’t refresh. Showing the last detected servers.' : 'Couldn’t check for servers. Try refreshing.'}
        </p>
      )}
      {onClose && !scanFailed && !servers.length && (
        <p className="sidebar-server-empty">{loading ? 'Checking for servers…' : 'No servers running.'}</p>
      )}
      {servers.length > 0 && <div className="dev-server-list">
        {servers.map(server => {
          const tab = tabByPort.get(String(server.port));
          const isArmed = armed === server.port;
          return (
            <div key={server.port} className={`dev-server-row${isArmed ? ' is-armed' : ''}`}>
              <button type="button" className="dev-server-open" onClick={() => open(server)}
                aria-label={`Open ${server.label} on port ${server.port}`}
                title={`${server.label} — http://localhost:${server.port}${server.dir ? `\n${server.dir}` : ''}${tab ? '\nSwitch to open tab' : ''}`}>
                <ServerLogo stack={server.dir ? folderIdentity(server.dir).stack : null} />
                <span className="dev-server-name">{server.label}</span>
                <span className="dev-server-port"><i />:{server.port}</span>
              </button>
              <button
                type="button"
                className={`dev-server-stop${isArmed ? ' armed' : ''}`}
                onClick={() => stop(server.port)}
                disabled={stopping === server.port}
                aria-label={isArmed ? t('tm.killArmed', { port: server.port }) : t('tm.killTitle', { port: server.port })}
                title={isArmed ? t('tm.killArmed', { port: server.port }) : t('tm.killTitle', { port: server.port })}
              >
                {isArmed ? t('tm.killQ', { port: server.port }) : <FontAwesomeIcon icon={faPowerOff} />}
              </button>
            </div>
          );
        })}
      </div>}
      {onClose && (
        <div className="sidebar-project-commands">
          {(launch || notice) && (
            <p className="sidebar-command-status" role="status">
              {launch ? `Sent ${launch.label} to a new terminal. Looking for a port…` : notice}
            </p>
          )}
          <SidebarCommands folder={projectFolder} history={runHistory}
            onRun={runProjectCommand} servers={scanFailed ? undefined : servers} />
        </div>
      )}
    </div>
  );
}
