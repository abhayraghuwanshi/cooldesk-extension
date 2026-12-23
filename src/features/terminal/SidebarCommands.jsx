import { invoke } from '@tauri-apps/api/core';
import { faArrowUpRightFromSquare, faCheck, faChevronDown, faChevronUp, faCopy, faFolder, faFolderOpen, faLayerGroup, faPlus, faRotateRight, faThumbtack } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Popover, PopItem, PopSep } from '../../shared/components/Popover.jsx';
import { describeChangeTime } from '../../shared/recentChanges.js';
import { collectProjectCommands, projectName } from './projectCommands.js';
import { recordProjectRun, useProjectRuns } from './projectRunHistory.js';
import './projectCommands.css';
import { ProjectPerformance, PerfVitals } from './ProjectPerformance.jsx';
import { useScopedPerf } from './scopedPerf.js';
import { projectFor, saveCommand, savedKey, unsaveCommand, useExplorerPath, useSavedCommands } from './savedCommands.js';
import './sidebarCommands.css';

// The sidebar's one list of commands for the folder you're in: what you
// saved, what you ran lately, and what the project declares (package.json,
// .cooldesk/commands.json, editor tasks). It follows the file explorer until
// you pick a folder yourself. A row runs on click or ⏎; ⌘C copies it; the pin
// saves it. Weekly stats and the full history live in the Project commands tab.

const RECENT_LIMIT = 5;
const HISTORY_PAGE = 20;
// A workspace's Commands (scoped) show this many per group until opened up,
// and only when that hides two or more: "Show 1 more" took the row's room.
const SCOPED_SHOWN = 4;
const platform = () => (/^Win/i.test(navigator.platform) ? 'windows' : /Mac/i.test(navigator.platform) ? 'osx' : 'linux');
const inFolder = (path, folder) => !folder || path === folder || path?.startsWith(`${folder}/`) || path?.startsWith(`${folder}\\`);

function relativeCwd(cwd, folder) {
  if (!folder || cwd === folder) return '';
  return inFolder(cwd, folder) ? cwd.slice(folder.length + 1) : projectName(cwd);
}

function CommandRow({ item, saved, busy, disabled, copied, onRun, onCopy, onPin }) {
  return (
    <li className={`sc-row${busy ? ' is-busy' : ''}`}>
      <button type="button" className="sc-run" disabled={disabled}
        title={`${item.command}\n${item.cwd}`}
        aria-label={`Run ${item.label}`}
        onClick={() => onRun(item)}
        onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
            event.preventDefault();
            onCopy(item);
          }
        }}>
        <span className={`sc-label${item.label === item.command ? ' is-code' : ''}`}>{item.label}</span>
        <span className="sc-meta">{busy ? 'Opening…' : copied ? 'Copied' : item.meta}</span>
      </button>
      <span className="sc-actions">
        <button type="button" className="sc-act" onClick={() => onCopy(item)}
          aria-label={`Copy ${item.command}`} title="Copy (⌘C)">
          <FontAwesomeIcon icon={copied ? faCheck : faCopy} />
        </button>
        <button type="button" className={`sc-act${saved ? ' is-on' : ''}`} onClick={() => onPin(item, saved)}
          aria-pressed={saved} aria-label={saved ? `Remove ${item.label} from saved` : `Save ${item.label}`}
          title={saved ? 'Remove from saved' : 'Save'}>
          <FontAwesomeIcon icon={faThumbtack} />
        </button>
      </span>
    </li>
  );
}

// `scoped`: a workspace's Commands (WorkspaceTools): the folder is fixed by
// the workspace (no folder picker), long groups show a few rows until opened
// up, and detected commands start open only while nothing is saved or run.
// `brief` (with scoped): the new tab's short version, only what's running and
// what you saved; no filter, recent, detected or history. `folders` (brief):
// Saved lists every one of these projects' commands, each named when there's
// more than one; a new one is saved for `folder`.
export function SidebarCommands({ folder: workspaceFolder, folders = null, history, onRun, servers, pinFolder = false, running = null, showHistory = false, projectRail = false, onFolderChange = null, scoped = false, brief = false }) {
  const explorerPath = useExplorerPath();
  const saved = useSavedCommands();
  const [projects, setProjects] = useState([]);
  // A folder picked by hand; null follows the explorer. A tab opened for a
  // folder (pinFolder) starts on that folder.
  const [chosen, setChosen] = useState(() => (pinFolder && workspaceFolder ? workspaceFolder : null));
  const [scan, setScan] = useState(null);
  // Detected starts folded to its one-line head; a workspace's (scoped)
  // opens by itself only while nothing is saved or run there yet (null: decide
  // from that). 24 package.json scripts open by default buried the rest.
  const [detectedOpen, setDetectedOpen] = useState(scoped ? null : false);
  const [expanded, setExpanded] = useState(() => new Set()); // scoped: groups shown in full
  const toggleExpanded = id => setExpanded(cur => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE);
  const [filter, setFilter] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [launching, setLaunching] = useState(null);
  const [copied, setCopied] = useState(null);
  const [error, setError] = useState('');
  const chipRef = useRef(null);
  const listRef = useRef(null);

  const following = projectFor(explorerPath || workspaceFolder, projects);
  const folder = chosen === null ? following : chosen; // '' = all projects
  useEffect(() => { onFolderChange?.(folder || ''); }, [folder]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    invoke('discover_command_projects', { context: workspaceFolder || null })
      .then(list => { if (live) setProjects(Array.isArray(list) ? list : []); })
      .catch(() => { });
    return () => { live = false; };
  }, [workspaceFolder]);

  useEffect(() => {
    // Brief shows no detected commands: nothing to scan.
    if (!folder || brief) { setScan(null); return undefined; }
    let live = true;
    invoke('scan_project_commands', { folder })
      .then(data => { if (live) setScan({ folder, ...collectProjectCommands(data, platform()) }); })
      .catch(() => { if (live) setScan({ folder, commands: [] }); });
    return () => { live = false; };
  }, [folder, brief]);

  const savedKeys = useMemo(() => new Set(saved.map(savedKey)), [saved]);
  const foldersKey = folders ? folders.join('\n') : null; // a new array each render
  const sections = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const matches = item => !query || [item.label, item.command, item.cwd].some(v => String(v ?? '').toLowerCase().includes(query));
    const where = cwd => (folder ? relativeCwd(cwd, folder) : projectName(cwd));

    const many = folders?.length > 1;
    const projectOf = cwd => (folders || []).find(f => inFolder(cwd, f) && f) || null;
    const savedItems = saved
      .filter(item => (folders?.length ? !!projectOf(item.cwd) : inFolder(item.cwd, folder)))
      .map(item => {
        if (!many) return { ...item, key: `s:${savedKey(item)}`, meta: where(item.cwd) };
        const project = projectOf(item.cwd);
        const sub = relativeCwd(item.cwd, project);
        return { ...item, key: `s:${savedKey(item)}`, meta: sub ? `${projectName(project)}/${sub}` : projectName(project) };
      });

    const seen = new Set(savedKeys);
    const recentItems = [];
    for (const run of history?.entries ?? []) {
      if (recentItems.length >= RECENT_LIMIT) break;
      const key = savedKey(run);
      if (seen.has(key) || !inFolder(run.cwd, folder)) continue;
      seen.add(key);
      // The name it ran under (a script's name, as Detected and the weekly
      // stats show it), so pinning it saves that name too.
      const label = run.label || run.command;
      recentItems.push({ key: `r:${key}`, label, command: run.command, cwd: run.cwd, folder: run.folder, meta: describeChangeTime(run.at).day });
    }

    const detectedFolded = !query && !(detectedOpen ?? (savedItems.length === 0 && recentItems.length === 0));
    // A workspace's History only when it holds a command that Saved and
    // Recent don't already show (the same run listed twice was just noise).
    const listed = new Set([...savedItems, ...recentItems].map(savedKey));
    const historyAdds = !scoped || (history?.entries ?? []).some(run => inFolder(run.cwd, folder) && !listed.has(savedKey(run)));

    const detectedItems = (scan?.folder === folder ? scan.commands : [])
      .filter(item => !seen.has(savedKey(item)))
      .map(item => ({ key: `d:${item.id}`, label: item.label, command: item.command, cwd: item.cwd, folder, meta: item.source }));

    if (brief) return [{ id: 'saved', title: 'Saved', items: savedItems }];
    return [
      { id: 'saved', title: 'Saved', items: savedItems.filter(matches) },
      { id: 'recent', title: 'Recent', items: recentItems.filter(matches) },
      { id: 'detected', title: 'Detected', items: detectedItems.filter(matches), folded: detectedFolded },
      showHistory && historyAdds && {
        id: 'history',
        title: 'History',
        // Every run, newest first: what ran, and when (plus where, across projects).
        items: (history?.entries ?? []).filter(run => inFolder(run.cwd, folder)).map(run => {
          const { day, time } = describeChangeTime(run.at);
          const label = run.label || run.command;
          return { key: `h:${run.id}`, label, command: run.command, cwd: run.cwd, folder: run.folder, meta: folder ? `${day} · ${time}` : `${projectName(run.folder)} · ${day}` };
        }).filter(matches),
        folded: !query && !historyOpen,
      },
    ].filter(Boolean);
  }, [saved, savedKeys, history?.entries, scan, folder, foldersKey, filter, detectedOpen, historyOpen, showHistory, brief, scoped]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async item => {
    setLaunching(item.key);
    setError('');
    try {
      await invoke('validate_project_command_cwd', { folder: item.cwd });
      const at = Date.now();
      if (await onRun(item) === false) return;
      await recordProjectRun({ at, folder: item.folder || folder || item.cwd, cwd: item.cwd, label: String(item.label), command: item.command }, servers)
        .catch(() => { });
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setLaunching(null);
    }
  };

  const copyText = (text, key) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(k => (k === key ? null : k)), 1200);
    }).catch(() => { });
  };
  const copy = item => {
    copyText(item.command, item.key);
  };

  const pin = (item, isSaved) => (isSaved ? unsaveCommand(item) : saveCommand(item));

  const addDraft = () => {
    const command = draft.trim();
    if (command && folder) saveCommand({ folder, cwd: folder, command, label: command });
    setDraft('');
    setAdding(false);
  };

  const browse = async () => {
    setMenuOpen(false);
    try {
      const picked = await invoke('plugin:dialog|open', { options: { directory: true, multiple: false, defaultPath: folder || undefined, title: 'Choose a folder' } });
      if (typeof picked === 'string') setChosen(picked);
    } catch { /* picker closed */ }
  };

  // ↑/↓ move between rows, like a menu.
  const onListKey = event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(listRef.current?.querySelectorAll('.sc-run:not(:disabled)') ?? [])];
    const i = rows.indexOf(document.activeElement);
    if (i < 0) return;
    event.preventDefault();
    rows[(i + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
  };

  const menuProjects = folder && !projects.includes(folder) ? [folder, ...projects] : projects;
  const total = sections.reduce((n, s) => n + s.items.length, 0);

  const savedCount = path => saved.filter(item => inFolder(item.cwd, path)).length;
  const rail = projectRail && (
    <nav className="sc-rail" aria-label="Folders">
      <button type="button" className="sc-rail-item" aria-current={chosen === null || undefined}
        title={following || 'Follow the file explorer'} onClick={() => setChosen(null)}>
        <FontAwesomeIcon icon={faFolderOpen} />
        <span className="sc-rail-name">Follow explorer</span>
      </button>
      <button type="button" className="sc-rail-item" aria-current={chosen === '' || undefined} onClick={() => setChosen('')}>
        <FontAwesomeIcon icon={faLayerGroup} />
        <span className="sc-rail-name">All folders</span>
      </button>
      <h4 className="sc-group-head">Folders<span className="sc-count">{menuProjects.length}</span></h4>
      {menuProjects.map(path => {
        const n = savedCount(path);
        return (
          <button key={path} type="button" className="sc-rail-item" title={path}
            aria-current={chosen === path || (chosen === null && following === path) || undefined}
            onClick={() => setChosen(path)}>
            <FontAwesomeIcon icon={faFolder} />
            <span className="sc-rail-name">{projectName(path)}</span>
            {n > 0 && <span className="sc-count" title={`${n} saved`}>{n}</span>}
          </button>
        );
      })}
      <button type="button" className="sc-rail-item is-quiet" onClick={browse}>
        <FontAwesomeIcon icon={faPlus} />
        <span className="sc-rail-name">Choose a folder…</span>
      </button>
    </nav>
  );

  return (
    <div className={`sc-frame${rail ? ' has-rail' : ''}`}>
    {rail}
    <section className={`sc${brief ? ' is-brief' : ''}`} aria-label="Commands">
      {!brief && <header className="sc-head">
        {!scoped && (
        <button ref={chipRef} type="button" className="sc-chip" aria-haspopup="menu" aria-expanded={menuOpen}
          title={folder || 'All folders'} onClick={() => setMenuOpen(open => !open)}>
          <FontAwesomeIcon icon={folder ? faFolder : faLayerGroup} />
          <span>{folder ? projectName(folder) : 'All folders'}</span>
          <FontAwesomeIcon icon={faChevronDown} className="sc-chip-arrow" />
        </button>
        )}
        <input className="sc-filter" type="search" placeholder="Filter" aria-label="Filter commands"
          value={filter} onChange={event => setFilter(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape') setFilter('');
            if (event.key === 'ArrowDown') { event.preventDefault(); listRef.current?.querySelector('.sc-run')?.focus(); }
            if (event.key === 'Enter') listRef.current?.querySelector('.sc-run:not(:disabled)')?.click();
          }} />
      </header>}
      <Popover open={menuOpen} anchor={chipRef} onClose={() => setMenuOpen(false)} label="Space" sidebar className="sc-menu">
        <PopItem icon={faFolderOpen} label="Follow the file explorer" status={following ? projectName(following) : null}
          checked={chosen === null} onSelect={() => { setChosen(null); setMenuOpen(false); }} />
        <PopItem icon={faLayerGroup} label="All folders" checked={chosen === ''} onSelect={() => { setChosen(''); setMenuOpen(false); }} />
        {menuProjects.length > 0 && <PopSep />}
        {menuProjects.map(path => (
          <PopItem key={path} icon={faFolder} label={projectName(path)} title={path}
            checked={chosen === path} onSelect={() => { setChosen(path); setMenuOpen(false); }} />
        ))}
        <PopSep />
        <PopItem icon={faPlus} label="Choose a folder…" onSelect={browse} />
      </Popover>

      {error && <p className="sc-note" role="alert">{error}</p>}

      <div ref={listRef} className="sc-body" onKeyDown={onListKey}>
        {running?.servers?.length > 0 && (
          <div className="sc-group">
            <h4 className="sc-group-head">
              Running<span className="sc-count">{running.servers.length}</span>
              <button type="button" className="sc-act sc-head-act" onClick={running.onRefresh} disabled={running.refreshing}
                aria-label="Refresh running servers" title="Refresh">
                <FontAwesomeIcon icon={faRotateRight} spin={!!running.refreshing} />
              </button>
            </h4>
            <ul className="sc-list">
              {running.servers.map(({ label, port }) => {
                const url = `http://localhost:${port}`;
                const ckey = `srv:${port}`;
                return (
                  <li key={port} className="sc-row">
                    <button type="button" className="sc-run" onClick={() => running.onOpen(port)}
                      title={`Open ${url} in a tab`} aria-label={`Open ${label} at localhost:${port}`}>
                      <span className="sc-dot" aria-hidden="true" />
                      <span className="sc-label">{label}</span>
                      <span className="sc-meta sc-port">:{port}</span>
                    </button>
                    <span className="sc-actions">
                      <button type="button" className="sc-act" aria-label={`Copy ${url}`}
                        title={copied === ckey ? 'Copied' : 'Copy URL'} onClick={() => copyText(url, ckey)}>
                        <FontAwesomeIcon icon={copied === ckey ? faCheck : faCopy} />
                      </button>
                      <button type="button" className="sc-act" aria-label={`Open ${label} in a tab`}
                        title="Open in a tab" onClick={() => running.onOpen(port)}>
                        <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {sections.map(section => {
          const empty = section.items.length === 0;
          if (section.id === 'saved' && empty && (!folder || filter)) return null;
          if (section.id === 'detected') {
            if (empty && !section.folded) return null;
            if (section.folded && !(scan?.folder === folder && scan.commands.length)) return null;
          }
          if (section.id === 'history' && empty) return null;
          const foldable = section.id === 'detected' || section.id === 'history';
          // Scoped: a few per group, the rest behind Show more (a filter shows all).
          const cappable = scoped && section.id !== 'history' && !filter.trim() && section.items.length > SCOPED_SHOWN + 1;
          const capped = cappable && !expanded.has(section.id);
          const shown = section.id === 'history' ? section.items.slice(0, historyLimit) : capped ? section.items.slice(0, SCOPED_SHOWN) : section.items;
          if (section.id === 'recent' && empty) return null;
          return (
            <div key={section.id} className="sc-group">
              {foldable ? (
                <button type="button" className="sc-group-head is-toggle" aria-expanded={!section.folded}
                  onClick={() => (section.id === 'history' ? setHistoryOpen(open => !open) : setDetectedOpen(section.folded))}>
                  {section.title}
                  <span className="sc-count">{section.items.length}</span>
                  <FontAwesomeIcon icon={faChevronDown} className="sc-group-arrow" />
                </button>
              ) : (!empty || brief) && <h4 className="sc-group-head">{section.title}{!empty && <span className="sc-count">{section.items.length}</span>}</h4>}
              {!section.folded && (
                <ul className="sc-list">
                  {shown.map(item => (
                    <CommandRow key={item.key} item={item} saved={savedKeys.has(savedKey(item))}
                      busy={launching === item.key} disabled={!!launching} copied={copied === item.key}
                      onRun={run} onCopy={copy} onPin={pin} />
                  ))}
                </ul>
              )}
              {!section.folded && section.id === 'history' && shown.length < section.items.length && (
                <button type="button" className="sc-add" onClick={() => setHistoryLimit(n => n + HISTORY_PAGE)}>
                  Show {Math.min(HISTORY_PAGE, section.items.length - shown.length)} more
                </button>
              )}
              {!section.folded && cappable && (
                <button type="button" className="sc-add sc-more" aria-expanded={!capped} onClick={() => toggleExpanded(section.id)}>
                  <FontAwesomeIcon icon={capped ? faChevronDown : faChevronUp} className="sc-more-arrow" />
                  {capped ? `Show ${section.items.length - SCOPED_SHOWN} more` : 'Show less'}
                </button>
              )}
              {section.id === 'saved' && folder && (adding ? (
                <input className="sc-add-input" autoFocus aria-label={`Command to save for ${projectName(folder)}`}
                  placeholder={folders?.length > 1 ? `Command for ${projectName(folder)}, then ⏎` : 'Command to save, then ⏎'}
                  value={draft} onChange={event => setDraft(event.target.value)} onBlur={addDraft}
                  onKeyDown={event => {
                    if (event.key === 'Enter') addDraft();
                    if (event.key === 'Escape') { setDraft(''); setAdding(false); }
                  }} />
              ) : (
                <button type="button" className="sc-add" title={`Runs in ${folder}`}
                  onClick={() => setAdding(true)}>
                  <FontAwesomeIcon icon={faPlus} /> {empty ? `Save a command for ${projectName(folder)}` : 'Save a command'}
                </button>
              ))}
            </div>
          );
        })}
        {filter && total === 0 && <p className="sc-note">No commands match.</p>}
      </div>
    </section>
    </div>
  );
}

/**
 * The Project commands tab (Browse + menu): running servers, then the same
 * Commands list as the sidebar, with every past run as a last, folded group.
 * Beside it (below it when narrow), what the chosen project costs right now:
 * its processes and its tabs (ProjectPerformance), or with All projects the
 * busiest processes on the machine.
 */
export function ProjectCommandsPanel({ initialFolder, onRun, runningServers, performance = null, active = false }) {
  const history = useProjectRuns(true);
  const [folder, setFolder] = useState(initialFolder || '');
  const { data: perfData, error: perfError } = useScopedPerf(folder, !!performance && active);
  const servers = runningServers?.servers || [];
  return (
    <div className="sc-split">
      <header className="pw-head">
        <h2 className="pw-title" title={folder || undefined}>{folder ? projectName(folder) : 'All folders'}</h2>
        {performance && <PerfVitals data={perfData} folder={folder} servers={servers} />}
      </header>
      <div className={`sc-split-inner${performance ? ' has-perf' : ''}`}>
        <section className="sc-panel" aria-label="Commands">
          <SidebarCommands folder={initialFolder} pinFolder={!!initialFolder} history={history} onRun={onRun} running={runningServers}
            showHistory projectRail onFolderChange={setFolder} servers={runningServers?.status === 'ready' ? servers : undefined} />
        </section>
        {performance && (
          <section className="sc-perf" aria-label="Performance">
            <h4 className="sc-perf-title">Performance</h4>
            <ProjectPerformance data={perfData} error={perfError} folder={folder} tabs={performance.tabs} paneOf={performance.paneOf}
              onShowTab={performance.onShowTab} servers={servers} />
          </section>
        )}
      </div>
    </div>
  );
}
