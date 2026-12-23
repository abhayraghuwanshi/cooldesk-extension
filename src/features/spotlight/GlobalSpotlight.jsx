import { faChrome, faDiscord, faEdge, faFirefox, faGithub, faSlack, faSpotify } from '@fortawesome/free-brands-svg-icons';
import { faCalculator, faCircleQuestion, faCode, faCog, faComments, faDesktop, faEnvelope, faFile, faFileLines, faFolder, faFolderOpen, faGamepad, faGlobe, faImage, faMicrophone, faMusic, faListCheck, faNoteSticky, faPen, faPlus, faTerminal, faTimes, faVideo } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { engineFor, fetchWebSuggestions, getEngineKey, getWebSuggestEnabled, searchUrl } from '../../shared/searchEngines';
import { storageGet, storageSet } from '../../services/extensionApi';
import { syncWebSocket } from '../../services/syncWebSocket';
import { isHostSyncEnabled } from '../../services/syncConfig';
import { recordAgentOutcome, recordSearchSelection, watchAgentPlacements } from '../../services/feedbackService';
import { recordFeature, recordSpotlightOpen } from '../../services/analytics';
import * as LocalAI from '../../services/localAIService';
import { runningAppsService } from '../../services/runningAppsService';
import { hideMainWindow, isMainWindowItem, openMainWindow, windowItems } from '../dock/mainWindowItem.js';
import { browseApps, browseUrls, findOpenTab, isNaturalLanguageQuery, naturalLanguageSearch, quickSearch, refreshElectronCache } from '../../services/searchService';
import { searchWindowsSettings } from '../../data/windowsSettings';
import { searchWindowsTools } from '../../data/windowsTools';
import { enrichRunningAppsWithIcons, getFaviconUrl, getGroupDomainFromUrl } from '../../utils/helpers';

// The chosen search engine's own icon for "Search …" rows (YouTube's red
// play button, Google's G…), not a generic glyph. 'Default' hands the query
// to the browser's own engine, which we can't name, so it keeps the glyph.
const engineFavicon = () => {
    const engine = engineFor(getEngineKey());
    return engine.url ? getFaviconUrl(engine.url, 32, null, true) : null;
};
import { getPreviewItem } from '../../utils/filePreviewKind';
import { useIsSidebarWidth } from '../../shared/hooks/useIsSidebarWidth';
import { usePendingRemoval } from '../../shared/hooks/usePendingRemoval';
import { useSlashCommands } from './useSlashCommands';
import { useVoiceCommands } from './useVoiceCommands';
import { useAiCli } from './useAiCli';
import { AgentMarkdown } from './AgentMarkdown';
import { CopyButton } from './CopyButton';
// Lazy: Prism + its ~20 language grammars are real weight (see PreviewPane.jsx's
// import list). Loading them eagerly would tax every spotlight open, even the
// vast majority that never touch a file preview — split into their own chunk
// and fetch it only the first time a previewable file is actually selected.
const PreviewPane = lazy(() => import('./PreviewPane'));
import { useModelPicker } from './useModelPicker';
import { resultToWorkspaceItem } from './resultToWorkspaceItem';
import { handleEditWorkspaceKeydown } from './keydown/editWorkspaceKeydown';
import { handleNewWorkspaceKeydown } from './keydown/newWorkspaceKeydown';
import { useCooldeskItems } from '../../shared/hooks/useCooldeskItems.js';
import { handleAgentKeydown } from './keydown/agentKeydown';
import { handleAiChatKeydown } from './keydown/aiChatKeydown';
import { handleModelPickerKeydown } from './keydown/modelPickerKeydown';
import { useWorkspaceScaffold } from './useWorkspaceScaffold';
import { cooldeskToolsReachable } from './aiAdapters';
import { useNewWorkspaceMode } from './useNewWorkspaceMode';
import { useEditWorkspaceMode } from './useEditWorkspaceMode';
import { VOICE_SEARCH_ENABLED } from '../../config/features';
import { getRunningAppContext } from './parts/appContext';
import { getWorkspaceIcon } from '../../utils/fileIcons';
import { PinItem } from './parts/PinItem';
import { ContextItem } from './parts/ContextItem';
import { ResultItem } from './parts/ResultItem';
import { MoreResultsRow } from './parts/MoreResultsRow';
import { AiChatPanel } from './parts/AiChatPanel';
import { ModelPickerPanel } from './parts/ModelPickerPanel';
import { AgentPanel, AgentToolbar } from './parts/AgentPanel';
import { NewWorkspacePanel } from './parts/NewWorkspacePanel';
import { EditWorkspacePanel } from './parts/EditWorkspacePanel';
import { buildCooldeskAttachment } from './cooldeskContext';
import { runFromSpotlight } from '../terminal/runInTerminal';
import { ShellPanel } from './parts/ShellPanel';
import { TodoNotesPanel } from './parts/TodoNotesPanel';
import { HelpPanel } from './parts/HelpPanel';
import { orderedTodos } from './parts/todoOrder';
import { ACTIVE_SPACE_ID } from '../../shared/activeSpace';
import { shellLabel } from './parts/shellLabel';
import { openSettingsSection } from '../settings/settingsNav';
import { useHomeSections, visibleHomeSections } from './homeSections';
import { IS_SPOTLIGHT_APP, useFinderViewEnabled } from '../spotlight-finder/finderSetting';
import { FinderSidebar } from '../spotlight-finder/FinderSidebar';
import { FinderWorkspace } from '../spotlight-finder/FinderWorkspace';
import { FinderServers } from '../spotlight-finder/FinderServers';
import { FinderClipboard } from '../spotlight-finder/FinderClipboard';
import { FinderRecent } from '../spotlight-finder/FinderRecent';
import { FinderSettings } from '../spotlight-finder/FinderSettings';
import { createSampleWorkspace, placeSection, useLocalServers, useUserPlaces, wsDot, wsSection } from '../spotlight-finder/finderData';
import { FinderFolder } from '../spotlight-finder/FinderFolder';
import './GlobalSpotlight.css';
import '../spotlight-finder/finder.css';


// ==========================================
// PERFORMANCE OPTIMIZATIONS
// - LRU Cache for instant repeated queries
// - Request ID tracking to prevent stale results
// - Reduced debounce (50ms vs 150ms)
// ==========================================

class LRUCache {
    constructor(maxSize = 100) {
        this.maxSize = maxSize;
        this.cache = new Map();
    }
    get(key) {
        if (!this.cache.has(key)) return null;
        const value = this.cache.get(key);
        this.cache.delete(key);
        this.cache.set(key, value);
        return value;
    }
    set(key, value) {
        if (this.cache.has(key)) this.cache.delete(key);
        else if (this.cache.size >= this.maxSize) {
            this.cache.delete(this.cache.keys().next().value);
        }
        this.cache.set(key, value);
    }
    clear() { this.cache.clear(); }
}

// Global cache persists across re-renders
const searchCache = new LRUCache(100);

// Windows Settings (ms-settings: pages) are only launchable on the Windows
// desktop build — the `open_url` backend uses ShellExecute, and the URI scheme
// is Windows-only. Gate the catalog on both so we never surface unopenable rows.
const IS_WINDOWS_DESKTOP =
    typeof navigator !== 'undefined' &&
    /Windows/i.test(navigator.userAgent || '') &&
    typeof window !== 'undefined' &&
    !!(window.electronAPI || window.__TAURI__ || window.__TAURI_INTERNALS__);

// Track app usage for recommendations
async function trackAppUsage(appName) {
    if (!appName) return;
    try {
        const data = await storageGet(['frequent_apps']);
        const frequent = data.frequent_apps || {};
        const key = appName.toLowerCase();
        frequent[key] = (frequent[key] || 0) + 1;

        // Keep only top 20 apps
        const sorted = Object.entries(frequent)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 20);
        await storageSet({ frequent_apps: Object.fromEntries(sorted) });
    } catch (e) {
        // Ignore tracking errors
    }
}

// Map app names to FontAwesome icons
const APP_ICONS = {
    // Browsers
    'chrome': faChrome,
    'msedge': faEdge,
    'firefox': faFirefox,
    'edge': faEdge,
    // Dev tools
    'code': faCode,
    'vscode': faCode,
    'visual studio code': faCode,
    'windowsterminal': faTerminal,
    'cmd': faTerminal,
    'cmd.exe': faTerminal,
    'command prompt': faTerminal,
    'powershell': faTerminal,
    'pwsh': faTerminal,
    'terminal': faTerminal,
    'wt': faTerminal,
    'bash': faTerminal,
    'mintty': faTerminal,
    'conemu': faTerminal,
    'alacritty': faTerminal,
    'hyper': faTerminal,
    'github desktop': faGithub,
    // Communication
    'discord': faDiscord,
    'slack': faSlack,
    'teams': faComments,
    'outlook': faEnvelope,
    'mail': faEnvelope,
    // Media
    'spotify': faSpotify,
    'vlc': faVideo,
    'photos': faImage,
    'groove': faMusic,
    // Games
    'steam': faGamepad,
    // System
    'explorer': faFolder,
    'notepad': faFile,
    'calculator': faCalculator,
    'settings': faCog,
};

// Editor app types stored in workspaces that launch via their CLI command
// (e.g. `code <path>`) instead of a plain executable path.
const WS_EDITORS = ['vscode', 'code', 'cursor', 'windsurf', 'idea', 'webstorm', 'pycharm', 'goland', 'phpstorm', 'rider', 'clion', 'fleet', 'zed'];

// Scoped search prefixes — "/a term" searches apps only, "/u" urls, "/f" files.
// The prefix is stripped before searching and results are filtered to the
// scope's types. The regex requires whitespace (or end) after the letter so
// "/ai" and "/model" command detection is never shadowed.
const SEARCH_SCOPES = {
    // 'workspace-url' is a link saved inside a workspace — shown in results as
    // "Link" (see getBadgeLabel below). Without it, "/u" missed exactly the
    // saved links a user is most likely searching for, only covering open
    // tabs, browsing history, and bookmarks/pins. 'url' is the synthetic
    // direct-navigation guess built from the typed text itself (see
    // looksLikeUrl below) — without it, typing a bare domain under "/u"
    // wouldn't surface that guess even though it's exactly a URL result.
    u: { label: 'URLs', types: ['tab', 'history', 'bookmark', 'workspace-url', 'url'] },
    a: { label: 'Apps', types: ['app'] },
    f: { label: 'Files', types: ['file', 'folder'] },
};

// Recognizes typed text that already looks like a domain/URL — "gmail.com",
// "sub.example.co.uk/path" — so it can be offered as a direct destination.
// Without this, a query like "gmail.com" that doesn't happen to match any
// open tab/history/bookmark/app falls all the way through to a Google-search
// fallback instead of just... going to gmail.com.
function looksLikeUrl(text) {
    const t = (text || '').trim();
    if (!t || /\s/.test(t)) return false;
    if (/^https?:\/\//i.test(t)) return true;
    return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?(\/\S*)?$/i.test(t);
}

// Normalize a query that looksLikeUrl() accepted into a fetchable URL —
// adds https:// when the user didn't type a scheme.
function toNavigableUrl(text) {
    const t = text.trim();
    return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

// Default browsable list for a bare "/f" (no query yet). search_files itself
// refuses an empty query outright — scanning the whole home folder with
// nothing to filter by would be slow and mostly noise — so this uses
// get_frequent_folders instead: folders from the OS's own "recently used"
// tracking (Recent Items on macOS, Quick Access on Windows), the same source
// TabManagement's "Popular Folders" section already relies on.
async function browseFrequentFolders(maxResults = 20) {
    try {
        const { invoke } = await import('@tauri-apps/api/core');
        const folders = await invoke('get_frequent_folders');
        if (!Array.isArray(folders)) return [];
        return folders.slice(0, maxResults).map(f => ({
            id: `folder:${f.path}`,
            type: 'folder',
            title: f.name,
            description: f.path,
            path: f.path,
            icon: 'folder',
            isDir: true,
        }));
    } catch {
        return [];
    }
}
// Fixed id, not a generated one: this is a singleton workspace, so re-running
// this on every /agent call must find the same record instead of piling up
// duplicates.
const AGENT_WORKSPACE_ID = 'ws_cooldesk_agent';

/**
 * Resolve (and lazily create) the dedicated folder + workspace record that
 * every `/agent` run uses as its working directory. The folder itself is
 * owned and pre-trusted by the Rust side (see `get_agent_workspace_dir` /
 * `agent_workspace_dir` in `src-tauri/src/lib.rs`); this just mirrors it into
 * the workspace list so it's visible like any other project.
 */
async function getOrCreateAgentWorkspaceCwd() {
    try {
        const [{ invoke }, { getWorkspace, saveWorkspace }] = await Promise.all([
            import('@tauri-apps/api/core'),
            import('../../db/index.js'),
        ]);
        const dir = await invoke('get_agent_workspace_dir');

        const existing = await getWorkspace(AGENT_WORKSPACE_ID).catch(() => null);
        const existingData = existing?.success ? existing.data : existing;
        if (!existingData) {
            await saveWorkspace({
                id: AGENT_WORKSPACE_ID,
                name: 'Cooldesk',
                description: 'Working directory for chats started from the Cooldesk spotlight agent.',
                createdAt: Date.now(),
                gridType: 'ItemGrid',
                status: 'active',
                urls: [],
                apps: [{ name: 'Cooldesk', path: dir, appType: 'folder' }],
            });
        }
        return dir;
    } catch (e) {
        console.warn('[Spotlight] agent: failed to resolve agent workspace dir', e);
        return null;
    }
}

function parseScopedQuery(q) {
    const m = /^\/([uaf])(?:\s+(.*))?$/i.exec(q || '');
    if (!m) return { scope: null, term: q || '' };
    return { scope: SEARCH_SCOPES[m[1].toLowerCase()], term: (m[2] || '').trim() };
}

// Does a workspace name match what was typed after "/"? Prefix-of-whole-name
// covers "/ent" -> "entertainment"; word-prefix covers "/website" ->
// "cooldesk website" (typing a later word in a multi-word name), which a
// bare startsWith on the full name would otherwise miss entirely.
function workspaceNameMatchesTyped(name, typedLower) {
    if (!typedLower) return false;
    const n = (name || '').trim().toLowerCase();
    if (n.startsWith(typedLower)) return true;
    return n.split(/\s+/).some(word => word.startsWith(typedLower));
}

// Search a query in the user's own browser instead of the agent/local index —
// chrome.search.query opens it through whatever engine is set as default in
// Chrome (Google, Bing, DuckDuckGo, …), which is the "search my browser"
// behavior people expect and this spotlight didn't otherwise offer. Uses the
// engine picked in Settings (shared/searchEngines.js); "Default" hands it to
// chrome.search, falling back to Google where that's missing (desktop app)
// or the call fails.
function searchInBrowser(query) {
    const trimmed = (query || '').trim();
    if (!trimmed) return;
    const engineKey = getEngineKey();
    if (engineKey === 'default' && typeof chrome !== 'undefined' && chrome?.search?.query) {
        try {
            chrome.search.query({ text: trimmed, disposition: 'NEW_TAB' });
            return;
        } catch (e) {
            console.warn('[Spotlight] chrome.search.query failed, falling back to Google:', e);
        }
    }
    const url = searchUrl(engineKey, trimmed);
    if (window.electronAPI?.openExternal) {
        window.electronAPI.openExternal(url);
    } else {
        window.open(url, '_blank');
    }
}

// Where /todo and /notes go by default — see openFocusedList. Not a saved
// workspace, just the id its todos/notes are stored under.
const ACTIVE_SPACE = { id: ACTIVE_SPACE_ID, name: 'Active', urls: [], apps: [] };

// Get icon for app by name
function getAppIcon(appName) {
    if (!appName) return faDesktop;
    const name = appName.toLowerCase();
    for (const [key, icon] of Object.entries(APP_ICONS)) {
        if (name.includes(key)) return icon;
    }
    return faDesktop;
}

function isWindowsTerminalApp(app) {
    const name = (app?.name || '').toLowerCase();
    const path = (app?.path || '').toLowerCase();
    return name.includes('windowsterminal') ||
        name.includes('windows terminal') ||
        path.includes('windowsterminal') ||
        path.includes('microsoft.windowsterminal');
}

// Hook to detect click outside
function useOnClickOutside(ref, handler) {
    useEffect(() => {
        const listener = (event) => {
            // Do nothing if clicking ref's element or descendent elements
            if (!ref.current || ref.current.contains(event.target)) {
                return;
            }
            // A click on something that's no longer on the page wasn't
            // outside — it was on a control that removed itself (a mode
            // chip's ×, which leaves the mode on mousedown).
            if (!event.target?.isConnected) return;
            handler(event);
        };
        // Capture phase: decide before React handles the press. Bubbling, it
        // ran after — after a mode chip's × had already left the mode and
        // React had re-attached this listener with "no mode" — so the same
        // press counted as a click outside and closed the spotlight.
        document.addEventListener('mousedown', listener, true);
        document.addEventListener('touchstart', listener, true);
        return () => {
            document.removeEventListener('mousedown', listener, true);
            document.removeEventListener('touchstart', listener, true);
        };
    }, [ref, handler]);
}

// The one search component for every surface.
//   variant="overlay"  — the dedicated Alt+K spotlight window (default; closes
//                        via SPOTLIGHT_HIDE like before)
//   variant="embedded" — lives inline (CoolDesk header); results render in an
//                        anchored dropdown and closing just collapses it
// Optional capabilities are activated per surface:
//   enableVoice / enableSlashCommands — mic + /nav & !bang command palette
//   onNavigate / onWorkspaceNavigate  — host face/workspace switching
//   sections — hide idle sections ({ context, pins, workspaces, footer })
//   addTarget / onAddItem / onExitAddMode — "add mode": while a workspace is
//     the target, picking a result collects it into that workspace instead of
//     launching it. This is why workspace cards have no search box of their
//     own: the same index that finds a tab to jump to finds the tab to file.
//   editTarget / onExitEditMode — an external trigger for /edit-workspace
//     (e.g. a workspace card's right-click "Edit"), so opening the full
//     rename/add/remove/todo/note flow doesn't require the user to type the
//     workspace's name themselves first. onExitEditMode fires whenever that
//     mode closes (Esc, its chip's ×, switching to another workspace), so the
//     host can clear its target and the same trigger works again next time.
export function GlobalSpotlight({
    variant = 'overlay',
    onNavigate = null,
    onWorkspaceNavigate = null,
    isDesktopApp = false,
    enableVoice = false,
    enableSlashCommands = false,
    placeholder = null,
    sections: sectionsProp = null,
    addTarget = null,
    onAddItem = null,
    onExitAddMode = null,
    editTarget = null,
    onExitEditMode = null,
} = {}) {
    const isEmbedded = variant === 'embedded';
    // The spotlight window also follows Settings → Sidebar & Dock → Spotlight.
    const home = visibleHomeSections(useHomeSections());
    const sections = { context: true, pins: true, workspaces: true, footer: true, tools: true, hints: true, ...(isEmbedded ? null : home), ...(sectionsProp || {}) };
    const [query, setQuery] = useState('');
    // /u /a /f, once typed with a space, become a pill (like /agent) instead of
    // staying in the text. Everything that searches or asks "is the user
    // searching?" reads `scopedQuery`, which puts the prefix back — so the
    // search code is unchanged.
    const [scopeKey, setScopeKey] = useState(null);
    const scopedQuery = scopeKey ? `/${scopeKey} ${query}` : query;
    // Embedded: the idle/results panel drops down only while the search is engaged
    const [panelOpen, setPanelOpen] = useState(false);
    // Command/voice feedback toast ({ message, type })
    const [feedback, setFeedback] = useState(null);
    const feedbackTimeoutRef = useRef(null);
    const [results, setResults] = useState([]);
    const [selectedIndex, setSelectedIndex] = useState(-1);
    const [selectedPinIndex, setSelectedPinIndex] = useState(-1);
    const [pinnedItems, setPinnedItems] = useState([]);
    const visiblePins = sections.pins ? pinnedItems : [];
    const [loading, setLoading] = useState(false);
    const [deepSearch, setDeepSearch] = useState(false);
    const [showAllResults, setShowAllResults] = useState(false);
    // Folder tree: expand folders inline (Explorer/Reddit-style hierarchy).
    const [expandedPaths, setExpandedPaths] = useState(() => new Set());
    const [treeChildren, setTreeChildren] = useState({}); // path -> child items[]
    const inputRef = useRef(null);
    const containerRef = useRef(null);

    const [contextItems, setContextItems] = useState([]);
    const [showAllTabs, setShowAllTabs] = useState(false);
    const [showAllApps, setShowAllApps] = useState(false);
    const [wsDropdownOpen, setWsDropdownOpen] = useState(false);
    // Fixed-position coords for the workspace menu. The menu must escape the
    // container's overflow:hidden (it clips at the panel edge — worst while
    // tabs are still loading and the panel is short), so it renders
    // position:fixed and is placed relative to the trigger here.
    const [wsMenuStyle, setWsMenuStyle] = useState(null);
    const wsDropdownRef = useRef(null);
    // Workspace entries scroll internally when the section is squeezed by the
    // 70vh panel cap — keep the keyboard-selected chip visible. Hover-driven
    // selection is skipped (same reasoning as ResultItem's hover-scroll guard).
    const wsEntriesRef = useRef(null);
    const wsHoverSelectedRef = useRef(false);
    const [workspaces, setWorkspaces] = useState([]);
    const [expandedWorkspaceId, setExpandedWorkspaceId] = useState(() => {
        try { return localStorage.getItem('spotlight_ws_id') || null; } catch { return null; }
    });

    // WebSocket connection state
    const [wsConnected, setWsConnected] = useState(() => syncWebSocket.isConnected());

    // AI/Model command states
    const [commandMode, setCommandMode] = useState(null); // null, 'ai', 'model'
    // A command mode owns the input; a leftover scope would silently filter it.
    useEffect(() => { if (commandMode) setScopeKey(null); }, [commandMode]);
    const [aiMessages, setAiMessages] = useState([]);
    const [isAiLoading, setIsAiLoading] = useState(false);
    const { isModelLoading, availableModels, fetchAvailableModels, loadModel } = useModelPicker();

    // Track search request ID to handle race conditions
    const searchIdRef = useRef(0);

    // Track when results were displayed (for response time feedback)
    const resultsDisplayedAtRef = useRef(null);

    // Tabs the user just closed. Filtered out of context reloads until the close
    // propagates to the source tab list, so the optimistic removal doesn't flicker
    // back when a reload (timer or tabs-synced event) fires before propagation.
    const closedTabs = usePendingRemoval(useCallback((t) => `${t._deviceId || ''}:${t.tabId ?? t.id}`, []));
    // Same tombstone idea for apps: a graceful quit (AppleScript "quit" /
    // WM_CLOSE) can take longer than one reload cycle to actually exit, so
    // without this a reload sees the pid still running and puts the pill
    // right back — the "closes, then comes back" flicker.
    const closedApps = usePendingRemoval(useCallback((a) => a.pid, []));

    // Sidebar/docked-drawer width: the embedded search has no room — hide entirely
    const isSidebarSize = useIsSidebarWidth();

    // Feedback toast shared by slash commands and voice
    const showFeedback = useCallback((message, type = 'success') => {
        setFeedback({ message, type });
        if (feedbackTimeoutRef.current) clearTimeout(feedbackTimeoutRef.current);
        if (type !== 'help') {
            feedbackTimeoutRef.current = setTimeout(() => setFeedback(null), 3000);
        }
    }, []);
    useEffect(() => () => {
        if (feedbackTimeoutRef.current) clearTimeout(feedbackTimeoutRef.current);
    }, []);

    // Terminal AI CLI behind /agent (see useAiCli / aiAdapters).
    const aiCli = useAiCli();
    const agentLogRef = useRef(null);
    const [agentHistoryOpen, setAgentHistoryOpen] = useState(false);
    const [agentAdapterOpen, setAgentAdapterOpen] = useState(false);

    // Follow the transcript as output streams in. Without this the newest line
    // lands below the fold and a long run looks like it stopped.
    useEffect(() => {
        const el = agentLogRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [aiCli.turns]);

    // Agent placements the user later removes are learned as rejections.
    useEffect(() => watchAgentPlacements(), []);

    // .cooldesk scaffold/link logic (used by the /agent panel's "Create
    // workspace" button and /new-workspace's confirm step) — pulled into its
    // own hook so this already-large file doesn't also carry that machinery.
    const {
        wsScaffoldPlan, setWsScaffoldPlan,
        buildScaffoldPlan, runCreateWorkspace,
    } = useWorkspaceScaffold({ aiCli, showFeedback });

    // After /new-workspace creates a workspace, open it in /edit-workspace
    // (declared below, hence the ref). After a scaffold run this fires only
    // if the user is still watching that run in /agent — if they've moved on
    // to something else meanwhile, don't yank them back.
    const editWorkspaceRef = useRef(null);
    const commandModeRef = useRef(commandMode);
    commandModeRef.current = commandMode;
    const openCreatedWorkspace = useCallback((workspace, { afterScaffold }) => {
        if (afterScaffold) {
            if (commandModeRef.current !== 'agent') return;
            aiCli.reset();
            setWsScaffoldPlan(null); // done — don't re-offer "Create workspace" next /agent visit
        }
        editWorkspaceRef.current?.enter(workspace);
    }, [aiCli, setWsScaffoldPlan]);

    // /new-workspace's guided create wizard — see useNewWorkspaceMode.js.
    const newWorkspace = useNewWorkspaceMode({
        aiCli, showFeedback, buildScaffoldPlan, setWsScaffoldPlan, runCreateWorkspace,
        setCommandMode, setQuery, setExpandedWorkspaceId, workspaces, setWorkspaces, openCreatedWorkspace,
    });

    // Typing an existing workspace's own name (e.g. "/cool-verse") opens it
    // here — see useEditWorkspaceMode.js.
    const editWorkspace = useEditWorkspaceMode({
        showFeedback, setCommandMode, setQuery, setWorkspaces, onExit: onExitEditMode,
    });
    editWorkspaceRef.current = editWorkspace;

    // `/todo [text]` / `/notes [text]`: todos or notes on their own, in
    // Active by default — the dock's and sidebar's Active (everything open
    // right now), a place for ones that don't belong to any workspace; the
    // sidebar's Active card shows them. The chip's picker moves to a saved
    // workspace. Text after the command is added straight away.
    const openFocusedList = useCallback((focus, text = '') => {
        setResults([]);
        setSelectedIndex(-1);
        editWorkspace.enter(ACTIVE_SPACE, { focus, add: text });
    }, [editWorkspace]);

    // Closing the note editor or an inline todo edit unmounts whatever DOM
    // node had focus (the Tiptap contenteditable, or the todo's <input>) —
    // the browser doesn't hand focus back to anything, so ↑↓ navigation
    // (bound to the main input's own onKeyDown) would otherwise go dead
    // until the user clicks the search box again. Refocus it the moment
    // we're back to plain list-browsing.
    useEffect(() => {
        if (commandMode === 'edit-workspace' && !editWorkspace.activeNoteId && !editWorkspace.editingTodoId) {
            inputRef.current?.focus();
        }
    }, [commandMode, editWorkspace.activeNoteId, editWorkspace.editingTodoId]);

    // Files/folders (and other results) picked from the list while composing
    // an /agent request — the spotlight's answer to a CLI's "@file" attach.
    // Chips stay attached across follow-ups until removed or the chat resets.
    const [agentContext, setAgentContext] = useState([]);

    // Set when /agent was entered *from* /edit-workspace (the browsing-
    // snapshot "Ask the agent" row) rather than typed directly — so the mode
    // chip can say which workspace this run is for instead of just "Agent",
    // and so applying its proposal can drop the user back into editing that
    // same workspace instead of stranding them in a bare agent chat.
    const [agentOriginWorkspace, setAgentOriginWorkspace] = useState(null);

    // Stage a result as context instead of opening it. Folders/apps/urls/etc.
    // attach as a bare path/name reference (the chat run has no Read tool, so
    // it can't fetch them itself); a real file's text is read once here and
    // capped hard — this is context for a question, not the whole file.
    const attachToAgentContext = useCallback(async (item) => {
        if (!item) return;
        const kind = item.type === 'folder' ? 'folder' : item.type === 'file' ? 'file' : 'ref';
        const path = item.path || item.url || null;
        const name = item.title || item.name || path || 'item';
        if (!path) { showFeedback(`Can't attach "${name}" — no path`, 'error'); return; }

        const id = `ctx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setAgentContext(prev => prev.some(c => c.path === path)
            ? prev
            : [...prev, { id, kind, name, path, content: null, status: kind === 'file' ? 'loading' : 'ready' }]);
        setQuery('');
        inputRef.current?.focus();

        if (kind !== 'file') return;
        const ATTACH_CAP = 20_000; // context for a question, not the whole file
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const result = await invoke('preview_text_file', { path });
            const content = result.content.length > ATTACH_CAP
                ? `${result.content.slice(0, ATTACH_CAP)}\n…(truncated)`
                : result.content;
            setAgentContext(prev => prev.map(c => c.path === path ? { ...c, content, status: 'ready' } : c));
        } catch (e) {
            console.warn('[Spotlight] attach: could not read file', path, e);
            setAgentContext(prev => prev.map(c => c.path === path ? { ...c, status: 'unreadable' } : c));
        }
    }, [showFeedback]);

    // Send the current /agent request. Workspaces are re-read here rather than
    // taken from the `workspaces` state above: that list is only populated when
    // the workspaces *section* is enabled, and the agent needs the real set
    // regardless of which sections this surface renders.
    //
    // `extraAttachments` exists for callers that just built an attachment and
    // need it in *this* run — pushing it into agentContext via setAgentContext
    // first and reading agentContext here wouldn't work, because React hasn't
    // re-rendered (and handed this callback a fresh closure) by the time the
    // same synchronous flow calls runAgent.
    // `originWorkspace` is for the run that *starts* from a workspace: the
    // agentOriginWorkspace state set alongside it isn't visible to this call
    // yet, so the first question used to go out without it. Follow-ups read
    // the state.
    const runAgent = useCallback(async (request, extraAttachments = [], { originWorkspace } = {}) => {
        recordFeature('agent_query');
        const origin = originWorkspace || agentOriginWorkspace;
        let list = [];
        try {
            const { listWorkspaces } = await import('../../db/index.js');
            const res = await listWorkspaces();
            list = res?.success ? res.data : (Array.isArray(res) ? res : []);
        } catch (e) {
            console.warn('[Spotlight] agent: failed to load workspaces', e);
        }
        // Every /agent run gets its own fixed, dedicated folder rather than
        // guessing at "the active project" from whichever workspace was most
        // recently touched — that heuristic drifted whenever an unrelated
        // workspace got edited, silently pointing the agent at the wrong repo
        // (and an untrusted one, which surfaced as a trust-dialog warning on
        // every run). This directory is app-owned and pre-trusted in Claude
        // Code's config, so it never hits that prompt.
        const cwd = await getOrCreateAgentWorkspaceCwd();
        // The projects' own .cooldesk/ knowledge (README, decisions, todos…) —
        // read here because the run itself can't (see cooldeskContext.js).
        // Never blocks a run: no sidecar or no .cooldesk just means none.
        let cooldesk = null;
        try {
            cooldesk = await buildCooldeskAttachment(
                list.filter(w => w.id !== AGENT_WORKSPACE_ID),
                request,
                // Started from a space: always that space's knowledge.
                [origin?.id],
                // The space chip remembered in Spotlight (persisted across
                // sessions) is not intent — only used for project questions.
                [expandedWorkspaceId],
            );
        } catch (e) {
            console.warn('[Spotlight] agent: failed to read .cooldesk context', e);
        }
        aiCli.run(request, list, cwd, {
            attachments: [...agentContext, ...extraAttachments, ...(cooldesk ? [cooldesk.attachment] : [])],
            contextNote: cooldesk?.projects.length ? `Using .cooldesk from ${cooldesk.projects.join(', ')}` : null,
            focusWorkspace: origin?.name || null,
        });
    }, [aiCli, agentContext, agentOriginWorkspace, expandedWorkspaceId]);

    // "Ask the agent" from /edit-workspace: the same run as a plain /agent
    // question, aimed at that workspace. The pill shows the workspace, the
    // bubble shows only what the user typed, and the workspace focus goes to
    // the agent in the prompt (focusWorkspace), not appended to the request.
    //
    // An agent with CoolDesk's tools looks up tabs/history/apps itself. Only
    // one without them (an adapter we don't wire MCP into, or the sidecar
    // down) gets the old up-front snapshot of what /u and /a browse, attached
    // as a chip, so it has real rows to pick from instead of inventing urls.
    const runAgentFromWorkspace = useCallback(async (rawQuery, originWorkspace) => {
        setAgentOriginWorkspace(originWorkspace || null);
        const opts = { originWorkspace };
        if (aiCli.adapter?.cooldeskTools && await cooldeskToolsReachable()) {
            runAgent(rawQuery, [], opts);
            return;
        }

        showFeedback('Gathering your tabs, history, bookmarks & apps…', 'info');
        const SNAPSHOT_CAP = 60;
        let urls = [];
        let apps = [];
        try {
            urls = browseUrls(SNAPSHOT_CAP) || [];
        } catch (e) {
            console.warn('[Spotlight] agent: failed to browse urls', e);
        }
        try {
            apps = isDesktopApp ? (await browseApps(SNAPSHOT_CAP)) || [] : [];
        } catch (e) {
            console.warn('[Spotlight] agent: failed to browse apps', e);
        }

        const lines = [];
        if (urls.length) {
            lines.push('Tabs, history & bookmarks:');
            for (const u of urls) lines.push(`  [${u.type}] ${u.url}${u.title ? `  — ${u.title}` : ''}`);
        }
        if (apps.length) {
            lines.push(lines.length ? '\nInstalled apps:' : 'Installed apps:');
            for (const a of apps) lines.push(`  ${a.title || a.name}${a.path ? `  [${a.path}]` : ''}`);
        }
        const attachment = {
            id: `ctx-browsing-${Date.now()}`,
            kind: 'data',
            name: 'Tabs, history, bookmarks & installed apps',
            path: null,
            content: lines.join('\n') || '(nothing found)',
            status: 'ready',
        };
        // Visible as a chip too (same as an attached file/folder), so it's
        // clear afterwards what the agent actually had to work with.
        setAgentContext(prev => [...prev, attachment]);
        runAgent(rawQuery, [attachment], opts);
    }, [aiCli.adapter, runAgent, showFeedback, isDesktopApp]);

    // Apply one turn's proposal. The transcript stays up afterwards — the whole
    // point of history is that "now also do X" is a follow-up, not a new session.
    //
    // When this run started *from* /edit-workspace (agentOriginWorkspace set —
    // see runAgentFromWorkspace), applying drops the user straight back
    // into editing that same workspace instead of leaving them in a bare agent
    // chat — the whole point of asking the agent was to add to that workspace,
    // not to start an unrelated conversation.
    //
    // Only the ticked actions run. What the user kept, unticked or discarded is
    // also the reward signal for the url→workspace learner (recordAgentOutcome
    // → the sidecar's feedback_agent_outcome), which the agent reads back
    // through the cooldesk tools' "learned guess" next time.
    const applyProposal = useCallback(async (turn) => {
        const proposal = turn?.proposal;
        if (!proposal?.valid?.length) return;
        const excluded = new Set(proposal.excluded || []);
        const selected = proposal.valid.filter((_, i) => !excluded.has(i));
        const skipped = proposal.valid.filter((_, i) => excluded.has(i));
        if (!selected.length) return;
        try {
            const { applyActions, describeAction } = await import('../../services/workspaceActions');
            const { listWorkspaces } = await import('../../db/index.js');
            const res = await listWorkspaces();
            const list = res?.success ? res.data : (Array.isArray(res) ? res : []);
            const { applied, errors, ok } = await applyActions(selected, list);
            showFeedback(
                errors.length ? `Applied ${applied}, ${errors.length} failed` : `Applied ${applied} change${applied === 1 ? '' : 's'}`,
                errors.length ? 'error' : 'success'
            );
            if (errors.length) console.warn('[Spotlight] agent apply errors:', errors);
            aiCli.clearProposal(turn.id, applied > 0 ? 'applied' : 'discarded', {
                skipped: skipped.map(describeAction),
            });
            recordAgentOutcome({
                outcome: 'applied',
                // A failed action is neither kept nor rejected — no signal.
                accepted: selected.filter((_, i) => ok[i]),
                rejected: skipped,
                request: turn.request,
                responseTimeMs: proposal.shownAt ? Date.now() - proposal.shownAt : undefined,
            });

            if (applied > 0 && agentOriginWorkspace) {
                const fresh = list.find(w => w.id === agentOriginWorkspace.id) || agentOriginWorkspace;
                aiCli.reset();
                setAgentContext([]);
                setAgentOriginWorkspace(null);
                editWorkspace.enter(fresh);
            }
        } catch (e) {
            console.error('[Spotlight] agent apply failed:', e);
            showFeedback('Could not apply changes — see console', 'error');
        }
    }, [aiCli, showFeedback, agentOriginWorkspace, editWorkspace]);

    // Discard is a rejection of every placement in the proposal.
    const discardProposal = useCallback((turn) => {
        const proposal = turn?.proposal;
        if (!proposal) return;
        aiCli.clearProposal(turn.id, 'discarded');
        if (proposal.valid?.length) {
            recordAgentOutcome({
                outcome: 'discarded',
                rejected: proposal.valid,
                request: turn.request,
                responseTimeMs: proposal.shownAt ? Date.now() - proposal.shownAt : undefined,
            });
        }
    }, [aiCli]);

    // "/name <title>" — a fast local shortcut inside /agent mode: renames the
    // active workspace immediately via the same rename_workspace action
    // /agent's own proposals use, with no Claude Code round-trip. Mirrors
    // /model bypassing the LLM for its own selection UI.
    const runRenameWorkspace = useCallback(async (newName) => {
        const name = (newName || '').trim();
        if (!name) return;
        try {
            const [{ listWorkspaces }, { applyActions }] = await Promise.all([
                import('../../db/index.js'),
                import('../../services/workspaceActions'),
            ]);
            const res = await listWorkspaces();
            const list = res?.success ? res.data : (Array.isArray(res) ? res : []);
            const ws = expandedWorkspaceId ? list.find(w => w.id === expandedWorkspaceId) : null;
            if (!ws) { showFeedback('Pick a workspace in the dropdown first', 'error'); return; }
            if (ws.name === name) { showFeedback(`Already named "${name}"`, 'success'); return; }
            const { applied, errors } = await applyActions([{ type: 'rename_workspace', from: ws.name, to: name }], list);
            showFeedback(applied ? `Renamed to "${name}"` : (errors[0] || 'Rename failed'), applied ? 'success' : 'error');
        } catch (e) {
            console.error('[Spotlight] /name failed:', e);
            showFeedback('Rename failed — see console', 'error');
        }
    }, [expandedWorkspaceId, showFeedback]);

    const exitAgentMode = useCallback(() => {
        aiCli.reset();
        setCommandMode(null);
        setQuery('');
        setWsScaffoldPlan(undefined);
        setAgentContext([]);
        setAgentOriginWorkspace(null);
    }, [aiCli]);

    // /shell (desktop only): real shells in the spotlight — see ShellPanel.
    // Each is { id, command, title, exited, input }: `command` is what it was
    // started with (run on start and on Restart), `title` the folder its shell
    // reports, `exited` null while running, `input` ({ text, n }) a line typed
    // in from the search box. They stay mounted after the mode is left, so
    // they keep running; the idle "Shells" row and search lead back to them.
    const [shells, setShells] = useState([]);
    const [activeShellId, setActiveShellId] = useState(null);
    const shellsRef = useRef(shells);
    shellsRef.current = shells;
    const shellSeqRef = useRef(0);
    const openShellMode = useCallback(() => {
        setCommandMode('shell');
        setResults([]);
        setSelectedIndex(-1);
        setSelectedPinIndex(-1);
        setQuery('');
    }, []);
    // A command always gets a shell of its own, so it never lands on top of
    // something already running; no command reopens the last shell used.
    // `cwd` (optional): the folder the shell starts in — a project command
    // from the Finder view runs in its project, not the home folder.
    const newShell = useCallback((command, cwd) => {
        const id = `spotlight-sh-${++shellSeqRef.current}`;
        setShells(prev => [...prev, { id, command: (command || '').trim() || null, cwd: cwd || null, title: null, exited: null, input: null }]);
        setActiveShellId(id);
        openShellMode();
    }, [openShellMode]);
    const enterShellMode = useCallback((command) => {
        const text = (command || '').trim();
        if (text || shellsRef.current.length === 0) {
            newShell(text);
            return;
        }
        if (!shellsRef.current.some(sh => sh.id === activeShellId)) {
            setActiveShellId(shellsRef.current[shellsRef.current.length - 1].id);
        }
        openShellMode();
    }, [activeShellId, newShell, openShellMode]);
    const openShell = useCallback((id) => {
        setActiveShellId(id);
        openShellMode();
    }, [openShellMode]);
    const exitShellMode = useCallback(() => {
        setCommandMode(null);
        setQuery('');
        requestAnimationFrame(() => inputRef.current?.focus());
    }, []);
    const sendToShell = useCallback((text) => {
        setShells(prev => prev.map(sh => (sh.id === activeShellId
            ? { ...sh, input: { text, n: (sh.input?.n || 0) + 1 } }
            : sh)));
    }, [activeShellId]);
    // Closing unmounts its TerminalTab, which ends the shell (terminal_close).
    const closeShell = useCallback((id) => {
        const rest = shellsRef.current.filter(sh => sh.id !== id);
        setShells(rest);
        if (id === activeShellId) setActiveShellId(rest.length ? rest[rest.length - 1].id : null);
        if (!rest.length && commandMode === 'shell') exitShellMode();
    }, [activeShellId, commandMode, exitShellMode]);
    // Ending a running shell takes two clicks: the first arms its × (shown as
    // "End") for a moment, the second ends it — a stray click on × used to
    // kill a dev server outright. An exited shell closes on the first click.
    const [confirmCloseShellId, setConfirmCloseShellId] = useState(null);
    const confirmCloseTimerRef = useRef(null);
    useEffect(() => () => clearTimeout(confirmCloseTimerRef.current), []);
    const requestCloseShell = useCallback((id) => {
        const sh = shellsRef.current.find(x => x.id === id);
        clearTimeout(confirmCloseTimerRef.current);
        if (!sh || sh.exited != null || confirmCloseShellId === id) {
            setConfirmCloseShellId(null);
            closeShell(id);
            return;
        }
        setConfirmCloseShellId(id);
        confirmCloseTimerRef.current = setTimeout(() => setConfirmCloseShellId(null), 3000);
    }, [closeShell, confirmCloseShellId]);
    const updateShell = useCallback((id, patch) => {
        setShells(prev => prev.map(sh => (sh.id === id ? { ...sh, ...patch } : sh)));
    }, []);
    const onShellTitle = useCallback((id, title) => updateShell(id, { title }), [updateShell]);
    const onShellExit = useCallback((id, exited) => updateShell(id, { exited }), [updateShell]);

    // Entering add mode hands the user straight to the input with the panel
    // down — the card's "+" is the click that starts this, so a second click
    // just to focus the box would be one too many.
    useEffect(() => {
        if (!addTarget) return;
        setQuery('');
        setResults([]);
        setSelectedIndex(-1);
        setPanelOpen(true);
        inputRef.current?.focus();
    }, [addTarget]);

    // External trigger for /edit-workspace (a workspace card's right-click
    // "Edit") — same idea as addTarget above: hands the user straight into
    // the mode instead of requiring them to type the workspace's name first.
    useEffect(() => {
        if (!editTarget) return;
        editWorkspace.enter(editTarget, { focus: editTarget.focus });
        setPanelOpen(true);
        inputRef.current?.focus();
    }, [editTarget]);

    // Opt-in capabilities (activated per surface via props)
    const slash = useSlashCommands({ enabled: enableSlashCommands, isDesktopApp, onNavigate, showFeedback });
    const voice = useVoiceCommands({
        // Feature-flagged off globally — the `enableVoice` prop only matters
        // once voice search is switched back on.
        enabled: VOICE_SEARCH_ENABLED && enableVoice,
        onNavigate,
        onSearch: (term) => { setQuery(term); setPanelOpen(true); },
        showFeedback,
    });

    // Close workspace dropdown when clicking outside
    useEffect(() => {
        if (!wsDropdownOpen) return;
        const handler = (e) => {
            if (wsDropdownRef.current && !wsDropdownRef.current.contains(e.target)) {
                setWsDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [wsDropdownOpen]);

    // Place the workspace menu next to its trigger (left-anchored — the
    // trigger doubles as the section title on the left). Opens downward by
    // default (there is always window space below the panel), flips upward
    // only when the bottom of the viewport is closer than the menu is tall.
    // Re-measures when the panel resizes while open (tabs/apps still loading in).
    useLayoutEffect(() => {
        if (!wsDropdownOpen) { setWsMenuStyle(null); return; }
        const MENU_MAX = 220;
        const MENU_MAX_WIDTH = 260; // keep in sync with .ws-dropdown-menu max-width
        const measure = () => {
            const trigger = wsDropdownRef.current?.querySelector('.ws-dropdown-trigger');
            if (!trigger) return;
            const r = trigger.getBoundingClientRect();
            const spaceBelow = window.innerHeight - r.bottom - 12;
            const spaceAbove = r.top - 12;
            const openDown = spaceBelow >= Math.min(MENU_MAX, spaceAbove);
            setWsMenuStyle({
                left: Math.max(8, Math.min(r.left, window.innerWidth - MENU_MAX_WIDTH - 8)),
                maxHeight: Math.max(80, Math.min(MENU_MAX, openDown ? spaceBelow : spaceAbove)),
                ...(openDown
                    ? { top: r.bottom + 4 }
                    : { bottom: window.innerHeight - r.top + 4 }),
            });
        };
        measure();
        const ro = new ResizeObserver(measure);
        if (containerRef.current) ro.observe(containerRef.current);
        return () => ro.disconnect();
    }, [wsDropdownOpen]);

    // The embedded search pill carries a heavy backdrop-filter blur in
    // wallpaper mode (see wallpaper-enhancements.css). It stays mounted for
    // the app's whole lifetime, so it never gets the compositing-layer reset
    // App.jsx applies to wallpaper cards on insertion (a known WKWebView bug:
    // a backdrop-filter layer can get stuck showing a stale snapshot — there,
    // frozen on one card; here, it can end up smeared across the whole
    // wallpaper instead of staying confined to the pill). Re-run the same
    // will-change toggle here instead, keyed on the actual moment that seems
    // to trip it — the results dropdown opening — since insertion never fires
    // for an element that's always in the DOM.
    useEffect(() => {
        if (!isEmbedded || !panelOpen) return;
        const el = containerRef.current?.querySelector('.spotlight-search-box');
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.style.willChange = 'auto';
            void el.offsetWidth; // force a layout pass, dropping the promoted layer
            el.style.willChange = '';
        });
        return () => cancelAnimationFrame(raf);
    }, [isEmbedded, panelOpen]);

    // Focus input on mount and load items
    useEffect(() => {
        // Guarantee focus on window focus (when Alt+K brings window to front).
        // Each focus ≈ one spotlight open — count it (count only, never the
        // query). Read + reset by the daily update-check ping.
        const handleFocus = () => {
            if (isEmbedded) return; // embedded: never steal focus / count opens
            recordSpotlightOpen();
            if (!inputRef.current) return;

            // A single fixed-delay focus() is a race on macOS: the window's
            // shown via a private AppKit Space-joining call (see
            // show_over_fullscreen_spaces in dock.rs), not the normal
            // window.show()/set_focus() Tauri path, so there's no guarantee
            // the OS has actually handed the webview keyboard focus by the
            // time any one fixed delay fires — hence "opened but the cursor
            // isn't in the box". Retry across a few delays instead of betting
            // on one; each attempt is skipped once the input is already
            // focused, so this can't fight the user for focus if they've
            // already started typing by the time a later attempt runs.
            [0, 16, 60, 150, 300].forEach((delay) => {
                setTimeout(() => {
                    const el = inputRef.current;
                    if (!el || document.activeElement === el) return;
                    el.focus();
                    el.select();
                }, delay);
            });
        };
        window.addEventListener('focus', handleFocus);

        // Initial focus and load (handleFocus records the open)
        handleFocus();
        console.log('[Spotlight] Initial mount - loading context items');
        loadContextItems();
        loadPinnedItems();
        loadWorkspaces();
        // Pre-warm the search cache so history/workspace results are ready for first search
        refreshElectronCache().catch(() => { });

        // Subscribe to tabs-updated events (Electron mode)
        let unsubscribeTabs = null;
        if (window.electronAPI?.subscribe) {
            unsubscribeTabs = window.electronAPI.subscribe('tabs-updated', (updatedTabs) => {
                console.log('[Spotlight] tabs-updated event received:', updatedTabs?.length);
                loadContextItems();
            });
        }

        // Subscribe to tab changes in Chrome extension mode
        let chromeTabsCleanup = null;
        if (typeof chrome !== 'undefined' && chrome?.tabs && !window.electronAPI) {
            const refreshOnTabChange = () => loadContextItems();
            const chromeTabEvents = [
                chrome.tabs.onCreated,
                chrome.tabs.onUpdated,
                chrome.tabs.onRemoved,
                chrome.tabs.onActivated,
            ];
            chromeTabEvents.forEach(e => e?.addListener(refreshOnTabChange));
            chromeTabsCleanup = () => chromeTabEvents.forEach(e => e?.removeListener(refreshOnTabChange));
        }

        // Subscribe to tab changes in Tauri mode (via syncOrchestrator WS push)
        let unsubTauriTabs = null;
        if (!window.electronAPI && !chrome?.tabs) {
            import('../../services/syncOrchestrator.js').then(({ syncOrchestrator }) => {
                unsubTauriTabs = syncOrchestrator.on('tabs-synced', () => loadContextItems());
            }).catch(() => {});
        }

        // Subscribe to running apps updates (like TabManagement does)
        let unsubscribeApps = null;
        if (window.electronAPI?.getRunningApps) {
            unsubscribeApps = runningAppsService.subscribe(({ runningApps, installedApps }) => {
                console.log('[Spotlight] runningApps updated:', runningApps?.length);
                loadContextItems();
            });
        }

        // Listen for spotlight-shown event from Electron (when Alt+K is pressed)
        let unsubscribeSpotlight = null;
        if (!isEmbedded && window.electronAPI?.subscribe) {
            unsubscribeSpotlight = window.electronAPI.subscribe('spotlight-shown', () => {
                console.log('[Spotlight] spotlight-shown event received');
                // Reset state and focus input
                setQuery('');
                setResults([]);
                setSelectedIndex(-1);
                setSelectedPinIndex(-1);
                setShowAllTabs(false);
                setShowAllApps(false);
                setExpandedWorkspaceId(() => { try { return localStorage.getItem('spotlight_ws_id') || null; } catch { return null; } });
                setWsDropdownOpen(false);
                loadWorkspaces();

                // Refresh search cache (non-blocking)
                refreshElectronCache();
                loadContextItems();

                handleFocus();
            });
        }

        // Subscribe to workspace DB changes so new/edited workspaces appear immediately
        let unsubscribeWorkspaces = null;
        import('../../db/unified-api.js').then(({ subscribeWorkspaceChanges }) => {
            unsubscribeWorkspaces = subscribeWorkspaceChanges(() => {
                loadWorkspaces();
            });
        }).catch(e => console.warn('[Spotlight] Could not subscribe to workspace changes', e));

        // CoolDesk's own windows opening / closing / switching space.
        let unsubscribeAppWindows = null;
        let appWindowsDisposed = false;
        if (window.__TAURI_INTERNALS__) {
            import('@tauri-apps/api/event')
                .then(({ listen }) => listen('app-windows-changed', () => loadContextItems()))
                .then((fn) => { if (appWindowsDisposed) fn(); else unsubscribeAppWindows = fn; })
                .catch(() => { });
        }

        return () => {
            window.removeEventListener('focus', handleFocus);
            appWindowsDisposed = true;
            if (unsubscribeAppWindows) unsubscribeAppWindows();
            if (unsubscribeTabs) unsubscribeTabs();
            if (chromeTabsCleanup) chromeTabsCleanup();
            if (unsubTauriTabs) unsubTauriTabs?.();
            if (unsubscribeApps) unsubscribeApps();
            if (unsubscribeSpotlight) unsubscribeSpotlight();
            if (unsubscribeWorkspaces) unsubscribeWorkspaces();
        };
    }, []);

    // WebSocket connection status subscription
    useEffect(() => {
        if (!isHostSyncEnabled()) return;
        const checkConnection = () => setWsConnected(syncWebSocket.isConnected());
        // Read once, then let the connect/disconnect events carry it. (The 2s
        // poll these events already cover was pure overhead.)
        checkConnection();
        const unsubConnect = syncWebSocket.on('connected', () => setWsConnected(true));
        const unsubDisconnect = syncWebSocket.on('disconnected', () => setWsConnected(false));
        return () => { unsubConnect?.(); unsubDisconnect?.(); };
    }, []);

    // Load Recommendations - Shows frequently used apps and active tabs when Spotlight opens
    const loadContextItems = useCallback(async () => {
        console.log('[Spotlight] loadContextItems called');
        try {
            // Fetch all data in parallel (use cached running apps service)
            console.log('[Spotlight] Fetching data...');

            // Helper to get tabs from either Electron/Tauri or Chrome extension
            const fetchTabs = async () => {
                console.log('[Spotlight] fetchTabs called');
                console.log('[Spotlight] window.electronAPI exists:', !!window.electronAPI);
                console.log('[Spotlight] window.electronAPI.getTabs exists:', !!window.electronAPI?.getTabs);
                console.log('[Spotlight] chrome exists:', typeof chrome !== 'undefined');
                console.log('[Spotlight] chrome.tabs exists:', typeof chrome !== 'undefined' && !!chrome?.tabs);
                console.log('[Spotlight] chrome.tabs.query exists:', typeof chrome !== 'undefined' && !!chrome?.tabs?.query);

                try {
                    // Try Electron/Tauri API first (desktop app)
                    if (window.electronAPI?.getTabs) {
                        console.log('[Spotlight] Using electronAPI.getTabs');
                        const tabs = await window.electronAPI.getTabs();
                        console.log('[Spotlight] electronAPI.getTabs returned:', tabs?.length, 'tabs', tabs);
                        return Array.isArray(tabs) ? tabs : []; // Guard: IPC may return null if handler was missing
                    }
                    // Fallback to Chrome extension API
                    if (typeof chrome !== 'undefined' && chrome?.tabs?.query) {
                        console.log('[Spotlight] Using chrome.tabs.query fallback');
                        const rawTabs = await chrome.tabs.query({});
                        console.log('[Spotlight] chrome.tabs.query returned:', rawTabs?.length, 'tabs', rawTabs);
                        return rawTabs.map(tab => ({
                            ...tab,
                            tabId: tab.id,
                            favicon: tab.favIconUrl
                        }));
                    }
                    // Tauri mode: fetch from sidecar HTTP endpoint
                    try {
                        const { getHostTabs } = await import('../../services/extensionApi.js');
                        const res = await getHostTabs();
                        if (res.ok && Array.isArray(res.tabs)) return res.tabs;
                    } catch { }
                    console.log('[Spotlight] No tab API available, returning empty array');
                    return [];
                } catch (e) {
                    console.error('[Spotlight] getTabs error:', e);
                    return [];
                }
            };

            const [{ runningApps, installedApps }, tabs, frequentApps] = await Promise.all([
                runningAppsService.getApps(),
                fetchTabs(),
                storageGet(['frequent_apps']).then(d => d.frequent_apps || {}).catch(() => ({}))
            ]);

            // Guard: ensure tabs is always an array — avoids TypeError that would silently kill all recommendations
            const safeTabs = Array.isArray(tabs) ? tabs : [];

            console.log('[Spotlight] Data fetched:', {
                runningApps: runningApps?.length || 0,
                installedApps: installedApps?.length || 0,
                tabs: safeTabs.length,
                frequentApps: Object.keys(frequentApps).length
            });

            const recommendations = [];
            const usedIds = new Set();
            const usedRunningWindowKeys = new Set();

            // 1. Apps — active (running) apps only. Installed-but-not-running
            // apps are reachable by typing a search; listing them here just
            // pads the row with entries that look openable but aren't open.
            const normalizeAppName = (value) => (value || '').toLowerCase().replace(/\.exe$/i, '');
            const runningNames = new Set(runningApps.map(a => normalizeAppName(a.name)));
            const enrichedRunningApps = enrichRunningAppsWithIcons(runningApps, installedApps);
            const runningAppsByName = new Map(
                enrichedRunningApps.map(app => [normalizeAppName(app.name), app])
            );
            const enrichedAll = enrichedRunningApps;

            // Drop apps the user just closed (optimistic) until the quit
            // actually lands in the OS's running-apps list; prune tombstones
            // once their pid is truly gone. See closedApps above.
            closedApps.prune(runningApps);

            // Exact process names that are pure system noise (no user value)
            const systemExactNames = new Set([
                // Windows system processes
                'svchost', 'csrss', 'smss', 'wininit', 'winlogon', 'services', 'lsass',
                'registry', 'system', 'idle', 'dwm', 'conhost', 'ctfmon', 'spoolsv',
                'taskhostw', 'sihost', 'runtimebroker', 'applicationframehost',
                'searchindexer', 'searchhost', 'securityhealthsystray',
                // macOS system UI processes
                'windowserver', 'dock', 'controlcenter', 'notificationcenter',
                'spotlight', 'loginwindow', 'textinputswitcher', 'accessibilityuiserver',
                'cursoruiviewservice', 'nsattributedstringagent', 'webthumbnailextension',
                'linkednotesuitservice', 'securityprivacyextension',
                // macOS system background services
                'systemuiserver', 'universalaccessd', 'coreaudiod', 'distnoted',
                'cfprefsd', 'usbd', 'secd', 'trustd', 'nsurlsessiond', 'bird',
                'sharingd', 'bluetoothd', 'locationd', 'airplayd', 'coreduetd',
                'backupd', 'mds', 'mdworker', 'mdsync', 'mdflagwriter',
                'applespell', 'apsd', 'ckdiscretionaryd', 'cloudd', 'assistantd',
                // macOS system UI agents & panels
                'autofill', 'passwordmanager', 'passwords',
                'airplayuiagent', 'wifiagent', 'bluetoothuiserver',
                'diskmanagementfileserver', 'systempreferences', 'systemsettings',
                'softwareupdated', 'installd', 'storedownloadd', 'storeassetd',
                'screensaver', 'legacyscreensaver', 'pboard', 'pasteboard',
                'translationd', 'siri', 'siriauthd',
                'useractivityd', 'contextmenuhelper', 'imklaunchagent',
                'fontd', 'fontregistryuitool', 'universalcontrol',
                'sharedfilelistd', 'taptoradar',
            ]);
            const isMacSystemProcess = (name) =>
                name.startsWith('com.apple.') ||
                name.startsWith('com.microsoft.') ||
                name.includes('.xpc.') ||
                name.includes('extensionprocess') ||
                (name.endsWith('helper') && !name.includes(' ')) ||
                (name.endsWith('agent') && !name.includes(' ')) ||
                (name.endsWith('daemon') && !name.includes(' ')) ||
                (name.endsWith('service') && !name.includes(' '));
            const browserKeywords = [
                'chrome', 'msedge', 'edge', 'firefox', 'brave', 'opera', 'vivaldi',
                'iexplore', 'chromium', 'safari', 'waterfox', 'librewolf', 'thorium',
                'arc', 'floorp', 'zen'
            ];
            const isBrowserApp = (name) => browserKeywords.some(k => name.includes(k));
            const coolDeskNames = new Set([
                'cooldesk', 'cool desk', 'cool-desk', 'tauri', 'webview', 'wry'
            ]);

            const activeApps = enrichedAll
                .filter(a => {
                    const name = normalizeAppName(a.name);
                    const nameNoSpaces = name.replace(/\s+/g, '');
                    const title = (a.title || '').toLowerCase();
                    const isRunningEntry = a.isRunning === true || !!a.pid;
                    const runningWindowKey = `${name}::${title}`;

                    if (a.pid && closedApps.has(a)) return false;

                    if (isRunningEntry) {
                        if (usedRunningWindowKeys.has(runningWindowKey)) return false;
                        usedRunningWindowKeys.add(runningWindowKey);
                    }

                    if ((usedIds.has(name) || (runningNames.has(name) && !isRunningEntry)) && !isRunningEntry) return false;
                    if (systemExactNames.has(name) || systemExactNames.has(nameNoSpaces)) return false;
                    if (isMacSystemProcess(name) || isMacSystemProcess(nameNoSpaces)) return false;
                    if (isBrowserApp(name)) return false;
                    if (coolDeskNames.has(name)) return false;
                    if (name.includes('cooldesk') || name.includes('cool-desk') || name.includes('tauri')) return false;

                    // Apply visibility/noise filter only for currently running apps
                    // (installed/offline apps naturally have isVisible: false — don't exclude them)
                    const isAppRunning = a.isRunning === true || runningNames.has(name);
                    if (isAppRunning) {
                        const isMacStyle = a.source === 'applications' || a.source === 'system_applications' || a.source === 'user_applications';
                        if (a.isVisible === false && !isMacStyle && (a.cloaked || 0) !== 2) return false;
                        if (title.endsWith(' log') || title === 'temp window' || title.endsWith('trayiconwindow')) return false;
                    }

                    if (!isRunningEntry) usedIds.add(name);
                    return true;
                })
                .sort((a, b) => {
                    const nameA = normalizeAppName(a.name);
                    const nameB = normalizeAppName(b.name);
                    const runA = a.isRunning === true || runningNames.has(nameA);
                    const runB = b.isRunning === true || runningNames.has(nameB);
                    // Running apps first, then by usage frequency
                    if (runA && !runB) return -1;
                    if (!runA && runB) return 1;
                    return (frequentApps[nameB] || 0) - (frequentApps[nameA] || 0);
                })
                .slice(0, 8)
                .map(a => {
                    const name = normalizeAppName(a.name);
                    const isRunning = a.isRunning === true || runningNames.has(name);
                    const appContext = getRunningAppContext(a);
                    // If the installed app is running, grab its pid/hwnd from the runningApps list
                    // so focus works instead of falling back to launching a new instance
                    if (isRunning && !a.pid) {
                        const runningEntry = runningAppsByName.get(name);
                        if (runningEntry?.pid) {
                            return { ...a, ...runningEntry, type: 'app', description: 'Running', isRunning: true };
                        }
                    }
                    return {
                        ...a,
                        type: 'app',
                        description: isRunning && appContext ? appContext : (isRunning ? 'Running' : 'Installed'),
                        isRunning
                    };
                });

            console.log('[Spotlight] Apps after filter:', activeApps.length, activeApps.map(a => `${a.name}(running:${a.isRunning},title:${a.title || ''})`));
            // CoolDesk's own full-app windows (main + any New Window) lead the
            // row, to jump between them. Only those: the spotlight, sidebar
            // and dock windows aren't listed (app_windows_list leaves them out).
            let coolDeskWindows = [];
            if (window.__TAURI_INTERNALS__) {
                try {
                    const { invoke } = await import('@tauri-apps/api/core');
                    const list = await invoke('app_windows_list');
                    coolDeskWindows = windowItems(list).map((w) => {
                        const info = (list || []).find(l => l.label === w.windowLabel);
                        return {
                            ...w,
                            type: 'app',
                            isRunning: true,
                            description: info?.space ? `Window · ${info.space}` : (info?.visible === false ? 'In the tray' : 'Window'),
                        };
                    });
                } catch (e) {
                    console.warn('[Spotlight] app_windows_list failed:', e);
                }
            }
            recommendations.push(...coolDeskWindows, ...activeApps);

            // 3. Active Tabs (unique by domain)
            console.log('[Spotlight] Processing tabs, raw count:', safeTabs.length);
            console.log('[Spotlight] Raw tabs data:', JSON.stringify(safeTabs.slice(0, 3), null, 2));

            // Drop tabs the user just closed (optimistic) until the close lands in
            // the source list; prune tombstones once their tab is actually gone.
            // See closedTabs above.
            closedTabs.prune(safeTabs);

            const afterUrlFilter = safeTabs
                .filter(t => t.url && !t.url.startsWith('chrome://') && !t.url.startsWith('edge://') && !t.url.startsWith('about:'))
                .filter(t => !closedTabs.has(t));
            console.log('[Spotlight] After URL filter:', afterUrlFilter.length);

            // One row per domain, labelled with how many tabs it stands for.
            // Keyed on the group domain, not eTLD+1: analytics.google.com and
            // chromewebstore.google.com are both google.com to PSL, so every
            // Google product used to collapse into a single row and the tab
            // count silently dropped.
            const relevantTabs = afterUrlFilter
                .filter((t, index, self) =>
                    index === self.findIndex(s => getGroupDomainFromUrl(s.url) === getGroupDomainFromUrl(t.url))
                )
                .map(t => ({
                    ...t,
                    type: 'tab',
                    description: (() => {
                        const domain = getGroupDomainFromUrl(t.url);
                        const count = afterUrlFilter.filter(tab => getGroupDomainFromUrl(tab.url) === domain).length;
                        return count > 1 ? `${count} tabs from ${domain}` : `Tab from ${domain}`;
                    })(),
                    favicon: t.favIconUrl || t.favicon  // Map favIconUrl to favicon
                }));

            console.log('[Spotlight] Relevant tabs after dedup:', relevantTabs.length, relevantTabs.map(t => ({ title: t.title, url: t.url, type: t.type })));
            recommendations.push(...relevantTabs);

            // Cap at 20 items
            const finalRecs = recommendations.slice(0, 20);
            console.log('[Spotlight] Final recommendations:', finalRecs.length, finalRecs.map(r => r.name || r.title));
            setContextItems(finalRecs);

        } catch (e) {
            console.warn('Failed to load recommendations', e);
        }
    }, [closedApps, closedTabs]);

    // Load Pinned Items
    const loadPinnedItems = async () => {
        try {
            const data = await storageGet(['spotlight_pins']);
            setPinnedItems(data.spotlight_pins || []);
        } catch (e) {
            console.warn('Failed to load pins', e);
        }
    };

    // Load Workspaces from own DB
    const loadWorkspaces = useCallback(async () => {
        if (sectionsProp?.workspaces === false) return; // this surface never shows them
        try {
            const { listWorkspaces } = await import('../../db/index.js');
            const res = await listWorkspaces();
            const list = res?.success ? res.data : (Array.isArray(res) ? res : []);
            setWorkspaces(list);
            // Auto-select: validate saved ID still exists, else pick first
            setExpandedWorkspaceId(prev => {
                if (prev && list.find(w => w.id === prev)) return prev;
                return list[0]?.id || null;
            });
        } catch (e) {
            console.warn('[Spotlight] Failed to load workspaces', e);
        }
    }, []);

    // Persist selected workspace
    useEffect(() => {
        try {
            if (expandedWorkspaceId) localStorage.setItem('spotlight_ws_id', expandedWorkspaceId);
            else localStorage.removeItem('spotlight_ws_id');
        } catch { }
    }, [expandedWorkspaceId]);

    // Keep the keyboard-selected workspace chip visible while the entries grid
    // scrolls. Hover-driven selection is skipped — the chip is already under
    // the cursor, and scrolling to it would hijack an in-progress wheel scroll.
    useEffect(() => {
        if (!wsHoverSelectedRef.current) {
            const el = wsEntriesRef.current?.querySelector('.pin-selected');
            if (el) el.scrollIntoView({ block: 'nearest' });
        }
        wsHoverSelectedRef.current = false;
    }, [selectedPinIndex]);

    // Save Pinned Items
    const savePinnedItems = async (items) => {
        setPinnedItems(items);
        try {
            await storageSet({ spotlight_pins: items });
        } catch (e) {
            console.warn('Failed to save pins', e);
        }
    };

    // Toggle Pin - supports both URLs and apps
    const togglePin = (item, e) => {
        if (e) e.stopPropagation();

        // Use different identifier for apps vs URLs
        const itemId = item.type === 'app' ? `app:${item.name}` : item.url;
        const exists = pinnedItems.find(p => {
            const pinId = p.type === 'app' ? `app:${p.name}` : p.url;
            return pinId === itemId;
        });

        if (exists) {
            const newPins = pinnedItems.filter(p => {
                const pinId = p.type === 'app' ? `app:${p.name}` : p.url;
                return pinId !== itemId;
            });
            savePinnedItems(newPins);
        } else {
            if (pinnedItems.length >= 8) return; // Max 8
            const newPin = {
                title: item.title || item.name,
                url: item.url || null,
                favicon: item.favicon,
                icon: item.icon, // Save icon separately for apps
                type: item.type,
                // App-specific fields
                name: item.name,
                path: item.path,
                pid: item.pid,
                isRunning: item.isRunning
            };
            savePinnedItems([...pinnedItems, newPin]);
        }
    };

    const removePin = (index, e) => {
        if (e) e.stopPropagation();
        const newPins = [...pinnedItems];
        newPins.splice(index, 1);
        savePinnedItems(newPins);
    };

    // ==========================================
    // COMMAND MODE DETECTION (/ai, /model)
    // ==========================================
    useEffect(() => {
        const trimmedQuery = query.trim().toLowerCase();

        // Detect /ai command
        if (trimmedQuery === '/ai' || trimmedQuery.startsWith('/ai ')) {
            if (commandMode !== 'ai') {
                setCommandMode('ai');
                setResults([]);
            }
            return;
        }

        // "/u ", "/a ", "/f " → scope pill. Needs the space: "/a" alone may be
        // the start of "/agent" or "/ai".
        if (!commandMode) {
            const m = /^\/([uaf])\s(.*)$/is.exec(query);
            if (m) {
                setScopeKey(m[1].toLowerCase());
                setQuery(m[2].replace(/^\s+/, ''));
                return;
            }
        }

        // Detect /agent — the terminal AI CLI (Claude Code, opencode …).
        // Separate from /ai, which is the LM Studio chat: this one produces
        // workspace edits and needs a confirm step, that one just talks.
        //
        // The prefix is *consumed*, not left in the box: it becomes a chip next
        // to the input, the same way add mode shows its target. Leaving the
        // literal "/agent " there meant every follow-up had to be typed after
        // it, and re-typing it was the only way back into the mode.
        if (trimmedQuery === '/agent' || trimmedQuery.startsWith('/agent ')) {
            if (commandMode !== 'agent') {
                setCommandMode('agent');
                setResults([]);
                // No scaffold button for a plain /agent: the only workspace to
                // aim it at was the dropdown's remembered pick, which isn't
                // intent — it kept offering to set up the same project every
                // visit. /new-workspace sets a plan when it hands off here.
                setWsScaffoldPlan(null);
            }
            setQuery(query.replace(/^\s*\/agent\s*/i, ''));
            return;
        }

        // Once the chip is up the mode owns the input: the text is the request,
        // and only the chip's × or Esc leaves.
        if (commandMode === 'agent') return;

        // /help (or a lone "?") — what the spotlight can do, and what's going on.
        if (!addTarget && (trimmedQuery === '/help' || trimmedQuery === '?')) {
            setCommandMode('help');
            setResults([]);
            setSelectedIndex(-1);
            setQuery('');
            return;
        }
        // Empty box: stay on the help page. Anything typed leaves it — a
        // command is picked up below, plain text ends up a normal search
        // (the "not a command" clear at the end of this effect).
        if (commandMode === 'help' && !trimmedQuery) return;

        // /shell — a shell inside the spotlight (desktop app). Anything after
        // it ("/shell npm run dev") is run there straight away.
        if (isDesktopApp && (trimmedQuery === '/shell' || trimmedQuery.startsWith('/shell '))) {
            enterShellMode(query.replace(/^\s*\/shell\s*/i, ''));
            return;
        }
        // In the mode, the box is the shell's command line (Enter sends it).
        if (commandMode === 'shell') return;

        // /todos, /notes, or /todo · /note followed by a space — the short
        // forms need the space since they're the start of the long ones
        // (bare "/todo" + Enter is handled in handleKeyDown).
        if ((!commandMode || commandMode === 'help') && !addTarget) {
            const m = /^\s*\/(todos|notes)\s*$/i.exec(query) || /^\s*\/(todos?|notes?)\s+([\s\S]*)$/i.exec(query);
            if (m) {
                openFocusedList(/^todo/i.test(m[1]) ? 'todo' : 'notes', m[2] || '');
                return;
            }
        }

        // Detect /new-workspace — one form (name, suggested items, Create)
        // instead of a bang command with syntax to remember. See
        // useNewWorkspaceMode.js.
        if (trimmedQuery === '/new-workspace' || trimmedQuery.startsWith('/new-workspace ') ||
            trimmedQuery === '/new' || trimmedQuery.startsWith('/new ')) {
            if (commandMode !== 'new-workspace') {
                newWorkspace.enter();
                setResults([]);
            }
            setQuery(query.replace(/^\s*\/(new-workspace|new)\s*/i, ''));
            return;
        }
        if (commandMode === 'new-workspace') return;

        // Detect /model command
        if (trimmedQuery === '/model' || trimmedQuery.startsWith('/model ')) {
            if (commandMode !== 'model') {
                setCommandMode('model');
                setResults([]);
                // Fetch available models
                fetchAvailableModels();
            }
            return;
        }

        // An existing workspace's own name typed directly as a command (e.g.
        // "/ent" for "entertainment") is never auto-committed into
        // /edit-workspace here, no matter how unique the prefix match —
        // it only ever shows up as a pickable "workspace-edit" row in the
        // suggestions list below (see wsMatches), same as any other search
        // result. Entering edit mode is always an explicit click/Enter on
        // that row, never a side effect of typing.
        if (commandMode === 'edit-workspace') return;

        // Clear command mode if not a command
        if (commandMode) {
            setCommandMode(null);
            setAiMessages([]);
        }
    }, [query, fetchAvailableModels]);

    // handleModelSelect (loadModel + auto-close on success) is defined below,
    // next to handleClose — see useModelPicker.js for the load itself.

    // Send AI message
    const sendAiMessage = async (prompt) => {
        if (!prompt.trim() || isAiLoading) return;

        const userMessage = { role: 'user', content: prompt };
        setAiMessages(prev => [...prev, userMessage]);
        setIsAiLoading(true);

        try {
            const isAvailable = await LocalAI.isAvailable();
            if (!isAvailable) {
                setAiMessages(prev => [...prev, {
                    role: 'error',
                    content: 'Local AI not available. Ensure the CoolDesk desktop app is running.'
                }]);
                setIsAiLoading(false);
                return;
            }

            // Check if model is loaded
            const status = await LocalAI.getStatus();
            if (!status.modelLoaded) {
                setAiMessages(prev => [...prev, {
                    role: 'system',
                    content: 'No model loaded. Use /model to select one first.'
                }]);
                setIsAiLoading(false);
                return;
            }

            const response = await LocalAI.chat(prompt);
            setAiMessages(prev => [...prev, {
                role: 'assistant',
                content: response || 'No response received'
            }]);
        } catch (error) {
            console.error('[Spotlight] AI chat error:', error);
            setAiMessages(prev => [...prev, {
                role: 'error',
                content: error.message || 'Failed to get response'
            }]);
        } finally {
            setIsAiLoading(false);
        }
    };

    // ==========================================
    // OPTIMIZED SEARCH with caching & race handling
    // ==========================================
    useEffect(() => {
        const trimmedQuery = scopedQuery.trim();

        // A new query collapses any expanded folder tree from the previous search.
        setExpandedPaths(new Set());
        setTreeChildren({});

        // Agent mode still searches: the box is a search bar first, and the
        // agent is one more thing it can answer with. /new-workspace's
        // folders step and /edit-workspace are item *pickers*, so they
        // search too. /ai and /model, and /new-workspace's name/confirm
        // steps, take the input over completely, so they still skip.
        // /todo and /notes (edit-workspace with a focus) take text to add, not
        // a search — so they're not a picker.
        const isItemPickerStep = (commandMode === 'new-workspace' && newWorkspace.step === 'folders')
            || (commandMode === 'edit-workspace' && !editWorkspaceRef.current?.focus);
        if (commandMode && commandMode !== 'agent' && !isItemPickerStep) {
            return;
        }

        if (!trimmedQuery) {
            setResults([]);
            // Item-picker modes (edit-workspace, /new-workspace's folders
            // step) use selectedIndex for browsing their *existing* items
            // list while the box is empty — resetting it here on every empty
            // query (which fires on entering the mode, and after every
            // /name, /todo, /notes command clears the box) wiped out that
            // selection and made arrow-key navigation there feel broken.
            if (!isItemPickerStep) setSelectedIndex(-1);
            // Bumping the id orphans any search still in flight, so its late
            // response can't repopulate an empty box; clearing loading here is
            // then required, because that orphaned run's `finally` no longer
            // matches the id and will never turn the spinner off itself.
            searchIdRef.current++;
            setLoading(false);
            return;
        }

        // Reset pin selection when searching
        setSelectedPinIndex(-1);

        // Slash/bang command palette (when the surface enables it): "/..." and
        // "!..." queries list matching commands instead of running a search.
        // Neither this nor the workspace-name matches below apply in add mode
        // (addTarget set) — its handleSelect branch runs every picked result
        // through resultToWorkspaceItem, which has no case for 'command' or
        // 'workspace-edit' (there's nothing to add — a command executes, and
        // editing a *different* workspace mid-add makes no sense), so either
        // one reaching that far surfaced as "can't be added to a workspace".
        // Add mode only ever wants addable search results.
        // A scope pill (scopeKey) is a search, never a command or a workspace
        // name — "/u" would otherwise match a workspace called "Utilities".
        // "> cmd" or "/run cmd": one row that runs it in a CoolDesk terminal
        // tab (a real shell, so cd, &&, pipes all work). Nothing runs until
        // that row is picked — it's the only row, so Enter on it is explicit.
        const shellCommand = (isDesktopApp && !commandMode && !addTarget && !scopeKey)
            ? (/^>\s*(.*)$/s.exec(trimmedQuery) || /^\/run(?:\s+(.*))?$/is.exec(trimmedQuery))
            : null;
        if (shellCommand) {
            searchIdRef.current++;
            const command = (shellCommand[1] || '').trim();
            const rows = command ? [{
                id: `terminal-run:${command}`,
                type: 'terminal-run',
                title: command,
                description: 'Run in a Spotlight shell · ⌘↵ in a CoolDesk terminal tab instead',
                command,
            }] : [];
            setResults(rows);
            setSelectedIndex(rows.length ? 0 : -1);
            setLoading(false);
            return;
        }

        const commandItems = (addTarget || scopeKey) ? null : slash.getSuggestions(trimmedQuery);
        // Existing workspaces whose name starts with what's typed — computed
        // independently of the command palette above (which is disabled on
        // the dedicated overlay surface, spotlight-main.jsx: enableSlashCommands
        // isn't passed there, so commandItems is always null on that window —
        // this must not live inside that branch or it never runs there).
        // Surfaced here rather than silently auto-entering /edit-workspace
        // whenever the prefix is ambiguous between two of them (e.g. "cool"
        // matching both "cooldesk" and "cooldesk website"): picking one is a
        // click/Enter away instead of needing to type enough to disambiguate.
        const typedName = (!addTarget && !scopeKey && trimmedQuery.startsWith('/')) ? trimmedQuery.slice(1).toLowerCase() : '';
        const wsMatches = typedName
            ? workspaces
                .filter(w => workspaceNameMatchesTyped(w.name, typedName))
                .map(w => ({
                    id: `ws-edit:${w.id}`,
                    type: 'workspace-edit',
                    title: w.name,
                    description: 'Edit this workspace',
                    workspace: w,
                }))
            : [];
        if (commandItems || wsMatches.length > 0) {
            const combined = [...wsMatches, ...(commandItems || [])];
            setResults(combined);
            setSelectedIndex(combined.length > 0 ? 0 : -1);
            setLoading(false);
            return;
        }

        // Scoped search (/u /a /f): strip the prefix, search with the bare term
        const { scope, term: scopedTerm } = parseScopedQuery(trimmedQuery);
        if (scope && !scopedTerm) {
            // Prefix typed but no term yet — wait for input instead of searching
            // '', except "/a", "/u" and "/f": with nothing to filter by,
            // browsing the app catalog / active tabs+history+bookmarks /
            // frequently-used folders straight away is exactly what typing the
            // bare prefix is asking for — an empty list there just looks broken.
            searchIdRef.current++;
            const currentSearchId = searchIdRef.current;
            const canBrowse = isDesktopApp && (scope === SEARCH_SCOPES.a || scope === SEARCH_SCOPES.u || scope === SEARCH_SCOPES.f);
            const runBrowse = scope === SEARCH_SCOPES.a ? browseApps
                : scope === SEARCH_SCOPES.u ? browseUrls
                    : scope === SEARCH_SCOPES.f ? browseFrequentFolders
                        : null;
            // /f has no cache to retry against — search_files itself refuses an
            // empty query outright (see search_files in lib.rs), and frequent
            // folders come straight from the OS, not a warm-up cache — so an
            // empty result there is a real "none yet", not a timing gap.
            const canRetry = scope === SEARCH_SCOPES.a || scope === SEARCH_SCOPES.u;

            if (!canBrowse || !runBrowse) {
                setResults([]);
                setSelectedIndex(-1);
                setLoading(false);
                return;
            }

            setLoading(true);
            (async () => {
                let browseResults = await runBrowse(30);
                if (searchIdRef.current !== currentSearchId) return; // superseded by a newer query

                if (browseResults.length === 0 && canRetry) {
                    // browseApps/browseUrls read caches populated asynchronously
                    // on mount (refreshElectronCache's pre-warm) — if spotlight
                    // was opened and "/a"/"/u" typed before that landed, the
                    // cache is still empty. Force a refresh and retry once
                    // instead of silently showing nothing.
                    await refreshElectronCache(true).catch(() => { });
                    if (searchIdRef.current !== currentSearchId) return;
                    browseResults = await runBrowse(30);
                    if (searchIdRef.current !== currentSearchId) return;
                }

                setResults(browseResults);
                setSelectedIndex(browseResults.length > 0 ? 0 : -1);
                setLoading(false);
            })();
            return;
        }
        const searchTerm = scope ? scopedTerm : trimmedQuery;

        // Check cache first for instant results
        const cacheKey = trimmedQuery.toLowerCase();
        const cached = searchCache.get(cacheKey);
        if (cached) {
            setResults(cached);
            // Pre-select the top result so the highlight always shows what Enter will do
            setSelectedIndex(cached.length > 0 ? 0 : -1);
            // Still fetch fresh results in background for longer queries
            if (trimmedQuery.length < 1) return;
        }

        // Reset pagination on new query
        setShowAllResults(false);
        // Increment search ID to track this request
        const currentSearchId = ++searchIdRef.current;

        // Short debounce - 50ms for fast typing, 0ms if we have cache.
        // Agent mode waits longer: the text being typed is a sentence for the
        // agent, not a search term, so there is no point chasing every keystroke.
        const debounceMs = commandMode === 'agent' ? 400 : (cached ? 100 : 50);

        const timeoutId = setTimeout(async () => {
            // Check if this search is still relevant
            if (searchIdRef.current !== currentSearchId) return;

            // Only show loading if no cached results
            if (!cached) setLoading(true);

            try {
                // Determine search type and run search
                // In Electron: quickSearch uses in-memory cache (includes apps, tabs, workspaces)
                // In Chrome: quickSearch uses local index or IPC fallback
                //
                // Agent mode always takes the cheap path. An agent request is a
                // sentence, so isNaturalLanguageQuery says yes to nearly all of
                // them and routes to the slow AI-backed search — which is what
                // made the spinner sit there for the whole time you were typing.
                // Here search is a secondary convenience; the agent is the point.
                const isAgent = commandMode === 'agent';
                // /new-workspace's folder step and /edit-workspace (an
                // existing workspace) both accept anything a workspace item
                // can be — folders/files/apps AND urls (tabs/history/
                // bookmarks), see resultToWorkspaceItem.js. Neither is a
                // natural-language request — always wants file search, never
                // the slow AI-backed search, regardless of query length.
                const isNewWorkspaceFolderStep = commandMode === 'new-workspace' && newWorkspace.step === 'folders';
                const isItemPicker = isNewWorkspaceFolderStep || commandMode === 'edit-workspace';
                const isNaturalLanguage = !isAgent && !isItemPicker && isNaturalLanguageQuery(searchTerm);

                // quickSearch ranks and caps across ALL types (apps, workspaces,
                // tabs, history, bookmarks) before the scope filter below ever
                // runs — apps/workspaces routinely outscore history/bookmark
                // hits, so a top-15-overall cut can leave a scoped search like
                // "/u <query>" with nothing, even when matches exist further
                // down. Pull a wider pool when scoped so the filter has enough
                // candidates to work with; unscoped searches keep the tight cap.
                const fetchLimit = scope ? 60 : 15;
                const searchPromise = isNaturalLanguage
                    ? naturalLanguageSearch(searchTerm, fetchLimit)
                    : quickSearch(searchTerm, fetchLimit);

                // File search only matters for unscoped or /f searches. In
                // agent mode it's still worth it for a short, name-like query
                // (picking a project folder to point the agent at is exactly
                // what the results list under the transcript is for) — but
                // skipped for an actual multi-word sentence, where an OS-wide
                // scan is both the slowest thing here and can't match natural
                // language anyway.
                const isShortQuery = searchTerm.trim().split(/\s+/).length <= 3;
                const wantFiles = (isItemPicker || !isAgent || isShortQuery) && (!scope || scope === SEARCH_SCOPES.f);
                const filesPromise = wantFiles && window.electronAPI?.searchFiles
                    ? window.electronAPI.searchFiles(searchTerm)
                    : Promise.resolve([]);

                let [searchResults, osFiles] = await Promise.all([searchPromise, filesPromise]);

                const qLower = searchTerm.toLowerCase();
                const mappedFiles = (osFiles || []).map(file => {
                    const item = fileToResultItem(file);
                    if (!item) return null;
                    const nameLower = item.title.toLowerCase();
                    // Score by match quality so files/folders rank with apps/tabs
                    // instead of always being dumped at the bottom of the list.
                    let score = 70;
                    if (nameLower === qLower) score = 96;
                    else if (nameLower.startsWith(qLower)) score = 86;
                    else if (nameLower.includes(qLower)) score = 76;
                    if (item.isDir) score += 4; // nudge folders up — usually what the user wants to navigate
                    return { ...item, score };
                }).filter(Boolean);

                // Windows Settings pages (Display, Bluetooth, Wi-Fi, …) and
                // Control Panel / system tools (Device Manager, regedit, …),
                // ranked by the same fuzzyScore so they interleave with
                // apps/tabs/files instead of being bolted on at the end.
                const settingsResults = IS_WINDOWS_DESKTOP && !scope
                    ? searchWindowsSettings(searchTerm, 5)
                    : [];
                const toolsResults = IS_WINDOWS_DESKTOP && !scope
                    ? searchWindowsTools(searchTerm, 5)
                    : [];

                // Typed text that already looks like a domain ("gmail.com") gets
                // offered as a direct destination — ranked in with everything
                // else rather than bolted on separately, so an actual open tab
                // for the same site (scored higher) still wins the top slot.
                const urlGuessResults = (!isAgent && looksLikeUrl(searchTerm) && (!scope || scope === SEARCH_SCOPES.u))
                    ? [{
                        id: `url-guess-${searchTerm}`,
                        title: toNavigableUrl(searchTerm),
                        url: toNavigableUrl(searchTerm),
                        description: 'Open URL',
                        type: 'url',
                        score: 92,
                    }]
                    : [];

                // Spotlight shells (/shell) whose command or folder matches —
                // "dev" finds the shell running `npm run dev`. Read through the
                // ref so a shell retitling itself doesn't re-run the search.
                const shellResults = (!isAgent && !isItemPicker && !scope)
                    ? shellsRef.current
                        .filter(sh => `${sh.command || ''} ${sh.title || ''}`.toLowerCase().includes(qLower))
                        .map(sh => ({
                            id: `shell-session:${sh.id}`,
                            type: 'shell-session',
                            shellId: sh.id,
                            title: shellLabel(sh),
                            description: sh.exited == null ? 'Shell — running' : 'Shell — exited',
                            score: 94,
                        }))
                    : [];

                searchResults = [...(searchResults || []), ...mappedFiles, ...settingsResults, ...toolsResults, ...urlGuessResults, ...shellResults]
                    .sort((a, b) => (b.score || 0) - (a.score || 0));

                // Independent sources can surface the *same* folder/file/app or
                // url (the local index and a live filesystem scan both matching
                // "src", say) — dedupe by a stable identity so a row isn't shown
                // twice and React doesn't get two children with the same key.
                // Sorted by score above, so the first copy kept is the
                // highest-scoring one.
                {
                    const seenKeys = new Set();
                    searchResults = searchResults.filter(r => {
                        const key = (r.type === 'folder' || r.type === 'file' || r.type === 'app') && r.path
                            ? `path:${r.path.toLowerCase()}`
                            : r.url
                                ? `url:${r.url.toLowerCase()}`
                                : `id:${r.id}`;
                        if (seenKeys.has(key)) return false;
                        seenKeys.add(key);
                        return true;
                    });
                }

                // Scoped search keeps only the scope's result types
                if (scope) {
                    searchResults = searchResults.filter(r => scope.types.includes(r.type));
                }

                // "/a <query>" with nothing matching: browse the full app
                // catalog instead of leaving an empty list — running apps
                // first, then everything else installed (see browseApps).
                if (scope === SEARCH_SCOPES.a && isDesktopApp && searchResults.length === 0) {
                    searchResults = browseApps(30);
                }

                // "/u" mixes tabs (currently open — "active") with history,
                // bookmarks and saved workspace links, which each score
                // independently and don't naturally sort tabs to the top.
                // Force active tabs first regardless of score, then keep
                // everything else in score order.
                if (scope === SEARCH_SCOPES.u) {
                    searchResults = [...searchResults].sort((a, b) => {
                        const aTab = a.type === 'tab' ? 1 : 0;
                        const bTab = b.type === 'tab' ? 1 : 0;
                        if (aTab !== bTab) return bTab - aTab;
                        return (b.score || 0) - (a.score || 0);
                    });
                }

                // Nothing found, or nothing worth trusting: offer a way forward
                // instead of leaving the user staring at weak fuzzy matches (or
                // nothing). Pinned to the top rather than sorted by score, so
                // it's never buried under a page of mediocre matches.
                const bestScore = searchResults.reduce((max, r) => Math.max(max, r.score || 0), 0);
                const weakOrEmpty = !addTarget && searchTerm.trim() && (searchResults.length === 0 || bestScore < 50);

                // /edit-workspace: a literal keyword search can't answer
                // something like "find more urls related to this workspace" —
                // that's a request, not a search term. Hand it to the agent
                // instead, scoped to the workspace already open — but the
                // agent has no tool of its own to search history/tabs/
                // bookmarks/apps (see runAgentFromWorkspace), so
                // needsBrowsingData tells the select handler to gather that
                // data itself first and attach it, rather than sending an
                // instruction the agent has no way to fulfill. No web-search
                // offer here, since a raw search isn't itself a thing that
                // can be filed into a workspace.
                if (weakOrEmpty && commandMode === 'edit-workspace' && isDesktopApp && editWorkspace.workspace) {
                    searchResults.unshift({
                        id: `agent-suggest-${searchTerm}`,
                        title: `Ask the agent: "${searchTerm}"`,
                        description: `Search history, tabs & apps and add matches to "${editWorkspace.workspace.name}"`,
                        type: 'agent-suggest',
                        query: searchTerm,
                        needsBrowsingData: true,
                        originWorkspace: { id: editWorkspace.workspace.id, name: editWorkspace.workspace.name },
                    });
                } else if (weakOrEmpty && isNewWorkspaceFolderStep && isDesktopApp) {
                    // /new-workspace's folder step: the same "Ask the agent"
                    // offer row as everywhere else. The workspace isn't saved
                    // yet, so the agent can't apply actions to it — picking
                    // this row instead fetches links that come back as
                    // ordinary result rows (see aiLinkRows below), attached
                    // with the same click/Enter as any tab or bookmark.
                    searchResults.unshift({
                        id: `agent-suggest-${searchTerm}`,
                        title: `Ask the agent: "${searchTerm}"`,
                        description: 'No strong matches — let AI find links (web + your history)',
                        type: 'agent-suggest',
                        query: searchTerm,
                        forNewWorkspace: true,
                    });
                } else if (weakOrEmpty && !isAgent && !isItemPicker && !scope) {
                    // Plain, broad search only — the agent (desktop app only)
                    // and/or a plain browser search (previously only reachable
                    // by hitting Enter on an empty list, with no visible option
                    // for it). Scoped searches (/u /a /f) are a narrow,
                    // deliberate ask and don't get this fallback.
                    const fallbackRows = [];
                    if (isDesktopApp) {
                        fallbackRows.push({
                            id: `agent-suggest-${searchTerm}`,
                            title: `Ask the agent: "${searchTerm}"`,
                            description: 'No strong matches — let the AI agent take it',
                            type: 'agent-suggest',
                            query: searchTerm,
                        });
                    }
                    fallbackRows.push({
                        id: `websearch-suggest-${searchTerm}`,
                        title: `Search the web for "${searchTerm}"`,
                        description: engineFor(getEngineKey()).key === 'default'
                            ? 'Open a search with your default browser search engine'
                            : `Search ${engineFor(getEngineKey()).label} in your browser`,
                        type: 'websearch-suggest',
                        query: searchTerm,
                        favicon: engineFavicon(),
                    });
                    searchResults.unshift(...fallbackRows);
                }

                // Check if still relevant (user may have typed more)
                if (searchIdRef.current !== currentSearchId) return;

                // Filter out commands
                searchResults = (searchResults || []).filter(r => r.type !== 'command');

                // Deep search enhancement
                if (deepSearch) {
                    await new Promise(r => setTimeout(r, 800));
                    if (searchIdRef.current !== currentSearchId) return;

                    searchResults.unshift({
                        id: 'deep-search-result',
                        title: `Deep Analysis: ${trimmedQuery}`,
                        description: 'Generated comprehensive insight from 12 sources...',
                        type: 'ai',
                        icon: '✨'
                    });
                }

                // Cache results
                searchCache.set(cacheKey, searchResults);

                console.log('[Spotlight] Rendering results:', searchResults);

                // Update UI — pre-select the top result (Spotlight-style) so
                // Enter always acts on the visibly highlighted row. Exception:
                // the "Ask the agent" / "Search the web" fallback rows are
                // offers with real side effects (a mode switch, spawning a
                // CLI process, opening a browser tab) rather than "open the
                // thing you searched for" — auto-highlighting one meant a
                // reflex Enter after typing a plain sentence silently
                // launched it instead of leaving the user in their search.
                const topType = searchResults[0]?.type;
                const isOfferRow = topType === 'agent-suggest' || topType === 'websearch-suggest';
                setResults(searchResults);
                setSelectedIndex(searchResults.length > 0 && !isOfferRow ? 0 : -1);
                resultsDisplayedAtRef.current = Date.now(); // Track for feedback response time

            } catch (err) {
                console.error('[Spotlight] Search failed:', err);
            } finally {
                if (searchIdRef.current === currentSearchId) {
                    setLoading(false);
                }
            }
        }, debounceMs);

        return () => clearTimeout(timeoutId);
    }, [query, scopeKey, deepSearch, commandMode, slash, addTarget, isDesktopApp, newWorkspace.step]);

    // --- Folder tree helpers ---
    // Base rows = search results capped to the visible window; folders among
    // them can be expanded inline to reveal children (recursively).
    // /new-workspace: links the agent found, shown as ordinary url rows
    // (badged "AI") while the box is empty, minus any already attached — so
    // several can be picked in a row, and typing a new search replaces them.
    const aiLinkRows = useMemo(() => {
        if (commandMode !== 'new-workspace' || newWorkspace.step !== 'folders' || query.trim()) return [];
        const attached = new Set(newWorkspace.urls.map(u => u.url));
        return newWorkspace.aiSuggestions
            .filter(s => !attached.has(s.url))
            .map(s => ({
                id: `ai-link-${s.url}`,
                type: 'url',
                title: s.title || s.url,
                url: s.url,
                description: s.url,
                _aiSuggested: true,
            }));
    }, [commandMode, newWorkspace.step, newWorkspace.urls, newWorkspace.aiSuggestions, query]);

    // Web query suggestions, shown as "Web" rows in their own block under the
    // local results and the "+N more" row (type 'websearch-suggest', so
    // picking one searches it in the browser). Keyboard slots come after the
    // show-more row: see webRowsStart in handleKeyDown.
    // Own state and debounce: local results never wait on the network. Plain
    // searches only — not scoped (/u /a /f), commands, URLs, or any mode.
    const [webSuggestions, setWebSuggestions] = useState([]);
    useEffect(() => {
        const term = query.trim();
        const wanted = term.length >= 2 && !commandMode && !addTarget && !scopeKey
            && !/^[/!>]/.test(term) && !looksLikeUrl(term) && getWebSuggestEnabled();
        if (!wanted) {
            setWebSuggestions([]);
            return;
        }
        const ctrl = new AbortController();
        const timer = setTimeout(() => {
            fetchWebSuggestions(getEngineKey(), term, { signal: ctrl.signal, max: 4 }).then(list => {
                if (!ctrl.signal.aborted) setWebSuggestions(list.map(s => ({ term, text: s })));
            });
        }, 150);
        return () => { clearTimeout(timer); ctrl.abort(); };
    }, [query, commandMode, addTarget, scopeKey]);

    const webRows = useMemo(() => {
        const term = query.trim();
        // Drop a stale batch from a previous query; skip one that repeats the
        // "Search the web for …" fallback row already in the results.
        return webSuggestions
            .filter(w => w.term === term)
            .map(w => ({
                id: `web-suggest-${w.text}`,
                title: w.text,
                description: `Search ${engineFor(getEngineKey()).key === 'default' ? 'the web' : engineFor(getEngineKey()).label}`,
                type: 'websearch-suggest',
                query: w.text,
                favicon: engineFavicon(),
            }))
            .filter(r => !results.some(x => x.type === 'websearch-suggest' && x.query?.toLowerCase() === r.query.toLowerCase()));
    }, [webSuggestions, query, results]);

    const baseRows = useMemo(
        () => (aiLinkRows.length > 0 ? aiLinkRows : results.slice(0, showAllResults ? results.length : 10)),
        [aiLinkRows, results, showAllResults]
    );

    // After attaching an AI row the list shifts up under a still-set
    // selectedIndex, so a reflex Enter would attach the *next* suggestion.
    // Clear the highlight — every pick stays an explicit one.
    useEffect(() => {
        if (commandMode === 'new-workspace') setSelectedIndex(-1);
    }, [commandMode, newWorkspace.urls.length, newWorkspace.aiSuggestions]);

    // Flatten the tree (base rows + expanded children) into a single navigable
    // list, tagging each row with its depth for indentation.
    const flatRows = useMemo(() => {
        const out = [];
        const walk = (items, depth) => {
            for (const it of items) {
                const isFolder = it.type === 'folder';
                const isExpanded = isFolder && expandedPaths.has(it.path);
                out.push({ item: it, depth, isFolder, isExpanded });
                if (isExpanded) {
                    const kids = treeChildren[it.path];
                    if (kids && kids.length) walk(kids, depth + 1);
                }
            }
        };
        walk(baseRows, 0);
        return out;
    }, [baseRows, expandedPaths, treeChildren]);

    // Quick-Look-style preview for the currently-highlighted result. Only
    // 'file' rows with a previewable extension qualify — folders, apps, tabs
    // etc. have nothing PreviewPane knows how to render, so they just don't
    // get a pane rather than an empty/broken one.
    const previewItem = useMemo(() => {
        if (!isDesktopApp) return null;
        const selected = flatRows[selectedIndex]?.item;
        if (!selected || selected.type !== 'file' || !selected.path) return null;
        return getPreviewItem(selected.path);
    }, [flatRows, selectedIndex, isDesktopApp]);

    const collapsePath = (path) => {
        setExpandedPaths(prev => {
            const next = new Set(prev);
            next.delete(path);
            return next;
        });
    };

    const expandPath = async (folder) => {
        if (!folder || folder.type !== 'folder' || !folder.path) return;
        const path = folder.path;
        // Load children once, then cache.
        if (!treeChildren[path] && window.electronAPI?.listDir) {
            try {
                const children = await window.electronAPI.listDir(path);
                // list_dir now returns hidden entries (flagged) for the file
                // manager; the spotlight tree stays noise-free without them.
                const items = (children || [])
                    .filter(c => !c.hidden)
                    .map(fileToResultItem)
                    .filter(Boolean);
                setTreeChildren(prev => ({ ...prev, [path]: items }));
            } catch (err) {
                console.error('[Spotlight] listDir failed:', err);
                setTreeChildren(prev => ({ ...prev, [path]: [] }));
            }
        }
        setExpandedPaths(prev => new Set(prev).add(path));
    };

    const toggleExpand = (folder) => {
        if (!folder || folder.type !== 'folder' || !folder.path) return;
        if (expandedPaths.has(folder.path)) collapsePath(folder.path);
        else expandPath(folder);
    };

    // --- Idle-mode navigation model ---
    // Context chips render sliced (4 apps / 8 tabs until expanded) — keyboard
    // nav must walk the same visible list, or the highlight and what Enter
    // opens drift apart. Rows with hidden items get an expand/collapse chip
    // appended so "show all" is reachable by keyboard too; Enter on it toggles
    // the row (handled in handleKeyDown, never sent to handleSelect).
    const contextGroups = useMemo(() => {
        const source = sections.context ? contextItems : [];
        const apps = source.filter(i => i.type === 'app');
        const tabs = source.filter(i => i.type === 'tab');
        const visibleApps = apps.slice(0, showAllApps ? apps.length : 4);
        const visibleTabs = tabs.slice(0, showAllTabs ? tabs.length : 8);
        const visibleList = [...visibleApps];
        if (apps.length > 4) {
            visibleList.push({ type: 'expand-apps', expanded: showAllApps, hiddenCount: apps.length - visibleApps.length });
        }
        const appsBlockLen = visibleList.length; // apps + their expand chip
        visibleList.push(...visibleTabs);
        if (tabs.length > 8) {
            visibleList.push({ type: 'expand-tabs', expanded: showAllTabs, hiddenCount: tabs.length - visibleTabs.length });
        }
        const tabsBlockLen = visibleList.length - appsBlockLen; // tabs + their expand chip
        // Spotlight shells (/shell) last, so the apps/tabs offsets above —
        // which the expand chips' keyboard handling relies on — don't move.
        const shellItems = sections.context ? shells.map(sh => ({
            type: 'shell-session',
            id: sh.id,
            title: shellLabel(sh),
            running: sh.exited == null,
        })) : [];
        visibleList.push(...shellItems);
        const shellsBlockLen = shellItems.length;
        return { apps, tabs, visibleApps, visibleTabs, shellItems, visibleList, appsBlockLen, tabsBlockLen, shellsBlockLen };
    }, [contextItems, showAllApps, showAllTabs, shells, sections.context]);

    // Active workspace entries (urls then apps) with their live tab/app
    // lookups, shared by the render and the keyboard handler so Enter opens
    // exactly what is highlighted.
    const wsNavItems = useMemo(() => {
        if (!expandedWorkspaceId || !sections.workspaces) return []; // hidden: nothing to walk
        const ws = workspaces.find(w => w.id === expandedWorkspaceId);
        if (!ws) return [];
        const getHostname = (url) => { try { return new URL(url).hostname; } catch { return null; } };
        const openTabsByHostname = new Map(
            contextItems.filter(c => c.type === 'tab' && c.url).map(c => [getHostname(c.url), c])
        );
        const runningAppsByName = new Map(
            contextItems.filter(c => c.type === 'app' && c.isRunning)
                .map(c => [(c.name || '').toLowerCase().replace(/\.exe$/i, ''), c])
        );
        const urls = (ws.urls || []).map(u => ({
            kind: 'url',
            data: u,
            openTab: u.url ? openTabsByHostname.get(getHostname(u.url)) || null : null,
        }));
        const apps = (ws.apps || []).map(app => ({
            kind: 'app',
            data: app,
            runningApp: (app.appType !== 'folder' && app.appType !== 'file')
                ? runningAppsByName.get((app.name || '').toLowerCase().replace(/\.exe$/i, '')) || null
                : null,
        }));
        return [...urls, ...apps];
    }, [workspaces, expandedWorkspaceId, contextItems, sections.workspaces]);

    // /edit-workspace's existing items (urls, apps, todos, then notes) — its
    // own list rather than wsNavItems above, since editWorkspace.workspace
    // isn't necessarily the idle-selected workspace (expandedWorkspaceId).
    // Everything (browsing, adding, editing) goes through this one list and
    // the single search box — no separate add-fields to tab between.
    // The open workspace's project .cooldesk items (links, linked projects,
    // folders, files) — same resolution as the workspace cards and dock (see
    // useCooldeskItems). Null workspace outside /edit-workspace → no fetch.
    const cd = useCooldeskItems(editWorkspace.workspace);

    const editWorkspaceItems = useMemo(() => {
        const ws = editWorkspace.workspace;
        if (!ws) return [];
        const urls = (ws.urls || []).map(u => ({ kind: 'url', name: u.title || u.url, url: u.url }));
        const apps = (ws.apps || []).map(a => ({ kind: 'app', name: a.name, path: a.path, appType: a.appType }));
        // `_cd`: read-only (committed in the repo) — the panel shows no remove ×.
        const cdItems = [
            ...cd.cdLinks.map(l => ({ kind: 'url', name: l.title, url: l.url, _cd: true })),
            ...cd.cdProjects
                .filter(p => p.exists && p.path)
                .map(p => ({ kind: 'app', name: p.name, path: p.path, appType: 'folder', _cd: true })),
            ...[...cd.cdFolders, ...cd.cdFiles]
                .map(a => ({ kind: 'app', name: a.name, path: a.path, appType: a.appType, _cd: true })),
        ];
        const todos = editWorkspace.todos.map(t => ({ kind: 'todo', name: t.text, id: t.id, done: t.done }));
        const notes = editWorkspace.notes.map(n => ({
            kind: 'note', id: n.id,
            name: n.title || editWorkspace.stripHtml(n.text).slice(0, 40) || 'Untitled',
        }));
        // /todo and /notes show just that list (and ↑↓ walks just that), in
        // the panel's order — open todos, then done ones.
        if (editWorkspace.focus === 'todo') {
            return orderedTodos(editWorkspace.todos).map(t => ({ kind: 'todo', name: t.text, id: t.id, done: t.done }));
        }
        if (editWorkspace.focus === 'notes') return notes;
        return [...urls, ...apps, ...cdItems, ...todos, ...notes];
    }, [editWorkspace.workspace, editWorkspace.todos, editWorkspace.notes, editWorkspace.stripHtml, editWorkspace.focus,
        cd.cdLinks, cd.cdProjects, cd.cdFolders, cd.cdFiles]);

    const openExistingWorkspaceItem = useCallback((item) => {
        if (!item) return;
        if (item.kind === 'url') {
            if (window.electronAPI?.openExternal) window.electronAPI.openExternal(item.url);
            else window.open(item.url, '_blank');
            return;
        }
        const type = (item.appType || '').toLowerCase();
        if (WS_EDITORS.includes(type) && window.electronAPI?.launchAppWithArgs) {
            window.electronAPI.launchAppWithArgs(type === 'vscode' ? 'code' : type, [item.path]);
        } else if (item.appType === 'folder' && window.electronAPI?.openFolder) {
            window.electronAPI.openFolder(item.path);
        } else if (window.electronAPI?.launchApp) {
            window.electronAPI.launchApp(item.path);
        }
    }, []);

    // ── Finder view (Settings › Spotlight › "Finder view") ──────────────
    // The overlay window only: a sidebar of places beside the usual search.
    // 'recent' shows the regular idle view; a workspace, Servers or Clipboard
    // shows its own screen while the search box is empty and no /mode is on.
    // Shell and Notes are the existing /shell and /notes modes.
    const finderEnabled = useFinderViewEnabled();
    const finderOn = finderEnabled && !isEmbedded && isDesktopApp;
    const [finderSection, setFinderSection] = useState('recent');
    const finderServers = useLocalServers(finderOn && (finderSection === 'servers' || finderSection.startsWith('ws:')));
    const finderSidebarActive = commandMode === 'shell' ? 'shell'
        : (commandMode === 'edit-workspace' && editWorkspace.focus) ? 'notes'
        : (finderSection === 'shell' || finderSection === 'notes') ? 'recent'
        : finderSection;
    const finderWorkspaceIndex = finderSection.startsWith('ws:')
        ? workspaces.findIndex(w => wsSection(w.id) === finderSection) : -1;
    const finderWorkspace = finderWorkspaceIndex >= 0 ? workspaces[finderWorkspaceIndex] : null;
    const finderPlaces = useUserPlaces(finderOn);
    const finderPlace = finderSection.startsWith('place:')
        ? finderPlaces.find(p => placeSection(p.path) === finderSection) || null : null;
    const finderScreenOpen = finderOn && !commandMode && !query.trim()
        && (finderSection === 'recent' || finderSection === 'pinned' || finderSection === 'servers' || finderSection === 'clipboard' || finderSection === 'settings' || !!finderWorkspace || !!finderPlace);
    const selectFinderSection = useCallback((id) => {
        if (id === 'shell') { setFinderSection('shell'); enterShellMode(''); return; }
        if (id === 'notes') { setFinderSection('notes'); openFocusedList('notes', ''); return; }
        setFinderSection(id);
        if (commandMode) setCommandMode(null);
        setQuery('');
        setSelectedIndex(-1);
        setSelectedPinIndex(-1);
    }, [commandMode, enterShellMode, openFocusedList]);
    const finderOpenUrl = useCallback((url) => {
        if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url);
        else window.open(url, '_blank', 'noopener');
    }, []);
    const finderOpenProject = useCallback((p) => {
        openExistingWorkspaceItem(p.editor || p.folder);
    }, [openExistingWorkspaceItem]);
    const finderRunCommand = useCallback((c) => {
        setFinderSection('shell');
        newShell(c.run, c.cwd);
    }, [newShell]);
    const finderOpenServer = useCallback((s) => finderOpenUrl(`http://localhost:${s.port}`), [finderOpenUrl]);
    const finderReveal = useCallback((path) => { window.electronAPI?.openFolder?.(path); }, []);

    // Handle Keyboard Navigation
    const handleKeyDown = (e) => {
        // A Finder screen covers the idle list: the arrows and Enter must not
        // walk or open that hidden list. ↓ / Tab step into the screen's rows
        // (Enter there picks the row you're on); typing still searches.
        if (finderScreenOpen && ['ArrowDown', 'ArrowUp', 'Tab', 'Enter'].includes(e.key)) {
            e.preventDefault();
            if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
                containerRef.current?.querySelector('.fv-screen .fv-row')?.focus();
            }
            return;
        }
        // /help: Esc leaves; anything typed leaves help for it (see the
        // detection effect), so other keys need nothing here.
        if (commandMode === 'help' && !query) {
            if (e.key === 'Escape') {
                e.preventDefault();
                leaveMode();
            }
            return;
        }

        // /shell: the box is the shell's command line. Enter types it into the
        // shell; Esc on an empty line leaves the mode (the shell keeps running).
        if (commandMode === 'shell') {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (query.trim()) {
                    if (activeShellId) sendToShell(query);
                    else newShell(query);
                    setQuery('');
                }
            } else if (e.key === 'Escape' && !query) {
                e.preventDefault();
                e.stopPropagation();
                exitShellMode();
            }
            return;
        }

        if (commandMode === 'edit-workspace') {
            handleEditWorkspaceKeydown(e, {
                query, editWorkspace, editWorkspaceItems, selectedIndex, setSelectedIndex,
                openExistingWorkspaceItem, flatRows, setQuery, showFeedback,
            });
            return;
        }

        if (commandMode === 'new-workspace') {
            handleNewWorkspaceKeydown(e, { query, selectedIndex, setSelectedIndex, flatRows, newWorkspace, showFeedback, setQuery });
            return;
        }

        if (commandMode === 'agent') {
            handleAgentKeydown(e, {
                aiCli, applyProposal, selectedIndex, setSelectedIndex, flatRows,
                attachToAgentContext, query, runRenameWorkspace, setQuery, runAgent,
                exitAgentMode, expandPath, collapsePath,
            });
            return;
        }

        // Handle command modes first
        if (commandMode === 'ai') {
            handleAiChatKeydown(e, { query, sendAiMessage, setQuery, setCommandMode, setAiMessages });
            return;
        }

        if (commandMode === 'model') {
            handleModelPickerKeydown(e, {
                query, availableModels, selectedIndex, setSelectedIndex,
                handleModelSelect, handleClose, setCommandMode, setQuery,
            });
            return;
        }

        // Backspace in an empty box removes the scope pill, like a tag input.
        if (e.key === 'Backspace' && scopeKey && !query) {
            e.preventDefault();
            setScopeKey(null);
            return;
        }

        const isSearching = !!scopedQuery.trim();

        // Build complete navigable list depending on state.
        // Visual order (idle): Apps → Tabs → Pinned → Workspace items.
        // While searching: only Results (the expandable folder tree).
        const totalContext = isSearching ? 0 : contextGroups.visibleList.length;
        const totalPins = isSearching ? 0 : visiblePins.length;
        // Empty workspace (or "None") still gets one slot — the selector itself —
        // so the section stays reachable and ←/→ can switch workspaces from it.
        const wsSelectorOnly = sections.workspaces && !isSearching && wsNavItems.length === 0 && workspaces.length > 0;
        const totalWs = isSearching ? 0 : (wsSelectorOnly ? 1 : wsNavItems.length);
        // "+N more results" is a real navigable row (mirrors the expand-apps/
        // expand-tabs chips above) — without it, arrow-key nav dead-ends at
        // row 10 and the rest of the results are only reachable by clicking.
        const hasMoreResultsRow = !showAllResults && results.length > 10;
        // results section: the (expandable) folder tree [+ show-more row] + web suggestions
        const webRowsStart = flatRows.length + (hasMoreResultsRow ? 1 : 0);
        const totalResults = webRowsStart + webRows.length;
        const totalItems = totalContext + totalPins + totalWs + totalResults;

        // selectedPinIndex encodes idle-mode selection:
        //   [0, pins)                 → pinned item
        //   [pins, pins+context)      → context chip (visible apps then tabs)
        //   [pins+context, …+ws)      → workspace entry
        // selectedIndex indexes flatRows while searching.
        let currentIndex = -1;
        if (!isSearching && selectedPinIndex >= 0) {
            if (selectedPinIndex < visiblePins.length) {
                currentIndex = totalContext + selectedPinIndex;
            } else if (selectedPinIndex < visiblePins.length + totalContext) {
                currentIndex = selectedPinIndex - visiblePins.length;
            } else {
                currentIndex = totalContext + totalPins + (selectedPinIndex - visiblePins.length - totalContext);
            }
        } else if (isSearching && selectedIndex >= 0) {
            currentIndex = selectedIndex;
        }

        // Map a visual index back onto the two selection states (wraps around).
        const selectVisualIndex = (idx) => {
            if (totalItems === 0) return;
            const i = ((idx % totalItems) + totalItems) % totalItems;
            if (!isSearching) {
                if (i < totalContext) {
                    setSelectedPinIndex(visiblePins.length + i);
                } else if (i < totalContext + totalPins) {
                    setSelectedPinIndex(i - totalContext);
                } else {
                    setSelectedPinIndex(visiblePins.length + totalContext + (i - totalContext - totalPins));
                }
                setSelectedIndex(-1);
                return;
            }
            setSelectedPinIndex(-1);
            setSelectedIndex(i);
        };

        // Tab / Shift+Tab → jump between sections (Apps → Tabs → Pinned → Workspace).
        // Swallowed while searching too, so focus never escapes the input.
        if (e.key === 'Tab') {
            e.preventDefault();
            if (!isSearching) {
                const sections = [
                    { start: 0, len: contextGroups.appsBlockLen },
                    { start: contextGroups.appsBlockLen, len: contextGroups.tabsBlockLen },
                    { start: contextGroups.appsBlockLen + contextGroups.tabsBlockLen, len: contextGroups.shellsBlockLen },
                    { start: totalContext, len: totalPins },
                    { start: totalContext + totalPins, len: totalWs },
                ].filter(s => s.len > 0);
                if (sections.length > 0) {
                    const cur = sections.findIndex(s => currentIndex >= s.start && currentIndex < s.start + s.len);
                    const next = cur === -1
                        ? (e.shiftKey ? sections.length - 1 : 0)
                        : (cur + (e.shiftKey ? -1 : 1) + sections.length) % sections.length;
                    selectVisualIndex(sections[next].start);
                }
            }
            return;
        }

        // Right/Left arrow while searching → expand/collapse the selected
        // folder (tree nav). In idle mode ←/→ drive the workspace selector below.
        const treeIdx = currentIndex;
        const treeRow = isSearching && currentIndex >= 0 ? flatRows[currentIndex] : null;

        if (e.key === 'ArrowRight' && treeRow && treeRow.isFolder) {
            e.preventDefault();
            if (!treeRow.isExpanded) {
                expandPath(treeRow.item); // collapsed → expand
            } else if (flatRows[treeIdx + 1]?.depth === treeRow.depth + 1) {
                setSelectedIndex(treeIdx + 1); // expanded → step into first child
            }
            return;
        }
        if (e.key === 'ArrowLeft' && treeRow) {
            e.preventDefault();
            if (treeRow.isFolder && treeRow.isExpanded) {
                collapsePath(treeRow.item.path); // expanded → collapse
            } else if (treeRow.depth > 0) {
                // step out to the parent row (nearest previous row at depth-1)
                for (let i = treeIdx - 1; i >= 0; i--) {
                    if (flatRows[i].depth === treeRow.depth - 1) { setSelectedIndex(i); break; }
                }
            }
            return;
        }

        // ←/→ in idle mode → switch the active workspace (the selector), when
        // in the workspace section or before any selection. Safe to hijack:
        // the input is empty, so there is no text caret to move.
        if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && sections.workspaces && !isSearching && workspaces.length > 1) {
            const inWsSection = currentIndex >= totalContext + totalPins && currentIndex < totalItems;
            if (inWsSection || currentIndex === -1) {
                e.preventDefault();
                const cur = workspaces.findIndex(w => w.id === expandedWorkspaceId);
                const next = cur === -1
                    ? (e.key === 'ArrowRight' ? 0 : workspaces.length - 1) // from "None"
                    : (cur + (e.key === 'ArrowRight' ? 1 : -1) + workspaces.length) % workspaces.length;
                setExpandedWorkspaceId(workspaces[next].id);
                // Land on the new workspace's first entry so ↑↓/Enter continue from there
                if (inWsSection) setSelectedPinIndex(visiblePins.length + totalContext);
                return;
            }
        }

        // Navigation handlers — follow visual order: Apps → Tabs → Pins → Workspace → Results
        if (e.key === 'ArrowDown' && totalItems > 0) {
            e.preventDefault();
            selectVisualIndex(currentIndex + 1); // -1 → first item; wraps at the end
        } else if (e.key === 'ArrowUp' && totalItems > 0) {
            e.preventDefault();
            selectVisualIndex(currentIndex === -1 ? totalItems - 1 : currentIndex - 1);
        } else if (e.key === 'Enter' && !commandMode && /^\/(todo|note)$/i.test(query.trim())) {
            // Bare "/todo" or "/note" (the long forms open as they're typed).
            e.preventDefault();
            openFocusedList(/^\/todo/i.test(query.trim()) ? 'todo' : 'notes');
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && results[0]?.type === 'terminal-run') {
            // "> cmd" with ⌘/Ctrl: the main window's terminal tab instead of
            // a spotlight shell (one row for both — see the shellCommand block).
            e.preventDefault();
            handleSelect({ ...results[0], type: 'terminal-run-main' });
        } else if (e.key === 'Enter') {
            e.preventDefault();
            // A fully typed command runs as typed — it beats the highlighted
            // suggestion (e.g. "!go yt" with the "!go <shortcut>" row selected).
            const typed = query.trim();
            if (slash.isDirectCommand(typed)) {
                handleClose();
                slash.execute(typed);
                return;
            }
            // Exactly one action per Enter, in priority order:
            // selected item → typed URL → top result → Google search fallback
            if (currentIndex >= 0 && currentIndex < totalItems) {
                if (currentIndex < totalContext) {
                    const item = contextGroups.visibleList[currentIndex];
                    // Expand/collapse chips toggle their row instead of opening anything.
                    // Expanding keeps the index — the chip's slot becomes the first newly
                    // revealed item. Collapsing re-selects the chip at its new position.
                    if (item?.type === 'expand-apps') {
                        setShowAllApps(v => !v);
                        if (item.expanded) setSelectedPinIndex(visiblePins.length + 4);
                    } else if (item?.type === 'expand-tabs') {
                        setShowAllTabs(v => !v);
                        if (item.expanded) setSelectedPinIndex(visiblePins.length + contextGroups.appsBlockLen + 8);
                    } else {
                        handleSelect(item);
                    }
                } else if (currentIndex < totalContext + totalPins) {
                    handleSelect(visiblePins[currentIndex - totalContext]);
                } else if (currentIndex < totalContext + totalPins + totalWs) {
                    if (wsSelectorOnly) {
                        // Slot is the selector itself — Enter toggles the picker menu
                        setWsDropdownOpen(v => !v);
                    } else {
                        handleWorkspaceItemSelect(wsNavItems[currentIndex - totalContext - totalPins]);
                    }
                } else {
                    const resultIndex = currentIndex - totalContext - totalPins - totalWs;
                    // The show-more row sits one slot past the last real row —
                    // Enter on it reveals the rest, same as clicking it.
                    if (hasMoreResultsRow && resultIndex === flatRows.length) {
                        setShowAllResults(true);
                    } else if (resultIndex >= webRowsStart) {
                        handleSelect(webRows[resultIndex - webRowsStart]);
                    } else {
                        handleSelect(flatRows[resultIndex]?.item);
                    }
                }
            } else if (query.startsWith('http')) {
                handleSelect({ url: query, type: 'url' });
            } else if (flatRows.length > 0 && !['agent-suggest', 'websearch-suggest'].includes(flatRows[0].item?.type)) {
                // "Ask the agent"/"Search the web" never auto-fire off an
                // unselected bare Enter (see setSelectedIndex above) — only a
                // deliberate arrow-to-it-and-Enter or a click.
                handleSelect(flatRows[0].item);
            } else if (scopedQuery.trim() && !addTarget) {
                // No results — search the web instead (without any /u /a /f prefix;
                // a bare prefix with no term does nothing). Suppressed in add
                // mode: Enter there means "file the thing I picked", and
                // launching a browser tab is the opposite of that.
                const { scope: qScope, term: qTerm } = parseScopedQuery(scopedQuery.trim());
                const webQuery = qScope ? qTerm : scopedQuery.trim();
                if (webQuery) {
                    searchInBrowser(webQuery);
                    handleClose();
                }
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            if (wsDropdownOpen) {
                setWsDropdownOpen(false); // close the workspace picker before the spotlight
            } else {
                handleClose();
            }
        } else if (e.key === 'p' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            if (isSearching && selectedIndex >= 0) {
                // selectedIndex can point at the "+N more results" row (see
                // hasMoreResultsRow), which has no `flatRows` entry — nothing
                // to pin there.
                const item = flatRows[selectedIndex]?.item;
                if (item) togglePin(item);
            }
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && !isSearching && currentIndex >= totalContext && currentIndex < totalContext + totalPins) {
            e.preventDefault();
            const pinIndex = currentIndex - totalContext;
            removePin(pinIndex);
            // Adjust selection after removal
            const maxPinIndex = totalPins - 2; // -1 for removed, -1 for 0-index
            if (maxPinIndex >= 0) setSelectedPinIndex(Math.min(pinIndex, maxPinIndex));
            else setSelectedPinIndex(-1);
        }
    };

    // Handle Keyboard Navigation for Buttons (redirect arrows to main list)
    const handleButtonKeyDown = (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            inputRef.current?.focus();
            handleKeyDown(e);
        }
    };

    const handleSelect = async (item) => {
        if (!item) return;

        // Add mode: a result is something to file into the target workspace,
        // not something to launch. Commands are exempt — they aren't items.
        // The panel deliberately stays open and the query clears, because
        // filling a workspace means adding several things in a row.
        if (addTarget && onAddItem && item.type !== 'command') {
            const mapped = resultToWorkspaceItem(item);
            if (!mapped) {
                showFeedback(`"${item.title || item.name || 'That'}" can't be added to a workspace`, 'error');
                return;
            }
            try {
                await onAddItem(addTarget, mapped);
                showFeedback(`Added to ${addTarget.name}`, 'success');
            } catch (e) {
                console.error('[Spotlight] Failed to add item to workspace:', e);
                showFeedback('Could not add that — see console', 'error');
                return;
            }
            setQuery('');
            setResults([]);
            setSelectedIndex(-1);
            inputRef.current?.focus();
            return;
        }

        // Command palette rows: templates insert their prefix into the input,
        // complete commands execute via the slash hook.
        if (item.type === 'command') {
            if (item.insert != null) {
                setQuery(item.insert);
                inputRef.current?.focus();
                return;
            }
            handleClose();
            slash.execute(item.command);
            return;
        }

        // A /shell session (idle Shells row, or a search match): reopen it.
        if (item.type === 'shell-session') {
            openShell(item.shellId || item.id);
            return;
        }

        // "> cmd": run it in the spotlight's own shell (/shell)…
        if (item.type === 'terminal-run') {
            enterShellMode(item.command);
            return;
        }
        // …or hand it to the main window's terminal.
        if (item.type === 'terminal-run-main') {
            handleClose();
            runFromSpotlight(item.command).catch((e) => {
                console.error('[Spotlight] Run in terminal failed:', e);
            });
            return;
        }

        // Workspace rows navigate the host's workspace view when it has one
        if (item.type === 'workspace' && onWorkspaceNavigate) {
            recordFeature('workspace_opened');
            handleClose();
            onWorkspaceNavigate(item.title || item.name);
            return;
        }

        // Picking one of several ambiguous-prefix workspace matches (see the
        // debounce effect above) opens it in /edit-workspace directly.
        if (item.type === 'workspace-edit') {
            editWorkspace.enter(item.workspace);
            setSelectedIndex(-1);
            return;
        }

        // The "no strong matches, ask the agent" fallback row: switch straight
        // into agent mode and send the original query as the request — no
        // panel close (agent mode's transcript view takes over instead, same
        // as typing "/agent <query>" and hitting Enter). The /edit-workspace
        // variant is the same run aimed at that workspace (see
        // runAgentFromWorkspace).
        if (item.type === 'agent-suggest' && item.forNewWorkspace) {
            newWorkspace.askAiForLinks(item.query);
            setQuery('');
            return;
        }
        if (item.type === 'agent-suggest') {
            setCommandMode('agent');
            setQuery('');
            if (item.needsBrowsingData) {
                runAgentFromWorkspace(item.query, item.originWorkspace);
            } else {
                runAgent(item.query);
            }
            return;
        }

        // The "search the web" fallback row: open it in the user's own
        // browser via its default search engine, same as hitting Enter on an
        // empty results list (see handleKeyDown) — just a visible option for it.
        if (item.type === 'websearch-suggest') {
            searchInBrowser(item.query);
            handleClose();
            return;
        }

        // In /agent mode, clicking a result attaches it as context instead of
        // opening it — same reasoning as the Enter handler above.
        if (commandMode === 'agent') {
            attachToAgentContext(item);
            return;
        }

        // /new-workspace's folder step: clicking attaches too — a folder/
        // file/app or a url (tab/history/bookmark) alike, see resultToWorkspaceItem.js.
        if (commandMode === 'new-workspace' && newWorkspace.step === 'folders') {
            const mapped = resultToWorkspaceItem(item);
            if (mapped) {
                newWorkspace.addItem(mapped);
            } else {
                showFeedback("That can't be added to a workspace", 'error');
            }
            return;
        }

        // /edit-workspace: clicking a result adds it as an item too.
        if (commandMode === 'edit-workspace') {
            const mapped = resultToWorkspaceItem(item);
            if (mapped) {
                editWorkspace.addItem(mapped);
            } else {
                showFeedback("That can't be added to a workspace", 'error');
            }
            return;
        }

        // Close immediately for snappy feel
        handleClose();

        // Record feedback for RAG (fire-and-forget, non-blocking). The query is
        // included so the backend learns keyword→URL associations for ranking —
        // strip any /u /a /f scope prefix so it learns the bare keyword.
        recordSearchSelection(item, resultsDisplayedAtRef.current, parseScopedQuery(scopedQuery.trim()).term).catch(() => { });

        // Anonymous usage counters: which kind of result, never which one.
        recordFeature('result_opened');
        recordFeature(
            item.type === 'tab' ? 'open_tab'
                : item.type === 'app' ? 'open_app'
                    : (item.type === 'file' || item.type === 'folder') ? 'open_file'
                        : item.url ? 'open_url' : null,
        );

        // A history row, bookmark or saved link whose page is already open in
        // a browser tab switches to that tab (via the jump below) instead of
        // opening a duplicate — only tab rows used to jump, so picking any
        // other row for the page you're on always opened a new tab.
        if (item.type !== 'tab' && item.url) {
            const openTab = findOpenTab(item.url);
            if (openTab) item = { ...item, ...openTab };
        }

        // For tabs, switch to the existing tab instead of opening new
        if (item.type === 'tab') {
            try {
                const tabId = item.tabId || item.id;
                if (tabId) {
                    // One payload for both transports. In the desktop window
                    // `chrome` is the polyfill (chromePolyfill.js) that forwards to
                    // the Tauri shim, so the chrome branch — not the electronAPI one
                    // — is what runs there. Building the message twice meant the
                    // desktop path silently dropped _deviceId, and a jump with no
                    // deviceId stops being routed to one browser instance: the tab id
                    // is no longer authoritative, so every Chromium browser has to
                    // re-prove it by exact url and the jump lands nowhere.
                    const jumpMsg = {
                        type: 'JUMP_TO_TAB',
                        tabId,
                        windowId: item.windowId || item.window_id,
                        url: item.url,
                        _deviceId: item._deviceId,
                        browser: item.browser,
                    };
                    // Fire-and-forget — spotlight is already closing
                    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
                        chrome.runtime.sendMessage(jumpMsg);
                    } else if (window.electronAPI?.sendMessage) {
                        window.electronAPI.sendMessage(jumpMsg);
                    }
                    return;
                }

                // No tabId — open URL in browser as fallback
                if (item.url) {
                    if (window.electronAPI?.openExternal) {
                        window.electronAPI.openExternal(item.url);
                    } else {
                        window.open(item.url, '_blank');
                    }
                    return;
                }
            } catch (e) {
                console.warn('[Spotlight] Failed to switch to tab:', e);
            }
        }

        // Windows Settings page — launch via the ms-settings: URI (ShellExecute).
        if (item.type === 'setting') {
            try {
                if (window.electronAPI?.openExternal) {
                    await window.electronAPI.openExternal(item.uri);
                } else {
                    console.warn('[Spotlight] openExternal not available for settings');
                }
            } catch (e) {
                console.error('[Spotlight] Failed to open Windows setting:', e);
            }
            return;
        }

        // Control Panel applet / system tool. Items with args (e.g. `control
        // /name …`) need the spawn-with-args path; single tokens (.msc/.cpl/exe)
        // open via ShellExecute, exactly like typing them into Run.
        if (item.type === 'tool') {
            try {
                if (item.args?.length && window.electronAPI?.launchAppWithArgs) {
                    await window.electronAPI.launchAppWithArgs(item.exec, item.args);
                } else if (window.electronAPI?.launchApp) {
                    await window.electronAPI.launchApp(item.exec);
                } else {
                    console.warn('[Spotlight] launchApp not available for tools');
                }
            } catch (e) {
                console.error('[Spotlight] Failed to launch Windows tool:', e);
            }
            return;
        }

        // Handle files natively using OS default viewer
        if (item.type === 'folder') {
            try {
                if (window.electronAPI?.openFolder) {
                    await window.electronAPI.openFolder(item.path);
                } else if (window.electronAPI?.launchApp) {
                    await window.electronAPI.launchApp(item.path);
                } else {
                    console.warn('[Spotlight] openFolder not available for folders');
                }
            } catch (e) {
                console.error('[Spotlight] Failed to open folder:', e);
            }
            return;
        }

        if (item.type === 'file') {
            try {
                if (window.electronAPI?.launchApp) {
                    await window.electronAPI.launchApp(item.path);
                } else {
                    console.warn('[Spotlight] launchApp not available for files');
                }
            } catch (e) {
                console.error('[Spotlight] Failed to open file:', e);
            }
            return;
        }

        // For apps, focus running app or launch installed app
        // One of CoolDesk's own windows: bring that window forward.
        if (item.type === 'app' && isMainWindowItem(item)) {
            openMainWindow(item);
            return;
        }

        if (item.type === 'app') {
            console.log('[Spotlight] App selected:', item.name, 'isRunning:', item.isRunning, 'pid:', item.pid, 'path:', item.path, 'electronAPI:', !!window.electronAPI);

            try {
                // Track app usage for recommendations
                trackAppUsage(item.name);

                // Check if electronAPI is available
                if (!window.electronAPI) {
                    console.warn('[Spotlight] electronAPI not available - cannot launch/focus apps');
                    return;
                }

                // Tab entry (Windows Terminal / File Explorer): focus the
                // specific tab via UIA, not just the host window.
                if (item.tabIndex != null && item.hwnd && window.electronAPI.focusAppTab) {
                    console.log('[Spotlight] Focusing tab:', item.title, 'hwnd:', item.hwnd, 'index:', item.tabIndex);
                    await window.electronAPI.focusAppTab(item.hwnd, item.tabIndex, item.title);
                    return;
                }

                // Check if app is running (use PID from search result if available)
                if (item.isRunning && item.pid) {
                    // App is running - focus specific window by HWND if available, else by PID
                    console.log('[Spotlight] Focusing running app:', item.name, 'PID:', item.pid, 'HWND:', item.hwnd);
                    if (window.electronAPI.focusApp) {
                        await window.electronAPI.focusApp(item.pid, item.name, item.hwnd, item.path);
                    } else {
                        console.warn('[Spotlight] focusApp not available');
                    }
                    return;
                }

                // For pinned apps without PID, we need to find the current running instance
                // because the stored PID might be stale (use cached service)
                if (!item.pid) {
                    const { runningApps } = await runningAppsService.getApps();
                    if (runningApps?.length > 0) {
                        const runningInstance = runningApps.find(app =>
                            app.name?.toLowerCase() === item.name?.toLowerCase()
                        );

                        if (runningInstance && runningInstance.pid) {
                            // App is running - focus it
                            console.log('[Spotlight] Found running instance via lookup:', runningInstance.name, 'PID:', runningInstance.pid);
                            if (window.electronAPI.focusApp) {
                                await window.electronAPI.focusApp(runningInstance.pid, runningInstance.name, runningInstance.hwnd, runningInstance.path);
                            }
                            return;
                        }
                    }
                }

                // App is not running - launch it
                let launchPath = item.path;

                // Windows Terminal is often a Store/MSIX app. Its scanned path may not
                // be directly launchable, but the `wt` command alias is.
                if (isWindowsTerminalApp(item) && window.electronAPI?.launchAppWithArgs) {
                    console.log('[Spotlight] Launching Windows Terminal via wt command');
                    await window.electronAPI.launchAppWithArgs('wt', []);
                    return;
                }

                // If no path, try to find it from installed apps
                if (!launchPath) {
                    console.log('[Spotlight] No path in item, searching installed apps for:', item.name);
                    const { installedApps } = await runningAppsService.getApps();
                    if (installedApps?.length > 0) {
                        const foundApp = installedApps.find(app =>
                            app.name?.toLowerCase() === item.name?.toLowerCase()
                        );
                        if (foundApp?.path) {
                            launchPath = foundApp.path;
                            console.log('[Spotlight] Found path from installed apps:', launchPath);
                        }
                    }
                }

                if (launchPath) {
                    if (window.electronAPI.launchApp) {
                        console.log('[Spotlight] Launching app:', item.name, 'path:', launchPath);
                        await window.electronAPI.launchApp(launchPath);
                    } else {
                        console.warn('[Spotlight] launchApp not available');
                    }
                } else {
                    console.warn('[Spotlight] No path available for app:', item.name);
                }
            } catch (e) {
                console.warn('[Spotlight] App action failed:', e);
                // Fallback: if focus failed, try launching (which usually focuses it anyway)
                if (item.path && window.electronAPI?.launchApp) {
                    try {
                        console.log('[Spotlight] Falling back to launchApp:', item.path);
                        await window.electronAPI.launchApp(item.path);
                    } catch (launchErr) {
                        console.warn('[Spotlight] Launch fallback failed:', launchErr);
                    }
                }
            }
            return;
        }

        // Default: open URL
        if (item.url) {
            if (window.electronAPI?.openExternal) {
                window.electronAPI.openExternal(item.url);
            } else {
                window.open(item.url, '_blank');
            }
        } else if (item.type === 'command') {
            // Handle commands if any
            console.log('Command executed:', item);
        }
    };

    // Open a workspace entry (url or app chip) — shared by click and Enter so
    // keyboard selection behaves exactly like clicking the chip.
    const handleWorkspaceItemSelect = (entry) => {
        if (!entry) return;

        // Add mode has to be checked here too, not just in handleSelect: this
        // handler launches and opens on its own for anything that isn't
        // already running, so without this a click in add mode opened the item
        // instead of filing it — and the branches that *do* delegate to
        // handleSelect added it, making the two halves disagree.
        if (addTarget && onAddItem) {
            handleSelect(entry.kind === 'url'
                ? { type: 'url', url: entry.data.url, title: entry.data.title, favicon: entry.data.favicon }
                : { type: entry.data.appType || 'app', name: entry.data.name, path: entry.data.path, icon: entry.data.icon });
            return;
        }

        if (entry.kind === 'url') {
            if (entry.openTab) { handleSelect(entry.openTab); return; }
            if (window.electronAPI?.openExternal) {
                window.electronAPI.openExternal(entry.data.url);
            } else {
                window.open(entry.data.url, '_blank');
            }
            handleClose();
            return;
        }
        const app = entry.data;
        if (entry.runningApp) { handleSelect(entry.runningApp); return; }
        const type = (app.appType || '').toLowerCase();
        if (WS_EDITORS.includes(type) && window.electronAPI?.launchAppWithArgs) {
            window.electronAPI.launchAppWithArgs(type === 'vscode' ? 'code' : type, [app.path]);
        } else if (app.appType === 'folder' && window.electronAPI?.openFolder) {
            window.electronAPI.openFolder(app.path);
        } else if (window.electronAPI?.launchApp) {
            window.electronAPI.launchApp(app.path);
        }
        handleClose();
    };

    // Close a running app or browser tab directly from its context pill.
    // Keeps the spotlight open (unlike handleSelect) so the user can close several.
    const handleContextClose = useCallback(async (item, e) => {
        if (e) e.stopPropagation();
        if (!item) return;

        // Optimistically drop the pill for instant feedback; re-sync shortly after
        setContextItems(prev => prev.filter(it => it !== item));

        try {
            if (item.type === 'tab') {
                const tabId = item.tabId || item.id;
                // Tombstone so reloads don't flicker the pill back before the close lands
                closedTabs.tombstone(item);
                const closeMsg = {
                    type: 'CLOSE_TAB',
                    tabId,
                    url: item.url,
                    _deviceId: item._deviceId,
                    browser: item.browser,
                };
                // Mirror handleSelect/JUMP_TO_TAB: in the desktop window `chrome` is a
                // polyfill that forwards to the Tauri shim; in the real extension it
                // reaches background.js. Both handle CLOSE_TAB.
                if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
                    chrome.runtime.sendMessage(closeMsg);
                } else if (window.electronAPI?.sendMessage) {
                    window.electronAPI.sendMessage(closeMsg);
                }
            } else if (item.type === 'app' && isMainWindowItem(item)) {
                // × on a CoolDesk window: main hides to the tray, an extra closes.
                await hideMainWindow(item);
            } else if (item.type === 'app') {
                // Only running apps can be closed; need a pid (or hwnd) to target them
                if (item.isRunning && (item.pid || item.hwnd) && window.electronAPI?.closeApp) {
                    // Tombstone by pid: a graceful quit (AppleScript "quit" /
                    // WM_CLOSE) returns as soon as the request is *sent*, not
                    // once the app has actually exited, so a reload before it
                    // finishes would otherwise see the pid still running and
                    // put the pill right back. This keeps it hidden until the
                    // pid genuinely disappears — see loadContextItems.
                    if (item.pid) closedApps.tombstone(item);
                    await window.electronAPI.closeApp(item.pid || 0, item.hwnd);
                    trackAppUsage(item.name);
                }
            }
        } catch (err) {
            console.warn('[Spotlight] Failed to close item:', err);
        }

        // Reconcile with real state once the OS/tab list has updated.
        setTimeout(() => loadContextItems(), 500);
    }, [loadContextItems, closedApps, closedTabs]);

    const handleClose = useCallback(() => {
        setQuery('');
        setScopeKey(null);
        setResults([]);
        setExpandedPaths(new Set());
        setTreeChildren({});
        if (isEmbedded) {
            // Inline surface: collapse the dropdown, never hide any window
            setPanelOpen(false);
            inputRef.current?.blur();
            return;
        }
        if (window.electronAPI && window.electronAPI.sendMessage) {
            window.electronAPI.sendMessage({ type: 'SPOTLIGHT_HIDE' });
        }
    }, [isEmbedded]);

    // Load the picked model, then close shortly after so the "✓ Currently
    // loaded" state is visible for a beat instead of vanishing instantly.
    // Only on success — a failed load should leave the picker open so the
    // error/disabled state stays visible.
    const handleModelSelect = useCallback(async (modelName) => {
        const ok = await loadModel(modelName);
        if (ok) setTimeout(() => handleClose(), 500);
    }, [loadModel, handleClose]);

    // Leave whatever mode the box is in — /shell, /agent, /todo · /notes,
    // /new-workspace, edit workspace, /ai, /model — the way its own chip ×
    // does (shells keep running). Shared by Esc and the box's × button.
    const leaveMode = useCallback(() => {
        if (commandMode === 'shell') exitShellMode();
        else if (commandMode === 'agent') exitAgentMode();
        else if (commandMode === 'new-workspace') newWorkspace.exit();
        else if (commandMode === 'edit-workspace') editWorkspace.exit();
        else { setCommandMode(null); setQuery(''); setAiMessages([]); }
        requestAnimationFrame(() => inputRef.current?.focus());
    }, [commandMode, exitShellMode, exitAgentMode, newWorkspace, editWorkspace]);

    // Handle Escape key to close (workspace picker first, then add mode, then
    // the spotlight). Add mode outranks closing: Escape should put the search
    // back to being a search, not dismiss it and leave the mode armed.
    // Window-level, not the input's own onKeyDown, so this also catches Esc
    // while focus is inside the Tiptap note editor (a separate element) —
    // without the priority check here it would close the whole spotlight
    // instead of just the note.
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                // Already handled by the box's own key handler (each mode's
                // Esc calls preventDefault) — closing the spotlight on top of
                // that is what made Esc in /todo, /agent… shut everything.
                if (e.defaultPrevented) return;
                // /notes keeps the note beside the list: Esc in its editor
                // goes back to the box.
                if (commandMode === 'edit-workspace' && editWorkspace.focus && document.activeElement !== inputRef.current) inputRef.current?.focus();
                else if (commandMode === 'edit-workspace' && editWorkspace.activeNoteId) editWorkspace.closeNote();
                else if (wsDropdownOpen) setWsDropdownOpen(false);
                else if (addTarget && onExitAddMode) onExitAddMode();
                // Focus outside the box (a button in a mode's panel): leave
                // the mode, don't close the spotlight.
                else if (commandMode) leaveMode();
                else if (!isEmbedded || panelOpen) handleClose();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handleClose, wsDropdownOpen, isEmbedded, panelOpen, addTarget, onExitAddMode, commandMode, editWorkspace, leaveMode]);

    // Embedded: '/' anywhere on the page focuses the search (like the old header search)
    useEffect(() => {
        if (!isEmbedded) return;
        const handleGlobalKeys = (e) => {
            if (e.key === '/' &&
                document.activeElement.tagName !== 'INPUT' &&
                document.activeElement.tagName !== 'TEXTAREA' &&
                !document.activeElement.isContentEditable) {
                e.preventDefault();
                inputRef.current?.focus();
            }
        };
        window.addEventListener('keydown', handleGlobalKeys);
        return () => window.removeEventListener('keydown', handleGlobalKeys);
    }, [isEmbedded]);

    // Close on click outside (embedded: only while the dropdown is open).
    // A command mode holds the panel open: /agent runs for tens of seconds and
    // carries a transcript, so a stray click anywhere else used to throw away a
    // conversation mid-answer. The chip's × and Esc are the ways out.
    // The × at the end of the box. In a mode (/shell, /todo, /notes, /agent…)
    // it only clears what's typed — and isn't shown when there's nothing to
    // clear; leaving the mode is the mode chip's ×, so this one never folds a
    // panel away or closes the spotlight mid-task. Outside a mode: clear the
    // text first, then close.
    const handleCloseButton = () => {
        if (commandMode) {
            setQuery('');
            requestAnimationFrame(() => inputRef.current?.focus());
            return;
        }
        if (query || scopeKey) {
            setQuery('');
            setScopeKey(null);
            requestAnimationFrame(() => inputRef.current?.focus());
            return;
        }
        handleClose();
    };

    const handleClickOutside = useCallback(() => {
        if (isEmbedded && !panelOpen) return;
        if (commandMode) return;
        handleClose();
    }, [isEmbedded, panelOpen, handleClose, commandMode]);
    useOnClickOutside(containerRef, handleClickOutside);

    // Format URL helper
    const formatUrl = (url) => {
        if (!url) return '';
        try {
            const u = new URL(url);
            return u.hostname.replace('www.', '') + (u.pathname !== '/' ? u.pathname : '');
        } catch { return url; }
    };

    // Badge Helper
    const getBadgeLabel = (item) => {
        if (item.type === 'tab') return 'Tab';
        if (item.type === 'workspace') return 'Space';
        if (item.type === 'history') return 'History';
        if (item.type === 'bookmark') return 'Bookmark';
        if (item.type === 'file') return 'File';
        if (item.type === 'folder') return 'Folder';
        if (item.type === 'app') return item.isRunning ? 'Running' : 'App';
        if (item.type === 'setting') return 'Setting';
        if (item.type === 'tool') return 'Tool';
        if (item.type === 'command') return item.category || 'Command';
        if (item._aiSuggested) return 'AI';
        if (item.type === 'agent-suggest') return 'Agent';
        if (item.type === 'websearch-suggest') return 'Web';
        if (item.type === 'workspace-edit') return 'Workspace';
        if (item.type === 'terminal-run' || item.type === 'shell-session') return 'Shell';
        if (item.type === 'terminal-run-main') return 'Terminal';
        if (item.type === 'todo') return item.done ? 'Done' : 'Todo';
        if (item.type === 'note') return 'Note';
        return item.category || 'Link';
    };

    // When the active workspace has no entries, the workspace nav slot is the
    // selector itself — highlight the trigger so keyboard position stays visible.
    const wsSelectorSelected = !scopedQuery.trim() && !commandMode
        && sections.workspaces && wsNavItems.length === 0 && workspaces.length > 0
        && selectedPinIndex === visiblePins.length + contextGroups.visibleList.length;

    // Hide idle header search at drawer widths. An explicit edit target
    // opens the responsive inline editor in the Sidebar.
    if (isEmbedded && isSidebarSize && !editTarget) {
        return null;
    }

    // Embedded: everything below the input renders in an anchored dropdown,
    // and only while the search is engaged.
    const bodyVisible = !isEmbedded || panelOpen;

    return (
        <div className={isEmbedded ? 'spotlight-embedded' : 'spotlight-overlay'}>
            <div className={`spotlight-container${finderOn ? ' is-finder' : ''}`} ref={containerRef}>
                {finderOn && (
                    <FinderSidebar
                        section={finderSidebarActive}
                        workspaces={workspaces}
                        places={finderPlaces}
                        onSelect={selectFinderSection}
                        onNewWorkspace={() => {
                            newWorkspace.enter();
                            setResults([]);
                            setQuery('');
                            requestAnimationFrame(() => inputRef.current?.focus());
                        }}
                        onCreateSample={async () => {
                            try {
                                const ws = await createSampleWorkspace();
                                await loadWorkspaces();
                                setFinderSection(wsSection(ws.id));
                            } catch (e) {
                                console.warn('[Finder] sample workspace failed', e);
                                setFeedback({ type: 'error', message: 'Couldn’t create the sample workspace.' });
                            }
                        }}
                    />
                )}
                <div className={finderOn ? 'fv-main' : 'spotlight-main'} style={finderOn ? undefined : { display: 'contents' }}>
                {/* Search Header */}
                <div className={`spotlight-search-box${voice.isListening ? ' listening' : ''}${addTarget ? ' add-mode' : ''}${commandMode === 'agent' ? ' agent-mode' : ''}`}>
                    {/* The agent pill below takes the prompt's place in that mode. */}
                    {commandMode !== 'agent' && !(scopeKey && !commandMode) && (finderOn ? (
                        <svg className="fv-search-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                            <circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" />
                        </svg>
                    ) : <span className="spotlight-prompt">{'>'}</span>)}
                    {/* Add-mode chip — the search looks identical in both modes,
                        so the target workspace has to be visible or a click
                        files something instead of opening it with no warning. */}
                    {addTarget && (
                        <span className="spotlight-add-badge">
                            <FontAwesomeIcon icon={faPlus} />
                            <span>{addTarget.name}</span>
                            <button
                                type="button"
                                className="spotlight-add-badge-exit"
                                onMouseDown={(e) => { e.preventDefault(); onExitAddMode?.(); }}
                                title="Stop adding (Esc)"
                                aria-label="Stop adding to workspace"
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </span>
                    )}
                    {/* Command-mode chip — same grammar as the add badge, so
                        "the box is in a mode" always looks the same. */}
                    {commandMode === 'agent' && (
                        // One soft pill in place of the prompt: "Agent", or the
                        // space it was started from. The × only shows on hover —
                        // a second always-visible × next to the panel's close
                        // button read as two ways to do the same thing.
                        <span
                            className="spotlight-add-badge spotlight-mode-badge is-agent"
                            title={agentOriginWorkspace ? `Agent · ${agentOriginWorkspace.name}` : 'Agent mode'}
                        >
                            <span>{agentOriginWorkspace ? agentOriginWorkspace.name : 'Agent'}</span>
                            <button
                                type="button"
                                className="spotlight-add-badge-exit"
                                onMouseDown={(e) => { e.preventDefault(); exitAgentMode(); }}
                                title="Leave agent mode (Esc)"
                                aria-label="Leave agent mode"
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </span>
                    )}
                    {commandMode === 'help' && (
                        <span className="spotlight-add-badge spotlight-mode-badge is-compact is-quiet" title="Help">
                            <FontAwesomeIcon icon={faCircleQuestion} />
                            <span>Help</span>
                            <button
                                type="button"
                                className="spotlight-add-badge-exit"
                                onMouseDown={(e) => { e.preventDefault(); leaveMode(); }}
                                title="Close help (Esc)"
                                aria-label="Close help"
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </span>
                    )}
                    {commandMode === 'shell' && (
                        <span className="spotlight-add-badge spotlight-mode-badge is-compact is-quiet" title="Shell — the box sends commands to it">
                            <FontAwesomeIcon icon={faTerminal} />
                            <span>Shell</span>
                            <button
                                type="button"
                                className="spotlight-add-badge-exit"
                                onMouseDown={(e) => { e.preventDefault(); exitShellMode(); }}
                                title="Leave shell mode (Esc) — it keeps running"
                                aria-label="Leave shell mode"
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </span>
                    )}
                    {commandMode === 'new-workspace' && (
                        <span className="spotlight-add-badge spotlight-mode-badge is-compact is-quiet" title="New workspace">
                            <FontAwesomeIcon icon={faPlus} />
                            <span>New</span>
                            <button
                                type="button"
                                className="spotlight-add-badge-exit"
                                onMouseDown={(e) => { e.preventDefault(); newWorkspace.exit(); }}
                                title="Cancel (Esc)"
                                aria-label="Cancel new workspace"
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </span>
                    )}
                    {commandMode === 'edit-workspace' && editWorkspace.focus && (
                        // Just the list's name — switching list or place is
                        // the strip under the box (TodoNotesPanel).
                        <span className="spotlight-add-badge spotlight-mode-badge is-compact is-quiet">
                            <FontAwesomeIcon icon={editWorkspace.focus === 'todo' ? faListCheck : faNoteSticky} />
                            <span>{editWorkspace.focus === 'todo' ? 'Todos' : 'Notes'}</span>
                            <button
                                type="button"
                                className="spotlight-add-badge-exit"
                                onMouseDown={(e) => { e.preventDefault(); editWorkspace.exit(); }}
                                title="Close (Esc)"
                                aria-label="Close"
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </span>
                    )}
                    {commandMode === 'edit-workspace' && !editWorkspace.focus && (
                        // A quiet label, not a pill: the name is the useful part.
                        <span
                            className="spotlight-add-badge spotlight-mode-badge is-compact is-quiet"
                            title={`Editing ${editWorkspace.workspace?.name || 'workspace'}`}
                        >
                            <FontAwesomeIcon icon={faPen} />
                            <span>{editWorkspace.workspace?.name || 'Edit workspace'}</span>
                            <button
                                type="button"
                                className="spotlight-add-badge-exit"
                                onMouseDown={(e) => { e.preventDefault(); editWorkspace.exit(); }}
                                title="Close (Esc)"
                                aria-label="Close edit workspace"
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </span>
                    )}
                    {scopeKey && !commandMode && (
                        <span className="spotlight-add-badge spotlight-mode-badge is-agent" title={`Searching ${SEARCH_SCOPES[scopeKey].label} only`}>
                            <span>{SEARCH_SCOPES[scopeKey].label}</span>
                            <button
                                type="button"
                                className="spotlight-add-badge-exit"
                                onMouseDown={(e) => { e.preventDefault(); setScopeKey(null); inputRef.current?.focus(); }}
                                title="Search everything (Backspace)"
                                aria-label={`Stop searching ${SEARCH_SCOPES[scopeKey].label} only`}
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </span>
                    )}
                    <input
                        ref={inputRef}
                        className="spotlight-input"
                        placeholder={commandMode === 'agent'
                            ? (aiCli.turns.length ? 'Ask a follow-up…' : 'Describe how to reorganise your workspaces…')
                            : commandMode === 'shell'
                                ? 'Type a command and press Enter'
                            : commandMode === 'help'
                                ? 'Type a command to try it, or Esc to go back'
                            : commandMode === 'new-workspace'
                                ? (newWorkspace.step === 'name'
                                    ? 'Name this workspace…'
                                    : 'Search for a folder, app, or link to add (Enter when done)…')
                                : commandMode === 'edit-workspace' && editWorkspace.focus === 'todo'
                                    ? `New todo in ${editWorkspace.workspace?.name || 'Active'}…`
                                : commandMode === 'edit-workspace' && editWorkspace.focus === 'notes'
                                    ? `New note in ${editWorkspace.workspace?.name || 'Active'}…`
                                : commandMode === 'edit-workspace'
                                    ? (placeholder || 'Search to add a link/folder, or /name, /todo, /notes…')
                                    : addTarget
                                        ? `Search to add to ${addTarget.name}…`
                                        : scopeKey
                                            ? `Search ${SEARCH_SCOPES[scopeKey].label.toLowerCase()}…`
                                            : (placeholder || (isEmbedded ? 'Search or type / for commands...'
                                                : finderOn ? 'Search apps, files, tabs and the web…' : 'Almighty Search...'))}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={handleKeyDown}
                        onFocus={() => { if (isEmbedded) setPanelOpen(true); }}
                        autoFocus={!isEmbedded}
                        spellCheck={false}
                    />
                    {commandMode === 'agent' && (
                        <AgentToolbar
                            aiCli={aiCli}
                            agentAdapterOpen={agentAdapterOpen}
                            setAgentAdapterOpen={setAgentAdapterOpen}
                            agentHistoryOpen={agentHistoryOpen}
                            setAgentHistoryOpen={setAgentHistoryOpen}
                            wsScaffoldPlan={wsScaffoldPlan}
                            runCreateWorkspace={runCreateWorkspace}
                            query={query}
                            setQuery={setQuery}
                            setAgentContext={setAgentContext}
                            inputRef={inputRef}
                            setAgentOriginWorkspace={setAgentOriginWorkspace}
                        />
                    )}
                    {loading && <div style={{ width: 16, height: 16, border: '2px solid rgba(255,255,255,0.2)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>}
                    {/* WS connection indicator — only meaningful in extension (desktop uses IPC, not WS) */}
                    {isHostSyncEnabled() && !window.electronAPI && !(window.__TAURI__ || window.__TAURI_INTERNALS__) && (
                        <div
                            title={wsConnected ? 'App sync connected — tabs are live' : 'App sync disconnected — tabs may be outdated'}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '3px 8px',
                                borderRadius: '6px',
                                background: wsConnected ? 'rgba(34, 197, 94, 0.1)' : 'rgba(100, 116, 139, 0.1)',
                                border: `1px solid ${wsConnected ? 'rgba(34, 197, 94, 0.25)' : 'rgba(100, 116, 139, 0.2)'}`,
                                fontSize: '10px',
                                color: wsConnected ? '#4ADE80' : '#64748B',
                                userSelect: 'none',
                                flexShrink: 0
                            }}
                        >
                            <div style={{
                                width: '5px',
                                height: '5px',
                                borderRadius: '50%',
                                background: wsConnected ? '#22C55E' : '#64748B',
                                boxShadow: wsConnected ? '0 0 5px #22C55E' : 'none'
                            }} />
                            <span>{wsConnected ? 'Synced' : 'Offline'}</span>
                        </div>
                    )}
                    {/*
                    <button
                        className={`spotlight-deep-btn ${deepSearch ? 'active' : ''}`}
                        onClick={() => setDeepSearch(!deepSearch)}
                        onKeyDown={handleButtonKeyDown}
                        title="Toggle Deep Search"
                    >
                        ✨ Deep
                    </button> */}
                    {VOICE_SEARCH_ENABLED && enableVoice && voice.voiceSupported && (
                        <button
                            className={`spotlight-voice-btn${voice.isListening ? ' listening' : ''}`}
                            onClick={() => voice.toggleVoice()}
                            onKeyDown={handleButtonKeyDown}
                            title={voice.isListening ? 'Stop voice input' : 'Voice commands'}
                        >
                            {voice.isListening ? (
                                <span className="voice-waveform">
                                    {voice.waveformData.map((v, i) => (
                                        <span key={i} style={{ height: `${4 + v * 10}px` }} />
                                    ))}
                                </span>
                            ) : (
                                <FontAwesomeIcon icon={faMicrophone} />
                            )}
                        </button>
                    )}
                    {finderOn && !commandMode && (
                        <span className="fv-search-hint" aria-hidden="true">
                            {query.trim()
                                ? <><kbd>↵</kbd>open</>
                                : <><kbd>/</kbd>commands</>}
                        </span>
                    )}
                    {!isEmbedded && (!commandMode || query) && (!finderOn || query) && (
                        <button
                            className="spotlight-close-btn"
                            onClick={handleCloseButton}
                            onKeyDown={handleButtonKeyDown}
                            title={commandMode || query ? 'Clear' : 'Close (Esc)'}
                        >
                            ×
                        </button>
                    )}
                </div>

                {/* Keep the global launcher in the same grammar as a new tab:
                    search first, then a small set of explicit starting tools.
                    These are shortcuts into the existing search/command modes,
                    not a second command system. Gone once you type or pick a
                    scope, so results sit right under the box. */}
                {sections.tools && !isEmbedded && !commandMode && !finderOn && !scopeKey && !query && (
                    <div className="spotlight-toolstrip" role="toolbar" aria-label="Open or run">
                        <div className="spotlight-tool-group" role="group" aria-label="Browse">
                            <button type="button" className="spotlight-tool" onClick={() => { setScopeKey(null); setQuery(''); requestAnimationFrame(() => inputRef.current?.focus()); }}>
                                <FontAwesomeIcon icon={faGlobe} /><span>Everything</span>
                            </button>
                            <button type="button" className="spotlight-tool" onClick={() => { setScopeKey('a'); setQuery(''); requestAnimationFrame(() => inputRef.current?.focus()); }}>
                                <FontAwesomeIcon icon={faDesktop} /><span>Apps</span>
                            </button>
                        </div>
                        <div className="spotlight-tool-group" role="group" aria-label="Create">
                            <button type="button" className="spotlight-tool" onClick={() => { setScopeKey(null); setQuery('/note'); requestAnimationFrame(() => inputRef.current?.focus()); }}>
                                <FontAwesomeIcon icon={faNoteSticky} /><span>Note</span>
                            </button>
                            <button type="button" className="spotlight-tool" onClick={() => { setScopeKey(null); setQuery('/new-workspace'); requestAnimationFrame(() => inputRef.current?.focus()); }}>
                                <FontAwesomeIcon icon={faPlus} /><span>Workspace</span>
                            </button>
                        </div>
                        <div className="spotlight-tool-group" role="group" aria-label="Tools">
                            <button type="button" className="spotlight-tool" onClick={() => { setScopeKey(null); setQuery('/shell'); requestAnimationFrame(() => inputRef.current?.focus()); }}>
                                <FontAwesomeIcon icon={faTerminal} /><span>Shell</span>
                            </button>
                            <button type="button" className="spotlight-tool" onClick={() => { setScopeKey('f'); setQuery(''); requestAnimationFrame(() => inputRef.current?.focus()); }}>
                                <FontAwesomeIcon icon={faFolder} /><span>Files</span>
                            </button>
                            <button type="button" className="spotlight-tool" onClick={() => { setScopeKey(null); setQuery('> '); requestAnimationFrame(() => inputRef.current?.focus()); }}>
                                <FontAwesomeIcon icon={faTerminal} /><span>Run command</span>
                            </button>
                        </div>
                    </div>
                )}

                {/* Command / voice feedback toast — floats under the pill when
                    the dropdown is closed, renders as a row inside it when open */}
                {feedback && !bodyVisible && (
                    <div className={`spotlight-feedback spotlight-feedback--floating ${feedback.type || 'info'}`}>
                        <span className="spotlight-feedback-msg">{feedback.message}</span>
                        <button className="spotlight-feedback-close" onClick={() => setFeedback(null)}>×</button>
                    </div>
                )}

                {bodyVisible && finderScreenOpen && (
                    // Esc from inside a screen goes back to the search box
                    // (Esc there then closes the spotlight as usual).
                    <div
                        className="fv-screen-host"
                        onKeyDown={(e) => {
                            if (e.key === 'Escape' && e.target !== inputRef.current) {
                                e.preventDefault();
                                e.stopPropagation();
                                inputRef.current?.focus();
                            }
                        }}
                    >
                {feedback && (
                    <div className={`spotlight-feedback ${feedback.type || 'info'}`}>
                        <span className="spotlight-feedback-msg">{feedback.message}</span>
                        <button className="spotlight-feedback-close" onClick={() => setFeedback(null)}>×</button>
                    </div>
                )}
                {finderSection === 'servers' && (
                    <FinderServers
                        servers={finderServers.servers}
                        error={finderServers.error}
                        refresh={finderServers.refresh}
                        onOpenServer={finderOpenServer}
                    />
                )}
                {finderSection === 'pinned' && (
                    <FinderRecent
                        title="Pinned"
                        pins={pinnedItems}
                        onSelect={handleSelect}
                        emptyText="Nothing pinned. Select a result and press ⌘P to pin it."
                    />
                )}
                {finderSection === 'recent' && (
                    <FinderRecent
                        pins={pinnedItems}
                        apps={contextGroups.apps}
                        tabs={contextGroups.tabs}
                        shells={contextGroups.shellItems}
                        onSelect={handleSelect}
                        onClose={handleContextClose}
                        appDetail={getRunningAppContext}
                    />
                )}
                {finderSection === 'clipboard' && <FinderClipboard />}
                {finderSection === 'settings' && (
                    <FinderSettings
                        onOpenAllSettings={IS_SPOTLIGHT_APP ? undefined : () => { openSettingsSection('general').catch(() => { }); }}
                    />
                )}
                {finderPlace && (
                    <FinderFolder
                        key={finderPlace.path}
                        root={finderPlace.path}
                        rootName={finderPlace.name}
                        onOpenFile={(f) => handleSelect({ type: 'file', path: f.path })}
                        onReveal={finderReveal}
                    />
                )}
                {finderWorkspace && (
                    <FinderWorkspace
                        key={finderWorkspace.id}
                        workspace={finderWorkspace}
                        dot={wsDot(finderWorkspace, finderWorkspaceIndex)}
                        servers={finderServers.servers}
                        onOpenItem={(item) => (item.kind === 'url' ? finderOpenUrl(item.url) : openExistingWorkspaceItem(item))}
                        onOpenProject={finderOpenProject}
                        onRunCommand={finderRunCommand}
                        onOpenServer={finderOpenServer}
                        onReveal={finderReveal}
                    />
                )}
                    </div>
                )}
                {bodyVisible && (
                // Stays mounted under a Finder screen (only hidden) so running
                // shells keep their processes.
                <div className="spotlight-body" hidden={finderScreenOpen}>
                {feedback && (
                    <div className={`spotlight-feedback ${feedback.type || 'info'}`}>
                        <span className="spotlight-feedback-msg">{feedback.message}</span>
                        <button className="spotlight-feedback-close" onClick={() => setFeedback(null)}>×</button>
                    </div>
                )}
                {/* Agent mode — a terminal AI CLI proposes workspace changes.
                    Three states in one panel: the picker (idle), the live
                    stdout stream (running), and the proposal (done). */}
                {commandMode === 'agent' && (
                    <AgentPanel
                        aiCli={aiCli}
                        wsScaffoldPlan={wsScaffoldPlan}
                        agentContext={agentContext}
                        setAgentContext={setAgentContext}
                        agentLogRef={agentLogRef}
                        applyProposal={applyProposal}
                        discardProposal={discardProposal}
                        inputRef={inputRef}
                        onRetry={runAgent}
                    />
                )}

                {commandMode === 'help' && (
                    <HelpPanel
                        isDesktopApp={isDesktopApp}
                        shells={shells.map(sh => ({ ...sh, label: shellLabel(sh) }))}
                        currentWorkspaceName={(() => {
                            let id = null;
                            try { id = localStorage.getItem('cooldesk.currentWorkspaceId'); } catch { /* none */ }
                            return workspaces.find(w => w.id === id)?.name || null;
                        })()}
                        onPick={(text) => {
                            setCommandMode(null);
                            setQuery(text);
                            requestAnimationFrame(() => inputRef.current?.focus());
                        }}
                    />
                )}

                {/* /shell — kept mounted while any shell exists (hidden outside
                    the mode) so its processes outlive the mode and the spotlight. */}
                {shells.length > 0 && (
                    <ShellPanel
                        shells={shells}
                        activeId={activeShellId}
                        visible={commandMode === 'shell'}
                        onActivate={setActiveShellId}
                        onCloseShell={requestCloseShell}
                        confirmCloseId={confirmCloseShellId}
                        onNewShell={() => newShell('')}
                        onShellTitle={onShellTitle}
                        onShellExit={onShellExit}
                        inputRef={inputRef}
                    />
                )}

                {/* /new-workspace — one form: the input is the name, the panel
                    suggests names and items (one tick each). Its "Search for
                    more" reuses the exact click/Enter-to-attach interaction
                    /agent's context chips already use (see the flatRows block
                    below, shared with every other mode). */}
                {commandMode === 'new-workspace' && (
                    <NewWorkspacePanel
                        newWorkspace={newWorkspace}
                        query={query}
                        focusInput={() => requestAnimationFrame(() => inputRef.current?.focus())}
                    />
                )}

                {/* /edit-workspace — typing an existing workspace's own name
                    opens it here: items as removable chips (search the main
                    box to add more, same interaction as /new-workspace's
                    folder step), notes and todos with their own small inputs
                    (the main box stays dedicated to "search to add an item"). */}
                {commandMode === 'edit-workspace' && editWorkspace.workspace && editWorkspace.focus && (
                    <TodoNotesPanel
                        editWorkspace={editWorkspace}
                        places={[ACTIVE_SPACE, ...workspaces]}
                        selectedIndex={query.trim() ? -1 : selectedIndex}
                        setSelectedIndex={setSelectedIndex}
                        inputRef={inputRef}
                    />
                )}
                {commandMode === 'edit-workspace' && editWorkspace.workspace && !editWorkspace.focus && (
                    <EditWorkspacePanel
                        editWorkspace={editWorkspace}
                        editWorkspaceItems={editWorkspaceItems}
                        query={query}
                        selectedIndex={selectedIndex}
                        setSelectedIndex={setSelectedIndex}
                        openExistingWorkspaceItem={openExistingWorkspaceItem}
                        formatUrl={formatUrl}
                        getBadgeLabel={getBadgeLabel}
                        getAppIcon={getAppIcon}
                    />
                )}

                {/* AI Chat Mode */}
                {commandMode === 'ai' && (
                    <AiChatPanel isAiLoading={isAiLoading} aiMessages={aiMessages} />
                )}

                {/* Model Selection Mode */}
                {commandMode === 'model' && (
                    <ModelPickerPanel
                        isModelLoading={isModelLoading}
                        availableModels={availableModels}
                        query={query}
                        selectedIndex={selectedIndex}
                        setSelectedIndex={setSelectedIndex}
                        loadModel={handleModelSelect}
                    />
                )}

                {/* Recommendations Section - Shows when query is empty */}
                {sections.context && !scopedQuery.trim() && !commandMode && (contextItems.length > 0 || contextGroups.shellItems.length > 0) && (() => {
                    // Grouped/sliced in contextGroups so keyboard nav walks the same visible list
                    const { apps, tabs, visibleApps, visibleTabs, shellItems } = contextGroups;
                    let flatIndex = visiblePins.length; // Start after pinned items

                    console.log('[Spotlight] Rendering context - apps:', apps.length, 'tabs:', tabs.length);

                    return (
                        <div className="spotlight-context">
                            {/* Apps Row */}
                            {apps.length > 0 && (
                                <div className="context-section">
                                    <div className="context-section-header">
                                        <div className="context-section-label">Apps</div>
                                    </div>
                                    <div className="context-row context-row--grid">
                                        {visibleApps.map((item, i) => {
                                            const itemIndex = flatIndex++;
                                            return (
                                                <ContextItem
                                                    key={`app-${i}`}
                                                    item={item}
                                                    index={itemIndex}
                                                    isSelected={itemIndex === selectedPinIndex}
                                                    onSelect={handleSelect}
                                                    onHover={setSelectedPinIndex}
                                                    onClose={handleContextClose}
                                                    getAppIcon={getAppIcon}
                                                />
                                            );
                                        })}
                                        {apps.length > 4 && (() => {
                                            const itemIndex = flatIndex++;
                                            return (
                                                <div
                                                    key="expand-apps"
                                                    className={`context-item context-expand-chip${itemIndex === selectedPinIndex ? ' pin-selected' : ''}`}
                                                    onClick={() => setShowAllApps(v => !v)}
                                                    onMouseEnter={() => setSelectedPinIndex(itemIndex)}
                                                    title={showAllApps ? 'Show fewer apps' : 'Show all apps'}
                                                >
                                                    <span className="pin-label">{showAllApps ? '− less' : `+${apps.length - 4} more`}</span>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                </div>
                            )}
                            {/* Stale tabs warning in Spotlight */}
                            {/* Tabs Row */}
                            {tabs.length > 0 && (
                                <div className="context-section">
                                    <div className="context-section-header">
                                        <div className="context-section-label">Tabs</div>
                                    </div>
                                    <div className="context-row context-row--grid">
                                        {visibleTabs.map((item, i) => {
                                            const itemIndex = flatIndex++;
                                            return (
                                                <ContextItem
                                                    key={`tab-${i}`}
                                                    item={item}
                                                    index={itemIndex}
                                                    isSelected={itemIndex === selectedPinIndex}
                                                    onSelect={handleSelect}
                                                    onHover={setSelectedPinIndex}
                                                    onClose={handleContextClose}
                                                    getAppIcon={getAppIcon}
                                                />
                                            );
                                        })}
                                        {tabs.length > 8 && (() => {
                                            const itemIndex = flatIndex++;
                                            return (
                                                <div
                                                    key="expand-tabs"
                                                    className={`context-item context-expand-chip${itemIndex === selectedPinIndex ? ' pin-selected' : ''}`}
                                                    onClick={() => setShowAllTabs(v => !v)}
                                                    onMouseEnter={() => setSelectedPinIndex(itemIndex)}
                                                    title={showAllTabs ? 'Show fewer tabs' : 'Show all tabs'}
                                                >
                                                    <span className="pin-label">{showAllTabs ? '− less' : `+${tabs.length - 8} more`}</span>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                </div>
                            )}
                            {/* Shells Row — /shell sessions still around (running or
                                exited); a click goes straight back to that one. */}
                            {shellItems.length > 0 && (
                                <div className="context-section">
                                    <div className="context-section-header">
                                        <div className="context-section-label">Shells</div>
                                    </div>
                                    <div className="context-row context-row--grid">
                                        {shellItems.map(item => {
                                            const itemIndex = flatIndex++;
                                            return (
                                                <div
                                                    key={item.id}
                                                    className={`context-item context-shell${itemIndex === selectedPinIndex ? ' pin-selected' : ''}`}
                                                    onClick={() => handleSelect(item)}
                                                    onMouseEnter={() => setSelectedPinIndex(itemIndex)}
                                                    title={`${item.title}${item.running ? ' — running' : ' — exited'}`}
                                                >
                                                    <div className="pin-icon">
                                                        <FontAwesomeIcon icon={faTerminal} style={{ color: item.running ? '#4ade80' : '#94a3b8' }} />
                                                    </div>
                                                    <span className="pin-label">{item.title}</span>
                                                    {item.running && <span className="running-dot" />}
                                                    <span
                                                        className={`context-close${confirmCloseShellId === item.id ? ' is-confirm' : ''}`}
                                                        onClick={(e) => { e.stopPropagation(); requestCloseShell(item.id); }}
                                                        title={confirmCloseShellId === item.id ? 'Click again to end this shell' : (item.running ? 'End this shell' : 'Close')}
                                                        role="button"
                                                        aria-label={`Close ${item.title}`}
                                                    >
                                                        {confirmCloseShellId === item.id ? 'End' : '×'}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })()}

                {/* Pinned Items Section */}
                {sections.pins && !scopedQuery.trim() && !commandMode && visiblePins.length > 0 && (
                    <div className="spotlight-pins">
                        <div className="spotlight-pins-header">
                            <span className="spotlight-pins-title">Pinned</span>
                            <span className="spotlight-pins-hint">⌫ to remove</span>
                        </div>
                        <div className="spotlight-pins-grid">
                            {visiblePins.map((pin, i) => (
                                <PinItem
                                    key={`pin-${i}`}
                                    pin={pin}
                                    index={i}
                                    isSelected={i === selectedPinIndex}
                                    onSelect={handleSelect}
                                    onHover={setSelectedPinIndex}
                                    onRemove={removePin}
                                    getAppIcon={getAppIcon}
                                />
                            ))}
                        </div>
                    </div>
                )}

                {/* Workspaces Section */}
                {sections.workspaces && !scopedQuery.trim() && !commandMode && (
                    <div className="spotlight-pins spotlight-pins--workspace">
                        {workspaces.length > 0 && (
                            <div className="spotlight-pins-header">
                                {/* The selector IS the section title — no separate label */}
                                <div className="ws-dropdown" ref={wsDropdownRef}>
                                    <button
                                        className={`ws-dropdown-trigger ${wsDropdownOpen ? 'open' : ''}${wsSelectorSelected ? ' kb-selected' : ''}`}
                                        onClick={() => setWsDropdownOpen(v => !v)}
                                    >
                                        {expandedWorkspaceId
                                            ? (() => {
                                                const ws = workspaces.find(w => w.id === expandedWorkspaceId);
                                                const count = ws ? (ws.urls || []).length + (ws.apps || []).length : 0;
                                                return <><FontAwesomeIcon icon={getWorkspaceIcon(ws?.name || '')} className="ws-dd-icon" /><span className="ws-dd-name">{ws?.name}</span>{count > 0 && <span className="ws-dd-count">{count}</span>}</>;
                                            })()
                                            : <span className="ws-dd-placeholder">Select…</span>
                                        }
                                        <svg className="ws-dd-chevron" width="8" height="5" viewBox="0 0 8 5" fill="none"><path d="M1 1l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
                                    </button>
                                    {wsDropdownOpen && wsMenuStyle && (
                                        <div className="ws-dropdown-menu" style={wsMenuStyle}>
                                            <button
                                                className={`ws-dropdown-item ${!expandedWorkspaceId ? 'active' : ''}`}
                                                onClick={() => { setExpandedWorkspaceId(null); setWsDropdownOpen(false); }}
                                            >
                                                <span className="ws-dd-placeholder">None</span>
                                            </button>
                                            {workspaces.map(ws => {
                                                const count = (ws.urls || []).length + (ws.apps || []).length;
                                                return (
                                                    <button
                                                        key={ws.id}
                                                        className={`ws-dropdown-item ${expandedWorkspaceId === ws.id ? 'active' : ''}`}
                                                        onClick={() => { setExpandedWorkspaceId(ws.id); setWsDropdownOpen(false); }}
                                                    >
                                                        <FontAwesomeIcon icon={getWorkspaceIcon(ws.name)} className="ws-dd-icon" />
                                                        <span className="ws-dd-name">{ws.name}</span>
                                                        {count > 0 && <span className="ws-dd-count">{count}</span>}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Active workspace entries — rendered from wsNavItems so keyboard
                            selection (selectedPinIndex past pins+context) matches exactly */}
                        {expandedWorkspaceId && (() => {
                            const ws = workspaces.find(w => w.id === expandedWorkspaceId);
                            if (!ws) return null;
                            const wsSelBase = visiblePins.length + contextGroups.visibleList.length;

                            return (
                                <div className="context-section" ref={wsEntriesRef}>
                                    {wsNavItems.length === 0 ? (
                                        <div style={{ opacity: 0.65, fontSize: 12, padding: '6px 2px' }}>Nothing in this workspace yet — ←/→ to switch</div>
                                    ) : (
                                        <div className="context-row context-row--grid">
                                            {wsNavItems.map((entry, idx) => {
                                                const isSel = selectedPinIndex === wsSelBase + idx;
                                                if (entry.kind === 'url') {
                                                    const u = entry.data;
                                                    const openTab = entry.openTab;
                                                    const resolvedFavicon = u.favicon || (u.url ? getFaviconUrl(u.url, 16, null, true) : null);
                                                    return (
                                                        <div
                                                            key={`url-${idx}`}
                                                            className={`context-item context-tab${isSel ? ' pin-selected' : ''}`}
                                                            onClick={() => handleWorkspaceItemSelect(entry)}
                                                            onMouseEnter={() => { wsHoverSelectedRef.current = true; setSelectedPinIndex(wsSelBase + idx); }}
                                                            title={openTab ? `Open tab: ${openTab.title || u.url}` : (u.title || u.url)}
                                                        >
                                                            <div className="pin-icon">
                                                                {resolvedFavicon ? (
                                                                    <img src={resolvedFavicon} onError={e => { e.target.style.display = 'none'; }} alt="" />
                                                                ) : (
                                                                    <FontAwesomeIcon icon={faGlobe} style={{ color: '#a78bfa' }} />
                                                                )}
                                                            </div>
                                                            <span className="pin-label">{(u.title || u.url || 'Link').replace(/^https?:\/\//, '')}</span>
                                                            {openTab && <span className="ws-live-dot" title="Tab open" />}
                                                        </div>
                                                    );
                                                }
                                                const app = entry.data;
                                                const runningApp = entry.runningApp;
                                                const isEditor = WS_EDITORS.includes(app.appType?.toLowerCase());
                                                const appColor = isEditor ? '#38bdf8' : app.appType === 'folder' ? '#facc15' : app.appType === 'file' ? '#94a3b8' : '#8b5cf6';
                                                const appIcon = isEditor ? faCode : app.appType === 'folder' ? faFolderOpen : app.appType === 'file' ? faFileLines : faDesktop;
                                                return (
                                                    <div
                                                        key={`app-${idx}`}
                                                        className={`context-item context-app${isSel ? ' pin-selected' : ''}`}
                                                        onClick={() => handleWorkspaceItemSelect(entry)}
                                                        onMouseEnter={() => { wsHoverSelectedRef.current = true; setSelectedPinIndex(wsSelBase + idx); }}
                                                        title={runningApp ? `Running: ${app.name}` : (app.path || app.name)}
                                                    >
                                                        <div className="pin-icon">
                                                            {app.icon
                                                                ? <img src={app.icon} alt="" onError={e => { e.target.style.display = 'none'; }} />
                                                                : <FontAwesomeIcon icon={appIcon} style={{ color: appColor }} />
                                                            }
                                                        </div>
                                                        <span className="pin-label">{app.name}</span>
                                                        {runningApp && <span className="running-dot" />}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        })()}
                    </div>
                )}

                {/* Results — expandable folder tree (Explorer-style hierarchy).
                    Rendered in agent mode too, so asking the agent something
                    doesn't cost you the ordinary search: Enter goes to the
                    agent, clicking a row opens it as usual. Same for
                    /new-workspace's folder-picker step and /edit-workspace. */}
                {(flatRows.length > 0 || webRows.length > 0) && (!commandMode || commandMode === 'agent' || commandMode === 'edit-workspace' ||
                    (commandMode === 'new-workspace' && newWorkspace.step === 'folders')) && (
                    <div className={`spotlight-results-row${previewItem ? ' has-preview' : ''}`}>
                        <div className="spotlight-results">
                            {flatRows.map((row, index) => (
                                <ResultItem
                                    key={row.item.id || index}
                                    item={row.item}
                                    index={index}
                                    depth={row.depth}
                                    isFolderRow={row.isFolder}
                                    isExpanded={row.isExpanded}
                                    onToggleExpand={toggleExpand}
                                    isSelected={index === selectedIndex}
                                    onSelect={handleSelect}
                                    onHover={setSelectedIndex}
                                    onTogglePin={togglePin}
                                    formatUrl={formatUrl}
                                    getBadgeLabel={getBadgeLabel}
                                    getAppIcon={getAppIcon}
                                />
                            ))}
                            {!showAllResults && results.length > 10 && (
                                <MoreResultsRow
                                    isSelected={selectedIndex === flatRows.length}
                                    count={results.length - 10}
                                    onSelect={() => setShowAllResults(true)}
                                    onHover={() => setSelectedIndex(flatRows.length)}
                                />
                            )}
                            {webRows.map((item, i) => {
                                const index = flatRows.length + (!showAllResults && results.length > 10 ? 1 : 0) + i;
                                return (
                                    <ResultItem
                                        key={item.id}
                                        item={item}
                                        index={index}
                                        depth={0}
                                        isSelected={index === selectedIndex}
                                        onSelect={handleSelect}
                                        onHover={setSelectedIndex}
                                        onTogglePin={togglePin}
                                        formatUrl={formatUrl}
                                        getBadgeLabel={getBadgeLabel}
                                        getAppIcon={getAppIcon}
                                    />
                                );
                            })}
                        </div>
                        {previewItem && (
                            <Suspense fallback={<div className="preview-pane" />}>
                                <PreviewPane item={previewItem} />
                            </Suspense>
                        )}
                    </div>
                )}

                {/* Footer — the hints below are all about navigating results,
                    so a command mode gets its own or none at all. Showing
                    "↑↓ Navigate" and "⌘P Pin" under a panel with no result
                    list is what made this bar look like it was floating loose. */}
                {sections.footer && commandMode === 'agent' && (
                    <div className="spotlight-footer">
                        <div className="shortcut-hint">
                            <span className="shortcut-key">↵</span> Send
                        </div>
                        {aiCli.turns.some(t => t.proposal?.valid.length) && (
                            <div className="shortcut-hint">
                                <span className="shortcut-key">⌘↵</span> Apply
                            </div>
                        )}
                        <div className="shortcut-hint">
                            <span className="shortcut-key">Esc</span> {aiCli.running ? 'Stop' : 'Close'}
                        </div>
                    </div>
                )}
                {sections.footer && commandMode === 'new-workspace' && (
                    <div className="spotlight-footer">
                        <div className="shortcut-hint">
                            {newWorkspace.step === 'name'
                                ? <><span className="shortcut-key">⌘↵</span> Create</>
                                : <><span className="shortcut-key">↵</span> Add / Done</>}
                        </div>
                        {newWorkspace.step === 'name'
                            ? <div className="shortcut-hint"><span className="shortcut-key">/</span> Search for more</div>
                            : <div className="shortcut-hint"><span className="shortcut-key">⌫</span> Back</div>}
                        <div className="shortcut-hint"><span className="shortcut-key">Esc</span> {newWorkspace.step === 'name' ? 'Cancel' : 'Back'}</div>
                    </div>
                )}
                {sections.footer && commandMode === 'edit-workspace' && editWorkspace.focus && (
                    <div className="spotlight-footer">
                        <div className="shortcut-hint"><span className="shortcut-key">↵</span> {editWorkspace.focus === 'todo' ? 'Add' : 'New note'}</div>
                        <div className="shortcut-hint"><span className="shortcut-key">↑↓</span> Select</div>
                        {editWorkspace.focus === 'todo' && (
                            <div className="shortcut-hint"><span className="shortcut-key">Space</span> Done</div>
                        )}
                        <div className="shortcut-hint"><span className="shortcut-key">⌘⌫</span> Delete</div>
                        <div className="shortcut-hint"><span className="shortcut-key">Esc</span> Close</div>
                    </div>
                )}
                {sections.footer && commandMode === 'edit-workspace' && !editWorkspace.focus && (
                    <div className="spotlight-footer">
                        <div className="shortcut-hint"><span className="shortcut-key">↑↓</span> Browse</div>
                        <div className="shortcut-hint"><span className="shortcut-key">↵</span> Open / Add</div>
                        <div className="shortcut-hint"><span className="shortcut-key">/name /todo /notes</span> Add</div>
                        <div className="shortcut-hint"><span className="shortcut-key">Esc</span> Close</div>
                    </div>
                )}
                {sections.footer && !commandMode && (sections.hints || scopedQuery.trim()) && (
                <div className="spotlight-footer">
                    <div className="shortcut-hint"><span className="shortcut-key">↵</span> Open</div>
                    <div className="shortcut-hint"><span className="shortcut-key">↑↓</span> Navigate</div>
                    <div className="shortcut-hint"><span className="shortcut-key">/u /a /f</span> Scope</div>
                    {scopedQuery.trim() ? (
                        <div className="shortcut-hint"><span className="shortcut-key">→←</span> Expand</div>
                    ) : (
                        <>
                            <div className="shortcut-hint"><span className="shortcut-key">⇥</span> Section</div>
                            {sections.workspaces && workspaces.length > 1 && (
                                <div className="shortcut-hint"><span className="shortcut-key">→←</span> Workspace</div>
                            )}
                        </>
                    )}
                    <div className="shortcut-hint"><span className="shortcut-key">Esc</span> Close</div>
                    <div className="shortcut-hint" style={{ marginLeft: 'auto' }}><span className="shortcut-key">⌘P</span> Pin</div>
                </div>
                )}
                </div>
                )}
                </div>
            </div>
            <style>{`
        @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
        .app-icon-img { width: 100%; height: 100%; object-fit: contain; }
      `}</style>
        </div>
    );
}

// Map a backend file/folder entry ({ path, date, is_dir }) to a result item.
// Shared by file search and the folder drill-down so both render identically.
function fileToResultItem(file) {
    const filePath = typeof file === 'string' ? file : (file && file.path) || '';
    if (!filePath) return null;
    const isDir = typeof file === 'object' && !!file.is_dir;
    const fileDate = (file && file.date) ? ` • ${file.date}` : '';
    const segs = filePath.split(/[/\\]/).filter(Boolean);
    const fileName = segs[segs.length - 1] || filePath;
    // Parent location, with C:\Users\<name> abbreviated to ~ so the user can
    // tell which folder this is (e.g. ~ vs ~\Documents).
    const parentPath = segs.slice(0, -1).join('\\')
        .replace(/^([A-Za-z]:\\Users\\[^\\]+)/i, '~');
    return {
        id: `${isDir ? 'folder' : 'file'}:${filePath}`,
        type: isDir ? 'folder' : 'file',
        title: fileName,
        description: `${parentPath || 'Local'}${fileDate}`,
        path: filePath,
        icon: isDir ? 'folder' : 'file',
        isDir,
    };
}

