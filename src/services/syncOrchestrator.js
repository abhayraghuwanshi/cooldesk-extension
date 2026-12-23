/**
 * Unified Sync Orchestrator
 * Handles bidirectional sync between Browser Extension ↔ Electron App
 *
 * Data Flow:
 * 1. Local Change → IndexedDB → Sync Queue → Host API / IPC
 * 2. Remote Change → WebSocket/IPC Event → Merge → IndexedDB → UI Update
 */

import {
    getDashboard,
    getSettings as getSettingsDB, // used for pins
    getUIState,
    listAllUrlNotes,
    listDailyMemory,
    listNotes,
    listPins,
    listScrapedChats,
    listScrapingConfigs,
    listWorkspaces,
    putActivityTimeSeriesEvent,
    saveDailyMemory,
    saveDashboard,
    saveNote,
    saveScrapedChat,
    saveScrapingConfig,
    saveSettings as saveSettingsDB,
    saveUIState,
    saveUrlNote,
    saveWorkspace,
    upsertPing
} from '../db/index';
import { getEnvironment, isElectronApp, isExtension } from './environmentDetector';
import {
    getHostDailyMemory,
    getHostDashboard,
    getHostNotes,
    getHostPins,
    getHostScrapedChats,
    getHostScrapedConfigs,
    getHostSettings,
    getHostTabs,
    getHostUiState,
    getHostUrlNotes,
    getHostUrls,
    getHostWorkspaces,
    setHostDailyMemory,
    setHostDashboard,
    setHostNotes,
    setHostPins,
    setHostScrapedChats,
    setHostScrapedConfigs,
    setHostSettings,
    setHostTabs,
    setHostUiState,
    setHostUrlNotes,
    setHostUrls,
    setHostWorkspaces
} from './extensionApi';
import { getDeviceId, isHostSyncEnabled, loadSyncConfig, detectBrowser } from './syncConfig';
import { syncWebSocket } from './syncWebSocket';

// True only for browser web activity (http/https url). Desktop-app focus events
// synced from the app carry a file-path/.exe url and an `appName`; those belong
// to the app's /activity/app-usage surface, not the extension's web-activity DB.
function isWebActivity(activity) {
    if (!activity || typeof activity !== 'object') return false;
    if (activity.appName) return false;
    const url = activity.url;
    return typeof url === 'string' && /^https?:\/\//i.test(url);
}

// Simple hash function for change detection
function simpleHash(data) {
    const str = JSON.stringify(data);
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert to 32bit integer
    }
    return hash.toString(16);
}

class SyncOrchestrator {
    constructor() {
        this.pendingChanges = new Map();
        this.syncInProgress = false;
        // Counter, not a boolean: multiple remote update handlers (IPC/WS
        // events for different types) can be in flight concurrently. With a
        // plain boolean, the first handler to finish clears the flag in its
        // `finally` while a second handler is still applying its update,
        // opening a window where handleDbChange() treats us as idle and
        // pushes local changes mid-merge. `> 0` (checked via truthiness below)
        // stays true as long as at least one handler is still running.
        this.isApplyingRemoteUpdate = 0;
        // Incoming remote pushes (IPC/WS) that arrived while fullSync() was
        // running, keyed by event name so a later push for the same type
        // supersedes an earlier queued one. See _queueOrRunRemoteUpdate() and
        // the comment on fullSync() for why these must be deferred rather than
        // applied immediately or dropped.
        this.pendingRemoteUpdates = new Map();
        this.lastSyncTime = {};
        this.lastPushTime = {}; // Track when we last pushed each data type
        this.lastPushHash = {}; // Track hash of last pushed data to skip unchanged
        this.lastReceivedHash = {}; // Track hash of last received data to skip unchanged
        this.lastFullSyncTime = 0; // Track when we last did a full sync
        // Delta sync watermarks, split by direction (see getChangedItems/
        // updateDeltaTimestamp/confirmDeltaPushed below). A single shared map here
        // used to cause two bugs:
        //  (a) the outbound cursor was advanced to Date.now() the instant
        //      getChangedItems() was called, before pushChanges() even ran - so a
        //      failed push still marked the changed item "synced" and it silently
        //      dropped out of all future delta pushes until edited again.
        //  (b) inbound and outbound cursors lived under the same map key, so an
        //      unrelated *inbound* update (e.g. workspace "Social" arriving from
        //      another device) could bump the watermark past a still-unpushed
        //      *local* edit to a different item (e.g. workspace "Work"),
        //      permanently excluding "Work"'s edit from delta pushes.
        // outbound[type]: newest local item timestamp we've *confirmed* the
        //   server received (advanced only by confirmDeltaPushed, after a push
        //   reports success).
        // inbound[type]: newest remote item timestamp we've applied locally
        //   (advanced by updateDeltaTimestamp, right after a remote update merges in).
        this.outboundDeltaTimestamp = {};
        this.inboundDeltaTimestamp = {};
        this.listeners = new Set();
        this.initialized = false;
        this.syncInterval = null;
        this.tabDebounceTimer = null;
        this.tabEventListeners = []; // Store references for cleanup
        this.wsEventUnsubscribers = []; // Store WebSocket unsubscribe functions
        this.dbChannels = []; // Store BroadcastChannel references
        this.PUSH_DEBOUNCE_MS = 5000; // Minimum time between pushes of same type (5s to prevent sync loops)
        this.FULL_SYNC_DEBOUNCE_MS = 30000; // Minimum 30s between full syncs
        this.USE_DELTA_SYNC = true; // Enable delta sync for efficiency
    }

    /**
     * Check if data has changed since last push
     * @returns {boolean} true if data changed, false if identical
     */
    hasDataChanged(type, data) {
        const currentHash = simpleHash(data);
        const lastHash = this.lastPushHash[type];

        if (currentHash === lastHash) {
            return false; // No change
        }

        this.lastPushHash[type] = currentHash;
        return true; // Changed
    }

    /**
     * Check if received data has changed since last receive
     * @returns {boolean} true if data changed, false if identical
     */
    hasReceivedDataChanged(type, data) {
        const currentHash = simpleHash(data);
        const lastHash = this.lastReceivedHash[type];

        if (currentHash === lastHash) {
            return false; // No change, skip processing
        }

        this.lastReceivedHash[type] = currentHash;
        return true; // Changed
    }

    /**
     * Filter items that changed since our last *confirmed* outbound push (for
     * delta sync). Does NOT advance any watermark - this is a read-only query.
     * Callers must call confirmDeltaPushed() themselves once pushChanges()
     * reports the items actually reached the server; otherwise a failed push
     * would silently drop the item from all future delta syncs.
     * @param {Array} items - All items
     * @param {string} type - Data type for timestamp tracking
     * @returns {Array} Items that changed since last confirmed push
     */
    getChangedItems(items, type) {
        if (!this.USE_DELTA_SYNC || !Array.isArray(items)) {
            return items; // Fall back to full sync
        }

        const lastSync = this.outboundDeltaTimestamp[type] || 0;
        const changed = items.filter(item => {
            const itemTime = item.updatedAt || item.createdAt || item.scrapedAt || 0;
            return itemTime > lastSync;
        });

        // If nothing changed, return empty array (skip sync)
        // If more than 50% changed, send all (might as well do full sync)
        if (changed.length === 0) {
            return []; // Nothing to sync
        }
        if (changed.length > items.length * 0.5) {
            return items; // Too many changes, send full
        }

        console.log(`[SyncOrchestrator] Delta sync ${type}: ${changed.length}/${items.length} changed`);
        return changed;
    }

    /**
     * Advance the OUTBOUND delta-sync watermark for `type` after pushChanges()
     * has reported success for `items` (see pushChanges' comment on what "success"
     * means for the WebSocket path vs. HTTP). Must be called with exactly the
     * items that were actually included in that push - NOT the full local list -
     * since anything newer than what was pushed must remain eligible for the
     * next attempt.
     */
    confirmDeltaPushed(type, items) {
        if (!Array.isArray(items) || items.length === 0) return;

        let maxTime = this.outboundDeltaTimestamp[type] || 0;
        for (const item of items) {
            const itemTime = item.updatedAt || item.createdAt || item.scrapedAt || 0;
            if (itemTime > maxTime) maxTime = itemTime;
        }
        this.outboundDeltaTimestamp[type] = maxTime;
    }

    /**
     * Update local INBOUND timestamp after receiving remote data. This is
     * intentionally a separate watermark from the outbound one (see
     * inboundDeltaTimestamp/outboundDeltaTimestamp in the constructor) so that
     * applying a remote update for one item can never mask a still-unpushed
     * local edit to a different item.
     */
    updateDeltaTimestamp(type, items) {
        if (!Array.isArray(items) || items.length === 0) return;

        // Find the most recent timestamp in received items
        let maxTime = 0;
        for (const item of items) {
            const itemTime = item.updatedAt || item.createdAt || item.scrapedAt || 0;
            if (itemTime > maxTime) maxTime = itemTime;
        }

        // Update our sync timestamp
        if (maxTime > 0) {
            this.inboundDeltaTimestamp[type] = Math.max(
                this.inboundDeltaTimestamp[type] || 0,
                maxTime
            );
        }
    }

    /**
     * Initialize sync based on environment
     */
    async init() {
        if (this.initialized) return;

        // Ensure sync config is loaded from storage first
        await loadSyncConfig();

        const env = getEnvironment();
        console.log('[SyncOrchestrator] Initializing for environment:', env);
        console.log('[SyncOrchestrator] Host sync enabled:', isHostSyncEnabled());
        console.log('[SyncOrchestrator] isExtension:', isExtension());
        console.log('[SyncOrchestrator] isElectronApp:', isElectronApp());

        if (isElectronApp()) {
            this.initElectronSync();
        } else if (isExtension() && isHostSyncEnabled()) {
            await this.initExtensionSync();
        } else if (isHostSyncEnabled()) {
            // Browser mode with host sync enabled - still try to connect
            console.log('[SyncOrchestrator] Browser mode with host sync, attempting connection');
            await this.initExtensionSync();
        } else {
            console.log('[SyncOrchestrator] Sync initialization skipped (disabled or unknown environment)');
        }

        this.initialized = true;
        console.log('[SyncOrchestrator] Initialization complete');
    }

    /**
     * Route an incoming remote push (IPC or WS) through either immediate
     * application or deferral, depending on whether fullSync() currently owns
     * the read-merge-write cycle for local storage.
     *
     * Why deferral is needed: fullSync() does its own read(local)+pull(remote)
     * -merge-write(local)-push(remote) cycle per type, guarded only by
     * `syncInProgress`. That flag is NOT checked by these incoming-push
     * handlers, so a WS/IPC push for e.g. "workspaces" landing mid-cycle used to
     * run a second, fully concurrent read-merge-write against the same
     * IndexedDB store - whichever save finished last would win, silently
     * clobbering the other.
     *
     * Why deferral (not just skipping) is safe: fullSync()'s own *pull* step for
     * a type happens strictly before that type's local save completes, so a
     * push landing after the pull started is never guaranteed to be reflected
     * in what fullSync() already read - dropping it would lose data. Deferring
     * and replaying it once fullSync() releases `syncInProgress` guarantees it
     * gets applied against the post-fullSync local state instead, with no
     * update ever silently lost. (Separately: the sidecar server itself *is*
     * internally consistent - src-tauri/src/sidecar/handlers.rs
     * save_and_broadcast_excluding() always completes the write to the shared
     * Arc<RwLock<SyncData>> before broadcasting, and GET handlers read from
     * that same lock - so any pull issued after a broadcast is received is
     * guaranteed to reflect it. That guarantee is about server-side ordering
     * between "broadcast" and "a later pull"; it does not by itself make it
     * safe to just drop a push that raced fullSync's *earlier* pull, which is
     * why we queue-and-replay rather than rely on that alone.)
     */
    _queueOrRunRemoteUpdate(event, handler, data) {
        if (this.syncInProgress) {
            console.log(`[SyncOrchestrator] Deferring ${event} update (fullSync in progress)`);
            this.pendingRemoteUpdates.set(event, { handler, data });
            return Promise.resolve();
        }
        return this._runRemoteHandler(handler, data);
    }

    async _runRemoteHandler(handler, data) {
        this.isApplyingRemoteUpdate++;
        try {
            await handler(data);
        } finally {
            this.isApplyingRemoteUpdate--;
        }
    }

    /**
     * Replay remote updates that were deferred while fullSync() was running.
     * Loops (rather than draining once) because a push can land again while an
     * earlier deferred one is being applied - `syncInProgress` is still true
     * for the whole duration this is called from fullSync()'s finally block, so
     * any such push re-queues instead of running concurrently with the replay.
     */
    async _flushPendingRemoteUpdates() {
        while (this.pendingRemoteUpdates.size > 0) {
            const pending = Array.from(this.pendingRemoteUpdates.values());
            this.pendingRemoteUpdates.clear();
            for (const { handler, data } of pending) {
                try {
                    await this._runRemoteHandler(handler, data);
                } catch (e) {
                    console.warn('[SyncOrchestrator] Failed to apply deferred remote update:', e);
                }
            }
        }
    }

    /**
     * Electron app: Use IPC for sync
     */
    initElectronSync() {
        if (!window.electronAPI) {
            console.warn('[SyncOrchestrator] electronAPI not available');
            return;
        }

        console.log('[SyncOrchestrator] Setting up Electron IPC sync');

        // Setup database change listeners to push local changes to main process
        this.setupDbListeners();

        // Do initial data pull from main process
        this.pullInitialDataFromMain();

        // Listen for remote changes via IPC events
        const eventMap = {
            'workspaces-updated': (data) => this.handleRemoteWorkspacesUpdate(data),
            'urls-updated': (data) => this.handleRemoteUrlsUpdate(data),
            'settings-updated': (data) => this.handleRemoteSettingsUpdate(data),
            'tabs-updated': (data) => this.handleRemoteTabsUpdate(data),
            'notes-updated': (data) => this.handleRemoteNotesUpdate(data),
            'url-notes-updated': (data) => this.handleRemoteUrlNotesUpdate(data),
            'pins-updated': (data) => this.handleRemotePinsUpdate(data),
            'scraped-chats-updated': (data) => this.handleRemoteScrapedChatsUpdate(data),
            'scraped-configs-updated': (data) => this.handleRemoteScrapedConfigsUpdate(data),
            'daily-memory-updated': (data) => this.handleRemoteDailyMemoryUpdate(data),
            'ui-state-updated': (data) => this.handleRemoteUiStateUpdate(data),
            'dashboard-updated': (data) => this.handleRemoteDashboardUpdate(data),
            'sync-complete': (data) => this.notifyListeners('sync-complete', data)
        };

        Object.entries(eventMap).forEach(([event, handler]) => {
            window.electronAPI.subscribe(event, async (data) => {
                console.log(`[SyncOrchestrator] ${event} from IPC`);
                await this._queueOrRunRemoteUpdate(event, handler, data);
            });
        });
    }

    /**
     * Pull initial data from Electron main process on startup
     */
    async pullInitialDataFromMain() {
        if (!window.electronAPI) return;

        console.log('[SyncOrchestrator] Pulling initial data from Electron main process');

        try {
            // Pull all data types from main process via IPC
            const dataFetchers = [
                { type: 'workspaces', getter: 'getWorkspaces', handler: this.handleRemoteWorkspacesUpdate.bind(this) },
                { type: 'notes', getter: 'getNotes', handler: this.handleRemoteNotesUpdate.bind(this) },
                { type: 'url-notes', getter: 'getUrlNotes', handler: this.handleRemoteUrlNotesUpdate.bind(this) },
                { type: 'pins', getter: 'getPins', handler: this.handleRemotePinsUpdate.bind(this) },
                { type: 'scraped-chats', getter: 'getScrapedChats', handler: this.handleRemoteScrapedChatsUpdate.bind(this) },
                { type: 'scraped-configs', getter: 'getScrapedConfigs', handler: this.handleRemoteScrapedConfigsUpdate.bind(this) },
                { type: 'daily-memory', getter: 'getDailyMemory', handler: this.handleRemoteDailyMemoryUpdate.bind(this) },
                { type: 'settings', getter: 'getSettings', handler: this.handleRemoteSettingsUpdate.bind(this) },
                { type: 'ui-state', getter: 'getUiState', handler: this.handleRemoteUiStateUpdate.bind(this) },
                { type: 'dashboard', getter: 'getDashboard', handler: this.handleRemoteDashboardUpdate.bind(this) },
                { type: 'tabs', getter: 'getTabs', handler: this.handleRemoteTabsUpdate.bind(this) }
            ];

            for (const { type, getter, handler } of dataFetchers) {
                try {
                    if (typeof window.electronAPI[getter] === 'function') {
                        const data = await window.electronAPI[getter]();
                        if (data && (Array.isArray(data) ? data.length > 0 : Object.keys(data).length > 0)) {
                            console.log(`[SyncOrchestrator] Pulled ${type}:`, Array.isArray(data) ? data.length : 'object');
                            await handler(data);
                        }
                    }
                } catch (err) {
                    console.warn(`[SyncOrchestrator] Failed to pull ${type}:`, err);
                }
            }

            console.log('[SyncOrchestrator] Initial data pull complete');
        } catch (error) {
            console.error('[SyncOrchestrator] Error pulling initial data:', error);
        }
    }

    /**
     * Extension: Use HTTP/WebSocket for sync
     */
    async initExtensionSync() {
        console.log('[SyncOrchestrator] Setting up Extension WebSocket sync (initExtensionSync called)');
        console.log('[SyncOrchestrator] Setting up Extension WebSocket sync');

        // Connect to WebSocket
        const connected = await syncWebSocket.connect();

        if (connected) {
            // Listen for remote changes
            const wsEvents = {
                'workspaces': (data) => this.handleRemoteWorkspacesUpdate(data),
                'urls': (data) => this.handleRemoteUrlsUpdate(data),
                'settings': (data) => this.handleRemoteSettingsUpdate(data),
                'tabs': (data) => this.handleRemoteTabsUpdate(data),
                'notes': (data) => this.handleRemoteNotesUpdate(data),
                'url-notes': (data) => this.handleRemoteUrlNotesUpdate(data),
                'pins': (data) => this.handleRemotePinsUpdate(data),
                'scraped-chats': (data) => this.handleRemoteScrapedChatsUpdate(data),
                'scraped-configs': (data) => this.handleRemoteScrapedConfigsUpdate(data),
                'daily-memory': (data) => this.handleRemoteDailyMemoryUpdate(data),
                'ui-state': (data) => this.handleRemoteUiStateUpdate(data),
                'dashboard': (data) => this.handleRemoteDashboardUpdate(data),
                'activity': (data) => this.handleRemoteActivityUpdate(data),
                'sync-state': (data) => this.handleSyncState(data),
                'sync-complete': (data) => this.notifyListeners('sync-complete', data)
                // Note: jump-to-tab is handled directly in syncWebSocket.js
            };

            // Store unsubscribe functions for cleanup
            Object.entries(wsEvents).forEach(([event, handler]) => {
                const wrappedHandler = async (data) => {
                    await this._queueOrRunRemoteUpdate(event, handler, data);
                };
                const unsubscribe = syncWebSocket.on(event, wrappedHandler);
                if (typeof unsubscribe === 'function') {
                    this.wsEventUnsubscribers.push(unsubscribe);
                }
            });

            // FIRST: Push tabs immediately - this is what users see first in the app
            if (isExtension()) {
                console.log('[SyncOrchestrator] Pushing tabs FIRST (highest priority)...');
                // Initial sync with retry - service worker may not have chrome.tabs ready immediately
                this._initialTabSync();
            }

            // THEN: Full sync for other data (workspaces, notes, etc.) - runs in background
            // But ONLY if we haven't synced recently (prevents sync storms on reconnect)
            const now = Date.now();
            const timeSinceLastFullSync = now - this.lastFullSyncTime;
            if (timeSinceLastFullSync > this.FULL_SYNC_DEBOUNCE_MS) {
                console.log('[SyncOrchestrator] Connection established, starting full sync...');
                this.fullSync().catch(err => console.error('[SyncOrchestrator] Initial full sync failed:', err));
            } else {
                console.log(`[SyncOrchestrator] Skipping full sync (last sync ${Math.round(timeSinceLastFullSync / 1000)}s ago)`);
            }
        }

        // Periodic sync as fallback (every 60 seconds - reduced from 30s for performance)
        this.syncInterval = setInterval(() => {
            if (isHostSyncEnabled() && !this.syncInProgress) {
                this.periodicSync();
            }
        }, 60000);

        // Also sync tabs specifically every 30 seconds for reliability
        if (isExtension()) {
            this.tabSyncInterval = setInterval(async () => {
                if (isHostSyncEnabled()) {
                    try {
                        await this.syncLocalTabs();
                    } catch (e) {
                        // Already logged in syncLocalTabs, just prevent unhandled rejection
                    }
                }
            }, 30000);
        }

        // Tab Event Listeners - only in extension context
        if (isExtension() && chrome.tabs) {
            const tabEvents = [
                chrome.tabs.onCreated,
                chrome.tabs.onUpdated,
                chrome.tabs.onRemoved,
                chrome.tabs.onActivated,
                chrome.tabs.onMoved,
                chrome.tabs.onDetached,
                chrome.tabs.onAttached
            ];

            // Throttled tab sync - only sync every 5 seconds max to prevent cascading updates
            let lastTabSync = 0;
            const SYNC_THROTTLE_MS = 5000; // 5 seconds minimum between syncs

            const debouncedSyncTabs = () => {
                if (this.tabDebounceTimer) clearTimeout(this.tabDebounceTimer);

                const now = Date.now();
                const timeSinceLastSync = now - lastTabSync;

                // If we synced recently, schedule for later
                const delay = timeSinceLastSync < SYNC_THROTTLE_MS
                    ? SYNC_THROTTLE_MS - timeSinceLastSync + 100
                    : 2000; // 2s debounce (up from 1s)

                this.tabDebounceTimer = setTimeout(async () => {
                    lastTabSync = Date.now();
                    try {
                        await this.syncLocalTabs();
                    } catch (e) {
                        // Already logged in syncLocalTabs
                    }
                }, delay);
            };

            // Store listener references for cleanup
            tabEvents.forEach(evt => {
                if (evt && evt.addListener) {
                    evt.addListener(debouncedSyncTabs);
                    this.tabEventListeners.push({ event: evt, handler: debouncedSyncTabs });
                }
            });
        }

        // --- Database Change Listeners (BroadcastChannel) ---
        this.setupDbListeners();
    }

    setupDbListeners() {
        // Extension only syncs: workspaces, pins, settings, ui-state
        // App-only: notes, url-notes, scraped-chats, scraped-configs, daily-memory, dashboard
        const isExt = isExtension();

        let channels = [
            { name: 'ws_db_changes', events: ['workspacesChanged', 'pinsChanged'] },
            { name: 'settings_db_changes', events: ['settingsChanged'] },
            { name: 'ui_state_db_changes', events: ['uiStateChanged'] }
        ];

        // App-only channels (not needed in extension)
        if (!isExt) {
            channels = channels.concat([
                { name: 'ws_db_changes', events: ['dailyMemoryChanged', 'dailyNotesChanged'] },
                { name: 'dashboard_db_changes', events: ['dashboardChanged'] },
                { name: 'scraped_chats_db_changes', events: ['scrapedChatsChanged'] },
                { name: 'scraped_configs_db_changes', events: ['scrapedConfigsChanged'] },
                { name: 'notes_db_changes', events: ['notesChanged'] },
                { name: 'url_notes_db_changes', events: ['urlNotesChanged'] }
            ]);
        }

        this.dbChannels = channels.map(({ name, events }) => {
            const bc = new BroadcastChannel(name);
            bc.onmessage = (ev) => {
                if (events.includes(ev.data.type)) {
                    this.handleDbChange(ev.data.type, ev.data);
                }
            };
            return bc;
        });
    }

    async handleDbChange(type, data) {
        // In Electron mode, always sync to main process
        // In extension mode, check if host sync is enabled
        const shouldSync = isElectronApp() || isHostSyncEnabled();
        if (!shouldSync || this.syncInProgress || this.isApplyingRemoteUpdate) return;

        // App-only sync types - skip in extension
        const appOnlyTypes = ['dashboardChanged', 'scrapedChatsChanged', 'scrapedConfigsChanged',
                             'notesChanged', 'urlNotesChanged', 'dailyMemoryChanged'];
        if (isExtension() && appOnlyTypes.includes(type)) {
            return; // Skip app-only syncs in extension
        }

        // Map DB event type to sync type for consistent debounce tracking
        const syncTypeMap = {
            'workspacesChanged': 'workspaces',
            'pinsChanged': 'pins',
            'settingsChanged': 'settings',
            'dashboardChanged': 'dashboard',
            'scrapedChatsChanged': 'scraped-chats',
            'scrapedConfigsChanged': 'scraped-configs',
            'notesChanged': 'notes',
            'urlNotesChanged': 'url-notes',
            'dailyMemoryChanged': 'daily-memory',
            'uiStateChanged': 'ui-state'
        };
        const syncType = syncTypeMap[type] || type;

        // Debounce: skip if we pushed this type recently
        const now = Date.now();
        const lastPush = this.lastPushTime[syncType] || 0;
        if (now - lastPush < this.PUSH_DEBOUNCE_MS) {
            // console.log(`[SyncOrchestrator] Skipping ${type} push (debounced)`);
            return;
        }

        console.log('[SyncOrchestrator] DB change detected:', type);

        try {
            switch (type) {
                case 'workspacesChanged':
                    const workspaces = await listWorkspaces();
                    const wsArray = Array.isArray(workspaces) ? workspaces : [];
                    const changedWs = this.getChangedItems(wsArray, 'workspaces');
                    if (changedWs.length > 0) {
                        const wsPushResult = await this.pushChanges('workspaces', changedWs, { delta: true });
                        // Only mark these items "synced" once the push actually
                        // succeeded - a failure must leave them eligible for retry.
                        if (wsPushResult?.ok) this.confirmDeltaPushed('workspaces', changedWs);
                    }
                    break;
                case 'pinsChanged':
                    // { success, data } wrapper (withErrorHandling) — not an
                    // array, so this used to push nothing on every pin change.
                    const pins = await listPins({ limit: 1000 });
                    const pinsArray = pins?.success ? (pins.data || []) : (Array.isArray(pins) ? pins : []);
                    const changedPins = this.getChangedItems(pinsArray, 'pins');
                    if (changedPins.length > 0) {
                        const pinsPushResult = await this.pushChanges('pins', changedPins, { delta: true });
                        if (pinsPushResult?.ok) this.confirmDeltaPushed('pins', changedPins);
                    }
                    break;
                case 'settingsChanged':
                    const settings = await getSettingsDB();
                    await this.pushChanges('settings', settings || {});
                    break;
                case 'dashboardChanged':
                    const dashboard = await getDashboard();
                    await this.pushChanges('dashboard', dashboard || {});
                    break;
                case 'scrapedChatsChanged':
                    const chats = await listScrapedChats();
                    const chatsArray = Array.isArray(chats) ? chats : [];
                    const changedChats = this.getChangedItems(chatsArray, 'scraped-chats');
                    if (changedChats.length > 0) {
                        const chatsPushResult = await this.pushChanges('scraped-chats', changedChats, { delta: true });
                        if (chatsPushResult?.ok) this.confirmDeltaPushed('scraped-chats', changedChats);
                    }
                    break;
                case 'scrapedConfigsChanged':
                    const configs = await listScrapingConfigs();
                    const configsArray = Array.isArray(configs) ? configs : [];
                    const changedConfigs = this.getChangedItems(configsArray, 'scraped-configs');
                    if (changedConfigs.length > 0) {
                        const configsPushResult = await this.pushChanges('scraped-configs', changedConfigs, { delta: true });
                        if (configsPushResult?.ok) this.confirmDeltaPushed('scraped-configs', changedConfigs);
                    }
                    break;
                case 'notesChanged':
                    if (!isExtension()) {
                        const notes = await listNotes();
                        const notesArray = Array.isArray(notes) ? notes : [];
                        const changedNotes = this.getChangedItems(notesArray, 'notes');
                        if (changedNotes.length > 0) {
                            const notesPushResult = await this.pushChanges('notes', changedNotes, { delta: true });
                            if (notesPushResult?.ok) this.confirmDeltaPushed('notes', changedNotes);
                        }
                    }
                    break;
                case 'urlNotesChanged':
                    if (!isExtension()) {
                        const urlNotes = await listAllUrlNotes();
                        const urlNotesArray = Array.isArray(urlNotes) ? urlNotes : [];
                        const changedUrlNotes = this.getChangedItems(urlNotesArray, 'url-notes');
                        if (changedUrlNotes.length > 0) {
                            const urlNotesPushResult = await this.pushChanges('url-notes', changedUrlNotes, { delta: true });
                            if (urlNotesPushResult?.ok) this.confirmDeltaPushed('url-notes', changedUrlNotes);
                        }
                    }
                    break;
                case 'dailyMemoryChanged':
                    const memories = await listDailyMemory();
                    const memoriesArray = Array.isArray(memories) ? memories : [];
                    const changedMemories = this.getChangedItems(memoriesArray, 'daily-memory');
                    if (changedMemories.length > 0) {
                        const memoriesPushResult = await this.pushChanges('daily-memory', changedMemories, { delta: true });
                        if (memoriesPushResult?.ok) this.confirmDeltaPushed('daily-memory', changedMemories);
                    }
                    break;
                case 'uiStateChanged':
                    const uiState = await getUIState();
                    await this.pushChanges('ui-state', uiState || {});
                    break;
            }
        } catch (e) {
            console.warn(`[SyncOrchestrator] Failed to sync changes for ${type}:`, e);
        }
    }

    /**
     * Initial tab sync with retry logic
     * Service workers may not have chrome.tabs ready immediately on startup
     */
    async _initialTabSync() {
        const maxRetries = 3;
        const delays = [0, 500, 1500]; // Immediate, then 500ms, then 1.5s

        for (let attempt = 0; attempt < maxRetries; attempt++) {
            if (delays[attempt] > 0) {
                await new Promise(r => setTimeout(r, delays[attempt]));
            }

            try {
                console.log(`[SyncOrchestrator] Initial tab sync attempt ${attempt + 1}/${maxRetries}`);
                await this.syncLocalTabs(true); // Force sync, bypass change detection
                console.log('[SyncOrchestrator] Initial tab sync successful');
                return; // Success, exit retry loop
            } catch (e) {
                console.warn(`[SyncOrchestrator] Initial tab sync attempt ${attempt + 1} failed:`, e.message);
                if (attempt === maxRetries - 1) {
                    console.error('[SyncOrchestrator] All initial tab sync attempts failed');
                }
            }
        }
    }

    /**
     * Detect browser type from user agent
     */
    detectBrowser() {
        // One detector for the whole app: this label rides along with every tab and
        // decides which browser's window the desktop app focuses on a jump. Calling
        // Brave "chrome" here is what made jumps focus the wrong browser.
        return detectBrowser();
    }

    /**
     * Sync local tabs to remote
     * @param {boolean} force - Force sync even if no changes detected (for initial sync)
     */
    async syncLocalTabs(force = false) {
        if (!isHostSyncEnabled()) {
            console.log('[SyncOrchestrator] syncLocalTabs: host sync disabled');
            return;
        }
        // Only sync tabs from extension context, not Electron
        if (!isExtension()) {
            console.log('[SyncOrchestrator] syncLocalTabs: not extension context');
            return;
        }

        try {
            const tabs = await chrome.tabs.query({});
            if (!Array.isArray(tabs)) {
                console.warn('[SyncOrchestrator] syncLocalTabs: chrome.tabs.query returned non-array:', tabs);
                return;
            }

            const browser = this.detectBrowser();

            const cleanTabs = tabs
                .filter(t => t && t.url && !t.url.startsWith('chrome://') && !t.url.startsWith('edge://'))
                .map(t => ({
                    id: t.id,
                    url: t.url,
                    title: t.title || '',
                    active: t.active || false,
                    favIconUrl: '', // Skip favicons to reduce payload size
                    windowId: t.windowId,
                    browser: browser
                }));

            // Skip sync if no tabs changed (compare count as quick check)
            // But force sync if explicitly requested (initial sync)
            if (!force && this._lastTabCount === cleanTabs.length && this._lastTabUrls === cleanTabs.map(t => t.url).join('|')) {
                return; // No change, skip sync
            }
            this._lastTabCount = cleanTabs.length;
            this._lastTabUrls = cleanTabs.map(t => t.url).join('|');

            if (cleanTabs.length > 0) {
                console.log(`[SyncOrchestrator] Pushing ${cleanTabs.length} tabs to server${force ? ' (forced)' : ''}`);
                // Forward `force` so a forced sync (initial load, alarm heartbeat)
                // bypasses pushChanges' own hasDataChanged() skip, not just the
                // count/url check above.
                await this.pushChanges('tabs', cleanTabs, { force });
            } else {
                console.log('[SyncOrchestrator] syncLocalTabs: no valid tabs to sync');
            }
        } catch (e) {
            console.warn('[SyncOrchestrator] Failed to sync local tabs:', e);
            throw e; // Re-throw so callers can handle retry
        }
    }

    /**
     * Handle full sync state from server
     */
    async handleSyncState(data) {
        if (!data) return;

        // Skip if we just processed a sync-state (prevents repeated processing)
        if (!this.hasReceivedDataChanged('sync-state', data)) {
            // console.log('[SyncOrchestrator] Skipping sync-state (unchanged)');
            return;
        }

        try {
            const handlers = {
                workspaces: this.handleRemoteWorkspacesUpdate,
                urls: this.handleRemoteUrlsUpdate,
                settings: this.handleRemoteSettingsUpdate,
                tabs: this.handleRemoteTabsUpdate,
                notes: this.handleRemoteNotesUpdate,
                urlNotes: this.handleRemoteUrlNotesUpdate,
                pins: this.handleRemotePinsUpdate,
                scrapedChats: this.handleRemoteScrapedChatsUpdate,
                scrapedConfigs: this.handleRemoteScrapedConfigsUpdate,
                dailyMemory: this.handleRemoteDailyMemoryUpdate,
                uiState: this.handleRemoteUiStateUpdate,
                dashboard: this.handleRemoteDashboardUpdate
            };

            for (const [key, handler] of Object.entries(handlers)) {
                if (data[key]) {
                    await handler.call(this, data[key]);
                }
            }
        } catch (error) {
            console.error('[SyncOrchestrator] Error handling sync state:', error);
        }
    }

    /**
     * Generic merge and save helper
     * Supports delta sync - only saves items that are actually newer
     */
    async handleGenericUpdate(remoteData, listFn, saveFn, type) {
        if (!Array.isArray(remoteData)) return;

        // Skip if we just received identical data (prevents sync loops)
        if (!this.hasReceivedDataChanged(type, remoteData)) {
            // console.log(`[SyncOrchestrator] Skipping ${type} update (unchanged)`);
            return;
        }

        try {
            // Mark this type as recently synced to prevent push-back loops
            this.lastPushTime[type] = Date.now();

            // Update delta sync timestamp based on received data
            this.updateDeltaTimestamp(type, remoteData);

            // Get local data
            const localResult = await listFn();
            const localData = Array.isArray(localResult) ? localResult : (localResult?.data || []);

            // Merge - only items that are newer will be updated
            const merged = this.mergeData(localData, remoteData, type);

            // Persist the merged result locally. NOTE: this used to try to save
            // only "new" items (ids not already present locally) when at least
            // one new item existed, and to skip saving entirely when there were
            // zero new items. That meant a remote update touching only
            // *existing* items (the common case - no brand-new ids) computed a
            // correct `merged` array but never wrote it back to local storage,
            // silently dropping the remote changes on the floor. Always persist
            // the merge result instead.
            if (merged.length > 0) {
                for (const item of merged) {
                    await saveFn(item, { skipNotify: true });
                }
            }

            this.lastSyncTime[type] = Date.now();
            this.notifyListeners(`${type}-synced`, merged);
        } catch (error) {
            console.error(`[SyncOrchestrator] Error handling ${type} update:`, error);
        }
    }

    // Specific handlers using generic helper
    async handleRemoteWorkspacesUpdate(data) {
        await this.handleGenericUpdate(data, listWorkspaces, saveWorkspace, 'workspaces');
    }

    async handleRemoteNotesUpdate(data) {
        await this.handleGenericUpdate(data, listNotes, saveNote, 'notes');
    }

    async handleRemoteUrlNotesUpdate(data) {
        await this.handleGenericUpdate(data, listAllUrlNotes, saveUrlNote, 'url-notes');
    }

    async handleRemotePinsUpdate(data) {
        // pins usually use upsertPing
        await this.handleGenericUpdate(data, listPins, upsertPing, 'pins');
    }

    async handleRemoteScrapedChatsUpdate(data) {
        await this.handleGenericUpdate(data, listScrapedChats, saveScrapedChat, 'scraped-chats');
    }

    async handleRemoteScrapedConfigsUpdate(data) {
        await this.handleGenericUpdate(data, listScrapingConfigs, saveScrapingConfig, 'scraped-configs');
    }

    async handleRemoteDailyMemoryUpdate(data) {
        await this.handleGenericUpdate(data, listDailyMemory, saveDailyMemory, 'daily-memory');
    }

    async handleRemoteUrlsUpdate(remoteUrls) {
        if (!Array.isArray(remoteUrls)) return;
        try {
            this.lastSyncTime.urls = Date.now();
            this.notifyListeners('urls-synced', remoteUrls);
        } catch (error) {
            console.error('[SyncOrchestrator] Error handling URLs update:', error);
        }
    }

    async handleRemoteSettingsUpdate(remoteSettings) {
        if (!remoteSettings || typeof remoteSettings !== 'object') return;
        try {
            const localSettings = await getSettingsDB() || {};
            const merged = { ...localSettings, ...remoteSettings };
            await saveSettingsDB(merged, { skipNotify: true });
            this.lastSyncTime.settings = Date.now();
            this.notifyListeners('settings-synced', merged);
        } catch (error) {
            console.error('[SyncOrchestrator] Error handling settings update:', error);
        }
    }

    async handleRemoteTabsUpdate(remoteTabs) {
        if (!Array.isArray(remoteTabs)) return;
        this.lastSyncTime.tabs = Date.now();
        this.notifyListeners('tabs-synced', remoteTabs);
    }

    async handleRemoteUiStateUpdate(remoteState) {
        if (!remoteState || typeof remoteState !== 'object') return;
        try {
            const localState = await getUIState() || {};
            // Preserve local-only fields that shouldn't be overwritten by remote
            const merged = {
                ...remoteState,
                ...localState,
                // Ensure local-only fields are preserved
                lastAutoCreateHash: localState.lastAutoCreateHash,
                categoryLastCheck: localState.categoryLastCheck || remoteState.categoryLastCheck
            };
            await saveUIState(merged, { skipNotify: true });
            this.lastSyncTime.uiState = Date.now();
            this.notifyListeners('ui-state-synced', merged);
        } catch (error) {
            console.error('[SyncOrchestrator] Error handling UI state update:', error);
        }
    }

    async handleRemoteDashboardUpdate(remoteDashboard) {
        if (!remoteDashboard || typeof remoteDashboard !== 'object') return;
        try {
            const localDashboard = await getDashboard() || {};
            const merged = { ...localDashboard, ...remoteDashboard };
            await saveDashboard(merged, { skipNotify: true });
            this.lastSyncTime.dashboard = Date.now();
            this.notifyListeners('dashboard-synced', merged);
        } catch (error) {
            console.error('[SyncOrchestrator] Error handling dashboard update:', error);
        }
    }

    async handleRemoteActivityUpdate(remoteActivity) {
        if (!remoteActivity) return;
        const activities = Array.isArray(remoteActivity) ? remoteActivity : [remoteActivity];

        try {
            for (const activity of activities) {
                // The extension's activity store is for *web* browsing only. The
                // desktop app also pushes its native app-focus events (appName +
                // a file-path/.exe "url", e.g. WindowsTerminal.exe) over the same
                // sync channel; those belong to the app's /activity/app-usage
                // surface, not this IndexedDB store. Drop them at the boundary so
                // desktop apps don't leak into the extension's activity feed.
                if (!isWebActivity(activity)) continue;

                // Ensure unique ID if missing
                if (!activity.id) activity.id = `activity-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

                await putActivityTimeSeriesEvent(activity);
            }

            this.lastSyncTime.activity = Date.now();
            this.notifyListeners('activity-synced', activities);
        } catch (error) {
            console.error('[SyncOrchestrator] Error handling activity update:', error);
        }
    }


    /**
     * Push local changes to remote
     * @param {boolean} options.force - Force push even if data unchanged
     */
    async pushChanges(type, data, options = {}) {
        // Disable notes sync from extension to app
        if (isExtension() && (type === 'notes' || type === 'url-notes')) {
            return { ok: true, skipped: true };
        }

        // Skip push if data hasn't changed (unless forced)
        if (!options.force && !this.hasDataChanged(type, data)) {
            // console.log(`[SyncOrchestrator] Skipping ${type} push (unchanged)`);
            return { ok: true, skipped: true };
        }

        // Special case for tabs: we want to segment them by device
        let payload = data;
        if (type === 'tabs') {
            const deviceId = await getDeviceId();
            console.log('[SyncOrchestrator] Pushing tabs for device:', deviceId, 'Count:', data?.length);
            payload = { deviceId, tabs: data };
        }

        // Map type to API methods
        const apiMap = {
            'workspaces': { ipc: 'setWorkspaces', ws: 'pushWorkspaces', http: setHostWorkspaces },
            'urls': { ipc: 'setUrls', ws: 'pushUrls', http: setHostUrls },
            'settings': { ipc: 'setSettings', ws: 'pushSettings', http: setHostSettings },
            'tabs': { ipc: 'setTabs', ws: 'pushTabs', http: setHostTabs },
            'notes': { ipc: 'setNotes', ws: 'pushNotes', http: setHostNotes },
            'url-notes': { ipc: 'setUrlNotes', ws: 'pushUrlNotes', http: setHostUrlNotes },
            'pins': { ipc: 'setPins', ws: 'pushPins', http: setHostPins },
            'scraped-chats': { ipc: 'setScrapedChats', ws: 'pushScrapedChats', http: setHostScrapedChats },
            'scraped-configs': { ipc: 'setScrapedConfigs', ws: 'pushScrapedConfigs', http: setHostScrapedConfigs },
            'daily-memory': { ipc: 'setDailyMemory', ws: 'pushDailyMemory', http: setHostDailyMemory },
            'ui-state': { ipc: 'setUiState', ws: 'pushUiState', http: setHostUiState },
            'dashboard': { ipc: 'setDashboard', ws: 'pushDashboard', http: setHostDashboard }
        };

        const config = apiMap[type];
        if (!config) return { ok: false, error: 'Unknown type' };

        // Track push time to prevent loops
        this.lastPushTime[type] = Date.now();

        if (isElectronApp() && window.electronAPI) {
            if (window.electronAPI[config.ipc]) {
                // The Tauri desktop app's window.electronAPI (src/app/electron-shim.js)
                // talks to the same sidecar HTTP endpoints as extensionApi.js. Its
                // set* methods now surface the real fetch response (ok/status) the
                // same way extensionApi.js does, so this return value is a reliable
                // success/failure signal for confirmDeltaPushed callers - not the
                // "always {ok:true} unless the fetch throws" shim behavior this
                // replaced.
                return window.electronAPI[config.ipc](payload);
            }
        } else if (isExtension() && isHostSyncEnabled()) {
            // Try WebSocket first, fall back to HTTP
            if (syncWebSocket.isConnected() && syncWebSocket[config.ws]) {
                // IMPORTANT for delta-sync watermark correctness (see
                // confirmDeltaPushed): the sidecar's WS "push-*" handlers
                // (src-tauri/src/sidecar/server.rs handle_ws_message) are
                // fire-and-forget - they merge into AppState and broadcast the
                // result to OTHER clients, but never send any ack/response back
                // to the sender. So `sent === true` here only means the browser
                // accepted the bytes for the open socket (readyState OPEN, no
                // synchronous throw) - it is NOT a confirmation the server
                // received or processed the push.
                //
                // We still treat it as "ok" (safe to advance the outbound delta
                // watermark) because: (1) WS runs over TCP, so a `send()` that
                // doesn't throw on an OPEN socket will reach the server unless
                // the connection drops first, in which case `onclose` fires and
                // the item stays dirty until reconnect triggers the next push;
                // and (2) fullSync() is a periodic (>=FULL_SYNC_DEBOUNCE_MS),
                // watermark-independent read-merge-push of the ENTIRE list for
                // every type, so any rare gap where a "sent" push never actually
                // landed server-side self-heals on the next full sync instead of
                // being lost permanently. That's a strictly better failure mode
                // than the bug this replaces (silent, permanent exclusion).
                const sent = syncWebSocket[config.ws](payload);
                console.log(`[SyncOrchestrator] Pushed ${type} via WebSocket:`, sent);
                return sent ? { ok: true } : { ok: false, error: 'WS send failed' };
            }
            // Fall back to HTTP if WebSocket not connected
            if (config.http) {
                console.log(`[SyncOrchestrator] Pushing ${type} via HTTP (WS not connected)`);
                return config.http(payload);
            }
        }

        return { ok: false, error: 'No sync method available' };
    }

    /**
     * Pull remote changes
     */
    async pullChanges(type) {
        const apiMap = {
            'workspaces': { ipc: 'getWorkspaces', http: getHostWorkspaces, key: 'workspaces' },
            'urls': { ipc: 'getUrls', http: getHostUrls, key: 'urls' },
            'settings': { ipc: 'getSettings', http: getHostSettings, key: 'settings' },
            'tabs': { ipc: 'getTabs', http: getHostTabs, key: 'tabs' },
            'notes': { ipc: 'getNotes', http: getHostNotes, key: 'notes' },
            'url-notes': { ipc: 'getUrlNotes', http: getHostUrlNotes, key: 'urlNotes' },
            'pins': { ipc: 'getPins', http: getHostPins, key: 'pins' },
            'scraped-chats': { ipc: 'getScrapedChats', http: getHostScrapedChats, key: 'scrapedChats' },
            'scraped-configs': { ipc: 'getScrapedConfigs', http: getHostScrapedConfigs, key: 'scrapedConfigs' },
            'daily-memory': { ipc: 'getDailyMemory', http: getHostDailyMemory, key: 'dailyMemory' },
            'ui-state': { ipc: 'getUiState', http: getHostUiState, key: 'uiState' },
            'dashboard': { ipc: 'getDashboard', http: getHostDashboard, key: 'dashboard' }
        };

        const config = apiMap[type];
        if (!config) return { ok: false, error: 'Unknown type' };

        if (isElectronApp() && window.electronAPI) {
            if (window.electronAPI[config.ipc]) {
                const res = await window.electronAPI[config.ipc]();
                return { ok: true, [config.key]: res };
            }
        } else if (isExtension() && isHostSyncEnabled()) {
            return config.http();
        }

        return { ok: false, error: 'No sync method available' };
    }

    /**
     * Merge strategy for conflicts
     * Default: Last-write-wins with timestamp comparison
     * Workspaces: Merge by NAME (case-insensitive) to handle multi-browser sync
     */
    mergeData(local, remote, type) {
        if (!Array.isArray(local)) local = [];
        if (!Array.isArray(remote)) remote = [];

        // Special handling for workspaces - merge by name, not ID
        if (type === 'workspaces') {
            return this.mergeWorkspacesByName(local, remote);
        }

        const merged = new Map();

        // Determine the ID field based on type
        // scraped-chats uses 'chatId', scraped-configs uses 'domain', others use 'id'
        const getItemId = (item) => {
            if (type === 'scraped-chats') return item.chatId;
            if (type === 'scraped-configs') return item.domain;
            return item.id;
        };

        // Add all local items
        for (const item of local) {
            const itemId = getItemId(item);
            if (itemId) {
                merged.set(itemId, item);
            }
        }

        // Merge remote items (override if newer or doesn't exist)
        for (const item of remote) {
            const itemId = getItemId(item);
            if (!itemId) continue;
            const existing = merged.get(itemId);

            // Use updatedAt for conflict resolution (scrapedAt for scraped chats)
            const remoteTime = item.updatedAt || item.scrapedAt || item.createdAt || 0;
            const localTime = existing?.updatedAt || existing?.scrapedAt || existing?.createdAt || 0;

            if (!existing || remoteTime >= localTime) {
                merged.set(itemId, item);
            }
        }

        return Array.from(merged.values());
    }

    /**
     * Merge workspaces by NAME (case-insensitive) instead of ID
     * This handles multi-browser sync where Chrome and Edge create workspaces
     * with different IDs but the same name (e.g., "Social", "Shopping")
     */
    mergeWorkspacesByName(local, remote) {
        const merged = new Map(); // key: lowercase name

        // Helper to normalize URL for deduplication
        const normalizeUrl = (url) => {
            if (!url) return null;
            try {
                const u = new URL(url.startsWith('http') ? url : `https://${url}`);
                // Normalize: lowercase hostname, remove www, remove trailing slash
                return `${u.protocol}//${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/$/, '')}${u.search}`;
            } catch {
                return url.toLowerCase();
            }
        };

        // Helper to deduplicate URLs within a workspace
        const dedupeUrls = (urls) => {
            if (!Array.isArray(urls)) return [];
            const seen = new Map(); // normalizedUrl -> urlObject
            for (const urlObj of urls) {
                const normalized = normalizeUrl(urlObj?.url);
                if (!normalized) continue;
                const existing = seen.get(normalized);
                // Keep the one with more data or newer timestamp
                if (!existing) {
                    seen.set(normalized, urlObj);
                } else {
                    const existingTime = existing.addedAt || existing.createdAt || 0;
                    const newTime = urlObj.addedAt || urlObj.createdAt || 0;
                    // Prefer the one with title, or newer
                    if ((!existing.title && urlObj.title) || newTime > existingTime) {
                        seen.set(normalized, urlObj);
                    }
                }
            }
            return Array.from(seen.values());
        };

        // Add all local workspaces
        for (const ws of local) {
            if (!ws?.name) continue;
            const key = ws.name.toLowerCase().trim();
            merged.set(key, { ...ws, urls: dedupeUrls(ws.urls) });
        }

        // Merge remote workspaces
        for (const ws of remote) {
            if (!ws?.name) continue;
            const key = ws.name.toLowerCase().trim();
            const existing = merged.get(key);

            if (!existing) {
                // New workspace
                merged.set(key, { ...ws, urls: dedupeUrls(ws.urls) });
            } else {
                // Merge: combine URLs, keep newer metadata
                const remoteTime = ws.updatedAt || ws.createdAt || 0;
                const localTime = existing.updatedAt || existing.createdAt || 0;

                // Combine URLs from both, then dedupe
                const combinedUrls = [...(existing.urls || []), ...(ws.urls || [])];
                const dedupedUrls = dedupeUrls(combinedUrls);

                // Use metadata from the newer one, but keep the older ID for consistency.
                // Fields the other side doesn't carry (the sidecar keeps no
                // sessions, keys or colour) are kept from the local copy.
                const mergedWs = remoteTime > localTime
                    ? { ...existing, ...ws, id: existing.id, urls: dedupedUrls }
                    : { ...existing, urls: dedupedUrls, updatedAt: Math.max(remoteTime, localTime) };

                merged.set(key, mergedWs);
            }
        }

        return Array.from(merged.values());
    }

    // A handleRemoteJumpToTab() used to live here: unwired (see the note in the
    // wsEvents map above) and it activated the incoming tab id with no device or
    // url guard, which is exactly how a jump ends up focusing the wrong browser.
    // syncWebSocket.handleJumpToTab is the one guarded implementation.

    /**
     * Full bidirectional sync
     */
    async fullSync() {
        if (this.syncInProgress) {
            console.log('[SyncOrchestrator] Sync already in progress');
            return { ok: false, error: 'Sync in progress' };
        }

        // Check debounce
        const now = Date.now();
        const timeSinceLastFullSync = now - this.lastFullSyncTime;
        if (timeSinceLastFullSync < this.FULL_SYNC_DEBOUNCE_MS) {
            console.log(`[SyncOrchestrator] Full sync debounced (${Math.round(timeSinceLastFullSync / 1000)}s since last)`);
            return { ok: false, error: 'Sync debounced' };
        }

        // While this flag is set, incoming WS/IPC remote pushes are deferred
        // (not dropped) by _queueOrRunRemoteUpdate rather than applied
        // concurrently with the read-merge-write cycles below - see that
        // method's doc comment for the race this closes.
        this.syncInProgress = true;
        this.lastFullSyncTime = now;
        this.notifyListeners('sync-start');

        try {
            console.log('[SyncOrchestrator] Starting full sync');

            // Define sync steps
            let syncSteps = [
                { type: 'workspaces', list: listWorkspaces, save: saveWorkspace },
                { type: 'notes', list: listNotes, save: saveNote },
                { type: 'url-notes', list: listAllUrlNotes, save: saveUrlNote },
                { type: 'pins', list: listPins, save: upsertPing },
                { type: 'scraped-chats', list: listScrapedChats, save: saveScrapedChat },
                { type: 'scraped-configs', list: listScrapingConfigs, save: saveScrapingConfig },
                { type: 'daily-memory', list: listDailyMemory, save: saveDailyMemory }
            ];

            // Disable notes sync from extension to app
            if (isExtension()) {
                syncSteps = syncSteps.filter(step => step.type !== 'notes' && step.type !== 'url-notes');
            }

            // 1. Sync Lists
            for (const step of syncSteps) {
                try {
                    // Mark as recently pushed to prevent loops
                    this.lastPushTime[step.type] = Date.now();

                    // Local
                    const localRes = await step.list();
                    const localData = Array.isArray(localRes) ? localRes : (localRes?.data || []);

                    // Remote
                    const remoteRes = await this.pullChanges(step.type);
                    // Map key from response (e.g. 'scrapedChats' for 'scraped-chats')
                    // We can check the pullChanges map or just iterate keys
                    const remoteData = Object.values(remoteRes).find(v => Array.isArray(v)) || [];

                    // Merge
                    const merged = this.mergeData(localData, remoteData, step.type);

                    // Save Local (with skipNotify to prevent triggering another sync)
                    for (const item of merged) {
                        await step.save(item, { skipNotify: true });
                    }

                    // Push Remote
                    await this.pushChanges(step.type, merged);
                } catch (e) {
                    console.error(`[Sync] Failed to sync ${step.type}:`, e);
                }
            }

            // 2. Sync Settings (Object)
            try {
                this.lastPushTime['settings'] = Date.now();
                const localSettings = await getSettingsDB() || {};
                const remoteSettingsRes = await this.pullChanges('settings');
                const remoteSettings = remoteSettingsRes?.settings || {};
                const mergedSettings = { ...remoteSettings, ...localSettings };
                await saveSettingsDB(mergedSettings, { skipNotify: true });
                await this.pushChanges('settings', mergedSettings);
            } catch (e) {
                console.error('[Sync] Failed to sync settings:', e);
            }

            // 3. Sync UI State (Object)
            try {
                this.lastPushTime['ui-state'] = Date.now();
                const localState = await getUIState() || {};
                const remoteStateRes = await this.pullChanges('ui-state');
                const remoteState = remoteStateRes?.uiState || {};
                const mergedState = { ...remoteState, ...localState };
                await saveUIState(mergedState, { skipNotify: true });
                await this.pushChanges('ui-state', mergedState);
            } catch (e) {
                console.error('[Sync] Failed to sync UI state:', e);
            }

            // 4. Sync Dashboard (Object)
            try {
                this.lastPushTime['dashboard'] = Date.now();
                const localDashboard = await getDashboard() || {};
                const remoteDashboardRes = await this.pullChanges('dashboard');
                const remoteDashboard = remoteDashboardRes?.dashboard || {};
                const mergedDashboard = { ...remoteDashboard, ...localDashboard };
                await saveDashboard(mergedDashboard, { skipNotify: true });
                await this.pushChanges('dashboard', mergedDashboard);
            } catch (e) {
                console.error('[Sync] Failed to sync Dashboard:', e);
            }

            // 5. Sync Tabs (Push only if extension)
            if (isExtension()) {
                await this.syncLocalTabs();
            } else {
                const remoteTabsRes = await this.pullChanges('tabs');
                if (remoteTabsRes?.tabs) {
                    this.notifyListeners('tabs-synced', remoteTabsRes.tabs);
                }
            }

            this.lastSyncTime.full = Date.now();
            this.notifyListeners('sync-complete', { timestamp: Date.now() });

            console.log('[SyncOrchestrator] Full sync complete');
            return { ok: true, timestamp: Date.now() };

        } catch (error) {
            console.error('[SyncOrchestrator] Full sync failed:', error);
            this.notifyListeners('sync-error', error);
            return { ok: false, error: error.message };
        } finally {
            // Apply any incoming WS/IPC pushes that arrived (and were deferred by
            // _queueOrRunRemoteUpdate) during this fullSync's read-merge-write
            // cycle, before clearing syncInProgress - otherwise they'd be picked
            // up here as "no longer in progress" and left to a caller that never
            // comes, or worse, allowed to interleave with the flush itself. See
            // _queueOrRunRemoteUpdate's doc comment for why deferring (not
            // dropping) these is what makes it safe to guard on syncInProgress here.
            try {
                await this._flushPendingRemoteUpdates();
            } catch (e) {
                console.error('[SyncOrchestrator] Failed to flush deferred remote updates:', e);
            } finally {
                this.syncInProgress = false;
            }
        }
    }

    /**
     * Periodic sync (lighter weight than full sync)
     */
    async periodicSync() {
        if (!isHostSyncEnabled()) return;

        try {
            // Just pull latest state
            if (syncWebSocket.isConnected()) {
                syncWebSocket.requestState();
            }
        } catch (error) {
            console.warn('[SyncOrchestrator] Periodic sync failed:', error);
        }
    }

    /**
     * Push workspaces to remote
     */
    async syncWorkspaces(workspaces) {
        return this.pushChanges('workspaces', workspaces);
    }

    /**
     * Push settings to remote
     */
    async syncSettings(settings) {
        return this.pushChanges('settings', settings);
    }

    /**
     * Push tabs to remote
     */
    async syncTabs(tabs) {
        return this.pushChanges('tabs', tabs);
    }

    /**
     * Sync notes - fetches current notes and pushes to remote
     */
    async syncNotes() {
        if (isExtension()) return { ok: true, skipped: true };
        try {
            const notes = await listNotes();
            return this.pushChanges('notes', Array.isArray(notes) ? notes : []);
        } catch (e) {
            console.error('[SyncOrchestrator] Failed to sync notes:', e);
            return { ok: false, error: e.message };
        }
    }

    /**
     * Sync URL notes - fetches current URL notes and pushes to remote
     */
    async syncUrlNotes() {
        if (isExtension()) return { ok: true, skipped: true };
        try {
            const urlNotes = await listAllUrlNotes();
            return this.pushChanges('url-notes', Array.isArray(urlNotes) ? urlNotes : []);
        } catch (e) {
            console.error('[SyncOrchestrator] Failed to sync URL notes:', e);
            return { ok: false, error: e.message };
        }
    }

    /**
     * Subscribe to sync events
     */
    on(event, callback) {
        this.listeners.add({ event, callback });
        return () => this.off(event, callback);
    }

    /**
     * Unsubscribe from sync events
     */
    off(event, callback) {
        this.listeners.forEach(listener => {
            if (listener.event === event && listener.callback === callback) {
                this.listeners.delete(listener);
            }
        });
    }

    /**
     * Notify listeners of event
     */
    notifyListeners(event, data) {
        this.listeners.forEach(listener => {
            if (listener.event === event) {
                try {
                    listener.callback(data);
                } catch (e) {
                    console.warn('[SyncOrchestrator] Listener error:', e);
                }
            }
        });

        // Also dispatch DOM events for UI components listening on window
        // Map sync events to the DOM events that UI components expect
        const domEventMap = {
            'notes-synced': 'notes-updated',
            'url-notes-synced': 'notes-updated' // url-notes should also trigger notes-updated
        };

        const domEventName = domEventMap[event];
        if (domEventName && typeof window !== 'undefined') {
            try {
                window.dispatchEvent(new CustomEvent(domEventName, {
                    detail: { source: 'sync', data }
                }));
                console.log(`[SyncOrchestrator] Dispatched DOM event: ${domEventName}`);
            } catch (e) {
                // May fail in service worker context
            }
        }
    }

    /**
     * Get sync status
     */
    getStatus() {
        return {
            initialized: this.initialized,
            syncInProgress: this.syncInProgress,
            lastSyncTime: this.lastSyncTime,
            environment: getEnvironment(),
            wsConnected: syncWebSocket.isConnected()
        };
    }

    /**
     * Cleanup - IMPORTANT: Call this to prevent memory leaks
     */
    destroy() {
        // Clear sync interval
        if (this.syncInterval) {
            clearInterval(this.syncInterval);
            this.syncInterval = null;
        }

        // Clear tab debounce timer
        if (this.tabDebounceTimer) {
            clearTimeout(this.tabDebounceTimer);
            this.tabDebounceTimer = null;
        }

        // Remove Chrome tab event listeners
        this.tabEventListeners.forEach(({ event, handler }) => {
            try {
                if (event && event.removeListener) {
                    event.removeListener(handler);
                }
            } catch (e) {
                console.warn('[SyncOrchestrator] Failed to remove tab listener:', e);
            }
        });
        this.tabEventListeners = [];

        // Unsubscribe WebSocket listeners
        this.wsEventUnsubscribers.forEach(unsubscribe => {
            try {
                if (typeof unsubscribe === 'function') {
                    unsubscribe();
                }
            } catch (e) {
                console.warn('[SyncOrchestrator] Failed to unsubscribe WS listener:', e);
            }
        });
        this.wsEventUnsubscribers = [];

        // Close BroadcastChannels
        if (this.dbChannels && Array.isArray(this.dbChannels)) {
            this.dbChannels.forEach(bc => {
                try {
                    bc.close();
                } catch (e) {
                    console.warn('[SyncOrchestrator] Failed to close BroadcastChannel:', e);
                }
            });
            this.dbChannels = [];
        }

        // Disconnect WebSocket
        syncWebSocket.disconnect();

        // Clear listeners
        this.listeners.clear();
        this.pendingChanges.clear();

        this.initialized = false;
        console.log('[SyncOrchestrator] Destroyed and cleaned up');
    }
}

// Export singleton instance
export const syncOrchestrator = new SyncOrchestrator();
