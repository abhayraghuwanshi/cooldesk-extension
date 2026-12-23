import { AppMark } from '../../shared/components/AppMark';
import { fileMarkKind } from '../../shared/components/appMarks';
import { faCode, faDesktop, faGear, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import coolDockIcon from '../../../src-tauri/icons/paper/cooldesk-dock/128x128.png';
import { itemRankingService } from '../../services/itemRankingService';
import { isEditorApp, workspaceActivityService } from '../../services/workspaceActivityService';
import { useDockState } from './useDockState';
import { useCooldeskItems } from '../../shared/hooks/useCooldeskItems.js';
import { fileStack, stackLogo, useFolderIdentity } from '../../shared/hooks/useFolderIdentity.js';
import { closeLiveItem, useLiveItems } from './useLiveItems';
import { isMainWindowItem, openMainWindow } from './mainWindowItem.js';
import { openSettingsSection } from '../settings/settingsNav';
import '../../styles/dockbar.css';
import { useT } from '../../shared/i18n';

// Favicon resolution as an ordered fallback chain rather than a single source:
// stored workspace URLs are often missing their protocol (so `new URL()` throws)
// or point at domains the DuckDuckGo .ico endpoint doesn't have, which is why
// the dock was showing letter circles. Google's service is normalized-host
// based and returns a real icon (or a globe) instead of erroring, so it leads;
// DuckDuckGo is the backup; the letter avatar is the last resort.
const faviconSources = (rawUrl) => {
  if (!rawUrl) return [];
  let host = '';
  try {
    const withProto = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    host = new URL(withProto).hostname;
  } catch { return []; }
  if (!host) return [];
  return [
    `https://www.google.com/s2/favicons?domain=${host}&sz=64`,
    `https://icons.duckduckgo.com/ip3/${host}.ico`,
  ];
};

// Advance the <img> to its next candidate source on error; when the chain is
// exhausted, hide it and reveal the letter-avatar sibling.
const handleFaviconError = (e) => {
  const rest = (e.target.dataset.fallback || '').split('|').filter(Boolean);
  if (rest.length) {
    e.target.dataset.fallback = rest.slice(1).join('|');
    e.target.src = rest[0];
  } else {
    e.target.style.display = 'none';
    if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
  }
};

const AVATAR_COLORS = ['#3b82f6', '#f97316', '#a16207', '#22c55e', '#8b5cf6'];
const letterAvatar = (url) => {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { host = String(url || ''); }
  const letter = (host[0] || '?').toUpperCase();
  const hash = host.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return { letter, color: AVATAR_COLORS[hash % AVATAR_COLORS.length] };
};

const isPlace = (app) => app.appType === 'folder' || app.appType === 'file';

const hostOf = (rawUrl) => {
  try {
    const withProto = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    return new URL(withProto).hostname.replace(/^www\./, '');
  } catch { return String(rawUrl || ''); }
};

// A chip's short site name: the host without its ending — "github.com" →
// "github", "docs.google.com" → "docs.google", "bbc.co.uk" → "bbc". Display
// only; localhost, IPs and single-label hosts are left as they are.
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu']);
const siteName = (host) => {
  if (!host || /^[\d.:[\]]+$/.test(host) || !host.includes('.')) return host;
  const parts = host.split('.');
  parts.pop();
  if (parts.length > 1 && SECOND_LEVEL.has(parts[parts.length - 1])) parts.pop();
  return parts.join('.') || host;
};

// Name + parent folder for a folder/file chip: "…/compute-mesh/web" →
// { name: 'web', parent: 'compute-mesh' }. Files keep their extension — in a
// labeled chip "notes.md" reads better than "notes".
const placeLabel = (app) => {
  const parts = String(app.path || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
  const name = app.name || parts[parts.length - 1] || app.path || '';
  const parent = parts.length > 1 ? parts[parts.length - 2] : '';
  return { name, parent };
};

// Hover label for a filesystem path: the full path never fits the 150px chip,
// so keep the end (the part that names the thing): "/Users/me/a/b/c" →
// "…/b/c". Home becomes "~". Anything that isn't a path passes through.
const shortPath = (label) => {
  const s = String(label || '');
  if (!/^(~|\/|[A-Za-z]:[\\/])/.test(s)) return s;
  const home = s.replace(/^\/(Users|home)\/[^\\/]+/, '~').replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/i, '~');
  const sep = home.includes('\\') && !home.includes('/') ? '\\' : '/';
  const parts = home.split(/[\\/]/).filter(Boolean);
  if (home.length <= 36 || parts.length <= 2) return home;
  return `…${sep}${parts.slice(-2).join(sep)}`;
};

/**
 * What the bar shows for a workspace: its own links/apps, then its project's
 * committed .cooldesk items (same resolution as the workspace cards — see
 * useCooldeskItems). Linked projects become folder launchers; ones not on disk
 * are skipped, since the bar has no room for a "not found locally" state.
 * Shared by the launcher row and the picker's item counts so they agree.
 */
// What a link chip reads as: its page title, else the short site name.
const linkLabel = (u) => {
  const host = siteName(hostOf(u.url));
  return u.title && u.title !== u.url ? u.title : host;
};

// Two links on the same site that would show the same name ("netflix.com"
// and "netflix.com/browse" titled "Netflix") are one chip; the copy with a
// real title wins. Different pages of one site (two GitHub repos) stay apart.
function dedupeLinks(list) {
  const out = [];
  const at = new Map();
  for (const u of list) {
    const key = `${hostOf(u.url)}|${linkLabel(u).toLowerCase()}`;
    if (!at.has(key)) { at.set(key, out.length); out.push(u); continue; }
    const i = at.get(key);
    if (!(out[i].title && out[i].title !== out[i].url) && u.title && u.title !== u.url) out[i] = u;
  }
  return out;
}

function useDockItems(workspace) {
  const { cdLinks, cdFolders, cdFiles, cdProjects } = useCooldeskItems(workspace);
  const urls = useMemo(
    () => dedupeLinks([...(workspace?.urls || []).filter((u) => u.status !== 'draft'), ...cdLinks]),
    [workspace, cdLinks]
  );
  const apps = useMemo(() => [
    ...(workspace?.apps || []),
    ...cdProjects
      .filter((p) => p.exists && p.path)
      .map((p) => ({ name: p.name, path: p.path, appType: 'folder', _cd: true })),
    ...cdFolders,
    ...cdFiles,
  ], [workspace, cdProjects, cdFolders, cdFiles]);
  return { urls, apps };
}

// The × on an open chip. A span, not a button: the chip itself is a <button>.
// Closes the tab / quits the app; never removes anything from a workspace.
function CloseX({ label, onClose }) {
  const act = (e) => { e.stopPropagation(); e.preventDefault(); onClose(); };
  return (
    <span
      className="dockbar-close"
      role="button"
      tabIndex={-1}
      title={label}
      aria-label={label}
      onClick={act}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') act(e); }}
    >
      <FontAwesomeIcon icon={faXmark} />
    </span>
  );
}

// One chip in the inline workspace picker. Its own component so each can
// resolve its workspace's .cooldesk items for the count (a hook per chip).
function WorkspaceOption({ ws, idx, isCurrent, onPick, idxOffset = 0 }) {
  const t = useT();
  const { urls, apps } = useDockItems(ws);
  const count = urls.length + apps.length;
  const previews = useMemo(() => [
    ...urls.map((u) => {
      const [src, ...rest] = faviconSources(u.url);
      const { letter, color } = letterAvatar(/^https?:\/\//i.test(u.url) ? u.url : `https://${u.url}`);
      return { src, fallback: rest.join('|'), letter, color };
    }),
    ...apps.filter((a) => a.icon).map((a) => ({ src: a.icon, fallback: '', letter: (a.name || '?')[0].toUpperCase(), color: '#64748b' })),
  ].slice(0, 4), [urls, apps]);
  return (
    <button
      className={`dockbar-place dockbar-ws-option${isCurrent ? ' is-current' : ''} is-entering`}
      style={{ animationDelay: `${(idx + idxOffset) * 16}ms`, '--ws-color': ws.color || '#8b5cf6' }}
      onClick={() => onPick(ws)}
      aria-current={isCurrent ? 'true' : undefined}
    >
      {/* Up to four of the workspace's own icons (links first, then apps
          that have one), like a phone's folder; the initial when it has none. */}
      {previews.length > 0 ? (
        <span className="dockbar-place-tile dockbar-ws-option-tile dockbar-ws-grid">
          {previews.map((p, i) => (
            <span key={i} className="dockbar-ws-cell">
              {p.src ? (
                <img src={p.src} alt="" data-fallback={p.fallback} onError={handleFaviconError} />
              ) : null}
              <span className="dockbar-ws-letter" style={{ display: p.src ? 'none' : 'flex', background: p.color }}>{p.letter}</span>
            </span>
          ))}
          {Array.from({ length: 4 - previews.length }).map((_, i) => <span key={`e${i}`} className="dockbar-ws-cell is-empty" />)}
        </span>
      ) : (
        <span className="dockbar-place-tile dockbar-ws-option-tile">
          {(ws.name || '?').charAt(0).toUpperCase()}
        </span>
      )}
      <span className="dockbar-place-text">
        <span className="dockbar-place-name">{ws.name || t('db.untitled')}</span>
        <span className="dockbar-place-parent">{t(count === 1 ? 'db.items1' : 'db.itemsN', { n: count })}</span>
      </span>
    </button>
  );
}

const STANDALONE_DOCK = import.meta.env.VITE_STANDALONE_SURFACE === 'dock';
const MODE_KEY = STANDALONE_DOCK ? 'cooldock-dockbar-mode' : 'cooldesk-dockbar-mode';
const DEFAULT_MODE = STANDALONE_DOCK ? 'workspace' : 'active';
const loadMode = () => {
  try {
    const stored = localStorage.getItem(MODE_KEY);
    return stored === 'workspace' || stored === 'active' ? stored : DEFAULT_MODE;
  } catch { return DEFAULT_MODE; }
};

const invokeDock = async (cmd, args) => {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke(cmd, args);
  } catch (e) {
    console.error(`[DockBar] ${cmd} failed:`, e);
  }
};

/**
 * Taskbar-style horizontal dock: the active workspace's links and apps as a
 * single row of launchers. Rendered as the whole UI of the main window while
 * the dock is on a top/bottom edge (the window is only ~96px tall then, so
 * everything must fit one row — no popovers).
 */
export function WorkspaceDockBar({ workspaces = [], activeWorkspace, onSelectWorkspace, side = 'bottom' }) {
  const t = useT();
  const dockState = useDockState();
  const barPreferences = dockState?.bar || {};
  const magnification = Math.max(0, Math.min(3, Number(barPreferences.magnification ?? 1)));
  // Magnify the artwork, not the whole labeled chip; scaling a wide chip made
  // neighboring Dock items jump and overlap.
  const magnificationScale = [1, 1.04, 1.08, 1.12][magnification];
  // 'glass' is the colorless macOS-style preset: no custom colors at all,
  // dockbar.css draws a translucent shelf that follows light/dark mode.
  const isGlass = barPreferences.backgroundColor === 'glass';
  // Icons style: no text anywhere in the bar, like the macOS Dock. Names come
  // from the native tooltip (an OS window, so the short bar can't clip it).
  const iconsMode = barPreferences.itemStyle === 'icons';
  const itemColor = isGlass ? undefined : barPreferences.itemColor;
  let itemInk;
  if (/^#[0-9a-f]{6}$/i.test(itemColor)) {
    const [red, green, blue] = itemColor.slice(1).match(/../g).map(channel => {
      const value = parseInt(channel, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    itemInk = red * 0.2126 + green * 0.7152 + blue * 0.0722 > 0.179 ? '#000' : '#fff';
  }
  const showRunningIndicators = barPreferences.showRunningIndicators !== false;
  // Two views, switched from the logo: 'active' (the default) is everything
  // open right now — running apps and browser tabs, workspace or not, like the
  // macOS Dock's running section; 'workspace' is the active workspace's own
  // launchers.
  const [mode, setMode] = useState(loadMode);
  const toggleMode = useCallback(() => {
    setMode((m) => {
      const next = m === 'active' ? 'workspace' : 'active';
      try { localStorage.setItem(MODE_KEY, next); } catch { /* not persisted */ }
      return next;
    });
  }, []);
  const isActiveMode = mode === 'active';

  const workspace = activeWorkspace || workspaces[0] || null;
  const { urls, apps } = useDockItems(workspace);

  // Live running-apps + open-tabs state (shared with the sidebar's Active
  // card). `activity` is only a re-render tick; the matching itself goes
  // through the shared service. Running apps are only polled while shown.
  const { activity, liveApps, liveTabs } = useLiveItems(isActiveMode);

  const focusLiveApp = useCallback((app) => {
    if (isMainWindowItem(app)) { openMainWindow(app); return; }
    const api = window.electronAPI;
    if (!api) return;
    itemRankingService.recordLaunch(app);
    if (app.tabIndex != null && app.hwnd && api.focusAppTab) {
      api.focusAppTab(app.hwnd, app.tabIndex, app.title);
    } else if (api.focusApp && app.pid) {
      // Same fallback as the Tabs page: OS window scripting can fail silently
      // (missing Automation permission); `open` reliably raises the app.
      api.focusApp(app.pid, app.name, app.hwnd, app.path).catch(() => {
        if (app.path) api.launchApp?.(app.path);
      });
    } else if (app.path) {
      api.launchApp?.(app.path);
    }
  }, []);
  const focusLiveTab = useCallback(
    (tab) => workspaceActivityService.activate({ url: tab.url, title: tab.title }, { target: tab }),
    []
  );

  // One resolution pass for the whole row, so no two items claim the same tab
  // or window — and so each item's dot and its click read the same answer.
  // `activity` is not read here but must stay in the deps: resolveAll reads the
  // service's mutable snapshot, so a poll landing is the only signal that this
  // needs recomputing. eslint can't see that and calls it unnecessary.
  const resolved = useMemo(
    () => workspaceActivityService.resolveAll([...urls, ...apps]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [urls, apps, activity]
  );

  // Shared activity ranking: one order for every kind of item (see
  // itemRankingService). `rankTick` only re-renders when scores change.
  const [rankTick, setRankTick] = useState(0);
  useEffect(() => itemRankingService.subscribe(setRankTick), []);
  const rankedWorkspaceItems = useMemo(() => {
    const entries = [
      ...urls.map((item, idx) => ({ item, kind: 'url', idx })),
      ...apps.map((item, idx) => ({ item, kind: isPlace(item) ? 'place' : 'app', idx })),
    ];
    const byItem = new Map(entries.map((e) => [e.item, e]));
    return itemRankingService
      .rank(entries.map((e) => e.item), { isLive: (it) => !!resolved.get(it) })
      .map((it) => byItem.get(it));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urls, apps, resolved, rankTick]);
  const rankedLiveItems = useMemo(() => {
    const entries = [
      ...liveApps.map((item, idx) => ({ item, kind: 'app', idx })),
      ...liveTabs.map((item, idx) => ({ item: { ...item, path: undefined }, kind: 'tab', idx })),
    ];
    // CoolDesk's own window (when listed) stays first instead of being ranked.
    const pinned = entries.filter((e) => isMainWindowItem(e.item));
    const rest = entries.filter((e) => !isMainWindowItem(e.item));
    const byItem = new Map(rest.map((e) => [e.item, e]));
    return [...pinned, ...itemRankingService.rank(rest.map((e) => e.item)).map((it) => byItem.get(it))];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveApps, liveTabs, rankTick]);

  // Picker (and scroll-stepping) order: most active workspace first.
  const rankedWorkspaces = useMemo(
    () => itemRankingService.rankWorkspaces(workspaces, {
      isLive: (it) => !!workspaceActivityService.resolve(it),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaces, rankTick, activity]
  );
  const rankedWorkspacesRef = useRef(rankedWorkspaces);
  rankedWorkspacesRef.current = rankedWorkspaces;



  // Folder chips: stack logo, git branch / dirty, and a dev server running
  // from the folder — same source as the workspace cards' folder tiles.
  const folderPaths = useMemo(
    () => apps.filter((a) => a.appType === 'folder').map((a) => a.path).filter(Boolean),
    [apps]
  );
  const folderInfo = useFolderIdentity(folderPaths);

  // Workspace switching. The bar is one row tall, so a dropdown would clip
  // against the window edge; instead the name opens an inline picker — the
  // launcher row is swapped for one chip per workspace, pick one and the row
  // comes back. (A blind click-to-cycle was the old way: every click landed on
  // a different-sized workspace, the window refit, and the chip slid out from
  // under the cursor.) Picking always lands in the workspace view.
  const [picking, setPicking] = useState(false);
  const pickWorkspace = useCallback((ws) => {
    setPicking(false);
    setMode('workspace');
    try { localStorage.setItem(MODE_KEY, 'workspace'); } catch { /* not persisted */ }
    if (ws && ws.id !== workspace?.id) {
      itemRankingService.recordWorkspaceOpen(ws);
      onSelectWorkspace?.(ws);
    }
  }, [workspace, onSelectWorkspace]);
  // Icons style has one button where Labels has two (logo = view, name =
  // workspace), so its picker offers the Active view as the first choice.
  const pickActive = useCallback(() => {
    setPicking(false);
    setMode('active');
    try { localStorage.setItem(MODE_KEY, 'active'); } catch { /* not persisted */ }
  }, []);
  useEffect(() => {
    if (!picking) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setPicking(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking]);

  // Quick stepping: scroll over the name chip moves to the previous/next
  // workspace. One step per gesture burst — a trackpad swipe fires dozens of
  // wheel events, and without the cooldown one flick would spin through all.
  const wheelLockRef = useRef(0);
  const onChipWheel = useCallback((e) => {
    if (workspaces.length < 2 || Math.abs(e.deltaY) < 4) return;
    const now = Date.now();
    if (now < wheelLockRef.current) return;
    wheelLockRef.current = now + 350;
    const list = rankedWorkspacesRef.current;
    const idx = Math.max(0, list.findIndex((w) => w.id === workspace?.id));
    const step = e.deltaY > 0 ? 1 : -1;
    pickWorkspace(list[(idx + step + list.length) % list.length]);
  }, [workspaces, workspace, pickWorkspace]);

  // Taskbar behavior — focus what's open, launch what isn't — lives in the
  // service so the dock, the workspace cards and the panels can't drift apart.
  // The target from `resolved` is handed over rather than looked up again, so
  // the click acts on exactly what the dot was painted from.
  const open = useCallback(
    (item) => workspaceActivityService.activate(item, { target: resolved.get(item) ?? null }),
    [resolved]
  );

  const appFallbackIcon = (app) =>
    isEditorApp(app) ? faCode : faDesktop;

  // Every item is a labeled chip (see the render), so there is no
  // macOS-style magnify pass any more — a wide chip scaling up reads badly;
  // chips lift slightly on hover instead (CSS).
  const itemsRef = useRef(null);

  // Hover label: the bar window hugs the pill, so a tooltip above an icon
  // would be clipped at the window edge — and the native `title` tooltip only
  // shows after the OS hover delay. Instead the workspace chip shows the
  // hovered item's name, instantly, inside the bar.
  const [hoverLabel, setHoverLabelRaw] = useState(null);
  const setHoverLabel = useCallback((l) => setHoverLabelRaw(l ? shortPath(l) : l), []);

  const handleDockMouseLeave = useCallback(() => setHoverLabelRaw(null), []);

  // The launcher row scrolls sideways when it outgrows the screen, but a
  // mouse wheel / vertical two-finger swipe only produces deltaY, and the
  // scrollbar is hidden — so overflowed items were unreachable. Map vertical
  // wheel to horizontal scroll (a real sideways swipe still scrolls natively).
  // Non-passive so preventDefault can stop the page from eating it.
  useEffect(() => {
    const row = itemsRef.current;
    if (!row) return;
    const onWheel = (e) => {
      if (e.ctrlKey || row.scrollWidth <= row.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      row.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    };
    row.addEventListener('wheel', onWheel, { passive: false });
    return () => row.removeEventListener('wheel', onWheel);
  }, []);

  // macOS: the bar window is see-through and sized to hug the pill (like the
  // real Dock) instead of spanning the screen — a transparent full-width
  // strip would still swallow clicks meant for apps behind it. Report the
  // pill's width (+ the `.dockbar` side padding, which also leaves room for
  // edge icons to magnify) whenever it changes; the backend refits the
  // window in place. A no-op on other platforms.
  //
  // While the pointer is on the bar the window only ever grows: shrinking
  // under the cursor slid the chip it was aiming at out from under it, and
  // could leave the cursor outside the window, which the backend reads as
  // "left" and auto-collapses the bar. The real size is reported once the
  // pointer leaves (onMouseLeave below).
  const shelfRef = useRef(null);
  const reportBarWidthRef = useRef(null);
  const pointerInsideRef = useRef(false);
  useEffect(() => {
    const shelf = shelfRef.current;
    if (!shelf || typeof ResizeObserver === 'undefined') return;
    let last = 0;
    const report = () => {
      // offsetWidth, not getBoundingClientRect: the entrance animation
      // scales the pill, and the layout width is what the window must fit.
      // The pill is capped at the window's width (max-width + min-width: 0),
      // so add back what the launcher row is hiding — otherwise the window
      // could never grow past its current width to fit new items. The
      // backend clamps the result to the screen; past that the row scrolls.
      const row = itemsRef.current;
      const hidden = row ? Math.max(0, row.scrollWidth - row.clientWidth) : 0;
      const width = shelf.offsetWidth + hidden + 36;
      if (width === last) return;
      if (pointerInsideRef.current && width < last) return;
      last = width;
      invokeDock('dock_set_bar_content_width', { width });
    };
    reportBarWidthRef.current = report;
    const ro = new ResizeObserver(report);
    ro.observe(shelf);
    if (itemsRef.current) ro.observe(itemsRef.current);
    return () => { ro.disconnect(); reportBarWidthRef.current = null; };
  }, []);
  // Glass: a native macOS blur sits behind the pill (dock_set_bar_glass),
  // sized to the pill's own box so the window's see-through margin stays
  // clear. offset* rather than getBoundingClientRect: the entrance animation
  // transforms the pill, the blur should match its resting box. A window
  // resize re-centers the pill without resizing it, hence the resize hook.
  // Until the blur reports back (and anywhere it can't exist), the page
  // keeps its opaque grey fallback.
  const [nativeGlass, setNativeGlass] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const send = (rect) => import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('dock_set_bar_glass', { rect }))
      .then((applied) => { if (!cancelled) setNativeGlass(!!applied && !!rect); })
      .catch(() => { if (!cancelled) setNativeGlass(false); });
    const shelf = shelfRef.current;
    if (!isGlass || !shelf) {
      send(null);
      return () => { cancelled = true; };
    }
    let frame = 0;
    let last = '';
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const radius = parseFloat(getComputedStyle(shelf).borderTopLeftRadius) || 0;
        const rect = [shelf.offsetLeft, shelf.offsetTop, shelf.offsetWidth, shelf.offsetHeight, radius];
        const key = rect.join(',');
        if (key === last) return;
        last = key;
        send(rect);
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(shelf);
    window.addEventListener('resize', measure);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isGlass]);

  // Items added/removed while the pill is already at its cap don't resize
  // the pill (so the observer stays quiet) — re-measure after each change.
  useEffect(() => {
    const id = requestAnimationFrame(() => reportBarWidthRef.current?.());
    return () => cancelAnimationFrame(id);
  }, [urls, apps, mode, liveApps, liveTabs, picking]);

  // Entrance is driven by state rather than a classList mutation, so it can't
  // get resurrected by an unrelated re-render — e.g. `is-active` flipping as
  // workspaceActivityService reports an app launching/closing would otherwise
  // make React rewrite the whole className string, including 'is-entering'.
  // Fades out ~550ms after mount and again each time the workspace changes.
  const [isEntering, setEntering] = useState(true);
  useEffect(() => {
    setEntering(true);
    const t = setTimeout(() => setEntering(false), 550);
    return () => clearTimeout(t);
  }, [workspace?.id, mode]);
  const entering = isEntering && barPreferences.animateOpening !== false;

  // Launch bounce on click — same reasoning: state-driven so a same-tick
  // is-active change (clicking an app to focus it is exactly that) can't cut
  // the animation short by rewriting className out from under a manual class.
  const [bouncingKey, setBouncingKey] = useState(null);
  const bounceTimerRef = useRef(null);
  const bounce = useCallback((key) => {
    if (bounceTimerRef.current) clearTimeout(bounceTimerRef.current);
    setBouncingKey(key);
    bounceTimerRef.current = setTimeout(() => setBouncingKey(null), 520);
  }, []);
  useEffect(() => () => { if (bounceTimerRef.current) clearTimeout(bounceTimerRef.current); }, []);


  // Item renderers. The row is one list ordered by activity
  // (itemRankingService), not grouped by type, so each kind renders through
  // its own function and the list just dispatches. `idx` is the item's
  // position in its source list (stable key); `order` is its ranked slot
  // (entrance stagger).
  const renderUrl = (item, idx, order) => {
            const sources = faviconSources(item.url);
            const avatar = letterAvatar(item.url);
            const isOpen = !!resolved.get(item);
            const host = siteName(hostOf(item.url));
            const title = item.title && item.title !== item.url ? item.title : host;
            const key = `url-${idx}`;
            return (
              <button
                key={key}
                className={`dockbar-place${entering ? ' is-entering' : ''}${bouncingKey === key ? ' is-bouncing' : ''}${isOpen && showRunningIndicators ? ' is-active' : ''}`}
                style={{ animationDelay: `${order * 16}ms` }}
                onClick={() => { bounce(key); open(item); }}
                onMouseEnter={() => setHoverLabel(item.title || item.url)}
                title={iconsMode ? title : item.url}
                aria-label={`${title}${isOpen ? ' — open in browser' : ''}`}
              >
                <span className="dockbar-place-tile">
                  {sources.length > 0 ? (
                    <img
                      src={sources[0]}
                      alt=""
                      data-fallback={sources.slice(1).join('|')}
                      onError={handleFaviconError}
                    />
                  ) : null}
                  <span className="dockbar-letter" style={{ display: sources.length > 0 ? 'none' : 'flex', background: avatar.color }}>
                    {avatar.letter}
                  </span>
                </span>
                <span className="dockbar-place-text">
                  <span className="dockbar-place-name">{title}</span>
                  {title.toLowerCase() !== host.toLowerCase() && <span className="dockbar-place-parent">{host}</span>}
                </span>
                {isOpen && <CloseX label={t('db.close', { label: title })} onClose={() => closeLiveItem('tab', resolved.get(item))} />}
              </button>
            );
  };

  const renderApp = (app, idx, order) => {
            const isRunning = !!resolved.get(app);
            const key = `app-${idx}`;
            const label = app.name || app.path;
            return (
              <button
                key={key}
                className={`dockbar-place${entering ? ' is-entering' : ''}${bouncingKey === key ? ' is-bouncing' : ''}${isRunning && showRunningIndicators ? ' is-active' : ''}`}
                style={{ animationDelay: `${order * 16}ms` }}
                onClick={() => { bounce(key); open(app); }}
                onMouseEnter={() => setHoverLabel(label)}
                title={iconsMode ? label : app.path || label}
                aria-label={`${label}${isRunning ? ' — running (click to focus)' : ''}`}
              >
                <span className="dockbar-place-tile">
                  {app.icon ? (
                    <img src={app.icon} alt="" />
                  ) : (
                    <FontAwesomeIcon icon={appFallbackIcon(app)} />
                  )}
                </span>
                <span className="dockbar-place-text">
                  <span className="dockbar-place-name">{label}</span>
                  <span className={`dockbar-place-parent${isRunning ? ' is-running' : ''}`}>
                    {isRunning ? t('db.running') : isEditorApp(app) ? t('db.editor') : t('db.app')}
                  </span>
                </span>
                {isRunning && <CloseX label={t('db.close', { label })} onClose={() => closeLiveItem('app', resolved.get(app))} />}
              </button>
            );
  };

  const renderPlace = (app, idx, order) => {
            const isFile = app.appType === 'file';
            const isOpen = !!resolved.get(app);
            const { name, parent } = placeLabel(app);
            const info = isFile
              ? { stack: fileStack(app.path || app.name), branch: null, dirty: false, ports: [] }
              : folderInfo(app.path);
            const logoArt = stackLogo(info.stack);
            const port = info.ports[0];
            const key = `app-${idx}`;
            return (
              <button
                key={key}
                className={`dockbar-place${entering ? ' is-entering' : ''}${bouncingKey === key ? ' is-bouncing' : ''}${isOpen && showRunningIndicators ? ' is-active' : ''}${port ? ' is-live' : ''}`}
                style={{ animationDelay: `${order * 16}ms` }}
                onClick={() => { bounce(key); open(app); }}
                onMouseEnter={() => setHoverLabel(app.path || name)}
                title={iconsMode ? name : app.path || name}
                aria-label={`${name}${parent ? ` in ${parent}` : ''}${port ? ` — dev server on :${port}` : ''}`}
              >
                <span className={`dockbar-place-tile${isFile ? ' is-file' : ' is-folder'}`}>
                  {logoArt && (
                    <img
                      className={logoArt.invert ? 'is-inverted' : ''}
                      src={logoArt.src}
                      alt=""
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                        e.currentTarget.nextSibling.style.display = 'inline-block';
                      }}
                    />
                  )}
                  <span className="dockbar-paper-mark" style={{ display: logoArt ? 'none' : 'inline-block' }}>
                    <AppMark kind={isFile ? fileMarkKind(app.path || name) : 'folder'} size={32} />
                  </span>
                </span>
                <span className="dockbar-place-text">
                  <span className="dockbar-place-name">{name}</span>
                  {port ? (
                    // A span, not a nested <button> (invalid inside the chip);
                    // stopPropagation keeps the chip's own open-folder click off.
                    <span
                      className="dockbar-place-parent is-live"
                      role="link"
                      onClick={(e) => {
                        e.stopPropagation();
                        workspaceActivityService.activate({ url: `http://localhost:${port}`, title: `${name} :${port}` });
                      }}
                      title={t('db.openLocalhost', { port })}
                    >
                      <i />:{port}{info.ports.length > 1 ? ` +${info.ports.length - 1}` : ''}
                    </span>
                  ) : info.branch ? (
                    <span className="dockbar-place-parent is-branch" title={info.dirty ? t('db.uncommitted') : undefined}>
                      {info.dirty && <i />}{info.branch}
                    </span>
                  ) : (
                    parent && <span className="dockbar-place-parent">{parent}</span>
                  )}
                </span>
              </button>
            );
  };

  const renderLiveApp = (app, idx, order) => {
                const key = `live-app-${app.pid || app.id || idx}`;
                const label = app.name || app.title || app.path;
                return (
                  <button
                    key={key}
                    className={`dockbar-place${entering ? ' is-entering' : ''}${bouncingKey === key ? ' is-bouncing' : ''}${showRunningIndicators ? ' is-active' : ''}`}
                    style={{ animationDelay: `${order * 16}ms` }}
                    onClick={() => { bounce(key); focusLiveApp(app); }}
                    onMouseEnter={() => setHoverLabel(app.title && app.title !== label ? `${label} — ${app.title}` : label)}
                    title={iconsMode ? label : app.path || label}
                    aria-label={t('db.runningFocus', { label })}
                  >
                    <span className="dockbar-place-tile">
                      {app.icon ? <img src={app.icon} alt="" /> : <FontAwesomeIcon icon={appFallbackIcon(app)} />}
                    </span>
                    <span className="dockbar-place-text">
                      <span className="dockbar-place-name">{label}</span>
                      <span className="dockbar-place-parent is-running">{t('db.running')}</span>
                    </span>
                    <CloseX label={t('db.close', { label })} onClose={() => closeLiveItem('app', app)} />
                  </button>
                );
  };

  const renderLiveTab = (tab, idx, order) => {
                const sources = tab.favIconUrl && /^https?:/.test(tab.favIconUrl)
                  ? [tab.favIconUrl, ...faviconSources(tab.url)]
                  : faviconSources(tab.url);
                const avatar = letterAvatar(tab.url);
                const host = siteName(hostOf(tab.url));
                const title = tab.title && tab.title !== tab.url ? tab.title : host;
                const key = `live-tab-${tab.browser || ''}-${tab.id ?? idx}`;
                return (
                  <button
                    key={key}
                    className={`dockbar-place${entering ? ' is-entering' : ''}${bouncingKey === key ? ' is-bouncing' : ''}${showRunningIndicators ? ' is-active' : ''}`}
                    style={{ animationDelay: `${order * 16}ms` }}
                    onClick={() => { bounce(key); focusLiveTab(tab); }}
                    onMouseEnter={() => setHoverLabel(title)}
                    title={iconsMode ? title : tab.url}
                    aria-label={`${title} — open in browser`}
                  >
                    <span className="dockbar-place-tile">
                      {sources.length > 0 ? (
                        <img src={sources[0]} alt="" data-fallback={sources.slice(1).join('|')} onError={handleFaviconError} />
                      ) : null}
                      <span className="dockbar-letter" style={{ display: sources.length > 0 ? 'none' : 'flex', background: avatar.color }}>
                        {avatar.letter}
                      </span>
                    </span>
                    <span className="dockbar-place-text">
                      <span className="dockbar-place-name">{title}</span>
                      {title.toLowerCase() !== host.toLowerCase() && <span className="dockbar-place-parent">{host}</span>}
                    </span>
                    <CloseX label={t('db.close', { label: title })} onClose={() => closeLiveItem('tab', tab)} />
                  </button>
                );
  };

  return (
    <div
      className={`dockbar dockbar--${side}${barPreferences.itemStyle === 'icons' ? ' dockbar--icons' : ''}${isGlass ? ' dockbar--glass' : ''}${isGlass && nativeGlass ? ' dockbar--native-glass' : ''}${barPreferences.animateOpening === false ? ' dockbar--no-motion' : ''}`}
      style={{ '--dock-magnification': magnificationScale, '--cooldock-midnight': (!isGlass && barPreferences.backgroundColor) || undefined,
        '--dock-text-color': barPreferences.textColor || undefined, '--dock-item-color': itemColor, '--dock-item-ink': itemInk,
        '--dock-item-hover': itemColor && `color-mix(in srgb, ${itemColor} 94%, ${itemInk})` }}
      data-item-palette={itemColor?.toLowerCase() === '#e4d5bb' ? 'sand' : undefined}
      role="toolbar"
      aria-label={t('db.label')}
      onMouseEnter={() => { pointerInsideRef.current = true; }}
      onMouseLeave={() => {
        pointerInsideRef.current = false;
        setPicking(false);
        requestAnimationFrame(() => reportBarWidthRef.current?.());
      }}
    >
      {/* Finder drops onto the bar add to the workspace it's showing (WorkspaceFileDrop). */}
      <div className="dockbar-shelf" ref={shelfRef} data-workspace-id={workspace?.id}>
        {/* Logo switches the view (Active ⇄ workspace); the name opens the
            inline workspace picker, and scrolling over it steps through. */}
        <div
          className={`dockbar-ws-chip${isActiveMode ? ' is-active-mode' : ''}`}
          onWheel={onChipWheel}
        >
          <button
            className="dockbar-ws-logo-btn"
            onClick={iconsMode ? () => setPicking((p) => !p) : toggleMode}
            title={iconsMode
              ? `${isActiveMode ? t('db.active') : workspace?.name || 'CoolDesk'} — click to switch`
              : isActiveMode ? t('db.showWorkspace') : t('db.showEverything')}
            aria-label={isActiveMode ? t('db.toWorkspaceView') : t('db.toActiveView')}
          >
            <img src={coolDockIcon} alt="" className="dockbar-ws-logo" />
          </button>
          {!iconsMode && <button
            className={`dockbar-ws-name${hoverLabel ? ' is-hover-label' : ''}`}
            onClick={() => (workspaces.length > 1 ? setPicking((p) => !p) : pickWorkspace(workspace))}
            title={workspaces.length > 1 ? t('db.switchWorkspace') : workspace?.name || 'CoolDesk'}
            aria-expanded={picking}
          >
            <span className="dockbar-ws-name-text">
              {picking ? t('db.pick') : hoverLabel || (isActiveMode ? t('db.active') : workspace?.name || 'CoolDesk')}
            </span>
          </button>}
        </div>

        {picking ? (
          <span className="dockbar-sep" />
        ) : isActiveMode ? (
          (liveApps.length > 0 || liveTabs.length > 0) && <span className="dockbar-sep" />
        ) : (
          (urls.length > 0 || apps.length > 0) && <span className="dockbar-sep" />
        )}

        <div
          className="dockbar-items"
          ref={itemsRef}
          onMouseLeave={handleDockMouseLeave}
        >
          {/* Every launcher is the same labeled chip — art tile, name, and a
              second line (link: its domain; app: running / editor / app;
              folder: live dev-server port, else git branch; file: its parent
              folder). Icons alone were only identifiable by hovering and
              reading the workspace chip at the far left. */}
          {picking && iconsMode && (
            <button
              className={`dockbar-place dockbar-ws-option is-entering${isActiveMode ? ' is-current' : ''}`}
              style={{ '--ws-color': '#34d399' }}
              onClick={pickActive}
              aria-current={isActiveMode ? 'true' : undefined}
            >
              <span className="dockbar-place-tile dockbar-ws-option-tile">
                <img src={coolDockIcon} alt="" />
              </span>
              <span className="dockbar-place-text">
                <span className="dockbar-place-name">{t('db.active')}</span>
                <span className="dockbar-place-parent">{t('db.showEverything')}</span>
              </span>
            </button>
          )}
          {picking && rankedWorkspaces.map((ws, idx) => (
            <WorkspaceOption
              key={ws.id}
              ws={ws}
              idx={idx}
              isCurrent={ws.id === workspace?.id && !isActiveMode}
              idxOffset={iconsMode ? 1 : 0}
              onPick={pickWorkspace}
            />
          ))}

          {/* No open-indicator on these: everything in this view is open by
              definition, so a mark on every chip would just be noise. */}
          {isActiveMode && !picking && (
            <>
              {rankedLiveItems.map(({ item, kind, idx }, order) => (
                kind === 'tab' ? renderLiveTab(item, idx, order) : renderLiveApp(item, idx, order)
              ))}
              {liveApps.length === 0 && liveTabs.length === 0 && (
                <span className="dockbar-empty">{t('db.nothingOpen')}</span>
              )}
            </>
          )}

          {!isActiveMode && !picking && rankedWorkspaceItems.map(({ item, kind, idx }, order) => (
            kind === 'url' ? renderUrl(item, idx, order)
              : kind === 'place' ? renderPlace(item, idx, order)
                : renderApp(item, idx, order)
          ))}
          {!isActiveMode && !picking && urls.length === 0 && apps.length === 0 && (
            <span className="dockbar-empty">{t('db.noItems')}</span>
          )}
        </div>

        <span className="dockbar-sep" />

        <div className="dockbar-controls">
          <button
            className="dockbar-ctrl"
            onClick={() => openSettingsSection('windows').catch(e => console.error('[Dock] settings failed:', e))}
            title={t('st.dockOptions')}
            aria-label={t('st.dockOptions')}
          >
            <FontAwesomeIcon icon={faGear} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default WorkspaceDockBar;
