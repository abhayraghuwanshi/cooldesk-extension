import { faBroom, faChevronDown, faCircleCheck, faCog, faDatabase, faFolderOpen, faHouse, faPalette, faRocket, faTriangleExclamation, faUser, faUsers, faWindowRestore } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useState } from 'react';
import logo from '../../../logo-2.png';
import './settings.css';
import { useClipboardStatus } from '../clipboard/useClipboardHistory';
import { useVaultStatus } from '../vault/useVault';
import { useDockState } from '../dock/useDockState';
import { disableSurface, enableSurface, setDockPreferences, setSurfaceSize } from '../dock/surfaceControls';

const SHOW_APPEARANCE = false;
const isTauri = typeof window !== 'undefined' && !!(window.__TAURI__ || window.__TAURI_INTERNALS__);
const isStandaloneBrowser = import.meta.env.VITE_STANDALONE_SURFACE === 'browser';
async function tauriInvoke(cmd, args) {
  if (!isTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(cmd, args);
}
import { listWorkspaces } from '../../db';
import { useSync } from '../../shared/hooks/useSync';
import { HAS_BROWSER } from '#browser/flag';
import { isSystemMemoryLow, pageBudgetOf } from '#browser/paneGuard';
import { getSyncStatus } from '../../services/conditionalSync';
import { isElectronApp } from '../../services/environmentDetector';
import { sendMessage, storageGet, storageSet } from '../../services/extensionApi';
import { calculateNextBackupTime, deleteBackup, getBackupsDir, listBackups, readBackup, runBackup } from '../../services/backupService';
import { parseBackup, restoreBackup } from '../../services/backupRestore';
import { checkHostAvailable, loadSyncConfig, toggleHostSync } from '../../services/syncConfig';
import { setAndSaveFontFamily, setAndSaveFontSize } from '../../utils/fontUtils';
import { isAnalyticsEnabled, recordFeature, setAnalyticsEnabled } from '../../services/analytics';
import { checkForUpdate, getUpdateState, installUpdate } from '../../services/updateService';
import { TEAM_FEATURE_ENABLED } from '../../config/features';
import ExportData from '../../shared/components/ExportData';
import { DockOptions } from './parts/DockOptions';
import { SpotlightOptions } from './parts/SpotlightOptions';
import FolderIndexTab from './parts/FolderIndexTab';
import ProfileTab from '#browser/profile';
import TeamsTab from './parts/TeamsTab';
import ThemesTab from './parts/ThemesTab';
import { WorkspacesHome } from './parts/WorkspacesHome';
import WorkspaceCleanupSettings from './parts/WorkspaceCleanupSettings';
import { getLocale, useT } from '../../shared/i18n';
import { LanguageSelect } from '../../shared/i18n/LanguageSelect';
import { peekSettingsSection, useSettingsSectionRequests } from './settingsNav';
import { availableEngines, getEngineKey, getWebSuggestEnabled, setEngineKey, setWebSuggestEnabled } from '../../shared/searchEngines';
import { getHoldZEnabled, setHoldZEnabled } from '../spotlight/holdZ';
import { FINDER_VIEW_AVAILABLE, getFinderViewEnabled, setFinderViewEnabled } from '../spotlight-finder/finderSetting';
import { shortcutFromEvent } from '../../shared/shortcutKeys';
import { Card, SectionHeader, SettingRow, SmallBtn, Toggle } from './SettingsUI';
import { AiConnections } from '../ai/AiConnections';
import { APP_NAME } from '../../shared/appName';

// Presentational settings primitives. These live at module scope on purpose:
// defined inside SettingsModal they became a new component type on every
// render, so each re-render (a sync heartbeat, the memory poll, a dock update)
// remounted the entire settings body and reset the scroll container to the
// top. Stable identities let React reuse the DOM and keep the scroll position.
// Only MoreToggle stays inside the component, because it reads showMore.

const Row = ({ children, style }) => (
  <div style={{
    display: 'flex', alignItems: 'center', gap: 16,
    padding: 16, background: 'var(--settings-surface, rgba(255,255,255,0.03))', borderRadius: 12,
    border: '1px solid var(--settings-line, rgba(255,255,255,0.04))', transition: 'border-color 0.2s',
    ...style
  }}
    onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--settings-line-hover, rgba(255,255,255,0.1))'}
    onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--settings-line, rgba(255,255,255,0.04))'}
  >
    {children}
  </div>
);

const Divider = () => <div style={{ height: 1, background: 'var(--settings-hover, rgba(255,255,255,0.06))', margin: '8px 0' }} />;

export function SettingsModal({
  show,
  onClose,
  // Desktop app: rendered as a Browse tab (SpecialTab) instead of a modal —
  // no overlay, fills the tab; Close closes the tab.
  embedded = false,
  settings,
  onSave,
  fontSize,
  onFontSizeChange,
  onStartOnboarding,
  wallpaperEnabled,
  wallpaperUrl,
  wallpaperOpacity,
  wallpaperAutoRotate,
  onWallpaperEnabledChange,
  onWallpaperUrlChange,
  onWallpaperOpacityChange,
  onWallpaperAutoRotateChange
}) {
  const t = useT();
  const { syncStatus: globalSyncStatus, triggerSync, lastSyncTime: globalLastSyncTime } = useSync();

  const [localSettings, setLocalSettings] = useState(settings || {});
  // A section asked for by a spotlight command (/theme, /backup…) — see settingsNav.js
  const [requestedTabId, setRequestedTabId] = useState(() => peekSettingsSection() || (isTauri && !HAS_BROWSER ? 'home' : 'general'));
  // Rarely used settings sit behind "More settings" on each page.
  const [showMore, setShowMore] = useState(false);
  useSettingsSectionRequests(setRequestedTabId);
  const [suggesting, setSuggesting] = useState(false);
  const [error, setError] = useState('');
  const [historyImportBusy, setHistoryImportBusy] = useState(false);
  const [historyImportMessage, setHistoryImportMessage] = useState('');

  const handleHistoryImport = async (fromChrome = false) => {
    setHistoryImportBusy(true);
    setHistoryImportMessage('');
    try {
      const count = await tauriInvoke('browser_history_import', { fromChrome });
      if (count !== null) {
        recordFeature('history_import');
        setHistoryImportMessage(count ? t('st.historyImported', { count }) : t('st.historyNoNewVisits'));
      }
    } catch (error) {
      setHistoryImportMessage(String(error.message || error));
    } finally {
      setHistoryImportBusy(false);
    }
  };

  const [workspaces, setWorkspaces] = useState([]);
  const [basicSaved, setBasicSaved] = useState(false);

  const [selectedTheme, setSelectedTheme] = useState('ai-midnight-nebula');
  const [fontFamily, setFontFamily] = useState('system');
  const [syncConfig, setSyncConfig] = useState(null);
  const [syncStatus, setSyncStatus] = useState(null);
  const [hostSyncEnabled, setHostSyncEnabled] = useState(true);
  const [syncConfigLoading, setSyncConfigLoading] = useState(false);
  const [sessionTrackingEnabled, setSessionTrackingEnabled] = useState(true);

  // Seeded from the shared service so Settings agrees with the header pill
  // without re-checking (Chrome throttles requestUpdateCheck hard).
  const [updateAvailable, setUpdateAvailable] = useState(() => !!getUpdateState().info);
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(true);
  const [extensionVersion, setExtensionVersion] = useState('');
  const [latestVersion, setLatestVersion] = useState(() => getUpdateState().info?.latest || '');
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const [autoBackupEnabled, setAutoBackupEnabled] = useState(false);
  const [backupFrequency, setBackupFrequency] = useState('weekly');
  const [lastBackupTime, setLastBackupTime] = useState(null);
  const [backupInProgress, setBackupInProgress] = useState(false);
  const [savedBackups, setSavedBackups] = useState([]);
  const [showBackupList, setShowBackupList] = useState(false);
  // Path of the backup awaiting confirmation — restore overwrites live data, so
  // it's a deliberate two-step rather than a single click.
  const [confirmRestorePath, setConfirmRestorePath] = useState(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreResult, setRestoreResult] = useState(null);

  const [spotlightShortcut, setSpotlightShortcut] = useState('Alt+K');
  const [isRecordingShortcut, setIsRecordingShortcut] = useState(false);
  const [holdZ, setHoldZ] = useState(getHoldZEnabled);
  const [finderView, setFinderView] = useState(getFinderViewEnabled);
  const updateFinderView = (enabled) => {
    try {
      setFinderViewEnabled(enabled);
      setFinderView(enabled);
      setError('');
    } catch {
      setError(t('st.finderViewSaveError'));
    }
  };

  const updateHoldZ = (enabled) => {
    try {
      setHoldZEnabled(enabled);
      setHoldZ(enabled);
      setError('');
    } catch {
      setError(t('st.holdZSaveError'));
    }
  };

  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabledState] = useState(true);

  const [unsplashApiKey, setUnsplashApiKey] = useState('');
  const [autoGroupEnabled, setAutoGroupEnabled] = useState(false);
  const [searchEngine, setSearchEngine] = useState(getEngineKey);
  const [webSuggest, setWebSuggest] = useState(getWebSuggestEnabled);
  const handleWebSuggestToggle = (on) => { setWebSuggest(on); setWebSuggestEnabled(on); };

  const isDesktopApp = isElectronApp();

  const TABS = [
    // CoolDesk's own Settings window (no in-app browser, so no Home there).
    ...(isTauri && !HAS_BROWSER ? [{ id: 'home', label: 'Home', icon: faHouse }] : []),
    { id: 'general',    label: t('st.tab.general'),    icon: faCog     },
    ...(isTauri && !isStandaloneBrowser ? [{ id: 'windows', label: `${t('st.sidebarWindow')} & ${t('st.dockWindow')}`, icon: faWindowRestore }] : []),
    ...(isStandaloneBrowser ? [{ id: 'profile', label: t('st.tab.profile'), icon: faUser }] : []),
    // Appearance (themes, wallpaper) is hidden while the look is fixed (App APPEARANCE_LOCKED).
    ...(SHOW_APPEARANCE ? [{ id: 'appearance', label: t('st.tab.appearance'), icon: faPalette }] : []),
    // Local AI configures the desktop app's sidecar (models, cloud keys); in
    // the browser extension there's nothing behind it, so desktop only.
    ...(isDesktopApp ? [{ id: 'local-ai', label: 'AI', icon: faRocket }] : []),
    ...(isTauri ? [{ id: 'folders', label: t('st.tab.folders'), icon: faFolderOpen }] : []),
    ...(isDesktopApp && TEAM_FEATURE_ENABLED ? [{ id: 'team', label: t('st.tab.team'), icon: faUsers }] : []),
    // Sync, backups and updates — split out of General to keep it short.
    { id: 'data', label: t('st.data'), icon: faDatabase },
  ];
  const activeTabId = TABS.some(tab => tab.id === requestedTabId) ? requestedTabId : 'general';
  // Kaze Browser's Settings (its side panel): one page, no section tabs. The
  // everyday rows first; Memory and Folders behind More settings. (AI apps
  // connect from the + menu's MCP page, not here.)
  const singlePage = isStandaloneBrowser && embedded;
  useEffect(() => { setShowMore(false); }, [activeTabId]);

  const themes = [
    { id: 'solid-color', fontFamily: 'system' },
    { id: 'wallpaper-custom', fontFamily: 'system' },
    { id: 'ai-midnight-nebula', fontFamily: 'inter' },
    { id: 'cosmic-aurora', fontFamily: 'poppins' },
    { id: 'sunset-horizon', fontFamily: 'roboto' },
    { id: 'forest-depths', fontFamily: 'system' },
    { id: 'minimal-dark', fontFamily: 'inter' },
    { id: 'ocean-depths', fontFamily: 'poppins' },
    { id: 'cherry-blossom', fontFamily: 'poppins' },
    { id: 'arctic-frost', fontFamily: 'inter' },
    { id: 'volcanic-ember', fontFamily: 'roboto' },
    { id: 'neon-cyberpunk', fontFamily: 'jetbrains' },
    { id: 'white-cred', fontFamily: 'system' },
    { id: 'orange-warm', fontFamily: 'roboto' },
    { id: 'brown-earth', fontFamily: 'system' },
    { id: 'royal-purple', fontFamily: 'poppins' },
    { id: 'golden-honey', fontFamily: 'roboto' },
    { id: 'mint-sage', fontFamily: 'inter' },
    { id: 'crimson-fire', fontFamily: 'roboto' }
  ];

  useEffect(() => {
    if (show && settings) {
      setLocalSettings(settings);
      setBasicSaved(Boolean((settings?.geminiApiKey || '').trim()));
    }
  }, [show, settings]);

  useEffect(() => {
    if (!show) return;
    try {
      const savedTheme = localStorage.getItem('cooldesk-theme') || 'crimson-fire';
      const savedFontFamily = localStorage.getItem('cooldesk-font-family');
      setSelectedTheme(savedTheme);
      onWallpaperEnabledChange(savedTheme === 'wallpaper-custom');
      if (savedFontFamily) {
        setFontFamily(savedFontFamily);
      } else {
        const selectedThemeData = themes.find(t => t.id === savedTheme);
        setFontFamily(selectedThemeData?.fontFamily || 'system');
      }

      storageGet(['sessionTracking']).then((result) => {
        setSessionTrackingEnabled(result?.sessionTracking?.enabled !== false);
      });

      if (!isStandaloneBrowser) loadSettingsSync();
      loadLocalWorkspaces();

      (async () => {
        try {
          if (isTauri) {
            const v = await tauriInvoke('get_app_version');
            if (v) setExtensionVersion(v);
          } else if (window.electronAPI?.getVersion) {
            const v = await window.electronAPI.getVersion();
            if (v) setExtensionVersion(v);
          } else if (typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
            setExtensionVersion(chrome.runtime.getManifest().version);
          }
        } catch { }
      })();

      storageGet(['autoUpdateEnabled']).then((result) => {
        setAutoUpdateEnabled(result?.autoUpdateEnabled !== false);
      });

      storageGet(['autoBackupEnabled', 'backupFrequency', 'lastBackupTime']).then((result) => {
        setAutoBackupEnabled(result?.autoBackupEnabled === true);
        setBackupFrequency(result?.backupFrequency || 'weekly');
        setLastBackupTime(result?.lastBackupTime || null);
      });

      storageGet(['unsplashApiKey']).then((result) => {
        setUnsplashApiKey(result?.unsplashApiKey || '');
      });

      storageGet(['autoGroupEnabled']).then((result) => {
        setAutoGroupEnabled(result?.autoGroupEnabled || false);
      });

      setAnalyticsEnabledState(isAnalyticsEnabled());

      if (isTauri) {
        tauriInvoke('get_launch_at_login').then((enabled) => {
          setAutostartEnabled(!!enabled);
        }).catch(() => {});
      }

      try {
        if (window.electronAPI?.getSettings) {
          window.electronAPI.getSettings().then((hostSettings) => {
            const stored = hostSettings?.spotlightShortcut;
            setSpotlightShortcut((typeof stored === 'string' && stored.trim()) ? stored.trim() : 'Alt+K');
          }).catch(() => setSpotlightShortcut('Alt+K'));
        } else {
          setSpotlightShortcut('Alt+K');
        }
      } catch {
        setSpotlightShortcut('Alt+K');
      }
    } catch (e) {
      console.warn('Error loading settings:', e);
    }
  }, [show]);

  const updateSpotlightShortcut = async (value) => {
    const trimmed = (value || '').trim();
    setSpotlightShortcut(trimmed || 'Alt+K');
    try {
      if (window.electronAPI?.setSettings) {
        const result = await window.electronAPI.setSettings({ spotlightShortcut: trimmed || 'Alt+K' });
        if (result?.ok === false) {
          setError(result.error || 'Failed to update spotlight shortcut');
          if (result?.spotlightShortcut) setSpotlightShortcut(result.spotlightShortcut);
          return;
        }
        if (result?.spotlightShortcut) setSpotlightShortcut(result.spotlightShortcut);
        setError('');
      }
    } catch (err) {
      setError(err?.message || 'Failed to update spotlight shortcut');
    }
  };

  // Recording a new hotkey: see shortcutFromEvent (shared/shortcutKeys.js) for
  // why it reads event.code and writes Cmd, never Meta.
  const handleShortcutKeyDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { setIsRecordingShortcut(false); return; }
    const shortcut = shortcutFromEvent(e);
    if (!shortcut) return; // only modifiers so far
    void updateSpotlightShortcut(shortcut);
    setIsRecordingShortcut(false);
  };

  // Capture keystrokes globally while recording — no div focus needed
  useEffect(() => {
    if (!isRecordingShortcut) return;
    window.addEventListener('keydown', handleShortcutKeyDown, true);
    return () => window.removeEventListener('keydown', handleShortcutKeyDown, true);
  }, [isRecordingShortcut]);

  const loadSettingsSync = async (forceProbe = false) => {
    try {
      setSyncConfigLoading(true);
      const config = await loadSyncConfig();
      const status = getSyncStatus();
      setSyncConfig(config);
      setHostSyncEnabled(config.enableHostSync !== false);
      // getSyncStatus() only reports which features are switched on — it has no
      // hostAvailable field. The row reads that field, so without this probe it
      // stays undefined and the status is stuck on "Checking…" forever.
      const available = config.enableHostSync === false ? false : await checkHostAvailable(forceProbe);
      setSyncStatus({ ...status, hostAvailable: available });
    } finally {
      setSyncConfigLoading(false);
    }
  };

  const handleToggleHostSync = async (enabled) => {
    try {
      await toggleHostSync(enabled);
      setHostSyncEnabled(enabled);
      // The status row is driven by hostAvailable, so flipping the toggle has
      // to re-probe or the dot keeps showing the pre-toggle answer.
      loadSettingsSync(true);
    } catch {
      setError('Failed to toggle host sync');
    }
  };

  const loadLocalWorkspaces = async () => {
    try {
      const list = await listWorkspaces();
      const workspaceData = list?.data || list || [];
      setWorkspaces(Array.isArray(workspaceData) ? workspaceData : []);
    } catch (err) {
      console.error('Error loading workspaces', err);
    }
  };

  const handleApplyTheme = (themeId, fontSizeId, fontFamilyId) => {
    const body = document.body;
    const html = document.documentElement;
    themes.forEach(t => { body.classList.remove(`bg-${t.id}`); html.classList.remove(`bg-${t.id}`); });
    body.classList.add(`bg-${themeId}`);
    html.classList.add(`bg-${themeId}`);
    html.style.display = 'none';
    // eslint-disable-next-line no-unused-expressions
    html.offsetHeight;
    html.style.display = '';
    if (fontSizeId) setAndSaveFontSize(fontSizeId);
    if (fontFamilyId) setAndSaveFontFamily(fontFamilyId);
    try {
      localStorage.setItem('cooldesk-theme', themeId);
      window.dispatchEvent(new CustomEvent('cooldesk-theme-changed', { detail: { themeId } }));
    } catch { }
  };

  const handleThemeChange = (themeId) => { setSelectedTheme(themeId); handleApplyTheme(themeId, fontSize, fontFamily); };
  const handleFontFamilyChange = (familyId) => { setFontFamily(familyId); handleApplyTheme(selectedTheme, fontSize, familyId); };
  const handleFontSizeChange = (sizeId) => { onFontSizeChange(sizeId); handleApplyTheme(selectedTheme, sizeId, fontFamily); };

  const handleToggleSessionTracking = async (enabled) => {
    try {
      await sendMessage({ action: 'toggleSessionTracking', enabled });
      setSessionTrackingEnabled(enabled);
    } catch { setError('Failed to toggle session tracking'); }
  };

  const handleToggleAutoUpdate = async (enabled) => {
    try {
      await storageSet({ autoUpdateEnabled: enabled });
      setAutoUpdateEnabled(enabled);
    } catch { setError('Failed to toggle auto-update'); }
  };

  const handleToggleAnalytics = (enabled) => {
    setAnalyticsEnabled(enabled);
    setAnalyticsEnabledState(enabled);
  };

  // Both handlers go through the shared update service so the header's update
  // pill reflects whatever we find here (and vice versa).
  const handleCheckForUpdates = async () => {
    setCheckingUpdate(true);
    try {
      const info = await checkForUpdate({ force: true });
      if (info) {
        setUpdateAvailable(true);
        setLatestVersion(info.latest);
        setError(`Update available: v${info.latest}`);
      } else {
        setUpdateAvailable(false);
        setError('You are running the latest version');
      }
    } catch { setError('Update check failed'); }
    finally { setCheckingUpdate(false); }
  };

  const handleInstallUpdate = async () => {
    // Desktop hands off to winget (which replaces the app and relaunches it);
    // the extension reloads itself. Either way this page goes away.
    const ok = await installUpdate();
    if (!ok) setError('Could not start the update — opening the release page instead');
  };

  const handleToggleAutoBackup = async (enabled) => {
    try {
      await storageSet({ autoBackupEnabled: enabled });
      setAutoBackupEnabled(enabled);
      if (enabled) scheduleNextBackup();
    } catch { setError('Failed to toggle auto-backup'); }
  };

  const handleBackupFrequencyChange = async (frequency) => {
    try {
      await storageSet({ backupFrequency: frequency });
      setBackupFrequency(frequency);
      // Pass it explicitly — `backupFrequency` state hasn't updated yet here, so
      // the old value would be used to compute the next run.
      if (autoBackupEnabled) scheduleNextBackup(frequency);
    } catch { setError('Failed to update backup frequency'); }
  };

  const handleToggleAutoGroup = async (enabled) => {
    try {
      await storageSet({ autoGroupEnabled: enabled });
      setAutoGroupEnabled(enabled);
      sendMessage({ type: 'TOGGLE_AUTO_GROUP', enabled }).catch(() => {});
    } catch { setError('Failed to toggle auto-group'); }
  };

  const { status: clipboardStatus, setEnabled: setClipboardEnabled, setFilters: setClipboardFilters } = useClipboardStatus();
  const handleClipboardToggle = (enabled) => {
    setClipboardEnabled(enabled).catch(err => console.warn('[Settings] clipboard toggle failed:', err));
  };
  const clipboardSkipKinds = clipboardStatus?.skipKinds || [];
  const clipboardSkipSecrets = clipboardStatus?.skipSecrets !== false;
  const updateClipboardFilters = (patch) => {
    setClipboardFilters({ skipSecrets: clipboardSkipSecrets, skipKinds: clipboardSkipKinds, ...patch })
      .catch(err => console.warn('[Settings] clipboard filters failed:', err));
  };
  // "Record X" toggles: checked = recorded = not in skipKinds.
  const toggleClipboardKind = (kind, record) => {
    const rest = clipboardSkipKinds.filter(k => k !== kind);
    updateClipboardFilters({ skipKinds: record ? rest : [...rest, kind] });
  };

  const { status: vaultStatus, setEnabled: setVaultEnabled } = useVaultStatus();
  const handleVaultToggle = (enabled) => {
    setVaultEnabled(enabled).catch(err => console.warn('[Settings] vault toggle failed:', err));
  };

  // Sidebar / dock windows (src-tauri/src/surfaces.rs). Each is its own
  // window, turned on and placed independently of the other.
  const dockState = useDockState();
  const isWindowsOS = typeof navigator !== 'undefined' && /Win/.test(navigator.platform);
  const surfaceAction = (p) => p.catch(e => setError(String(e?.message || e)));
  const handleSurfaceToggle = (surface, on) =>
    surfaceAction(on ? enableSurface(surface) : disableSurface(surface));
  const handleSurfaceSide = (surface, side) => surfaceAction(enableSurface(surface, { side }));
  const handleSurfaceSize = (surface, size) => surfaceAction(setSurfaceSize(surface, size));
  const handleDockPreferences = (patch) => surfaceAction(setDockPreferences(patch));
  // Sidebar widths offered (CSS px); the stored one is kept in the list even
  // if it isn't one of these (an older default, a hand-edited file).
  const SIDEBAR_WIDTHS = [280, 320, 360, 420];
  const handleSurfaceReserve = (surface, on) =>
    surfaceAction(enableSurface(surface, { mode: on ? 'reserve' : 'drawer' }));

  const handleAutostartToggle = async (enabled) => {
    try {
      await tauriInvoke('set_launch_at_login', { enabled });
      setAutostartEnabled(enabled);
    } catch (e) {
      setError('Failed to update launch at login setting');
    }
  };

  const handleUnsplashApiKeyChange = async (apiKey) => {
    try {
      await storageSet({ unsplashApiKey: apiKey });
      setUnsplashApiKey(apiKey);
    } catch { setError('Failed to save Unsplash API key'); }
  };

  const scheduleNextBackup = async (frequency = backupFrequency) => {
    await storageSet({ nextBackupTime: calculateNextBackupTime(frequency) });
  };

  const performManualBackup = async () => {
    setBackupInProgress(true);
    setError('');
    try {
      const { at } = await runBackup();
      setLastBackupTime(at);
      setError('Backup completed successfully');
      if (showBackupList) await refreshBackupList();
    } catch (err) {
      setError(`Backup failed: ${err.message || err}`);
    } finally {
      setBackupInProgress(false);
    }
  };

  const refreshBackupList = async () => {
    setSavedBackups(await listBackups());
  };

  const toggleBackupList = async () => {
    const next = !showBackupList;
    setShowBackupList(next);
    setConfirmRestorePath(null);
    setRestoreResult(null);
    if (next) await refreshBackupList();
  };

  const handleRestore = async (path) => {
    setRestoreBusy(true);
    setError('');
    setRestoreResult(null);
    try {
      // Parse before touching anything — a corrupt file should fail here, not
      // after the live stores have been cleared.
      const parsed = parseBackup(await readBackup(path));

      // Snapshot the current state first. Restore clears the stores, so without
      // this an interrupted restore is unrecoverable data loss.
      try {
        await runBackup();
      } catch (e) {
        throw new Error(`Could not take a safety backup first, aborting: ${e.message || e}`);
      }

      // Replace rather than merge: restoring a snapshot should land you on that
      // snapshot, not on it union'd with whatever is there now.
      const report = await restoreBackup(parsed, {
        replace: true, operation: 'restore', sourceName: path.split(/[/\\]/).pop(),
      });
      setRestoreResult(report);
      setConfirmRestorePath(null);
      await refreshBackupList(); // the safety backup is now in the list
      setError(report.written
        ? `Restored ${report.written} rows — reload to see the changes`
        : 'Restore finished, but nothing was written');
    } catch (e) {
      setError(`Restore failed: ${e.message || e}`);
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleDeleteBackup = async (path) => {
    try {
      await deleteBackup(path);
      await refreshBackupList();
    } catch (e) { setError(`Could not delete backup: ${e.message || e}`); }
  };

  const openBackupsFolder = async () => {
    try {
      const dir = await getBackupsDir();
      if (!dir) {
        setError('Backups folder is only available in the desktop app');
        return;
      }
      await tauriInvoke('open_folder', { path: dir });
    } catch (e) {
      console.error('[Settings] Open backups folder failed:', e);
      setError(`Could not open the backups folder: ${e.message || e}`);
    }
  };

  // ── Shared UI helpers ────────────────────────────────────────────────────────
  // Row, Card, SettingRow, SectionHeader, Toggle, Divider and SmallBtn live at
  // module scope (above) so re-renders don't remount the body and lose scroll.
  // MoreToggle stays here because it reads showMore.

  const MoreToggle = () => (
    <button type="button" className={`st-more${showMore ? ' is-open' : ''}`} onClick={() => setShowMore(v => !v)} aria-expanded={showMore}>
      {showMore ? 'Fewer settings' : 'More settings'}
      <FontAwesomeIcon icon={faChevronDown} />
    </button>
  );

  // ── Render ───────────────────────────────────────────────────────────────────

  if (!show) return null;

  // General's "More" rows; on the single page they sit under More settings.
  const moreSection = (
          <section>
            {/* On the single page the More settings switch already heads these. */}
            {!singlePage && <SectionHeader title="More" />}
            <Card>
              {isDesktopApp && !isStandaloneBrowser && (
                <SettingRow
                  label={t('st.holdZ')}
                  hint={t('st.holdZHint', { app: APP_NAME })}
                  right={<Toggle label={t('st.holdZ')} checked={holdZ} onChange={updateHoldZ} accentColor="var(--accent-primary)" />}
                  onClick={() => updateHoldZ(!holdZ)}
                />
              )}
              {FINDER_VIEW_AVAILABLE && isDesktopApp && !isStandaloneBrowser && (
                <SettingRow
                  label={t('st.finderView')}
                  hint={t('st.finderViewHint')}
                  right={<Toggle label={t('st.finderView')} checked={finderView} onChange={updateFinderView} accentColor="var(--accent-primary)" />}
                  onClick={() => updateFinderView(!finderView)}
                />
              )}
              {!isStandaloneBrowser && (
                <SettingRow
                  label={t('st.autoGroup')}
                  hint={t('st.autoGroupHint')}
                  right={<Toggle checked={autoGroupEnabled} onChange={handleToggleAutoGroup} accentColor="#22c55e" />}
                  onClick={() => handleToggleAutoGroup(!autoGroupEnabled)}
                />
              )}
              <SettingRow
                label={t('st.sessionTracking')}
                hint={t('st.sessionTrackingHint')}
                right={<Toggle checked={sessionTrackingEnabled} onChange={handleToggleSessionTracking} />}
                onClick={() => handleToggleSessionTracking(!sessionTrackingEnabled)}
                last={!(isTauri && clipboardStatus?.enabled)}
              />
              {isTauri && clipboardStatus?.enabled && (
                <>
                  <SettingRow
                    label={t('st.skipSecrets')}
                    hint={t('st.skipSecretsHint')}
                    right={<Toggle checked={clipboardSkipSecrets} onChange={v => updateClipboardFilters({ skipSecrets: v })} accentColor="#22c55e" />}
                    onClick={() => updateClipboardFilters({ skipSecrets: !clipboardSkipSecrets })}
                    
                  />
                  {[
                    ['image', t('st.recordImages'), t('st.recordImagesHint')],
                    ['code', t('st.recordCode'), t('st.recordCodeHint')],
                    ['files', t('st.recordFiles'), t('st.recordFilesHint')],
                  ].map(([kind, label, hint], i, arr) => (
                    <SettingRow
                      key={kind}
                      label={label}
                      hint={hint}
                      right={<Toggle checked={!clipboardSkipKinds.includes(kind)} onChange={v => toggleClipboardKind(kind, v)} accentColor="#22c55e" />}
                      onClick={() => toggleClipboardKind(kind, clipboardSkipKinds.includes(kind))}
                      
                      last={i === arr.length - 1}
                    />
                  ))}
                </>
              )}
            </Card>
          </section>
  );

  // In a tab the overlay is dropped and the panel fills the tab's sheet.
  const Overlay = embedded ? EmbeddedFrame : ModalOverlay;
  return (
    <Overlay onClose={onClose}>
      <div className={embedded ? 'settings-sheet' : 'modal-content'} style={embedded ? {
        width: '100%', height: '100%',
        display: 'flex', overflow: 'hidden',
        color: 'var(--settings-text, #fff)', fontFamily: 'inherit'
      } : {
        width: '100%', maxWidth: '960px', height: '82vh',
        // Solid neutral grey: a see-through panel let the wallpaper theme
        // show behind it as a blue wash.
        background: '#1c1c1e',
        borderRadius: '20px',
        border: '1px solid var(--settings-line, rgba(255,255,255,0.08))',
        boxShadow: '0 24px 72px -12px rgba(0,0,0,0.5)',
        display: 'flex', overflow: 'hidden',
        color: 'var(--settings-text, #fff)', fontFamily: 'inherit'
      }}>

        {/* Sidebar (the section tabs; none on the single page) */}
        {!singlePage && (
        <div className="settings-sidebar" style={embedded ? undefined : {
          width: '200px', flexShrink: 0,
          background: 'var(--settings-surface, rgba(255,255,255,0.02))',
          borderRight: '1px solid var(--settings-line, rgba(255,255,255,0.06))',
          display: 'flex', flexDirection: 'column',
          padding: '20px 12px'
        }}>
          {/* Logo — not in a tab, whose own title already says Settings */}
          {!embedded && (
          <div style={{ padding: '0 8px 20px 8px', display: 'flex', alignItems: 'center', gap: 10 }}>
            <img
              src={logo}
              alt=""
              style={{ width: 30, height: 30, borderRadius: 8, objectFit: 'contain', flexShrink: 0 }}
            />
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--settings-text, #fff)', lineHeight: 1.2 }}>{APP_NAME}</div>
              <div style={{ fontSize: 10, opacity: 0.4, color: 'var(--settings-text, #fff)' }}>{t('st.title')}</div>
            </div>
          </div>
          )}

          {/* Nav */}
          {!embedded && <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
            {TABS.map(tab => (
              <button
                key={tab.id}
                aria-current={activeTabId === tab.id ? 'page' : undefined}
                onClick={() => setRequestedTabId(tab.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '10px 12px', borderRadius: 10, border: 'none',
                  background: activeTabId === tab.id ? 'var(--settings-selected, rgba(255, 255, 255, 0.1))' : 'transparent',
                  color: activeTabId === tab.id ? 'var(--settings-accent, #f4f4f5)' : 'var(--settings-muted, #9ca3af)',
                  fontSize: 13, fontWeight: activeTabId === tab.id ? 600 : 500,
                  cursor: 'pointer', textAlign: 'left', transition: 'all 0.15s',
                  position: 'relative'
                }}
                onMouseEnter={e => { if (activeTabId !== tab.id) { e.currentTarget.style.background = 'var(--settings-hover, rgba(255,255,255,0.04))'; e.currentTarget.style.color = 'var(--settings-text, #e5e7eb)'; } }}
                onMouseLeave={e => { if (activeTabId !== tab.id) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--settings-muted, #9ca3af)'; } }}
              >
                <FontAwesomeIcon icon={tab.icon} style={{ width: 14, opacity: 0.8 }} />
                {tab.label}
                {activeTabId === tab.id && (
                  <div style={{
                    position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)',
                    width: 3, height: '60%', background: 'var(--settings-accent, #f4f4f5)', borderRadius: '4px 0 0 4px'
                  }} />
                )}
              </button>
            ))}
          </div>}
          {embedded && (
            // The sections as quiet tabs (the Library's filter look), not a
            // drop-down: you see where you are and what else there is.
            <div className="st-nav" role="tablist" aria-label={t('st.title')}
              onKeyDown={e => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                const i = TABS.findIndex(tab => tab.id === activeTabId);
                const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
                e.preventDefault();
                setRequestedTabId(next.id);
                requestAnimationFrame(() => e.currentTarget?.querySelector?.('[aria-selected="true"]')?.focus());
              }}>
              {TABS.map(tab => (
                <button key={tab.id} type="button" role="tab" aria-selected={activeTabId === tab.id} tabIndex={activeTabId === tab.id ? 0 : -1}
                  className="st-navtab" onClick={() => setRequestedTabId(tab.id)}>
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {/* Footer */}
          <div className="settings-sidebar-footer" style={{
            display: 'flex', flexDirection: 'column', gap: 4,
            borderTop: embedded ? undefined : '1px solid rgba(255,255,255,0.06)',
            paddingTop: embedded ? undefined : 12,
          }}>
            {onStartOnboarding && (
              <button
                onClick={() => { onStartOnboarding(); onClose(); }}
                style={{
                  width: '100%', padding: '8px 12px', borderRadius: 8, border: 'none',
                  background: 'transparent', color: 'var(--settings-muted, rgba(255,255,255,0.35))',
                  fontSize: 12, cursor: 'pointer', textAlign: 'left', transition: 'all 0.15s'
                }}
                onMouseEnter={e => { e.currentTarget.style.color = 'var(--settings-text, #fff)'; e.currentTarget.style.background = 'var(--settings-hover, rgba(255,255,255,0.04))'; }}
                onMouseLeave={e => { e.currentTarget.style.color = 'var(--settings-muted, rgba(255,255,255,0.35))'; e.currentTarget.style.background = 'transparent'; }}
              >
                {t('st.gettingStarted')}
              </button>
            )}
            {/* A tab closes like any tab — no Close button there. */}
            {!embedded && (
            <button
              onClick={onClose}
              style={{
                width: '100%', padding: '8px 12px', borderRadius: 8,
                border: '1px solid var(--settings-line, rgba(255,255,255,0.06))',
                background: 'rgba(0,0,0,0.15)', color: 'var(--settings-muted, #9ca3af)',
                cursor: 'pointer', fontSize: 12, fontWeight: 500, transition: 'all 0.15s'
              }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--settings-hover, rgba(255,255,255,0.05))'; e.currentTarget.style.color = 'var(--settings-text, #fff)'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'rgba(0,0,0,0.15)'; e.currentTarget.style.color = 'var(--settings-muted, #9ca3af)'; }}
            >
              {t('st.close')}
            </button>
            )}
          </div>
        </div>
        )}

        {/* Content */}
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

          {/* Header (the single page sits under its panel's own title: only
              a status line, when there is one) */}
          {(!singlePage || error) && (
          <div className={`settings-heading${error ? ' has-status' : ''}`} style={{
            height: 56, borderBottom: '1px solid var(--settings-line, rgba(255,255,255,0.06))',
            display: embedded ? undefined : 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 var(--settings-padding, 28px)',
            flexShrink: 0
          }}>
            {!singlePage && (
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--settings-text, #fff)' }}>
              {TABS.find(tab => tab.id === activeTabId)?.label}
            </h2>
            )}
            {error && (
              <div role="status" style={{
                fontSize: 12, padding: '4px 12px', borderRadius: 99, maxWidth: 320,
                background: error.includes('success') || error.includes('latest') ? 'rgba(34,197,94,0.12)' : 'rgba(239,68,68,0.12)',
                color: error.includes('success') || error.includes('latest') ? '#4ade80' : '#f87171',
                border: '1px solid currentColor', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
              }}>
                {error}
              </div>
            )}
          </div>
          )}

          {/* Scrollable body */}
          <div className={`settings-scroll${singlePage ? ' is-single-page' : ''}`} style={{ flex: 1, overflowY: 'auto', padding: embedded ? undefined : '28px' }}>

            {activeTabId === 'home' && <WorkspacesHome />}

            {/* ── GENERAL ─────────────────────────────────────────────────────── */}
            {(singlePage || activeTabId === 'general') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

                {/* Language — same preference as the new tab's Customize panel */}
                {/* Language and web search — the engine Spotlight searches
                    with and suggests from (shared/searchEngines.js), and an off
                    switch for the suggestions, which send what you type to it. */}
                <section>
                  <Card>
                    <SettingRow
                      label={t('st.language')}
                      hint={t('st.languageHint', { app: APP_NAME })}
                      right={
                        <LanguageSelect className="mac-select" />
                      }
                    />
                    <SettingRow
                      label={t('st.searchEngine')}
                      hint={t('st.searchEngineHint')}
                      right={
                        <select
                          value={searchEngine}
                          aria-label={t('st.searchEngine')}
                          onChange={e => { setSearchEngine(e.target.value); setEngineKey(e.target.value); }}
                          className="mac-select"
                        >
                          {availableEngines().map(e => (
                            <option key={e.key} value={e.key}>{e.key === 'default' ? t('st.searchEngineDefault') : e.label}</option>
                          ))}
                        </select>
                      }
                    />
                    <SettingRow
                      label={t('st.webSuggest')}
                      hint={t('st.webSuggestHint')}
                      right={<Toggle checked={webSuggest} onChange={handleWebSuggestToggle} accentColor="#22c55e" />}
                      onClick={() => handleWebSuggestToggle(!webSuggest)}
                      last
                    />
                  </Card>
                </section>

                {/* Spotlight's global hotkey — desktop app only (Kaze Browser has none) */}
                {isDesktopApp && !isStandaloneBrowser && (
                  <section>
                    <SectionHeader title={t('st.spotlightShortcut')} />
                    <Card>
                      <SettingRow
                        label={t('st.hotkey')}
                        hint={isRecordingShortcut ? t('st.hotkeyRecording') : t('st.hotkeyHint')}
                        keepHint={isRecordingShortcut}
                        right={
                          isRecordingShortcut ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <div className="st-recording" role="status">
                                {t('st.waitingKeys')}
                              </div>
                              <SmallBtn onClick={() => setIsRecordingShortcut(false)}>{t('st.cancel')}</SmallBtn>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                {(spotlightShortcut || 'Alt+K').split('+').map(part => (
                                  <span key={part} style={{
                                    padding: '2px 6px', borderRadius: 4, fontSize: 11,
                                    background: 'var(--settings-hover, rgba(255,255,255,0.06))',
                                    border: '1px solid var(--settings-line, rgba(255,255,255,0.14))',
                                    color: 'var(--settings-text, #e5e7eb)'
                                  }}>{part}</span>
                                ))}
                              </div>
                              <SmallBtn onClick={() => setIsRecordingShortcut(true)}>{t('st.change')}</SmallBtn>
                            </div>
                          )
                        }
                        last
                      />
                    </Card>
                  </section>
                )}

                {/* Behaviour (its rows are all app-only) */}
                {isTauri && (
                <section>
                  <SectionHeader title={t('st.behaviour')} />
                  <Card>
                    {isTauri && (
                      <SettingRow
                        label={t('st.launchAtLogin')}
                        hint={t('st.launchAtLoginHint', { app: APP_NAME })}
                        right={<Toggle checked={autostartEnabled} onChange={handleAutostartToggle} accentColor="#22c55e" />}
                        onClick={() => handleAutostartToggle(!autostartEnabled)}
                      />
                    )}
                    {/* The vault lives in CoolDesk's side dock, which Kaze Browser doesn't have. */}
                    {isTauri && !isStandaloneBrowser && (
                      <SettingRow
                        label={t('st.passwords')}
                        hint={t('st.passwordsHint')}
                        right={<Toggle checked={!!vaultStatus?.enabled} onChange={handleVaultToggle} accentColor="#22c55e" />}
                        onClick={() => handleVaultToggle(!vaultStatus?.enabled)}
                      />
                    )}
                    {isTauri && (
                      <SettingRow
                        label={t('st.clipboard')}
                        hint={t(isStandaloneBrowser ? 'st.clipboardHintBrowser' : 'st.clipboardHint')}
                        right={<Toggle checked={!!clipboardStatus?.enabled} onChange={handleClipboardToggle} accentColor="#22c55e" />}
                        onClick={() => handleClipboardToggle(!clipboardStatus?.enabled)}
                        last
                      />
                    )}
                  </Card>
                </section>
                )}

                {isTauri && HAS_BROWSER && !singlePage && <MemoryUsage UI={{ Card, SettingRow, SectionHeader, SmallBtn }} />}

                {!singlePage && <MoreToggle />}
                {!singlePage && showMore && moreSection}
              </div>
            )}

            {/* Single page: Profile follows the everyday settings. */}
            {singlePage && (
              <section>
                <SectionHeader title={t('st.tab.profile')} />
                <ProfileTab googleAvailable={isTauri} />
              </section>
            )}

            {/* ── DATA — sync, backups, updates ───────────────────────────────── */}
            {(singlePage || activeTabId === 'data') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

                {/* Sync */}
                {!isStandaloneBrowser && (
                  <section>
                    <SectionHeader title={t('st.sync')} />
                    <Card>
                      <SettingRow
                        label={t('st.desktopSync')}
                        hint={t('st.desktopSyncHint')}
                        right={<Toggle checked={hostSyncEnabled} onChange={handleToggleHostSync} />}
                        onClick={() => handleToggleHostSync(!hostSyncEnabled)}
                      />
                      <SettingRow
                        label={
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {t('st.status')}
                            <span style={{
                              width: 6, height: 6, borderRadius: '50%', display: 'inline-block',
                              background: !hostSyncEnabled ? '#475569' : syncStatus?.hostAvailable ? '#4ade80' : syncStatus?.hostAvailable === false ? '#ef4444' : '#fbbf24'
                            }} />
                          </span>
                        }
                        keepHint
                        hint={!hostSyncEnabled ? t('st.syncDisabled') : syncStatus?.hostAvailable ? t('st.appConnected') : syncStatus?.hostAvailable === false ? t('st.appNotFound') : t('st.checking')}
                        right={
                          <div style={{ display: 'flex', gap: 6 }}>
                            {hostSyncEnabled && !syncStatus?.hostAvailable && (
                              <SmallBtn onClick={() => loadSettingsSync(true)} disabled={syncConfigLoading}>
                                {syncConfigLoading ? t('st.checking') : t('st.retry')}
                              </SmallBtn>
                            )}
                            <SmallBtn
                              onClick={triggerSync}
                              disabled={globalSyncStatus === 'syncing' || !syncStatus?.hostAvailable}
                              accent
                            >
                              <FontAwesomeIcon icon={faDatabase} spin={globalSyncStatus === 'syncing'} style={{ marginRight: 4 }} />
                              {globalSyncStatus === 'syncing' ? t('st.syncing') : globalLastSyncTime ? t('st.syncedAt', { time: new Date(globalLastSyncTime).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' }) }) : t('st.syncNow')}
                            </SmallBtn>
                          </div>
                        }
                        last
                      />
                    </Card>
                  </section>
                )}

                {isTauri && isStandaloneBrowser && !singlePage && <MoreToggle />}
                {isTauri && isStandaloneBrowser && (showMore || singlePage) && (
                  <section>
                    <SectionHeader title={t('st.historyImportTitle')} />
                    <Card>
                      <SettingRow
                        label={t('st.historyImportChrome')}
                        hint={t('st.historyImportChromeHint')}
                        right={<SmallBtn disabled={historyImportBusy} onClick={() => handleHistoryImport(true)}>
                          {t('st.historyImportOpenChromeProfile')}
                        </SmallBtn>}
                      />
                      <SettingRow
                        label={t('st.historyImportLabel')}
                        hint={t('st.historyImportHint')}
                        right={<SmallBtn disabled={historyImportBusy} onClick={() => handleHistoryImport()}>
                          {t(historyImportBusy ? 'st.historyImporting' : 'st.historyImportChoose')}
                        </SmallBtn>}
                        last
                      />
                    </Card>
                    {historyImportMessage && <p role="status">{historyImportMessage}</p>}
                  </section>
                )}

                {/* Data — Backup is a desktop-app feature. The extension's service
                    worker can't hold a reliable schedule, so auto-backup only
                    runs in the app; ExportData stays available in both. */}
                <section>
                  <SectionHeader title={t('st.data')} />
                  {isTauri && (
                  <Card>
                    <SettingRow
                      label={t('st.backup')}
                      hint={lastBackupTime
                        ? t('st.lastBackup', { date: new Date(lastBackupTime).toLocaleDateString(getLocale()) })
                        : t('st.backupHint')}
                      last
                      right={
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Toggle checked={autoBackupEnabled} onChange={handleToggleAutoBackup} />
                          {autoBackupEnabled && (
                            <div className="st-seg" role="radiogroup" aria-label="Backup frequency">
                              {['daily', 'weekly', 'monthly'].map(f => (
                                <button key={f} type="button" role="radio" aria-checked={backupFrequency === f}
                                  onClick={() => handleBackupFrequencyChange(f)}>{t(`st.freq.${f}`)}</button>
                              ))}
                            </div>
                          )}
                          <SmallBtn onClick={toggleBackupList}>
                            {showBackupList ? t('st.hide') : t('st.restoreMenu')}
                          </SmallBtn>
                          <SmallBtn onClick={openBackupsFolder}>{t('st.folder')}</SmallBtn>
                          <SmallBtn onClick={performManualBackup} disabled={backupInProgress}>
                            {backupInProgress ? '…' : t('st.backupNow')}
                          </SmallBtn>
                        </div>
                      }
                    />
                  </Card>
                  )}

                  {isTauri && showBackupList && (
                    <div style={{
                      marginTop: 8, padding: '10px 12px', borderRadius: 12,
                      background: 'var(--settings-surface, rgba(255,255,255,0.03))',
                      border: '1px solid var(--settings-line, rgba(255,255,255,0.06))',
                    }}>
                      {savedBackups.length === 0 ? (
                        <div style={{ fontSize: 11, color: 'var(--settings-muted, rgba(255,255,255,0.4))' }}>
                          {t('st.noBackups')}
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          {savedBackups.map(b => {
                            const confirming = confirmRestorePath === b.path;
                            return (
                              <div key={b.path} style={{
                                display: 'flex', alignItems: 'center', gap: 8,
                                padding: '6px 4px', fontSize: 11,
                                borderBottom: '1px solid var(--settings-line, rgba(255,255,255,0.04))',
                              }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ color: 'var(--settings-text, #cbd5e1)' }}>
                                    {new Date(b.modified).toLocaleString(getLocale(), {
                                      year: 'numeric', month: 'short', day: 'numeric',
                                      hour: '2-digit', minute: '2-digit',
                                    })}
                                  </div>
                                  <div style={{ color: 'var(--settings-muted, rgba(255,255,255,0.3))', fontSize: 10 }}>
                                    {(b.size / 1024).toFixed(0)} KB
                                  </div>
                                </div>

                                {confirming ? (
                                  <>
                                    <span style={{ color: '#fbbf24', fontSize: 10 }}>
                                      {t('st.replacesData')}
                                    </span>
                                    <SmallBtn onClick={() => handleRestore(b.path)} disabled={restoreBusy} accent>
                                      {restoreBusy ? '…' : t('st.confirm')}
                                    </SmallBtn>
                                    <SmallBtn onClick={() => setConfirmRestorePath(null)} disabled={restoreBusy}>
                                      {t('st.cancel')}
                                    </SmallBtn>
                                  </>
                                ) : (
                                  <>
                                    <SmallBtn onClick={() => setConfirmRestorePath(b.path)} disabled={restoreBusy}>
                                      {t('st.restore')}
                                    </SmallBtn>
                                    <SmallBtn onClick={() => handleDeleteBackup(b.path)} disabled={restoreBusy}>
                                      {t('st.delete')}
                                    </SmallBtn>
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {restoreResult && (
                        <div style={{ marginTop: 8, fontSize: 11, lineHeight: 1.6, color: 'var(--settings-muted, rgba(255,255,255,0.5))' }}>
                          <div>{t('st.rowsRestored', { n: restoreResult.written })}{restoreResult.skipped ? t('st.rowsSkipped', { n: restoreResult.skipped }) : ''}</div>
                          {restoreResult.compatibility === 'upgrade' && (
                            <div>{t('st.migrated', { from: restoreResult.dbVersion, to: restoreResult.currentVersion })}</div>
                          )}
                          {restoreResult.compatibility === 'newer' && (
                            <div style={{ color: '#fbbf24' }}>
                              {t('st.backupNewer', { from: restoreResult.dbVersion, to: restoreResult.currentVersion })}
                            </div>
                          )}
                          {restoreResult.unknownStores?.length > 0 && (
                            <div style={{ color: '#fbbf24' }}>{t('st.skippedStores', { list: restoreResult.unknownStores.join(', ') })}</div>
                          )}
                          {restoreResult.errors?.map((e, i) => (
                            <div key={i} style={{ color: '#f87171' }}>{e}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div style={{ marginTop: isTauri ? 8 : 0 }}>
                    <ExportData />
                  </div>
                </section>

                {/* Updates */}
                <section>
                  <SectionHeader title={t('st.updates')} />
                  <Card>
                    <SettingRow
                      label={<span>{t('st.version')} <span style={{ opacity: 0.45, fontWeight: 400 }}>v{extensionVersion}</span></span>}
                      keepHint
                      hint={updateAvailable ? (latestVersion ? t('st.updateAvailable', { v: latestVersion }) : t('st.newVersionReady')) : t('st.upToDate')}
                      right={
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          {updateAvailable && <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 99, background: 'rgba(34,197,94,0.15)', color: '#4ade80', border: '1px solid currentColor' }}>{t('st.new')}</span>}
                          <SmallBtn onClick={handleCheckForUpdates} disabled={checkingUpdate}>{checkingUpdate ? t('st.checking') : t('st.check')}</SmallBtn>
                          {updateAvailable && <SmallBtn accent onClick={handleInstallUpdate}>{isTauri ? t('st.update') : t('st.install')}</SmallBtn>}
                        </div>
                      }
                    />
                    <SettingRow
                      label={t('st.autoUpdate')}
                      hint={isTauri ? t('st.autoUpdateHintApp') : t('st.autoUpdateHintExt')}
                      right={<Toggle checked={autoUpdateEnabled} onChange={handleToggleAutoUpdate} />}
                      onClick={() => handleToggleAutoUpdate(!autoUpdateEnabled)}
                      last={!isTauri}
                    />
                    {/* Analytics ping is a desktop-app feature — hide in the extension */}
                    {isTauri && (
                      <SettingRow
                        label={t('st.analytics')}
                        hint={
                          <span>
                            {t('st.analyticsHint', { app: APP_NAME })}{' '}
                            <a
                              href="https://cool-desk.com/privacy-details"
                              target="_blank"
                              rel="noreferrer"
                              onClick={e => e.stopPropagation()}
                              style={{ color: 'var(--settings-link, #f4f4f5)', textDecoration: 'underline' }}
                            >
                              {t('st.learnMore')}
                            </a>
                          </span>
                        }
                        right={<Toggle checked={analyticsEnabled} onChange={handleToggleAnalytics} accentColor="#22c55e" />}
                        onClick={() => handleToggleAnalytics(!analyticsEnabled)}
                        last
                      />
                    )}
                  </Card>
                </section>

              </div>
            )}

            {/* ── WINDOWS ─────────────────────────────────────────────────────── */}
            {activeTabId === 'windows' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                {/* Windows — the sidebar and the dock are separate windows,
                    each switched on here (or from the tray) on its own. */}
                {isTauri && (
                  <section>
                    <SectionHeader title={null} description={t('st.windowsHint')} />
                    <Card>
                      {[
                        ['sidebar', t('st.sidebarWindow'), t('st.sidebarWindowHint'), [['left', t('st.sideLeft')], ['right', t('st.sideRight')]]],
                        ['bar', t('st.dockWindow'), t('st.dockWindowHint'), [['bottom', t('st.sideBottom')], ['top', t('st.sideTop')]]],
                      ].map(([surface, label, hint, sides], i, arr) => {
                        const st = dockState?.[surface];
                        const on = !!st?.enabled;
                        const isLast = i === arr.length - 1;
                        return (
                          <div key={surface}>
                            <SettingRow
                              label={label}
                              hint={hint}
                              right={<Toggle checked={on} onChange={v => handleSurfaceToggle(surface, v)} accentColor="#22c55e" />}
                              onClick={() => handleSurfaceToggle(surface, !on)}
                              last={isLast && !on}
                            />
                            {on && (
                              <SettingRow
                                label={t('st.position')}
                                style={{ paddingLeft: 28 }}
                                last={isLast && !isWindowsOS}
                                right={
                                  <select
                                    value={st.side}
                                    aria-label={`${label} — ${t('st.position')}`}
                                    onChange={e => handleSurfaceSide(surface, e.target.value)}
                                    className="mac-select"
                                  >
                                    {sides.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                                  </select>
                                }
                              />
                            )}
                            {on && surface === 'sidebar' && (
                              <SettingRow
                                label={t('st.width')}
                                style={{ paddingLeft: 28 }}
                                last={isLast && !isWindowsOS}
                                right={
                                  <select
                                    value={st.size}
                                    aria-label={`${label} — ${t('st.width')}`}
                                    onChange={e => handleSurfaceSize(surface, Number(e.target.value))}
                                    className="mac-select"
                                  >
                                    {[...new Set([...SIDEBAR_WIDTHS, st.size])].sort((a, b) => a - b).map(w => (
                                      <option key={w} value={w}>{w} px</option>
                                    ))}
                                  </select>
                                }
                              />
                            )}
                            {on && isWindowsOS && (
                              <SettingRow
                                label={t('st.reserveSpace')}
                                hint={t('st.reserveSpaceHint')}
                                style={{ paddingLeft: 28 }}
                                last={isLast}
                                right={<Toggle checked={st.mode === 'reserve'} onChange={v => handleSurfaceReserve(surface, v)} accentColor="#22c55e" />}
                                onClick={() => handleSurfaceReserve(surface, st.mode !== 'reserve')}
                              />
                            )}
                          </div>
                        );
                      })}
                    </Card>
                  </section>
                )}
                {isTauri && dockState?.bar?.enabled && <DockOptions bar={dockState.bar} onChange={handleDockPreferences} />}
                {isTauri && !HAS_BROWSER && <SpotlightOptions />}

              </div>
            )}

            {!singlePage && activeTabId === 'profile' && <ProfileTab googleAvailable={isTauri} />}

            {/* ── APPEARANCE ──────────────────────────────────────────────────── */}
            {activeTabId === 'appearance' && (
              <ThemesTab
                selectedTheme={selectedTheme}
                fontSize={fontSize}
                fontFamily={fontFamily}
                onThemeChange={handleThemeChange}
                onFontSizeChange={handleFontSizeChange}
                onFontFamilyChange={handleFontFamilyChange}
                wallpaperEnabled={wallpaperEnabled}
                wallpaperUrl={wallpaperUrl}
                wallpaperOpacity={wallpaperOpacity}
                wallpaperAutoRotate={wallpaperAutoRotate}
                onWallpaperEnabledChange={onWallpaperEnabledChange}
                onWallpaperUrlChange={onWallpaperUrlChange}
                onWallpaperOpacityChange={onWallpaperOpacityChange}
                onWallpaperAutoRotateChange={onWallpaperAutoRotateChange}
                unsplashApiKey={unsplashApiKey}
                onUnsplashApiKeyChange={handleUnsplashApiKeyChange}
              />
            )}


            {/* ── LOCAL AI ────────────────────────────────────────────────────── */}
            {!singlePage && activeTabId === 'local-ai' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                <AiConnections />
              </div>
            )}

            {/* ── FOLDERS & INDEX ─────────────────────────────────────────────── */}
            {!singlePage && activeTabId === 'folders' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                <section>
                  <SectionHeader title={t('st.tab.folders')} description={t('st.foldersDesc')} />
                  <FolderIndexTab />
                </section>
              </div>
            )}

            {/* ── TEAM ─────────────────────────────────────────────────────────── */}
            {activeTabId === 'team' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                <section>
                  <SectionHeader title={t('st.teamTitle')} description={t('st.teamDesc')} />
                  <TeamsTab />
                </section>
              </div>
            )}

            {/* Single page: everything else, on request. */}
            {singlePage && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                <MoreToggle />
                {showMore && (
                  <>
                    {isTauri && HAS_BROWSER && <MemoryUsage UI={{ Card, SettingRow, SectionHeader, SmallBtn }} />}
                    {moreSection}
                    {isTauri && (
                      <section>
                        <SectionHeader title={t('st.tab.folders')} />
                        <FolderIndexTab />
                      </section>
                    )}
                  </>
                )}
              </div>
            )}

          </div>
        </div>
      </div>
    </Overlay>
  );
}

// The modal's backdrop: click outside the panel to close.
function ModalOverlay({ onClose, children }) {
  return (
    <div
      className="modal-overlay"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 20000,
        background: 'rgba(0,0,0,0.55)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '20px', animation: 'fadeIn 0.2s ease'
      }}
    >
      {children}
    </div>
  );
}

// In a Browse tab: just fill it.
function EmbeddedFrame({ children }) {
  return <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>{children}</div>;
}


// Settings → General: what CoolDesk costs the Mac right now — the same
// numbers as the toolbar's memory meter (browser_pane_stats), polled only
// while this page is open.
const MB = 1024 * 1024;
const GB = 1024 * MB;
const fmtBytes = (b) => (b == null ? '–' : b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.round(b / MB)} MB`);

// Plain-language memory management. The numbers above are the same the toolbar
// meter shows; here they also get a verdict a non-technical user can act on,
// a picture of where the memory is going, and a one-tap way to free the
// background pages (same thing the pane guard does on its own when memory
// runs low — see usePaneGuard).

// A page is safe to sleep when it isn't playing sound or holding the camera /
// mic (a call). Matches the pane guard's own protections.
const sleepable = (p) => p.memory && !p.audible && !p.capturing;

/** A verdict from the same thresholds as the toolbar meter. */
function memoryVerdict(stats, pages) {
  const budget = pageBudgetOf(stats.total_memory);
  if (isSystemMemoryLow(stats)) {
    return { tone: 'high', text: `Your Mac is low on memory. ${APP_NAME} is putting background tabs to sleep to keep things fast.` };
  }
  if (pages > budget) {
    return { tone: 'high', text: `Pages are over their memory budget, so ${APP_NAME} is sleeping the ones you haven’t used in a while.` };
  }
  if (pages > budget * 0.75 || (stats.app_memory || 0) > 2 * GB) {
    return { tone: 'warn', text: `Memory is getting heavy. ${APP_NAME} will start sleeping background tabs if it climbs further.` };
  }
  return { tone: 'ok', text: 'Memory looks healthy. Nothing to do.' };
}

const TONE = {
  ok: faCircleCheck,
  warn: faTriangleExclamation,
  high: faTriangleExclamation,
};

/** Where the Mac's memory is going, as one bar: CoolDesk, pages, other apps,
 *  then the rest free. Monochrome to match the rest of this surface. */
function MemoryBar({ app, pages, total, available }) {
  if (!total) return null;
  const others = Math.max(0, (total - available) - app - pages);
  const seg = (bytes, kind, label) => {
    const pct = (bytes / total) * 100;
    if (pct < 0.5) return null;
    return <span key={kind} className={`st-mem-seg--${kind}`} title={`${label}: ${fmtBytes(bytes)}`} style={{ width: `${pct}%` }} />;
  };
  return (
    <div>
      <div className="st-mem-bar">
        {seg(app, 'app', APP_NAME)}
        {seg(pages, 'pages', 'Pages')}
        {seg(others, 'others', 'Other apps')}
      </div>
      <div className="st-mem-legend">
        <span><i className="st-mem-key st-mem-key--app" />{APP_NAME}</span>
        <span><i className="st-mem-key st-mem-key--pages" />Pages</span>
        <span><i className="st-mem-key st-mem-key--others" />Other apps</span>
        <span><i className="st-mem-key st-mem-key--free" />Free</span>
      </div>
    </div>
  );
}

function MemoryUsage(props) {
  const UI = props.UI;
  const [stats, setStats] = useState(null);
  const [freeing, setFreeing] = useState(false);
  const [freedNote, setFreedNote] = useState('');

  const load = async () => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke('browser_pane_stats');
    } catch { return null; }
  };
  useEffect(() => {
    let alive = true;
    const tick = async () => { const next = await load(); if (alive && next) setStats(next); };
    tick();
    const id = setInterval(tick, 3000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const pages = stats ? stats.panes.reduce((sum, p) => sum + (p.memory || 0), 0) : null;
  const live = stats ? stats.panes.filter(p => p.memory).length : 0;
  const app = stats?.app_memory ?? null;
  const total = app != null && pages != null ? app + pages : null;
  const pressure = stats?.memory_pressure;
  const sys = stats ? `${fmtBytes(stats.total_memory - stats.available_memory)} of ${fmtBytes(stats.total_memory)} in use${pressure === 4 ? ' · under heavy pressure' : pressure === 2 ? ' · under pressure' : ''}` : 'Checking…';
  const value = (v) => <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', color: 'var(--settings-text, #e5e7eb)' }}>{v}</span>;

  const budget = stats ? pageBudgetOf(stats.total_memory) : 0;
  const verdict = stats ? memoryVerdict(stats, pages) : null;
  const toSleep = stats ? stats.panes.filter(sleepable) : [];

  const freeMemory = async () => {
    if (!toSleep.length || freeing) return;
    setFreeing(true);
    setFreedNote('');
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const freed = toSleep.reduce((n, p) => n + (p.memory || 0), 0);
      await Promise.all(toSleep.map(p => invoke('browser_pane_kill', { id: p.id }).catch(() => {})));
      const next = await load();
      if (next) setStats(next);
      setFreedNote(`Freed about ${fmtBytes(freed)} from ${toSleep.length} ${toSleep.length === 1 ? 'page' : 'pages'}.`);
    } finally {
      setFreeing(false);
    }
  };

  return (
    <section>
      <UI.SectionHeader title="Memory" />

      {verdict && (
        <div className={`st-mem-status st-mem-status--${verdict.tone}`}>
          <FontAwesomeIcon icon={TONE[verdict.tone]} />
          <div>{verdict.text}</div>
        </div>
      )}

      {total != null && (
        <div className="st-mem-barwrap">
          <MemoryBar app={app} pages={pages} total={stats.total_memory} available={stats.available_memory} />
        </div>
      )}

      <UI.Card>
        <UI.SettingRow label={APP_NAME} hint={`The app itself—its windows and the web pages behind them${stats?.app_cpu != null ? ` · ${Math.round(stats.app_cpu)}% CPU` : ''}`} keepHint right={value(fmtBytes(app))} />
        <UI.SettingRow label="Pages" hint={`${live} ${live === 1 ? 'page' : 'pages'} open in tabs${stats ? ` · ${fmtBytes(budget)} before background tabs sleep` : ''}`} keepHint right={value(fmtBytes(pages))} />
        <UI.SettingRow label="Total" hint={sys} keepHint right={value(fmtBytes(total))} last />
      </UI.Card>

      <div className="st-mem-action">
        <UI.SmallBtn onClick={freeMemory} disabled={!toSleep.length || freeing} accent>
          <FontAwesomeIcon icon={faBroom} className="st-mem-btn-icon" />
          {freeing ? 'Freeing…' : 'Free up memory'}
        </UI.SmallBtn>
        <span className="st-mem-action-note">
          {freedNote
            || (toSleep.length
              ? `Sleeps ${toSleep.length} background ${toSleep.length === 1 ? 'page' : 'pages'}. They reload when you open them again.`
              : 'No background pages to sleep right now.')}
        </span>
      </div>

      <p className="st-mem-note">
        {APP_NAME} does this for you: when open pages pass their budget or your Mac runs low, the tabs you haven’t
        touched in a while are put to sleep on their own. Pages playing sound or on a call are left alone.
      </p>
    </section>
  );
}
