import { SidebarToolPanel } from '../../features/dock/SidebarToolPanel';
import { WorkspaceContextPanel } from '../workspace/parts/WorkspaceContextPanel';
import { AppMark } from '../../shared/components/AppMark';
import { FileManager } from '../../features/file-manager/FileManager';
import { faGear } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Suspense, cloneElement, lazy, useCallback, useEffect, useRef, useState } from 'react';
import logo from '../../../logo-2.png';
import sidebarLogo from '../../../src-tauri/icons/paper/cooldesk-sidebar/128x128.png';
import { saveWorkspace } from '../../db/unified-api';
import { TEAM_FEATURE_ENABLED } from '../../config/features';
import { isElectronApp } from '../../services/environmentDetector';
import { runningAppsService } from '../../services/runningAppsService';
import { getPendingSuggestions, runSeedingIfNeeded } from '../../services/appCategorizationService';
import '../../styles/cooldesk.css';
import '../../styles/spatial.css';
import '../../styles/tabCard.css';
import '../../styles/dock-see-through.css';
import { Face, WorkspaceShell } from './WorkspaceShell';
import { GlobalSpotlight } from '../../features/spotlight/GlobalSpotlight';
import { UpdateButton } from '../../features/updates/UpdateButton';
import { openSpotlightEdit } from '../../services/spotlightEdit';
import { OverviewDashboard } from '../overview/OverviewDashboard';
import { itemRankingService } from '../../services/itemRankingService.js';
import { DockApp } from '../../app/desktop/DockApp';
import { BrowserApp } from '#browser/BrowserApp';
import { HAS_BROWSER } from '#browser/flag';
import { SidebarApp } from '../../app/desktop/SidebarApp';
import { WorkspaceFileDrop } from '../../features/workspace-drop/WorkspaceFileDrop.jsx';
import { useDockState } from '../../features/dock/useDockState';
import { SidebarToggleButton } from '../../features/dock/LayoutSwitchButton';
import { getWindowSurface, isPrimaryWindow, openNewAppWindow, readWindowValue, windowKey } from '../../features/dock/surface';
import { SidebarResizeHandle, useSidebarResize } from '../../features/dock/SidebarResizeHandle';
import { GlassNote } from '../../features/dock/GlassNote';
import { enableSurface, openFullApp, setSurfaceSize, toggleSurface } from '../../features/dock/surfaceControls';
import { ClipboardSection } from '../../features/clipboard/ClipboardSection';
import { ShellSection } from '../../features/terminal/ShellSection';
import { useIsSidebarWidth } from '../../shared/hooks/useIsSidebarWidth.js';
import { useSpotlightRuns } from '../../features/terminal/runInTerminal';
import { openSettingsSection, registerSettingsOpener, useSpotlightSettings } from '../../features/settings/settingsNav';
import { recordFeature } from '../../services/analytics';
// Lazy load heavy components
const ChatContext = lazy(() => import('../workspace/ChatContext').then(m => ({ default: m.ChatContext })));
const TabManagement = lazy(() => import('../tabs/TabManagement').then(m => ({ default: m.TabManagement })));
// Last current workspace, restored on launch.
const CURRENT_WS_KEY = 'cooldesk.currentWorkspaceId';

console.log('[CoolDesk] Module loaded. OverviewDashboard:', OverviewDashboard);

// Sidebar settings → Look: card colors dark enough for the sidebar's light
// text. '' is the built-in look, 'glass' the native blur.
const SIDEBAR_LOOKS = [
  ['Glass', 'glass'], ['Classic', ''], ['Midnight', '#121420'],
  ['Charcoal', '#191716'], ['Forest', '#14251e'], ['Plum', '#261b2b'],
];

export function CoolDeskContainer({
  desktopMode = 'combined',
  savedWorkspaces = [],
  onOpenWorkspace,
  onOpenAllWorkspace,
  onCreateWorkspace,
  onAddUrlToWorkspace,
  onAddNote,
  onSearch,
  onOpenSettings,
  renderSettings,
  themeClass = 'crimson-fire', // Default theme
  wallpaperEnabled = false,
  wallpaperUrl = '',
  wallpaperOpacity = 0.3,
  pinnedWorkspaces = [],
  onTogglePin,
}) {
  // Detect if running in Tauri/Electron app
  const isDesktopApp = isElectronApp();

  // App suggestions from AI categorization (loaded from localStorage + updated after seeding)
  const [appSuggestions, setAppSuggestions] = useState(() => getPendingSuggestions());

  // Subscribe to installed apps for seeding
  const [installedApps, setInstalledApps] = useState([]);
  useEffect(() => {
    const unsubscribe = runningAppsService.subscribe(({ installedApps: apps }) => {
      setInstalledApps(apps || []);
    });
    return unsubscribe;
  }, []);

  // A sidebar/dock window's webview is hidden rather than unmounted between
  // opens (see `expand` in src-tauri/src/surfaces.rs), so every face's scroll
  // position otherwise survives untouched from whenever it was last closed —
  // scroll down once, close the drawer, and it reopens still scrolled to the
  // bottom every time after. `dock-expanded` fires on every drawer open
  // (first time and every reopen); reset whatever's actually scrolled inside
  // the currently visible face there, the same way a re-opened Spotlight
  // resets on `spotlight-shown`. Centralized here (rather than in each face
  // component individually) so it covers every face — Tabs, Workspace list,
  // any future one — without each having to wire this up itself.
  useEffect(() => {
    let unsubscribe = null;
    let cancelled = false;
    // `window.electronAPI` is attached by electron-shim.js's own
    // `initElectronAPI`, which documents (and retries for) exactly this
    // startup race on macOS — if this effect's first run lands before that
    // retry lands, `subscribe` would silently never get registered for the
    // rest of the session, since this effect has no dependency that would
    // make it run again on its own.
    const trySubscribe = () => {
      if (cancelled || unsubscribe) return;
      if (!window.electronAPI?.subscribe) return;
      // Scoping to `.workspace-face.active *` found nothing — the actual
      // scrolled container isn't reachable through that assumption, so cast
      // the net over the whole document instead of guessing again. Also
      // reset again a couple of times shortly after, in case something else
      // (async content settling into the list, a layout pass) scrolls it
      // back down right after this first pass.
      const resetScroll = () => {
        const scrolled = [...document.querySelectorAll('*')].filter(el => el.scrollTop > 0);
        scrolled.forEach(el => { el.scrollTop = 0; });
      };
      unsubscribe = window.electronAPI.subscribe('dock-expanded', () => {
        resetScroll();
        requestAnimationFrame(resetScroll);
        setTimeout(resetScroll, 300);
      });
    };
    trySubscribe();
    const timers = [50, 200, 500, 1500].map(ms => setTimeout(trySubscribe, ms));
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      unsubscribe?.();
    };
  }, []);

  // Which window this page is: the full app ('main'), the sidebar window or
  // the dock bar window — they're separate windows loading the same page
  // (src-tauri/src/surfaces.rs). Fixed for the page's lifetime.
  const surface = isDesktopApp ? getWindowSurface() : 'main';
  // Run AI app categorization on first launch (or when apps/workspaces change)
  useEffect(() => {
    if (!isDesktopApp) return; // Only relevant in desktop app where sidecar runs
    if (!savedWorkspaces.length || !installedApps.length) return;

    let cancelled = false;
    (async () => {
      try {
        const [LocalAI] = await Promise.all([
          import('../../services/localAIService'),
        ]);
        const available = await LocalAI.isAvailable();
        if (cancelled || !available) return;

        const result = await runSeedingIfNeeded(installedApps, savedWorkspaces, LocalAI.simpleChat);
        if (!cancelled && result) {
          // New suggestions were generated — refresh the banner state
          setAppSuggestions(getPendingSuggestions());
        }
      } catch (e) {
        console.warn('[CoolDesk] App seeding failed:', e);
      }
    })();

    return () => { cancelled = true; };
  }, [isDesktopApp, savedWorkspaces, installedApps]);

  // Handler: add AI-suggested apps to a workspace
  const handleAddAppsToWorkspace = useCallback(async (workspaceName, apps) => {
    const workspace = savedWorkspaces.find(w => w.name === workspaceName);
    if (!workspace) return;

    const existingPaths = new Set((workspace.apps || []).map(a => a.path?.toLowerCase()));
    const newApps = apps.filter(a => !existingPaths.has(a.path?.toLowerCase()));
    if (!newApps.length) return;

    try {
      const updatedWorkspace = {
        ...workspace,
        apps: [...(workspace.apps || []), ...newApps]
      };
      await saveWorkspace(updatedWorkspace);
      console.log(`[CoolDesk] Added ${newApps.length} apps to workspace "${workspaceName}"`);
    } catch (err) {
      console.error('[CoolDesk] Failed to add apps to workspace:', err);
    }
  }, [savedWorkspaces]);

  const [expandedWorkspace, setExpandedWorkspace] = useState(null);
  const [currentWorkspace, setCurrentWorkspace] = useState(null);
  const [workspacePage, setWorkspacePage] = useState(0);

  // ── Edit mode ────────────────────────────────────────────────────────────
  // The card's right-click "Edit" opens the same /edit-workspace mode on the
  // header search that typing a workspace's name there does — rename,
  // search-to-add a link/folder/app, todos, notes — rather than a second,
  // narrower "add one thing" flow with its own rules. `editTarget` is the
  // workspace the search box enters edit mode for; cleared once GlobalSpotlight
  // reports the mode closed (Esc, its chip's ×, or picking another workspace),
  // so the next right-click "Edit" — even on the same workspace — re-triggers.
  const [editTarget, setEditTarget] = useState(null);
  const browserWindow = desktopMode === 'browser';
  // Backend dock state (both surfaces' on/off, side, mode).
  const dockState = useDockState();
  const sidebarHeaderResize = useSidebarResize({
    side: dockState?.sidebar?.side,
    width: dockState?.sidebar?.size,
  });
  // The sidebar window always gets the sidebar layout, whatever width the
  // page reports: if the page view ever lags the window (it did — see
  // `autoresize_main_page` in src-tauri/src/lib.rs), Browse stayed mounted and its
  // native page showed over the 360pt panel.
  const isVerticalDock = surface === 'sidebar';
  const isSidebarWidth = useIsSidebarWidth() || isVerticalDock;
  // CoolDesk without the in-app browser: the main window is only Settings.
  const isSettingsWindow = isDesktopApp && !HAS_BROWSER && surface === 'main';
  // Spotlight's "> cmd": Browse takes it when it's up; in a narrowed main
  // window the ShellSection does (it registers first — a child's effects run
  // first). Never the sidebar window: `spotlight_run_in_terminal` brings up
  // the main window, and two windows racing for the same command would run
  // it wherever happened to ask first.
  // Primary window only: Rust shows "main" for these, and an extra window
  // would race it for the same command.
  // Without the browser the sidebar window is where they go, so it takes them.
  useSpotlightRuns(HAS_BROWSER
    ? isDesktopApp && isSidebarWidth && surface === 'main' && isPrimaryWindow()
    : surface === 'sidebar');

  // The desktop app has no header search (Browse's own address bar and the
  // Alt+K spotlight window cover it), so the edit goes to the standalone
  // spotlight window. The extension edits in its embedded header search.
  const handleOpenEditModal = useCallback((workspace = null) => {
    if (!workspace) return;
    if (isDesktopApp && surface !== 'sidebar') {
      openSpotlightEdit(workspace);
      return;
    }
    setEditTarget({ id: workspace.id, name: workspace.name });
  }, [isDesktopApp, surface]);

  const handleExitEditMode = useCallback(() => setEditTarget(null), []);

  const [sidebarShellHost, setSidebarShellHost] = useState(null);
  const [notesActionsHost, setNotesActionsHost] = useState(null);
  const [sidebarView, setSidebarView] = useState('workspace');
  const sidebarNotesOpen = sidebarView === 'notes'; // tasks and notes together
  const sidebarClipboardOpen = sidebarView === 'clipboard';
  const sidebarServersOpen = sidebarView === 'servers';
  const sidebarFilesOpen = sidebarView === 'files';
  const [sidebarFolderRequest, setSidebarFolderRequest] = useState(null);
  const sidebarToolsRef = useRef(null);
  const showWorkspace = () => setSidebarView('workspace');
  const [sidebarColor, setSidebarColor] = useState(() => {
    try {
      const color = localStorage.getItem('cooldesk.sidebar.color');
      return color === 'glass' || /^#[0-9a-f]{6}$/i.test(color) ? color : '';
    } catch { return ''; }
  });
  const updateSidebarColor = color => {
    setSidebarColor(color);
    try {
      if (color) localStorage.setItem('cooldesk.sidebar.color', color);
      else localStorage.removeItem('cooldesk.sidebar.color');
    } catch { }
  };
  // Glass look: the backend puts the macOS blur behind the whole window.
  const sidebarGlass = surface === 'sidebar' && sidebarColor === 'glass';
  const [sidebarNativeGlass, setSidebarNativeGlass] = useState(false);
  useEffect(() => {
    if (surface !== 'sidebar') return undefined;
    let cancelled = false;
    const apply = () => import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('dock_set_bar_glass', {
        rect: sidebarGlass ? [0, 0, window.innerWidth, window.innerHeight, 16] : null,
      }))
      .then(applied => { if (!cancelled) setSidebarNativeGlass(sidebarGlass && !!applied); })
      .catch(() => { if (!cancelled) setSidebarNativeGlass(false); });
    apply();
    if (sidebarGlass) window.addEventListener('resize', apply);
    return () => { cancelled = true; window.removeEventListener('resize', apply); };
  }, [surface, sidebarGlass]);
  const [sidebarSettingsOpen, setSidebarSettingsOpen] = useState(false);
  // Settings opens as a Browse tab in the desktop app, else as a modal.
  const openSettings = useCallback(() => {
    if (isSettingsWindow) return; // already showing
    if (isDesktopApp && !isSidebarWidth) {
      window.dispatchEvent(new CustomEvent('cooldesk-browse', { detail: { to: 'settings' } }));
    } else {
      onOpenSettings?.();
    }
  }, [isDesktopApp, isSettingsWindow, isSidebarWidth, onOpenSettings]);
  // Spotlight's /settings, /language… commands open Settings through this
  // (settingsNav.js). Desktop only — the extension has no such commands.
  // Without the browser only the Settings window has them: the others ask for
  // it through the backend.
  const opensSettingsHere = isDesktopApp && (HAS_BROWSER || isSettingsWindow);
  useEffect(() => (opensSettingsHere ? registerSettingsOpener(openSettings) : undefined), [opensSettingsHere, openSettings]);
  // …and from the spotlight overlay window, via the backend: primary main
  // window only, like useSpotlightRuns.
  useSpotlightSettings(isDesktopApp && surface === 'main' && isPrimaryWindow());

  // SettingsModal is a fixed two-column dialog that doesn't adapt to sidebar
  // widths (same reasoning that already keeps it out of `sidebar-control-bar`
  // below) — gate WorkspaceShell's own settings nav dot on the same check so
  // it isn't reachable from a width where it can't actually open correctly.

  // A sidebar/dock window in drawer mode (the default until state loads).
  // Reserve mode (a Windows AppBar strip) stays opaque.
  const isDockedDrawer = surface !== 'main' && dockState?.[surface]?.mode !== 'reserve';

  // See-through on every platform now. How the window gets there differs —
  // macOS flips `setOpaque(false)` on the live window (`dock::set_see_through`),
  // Windows is built `.transparent(true)` up front because Win32/WebView2 fixes
  // transparency at creation — but from here it is one flag either way.
  //
  // This was long assumed macOS-only. The objection on record was that
  // `backdrop-filter` glitches inside a transparent webview, which is true of
  // WebKit and not of Chromium/WebView2; see `ensure_main_window`.
  const isSeeThroughDock = isDockedDrawer;

  // Vertical sides additionally get the floating-tile treatment — card
  // border/radius/shadow, hidden scrollbars, lifted text (`dock-sidebar` in
  // dock-see-through.css). The bar has its own pill styling instead.
  const isSidebarDock = isDockedDrawer && surface === 'sidebar';
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dock-see-through', !!isSeeThroughDock);
    root.classList.toggle('dock-sidebar', !!isSidebarDock);
    return () => root.classList.remove('dock-see-through', 'dock-sidebar');
  }, [isSeeThroughDock, isSidebarDock]);

  // Activate a workspace in the dock window: make it current (persisted, so
  // a dock window that's only now being created opens on it), turn the dock
  // on, and tell an already-open dock window to switch to it.
  const handleDockWorkspace = useCallback(async (workspace) => {
    if (workspace) {
      setCurrentWorkspace(workspace);
      try { localStorage.setItem(CURRENT_WS_KEY, workspace.id); } catch { /* the event still carries it */ }
    }
    try {
      await enableSurface('bar');
      if (workspace?.id) {
        const { emitTo } = await import('@tauri-apps/api/event');
        await emitTo('bar', 'dock-bar-select-workspace', { id: workspace.id });
      }
    } catch (e) {
      console.error('[CoolDesk] Failed to open workspace in the dock:', e);
    }
  }, []);

  // Dock window: follow "Activate as dock" from the main window.
  useEffect(() => {
    if (surface !== 'bar') return undefined;
    let unlisten = null;
    let cancelled = false;
    import('@tauri-apps/api/event')
      .then(({ listen }) => listen('dock-bar-select-workspace', (e) => {
        const ws = savedWorkspaces.find((w) => w.id === e.payload?.id);
        if (ws) setCurrentWorkspace(ws);
      }))
      .then((fn) => { if (cancelled) fn(); else unlisten = fn; })
      .catch(() => { });
    return () => { cancelled = true; unlisten?.(); };
  }, [surface, savedWorkspaces]);

  // Dock settings is its own webview. A workspace mutation there is pushed to
  // this bar directly so the newly added URL/file/folder appears immediately,
  // rather than waiting for cross-window IndexedDB synchronization.
  useEffect(() => {
    if (surface !== 'bar') return undefined;
    let unlisten = null;
    let cancelled = false;
    import('@tauri-apps/api/event')
      .then(({ listen }) => listen('dock-bar-workspace-updated', (e) => {
        const workspace = e.payload?.workspace;
        if (workspace?.id) {
          setCurrentWorkspace(current => !current || current.id === workspace.id ? workspace : current);
        }
      }))
      .then((fn) => { if (cancelled) fn(); else unlisten = fn; })
      .catch(() => { });
    return () => { cancelled = true; unlisten?.(); };
  }, [surface]);

  // Ctrl+Shift+D: in the full app, turn the sidebar window on/off; in the
  // sidebar or dock window, jump to the full app.
  const handleSurfaceShortcut = useCallback(() => {
    const p = surface === 'main' || !HAS_BROWSER ? toggleSurface('sidebar', dockState) : openFullApp(surface);
    p.catch((e) => console.error('[CoolDesk] Ctrl+Shift+D failed:', e));
  }, [surface, dockState]);

  // Keyboard shortcuts for the sidebar toggle and new app windows.
  // `e.key` is the *shifted* character, so compare case-insensitively.
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (!((e.metaKey || e.ctrlKey) && e.shiftKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'd' && isDesktopApp) {
        e.preventDefault();
        handleSurfaceShortcut();
      } else if (key === 'n' && HAS_BROWSER && isDesktopApp && surface === 'main') {
        // Ctrl/Cmd+Shift+N: another full CoolDesk window, on this screen.
        e.preventDefault();
        openNewAppWindow().catch((err) => console.error('[CoolDesk] New window failed:', err));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDesktopApp, surface, handleSurfaceShortcut]);

  // Onboarding navigation via custom event (face names: workspace, tabs, team, overview)
  useEffect(() => {
    const handler = (e) => {
      const face = e.detail?.face;
      if (face) handleFaceChange(face);
    };
    window.addEventListener('cooldesk-navigate', handler);
    return () => window.removeEventListener('cooldesk-navigate', handler);
  }, []);

  // "Activate as dock" from a workspace card's context menu (custom event so it
  // doesn't need prop-drilling through WorkspaceList's three card call sites).
  useEffect(() => {
    const handler = (e) => {
      const { id, name } = e.detail || {};
      const workspace = savedWorkspaces.find((w) => (id && w.id === id) || (name && w.name === name));
      if (workspace) handleDockWorkspace(workspace);
    };
    window.addEventListener('cooldesk-dock-workspace', handler);
    return () => window.removeEventListener('cooldesk-dock-workspace', handler);
  }, [savedWorkspaces, handleDockWorkspace]);

  // Tab management state
  const [tabs, setTabs] = useState([]);
  const [tabsLoading, setTabsLoading] = useState(true);
  const [pinnedTabs, setPinnedTabs] = useState(new Set());
  const [expandedDomain, setExpandedDomain] = useState(null);

  // On launch / reload: the workspace you were last in (else the first).
  // Remembered, so a refresh doesn't drop you back on workspace #1.
  useEffect(() => {
    if (savedWorkspaces.length > 0 && !currentWorkspace) {
      let lastId = null;
      lastId = readWindowValue(CURRENT_WS_KEY);
      setCurrentWorkspace(savedWorkspaces.find(w => w.id === lastId) || savedWorkspaces[0]);
    }
  }, [savedWorkspaces, currentWorkspace]);
  // Each full-app window's space names its entry in the dock / sidebar
  // running-apps lists ("CoolDesk · <space>").
  useEffect(() => {
    if (!isDesktopApp || surface !== 'main' || !currentWorkspace?.name) return;
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('app_window_set_space', { name: isSettingsWindow ? 'Home' : currentWorkspace.name }))
      .catch(() => { });
  }, [isDesktopApp, isSettingsWindow, surface, currentWorkspace?.name]);
  useEffect(() => {
    if (!currentWorkspace?.id) return;
    // Per window: each New Window keeps its own space.
    try { localStorage.setItem(windowKey(CURRENT_WS_KEY), currentWorkspace.id); } catch { /* per session then */ }
  }, [currentWorkspace?.id]);

  const WORKSPACES_PER_PAGE = 2; // Show 3 workspaces in overview
  const totalPages = Math.ceil(savedWorkspaces.length / WORKSPACES_PER_PAGE);
  const startIdx = workspacePage * WORKSPACES_PER_PAGE;
  const displayedWorkspaces = savedWorkspaces.slice(startIdx, startIdx + WORKSPACES_PER_PAGE);

  // Fetch browser tabs
  const refreshTabs = useCallback(async () => {
    // Only set loading on initial empty state to avoid flickering
    if (tabs.length === 0) setTabsLoading(true);

    try {
      if (typeof chrome !== 'undefined' && chrome?.tabs?.query) {
        // Fix: Query ALL tabs from ALL windows (removed { currentWindow: true })
        const allTabs = await chrome.tabs.query({});

        // Sort: Active tabs first, then by windowId + index
        const sortedTabs = (allTabs || []).sort((a, b) => {
          if (a.active && !b.active) return -1;
          if (!a.active && b.active) return 1;
          if (a.windowId !== b.windowId) return a.windowId - b.windowId;
          return a.index - b.index;
        });

        setTabs(sortedTabs);
      }
    } catch (error) {
      console.error('[CoolDesk] Failed to fetch tabs:', error);
    } finally {
      setTabsLoading(false);
    }
  }, []); // tabs dependency removed to avoid loops, though it wasn't there before

  // Load tabs on mount and keep updated
  useEffect(() => {
    refreshTabs();

    // Add listeners for real-time updates
    const events = [
      chrome?.tabs?.onCreated,
      chrome?.tabs?.onUpdated,
      chrome?.tabs?.onRemoved,
      chrome?.tabs?.onActivated,
      chrome?.tabs?.onMoved,
      chrome?.tabs?.onDetached,
      chrome?.tabs?.onAttached
    ];

    const handleEvent = () => refreshTabs();

    events.forEach(event => {
      if (event?.addListener) {
        event.addListener(handleEvent);
      }
    });

    return () => {
      events.forEach(event => {
        if (event?.removeListener) {
          event.removeListener(handleEvent);
        }
      });
    };
  }, [refreshTabs]);

  // Group tabs by domain
  const tabsByDomain = useCallback(() => {
    const grouped = {};
    tabs.forEach(tab => {
      try {
        const url = new URL(tab.url);
        const domain = url.hostname;
        if (!grouped[domain]) {
          grouped[domain] = [];
        }
        grouped[domain].push(tab);
      } catch (e) {
        // Invalid URL, skip
      }
    });
    return grouped;
  }, [tabs]);

  // Handle tab actions
  const handleTabClick = useCallback(async (tab) => {
    try {
      if (typeof chrome !== 'undefined' && chrome?.tabs?.update) {
        await chrome.tabs.update(tab.id, { active: true });
        if (tab.windowId && chrome?.windows?.update) {
          await chrome.windows.update(tab.windowId, { focused: true });
        }
      }
    } catch (error) {
      console.error('[CoolDesk] Failed to activate tab:', error);
    }
  }, []);

  const handleTabClose = useCallback(async (tab) => {
    try {
      if (typeof chrome !== 'undefined' && chrome?.tabs?.remove) {
        await chrome.tabs.remove(tab.id);
        // Event listener will trigger refresh
      }
    } catch (error) {
      console.error('[CoolDesk] Failed to close tab:', error);
    }
  }, []);

  const handleTabPin = useCallback(async (tab) => {
    try {
      if (typeof chrome !== 'undefined' && chrome?.tabs?.update) {
        console.log('[TabDebug] Manual pin toggle requested for tab:', tab.id, !pinnedTabs.has(tab.id));
        const isPinned = pinnedTabs.has(tab.id);
        await chrome.tabs.update(tab.id, { pinned: !isPinned });

        const newPinned = new Set(pinnedTabs);
        if (isPinned) {
          newPinned.delete(tab.id);
        } else {
          newPinned.add(tab.id);
        }
        setPinnedTabs(newPinned);
        // Event listener will trigger refresh
      }
    } catch (error) {
      console.error('[CoolDesk] Failed to pin/unpin tab:', error);
    }
  }, [pinnedTabs]);

  // Click outside to close expanded workspace
  useEffect(() => {
    // A mousedown on a scrollbar reports the scrolling element as its target,
    // with coordinates in the scrollbar gutter — i.e. outside that element's
    // client (padding) box. Without this, grabbing the scrollbar of any
    // container *around* the detail view counted as an outside click and
    // collapsed the workspace mid-drag.
    const isScrollbarClick = (e) => {
      const el = e.target;
      if (!(el instanceof Element)) return false;
      const rect = el.getBoundingClientRect();
      const inVerticalGutter = el.scrollHeight > el.clientHeight &&
        e.clientX > rect.left + el.clientLeft + el.clientWidth;
      const inHorizontalGutter = el.scrollWidth > el.clientWidth &&
        e.clientY > rect.top + el.clientTop + el.clientHeight;
      return inVerticalGutter || inHorizontalGutter;
    };

    const handleGlobalClick = (e) => {
      if (isScrollbarClick(e)) return;
      // If clicking inside a workspace card, do nothing (let internal handler work).
      // The right-click context menu renders via a portal to document.body, so it
      // is OUTSIDE the card subtree — exempt it explicitly, otherwise this mousedown
      // collapses the workspace and unmounts the menu before its buttons / the
      // native color picker can fire.
      // .workspace-detail-view covers the context panel, which is a sibling of the
      // card rather than a child of it.
      if (e.target.closest('.cooldesk-workspace-card') ||
          e.target.closest('.workspace-detail-view') ||
          e.target.closest('.workspace-popup-menu') ||
          e.target.closest('.workspace-context-menu')) {
        return;
      }
      // If clicking outside, close
      if (expandedWorkspace) {
        setExpandedWorkspace(null);
      }
    };

    document.addEventListener('mousedown', handleGlobalClick);
    return () => document.removeEventListener('mousedown', handleGlobalClick);
  }, [expandedWorkspace]);

  const handleWorkspaceClick = (workspace) => {
    // Toggle logic: if already expanded, close it; else open it
    if (expandedWorkspace?.id === workspace.id) {
      setExpandedWorkspace(null);
    } else {
      setExpandedWorkspace(workspace);
      // Opening one counts toward its activity rank (closing doesn't).
      itemRankingService.recordWorkspaceOpen(workspace);
    }
    // Only set current workspace if not just closing the menu?
    // User intent might be to just view the menu, or switch. 
    // Usually clicking a card switches to it. 
    // If the card expands on click, that's one thing. 
    // Assuming clicking the main card switches, and there's a menu button?
    // Based on user query "how do i close this", it seems clicking opens it.

    // Keeping existing logic for now, just robust toggle.
    setCurrentWorkspace(workspace);
    recordFeature('workspace_opened');
    onOpenWorkspace?.(workspace);
  };

  const handleOverviewClick = (workspace) => {
    // Toggle expansion logic
    if (expandedWorkspace?.id === workspace.id) {
      setExpandedWorkspace(null);
    } else {
      setExpandedWorkspace(workspace);
    }
    setCurrentWorkspace(workspace);
    // Explicitly NO navigation (setActiveFace) here to keep user in Overview
  };

  const handleCreateWorkspace = () => {
    onCreateWorkspace?.();
  };

  // There are no faces any more: old face names (slash commands, workspace
  // jumps, the onboarding event) map onto Browse — Home for the workspace
  // views, the side panel's Tabs tab for the tab views. BrowseView listens.
  const handleFaceChange = (face) => {
    const to = face === 'tabs' || face === 'browse' || face === 'team' ? 'tabs' : 'home';
    window.dispatchEvent(new CustomEvent('cooldesk-browse', { detail: { to } }));
  };

  const handleWorkspaceNavigate = (workspaceName) => {
    // Find the workspace by name
    const workspace = savedWorkspaces.find(ws => ws.name === workspaceName);
    if (workspace) {
      itemRankingService.recordWorkspaceOpen(workspace);
      setCurrentWorkspace(workspace);
      handleFaceChange('workspace'); // Home, now showing this workspace
      onOpenWorkspace?.(workspace);
      console.log('[CoolDesk] Navigated to workspace:', workspaceName);
    }
  };

  const handleNavigate = (destination) => {
    console.log('[CoolDesk] Navigation requested to:', destination);

    // Map navigation commands to face names. No 'chat' — WorkspaceShell has
    // no such face (see DESKTOP_FACES), so it used to leave the shell on a
    // currentFace nothing renders for.
    const faceMap = {
      'workspace': 'workspace',
      'tabs': 'tabs',
      'browse': 'browse',
      ...(TEAM_FEATURE_ENABLED ? { 'team': 'team' } : {}),
      'overview': 'overview'
    };

    const face = faceMap[destination];
    if (face) {
      handleFaceChange(face);
    } else {
      console.warn('[CoolDesk] Unknown destination:', destination);
    }
  };


  // The dock window is a ~72px-tall strip — render only the taskbar-style
  // workspace bar.
  if (desktopMode === 'dock') {
    return <DockApp workspaces={savedWorkspaces} activeWorkspace={currentWorkspace}
      onSelectWorkspace={setCurrentWorkspace} side={dockState?.bar?.side} />;
  }

  // Docked sidebar (desktop): the Active card (everything open right now),
  // your two most active workspaces, then widgets, Popular Folders and dev
  // servers — open apps/tabs aren't listed twice. At full width
  // Browse shows the same in its side panel's Home tab instead.
  // Popular Folders open in Browse's Files panel.
  const openFolderInBrowse = (path) => {
    window.dispatchEvent(new CustomEvent('cooldesk-browse', { detail: { to: 'folder', path } }));
  };
  const sidebarHeaderActions = (
    <div className="sidebar-header-actions">
      <UpdateButton compact />
        {surface === 'sidebar' && (
          <button type="button" className="sidebar-control-btn" title="Sidebar settings"
            aria-label="Sidebar settings" aria-expanded={sidebarSettingsOpen}
            aria-controls="sidebar-settings-panel"
            onClick={() => setSidebarSettingsOpen(open => !open)}>
            <FontAwesomeIcon icon={faGear} />
          </button>
        )}
        {surface === 'sidebar' && sidebarSettingsOpen && (
          <div id="sidebar-settings-panel" className="sidebar-settings-panel">
            <label>
              <span>Position</span>
              <select value={dockState?.sidebar?.side ?? 'right'} onChange={event => {
                enableSurface('sidebar', { side: event.target.value }).catch(console.error);
              }}>
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </label>
            <label>
              <span>Width</span>
              <select value={dockState?.sidebar?.size ?? 320} onChange={event => {
                setSurfaceSize('sidebar', Number(event.target.value)).catch(console.error);
              }}>
                {[280, 320, 400, 480].map(width => (
                  <option key={width} value={width}>{width} px</option>
                ))}
                {dockState?.sidebar?.size && ![280, 320, 400, 480].includes(dockState.sidebar.size) && (
                  <option value={dockState.sidebar.size}>{dockState.sidebar.size} px</option>
                )}
              </select>
            </label>
            <div className="sidebar-looks" role="group" aria-label="Sidebar look">
              {SIDEBAR_LOOKS.map(([name, color]) => (
                <button key={name} type="button" aria-pressed={sidebarColor === color}
                  onClick={() => updateSidebarColor(color)}>
                  <i className={color === 'glass' ? 'is-glass' : undefined} aria-hidden="true"
                    style={color === 'glass' ? undefined : { background: color || '#24211f' }} />
                  {name}
                </button>
              ))}
            </div>
            {sidebarGlass && <GlassNote />}
            <div className="sidebar-color-setting">
              <label>
                <span>Custom color</span>
                <input type="color" value={sidebarColor.startsWith('#') ? sidebarColor : '#24211f'}
                  onChange={event => updateSidebarColor(event.target.value)} />
              </label>
            </div>
            {!HAS_BROWSER && (
              <button type="button" className="sidebar-all-settings" onClick={() => {
                setSidebarSettingsOpen(false);
                openSettingsSection('home').catch(e => console.error('[CoolDesk] Opening Settings failed:', e));
              }}>CoolDesk Home…</button>
            )}
          </div>
        )}
    </div>
  );

  const openFolderInSidebar = (path) => {
    setSidebarFolderRequest({ path });
    setSidebarView('files');
    requestAnimationFrame(() => sidebarToolsRef.current?.scrollIntoView({ block: 'nearest' }));
  };

  const renderSidebarTools = (workspace, servers) => (
        <section ref={sidebarToolsRef} className="sidebar-tools" aria-label="Tools">
          <nav className="sidebar-tools-row sidebar-view-rail" aria-label="Sidebar navigation">
            <button type="button" aria-expanded={sidebarView === 'workspace'} aria-label="Workspace"
              title="Workspace" onClick={showWorkspace}>
              <span className="compact-workspace-icon"><AppMark kind="workspace" size={24} /></span>
              <span className="compact-workspace-label">Workspace</span>
            </button>
            <button type="button" aria-expanded={sidebarNotesOpen} title="Notes"
              onClick={() => setSidebarView('notes')}>
              <span className="compact-workspace-icon orange"><AppMark kind="note" size={26} /></span>
              <span className="compact-workspace-label">Notes</span>
            </button>
            <button type="button" aria-expanded={sidebarFilesOpen} title="Files" onClick={() => setSidebarView('files')}>
              <span className="compact-workspace-icon blue"><AppMark kind="folder" size={26} /></span>
              <span className="compact-workspace-label">Files</span>
            </button>
            {servers && (
              <button type="button" aria-expanded={sidebarServersOpen} title="Servers" onClick={() => setSidebarView('servers')}>
                <span className="compact-workspace-icon"><AppMark kind="server" size={34} /></span>
                <span className="compact-workspace-label">Servers</span>
              </button>
            )}
            <button type="button" aria-expanded={sidebarClipboardOpen} title="Clipboard"
              onClick={() => setSidebarView('clipboard')}>
              <span className="compact-workspace-icon"><AppMark kind="clipboard" size={34} /></span>
              <span className="compact-workspace-label">Clipboard</span>
            </button>
            <ShellSection workspaceTile panelHost={sidebarShellHost} open={sidebarView === 'shell'}
              onOpenChange={open => setSidebarView(view => open ? 'shell' : view === 'shell' ? 'workspace' : view)} />
          </nav>
          {sidebarNotesOpen && (
            <SidebarToolPanel label="Notes" className="sidebar-notes-panel sidebar-todos-panel" mark="note"
              actionsRef={setNotesActionsHost} onClose={showWorkspace}>
              <WorkspaceContextPanel key={workspace.id} workspace={workspace} compact section="all" notesActionsHost={notesActionsHost} />
            </SidebarToolPanel>
          )}
          <div ref={setSidebarShellHost} />
          {sidebarClipboardOpen && (
            <SidebarToolPanel label="Clipboard">
              <ClipboardSection showEnable expanded onClose={showWorkspace} />
            </SidebarToolPanel>
          )}
          {sidebarServersOpen && servers && (
            <SidebarToolPanel label="Servers" className="sidebar-servers-panel">
              {cloneElement(servers, {
                onClose: showWorkspace,
                projectFolder: (workspace?.apps || []).find(app => app?.appType === 'folder' && app.path)?.path,
              })}
            </SidebarToolPanel>
          )}
          <SidebarToolPanel label="Files" className="sidebar-files-browser" hidden={!sidebarFilesOpen}>
            <FileManager isOpen={sidebarFilesOpen} inline embedded compact placesRow quickLook={false}
              menuThemeClass="sidebar-files-browser" navigationRequest={sidebarFolderRequest} onClose={showWorkspace}
              defaultPath={(workspace?.apps || []).find(a => a?.appType === 'folder' && a.path)?.path || null}
              rememberKey="cooldesk.sidebar.filesPath"
              // No × in the toolbar: Workspace in the tool rail already goes
              // back, so it was a second close next to the sidebar's own.
              // Esc still closes it (onClose). No Up either: the breadcrumb
              // beside it already goes to any parent, and Backspace still
              // goes up one. Toolbar: back, forward.
              closeButton={false} upButton={false} />
          </SidebarToolPanel>
        </section>
  );

  const homePage = isDesktopApp && isSidebarWidth ? (
    <SidebarApp standalone={surface === 'sidebar'}
      savedWorkspaces={savedWorkspaces}
      handleWorkspaceClick={handleWorkspaceClick}
      currentWorkspace={currentWorkspace}
      expandedWorkspace={expandedWorkspace}
      pinnedWorkspaces={pinnedWorkspaces}
      onTogglePin={onTogglePin}
      handleOpenEditModal={handleOpenEditModal}
      appSuggestions={appSuggestions}
      handleAddAppsToWorkspace={handleAddAppsToWorkspace}
      sidebarView={sidebarView}
      showWorkspace={showWorkspace}
      sidebarLogo={sidebarLogo}
      sidebarHeaderActions={sidebarHeaderActions}
      sidebarHeaderResize={sidebarHeaderResize}
      openFolderInSidebar={openFolderInSidebar}
      editTarget={editTarget}
      handleExitEditMode={handleExitEditMode}
      renderSidebarTools={renderSidebarTools}
    />
  ) : null;

  if (isSettingsWindow) {
    const hideWindow = () => import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().close()) // hides: see CloseRequested in lib.rs
      .catch((e) => console.error('[CoolDesk] Closing Settings failed:', e));
    return (
      <div className={`cooldesk-container cooldesk-home ${themeClass}`} style={{ position: 'fixed', inset: 0, display: 'flex' }}>
        {renderSettings?.(hideWindow)}
      </div>
    );
  }

  return (
    <div className={`cooldesk-container ${themeClass}`}
      data-sidebar-custom-color={surface === 'sidebar' && !!sidebarColor ? '' : undefined}
      data-sidebar-panel={surface === 'sidebar' ? '' : undefined}
      data-sidebar-glass={sidebarGlass ? (sidebarNativeGlass ? 'native' : '') : undefined}
      style={surface === 'sidebar' && sidebarColor && !sidebarGlass ? { '--sidebar-card-color': sidebarColor } : undefined}>
      {/* Sidebar window: drag its inner edge to resize. */}
      {surface === 'sidebar' && (
        <SidebarResizeHandle side={dockState?.sidebar?.side} width={dockState?.sidebar?.size || 320} />
      )}
      {/* Finder/Explorer → workspace card drops (desktop app only). */}
      <WorkspaceFileDrop />
      {/* Wallpaper Background Overlay (Blur) handled by React, Image handled by Body CSS */}
      {/* {wallpaperEnabled && wallpaperUrl && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          // backdropFilter: 'blur(8px)',
          // WebkitBackdropFilter: 'blur(8px)',
          zIndex: -1,
          pointerEvents: 'none'
        }} />
      )} */}

      {/* Header with Logo and Settings - Unified Top Bar. Extension only: the
          desktop app has no header — its controls sit at the end of Browse's
          tab toolbar (`appControls` below). */}
      {!isDesktopApp && (
      <div className="cooldesk-header">
        <div className="header-left">
          <div className="cooldesk-logo">
            <img
              src={logo}
              alt="CoolDesk Logo"
              className="cooldesk-logo-icon"
              width="44"
              height="44"
              decoding="async"
              fetchPriority="high"
              style={{
                objectFit: 'contain'
              }}
            />
            {/* <span>Cooldesk</span> */}
          </div>
        </div>

        <div className="header-center">
          {/* Extension only: the same spotlight as Alt+K, embedded as the
              header search. The desktop app has none — Browse's address bar
              and the Alt+K spotlight window do that job.
              CSS drops the whole header at sidebar widths, but a display:none
              parent doesn't stop this component's effects (data fetching,
              polling, event subscriptions) from running — so gate the mount
              itself instead of relying on the header being hidden. */}
          {!isSidebarWidth && !isDesktopApp && (
            <GlobalSpotlight
              variant="embedded"
              onWorkspaceNavigate={handleWorkspaceNavigate}
              onNavigate={handleNavigate}
              isDesktopApp={isDesktopApp}
              enableVoice
              enableSlashCommands
              editTarget={editTarget}
              onExitEditMode={handleExitEditMode}
            />
          )}
        </div>

        <div className="header-right">
          {/* Renders only when an update is actually pending — the update must
              be reachable without opening Settings. */}
          <UpdateButton />
          <button className="cooldesk-settings-btn" onClick={onOpenSettings} title="Settings">
            <FontAwesomeIcon icon={faGear} />
          </button>
        </div>
      </div>
      )}

      {surface !== 'sidebar' && !browserWindow && (
        <div className="sidebar-control-bar">
          <UpdateButton compact />
          {isDesktopApp && <SidebarToggleButton className="sidebar-control-btn" dockState={dockState} />}
        </div>
      )}

      {/* Desktop app: one screen. Browse is the whole app — Home (the
          workspace cards) in blank tabs, pages / files / folders as tabs, and
          the side panel for everything else. The old faces (Collections,
          Tabs, Browse) and their sliding shell are gone. */}
      {isDesktopApp && isSidebarWidth ? (
        // Sidebar window (or a narrow main window): too narrow for a browser,
        // so just the Home page.
        homePage
      ) : isDesktopApp ? (
        <BrowserApp
          standalone={browserWindow}
          workspaces={savedWorkspaces}
          activeWorkspaceId={currentWorkspace?.id}
          onSelectWorkspace={(id) => {
            // String compare: ids come back from a <select> as strings.
            const ws = savedWorkspaces.find(w => String(w.id) === String(id));
            if (ws) setCurrentWorkspace(ws);
          }}
          dockState={dockState}
          onOpenSettings={openSettings}
          renderSettings={renderSettings}
          homeExtras={browserWindow ? undefined : (
            <Suspense fallback={null}>
              <TabManagement panel onOpenFolder={openFolderInBrowse} />
            </Suspense>
          )}
        />
      ) : (
        // Extension: the single Overview face, as before.
        <WorkspaceShell activeFace="overview" isDesktopApp={false}>
          <Face index="overview">
            <OverviewDashboard
              savedWorkspaces={savedWorkspaces}
              onWorkspaceClick={handleOverviewClick}
              activeWorkspaceId={currentWorkspace?.id}
              expandedWorkspaceId={expandedWorkspace?.id}
              onAddNote={onAddNote}
              pinnedWorkspaces={pinnedWorkspaces}
              onEditWorkspace={handleOpenEditModal}
            />
          </Face>
        </WorkspaceShell>
      )}

      {/* The floating "Quick Add" button used to live here. Adding to a
          workspace is now right-click → Add item, which arms the header
          search — so a permanent action button for the same job was one
          entry point too many. `features/global-add/` is unreferenced as a
          result; it still holds the only manual New Workspace form. */}

    </div >
  );
}
