import {
  faArrowDownShortWide, faArrowDownWideShort, faArrowLeft, faArrowRight, faArrowUp, faBars, faCheck, faChevronRight, faClockRotateLeft, faCopy,
  faExternalLinkAlt, faFile, faFileAudio, faFileCode, faFileExcel, faFileImage, faFilePdf,
  faEye, faEyeSlash, faFileVideo, faFileZipper, faFolder, faFolderTree, faHardDrive, faHouse, faList, faSearch,
  faTableCellsLarge, faThumbtack, faTimes, faPlay, faDiagramProject, faCheckDouble, faLink,
  faLinkSlash, faPlus, faSpinner, faPowerOff, faEllipsis, faBoxArchive, faBoxOpen
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IS_TAURI, startNativeDrag } from '../../utils/nativeDrag.js';
import { fetchCooldesk, linkCooldeskProject } from '../../services/cooldeskService.js';
import { getPreviewItem, VIDEO_EXTS } from '../../utils/filePreviewKind.js';
import { recordRecentChange } from '../../shared/recentChanges';
import { commandCwd, runInTerminal } from '../terminal/runInTerminal.js';
import { announceExplorerPath } from '../terminal/savedCommands.js';
import { isRealPointerMove } from '../../utils/helpers.js';
import { ARRANGE_OPTIONS, arrangeEntries, arrangeHeadings, fileDateLong, fileDateShort, useArrange } from '../../utils/arrangeFiles.js';
import { useFolderMotion } from './useFolderMotion.js';
import { isPinnedFile, onPinnedFoldersChange, PINNED_FOLDERS_KEY, togglePinnedFolder } from './pinnedFolders';
import '../../styles/fileManager.css';

// Lazy for the same reason GlobalSpotlight defers it — Prism + its ~20
// language grammars are real weight, not worth taxing every folder open for.
const PreviewPane = lazy(() => import('../spotlight/PreviewPane'));

const OPEN_IN_FILES = /Mac/.test(navigator.platform) ? 'Open in Finder' : 'Open in system file manager';

/** List a directory — Electron shim if present, otherwise the Tauri command. */
async function listDirRaw(path) {
  // Not the shim under Tauri: it turns a failure into [], so a folder that
  // can't be read looked empty.
  if (!IS_TAURI && window.electronAPI?.listDir) return window.electronAPI.listDir(path);
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('list_dir', { path });
}

/** Hand a path to the OS (opens a file with its default app, a folder in Explorer). */
// Native drag-out lives in utils/nativeDrag.js (shared with the Shelf).

// Archives Extract here can unpack (archive.rs, via the system tar).
const ARCHIVE_RE = /\.(zip|tar|tgz|tbz2|txz|7z|rar|tar\.gz|tar\.bz2|tar\.xz)$/i;

async function archiveOp(cmd, args) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(cmd, args);
}

async function openWithSystem(path) {
  if (window.electronAPI?.openFolder) return window.electronAPI.openFolder(path);
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('open_folder', { path });
}

// Last real mouse position. Opening/closing the Quick Look preview resizes
// `.fm-main` (see the container query in fileManager.css), which can cross a
// grid-column breakpoint and reflow every tile to a new cell — or, in list
// view, just shift column widths. Either way, if a stationary cursor ends up
// over a different row after that reflow, Chromium re-fires `mouseenter` on
// it even though the pointer never moved. Without this guard that synthetic
// event calls setCursor() and silently overrides the arrow-key selection that
// caused the resize in the first place. A real hover always carries
// coordinates that differ from the last recorded mouse position; a
// reflow-triggered one repeats the same coordinates because the pointer
// device never moved.
const lastPointerPos = { x: -1, y: -1 };
const isRealHover = (e) => isRealPointerMove(lastPointerPos, e);

// Directory cache shared across mounts: navigating back to a folder you've
// already seen is instant, and hovering a folder warms it before you click.
const dirCache = new Map();   // path -> entries[]
const inFlight = new Map();   // path -> Promise<entries[]>

function listDir(path) {
  if (inFlight.has(path)) return inFlight.get(path);
  const p = listDirRaw(path)
    .then(items => {
      const entries = Array.isArray(items) ? items : [];
      dirCache.set(path, entries);
      inFlight.delete(path);
      return entries;
    })
    .catch(err => {
      inFlight.delete(path);
      throw err;
    });
  inFlight.set(path, p);
  return p;
}

// Resolved `.cooldesk/` workspaces, keyed by folder — misses are cached too, so
// walking a deep tree doesn't re-probe the same ancestors on every navigation.
const projectCache = new Map();

/**
 * Find the `.cooldesk/` project that owns a folder by walking up from it.
 * Returns the workspace (with its root path) or null. Bounded to 8 levels, so a
 * folder outside any project costs a handful of cheap localhost calls, once.
 */
async function findProject(startPath) {
  let p = startPath;
  const walked = [];
  for (let i = 0; i < 8 && p; i++) {
    if (projectCache.has(p)) {
      const hit = projectCache.get(p);
      // Propagate the answer back down the path we walked, so siblings resolve
      // in a single lookup next time.
      walked.forEach(w => projectCache.set(w, hit));
      return hit;
    }
    walked.push(p);
    const cd = await fetchCooldesk(p);
    if (cd?.exists) {
      walked.forEach(w => projectCache.set(w, cd));
      return cd;
    }
    p = parentOf(p);
  }
  walked.forEach(w => projectCache.set(w, null));
  return null;
}

/**
 * Remember every `.cooldesk/` project we resolve — plus the group members it
 * names — so the sidebar can offer them from anywhere, not only from inside the
 * project. Without this, a project's links are reachable only once you have
 * already navigated into it, which is backwards: the sidebar is how you get there.
 */
function rememberProjects(cd) {
  if (!cd?.path) return loadJSON(PROJECTS_KEY, []);
  const known = loadJSON(PROJECTS_KEY, []);
  const byPath = new Map(known.map(p => [p.path.toLowerCase(), p]));
  const add = (entry) => {
    if (!entry?.path) return;
    const key = entry.path.toLowerCase();
    byPath.set(key, { ...(byPath.get(key) || {}), ...entry });
  };
  add({
    path: cd.path,
    name: cd.project?.name || baseName(cd.path),
    group: cd.group?.name || null,
    exists: true,
  });
  if (cd.hub?.path) {
    add({
      path: cd.hub.path,
      name: cd.hub.name ? `${cd.hub.name} (hub)` : baseName(cd.hub.path),
      group: cd.hub.name || null,
      exists: cd.hub.exists !== false,
    });
  }
  (cd.members || []).forEach(m => add({
    path: m.path,
    name: m.project?.name || m.name || baseName(m.path),
    group: cd.group?.name || null,
    exists: m.exists !== false,
  }));
  const next = [...byPath.values()];
  try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(next)); } catch { /* quota */ }
  return next;
}

const SEP = /[\\/]/;
// The order an arrangement runs in, in words ("Newest first").
/** Why a folder didn't open, from `list_dir`'s error. */
function folderErrorText(error) {
  if (/not a directory|no such file|os error 2\b/i.test(error)) return 'This folder was moved or deleted.';
  if (/not permitted|permission denied|access is denied/i.test(error)) {
    return /Mac/.test(navigator.platform)
      ? 'No permission to read this folder. Allow it in System Settings → Privacy & Security → Files & Folders.'
      : 'No permission to read this folder.';
  }
  return `Can’t open this folder: ${error}`;
}

function arrangeDirLabel({ key, dir }) {
  if (key === 'date') return dir < 0 ? 'Newest first' : 'Oldest first';
  if (key === 'size') return dir < 0 ? 'Largest first' : 'Smallest first';
  return dir > 0 ? 'A to Z' : 'Z to A';
}

// Shared with a folder tab's left column (pinnedFolders.js).
const PIN_KEY = PINNED_FOLDERS_KEY;
const VIEW_KEY = 'cooldesk.fm.view';
const HIDDEN_KEY = 'cooldesk.fm.showHidden';
const PROJECTS_KEY = 'cooldesk.fm.projects';
const PREVIEW_WIDTH_KEY = 'cooldesk.fm.previewWidth';
const PREVIEW_WIDTH_DEFAULT = 320;
const PREVIEW_WIDTH_MIN = 240;
const PREVIEW_WIDTH_MAX = 640;
// The command run to scaffold a `.cooldesk/` workspace in the folder you're
// browsing. It drives the plugin's own `/cd-init` rather than writing the
// folder here, so the manifest is authored by the thing that owns the format.
// Override in localStorage if your CLI lives elsewhere.

// Markers that say "this folder is a project root" — we only offer to set up a
// workspace where one plausibly belongs, instead of nagging in every folder.

function baseName(p) {
  const parts = String(p).split(SEP).filter(Boolean);
  return parts[parts.length - 1] || p;
}

/** Parent directory, or null when already at a root ("C:\", "/"). */
/** Back / Forward kept for a `rememberKey`, so a reload doesn't empty them. */
const HISTORY_MAX = 50;
function loadHistory(key) {
  const saved = key ? loadJSON(`${key}.history`, null) : null;
  const paths = Array.isArray(saved?.paths) ? saved.paths.filter(p => typeof p === 'string' && p) : [];
  if (!paths.length) return { paths, index: -1 };
  const index = Number.isInteger(saved.index) ? saved.index : paths.length - 1;
  return { paths, index: Math.max(0, Math.min(index, paths.length - 1)) };
}

// Host requests already followed. Outlives a remount, which would otherwise
// follow the last one again and leave the folder you had moved to.
const followedRequests = new WeakSet();

const trimSep = (p) => (p.length > 1 && !/^[A-Za-z]:[\\/]$/.test(p) ? p.replace(/[\\/]+$/, '') || p[0] : p);

function parentOf(p) {
  if (!p) return null;
  const isWin = p.includes('\\');
  const parts = p.split(SEP).filter(Boolean);
  if (parts.length <= 1) return null;
  parts.pop();
  return isWin ? parts.join('\\') + (parts.length === 1 ? '\\' : '') : '/' + parts.join('/');
}

/** Breadcrumb segments: [{ label, path }] from root to the current folder. */
const FOLDER_MOTION = { row: '.fm-item[data-drop-folder]', icon: '.fm-row-icon, .fm-tile-icon', name: '.fm-row-name, .fm-tile-name', title: '.fm-crumb.current', block: '.fm-item, .fm-group, .fm-empty' };
const folderOfRow = (el) => el.getAttribute('data-drop-folder');

function crumbsOf(p) {
  if (!p) return [];
  const isWin = p.includes('\\');
  const parts = p.split(SEP).filter(Boolean);
  return parts.map((label, i) => ({
    label,
    path: isWin
      ? parts.slice(0, i + 1).join('\\') + (i === 0 ? '\\' : '')
      : '/' + parts.slice(0, i + 1).join('/')
  }));
}

function formatSize(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes, i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

const EXT_ICONS = [
  [/\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i, faFileImage, '#38BDF8'],
  [new RegExp(`\\.(${[...VIDEO_EXTS].join('|')})$`, 'i'), faFileVideo, '#F472B6'],
  [/\.(mp3|wav|flac|m4a|ogg)$/i, faFileAudio, '#A78BFA'],
  [/\.pdf$/i, faFilePdf, '#F87171'],
  [/\.(zip|rar|7z|tar|gz|xz)$/i, faFileZipper, '#FBBF24'],
  [/\.(xlsx?|csv|tsv)$/i, faFileExcel, '#4ADE80'],
  [/\.(js|jsx|ts|tsx|rs|py|go|java|c|cpp|h|css|html|json|toml|yml|yaml|sh|ps1|md)$/i, faFileCode, '#60A5FA'],
];

function iconFor(entry) {
  if (entry.is_dir) return [faFolder, '#FACC15'];
  const name = baseName(entry.path);
  for (const [re, icon, color] of EXT_ICONS) if (re.test(name)) return [icon, color];
  return [faFile, '#94A3B8'];
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

/**
 * FileManager — the in-app folder browser. Opens as a modal over the current
 * view so browsing never bounces the user out to Explorer; the OS file manager
 * stays one click away for anything this can't do (rename, copy, properties).
 *
 * Navigation is single-click everywhere (folders enter, files open) — this is a
 * launcher, not an editor, so there is nothing to "select before acting on".
 * Hovering a folder prefetches it, so the click almost always lands on cached
 * contents. Keyboard drives the same moves: arrows + Enter, Backspace for the
 * parent, Ctrl+L to type a path, any printable key to filter.
 */
/**
 * @param {boolean} [inline] render in place (no backdrop/portal) — used by the
 *   sidebar-width Tabs page, where a full-screen modal covered everything.
 *   Inline it only takes the keyboard while focus is inside it, since the rest
 *   of the page is still right there and usable.
 * @param {boolean} [embedded] in place like `inline`, but with the full
 *   toolbar and filling its container — the Browse view's Files mode, which
 *   has a whole pane's width rather than a sidebar's.
 * @param {function} [onNavigate] (path) — the host owns the location: going
 *   to a folder asks it to, and it comes back as `initialPath` (a Browse tab,
 *   whose own address bar and Back / Forward then stand in for these)
 * @param {boolean} [hideToolbar] use the host's navigation header
 * @param {function} [onSpotlightActions] publish actions for the active folder
 * @param {boolean} [compact] with `embedded`, keep the two-row sidebar toolbar
 *   (Files mode docks the manager to the side once file tabs are open).
 * @param {(path: string, entry: object) => void} [onOpenFile] open files here
 *   instead of handing them to the OS default app (Files mode shows them as
 *   tabs; the upload picker selects them). `entry` has size / date.
 * @param {Set<string>} [picked] paths to mark as chosen (the upload picker).
 * @param {boolean} [projectBar] show the .cooldesk project bar / setup offer
 *   (off in Browse's narrow Files panel, where it crowds out the file list).
 * @param {boolean} [placesRow] Places / Pinned / linked projects as a chip row
 *   across the top instead of a 176px left column (Browse's Files panel).
 * @param {boolean} [quickLook] the hover-preview column beside the list (off
 *   where the host shows opened files itself).
 */
export function FileManager({ isOpen, keyboard = true, initialPath, places = [], onClose, inline: inlineProp = false, embedded = false, compact = false, onOpenFile, onNavigate = null, hideToolbar = false, onSpotlightActions, picked = null, projectBar = true, placesRow = false, quickLook = true, menuThemeClass = undefined, navigationRequest = null, defaultPath = null, rememberKey = null, closeButton = true, upButton = true }) {
  const inline = inlineProp || embedded;
  const windowRef = useRef(null);
  const [path, setPath] = useState(initialPath || '');
  // Navigation history — index points at the current entry, so back/forward
  // are just moves along this array (same model as a browser).
  const [history, setHistory] = useState(() => (initialPath ? [initialPath] : []));
  const [histIndex, setHistIndex] = useState(initialPath ? 0 : -1);
  const [entries, setEntries] = useState([]);
  const [entriesPath, setEntriesPath] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  // Compact (the sidebar's Files): newest first under Today, Yesterday, …,
  // picked from an "Arrange by" menu. Elsewhere the column headings sort.
  // Either way the choice is remembered.
  const { sort, setSort, arrangeBy } = useArrange(
    compact ? 'cooldesk.fm.arrange.compact' : 'cooldesk.fm.arrange',
    compact ? { key: 'date', dir: -1 } : { key: 'name', dir: 1 },
  );
  const [cursor, setCursor] = useState(0);       // keyboard/hover highlight index
  const [copied, setCopied] = useState(false);
  const [sysPlaces, setSysPlaces] = useState([]);
  const [pinned, setPinned] = useState(() => loadJSON(PIN_KEY, []));
  const [view, setView] = useState(() => localStorage.getItem(VIEW_KEY) || 'list');
  // Dot-folders (.cooldesk, .git, .claude …) are shown by default — on a dev
  // machine they are usually the reason you opened the folder at all.
  const [showHidden, setShowHidden] = useState(() => localStorage.getItem(HIDDEN_KEY) !== 'false');
  const [editingPath, setEditingPath] = useState(null); // string while the address bar is in edit mode
  const [crumbMenu, setCrumbMenu] = useState(null);     // { path, items, x } sibling picker
  const [showRecent, setShowRecent] = useState(false);
  // The Places/linked-projects sidebar (`.fm-sidebar`) is CSS-hidden below
  // 720px — no room for a fixed side panel at sidebar-dock widths. This
  // toggles it open as a temporary overlay instead, via the `fm-places-toggle`
  // button that CSS only shows at that same breakpoint (see fileManager.css).
  const [placesOpen, setPlacesOpen] = useState(false);
  // Inline (sidebar) compact toolbar: which of its dropdowns is open.
  const [compactMenu, setCompactMenu] = useState(null); // 'more' | 'goto' | 'sort' | null
  // Chip rows (placesRow): which chips are tucked under "+N", and its menu.
  const chipRowRefs = useRef({});
  const [rowHidden, setRowHidden] = useState({}); // section title → [paths]
  const [rowMore, setRowMore] = useState(null); // { title, left, top }
  const [, setRowTick] = useState(0);
  // Right-click on an item: { entry, left, top }. opStatus: the last
  // extract / compress, shown in the status bar for a few seconds.
  const [entryMenu, setEntryMenu] = useState(null);
  const [opStatus, setOpStatus] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  // The sidebar's Commands list follows the folder shown here.
  useEffect(() => { if (isOpen !== false) announceExplorerPath(path); }, [path, isOpen]);
  useEffect(() => {
    if (!opStatus || opStatus.busy) return undefined;
    const t = setTimeout(() => setOpStatus(null), 5000);
    return () => clearTimeout(t);
  }, [opStatus]);
  useEffect(() => {
    if (!entryMenu) return undefined;
    const close = (e) => { if (!e.target?.closest?.('.fm-menu')) setEntryMenu(null); };
    window.addEventListener('mousedown', close, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close, true);
      window.removeEventListener('blur', close);
    };
  }, [entryMenu]);
  // Extract / compress next to the item; the folder watcher shows the result.
  const runArchive = useCallback(async (kind, entry) => {
    const name = entry.path.split(/[/\\]/).pop();
    setOpStatus({ busy: true, text: kind === 'extract' ? `Extracting ${name}…` : `Compressing ${name}…` });
    try {
      const out = kind === 'extract'
        ? await archiveOp('archive_extract', { path: entry.path })
        : await archiveOp('archive_compress', { paths: [entry.path] });
      recordRecentChange({ kind: 'file', label: `${kind === 'extract' ? 'Extracted' : 'Compressed'} ${name}`, path: out, isDir: kind === 'extract' });
      setOpStatus({ text: `${kind === 'extract' ? 'Extracted to' : 'Created'} ${out.split(/[/\\]/).pop()}` });
    } catch (err) {
      setOpStatus({ error: true, text: `Couldn’t ${kind === 'extract' ? 'extract' : 'compress'} ${name} — ${err}` });
    }
  }, []);
  // Screen coords for whichever popup is open. The bars that host the triggers
  // scroll horizontally (`overflow-x: auto`), which clips any absolutely
  // positioned child — so menus are rendered fixed, anchored to the trigger.
  const [menuPos, setMenuPos] = useState(null);
  const [childCounts, setChildCounts] = useState({});   // path -> item count, filled by prefetch
  const [project, setProject] = useState(null);         // owning .cooldesk/ workspace, if any
  const [ranCommand, setRanCommand] = useState(null);   // id of the command just launched
  const [knownProjects, setKnownProjects] = useState(() => loadJSON(PROJECTS_KEY, []));
  const [showLinkMenu, setShowLinkMenu] = useState(false);
  const [showCommandMenu, setShowCommandMenu] = useState(false);
  const [showProjectPicker, setShowProjectPicker] = useState(false);
  const [linking, setLinking] = useState(null);        // path being linked/unlinked
  const [linkError, setLinkError] = useState(null);
  const [candidateHubs, setCandidateHubs] = useState({}); // path -> group name if it's a hub
  const [listeningPorts, setListeningPorts] = useState([]); // live TCP listeners
  const [confirmKillPort, setConfirmKillPort] = useState(null);
  const [killingPort, setKillingPort] = useState(null);
  const filterRef = useRef(null);
  const listRef = useRef(null);
  const restoreListFocus = useRef(null);
  const keepFocus = useRef(false);
  const pathInputRef = useRef(null);
  const openFilter = useCallback(() => {
    if (hideToolbar) setFilterOpen(true);
    filterRef.current?.focus();
  }, [hideToolbar]);
  const clearFilter = useCallback(() => {
    setFilter('');
    if (hideToolbar) {
      setFilterOpen(false);
      windowRef.current?.focus({ preventScroll: true });
    }
  }, [hideToolbar]);
  const editPath = useCallback(() => {
    setEditingPath(path);
    setTimeout(() => pathInputRef.current?.select(), 0);
  }, [path]);
  useEffect(() => {
    if (isOpen && filterOpen && editingPath === null) filterRef.current?.focus({ preventScroll: true });
  }, [isOpen, filterOpen, editingPath]);
  // The breadcrumb scrolls sideways when it doesn't fit; keep the current
  // folder (the end) in view rather than the root.
  const crumbsRef = useRef(null);
  useEffect(() => {
    const el = crumbsRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [path, editingPath]);
  const hoverTimer = useRef(null);

  const internalFileDragPath = (e) => e.dataTransfer?.getData('application/x-cooldesk-file-path') || '';
  const isInternalFileDrag = (e) => {
    const types = Array.from(e.dataTransfer?.types || []);
    return types.includes('application/x-cooldesk-file-path') || types.includes('application/x-cooldesk-clipboard-paths');
  };
  const acceptInternalFileDrop = async (e, targetDir) => {
    const clipboardCopy = Array.from(e.dataTransfer?.types || []).includes('application/x-cooldesk-clipboard-paths');
    let sources = [];
    if (clipboardCopy) {
      try { sources = JSON.parse(e.dataTransfer.getData('application/x-cooldesk-clipboard-paths') || '[]'); } catch { /* malformed drag payload */ }
    } else {
      const source = internalFileDragPath(e);
      if (source) sources = [source];
    }
    sources = sources.filter(source => typeof source === 'string' && source);
    if (!sources.length || !targetDir) return false;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = clipboardCopy ? 'copy' : 'move';
    const succeeded = [];
    const failed = [];
    for (const source of sources) {
      try {
        await archiveOp(clipboardCopy ? 'file_copy' : 'file_move', { path: source, destDir: targetDir });
        succeeded.push(baseName(source));
      } catch (error) {
        failed.push(`${baseName(source)}: ${error?.message || error}`);
      }
    }
    dirCache.delete(targetDir);
    if (targetDir === path) {
      try { setEntries(await listDir(targetDir)); } catch { /* watcher will refresh */ }
    }
    const verb = clipboardCopy ? 'Copied' : 'Moved';
    if (succeeded.length) {
      const label = succeeded.length === 1 ? `${verb} ${succeeded[0]}` : `${verb} ${succeeded.length} items`;
      recordRecentChange({ kind: 'file', label, path: targetDir, isDir: true });
    }
    setOpStatus({ error: failed.length > 0, text: [
      succeeded.length ? `${verb} ${succeeded.length} item${succeeded.length === 1 ? '' : 's'}${targetDir === path ? '' : ` to ${baseName(targetDir)}`}` : '',
      ...failed,
    ].filter(Boolean).join(' · ') });
    return true;
  };

  // Native file drags (including Shelf items dragged out of their panel) are
  // reported by Tauri with paths and cursor coordinates. A folder row is a
  // destination; the rest of the visible list is the open folder. file_move
  // refuses name conflicts, so dropping never silently overwrites a file.
  useEffect(() => {
    if (!isOpen || !IS_TAURI) return undefined;
    let cancelled = false;
    let off = null;
    const pointTarget = (position) => {
      const scale = window.devicePixelRatio || 1;
      return document.elementFromPoint(position.x / scale, position.y / scale);
    };
    import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent(async ({ payload }) => {
        const { type, position, paths = [] } = payload || {};
        const point = position ? pointTarget(position) : null;
        const hit = windowRef.current?.contains(point) ? point : null;
        const list = hit?.closest?.('.fm-list');
        const folder = hit?.closest?.('[data-drop-folder]');
        const target = folder?.getAttribute('data-drop-folder') || (list ? path : null);
        if (type === 'enter' || type === 'over') {
          setDropTarget(target ? { path: target, folder: !!folder } : null);
          return;
        }
        if (type === 'leave') { setDropTarget(null); return; }
        if (type !== 'drop') return;
        setDropTarget(null);
        if (!target || !paths.length) return;
        const moved = [];
        const failed = [];
        const { invoke } = await import('@tauri-apps/api/core');
        for (const source of paths) {
          try {
            await invoke('file_move', { path: source, destDir: target });
            moved.push(source.split(/[\\/]/).pop());
          } catch (error) {
            failed.push(`${source.split(/[\\/]/).pop()}: ${error?.message || error}`);
          }
        }
        if (moved.length) {
          const label = moved.length === 1 ? `Moved ${moved[0]}` : `Moved ${moved.length} items`;
          recordRecentChange({ kind: 'file', label, path: target, isDir: true });
        }
        dirCache.delete(target);
        if (target === path) {
          try { setEntries(await listDir(target)); } catch { /* watcher will refresh */ }
        }
        setOpStatus({ error: failed.length > 0, text: [
          moved.length ? `Moved ${moved.length} item${moved.length === 1 ? '' : 's'}${target === path ? '' : ` to ${baseName(target)}`}` : '',
          ...failed,
        ].filter(Boolean).join(' · ') });
      }))
      .then(unlisten => { if (cancelled) unlisten(); else off = unlisten; })
      .catch(() => {});
    return () => { cancelled = true; off?.(); setDropTarget(null); };
  }, [isOpen, path]);

  // Re-anchor whenever the modal is opened on a different folder.
  useEffect(() => {
    if (!isOpen || !initialPath) return;
    setPath(initialPath);
    setHistory([initialPath]);
    setHistIndex(0);
    setFilter('');
    setFilterOpen(false);
    setCursor(0);
  }, [isOpen, initialPath]);

  useEffect(() => { localStorage.setItem(VIEW_KEY, view); }, [view]);
  useEffect(() => { localStorage.setItem(HIDDEN_KEY, String(showHidden)); }, [showHidden]);

  // Sidebar "Places" (Home/Desktop/Downloads/… + drives) — desktop only.
  useEffect(() => {
    if (!isOpen || sysPlaces.length) return;
    (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const list = await invoke('get_user_places');
        if (Array.isArray(list)) setSysPlaces(list);
      } catch { /* not running under Tauri — sidebar falls back to popular folders */ }
    })();
  }, [isOpen, sysPlaces.length]);

  // Opened with no folder to show (the sidebar's Files tool has none of its
  // own): start in `defaultPath` (the workspace's project folder), else the
  // folder last visited here, else Home. It used to sit on an empty path —
  // "This folder is empty", 0 items, and no way to tell where it was.
  useEffect(() => {
    if (!isOpen || path || initialPath) return;
    const requested = navigationRequest && !followedRequests.has(navigationRequest) ? navigationRequest.path : null;
    let remembered = null;
    try { remembered = rememberKey ? localStorage.getItem(rememberKey) : null; } catch { /* storage off */ }
    const start = requested || defaultPath || remembered || sysPlaces.find(p => p.name === 'Home')?.path;
    if (!start) return;
    const saved = loadHistory(rememberKey);
    const kept = saved.paths[saved.index] === start ? saved
      : { paths: [...saved.paths.slice(0, saved.index + 1), start], index: saved.index + 1 };
    setPath(start);
    setHistory(kept.paths);
    setHistIndex(kept.index);
  }, [isOpen, path, initialPath, defaultPath, rememberKey, sysPlaces, navigationRequest]);
  useEffect(() => {
    if (!rememberKey || !path) return;
    try {
      localStorage.setItem(rememberKey, path);
      const from = Math.max(0, histIndex + 1 - HISTORY_MAX);
      localStorage.setItem(`${rememberKey}.history`,
        JSON.stringify({ paths: history.slice(from, from + HISTORY_MAX), index: histIndex - from }));
    } catch { /* storage off */ }
  }, [rememberKey, path, history, histIndex]);

  // Load the current folder. Cached folders paint immediately and are then
  // revalidated in the background, so navigation never flashes a spinner twice.
  useEffect(() => {
    if (!isOpen || !path) return;
    let cancelled = false;
    const cached = dirCache.get(path);
    if (cached) {
      setEntries(cached);
      setEntriesPath(path);
      setError(null);
      setLoading(false);
    } else {
      setEntries([]);
      setLoading(true);
    }
    listDir(path)
      .then(items => {
        if (cancelled) return;
        setEntries(items);
        setEntriesPath(path);
        setError(null);
        setLoading(false);
      })
      .catch(err => {
        if (cancelled) return;
        setEntries([]);
        setEntriesPath(path);
        setError(String(err?.message || err));
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [isOpen, path]);

  // Live updates (Tauri): watch the folder on screen, and re-list it when its
  // contents change — a finished download or a file saved from another app
  // appears without a manual refresh. The Rust side (dir_watch.rs) waits
  // for changes to settle, so a download's temp-file-then-rename is one update.
  useEffect(() => {
    if (!isOpen || !path || !IS_TAURI) return;
    let stopped = false;
    let watching = false;
    let unlisten = null;
    (async () => {
      const [{ invoke }, { listen }] = await Promise.all([
        import('@tauri-apps/api/core'),
        import('@tauri-apps/api/event'),
      ]);
      const off = await listen('dir-changed', (e) => {
        if (e.payload?.path !== path) return;
        dirCache.delete(path);
        listDir(path)
          .then(items => { if (!stopped) setEntries(items); })
          .catch(() => { });
      });
      if (stopped) { off(); return; }
      unlisten = off;
      watching = true;
      invoke('watch_dir', { path }).catch(err => console.debug('[FileManager] watch failed:', err));
    })();
    return () => {
      stopped = true;
      unlisten?.();
      if (watching) {
        import('@tauri-apps/api/core')
          .then(({ invoke }) => invoke('unwatch_dir', { path }))
          .catch(() => { });
      }
    };
  }, [isOpen, path]);

  // Resolve the `.cooldesk/` project that owns the folder being viewed, so its
  // commands travel with you as you browse into subfolders.
  useEffect(() => {
    if (!isOpen || !path) return;
    let cancelled = false;
    findProject(path)
      .then(cd => {
        if (cancelled) return;
        setProject(cd);
        if (cd) setKnownProjects(rememberProjects(cd));
      })
      .catch(() => { if (!cancelled) setProject(null); });
    return () => { cancelled = true; };
  }, [isOpen, path]);

  // Seed the registry from the folders already in the sidebar. Each probe is a
  // single shallow lookup (no ancestor walk) and `projectCache` remembers the
  // misses, so this costs one pass per session — and means a project shows up
  // in the sidebar before you have ever browsed into it.
  useEffect(() => {
    if (!isOpen) return;
    const candidates = [...places, ...sysPlaces, ...loadJSON(PIN_KEY, []).filter(f => !isPinnedFile(f))]
      .map(f => f.path)
      .filter(p => p && !projectCache.has(p));
    if (!candidates.length) return;
    let cancelled = false;
    (async () => {
      for (const candidate of candidates) {
        if (cancelled) return;
        try {
          const cd = await fetchCooldesk(candidate);
          projectCache.set(candidate, cd?.exists ? cd : null);
          if (cd?.exists && !cancelled) setKnownProjects(rememberProjects(cd));
        } catch { /* sidecar down — try again next open */ }
      }
    })();
    return () => { cancelled = true; };
  }, [isOpen, places, sysPlaces]);

  // Linked projects: the current project's `group.json` members (star model —
  // the hub lists them, the sidecar resolves their relative paths and reports
  // whether they exist here) merged with every project seen before. The merge
  // is what makes links usable from Downloads or any other non-project folder.
  const linked = useMemo(() => {
    const byPath = new Map();
    knownProjects.forEach(p => p.path && byPath.set(p.path.toLowerCase(), p));
    (project?.members || []).forEach(m => {
      if (!m.path) return;
      byPath.set(m.path.toLowerCase(), {
        path: m.path,
        name: m.project?.name || m.name || baseName(m.path),
        exists: m.exists !== false,
        // Actual group members can be unlinked; registry-only entries can't.
        member: true,
      });
    });
    return [...byPath.values()].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [knownProjects, project]);

  // Projects we know about that aren't in this group yet — the Link menu.
  const linkCandidates = useMemo(() => {
    if (!project?.path) return [];
    const taken = new Set([
      project.path.toLowerCase(),
      ...(project.members || []).map(m => (m.path || '').toLowerCase()),
    ]);
    return knownProjects
      .filter(p => p.path && !taken.has(p.path.toLowerCase()) && p.exists !== false)
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [knownProjects, project]);

  // When the link menu opens, find out which candidates are already hubs — that
  // decides whether we add them to this group or join theirs.
  useEffect(() => {
    if (!showLinkMenu) return;
    let cancelled = false;
    (async () => {
      for (const c of linkCandidates) {
        if (cancelled) return;
        if (candidateHubs[c.path] !== undefined) continue;
        const cd = await fetchCooldesk(c.path);
        if (cancelled) return;
        setCandidateHubs(prev => ({ ...prev, [c.path]: cd?.group?.name || null }));
      }
    })();
    return () => { cancelled = true; };
  }, [showLinkMenu, linkCandidates, candidateHubs]);

  // Poll the OS for listening ports so declared services show real state. Only
  // runs while a project that actually declares services is on screen, so an
  // ordinary folder costs nothing.
  const hasServices = (project?.services?.length || 0) > 0;
  useEffect(() => {
    if (!isOpen || !hasServices) return;
    let cancelled = false;
    const read = async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const list = await invoke('list_listening_ports');
        if (!cancelled) setListeningPorts(Array.isArray(list) ? list : []);
      } catch { /* not Tauri, or netstat unavailable — services render as unknown */ }
    };
    read();
    const timer = setInterval(read, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [isOpen, hasServices]);

  const navigate = useCallback((target) => {
    if (!target) return;
    const next = trimSep(target);
    if (onNavigate) {
      // The host moves; the new folder arrives as initialPath, and the
      // re-anchor effect above shows it.
      setCrumbMenu(null); setShowRecent(false); setPlacesOpen(false); setEditingPath(null);
      onNavigate(next);
      return;
    }
    // Already here: a second entry would make Back look like it does nothing.
    if (next !== path) {
      keepFocus.current = true;
      setHistory(prev => [...prev.slice(0, histIndex + 1), next]);
      setHistIndex(histIndex + 1);
      setPath(next);
    }
    setFilter('');
    setCursor(0);
    setCrumbMenu(null);
    setShowRecent(false);
    setPlacesOpen(false);
    setEditingPath(null);

  }, [histIndex, onNavigate, path]);

  useEffect(() => {
    // With no folder yet, the start effect above opens the requested one.
    if (!isOpen || !path || !navigationRequest?.path || followedRequests.has(navigationRequest)) return;
    followedRequests.add(navigationRequest);
    if (navigationRequest.path !== path) navigate(navigationRequest.path);
  }, [isOpen, navigationRequest, navigate, path]);

  const goBack = useCallback(() => {
    if (histIndex <= 0) return;
    keepFocus.current = true;
    setHistIndex(i => i - 1);
    setPath(history[histIndex - 1]);
    setFilter('');
    setCursor(0);
  }, [histIndex, history]);

  const goForward = useCallback(() => {
    if (histIndex < 0 || histIndex >= history.length - 1) return;
    keepFocus.current = true;
    setHistIndex(i => i + 1);
    setPath(history[histIndex + 1]);
    setFilter('');
    setCursor(0);
  }, [histIndex, history]);

  const goUp = useCallback(() => {
    const up = parentOf(path);
    if (up) navigate(up);
  }, [path, navigate]);

  const hiddenCount = useMemo(() => entries.filter(e => e.hidden).length, [entries]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const pool = showHidden ? entries : entries.filter(e => !e.hidden);
    const rows = q
      ? pool.filter(e => baseName(e.path).toLowerCase().includes(q))
      : pool;
    return arrangeEntries(rows, sort);
  }, [entries, filter, sort, showHidden]);
  // Headings between the rows (Today, Yesterday, … or Folders, Images, …);
  // list view only, a grid keeps its tiles in step with the arrow keys.
  const headings = useMemo(() => (view === 'list' ? arrangeHeadings(visible, sort) : null), [visible, sort, view]);

  // Keep the cursor inside the (filterable) list at all times.
  const safeCursor = Math.min(cursor, Math.max(0, visible.length - 1));
  const current = visible[safeCursor];

  useFolderMotion({
    rootRef: windowRef, listRef, path, shownPath: !loading && entriesPath === path ? path : null,
    sel: FOLDER_MOTION, pathOf: folderOfRow,
    onReturn: (folder) => { const i = visible.findIndex(e => e.path === folder); if (i >= 0) setCursor(i); },
  });

  // Quick-Look-style preview for whatever's currently keyboard/hover-
  // highlighted (`cursor` already tracks that for both — see the row's
  // onMouseEnter below). Deliberately driven off the highlight, not click:
  // unlike GlobalSpotlight, a click here already opens the entry (folders
  // navigate, files launch externally), so there's no separate "select"
  // state to hang a preview off without changing that click behavior.
  const previewItem = useMemo(() => {
    if (!current || current.is_dir) return null;
    return getPreviewItem(current.path);
  }, [current]);

  // Drag-resizable preview column width. Dragging the handle on its left
  // edge shrinks/grows `.fm-main` in exchange — the handle itself sits
  // outside React's render loop for the drag (window-level mousemove/mouseup,
  // not state-driven) so it stays smooth at 60fps; only the final width on
  // mouseup gets persisted, not every intermediate tick.
  const [previewWidth, setPreviewWidth] = useState(() => {
    const stored = Number(localStorage.getItem(PREVIEW_WIDTH_KEY));
    return stored >= PREVIEW_WIDTH_MIN && stored <= PREVIEW_WIDTH_MAX ? stored : PREVIEW_WIDTH_DEFAULT;
  });
  const previewWidthRef = useRef(previewWidth);
  useEffect(() => { previewWidthRef.current = previewWidth; }, [previewWidth]);

  const startPreviewResize = useCallback((e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = previewWidthRef.current;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'col-resize';
    // Pointer capture (rather than plain window mousemove/mouseup) so the
    // drag still ends cleanly if the button is released outside this
    // element's bounds — e.g. the pointer crosses onto another window/monitor
    // mid-drag before mouseup. Without it, a release outside the handle can
    // leave the window-level listeners attached forever: the cursor stays
    // stuck at 'col-resize' and any later mouse movement over the app keeps
    // resizing the preview pane even with the button no longer held.
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);

    const onMove = (moveEvent) => {
      // Preview sits right of the handle — dragging left (mouse X decreasing)
      // widens it.
      const delta = startX - moveEvent.clientX;
      setPreviewWidth(Math.min(PREVIEW_WIDTH_MAX, Math.max(PREVIEW_WIDTH_MIN, startWidth + delta)));
    };
    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      target.releasePointerCapture?.(e.pointerId);
      document.body.style.cursor = prevCursor;
      localStorage.setItem(PREVIEW_WIDTH_KEY, String(previewWidthRef.current));
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }, []);

  const openEntry = useCallback((entry) => {
    if (!entry) return;
    if (entry.is_dir) navigate(entry.path);
    else if (onOpenFile) onOpenFile(entry.path, entry);
    else openWithSystem(entry.path).catch(err => console.error('[FileManager] open failed:', err));
  }, [navigate, onOpenFile]);

  // Warm a folder's contents (and its item count) shortly after hover, so the
  // click that follows renders instantly.
  const prefetch = useCallback((entry) => {
    if (!entry?.is_dir) return;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      if (dirCache.has(entry.path)) {
        setChildCounts(c => (c[entry.path] === undefined ? { ...c, [entry.path]: dirCache.get(entry.path).length } : c));
        return;
      }
      listDir(entry.path)
        .then(items => setChildCounts(c => ({ ...c, [entry.path]: items.length })))
        .catch(() => { });
    }, 120);
  }, []);

  const copyPath = useCallback(() => {
    navigator.clipboard?.writeText(path).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    }).catch(() => { });
  }, [path]);

  // Run a project command in a CoolDesk terminal tab (else the system
  // terminal), rooted at the project folder — not the folder you happen to
  // be browsing — plus the command's own relative cwd.
  const runCommand = useCallback(async (cmd) => {
    if (!cmd?.run || !project?.path) return;
    setRanCommand(cmd.id || cmd.run);
    setTimeout(() => setRanCommand(null), 1600);
    try {
      await runInTerminal({ command: cmd.run, cwd: commandCwd(project.path, cmd.cwd), label: cmd.label || cmd.id });
    } catch (err) {
      console.error('[FileManager] command failed:', cmd.run, err);
    }
  }, [project]);

  // Link another project into this one's group (or drop it). The sidecar owns
  // the write; we just refresh from the workspace it returns and drop the
  // resolver caches, since group membership just changed underneath them.
  const toggleLink = useCallback(async (memberPath, unlink = false, joinTheirGroup = false) => {
    const currentFolder = project?.path || path;
    if (!currentFolder || !memberPath) return;
    setLinking(memberPath);
    setLinkError(null);
    // Direction matters in a star: linking *into* an existing group means that
    // project stays the hub and this one becomes the member. Getting this
    // backwards would fork a second competing group.
    const [hub, member] = joinTheirGroup
      ? [memberPath, currentFolder]
      : [currentFolder, memberPath];
    const res = await linkCooldeskProject(hub, member, { unlink });
    setLinking(null);
    if (!res.ok) {
      setLinkError(res.error);
      return;
    }
    projectCache.clear();
    setShowLinkMenu(false);
    if (res.cooldesk) setKnownProjects(rememberProjects(res.cooldesk));
    // When we joined someone else's group the response describes *their*
    // project, not the one being browsed — re-resolve so the bar keeps showing
    // where we actually are (now with a back-pointer to the hub).
    if (joinTheirGroup) {
      const mine = await findProject(currentFolder);
      setProject(mine);
      if (mine) setKnownProjects(rememberProjects(mine));
    } else if (res.cooldesk) {
      setProject(res.cooldesk);
    }
  }, [path, project]);

  // Kill whatever holds a declared service's port. Two-step like the dev-servers
  // panel: the first click arms, the second within 3s actually kills.
  const killService = useCallback(async (port) => {
    if (!port) return;
    if (confirmKillPort !== port) {
      setConfirmKillPort(port);
      setTimeout(() => setConfirmKillPort(p => (p === port ? null : p)), 3000);
      return;
    }
    setConfirmKillPort(null);
    setKillingPort(port);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('kill_process_on_port', { port });
      setListeningPorts(prev => prev.filter(p => p.port !== port));
      // Re-read shortly after: the port takes a moment to actually free up.
      setTimeout(async () => {
        try {
          const { invoke: inv } = await import('@tauri-apps/api/core');
          const list = await inv('list_listening_ports');
          setListeningPorts(Array.isArray(list) ? list : []);
        } catch { /* ignore */ }
      }, 600);
    } catch (error) {
      console.error('[FileManager] kill_process_on_port failed:', port, error);
    } finally {
      setKillingPort(null);
    }
  }, [confirmKillPort]);

  const pickFolderToLink = async () => {
    setLinkError(null);
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const folder = await open({
        directory: true,
        multiple: false,
        defaultPath: project?.path || path,
        title: project ? 'Choose a folder to link' : 'Choose a CoolDesk project to link this folder to',
      });
      if (typeof folder === 'string') await toggleLink(folder, false, !project);
    } catch (error) {
      setLinkError(error.message || 'Could not link the folder.');
    }
  };

  const openService = useCallback(async (svc) => {
    const url = svc?.url || (svc?.port ? `http://localhost:${svc.port}` : null);
    if (!url) return;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_url', { url });
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  }, []);

  const togglePin = useCallback((folder) => {
    setPinned(togglePinnedFolder({ name: folder.name || baseName(folder.path), path: folder.path }));
  }, []);
  // A pin made in a folder tab (or another window) shows here too.
  useEffect(() => onPinnedFoldersChange(setPinned), []);

  useEffect(() => {
    if (isOpen && onSpotlightActions) setPinned(loadJSON(PIN_KEY, []));
  }, [isOpen, onSpotlightActions]);

  const isPinned = useMemo(
    () => pinned.some(f => f.path.toLowerCase() === (path || '').toLowerCase()),
    [pinned, path]
  );
  useEffect(() => {
    if (!onSpotlightActions || !isOpen || !path) return;
    onSpotlightActions({
      path,
      actions: [
        { id: 'filter-files', label: 'Filter files…', fa: faSearch, action: openFilter },
        filterOpen && { id: 'clear-filter', label: 'Clear filter', fa: faTimes, action: clearFilter },
        { id: 'go-to-folder', label: 'Go to folder…', desc: 'Open a folder by typing its path.', fa: faFolder, action: editPath },
        {
          id: 'pin-folder', label: isPinned ? 'Unpin folder from sidebar' : 'Pin folder to sidebar',
          fa: faThumbtack, action: () => togglePin({ path }),
        },
        {
          id: 'hidden-items', label: showHidden ? 'Hide hidden items' : 'Show hidden items',
          fa: showHidden ? faEyeSlash : faEye, action: () => setShowHidden(value => !value),
        },
        {
          id: 'folder-view', label: view === 'list' ? 'Grid view' : 'List view',
          fa: view === 'list' ? faTableCellsLarge : faList,
          action: () => setView(value => (value === 'list' ? 'grid' : 'list')),
        },
        ...pinned.filter(folder => !isPinnedFile(folder) && folder.path.toLowerCase() !== path.toLowerCase()).map(folder => ({
          id: `pinned-folder:${folder.path}`, section: 'Pinned folders',
          label: folder.name || baseName(folder.path), sub: folder.path,
          fa: faFolder, action: () => navigate(folder.path),
        })),
      ].filter(Boolean),
    });
  }, [onSpotlightActions, isOpen, path, openFilter, filterOpen, clearFilter, editPath, isPinned, togglePin, showHidden, view, pinned, navigate]);

  // Anchor a popup under its trigger, clamped to stay on screen.
  const anchorTo = useCallback((el) => {
    const r = el.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const width = Math.min(260, viewportWidth - 16);
    const left = Math.max(8, Math.min(r.left, viewportWidth - width - 8));
    const below = viewportHeight - r.bottom - 14;
    const above = r.top - 14;
    const openUp = below < 320 && above > below;
    const maxHeight = Math.max(0, Math.min(320, openUp ? above : below));
    setMenuPos({
      left, width, maxHeight,
      ...(openUp ? { bottom: viewportHeight - r.top + 6 } : { top: r.bottom + 6 }),
    });
  }, []);

  // Sibling picker: the chevron after a breadcrumb lists that folder's
  // subfolders, so you can hop sideways without walking up and back down.
  const openCrumbMenu = useCallback((crumbPath, e) => {
    e.stopPropagation();
    if (crumbMenu?.path === crumbPath) { setCrumbMenu(null); return; }
    anchorTo(e.currentTarget);
    setShowRecent(false);
    setShowLinkMenu(false);
    setCrumbMenu({ path: crumbPath, items: null });
    listDir(crumbPath)
      .then(items => setCrumbMenu(m => (m?.path === crumbPath ? { ...m, items: items.filter(i => i.is_dir).slice(0, 40) } : m)))
      .catch(() => setCrumbMenu(m => (m?.path === crumbPath ? { ...m, items: [] } : m)));
  }, [crumbMenu, anchorTo]);

  // Most recent distinct locations, newest first (drives the history dropdown).
  const recentPaths = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const p = history[i];
      if (seen.has(p)) continue;
      seen.add(p);
      out.push(p);
      if (out.length >= 10) break;
    }
    return out;
  }, [history]);

  // `keyboard`: false for a manager that's drawn but isn't the current tab
  // (a Browse multi view tile) — it stays on screen, the keys go elsewhere.
  useEffect(() => {
    if (!isOpen || !keyboard) return;
    const onKey = (e) => {
      // Inline: only while focus is inside the browser — otherwise arrows,
      // Backspace and typing belong to the rest of the page around it.
      if (inline && !windowRef.current?.contains(document.activeElement)
        && !document.activeElement?.closest?.('.fm-menu')) return;
      const focused = document.activeElement;
      const inFilter = focused === filterRef.current;
      const inPath = focused === pathInputRef.current;
      const row = focused?.closest('.fm-item');
      const inList = focused === listRef.current || row === focused;
      const inControl = focused?.closest('button, input, textarea, select, a[href], [contenteditable], video, audio, .fm-preview');
      if (e.defaultPrevented || e.isComposing) return;
      // While the modal is open it owns the keyboard: every key it acts on is
      // stopped here so app-level global shortcuts don't fire underneath it.
      // Without this, Alt+←/→ also flips the workspace/saved tabs (App.jsx) and
      // "/" is stolen by the spotlight's focus-search handler.
      const take = (preventDefault = true) => {
        if (preventDefault) e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      };
      if (e.key === 'Escape') {
        if (inControl && !inFilter && !inPath && !focused?.closest('.fm-menu')) return;
        take();
        if (entryMenu) {
          setEntryMenu(null);
          listRef.current?.querySelectorAll('.fm-item')[Math.min(cursor, visible.length - 1)]?.focus();
          return;
        }
        if (crumbMenu || showRecent || showLinkMenu || showCommandMenu || showProjectPicker || compactMenu || entryMenu || rowMore) {
          setCrumbMenu(null); setShowRecent(false); setShowLinkMenu(false); setShowCommandMenu(false); setShowProjectPicker(false); setCompactMenu(null); setEntryMenu(null); setRowMore(null); return;
        }
        if (editingPath !== null) { setEditingPath(null); return; }
        if (filter || filterOpen) { clearFilter(); return; }
        onClose?.();
        return;
      }
      if (focused?.closest('.fm-preview, .fm-menu')) return;
      if (inPath) return; // the address bar owns its own keys while focused
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') {
        take();
        editPath();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        take();
        openFilter();
        return;
      }
      if (inFilter) {
        if (e.key === 'ArrowDown' && visible.length) {
          take();
          listRef.current?.querySelectorAll('.fm-item')[Math.min(cursor, visible.length - 1)]?.focus();
        }
        return;
      }
      if ((inControl && !inList) || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const navigateFolder = action => {
        take();
        if (inList) restoreListFocus.current = path;
        action();
      };
      if (e.altKey && e.key === 'ArrowLeft') return navigateFolder(goBack);
      if (e.altKey && e.key === 'ArrowRight') return navigateFolder(goForward);
      if ((e.altKey && e.key === 'ArrowUp') || (!e.altKey && e.key === 'Backspace')) return navigateFolder(goUp);
      if (e.altKey) return;

      const columns = view === 'grid' && listRef.current
        ? getComputedStyle(listRef.current).gridTemplateColumns.trim().split(/\s+/).length
        : 1;
      const step = (delta) => {
        if (!visible.length) return;
        take();
        const next = Math.max(0, Math.min(visible.length - 1, Math.min(cursor, visible.length - 1) + delta));
        setCursor(next);
        listRef.current?.querySelectorAll('.fm-item')[next]?.focus();
      };
      if (e.key === 'ArrowDown') return step(columns);
      if (e.key === 'ArrowUp') return step(-columns);
      if (view === 'grid' && e.key === 'ArrowRight') return step(1);
      if (view === 'grid' && e.key === 'ArrowLeft') return step(-1);
      if (e.key === 'Home') return step(-visible.length);
      if (e.key === 'End') return step(visible.length);
      if (e.key === 'Enter') {
        const entry = visible[Math.min(cursor, visible.length - 1)];
        if (!entry) return;
        take();
        if (e.repeat) return;
        if (entry.is_dir && inList) restoreListFocus.current = path;
        openEntry(entry);
        return;
      }
      if (!hideToolbar && !inFilter && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Let the character itself through into the input we're focusing, but
        // don't let anyone else claim it as a shortcut.
        take(false);
        openFilter();
      }
    };
    // Capture phase: we must see the key before the app-level listeners that
    // were registered earlier on window.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, keyboard, filter, filterOpen, clearFilter, hideToolbar, editPath, openFilter,
      visible, cursor, view, editingPath, crumbMenu, showRecent, showLinkMenu, showCommandMenu, showProjectPicker,
      onClose, goBack, goForward, goUp, openEntry, inline, compactMenu, entryMenu, rowMore, path]);

  // Inline has no backdrop, and its menus are portaled outside the window —
  // so close them on any press that lands in neither the window nor a menu
  // (presses inside the window are handled by its own onClick).
  const anyMenuOpen = !!(compactMenu || showLinkMenu || showCommandMenu || showProjectPicker || crumbMenu || showRecent);
  useEffect(() => {
    if (!inline || !anyMenuOpen) return;
    const onDown = (e) => {
      if (e.target?.closest?.('.fm-menu') || windowRef.current?.contains(e.target)) return;
      setCompactMenu(null); setShowLinkMenu(false); setShowCommandMenu(false); setShowProjectPicker(false); setCrumbMenu(null); setShowRecent(false);
    };
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [inline, anyMenuOpen]);

  // Inline: on open (or when a different folder chip is clicked) bring the
  // browser into view and give it focus, so the keyboard works right away.
  useEffect(() => {
    if (!inline || !isOpen || !keyboard) return;
    const el = windowRef.current;
    if (!el) return;
    if (document.activeElement?.closest('.bp-toolbar')) return;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [inline, isOpen, initialPath, keyboard]);

  useEffect(() => {
    if (restoreListFocus.current === null || restoreListFocus.current === path || entriesPath !== path
      || loading || !isOpen || !keyboard) return;
    const list = listRef.current;
    if (!list) return;
    restoreListFocus.current = null;
    if (document.activeElement === document.body || document.activeElement === windowRef.current || list.contains(document.activeElement)) {
      (list.querySelector('.fm-item.active') || list).focus();
    }
  }, [isOpen, keyboard, loading, path, entriesPath]);

  // Opening a folder with the mouse removes the row (or menu) that had focus.
  // Inline, keys only work with focus inside, so Backspace and Alt+← went dead.
  useEffect(() => {
    if (!keepFocus.current || !inline || !isOpen || !keyboard || loading || entriesPath !== path) return;
    keepFocus.current = false;
    if (document.activeElement === document.body) windowRef.current?.focus({ preventScroll: true });
  }, [inline, isOpen, keyboard, loading, path, entriesPath]);

  // Keep the highlighted row scrolled into view as the cursor moves.
  useEffect(() => {
    listRef.current?.querySelectorAll('.fm-item')[safeCursor]?.scrollIntoView({ block: 'nearest' });
  }, [safeCursor]);

  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  // Chip rows (placesRow) stay one line each: chips that don't fit wrap
  // out of sight (the row is one chip tall, overflow hidden) and a "+N"
  // button lists them. Measured after every render and on resize.
  useLayoutEffect(() => {
    if (!placesRow) return;
    const next = {};
    for (const [title, el] of Object.entries(chipRowRefs.current)) {
      if (!el) continue;
      const kids = [...el.children];
      const top = kids[0]?.offsetTop ?? 0;
      const gone = kids.filter(k => k.offsetTop > top).map(k => k.dataset.path);
      if (gone.length) next[title] = gone;
    }
    if (JSON.stringify(next) !== JSON.stringify(rowHidden)) setRowHidden(next);
  });
  useEffect(() => {
    const el = windowRef.current;
    if (!placesRow || !el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setRowTick(t => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [placesRow, isOpen]);

  if (!isOpen) return null;

  const crumbs = crumbsOf(path);
  const canLinkFromProjectsRow = placesRow && projectBar && IS_TAURI && !!path;
  const sidebar = [
    // As chips, a project that isn't on this machine is just noise (it
    // can't be opened); the column keeps it, struck through.
    // As chips the row label is just "Projects" (a group's name is long).
    { title: placesRow ? 'Projects' : (project?.group?.name || 'Projects'), items: placesRow ? linked.filter(i => i.exists !== false) : linked, kind: 'linked' },
    // In the embedded Browser view this is a single project control row.
    // Other places remain reachable via Spotlight and the file picker instead
    // of pushing the file list down with three more chip rows.
    ...(!placesRow ? [
      { title: 'Pinned', items: pinned },
      { title: 'Places', items: sysPlaces },
      { title: 'Popular', items: places },
    ] : []),
  ].filter(s => s.items?.length || (s.kind === 'linked' && canLinkFromProjectsRow && !compact))
    // One line per row: the folder you're in leads its row, so it's never
    // the one tucked under "+N".
    .map(sec => (placesRow
      ? { ...sec, items: [...sec.items].sort((a, b) => (b.path.toLowerCase() === path.toLowerCase()) - (a.path.toLowerCase() === path.toLowerCase())) }
      : sec));
  const hasProjectsRow = sidebar.some(s => s.kind === 'linked');
  // A chip's label is just the name; two with the same name ("CoolDesk"
  // twice) are told apart by the path in their tooltip.
  const sideLabel = (section, item) => item.name || baseName(item.path);

  // One section's places, as column rows or chips.
  const renderSideItems = (section) => section.items.map(item => {
    const isDrive = /^[A-Za-z]:\\?$/.test(item.path);
    const active = item.path.toLowerCase() === path.toLowerCase();
    // A linked project that isn't cloned on this machine stays
    // listed but inert — the link is real, the folder isn't.
    const missing = section.kind === 'linked' && item.exists === false;
    // A pinned file opens (as a file tab, or with its app); a folder is browsed.
    const file = section.title === 'Pinned' && isPinnedFile(item);
    const fileIcon = file ? iconFor({ path: item.path, is_dir: false }) : null;
    return (
      <button
        key={`${section.title}-${item.path}`}
        data-path={item.path}
        className={`fm-side-item ${active ? 'active' : ''} ${missing ? 'missing' : ''}`}
        onClick={() => {
          if (missing) return;
          if (file) openEntry({ path: item.path, is_dir: false });
          else navigate(item.path);
          setPlacesOpen(false);
        }}
        onMouseEnter={() => !missing && !file && prefetch({ is_dir: true, path: item.path })}
        title={missing ? `${item.path}\n(not on this machine)` : item.path}
      >
        <FontAwesomeIcon
          icon={file ? fileIcon[0] : section.kind === 'linked'
            ? faDiagramProject
            : (isDrive ? faHardDrive : (item.name === 'Home' ? faHouse : faFolder))}
          className="fm-side-icon"
          style={file ? { color: fileIcon[1] } : undefined}
        />
        <span className="fm-side-label">{sideLabel(section, item)}</span>
        {/* Only real group members can be unlinked, and never
            the hub's own entry — that would orphan the group. */}
        {section.kind === 'linked' && item.member
          && item.path.toLowerCase() !== (project?.path || '').toLowerCase() && (
          <span
            className="fm-side-unpin"
            onClick={(e) => { e.stopPropagation(); toggleLink(item.path, true); }}
            title={`Unlink ${item.name} from this group`}
          >
            <FontAwesomeIcon
              icon={linking === item.path ? faSpinner : faLinkSlash}
              spin={linking === item.path}
            />
          </span>
        )}
        {section.title === 'Pinned' && (
          <span
            className="fm-side-unpin"
            onClick={(e) => { e.stopPropagation(); togglePin(item); }}
            title="Unpin"
          >
            <FontAwesomeIcon icon={faTimes} />
          </span>
        )}
      </button>
    );
  });

  const SortHeader = ({ label, k, className }) => (
    <button
      className={`fm-col-head ${className || ''} ${sort.key === k ? 'active' : ''}`}
      onClick={() => arrangeBy(k)}
    >
      {label}
      {sort.key === k && <span className="fm-sort-arrow">{sort.dir === 1 ? '▲' : '▼'}</span>}
    </button>
  );

  // Dropdowns are position:fixed at coordinates from the trigger's rect. Inline,
  // the browser lives inside the app's sliding face track, which carries a
  // CSS transform — and a transformed ancestor becomes the containing block
  // for fixed children, so the menus landed offset by the track's translate.
  // Portaling them to <body> restores real viewport coordinates. (The modal
  // is already portaled, so it never had this problem.)
  const floatMenu = (node) => {
    if (!inline) return node;
    return createPortal(
      menuThemeClass ? <div className={menuThemeClass}>{node}</div> : node,
      document.body,
    );
  };

  // Filter box — shared by the full toolbar and the compact one.
  const searchBox = (
    <div className="fm-search">
      <FontAwesomeIcon icon={faSearch} className="fm-search-icon" />
      <input
        ref={filterRef}
        value={filter}
        onChange={(e) => { setFilter(e.target.value); setCursor(0); }}
        onKeyDown={(e) => {
          // Enter from the filter box opens the top hit — type a few
          // letters, hit Enter, you're there.
          if (e.key === 'Enter' && visible.length) { e.preventDefault(); openEntry(visible[Math.min(cursor, visible.length - 1)]); }
        }}
        placeholder="Filter…"
        aria-label="Filter files"
        spellCheck={false}
      />
      {(filter || filterOpen) && (
        <button className="fm-search-clear" onClick={clearFilter} title="Clear filter" aria-label="Clear filter">
          <FontAwesomeIcon icon={faTimes} />
        </button>
      )}
    </div>
  );

  // ── Compact toolbar (inline / sidebar) ───────────────────────────────────
  // The full toolbar is one row of 11 buttons + breadcrumb + filter; in a
  // ~300px sidebar that crushed the path into broken fragments. Here:
  //   row 1 — back · up · path (last two folders; earlier ones
  //           collapse into "…") · close
  //   row 2 — filter (full width) · "⋯" for everything else
  // The docked sidebar (`compact`) has a "Go to" menu instead of "…", keeps
  // "⋯" on row 1, and sorts from row 2 rather than from a row of its own.
  const tailCrumbs = crumbs.slice(-2);
  const hiddenCrumbs = crumbs.slice(0, -2);
  const toggleCompactMenu = (which, e) => {
    e.stopPropagation();
    if (compactMenu === which) { setCompactMenu(null); return; }
    anchorTo(e.currentTarget);
    setCrumbMenu(null); setShowRecent(false); setShowLinkMenu(false); setPlacesOpen(false);
    setCompactMenu(which);
  };
  const fromMenu = (fn) => () => { setCompactMenu(null); fn(); };
  // The "⋯" menu holds actions beyond navigation and search.
  const moreMenu = compactMenu === 'more' && floatMenu(
    <div className="fm-menu" style={menuPos} onClick={(e) => e.stopPropagation()}>
      <button className="fm-menu-item" onClick={fromMenu(editPath)}>
        <FontAwesomeIcon icon={faSearch} className="fm-menu-icon" />
        <span className="fm-menu-label">Go to path…</span>
      </button>
      {embedded && (
        <button className="fm-menu-item" onClick={fromMenu(() => togglePin({ name: baseName(path), path }))}>
          <FontAwesomeIcon icon={faThumbtack} className="fm-menu-icon" />
          <span className="fm-menu-label">{compact
            ? (isPinned ? 'Unpin this folder' : 'Pin this folder')
            : (isPinned ? 'Unpin from the sidebar' : 'Pin to the sidebar')}</span>
        </button>
      )}
      {compact && canLinkFromProjectsRow && !hasProjectsRow && (
        <button className="fm-menu-item" onClick={fromMenu(pickFolderToLink)} disabled={!!linking}>
          <FontAwesomeIcon icon={faLink} className="fm-menu-icon" />
          <span className="fm-menu-label">Link to a project…</span>
        </button>
      )}
      <button className="fm-menu-item" onClick={fromMenu(() => setShowHidden(v => !v))}>
        <FontAwesomeIcon icon={showHidden ? faEyeSlash : faEye} className="fm-menu-icon" />
        <span className="fm-menu-label">{showHidden ? 'Hide hidden items' : `Show hidden items (${hiddenCount})`}</span>
      </button>
      <button className="fm-menu-item" onClick={fromMenu(() => setView(v => (v === 'list' ? 'grid' : 'list')))}>
        <FontAwesomeIcon icon={view === 'list' ? faTableCellsLarge : faList} className="fm-menu-icon" />
        <span className="fm-menu-label">{view === 'list' ? 'Grid view' : 'List view'}</span>
      </button>
      <button className="fm-menu-item" onClick={fromMenu(copyPath)}>
        <FontAwesomeIcon icon={faCopy} className="fm-menu-icon" />
        <span className="fm-menu-label">Copy path</span>
      </button>
      <button className="fm-menu-item" onClick={fromMenu(() => openWithSystem(path))}>
        <FontAwesomeIcon icon={faExternalLinkAlt} className="fm-menu-icon" />
        <span className="fm-menu-label">{compact ? OPEN_IN_FILES : 'Open in system file manager'}</span>
      </button>
      {!compact && recentPaths.length > 1 && (
        <>
          <div className="fm-menu-heading">
            <FontAwesomeIcon icon={faClockRotateLeft} /> Recent
          </div>
          {recentPaths.filter(p => p !== path).slice(0, 8).map(p => (
            <button key={p} className="fm-menu-item" onClick={fromMenu(() => navigate(p))} title={p}>
              <FontAwesomeIcon icon={faFolder} className="fm-menu-icon" />
              <span className="fm-menu-label">{baseName(p)}</span>
              <span className="fm-menu-sub">{p}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );

  const pathInput = editingPath !== null && (
    <input
      ref={pathInputRef}
      className="fm-path-input"
      aria-label="Folder path"
      value={editingPath}
      autoFocus
      spellCheck={false}
      onChange={e => setEditingPath(e.target.value)}
      onBlur={() => setEditingPath(null)}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); navigate(editingPath.trim()); }
        if (e.key === 'Escape') { e.preventDefault(); setEditingPath(null); }
      }}
    />
  );

  // No Places drawer here: in the narrow sidebar it only covered the file
  // list, and its Popular section repeated the folder chips right above. Up,
  // the "…" ancestors list, the chips and "Go to path…" cover navigation —
  // so Pin is left out of "⋯" too (pins only show in that drawer).
  const sortLabel = (ARRANGE_OPTIONS.find(o => o.key === sort.key)?.label || '').toLowerCase();
  const moreButton = (
    <button className={`fm-icon-btn ${compactMenu === 'more' ? 'active' : ''}`}
      onClick={(e) => toggleCompactMenu('more', e)} title="More" aria-label="More" aria-expanded={compactMenu === 'more'}>
      <FontAwesomeIcon icon={faEllipsis} />
    </button>
  );
  // "Go to": the folders above this one, nearest first; the docked sidebar has
  // no Places column, so its pins, places and recent folders are here too.
  const gotoSections = [
    { items: [...(compact ? crumbs.slice(0, -1) : hiddenCrumbs)].reverse().map(c => ({ name: c.label, path: c.path })) },
    ...(compact ? [
      { title: 'Pinned', items: pinned.map(f => ({ name: f.name || baseName(f.path), path: f.path, file: isPinnedFile(f) })) },
      { title: 'Places', items: sysPlaces },
      { title: 'Recent', items: recentPaths.filter(p => p !== path).slice(0, 5).map(p => ({ name: baseName(p), path: p })) },
    ] : []),
  ].filter(section => section.items.length);
  const compactToolbar = (
    <div className="fm-toolbar fm-toolbar--compact">
      <div className="fm-tb-row">
        <button className="fm-icon-btn" onClick={goBack} disabled={histIndex <= 0} title="Back (Alt+←)">
          <FontAwesomeIcon icon={faArrowLeft} />
        </button>
        <button className="fm-icon-btn" onClick={goForward} disabled={histIndex >= history.length - 1}
          title="Forward (Alt+→)" aria-label="Forward">
          <FontAwesomeIcon icon={faArrowRight} />
        </button>
        {upButton && (
          <button className="fm-icon-btn" onClick={goUp} disabled={!parentOf(path)} title="Up one folder (Backspace)">
            <FontAwesomeIcon icon={faArrowUp} />
          </button>
        )}

        {compact && (
          <button className={`fm-icon-btn ${compactMenu === 'goto' ? 'active' : ''}`}
            onClick={(e) => toggleCompactMenu('goto', e)} aria-expanded={compactMenu === 'goto'}
            title="Go to a folder" aria-label="Go to a folder">
            <FontAwesomeIcon icon={faFolderTree} />
          </button>
        )}

        {pathInput || (
          <div className="fm-crumbs fm-crumbs--compact" onDoubleClick={editPath} title={`${path}\nDouble-click (or Ctrl+L) to type a path`}>
            {!compact && hiddenCrumbs.length > 0 && (
              <button
                className={`fm-crumb fm-crumb-more ${compactMenu === 'goto' ? 'active' : ''}`}
                onClick={(e) => toggleCompactMenu('goto', e)}
                title="Parent folders"
              >…</button>
            )}
            {tailCrumbs.map((c, i) => (
              <span key={c.path} className={`fm-crumb-wrap${c.path === path ? ' is-current' : ''}`}>
                {(i > 0 || (!compact && hiddenCrumbs.length > 0)) && (
                  <FontAwesomeIcon icon={faChevronRight} className="fm-crumb-sep" />
                )}
                <button
                  className={`fm-crumb ${c.path === path ? 'current' : ''}`}
                  onClick={() => c.path !== path && navigate(c.path)}
                  title={c.path}
                >
                  {c.label}
                </button>
              </span>
            ))}
          </div>
        )}

        {compact && moreButton}
        {closeButton && onClose && (
          <button className="fm-icon-btn fm-close" onClick={onClose} title="Close (Esc)">
            <FontAwesomeIcon icon={faTimes} />
          </button>
        )}
      </div>

      <div className="fm-tb-row">
        {searchBox}
        {compact ? (
          <button className={`fm-icon-btn ${compactMenu === 'sort' ? 'active' : ''}`}
            onClick={(e) => toggleCompactMenu('sort', e)} aria-expanded={compactMenu === 'sort'}
            title={`Sorted by ${sortLabel}, ${arrangeDirLabel(sort).toLowerCase()}`} aria-label="Sort">
            <FontAwesomeIcon icon={sort.dir === 1 ? faArrowDownShortWide : faArrowDownWideShort} />
          </button>
        ) : moreButton}
      </div>

      {compactMenu === 'goto' && floatMenu(
        <div className="fm-menu" style={menuPos} onClick={(e) => e.stopPropagation()}>
          {gotoSections.map(section => (
            <div key={section.title || 'parents'}>
              {section.title && <div className="fm-menu-heading">{section.title}</div>}
              {section.items.map(item => (
                <button key={item.path} className="fm-menu-item" title={item.path}
                  onClick={fromMenu(() => (item.file ? openEntry({ path: item.path, is_dir: false }) : navigate(item.path)))}>
                  <FontAwesomeIcon icon={item.file ? faFile : item.name === 'Home' ? faHouse : faFolder} className="fm-menu-icon" />
                  <span className="fm-menu-label">{item.name}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      {compactMenu === 'sort' && floatMenu(
        <div className="fm-menu" style={menuPos} onClick={(e) => e.stopPropagation()}>
          {ARRANGE_OPTIONS.map(o => (
            <button key={o.key} className="fm-menu-item" aria-pressed={sort.key === o.key}
              onClick={fromMenu(() => { if (sort.key !== o.key) arrangeBy(o.key); })}>
              <FontAwesomeIcon icon={faCheck} className="fm-menu-icon" style={{ visibility: sort.key === o.key ? 'visible' : 'hidden' }} />
              <span className="fm-menu-label">{o.label}</span>
            </button>
          ))}
          <div className="fm-menu-sep" />
          <button className="fm-menu-item" onClick={fromMenu(() => setSort(v => ({ ...v, dir: -v.dir })))}>
            <FontAwesomeIcon icon={sort.dir === 1 ? faArrowDownWideShort : faArrowDownShortWide} className="fm-menu-icon" />
            <span className="fm-menu-label">{arrangeDirLabel({ ...sort, dir: -sort.dir })}</span>
          </button>
        </div>
      )}

      {moreMenu}
    </div>
  );

  // The owning project's bars (setup offer / commands, folders, services).
  const projectBars = (
    <>
          {/* Project bar — the owning .cooldesk/ workspace: its commands, resource
              folders and open todo count, available from anywhere inside it. */}
          {projectBar && IS_TAURI && path && !project && !canLinkFromProjectsRow && (
            <div className="fm-project-bar">
              <button type="button" className="fm-link-chip" onClick={pickFolderToLink} disabled={!!linking}>
                <FontAwesomeIcon icon={faLink} /> Link to project…
              </button>
              {linkError && <span className="fm-menu-error" role="alert">{linkError}</span>}
            </div>
          )}

          {projectBar && project && (
            <div className="fm-project-bar">
              {/* As chips, the Projects row already shows (and highlights)
                  this project: the bar is just its commands. */}
              {!placesRow && <button
                className="fm-project-name"
                onClick={() => project.path !== path && navigate(project.path)}
                title={project.path === path ? project.path : `Go to project root — ${project.path}`}
              >
                <FontAwesomeIcon icon={faDiagramProject} />
                <span>{project.project?.name || baseName(project.path)}</span>
              </button>}

              {/* Member side of the star: one way home to the hub. */}
              {project.hub?.path && (
                <button
                  className={`fm-hub-chip ${project.hub.exists === false ? 'missing' : ''}`}
                  onClick={() => project.hub.exists !== false && navigate(project.hub.path)}
                  title={project.hub.exists === false
                    ? `${project.hub.path}
(hub not on this machine)`
                    : `Back to the hub of "${project.hub.name}" — ${project.hub.path}`}
                >
                  <FontAwesomeIcon icon={faLink} />
                  <span>{project.hub.name || 'Hub'}</span>
                </button>
              )}

              {project.commands.length > 0 && (
                <div className="fm-project-group fm-menu-anchor">
                  <button
                    type="button"
                    className={`fm-cmd-chip ${showCommandMenu ? 'active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      anchorTo(e.currentTarget);
                      setShowCommandMenu(v => !v);
                      setShowLinkMenu(false);
                      setCrumbMenu(null);
                      setShowRecent(false);
                    }}
                    title={`${project.commands.length} project command${project.commands.length === 1 ? '' : 's'}`}
                  >
                    <FontAwesomeIcon icon={faPlay} />
                    <span>Run</span>
                  </button>
                  {showCommandMenu && floatMenu(
                    <div className="fm-menu fm-command-menu" style={menuPos} onClick={(e) => e.stopPropagation()}>
                      {project.commands.map(cmd => {
                        const key = cmd.id || cmd.run;
                        const justRan = ranCommand === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            className="fm-menu-item"
                            onClick={() => { setShowCommandMenu(false); runCommand(cmd); }}
                            title={`${cmd.run}  ·  runs in ${project.path}`}
                          >
                            <FontAwesomeIcon icon={justRan ? faCheck : faPlay} className="fm-menu-icon" />
                            <span className="fm-menu-label">{cmd.label || cmd.id}</span>
                            <span className="fm-menu-sub">{cmd.run}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Resource folders declared in cooldesk.json jump straight there. */}
              {project.resources.filter(r => r.type === 'folder' && r.path).length > 0 && (
                <div className="fm-project-group fm-project-resources">
                  {project.resources.filter(r => r.type === 'folder' && r.path).map(r => {
                    // Manifest paths are POSIX-relative; rewrite to the host separator.
                    const sep = project.path.includes('\\') ? '\\' : '/';
                    const target = `${project.path}${sep}${r.path.replace(/[\\/]/g, sep)}`;
                    return (
                      <button
                        key={r.name || r.path}
                        className={`fm-res-chip ${target.toLowerCase() === path.toLowerCase() ? 'current' : ''}`}
                        onClick={() => navigate(target)}
                        onMouseEnter={() => prefetch({ is_dir: true, path: target })}
                        title={target}
                      >
                        <FontAwesomeIcon icon={faFolder} />
                        <span>{r.name || r.path}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Declared services, crossed with the OS's actual listeners: green
                  means it's really up, and you can open or kill it from here. */}
              {project.services.length > 0 && (
                <div className="fm-project-group fm-project-services">
                  {project.services.map(svc => {
                    const live = svc.port
                      ? listeningPorts.find(p => p.port === Number(svc.port))
                      : null;
                    const armed = confirmKillPort === Number(svc.port);
                    const busy = killingPort === Number(svc.port);
                    const label = svc.label || svc.id || `:${svc.port}`;
                    return (
                      <span
                        key={svc.id || svc.port}
                        className={`fm-svc-chip ${live ? 'live' : 'down'}`}
                        title={live
                          ? `${label} — listening on ${svc.port} (${live.process}, pid ${live.pid})`
                          : `${label} — not running${svc.port ? ` (port ${svc.port} free)` : ''}`}
                      >
                        <button
                          className="fm-svc-open"
                          onClick={() => live && openService(svc)}
                          disabled={!live}
                        >
                          <span className="fm-svc-dot" />
                          <span className="fm-svc-label">{label}</span>
                          {svc.port && <span className="fm-svc-port">:{svc.port}</span>}
                        </button>
                        {live && (
                          <button
                            className={`fm-svc-kill ${armed ? 'armed' : ''}`}
                            onClick={() => killService(Number(svc.port))}
                            title={armed ? 'Click again to kill' : `Kill ${live.process} (pid ${live.pid})`}
                          >
                            <FontAwesomeIcon icon={busy ? faSpinner : faPowerOff} spin={busy} />
                            {armed && <span>Kill?</span>}
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}

              {/* Link another project into this one's group. Candidates are the
                  projects we already know about that aren't members yet. */}
              <div className="fm-project-group fm-menu-anchor">
                <button
                  className={`fm-link-chip ${showLinkMenu ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    anchorTo(e.currentTarget);
                    setLinkError(null);
                    setShowLinkMenu(v => !v);
                    setCrumbMenu(null);
                    setShowRecent(false);
                  }}
                  title="Link another project into this group"
                >
                  <FontAwesomeIcon icon={faPlus} />
                  <span>Link</span>
                </button>
                {showLinkMenu && floatMenu(
                  <div className="fm-menu" style={menuPos} onClick={(e) => e.stopPropagation()}>
                    {linkError && <div className="fm-menu-empty fm-menu-error">{linkError}</div>}
                    {linkCandidates.length === 0 && !linkError && (
                      <div className="fm-menu-empty">
                        No other project suggestions.
                      </div>
                    )}
                    {IS_TAURI && <button type="button" className="fm-menu-item" onClick={pickFolderToLink} disabled={!!linking}>
                      <FontAwesomeIcon icon={faFolder} className="fm-menu-icon" />
                      <span className="fm-menu-label">Choose folder…</span>
                    </button>}
                    {linkCandidates.map(c => {
                      // If they already own a group, join it rather than starting
                      // a rival one with this project as hub.
                      const theirGroup = candidateHubs[c.path];
                      const join = !!theirGroup;
                      return (
                        <button
                          key={c.path}
                          className="fm-menu-item"
                          onClick={() => toggleLink(c.path, false, join)}
                          disabled={linking === c.path}
                          title={join
                            ? `Join "${theirGroup}" — ${c.name} stays the hub
${c.path}`
                            : `Add ${c.name} to this project's group
${c.path}`}
                        >
                          <FontAwesomeIcon
                            icon={linking === c.path ? faSpinner : faLink}
                            spin={linking === c.path}
                            className="fm-menu-icon"
                          />
                          <span className="fm-menu-label">{c.name}</span>
                          <span className="fm-menu-sub">
                            {join ? `join ${theirGroup}` : 'add to this group'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {project.todos.filter(t => t.status !== 'done').length > 0 && (
                <span
                  className="fm-todo-count"
                  title={project.todos.filter(t => t.status !== 'done').map(t => `• ${t.title || t.text}`).join('\n')}
                >
                  <FontAwesomeIcon icon={faCheckDouble} />
                  {project.todos.filter(t => t.status !== 'done').length} open
                </span>
              )}
            </div>
          )}
    </>
  );

  const windowEl = (
      <div
        ref={windowRef}
        className={`fm-window${inline ? ' fm-window--inline' : ''}${embedded ? ' fm-window--embedded' : ''}${placesRow ? ' fm-window--places-row' : ''}`}
        // Inline has no backdrop to give focus to, so make the window itself
        // focusable — clicking anywhere in it then routes keys to it.
        tabIndex={inline ? -1 : undefined}
        onClick={(e) => { e.stopPropagation(); setCrumbMenu(null); setShowRecent(false); setPlacesOpen(false); setCompactMenu(null); setShowCommandMenu(false); setShowProjectPicker(false); setRowMore(null); }}
      >
        {/* Toolbar: history + address bar + filter */}
        {hideToolbar ? (pathInput || filterOpen) && (
          <div className="fm-command-prompt">{pathInput || searchBox}</div>
        ) : inline && (!embedded || compact) ? compactToolbar : (
        <div className="fm-toolbar">
          <div className="fm-nav">
            {/* Only visible below the 720px breakpoint (see fileManager.css) —
                `.fm-sidebar` (Places/linked projects) is CSS-hidden there for
                lack of room, so this is the only way left to reach it. */}
            <button
              className={`fm-icon-btn fm-places-toggle ${placesOpen ? 'active' : ''}`}
              onClick={(e) => { e.stopPropagation(); setPlacesOpen(v => !v); setCrumbMenu(null); setShowRecent(false); }}
              title="Places"
            >
              <FontAwesomeIcon icon={faBars} />
            </button>
            {!onNavigate && (
              <>
                <button className="fm-icon-btn" onClick={goBack} disabled={histIndex <= 0} title="Back (Alt+←)">
                  <FontAwesomeIcon icon={faArrowLeft} />
                </button>
                <button className="fm-icon-btn" onClick={goForward} disabled={histIndex >= history.length - 1} title="Forward (Alt+→)">
                  <FontAwesomeIcon icon={faArrowRight} />
                </button>
              </>
            )}
            {upButton && (
              <button className="fm-icon-btn" onClick={goUp} disabled={!parentOf(path)} title="Up one folder (Backspace)">
                <FontAwesomeIcon icon={faArrowUp} />
              </button>
            )}
            {!embedded && <div className="fm-menu-anchor">
              <button
                className={`fm-icon-btn ${showRecent ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  anchorTo(e.currentTarget);
                  setShowRecent(v => !v);
                  setCrumbMenu(null);
                  setShowLinkMenu(false);
                }}
                title="Recent locations"
              >
                <FontAwesomeIcon icon={faClockRotateLeft} />
              </button>
              {showRecent && floatMenu(
                <div className="fm-menu" style={menuPos} onClick={(e) => e.stopPropagation()}>
                  {recentPaths.map(p => (
                    <button key={p} className={`fm-menu-item ${p === path ? 'current' : ''}`} onClick={() => navigate(p)} title={p}>
                      <FontAwesomeIcon icon={faFolder} className="fm-menu-icon" />
                      <span className="fm-menu-label">{baseName(p)}</span>
                      <span className="fm-menu-sub">{p}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>}
          </div>

          {/* Address bar — breadcrumbs by default, a text field on click/Ctrl+L */}
          {pathInput || (onNavigate ? (
            // The host's address bar shows where this is.
            <span className="fm-crumbs-spacer" />
          ) : (
            <div
              ref={crumbsRef}
              className="fm-crumbs"
              onDoubleClick={() => { setEditingPath(path); setTimeout(() => pathInputRef.current?.select(), 0); }}
              title="Double-click (or Ctrl+L) to type a path"
            >
              {crumbs.map((c, i) => (
                <span key={c.path} className="fm-crumb-wrap">
                  <button
                    className={`fm-crumb ${i === crumbs.length - 1 ? 'current' : ''}`}
                    onClick={() => c.path !== path && navigate(c.path)}
                    title={c.path}
                  >
                    {c.label}
                  </button>
                  <span className="fm-menu-anchor">
                    <button
                      className={`fm-crumb-chev ${crumbMenu?.path === c.path ? 'active' : ''}`}
                      onClick={(e) => openCrumbMenu(c.path, e)}
                      title={`Jump to a folder in ${c.label}`}
                    >
                      <FontAwesomeIcon icon={faChevronRight} />
                    </button>
                    {crumbMenu?.path === c.path && floatMenu(
                      <div className="fm-menu" style={menuPos} onClick={(e) => e.stopPropagation()}>
                        {crumbMenu.items === null && <div className="fm-menu-empty">Loading…</div>}
                        {crumbMenu.items?.length === 0 && <div className="fm-menu-empty">No subfolders</div>}
                        {crumbMenu.items?.map(item => (
                          <button
                            key={item.path}
                            className={`fm-menu-item ${path.toLowerCase() === item.path.toLowerCase() ? 'current' : ''}`}
                            onClick={() => navigate(item.path)}
                            onMouseEnter={() => prefetch(item)}
                          >
                            <FontAwesomeIcon icon={faFolder} className="fm-menu-icon" style={{ color: '#FACC15' }} />
                            <span className="fm-menu-label">{baseName(item.path)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </span>
                </span>
              ))}
            </div>
          ))}

          {searchBox}

          {embedded ? (
            <div className="fm-toolbar-actions">
              <button
                className={`fm-icon-btn ${compactMenu === 'more' ? 'active' : ''}`}
                onClick={(e) => toggleCompactMenu('more', e)}
                title="More: pin, hidden items, view, copy path, recent"
              >
                <FontAwesomeIcon icon={faEllipsis} />
              </button>
              {moreMenu}
            </div>
          ) : (
            <div className="fm-toolbar-actions">
              <button
                className={`fm-icon-btn ${isPinned ? 'pinned' : ''}`}
                onClick={() => togglePin({ name: baseName(path), path })}
                title={isPinned ? 'Unpin this folder' : 'Pin this folder to the sidebar'}
              >
                <FontAwesomeIcon icon={faThumbtack} />
              </button>
              <button
                className={`fm-icon-btn ${showHidden ? 'active' : ''}`}
                onClick={() => setShowHidden(v => !v)}
                title={showHidden
                  ? `Hiding nothing — ${hiddenCount} hidden item${hiddenCount === 1 ? '' : 's'} shown`
                  : `Show hidden items (${hiddenCount} here)`}
              >
                <FontAwesomeIcon icon={showHidden ? faEye : faEyeSlash} />
              </button>
              <button
                className="fm-icon-btn"
                onClick={() => setView(v => (v === 'list' ? 'grid' : 'list'))}
                title={view === 'list' ? 'Switch to grid view' : 'Switch to list view'}
              >
                <FontAwesomeIcon icon={view === 'list' ? faTableCellsLarge : faList} />
              </button>
              <button className="fm-icon-btn" onClick={copyPath} title="Copy path">
                <FontAwesomeIcon icon={copied ? faCheck : faCopy} />
              </button>
              <button className="fm-icon-btn" onClick={() => openWithSystem(path)} title="Open in system file manager">
                <FontAwesomeIcon icon={faExternalLinkAlt} />
              </button>
              {closeButton && onClose && (
                <button className="fm-icon-btn fm-close" onClick={onClose} title="Close (Esc)">
                  <FontAwesomeIcon icon={faTimes} />
                </button>
              )}
            </div>
          )}
        </div>
        )}

        {!placesRow && projectBars}

        <div className="fm-body">
          {sidebar.length > 0 && (
            <div
              className={`fm-sidebar ${placesOpen ? 'fm-sidebar--open' : ''} ${placesRow ? 'fm-sidebar--row' : ''}`}
              onClick={(e) => e.stopPropagation()}
            >
              {sidebar.map(section => (
                <div key={section.title} className={`fm-side-section ${section.kind === 'linked' ? 'fm-side-linked' : ''}`}>
                  <div className="fm-side-title">
                    {section.kind === 'linked' && <FontAwesomeIcon icon={faLink} className="fm-side-title-icon" />}
                    {section.title}
                  </div>
                  {placesRow && section.kind === 'linked' ? (
                    <>
                      <div className="fm-side-chips">
                        {section.items.length > 0 && (
                          <div className="fm-menu-anchor">
                            <button
                              type="button"
                              className={`fm-side-item fm-project-picker ${showProjectPicker ? 'active' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                anchorTo(e.currentTarget);
                                setShowProjectPicker(v => !v);
                                setShowLinkMenu(false);
                                setShowCommandMenu(false);
                                setCrumbMenu(null);
                                setShowRecent(false);
                              }}
                              title="Choose project"
                            >
                              <FontAwesomeIcon icon={faDiagramProject} className="fm-side-icon" />
                              <span className="fm-side-label">{sideLabel(section, section.items.find(item => item.path.toLowerCase() === path.toLowerCase()) || section.items[0])}</span>
                              <FontAwesomeIcon icon={faChevronRight} className="fm-project-picker-chevron" />
                            </button>
                            {showProjectPicker && floatMenu(
                              <div className="fm-menu" style={menuPos} onClick={(e) => e.stopPropagation()}>
                                {section.items.map(item => {
                                  const active = item.path.toLowerCase() === path.toLowerCase();
                                  return (
                                    <button key={item.path} type="button" className={`fm-menu-item ${active ? 'current' : ''}`}
                                      onClick={() => { setShowProjectPicker(false); navigate(item.path); }} title={item.path}>
                                      <FontAwesomeIcon icon={faDiagramProject} className="fm-menu-icon" />
                                      <span className="fm-menu-label">{sideLabel(section, item)}</span>
                                    </button>
                                  );
                                })}
                                {project?.commands?.length > 0 && <div className="fm-menu-sep" />}
                                {project?.commands?.map(cmd => {
                                  const key = cmd.id || cmd.run;
                                  const justRan = ranCommand === key;
                                  return (
                                    <button key={key} type="button" className="fm-menu-item"
                                      onClick={() => { setShowProjectPicker(false); runCommand(cmd); }}
                                      title={`${cmd.run}  ·  runs in ${project.path}`}>
                                      <FontAwesomeIcon icon={justRan ? faCheck : faPlay} className="fm-menu-icon" />
                                      <span className="fm-menu-label">{cmd.label || cmd.id}</span>
                                      <span className="fm-menu-sub">{cmd.run}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      {canLinkFromProjectsRow && (
                        <button type="button" className="fm-link-chip fm-project-row-link"
                          onClick={pickFolderToLink} disabled={!!linking}
                          title={project ? 'Choose a folder to link' : 'Link this folder to a project'}>
                          <FontAwesomeIcon icon={faPlus} />
                          <span>Link</span>
                        </button>
                      )}
                    </>
                  ) : placesRow ? (
                    <>
                      <div className="fm-side-chips" ref={el => { chipRowRefs.current[section.title] = el; }}>
                        {renderSideItems(section)}
                      </div>
                      {rowHidden[section.title]?.length > 0 && (
                        <button
                          className={`fm-side-item fm-side-more ${rowMore?.title === section.title ? 'active' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            setRowMore(m => (m?.title === section.title ? null : { title: section.title, left: Math.max(8, Math.min(r.right - 260, window.innerWidth - 268)), top: r.bottom + 4 }));
                          }}
                          title={`${rowHidden[section.title].length} more`}
                        >
                          +{rowHidden[section.title].length}
                        </button>
                      )}
                      {section.kind === 'linked' && canLinkFromProjectsRow && (
                        <button type="button" className="fm-link-chip fm-project-row-link"
                          onClick={pickFolderToLink} disabled={!!linking}
                          title={project ? 'Choose a folder to link' : 'Link this folder to a project'}>
                          <FontAwesomeIcon icon={faPlus} />
                          <span>Link</span>
                        </button>
                      )}
                    </>
                  ) : renderSideItems(section)}
                </div>
              ))}
              {canLinkFromProjectsRow && linkError && <div className="fm-menu-error" role="alert">{linkError}</div>}
            </div>
          )}
          {rowMore && floatMenu(
            <div className="fm-menu" style={{ position: 'fixed', left: rowMore.left, top: rowMore.top, width: 260 }} onClick={(e) => e.stopPropagation()}>
              {(sidebar.find(sec => sec.title === rowMore.title)?.items || [])
                .filter(item => rowHidden[rowMore.title]?.includes(item.path))
                .map(item => (
                  <button
                    key={item.path}
                    className="fm-menu-item"
                    onClick={() => { setRowMore(null); navigate(item.path); }}
                    title={item.path}
                  >
                    <FontAwesomeIcon icon={rowMore.title === 'Projects' ? faDiagramProject : faFolder} className="fm-menu-icon" />
                    <span className="fm-menu-label">{sideLabel(sidebar.find(sec => sec.title === rowMore.title), item)}</span>
                  </button>
                ))}
            </div>
          )}
          {/* Embedded Browser view keeps project navigation and commands in
              the single Projects picker above; don't add more rows here. */}
          {!placesRow && projectBars}

          <div
            className={`fm-main ${dropTarget?.path === path && !dropTarget.folder ? 'is-file-drop-target' : ''}`}
            onDragOver={(e) => { if (isInternalFileDrag(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropTarget({ path, folder: false }); } }}
            onDrop={(e) => { void acceptInternalFileDrop(e, path); }}
          >
            {!compact && view === 'list' && (
              <div className="fm-col-heads">
                <SortHeader label="Name" k="name" className="fm-col-name" />
                <SortHeader label="Modified" k="date" className="fm-col-date" />
                <SortHeader label="Size" k="size" className="fm-col-size" />
              </div>
            )}

            <div
              className={`fm-list ${view === 'grid' ? 'fm-grid' : ''} ${dropTarget?.path === path && !dropTarget.folder ? 'is-file-drop-target' : ''}`}
              ref={listRef}
              role="list"
              aria-label="Files and folders"
              tabIndex={visible.length && !loading && !error ? -1 : 0}
              onDragOver={(e) => { if (isInternalFileDrag(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
              onDrop={(e) => { void acceptInternalFileDrop(e, path); }}
            >
              {loading && <div className="fm-empty fm-loading">Loading…</div>}
              {!loading && error && (
                <div className="fm-empty fm-error" role="alert">
                  {folderErrorText(error)}
                  {compact && parentOf(path) && <button type="button" className="fm-empty-action" onClick={goUp}>Go to the folder above</button>}
                </div>
              )}
              {!loading && !error && visible.length === 0 && (
                <div className="fm-empty">
                  {filter ? (compact ? `Nothing here matches “${filter.trim()}”` : 'Nothing matches that filter') : 'This folder is empty'}
                  {compact && filter && <button type="button" className="fm-empty-action" onClick={clearFilter}>Clear filter</button>}
                </div>
              )}
              {!loading && !error && visible.map((entry, i) => {
                const heading = headings?.[i] && <div key={`h:${headings[i]}:${entry.path}`} className="fm-group" role="presentation">{headings[i]}</div>;
                const [icon, color] = iconFor(entry);
                const name = baseName(entry.path);
                const count = childCounts[entry.path];
                const active = i === safeCursor;
                const isPicked = !!picked?.has(entry.path);
                const common = {
                  className: `fm-item ${view === 'grid' ? 'fm-tile' : 'fm-row'} ${active ? 'active' : ''} ${isPicked ? 'is-picked' : ''} ${entry.hidden ? 'hidden-entry' : ''} ${dropTarget?.path === entry.path ? 'is-file-drop-target' : ''}`,
                  role: 'listitem',
                  tabIndex: active ? 0 : -1,
                  onFocus: () => setCursor(i),
                  'data-drop-folder': entry.is_dir ? entry.path : undefined,
                  onDragOver: entry.is_dir ? (e) => { if (isInternalFileDrag(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; } } : undefined,
                  onDrop: entry.is_dir ? (e) => { void acceptInternalFileDrop(e, entry.path); } : undefined,
                  onClick: () => { setCursor(i); openEntry(entry); },
                  onContextMenu: (e) => {
                    e.preventDefault();
                    setCursor(i);
                    setEntryMenu({
                      entry,
                      left: Math.min(e.clientX, window.innerWidth - 248),
                      top: Math.min(e.clientY, window.innerHeight - 220),
                    });
                  },
                  onMouseEnter: (e) => { if (isRealHover(e)) {
                    if (!listRef.current?.contains(document.activeElement)) setCursor(i);
                    prefetch(entry);
                  } },
                  title: IS_TAURI ? `${entry.path}\nDrag out to copy it into a folder or an upload box` : entry.path,
                  // Drag out → copy into Finder/Explorer or a web upload field.
                  draggable: IS_TAURI,
                  onDragStart: IS_TAURI ? (e) => startNativeDrag(e, entry.path, entry.is_dir) : undefined,
                };
                if (view === 'grid') {
                  return (
                    <div key={entry.path} {...common}>
                      <FontAwesomeIcon icon={icon} style={{ color }} className="fm-tile-icon" />
                      <div className="fm-tile-name">{name}</div>
                      {isPicked && <FontAwesomeIcon icon={faCheck} className="fm-picked-mark fm-picked-tile" />}
                      <div className="fm-tile-sub">
                        {entry.is_dir ? (count !== undefined ? `${count} items` : 'Folder') : formatSize(entry.size)}
                      </div>
                    </div>
                  );
                }
                return [heading, (
                  <div key={entry.path} {...common}>
                    <div className="fm-col-name">
                      <FontAwesomeIcon icon={icon} style={{ color }} className="fm-row-icon" />
                      <span className="fm-row-name">{name}</span>
                      {entry.is_dir && count !== undefined && <span className="fm-row-count">{count}</span>}
                      {isPicked && <FontAwesomeIcon icon={faCheck} className="fm-picked-mark" />}
                    </div>
                    <div className="fm-col-date" title={fileDateLong(entry.date)}>
                      <span className="fm-date-long">{fileDateLong(entry.date)}</span>
                      <span className="fm-date-short">{fileDateShort(entry.date)}</span>
                    </div>
                    <div className="fm-col-size">{entry.is_dir ? '' : formatSize(entry.size)}</div>
                    <button
                      className="fm-row-action"
                      tabIndex={active ? 0 : -1}
                      aria-label={`Open ${name} with the system app`}
                      onClick={(e) => { e.stopPropagation(); openWithSystem(entry.path); }}
                      title={!compact ? 'Open in system file manager' : entry.is_dir ? OPEN_IN_FILES : 'Open with default app'}
                    >
                      <FontAwesomeIcon icon={faExternalLinkAlt} />
                    </button>
                  </div>
                )];
              })}
            </div>

            <div className="fm-status">
              <span>{visible.length} item{visible.length === 1 ? '' : 's'}{filter ? ` of ${entries.length}` : ''}</span>
              {!showHidden && hiddenCount > 0 && (
                <button className="fm-status-link" onClick={() => setShowHidden(true)}>
                  +{hiddenCount} hidden
                </button>
              )}
              {opStatus ? (
                <span className={`fm-status-op ${opStatus.error ? 'is-error' : ''}`}>
                  {opStatus.busy && <FontAwesomeIcon icon={faSpinner} spin />} {opStatus.text}
                </span>
              ) : !compact && current && <span className="fm-status-sel">{baseName(current.path)}</span>}
              {compact && linkError && !hasProjectsRow && <span className="fm-status-op is-error" role="alert">{linkError}</span>}
              <span className="fm-status-hint">
                <kbd>↑↓</kbd> move <kbd>↵</kbd> open <kbd>⌫</kbd> up <kbd>Ctrl+L</kbd> path
              </span>
            </div>

            {entryMenu && floatMenu(
              <div className="fm-menu fm-entry-menu" style={{ left: entryMenu.left, top: entryMenu.top }} onClick={(e) => e.stopPropagation()}>
                {(() => {
                  const { entry } = entryMenu;
                  const act = (fn) => () => { setEntryMenu(null); fn(); };
                  return (
                    <>
                      <button className="fm-menu-item" onClick={act(() => openEntry(entry))}>
                        <FontAwesomeIcon icon={entry.is_dir ? faFolder : faFile} className="fm-menu-icon" />
                        <span className="fm-menu-label">Open</span>
                      </button>
                      <button className="fm-menu-item" onClick={act(() => openWithSystem(entry.path).catch(() => { }))}>
                        <FontAwesomeIcon icon={faExternalLinkAlt} className="fm-menu-icon" />
                        <span className="fm-menu-label">{!entry.is_dir ? 'Open with default app' : compact ? OPEN_IN_FILES : 'Open in system file manager'}</span>
                      </button>
                      <div className="fm-menu-sep" />
                      {!entry.is_dir && ARCHIVE_RE.test(entry.path) && (
                        <button className="fm-menu-item" onClick={act(() => runArchive('extract', entry))} disabled={opStatus?.busy}>
                          <FontAwesomeIcon icon={faBoxOpen} className="fm-menu-icon" />
                          <span className="fm-menu-label">Extract here</span>
                        </button>
                      )}
                      <button className="fm-menu-item" onClick={act(() => runArchive('compress', entry))} disabled={opStatus?.busy}>
                        <FontAwesomeIcon icon={faBoxArchive} className="fm-menu-icon" />
                        <span className="fm-menu-label">Compress “{baseName(entry.path)}”</span>
                      </button>
                      <button className="fm-menu-item" onClick={act(() => navigator.clipboard.writeText(entry.path).catch(() => { }))}>
                        <FontAwesomeIcon icon={faCopy} className="fm-menu-icon" />
                        <span className="fm-menu-label">Copy path</span>
                      </button>
                    </>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Quick Look-style preview: a column beside the list, capped at
              half the manager's width when it's narrow, and under the list
              when it's narrower still (container queries, fileManager.css). */}
          {quickLook && previewItem && (
            <>
              <div className="fm-preview-resize" onPointerDown={startPreviewResize} title="Drag to resize" />
              <div className="fm-preview" style={{ width: previewWidth }}>
                <Suspense fallback={<div className="preview-pane" />}>
                  <PreviewPane item={previewItem} />
                </Suspense>
              </div>
            </>
          )}
        </div>
      </div>
  );

  if (inline) return windowEl;

  return createPortal(
    <div className="fm-backdrop" onClick={onClose}>
      {windowEl}
    </div>,
    document.body
  );
}
