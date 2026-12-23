import { faBriefcase, faChevronLeft, faDesktop, faGamepad, faGraduationCap, faRobot, faRocket, faTimes } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { deleteWorkspace } from '../../db/index.js';
import { clearWorkspaceSuggestions } from '../../services/appCategorizationService.js';
import { itemRankingService } from '../../services/itemRankingService.js';
import { workspaceActivityService } from '../../services/workspaceActivityService.js';
import { closeLiveItem, useLiveItems } from '../../features/dock/useLiveItems.js';
import '../../styles/cooldesk.css';
import { defaultFontFamily } from '../../utils/fontUtils';
import { ShareToTeamModal } from '../team/ShareToTeamModal';
import { WorkspaceCard } from './parts/WorkspaceCard';
import { WorkspaceContextPanel } from './parts/WorkspaceContextPanel.jsx';
import { AppGrid } from './parts/AppGrid';
import { useIsSidebarWidth } from '../../shared/hooks/useIsSidebarWidth.js';
import { useLanguage, useT } from '../../shared/i18n';
import { ACTIVE_SPACE_ID } from '../../shared/activeSpace';

// Shared with Browse's side panel (Home → Notes, to-dos & commands).
export { WorkspaceContextPanel };

// Same desktop-app detection as WorkspaceCard: positive signal only, since
// WebView2 populates chrome.runtime inside the Tauri app.
const isDesktopApp = typeof window !== 'undefined' &&
    !!(window.__TAURI__ || window.__TAURI_INTERNALS__ || window.electronAPI);

const modeConfigs = {
    work: {
        label: 'Deep Work',
        icon: faBriefcase,
        theme: '#3b82f6', // Professional Blue
        activeCategories: ['productivity', 'ai', 'utilities', 'finance', 'work', 'business', 'office', 'code', 'dev', 'management', 'project'],
        behavior: {
            allowNotifications: false,
            autoHideDock: true,
            greeting: "Focus Time"
        }
    },
    entertainment: {
        label: 'Chill Mode',
        icon: faGamepad,
        theme: '#f43f5e', // Rose/Red
        activeCategories: ['entertainment', 'social', 'food', 'shopping', 'media', 'game', 'gaming', 'music', 'video'],
        behavior: {
            allowNotifications: true,
            autoHideDock: false,
            greeting: "Time to Unwind"
        }
    },
    study: {
        label: 'Learning',
        icon: faGraduationCap,
        theme: '#8b5cf6', // Deep Purple
        activeCategories: ['education', 'information', 'ai', 'design', 'research', 'learn', 'study', 'book', 'reading', 'news', 'science'],
        behavior: {
            allowNotifications: false,
            autoHideDock: false,
            greeting: "Knowledge Mode"
        }
    },
    apps: {
        label: 'All Apps',
        icon: faRocket,
        theme: '#8b5cf6', // Purple
        activeCategories: [], // Not used - shows AppGrid instead
        behavior: {
            allowNotifications: true,
            autoHideDock: false,
            greeting: "App Launcher"
        },
        isAppMode: true // Flag to show AppGrid instead of workspaces
    }
};

export function WorkspaceList({
    savedWorkspaces = [],
    onWorkspaceClick,
    activeWorkspaceId,
    expandedWorkspaceId,
    pinnedWorkspaces = [],
    onTogglePin,
    onEditWorkspace,
    appSuggestions = {},        // { [workspaceName]: [{ name, path, icon }] }
    onAddAppsToWorkspace,       // (workspaceName, apps[]) => void
    initialLimit = 100,         // unpinned workspaces shown before "Show all"
    showWorkspacePicker = false,
    sidebarLogo,
    sidebarView = 'workspace',
    onSidebarWorkspaceSelected,
    sidebarHeaderActions,
    sidebarHeaderResize,
    renderSidebarTools,
    renderSidebarEditor,
    onSidebarOpenFolder,
    showActive = false          // desktop sidebar: the Active card on top
}) {
    // Load view mode from localStorage, default to 'list'
    const [viewMode, setViewMode] = useState(() => {
        try {
            return localStorage.getItem('cooldesk_view_mode') || 'list';
        } catch {
            return 'list';
        }
    });

    const [bookmarks, setBookmarks] = useState([]);
    const [bookmarkSearch, setBookmarkSearch] = useState('');
    const [showBookmarks, setShowBookmarks] = useState(true);
    const [workspaceLimit, setWorkspaceLimit] = useState(initialLimit);
    const [popoverState, setPopoverState] = useState({ id: null, rect: null });
    const [hoveredBookmark, setHoveredBookmark] = useState(null);
    const [bookmarkLimit, setBookmarkLimit] = useState(20);
    const [isShareModalOpen, setIsShareModalOpen] = useState(false);
    // Deletion confirmation — a custom modal instead of window.confirm(),
    // which native-dialog-in-a-custom-window Tauri setups like this app's
    // (see the CGS Spaces overlay elsewhere) can leave stuck: never
    // dismissing, or appearing behind the app with no way to click through.
    const [deleteTarget, setDeleteTarget] = useState(null); // workspace pending confirmation
    const [deleteError, setDeleteError] = useState('');
    const [isDeleting, setIsDeleting] = useState(false);
    // Docked sidebar: the opened workspace's to-dos and notes start folded
    // behind a button row (WorkspaceContextPanel compact).
    const isSidebarWidth = useIsSidebarWidth();
    // The All / Work / Play… mode bar is gone: Home shows every workspace.
    const activeMode = 'all';

    // Expanding a workspace takes over the list as a full detail view (status /
    // tasks / notes as their own full-width section below the items) at every
    // width — the same presentation the narrow sidebar always used. This
    // replaces the in-card drag-to-resize scroll panel, which crammed the same
    // content into a fixed-height card and overlapped the links.
    const expandedDetailWorkspace = useMemo(() => {
        if (!expandedWorkspaceId) return null;
        return savedWorkspaces.find(w => w.id === expandedWorkspaceId) || null;
    }, [expandedWorkspaceId, savedWorkspaces]);

    // Active: everything open right now (running apps, open tabs) as one more
    // workspace card, always on top — the dock bar's Active view, sidebar
    // shaped. Not a saved workspace: read-only card (nothing to remove, edit,
    // pin or drop onto). Its detail view does have to-dos and notes of its
    // own (stored under ACTIVE_SPACE_ID — the spotlight's /todo and /notes
    // land there by default). Opened here rather than through
    // onWorkspaceClick, which would make it the current workspace.
    const t = useT();
    const language = useLanguage();
    const { liveApps, liveTabs } = useLiveItems(showActive, { groupCoolDeskWindows: showWorkspacePicker });
    const activeWorkspace = useMemo(() => showActive ? {
        id: ACTIVE_SPACE_ID,
        name: t('db.active'),
        icon: 'folder-open',
        // Tab identity rides along so the card's × can close the real tab.
        urls: liveTabs.map(t => ({ url: t.url, title: t.title, tabId: t.tabId ?? t.id, _deviceId: t._deviceId, browser: t.browser })),
        apps: liveApps,
    // `language` re-runs this on a language switch (t itself never changes identity).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    } : null, [showActive, liveApps, liveTabs, language]);
    const [sidebarDetailsOpen, setSidebarDetailsOpen] = useState(() => {
        try { return sessionStorage.getItem('cooldesk.sidebar.detailsOpen') !== 'false'; }
        catch { return true; }
    });
    useEffect(() => {
        if (!showWorkspacePicker) return;
        try { sessionStorage.setItem('cooldesk.sidebar.detailsOpen', String(sidebarDetailsOpen)); } catch { }
    }, [showWorkspacePicker, sidebarDetailsOpen]);
    const [sidebarWorkspaceId, setSidebarWorkspaceId] = useState(null);
    const sidebarWorkspace = savedWorkspaces.find(workspace => workspace.id === sidebarWorkspaceId) || activeWorkspace;
    const [activeOpen, setActiveOpen] = useState(false);
    useEffect(() => {
        if (expandedWorkspaceId) setActiveOpen(false);
    }, [expandedWorkspaceId]);
    // Track which workspace app banners have been dismissed in this session
    const [dismissedBanners, setDismissedBanners] = useState(new Set());

    const handleDismissAppBanner = useCallback((workspaceName) => {
        setDismissedBanners(prev => new Set([...prev, workspaceName]));
        clearWorkspaceSuggestions(workspaceName);
    }, []);

    const handleAddApps = useCallback((workspaceName) => {
        const apps = appSuggestions[workspaceName] || [];
        if (apps.length > 0 && onAddAppsToWorkspace) {
            onAddAppsToWorkspace(workspaceName, apps);
        }
        setDismissedBanners(prev => new Set([...prev, workspaceName]));
        clearWorkspaceSuggestions(workspaceName);
    }, [appSuggestions, onAddAppsToWorkspace]);

    // Banners to show: workspace has suggestions, not dismissed, and apps aren't already in workspace
    const visibleBanners = useMemo(() => {
        return Object.entries(appSuggestions)
            .filter(([wsName, apps]) => {
                if (!apps?.length) return false;
                if (dismissedBanners.has(wsName)) return false;
                // Check workspace exists
                const ws = savedWorkspaces.find(w => w.name === wsName);
                if (!ws) return false;
                // Filter out apps already in the workspace
                const existingPaths = new Set((ws.apps || []).map(a => a.path?.toLowerCase()));
                const newApps = apps.filter(a => !existingPaths.has(a.path?.toLowerCase()));
                return newApps.length > 0;
            })
            .map(([wsName, apps]) => {
                const ws = savedWorkspaces.find(w => w.name === wsName);
                const existingPaths = new Set((ws?.apps || []).map(a => a.path?.toLowerCase()));
                const newApps = apps.filter(a => !existingPaths.has(a.path?.toLowerCase()));
                return { workspaceName: wsName, apps: newApps };
            });
    }, [appSuggestions, dismissedBanners, savedWorkspaces]);

    const hasItems = (ws) => (ws.urls?.length || 0) + (ws.apps?.length || 0) > 0;
    const pinned = useMemo(() => savedWorkspaces.filter(ws => pinnedWorkspaces.includes(ws.name) && hasItems(ws)), [savedWorkspaces, pinnedWorkspaces]);
    const unpinned = useMemo(() => savedWorkspaces.filter(ws => !pinnedWorkspaces.includes(ws.name) && hasItems(ws)), [savedWorkspaces, pinnedWorkspaces]);

    const [isSortingByActivity, setIsSortingByActivity] = useState(() => {
        try {
            // Default to true (sort by activity) if not set
            const saved = localStorage.getItem('cooldesk_sort_by_activity');
            return saved !== null ? saved === 'true' : true;
        } catch {
            return true;
        }
    });

    // Activity order from the shared ranking (itemRankingService): the same
    // usage time + launches + open-now signals the dock ranks items by, so a
    // workspace's place here matches what's actually being used — apps,
    // folders and editor time included, not just browser visits to its links.
    // Synchronous and cheap; `rankTick` re-sorts when scores change.
    const [rankTick, setRankTick] = useState(0);
    useEffect(() => itemRankingService.subscribe(setRankTick), []);
    const [activityTick, setActivityTick] = useState(0);
    useEffect(() => workspaceActivityService.subscribe(() => setActivityTick(t => t + 1)), []);
    const sortedUnpinned = useMemo(() => {
        if (!isSortingByActivity) return unpinned;
        return itemRankingService.rankWorkspaces(unpinned, {
            isLive: (it) => !!workspaceActivityService.resolve(it),
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [unpinned, isSortingByActivity, rankTick, activityTick]);

    // Filter unpinned workspaces based on active mode
    const filteredUnpinned = useMemo(() => {
        if (activeMode === 'all') return sortedUnpinned;

        const config = modeConfigs[activeMode];
        if (!config) return sortedUnpinned;

        // Optimization: Create a regex for faster matching if categories are stable
        // For now, we'll keep the logic but ensure it's efficient
        const activeCategories = config.activeCategories;

        return sortedUnpinned.filter(workspace => {
            const name = workspace.name.toLowerCase();
            // Optimized check: Use basic includes for performance, it's usually sufficient for this use case
            // If stricter matching is needed, we can revert or use regex
            for (let i = 0; i < activeCategories.length; i++) {
                if (name.includes(activeCategories[i])) return true;
            }
            return false;
        });
    }, [sortedUnpinned, activeMode]);

    useEffect(() => {
        try {
            localStorage.setItem('cooldesk_view_mode', viewMode);
        } catch (e) {
            console.error('Failed to save view mode:', e);
        }
    }, [viewMode]);

    // Save sort preference
    useEffect(() => {
        try {
            localStorage.setItem('cooldesk_sort_by_activity', isSortingByActivity);
        } catch (e) {
            console.error('Failed to save sort preference:', e);
        }
    }, [isSortingByActivity]);

    // Fetch bookmarks on mount
    useEffect(() => {
        if (typeof chrome !== 'undefined' && chrome.bookmarks) {
            chrome.bookmarks.getTree((bookmarkTreeNodes) => {
                const flatBookmarks = [];
                const traverse = (nodes) => {
                    nodes.forEach(node => {
                        if (node.url) {
                            flatBookmarks.push({
                                id: node.id,
                                title: node.title || node.url,
                                url: node.url
                            });
                        }
                        if (node.children) {
                            traverse(node.children);
                        }
                    });
                };
                traverse(bookmarkTreeNodes);
                setBookmarks(flatBookmarks);
            });
        }
    }, []);

    // Filter bookmarks based on search
    const filteredBookmarks = bookmarks.filter(bookmark =>
        !bookmarkSearch ||
        bookmark.title.toLowerCase().includes(bookmarkSearch.toLowerCase()) ||
        bookmark.url.toLowerCase().includes(bookmarkSearch.toLowerCase())
    );

    const handleBookmarkClick = (url) => {
        if (typeof chrome !== 'undefined' && chrome.tabs) {
            chrome.tabs.create({ url });
        }
    };

    const handleDeleteWorkspace = (workspace) => {
        setDeleteError('');
        setDeleteTarget(workspace);
    };

    const confirmDeleteWorkspace = async () => {
        if (!deleteTarget || isDeleting) return;
        setIsDeleting(true);
        setDeleteError('');
        try {
            // deleteWorkspace is wrapped in withErrorHandling (db/error-handler.js)
            // — it never rejects, even when the underlying delete fails. It
            // resolves to { success, data } or { success: false, error }, so
            // that's what has to be checked here; a bare `await` + try/catch
            // treated every failure as a success, reloaded anyway, and the
            // workspace was still there after — "deleting" it that never
            // actually stuck.
            const result = await deleteWorkspace(deleteTarget.id);
            if (!result?.success) {
                throw result?.error || new Error('Delete failed');
            }
            console.log(`[WorkspaceList] Deleted workspace: ${deleteTarget.name}`);
            setDeleteTarget(null);

            // Reload the page to refresh the workspace list
            window.location.reload();
        } catch (error) {
            console.error('[WorkspaceList] Failed to delete workspace:', error);
            setDeleteError('Failed to delete workspace. Please try again.');
        } finally {
            setIsDeleting(false);
        }
    };

    // min-height (not height) + no overflow of our own: the mount site in
    // CoolDeskContainer already wraps this in an overflow:auto box, so owning a
    // second scroller here stacked two scrollbars at the same right edge — the
    // wheel and the scrollbar thumb each grabbed a different one. One scroll
    // surface only: the parent's.
    return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: '100%',
            gap: '16px'
        }}>
            {/* Content area — grows, parent scrolls it */}
            <div style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                gap: '24px',
                // Docked sidebar: same right edge as the sections below it.
                paddingRight: showWorkspacePicker ? 0 : '4px',
                minHeight: 0
            }}>
                {showWorkspacePicker ? (
                    <div className="workspace-detail-view" onMouseDown={event => event.stopPropagation()}
                        data-workspace-id={sidebarWorkspace === activeWorkspace ? undefined : sidebarWorkspace?.id}>
                        <header className="sidebar-workspace-heading" {...sidebarHeaderResize}>
                            <img className="sidebar-header-logo" src={sidebarLogo} width="34" height="34" draggable={false} title="Drag to resize Sidebar" alt="CoolDesk Sidebar" />
                            <select className="sidebar-workspace-picker" aria-label={t('wl.all')}
                                value={String(sidebarWorkspace?.id ?? '')}
                                onChange={event => {
                                    const workspace = savedWorkspaces.find(item => String(item.id) === event.target.value);
                                    setSidebarWorkspaceId(workspace?.id ?? null);
                                    setSidebarDetailsOpen(true);
                                    onSidebarWorkspaceSelected?.();
                                    if (workspace) onWorkspaceClick?.(workspace);
                                }}>
                                <option value={ACTIVE_SPACE_ID}>{t('db.active')}</option>
                                {savedWorkspaces.map(workspace => (
                                    <option key={workspace.id} value={String(workspace.id)}>{workspace.name}</option>
                                ))}
                            </select>
                            <button type="button" className="sidebar-control-btn"
                                aria-expanded={sidebarDetailsOpen}
                                aria-label={sidebarDetailsOpen ? 'Close workspace details' : 'Show workspace details'}
                                title={sidebarDetailsOpen ? 'Close workspace details' : 'Show workspace details'}
                                onClick={() => { onSidebarWorkspaceSelected?.(); setSidebarDetailsOpen(open => sidebarView !== 'workspace' || !open); }}>
                                <FontAwesomeIcon icon={sidebarDetailsOpen ? faTimes : faBriefcase} />
                            </button>
                            {sidebarHeaderActions}
                        </header>
                        {sidebarWorkspace && renderSidebarTools?.(sidebarWorkspace)}
                        {sidebarWorkspace && sidebarDetailsOpen && sidebarView === 'workspace' && (
                            <>
                                {renderSidebarEditor?.(sidebarWorkspace)}
                                <WorkspaceCard key={`card:${sidebarWorkspace.id}`} workspace={sidebarWorkspace}
                                    isExpanded compact fullView alwaysExpanded
                                    onOpenFolder={onSidebarOpenFolder}
                                    activeOverview={sidebarWorkspace === activeWorkspace}
                                    readOnly={sidebarWorkspace === activeWorkspace}
                                    onCloseItem={sidebarWorkspace === activeWorkspace ? closeLiveItem : undefined}
                                    onEditWorkspace={sidebarWorkspace === activeWorkspace ? undefined : onEditWorkspace}
                                />
                            </>
                        )}
                    </div>
                ) : activeWorkspace && activeOpen ? (
                    <div
                        className="workspace-detail-view"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <button
                            className="workspace-detail-back"
                            onClick={() => setActiveOpen(false)}
                        >
                            <FontAwesomeIcon icon={faChevronLeft} />
                            {t('wl.all')}
                        </button>
                        <WorkspaceCard
                            workspace={activeWorkspace}
                            onClick={() => setActiveOpen(false)}
                            isExpanded={true}
                            compact={true}
                            fullView={true}
                            readOnly
                            onCloseItem={closeLiveItem}
                        />
                        {isDesktopApp && (
                            <WorkspaceContextPanel workspace={activeWorkspace} compact={isSidebarWidth} />
                        )}
                    </div>
                ) : expandedDetailWorkspace ? (
                    /* Sidebar width: single workspace opened in full, in-depth view.
                       stopPropagation keeps the container's outside-click-close from
                       firing for clicks inside the detail view (e.g. the back button). */
                    <div
                        className="workspace-detail-view"
                        // Whole detail view (card + panel) accepts Finder drops — see WorkspaceFileDrop.
                        data-workspace-id={expandedDetailWorkspace.id}
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <button
                            className="workspace-detail-back"
                            onClick={() => onWorkspaceClick?.(expandedDetailWorkspace)}
                        >
                            <FontAwesomeIcon icon={faChevronLeft} />
                            {t('wl.all')}
                        </button>
                        <WorkspaceCard
                            workspace={expandedDetailWorkspace}
                            onClick={onWorkspaceClick}
                            isExpanded={true}
                            isActive={activeWorkspaceId === expandedDetailWorkspace.id}
                            compact={true}
                            fullView={true}
                            isPinned={pinnedWorkspaces.includes(expandedDetailWorkspace.name)}
                            onPin={() => onTogglePin && onTogglePin(expandedDetailWorkspace.name)}
                            onDelete={handleDeleteWorkspace}
                            onEditWorkspace={onEditWorkspace}
                        />
                        {/* Status / tasks / notes as their own section below the
                            items — keeps them out of the card's layout entirely. */}
                        {isDesktopApp && (
                            <WorkspaceContextPanel workspace={expandedDetailWorkspace} compact={isSidebarWidth} />
                        )}
                    </div>
                ) : (
                    <>
                {/* App Suggestion Banners */}
                {visibleBanners.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {visibleBanners.map(({ workspaceName, apps }) => (
                            <div key={workspaceName} style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '10px',
                                padding: '10px 14px',
                                background: 'var(--bg-secondary, rgba(139, 92, 246, 0.08))',
                                border: '1px solid rgba(139, 92, 246, 0.25)',
                                borderRadius: '10px',
                                fontSize: '12px',
                                color: 'var(--text-primary, #e2e8f0)'
                            }}>
                                <FontAwesomeIcon icon={faRobot} style={{ color: '#8b5cf6', flexShrink: 0, fontSize: '13px' }} />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <span style={{ color: '#8b5cf6', fontWeight: 600 }}>{workspaceName}</span>
                                    <span style={{ color: 'var(--text-secondary, #94a3b8)', margin: '0 4px' }}>—</span>
                                    <span style={{ color: 'var(--text-secondary, #94a3b8)' }}>
                                        {apps.slice(0, 3).map(a => a.name).join(', ')}
                                        {apps.length > 3 && ` +${apps.length - 3} more`}
                                    </span>
                                </div>
                                <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                                    <button
                                        onClick={() => handleAddApps(workspaceName)}
                                        style={{
                                            padding: '4px 10px',
                                            background: '#8b5cf6',
                                            color: '#fff',
                                            border: 'none',
                                            borderRadius: '6px',
                                            fontSize: '11px',
                                            fontWeight: 600,
                                            cursor: 'pointer'
                                        }}
                                    >
                                        <FontAwesomeIcon icon={faDesktop} style={{ marginRight: '4px', fontSize: '10px' }} />
                                        Add {apps.length} app{apps.length !== 1 ? 's' : ''}
                                    </button>
                                    <button
                                        onClick={() => handleDismissAppBanner(workspaceName)}
                                        style={{
                                            padding: '4px 6px',
                                            background: 'transparent',
                                            color: 'var(--text-secondary, #64748b)',
                                            border: '1px solid rgba(100,116,139,0.3)',
                                            borderRadius: '6px',
                                            fontSize: '11px',
                                            cursor: 'pointer'
                                        }}
                                        title={t('wl.dismiss')}
                                    >
                                        <FontAwesomeIcon icon={faTimes} />
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* Apps Mode - Show AppGrid */}
                {activeMode === 'apps' && (
                    <AppGrid
                        onAppLaunch={(app) => {
                            console.log('[WorkspaceList] App launched:', app.name);
                        }}
                    />
                )}

                {/* Workspace Modes */}
                {activeWorkspace && (
                    <div className={viewMode === 'list' ? 'cooldesk-list-view' : ''}>
                        <WorkspaceCard
                            workspace={activeWorkspace}
                            onClick={() => setActiveOpen(true)}
                            compact={viewMode === 'list'}
                            readOnly
                            onCloseItem={closeLiveItem}
                        />
                    </div>
                )}

                {activeMode !== 'apps' && (savedWorkspaces.length > 0 ? (
                    <>
                        {/* Pinned Workspaces Section */}
                        {pinned.length > 0 && (
                            <div>
                                <h3 style={{
                                    fontSize: 'var(--font-2xl, 20px)',
                                    fontWeight: 600,
                                    color: 'var(--text-secondary, #94A3B8)',
                                    fontFamily: defaultFontFamily,
                                    marginBottom: '12px',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.05em',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px'
                                }}>
                                    Pinned ({pinned.length})
                                </h3>
                                <div
                                    className={viewMode === 'list' ? 'cooldesk-list-view' : ''}
                                    style={viewMode === 'grid' ? {
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
                                        gap: '16px'
                                    } : {
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '4px'
                                    }}
                                >
                                    {pinned.map((workspace) => (
                                        <WorkspaceCard
                                            key={workspace.id}
                                            workspace={workspace}
                                            onClick={onWorkspaceClick}
                                            isExpanded={expandedWorkspaceId === workspace.id}
                                            isActive={activeWorkspaceId === workspace.id}
                                            compact={viewMode === 'list'}
                                            isPinned={true}
                                            onPin={() => onTogglePin && onTogglePin(workspace.name)}
                                            onDelete={handleDeleteWorkspace}
                                            onEditWorkspace={onEditWorkspace}
                                        />
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* All Workspaces Section */}
                        {unpinned.length > 0 && (
                            <div>
                                <div style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    marginBottom: '12px'
                                }}>
                                    <h3 style={{
                                        fontSize: 'var(--font-2xl, 20px)',
                                        fontWeight: 600,
                                        color: 'var(--text-secondary, #94A3B8)',
                                        fontFamily: defaultFontFamily,
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.05em',
                                        margin: 0,
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '8px'
                                    }}>
                                        {activeMode === 'all' ? t('wl.all') : t(`wl.mode.${activeMode}`)}
                                        ({filteredUnpinned.length})
                                    </h3>
                                </div>

                                <div
                                    className={viewMode === 'list' ? 'cooldesk-list-view' : ''}
                                    style={viewMode === 'grid' ? {
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
                                        gap: '16px'
                                    } : {
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '4px'
                                    }}
                                >
                                    {filteredUnpinned.slice(0, workspaceLimit).map((workspace, index) => (
                                        <WorkspaceCard
                                            key={workspace.id}
                                            workspace={workspace}
                                            onClick={onWorkspaceClick}
                                            isExpanded={expandedWorkspaceId === workspace.id}
                                            isActive={activeWorkspaceId === workspace.id}
                                            compact={viewMode === 'list'}
                                            isPinned={false}
                                            onPin={() => onTogglePin && onTogglePin(workspace.name)}
                                            onDelete={handleDeleteWorkspace}
                                            onEditWorkspace={onEditWorkspace}
                                            deferAnalytics={index > 3}
                                        />
                                    ))}
                                </div>
                                {filteredUnpinned.length > workspaceLimit ? (
                                    <button className="ws-show-all" onClick={() => setWorkspaceLimit(Infinity)}>
                                        {t('wl.showAll', { n: filteredUnpinned.length })}
                                    </button>
                                ) : filteredUnpinned.length > initialLimit && (
                                    <button className="ws-show-all" onClick={() => setWorkspaceLimit(initialLimit)}>
                                        {t('wl.showFewer')}
                                    </button>
                                )}

                            </div>
                        )}

                    </>
                ) : (
                    <div style={{
                        flex: 1,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '16px',
                        color: 'var(--text-secondary, #64748B)',
                        textAlign: 'center',
                        minHeight: '200px'
                    }}>
                        <div style={{ fontSize: '40px', opacity: 0.3 }}>📁</div>
                        <div>
                            <div style={{
                                fontSize: 'var(--font-lg, 14px)',
                                fontWeight: 500,
                                marginBottom: '4px'
                            }}>
                                {t('wl.none')}
                            </div>
                            <div style={{ fontSize: 'var(--font-sm, 12px)' }}>
                                {t('wl.noneHint')}
                            </div>
                        </div>
                    </div>
                )
                )}
                    </>
                )}
            </div>
            {/* Share Modal */}
            <ShareToTeamModal
                isOpen={isShareModalOpen}
                onClose={() => setIsShareModalOpen(false)}
                contextWorkspace={savedWorkspaces.find(w => w.id === activeWorkspaceId)}
            />
            {/* Delete-workspace confirmation — see deleteTarget above for why
                this replaces window.confirm(). */}
            {deleteTarget && createPortal(
                <div
                    style={{
                        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                        background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(8px)',
                        zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontFamily: "'Inter', sans-serif"
                    }}
                    onClick={() => { if (!isDeleting) setDeleteTarget(null); }}
                >
                    <div
                        style={{
                            width: 400, background: '#0f172a', borderRadius: 16,
                            border: '1px solid rgba(255,255,255,0.1)', padding: 24,
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div style={{ fontSize: 16, fontWeight: 600, color: '#fff', marginBottom: 8 }}>
                            {t('wl.deleteQ', { name: deleteTarget.name })}
                        </div>
                        <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.6)', lineHeight: 1.5 }}>
                            {t('wl.cantUndo')}
                        </div>
                        {deleteError && (
                            <div style={{ fontSize: 12.5, color: '#f87171', marginTop: 12 }}>{deleteError}</div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
                            <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setDeleteTarget(null)}
                                style={{
                                    padding: '8px 16px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)',
                                    background: 'transparent', color: 'rgba(255,255,255,0.85)', fontSize: 13,
                                    fontWeight: 500, cursor: isDeleting ? 'default' : 'pointer',
                                }}
                            >
                                {t('wl.cancel')}
                            </button>
                            <button
                                type="button"
                                disabled={isDeleting}
                                onClick={confirmDeleteWorkspace}
                                style={{
                                    padding: '8px 16px', borderRadius: 8, border: 'none',
                                    background: '#ef4444', color: '#fff', fontSize: 13, fontWeight: 600,
                                    cursor: isDeleting ? 'default' : 'pointer', opacity: isDeleting ? 0.7 : 1,
                                }}
                            >
                                {isDeleting ? t('wl.deleting') : t('wl.delete')}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}
