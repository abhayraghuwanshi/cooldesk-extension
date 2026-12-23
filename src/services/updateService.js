// Shared "an update is available" state for the whole app.
//
// One check at launch, then a heartbeat scheduler (desktop only, see
// startHeartbeat) re-runs it every RECHECK_MS while the app stays open, and on
// the first input of a new UTC day — so an app that is left running and woken
// from sleep for weeks still reports each day it was used. The result is
// broadcast to every subscriber, so the top banner and the header pill never
// fire two version pings. Works in both builds:
//   - Tauri desktop: `check_winget_update` (also the anonymous heartbeat).
//     Installed via `winget upgrade` on Windows, or the Tauri updater
//     plugin (`install_native_update`) on macOS/Linux.
//   - Chrome extension: `chrome.runtime.requestUpdateCheck()`, applied by
//     reloading the extension.
// Everything degrades to "no update" silently — offline, rate-limited or an
// unpackaged dev build must never surface an error to the user.

import { checkUpdateWithPing, utcDay, wasActiveToday } from './analytics';

const RECHECK_MS = 6 * 60 * 60 * 1000; // 6h
const HEARTBEAT_TICK_MS = 15 * 60 * 1000; // how often the scheduler looks
// When any window last pinged — in localStorage, not a module variable, so a
// second window that also runs the check (or a reload) doesn't double it.
const LAST_PING_KEY = 'cooldesk-last-ping-at';

// Both go through cool-desk.com rather than straight to GitHub / the Web Store,
// so the destination can move without reshipping installed clients. See
// server.mjs in the website repo (cooldesk-onboard-smoothly) for the redirects.
const RELEASES_URL = 'https://cool-desk.com/api/releases';
const EXTENSION_URL = 'https://cool-desk.com/api/extension';

const isTauri = () =>
  typeof window !== 'undefined' && !!(window.__TAURI__ || window.__TAURI_INTERNALS__);

// Not in the Firefox build: Firefox updates add-ons itself and has no
// requestUpdateCheck (VITE_FIREFOX compiles these paths out).
const canCheckExtension = () =>
  !import.meta.env.VITE_FIREFOX && typeof chrome !== 'undefined' && !!chrome.runtime?.requestUpdateCheck;

// info: null when up to date / unknown, otherwise
// { current, latest, notesUrl, target: 'desktop' | 'extension' }
let state = { info: null, checking: false, installing: false };
let lastCheckedAt = 0;
let inFlight = null;

const listeners = new Set();

function setState(patch) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => {
    try { fn(state); } catch { /* a bad subscriber must not break the rest */ }
  });
  if ('info' in patch) broadcastToHandle();
}

// The collapsed drawer handle (handle.html) is a separate, React-less window
// that must not run its own check — that would double the heartbeat ping. So
// whichever window actually checked tells it, and answers its "what's the
// state?" ask on load in case the check finished before the handle listened.
// Only a window that has really checked speaks up: another window importing
// this module with a still-null `info` must not clear the handle's badge.
function broadcastToHandle() {
  if (!isTauri() || !lastCheckedAt) return;
  import('@tauri-apps/api/event')
    .then(({ emit }) => emit('update-state', { hasUpdate: !!state.info, latest: state.info?.latest || '' }))
    .catch(() => {});
}

if (isTauri()) {
  import('@tauri-apps/api/event')
    .then(({ listen }) => listen('update-state-request', broadcastToHandle))
    .catch(() => {});
}

export function getUpdateState() {
  return state;
}

export function subscribeUpdate(fn) {
  listeners.add(fn);
  fn(state);
  return () => listeners.delete(fn);
}

// Kaze Browser's own channel: the bundled updater reads
// get.kazekit.com/browser/update.json (tauri.browser.conf.json) and installs
// with the same install_native_update as CoolDesk.
const KAZE_RELEASES_URL = 'https://kazekit.com/apps';

async function checkOwnChannel() {
  const { invoke } = await import('@tauri-apps/api/core');
  const found = await invoke('check_native_update');
  if (!found) return null;
  return { current: found.current, latest: found.latest, notesUrl: KAZE_RELEASES_URL, target: 'desktop' };
}

async function checkDesktop() {
  const surface = import.meta.env.VITE_STANDALONE_SURFACE;
  if (surface === 'browser') {
    // The heartbeat still goes out; its CoolDesk version answer doesn't apply.
    await checkUpdateWithPing().catch(() => {});
    return checkOwnChannel();
  }
  const result = await checkUpdateWithPing();
  // The other standalone installers have no update channel yet.
  if (['sidebar', 'dock'].includes(surface)) return null;
  if (!result?.has_update) return null;
  return {
    current: result.current,
    latest: result.latest,
    notesUrl: result.notes_url || RELEASES_URL,
    target: 'desktop',
  };
}

function extensionInfo(latest) {
  return {
    current: chrome.runtime.getManifest?.().version || '',
    latest: latest === 'new' ? '' : latest || '',
    // The extension updates through the Web Store, so "what's new" points at
    // the listing rather than at GitHub releases.
    notesUrl: EXTENSION_URL,
    target: 'extension',
  };
}

async function checkExtension() {
  if (import.meta.env.VITE_FIREFOX) return null;
  // The background worker records a downloaded update (background/autoUpdate.js).
  // Ask the store too, but Chrome throttles that hard — after the first hit
  // it answers 'throttled', so the stored flag is what keeps the pill up.
  const { pendingExtensionUpdate } = await chrome.storage.local.get('pendingExtensionUpdate');
  if (pendingExtensionUpdate) return extensionInfo(pendingExtensionUpdate);
  const { status, version } = await chrome.runtime.requestUpdateCheck();
  if (status !== 'update_available') return null;
  return extensionInfo(version);
}

// Show the pill as soon as the worker sees an update, without a re-check.
if (!isTauri() && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !('pendingExtensionUpdate' in changes)) return;
    const next = changes.pendingExtensionUpdate.newValue;
    setState({ info: next ? extensionInfo(next) : null });
  });
}

/**
 * Check for an update. Concurrent calls share one request, and repeat calls
 * within RECHECK_MS are no-ops unless `force` is set (Settings → "Check now").
 * Resolves to the info object, or null when there's nothing to install.
 */
export function checkForUpdate({ force = false } = {}) {
  if (inFlight) return inFlight;
  if (!force && lastCheckedAt && Date.now() - lastCheckedAt < RECHECK_MS) {
    return Promise.resolve(state.info);
  }

  const run = async () => {
    setState({ checking: true });
    if (isTauri()) writeLastPing(Date.now());
    try {
      let info = null;
      if (isTauri()) info = await checkDesktop();
      else if (canCheckExtension()) info = await checkExtension();
      lastCheckedAt = Date.now();
      setState({ info });
      return info;
    } catch {
      // Offline / rate-limited / no release yet — keep whatever we knew.
      return state.info;
    } finally {
      setState({ checking: false });
      inFlight = null;
    }
  };

  inFlight = run();
  return inFlight;
}

function readLastPing() {
  try { return parseInt(localStorage.getItem(LAST_PING_KEY) || '0', 10) || 0; } catch { return 0; }
}

function writeLastPing(ms) {
  try { localStorage.setItem(LAST_PING_KEY, String(ms)); } catch { /* ignore */ }
}

// Due when 6h have passed, or when the user is active on a UTC day nothing
// has pinged yet. An idle machine therefore pings at most every 6h, and an
// active one gets a row for every day it was used.
function heartbeatDue() {
  const last = readLastPing();
  if (!last) return true;
  const now = Date.now();
  if (now - last >= RECHECK_MS) return true;
  return utcDay(last) !== utcDay(now) && wasActiveToday();
}

let heartbeatStarted = false;
/**
 * Desktop only, once per window that shows the update UI (the main window).
 * Ticks every 15 min, and on focus / becoming visible, which also catches a
 * wake from sleep — timers don't fire while the machine sleeps.
 */
export function startHeartbeat() {
  if (heartbeatStarted || !isTauri() || typeof window === 'undefined') return;
  heartbeatStarted = true;
  const tick = () => {
    if (heartbeatDue()) checkForUpdate({ force: true }).catch(() => {});
  };
  setInterval(tick, HEARTBEAT_TICK_MS);
  window.addEventListener('focus', tick);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tick();
  });
}

/** Send the heartbeat now (e.g. right after the feedback prompt is answered). */
export function pingSoon() {
  if (isTauri()) checkForUpdate({ force: true }).catch(() => {});
}

/**
 * Apply the pending update: the bundled Tauri updater first on every platform,
 * which downloads the signed artifact, replaces the app in place and relaunches
 * — no manual download/reinstall, and nothing depending on how the app was
 * installed. winget is a Windows-only fallback for the case where the updater
 * can't install, and the release page is the last resort. The extension just
 * reloads itself. Every handoff tears down this page, so the resolved value
 * only matters when all of them failed.
 *
 * Windows used to try winget *first*, which never worked: it asked for a
 * package id that matches nothing, and `run_winget_upgrade` reported success as
 * soon as the process spawned. So this function returned true while the update
 * had actually failed, and the updater below it was unreachable on Windows.
 */
export async function installUpdate() {
  const info = state.info;
  if (!info || state.installing) return false;
  setState({ installing: true });
  try {
    if (info.target === 'extension') {
      // Reloading closes this tab; the worker reopens a fresh one afterwards.
      await chrome.storage.local.set({ reopenAfterUpdate: true });
      chrome.runtime.reload();
      return true;
    }
    const { invoke } = await import('@tauri-apps/api/core');
    const errors = [];
    try {
      await invoke('install_native_update');
      return true;
    } catch (e) {
      errors.push(`updater: ${e}`);
    }
    // Windows only, and only if the updater couldn't do it. Rejects when winget
    // doesn't recognise this install rather than claiming to have upgraded it.
    try {
      await invoke('run_winget_upgrade');
      return true;
    } catch (e) {
      errors.push(`winget: ${e}`);
    }
    console.error('[Update] every install path failed:', errors.join(' · '));
    try { await invoke('open_url', { url: info.notesUrl }); }
    catch { window.open(info.notesUrl, '_blank'); }
    return false;
  } finally {
    setState({ installing: false });
  }
}

/** Opens the release notes for the pending update. */
export async function openReleaseNotes() {
  const url = state.info?.notesUrl || RELEASES_URL;
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_url', { url });
      return;
    } catch { /* fall through to window.open */ }
  }
  window.open(url, '_blank', 'noreferrer');
}
