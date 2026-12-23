// Webview storage is a write queue in Tauri and a fallback elsewhere.
const PREFIX = 'cooldesk.browse.change.v1.';
const EVENT = 'cooldesk-recent-changes';
const MAX_ENTRIES = 300;
const isDesktop = () => !!globalThis.window?.__TAURI_INTERNALS__;
let pendingFlush;

async function flushChanges() {
  if (!pendingFlush) {
    pendingFlush = (async () => {
      const { invoke } = await import('@tauri-apps/api/core');
      for (;;) {
        const entries = readChanges().slice(0, MAX_ENTRIES);
        if (!entries.length) return;
        await invoke('browser_history_store', { entries });
        for (const { id } of entries) localStorage.removeItem(id);
      }
    })().finally(() => { pendingFlush = undefined; });
  }
  return pendingFlush;
}

export const HISTORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'visit', label: 'Pages' },
  { id: 'tab', label: 'Tabs' },
  { id: 'files', label: 'Files & Shelf' },
  { id: 'workspace', label: 'Workspaces' },
];

export function historyCategory(kind) {
  if (kind === 'file' || kind === 'shelf' || kind === 'import') return 'files';
  return kind;
}

function normalizeChange(entry) {
  if (typeof entry?.label !== 'string' || !entry.label.trim() ||
      !Number.isFinite(entry.at) || Math.abs(entry.at) > 8.64e15) return null;
  const clean = { label: entry.label.trim(), at: entry.at, isDir: entry.isDir === true };
  for (const key of ['kind', 'event', 'detail', 'path']) {
    if (typeof entry[key] === 'string' && entry[key].trim()) clean[key] = entry[key];
  }
  try {
    const url = new URL(entry.url);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      url.username = '';
      url.password = '';
      clean.url = url.href;
      clean.label = clean.label.replace(entry.url, clean.url);
    }
  } catch { /* File and workspace actions may have no URL. */ }
  return clean;
}

function readChanges() {
  const entries = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      const entry = normalizeChange(JSON.parse(localStorage.getItem(key)));
      if (entry) entries.push({ ...entry, id: key });
    } catch { /* An unreadable entry should not hide the rest. */ }
  }
  return entries.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
}

function filterRecentVisits(entries, visitLimit) {
  if (!visitLimit) return entries;
  const visits = [];
  const seen = new Set();
  for (const entry of entries) {
    if (entry.kind !== 'visit' || !entry.url || seen.has(entry.url)) continue;
    seen.add(entry.url);
    visits.push(entry);
    if (visits.length >= visitLimit) break;
  }
  return visits;
}

export async function recentChanges({ visitLimit } = {}) {
  if (isDesktop()) {
    try {
      await flushChanges().catch(error => console.warn('[History] Pending writes:', error));
      const { invoke } = await import('@tauri-apps/api/core');
      const stored = await invoke('browser_history_list', { visitLimit });
      const entries = new Map(readChanges().map(entry => [entry.id, entry]));
      for (const row of stored) {
        const entry = normalizeChange(row);
        if (entry && typeof row.id === 'string') entries.set(row.id, { ...entry, id: row.id });
      }
      return filterRecentVisits([...entries.values()].sort((a, b) => b.at - a.at || b.id.localeCompare(a.id)), visitLimit);
    } catch (error) {
      console.warn('[History] Database unavailable:', error);
    }
  }
  try { return filterRecentVisits(readChanges(), visitLimit).slice(0, MAX_ENTRIES); } catch { return []; }
}

export function recordRecentChange(change) {
  try {
    const at = Date.now();
    const id = `${PREFIX}${at.toString(36)}-${Math.random().toString(36).slice(2)}`;
    const entry = normalizeChange({ ...change, at });
    if (!entry) return;
    localStorage.setItem(id, JSON.stringify(entry));
    if (isDesktop()) {
      void flushChanges().catch(error => console.warn('[History] Queued for retry:', error));
    } else {
      for (const entry of readChanges().slice(MAX_ENTRIES)) localStorage.removeItem(entry.id);
    }
    window.dispatchEvent(new Event(EVENT));
  } catch { /* Recording history should never fail the completed action. */ }
}

export function subscribeToRecentChanges(callback) {
  let disposed = false;
  let unlisten;
  if (isDesktop()) {
    import('@tauri-apps/api/event').then(({ listen }) => listen('browser-history-changed', callback))
      .then(off => { if (disposed) off(); else unlisten = off; })
      .catch(error => console.warn('[History] Change listener unavailable:', error));
  }
  const onStorage = ({ key }) => { if (key === null || key.startsWith(PREFIX)) callback(); };
  window.addEventListener(EVENT, callback);
  window.addEventListener('storage', onStorage);
  return () => {
    disposed = true;
    unlisten?.();
    window.removeEventListener(EVENT, callback);
    window.removeEventListener('storage', onStorage);
  };
}

// Older versions recorded tab management alongside work activity.
const UTILITY_TAB_OPENS = new Set([
  'Opened tab', 'Opened History', 'Opened Clipboard', 'Opened Shelf',
  'Opened Downloads', 'Opened Clipboard & Shelf', 'Opened Cleaner', 'Opened Library',
  'Opened Settings', 'Opened Cool Activity', 'Opened Upload',
]);

function isVisibleActivity(entry, includeTabActivity) {
  if (entry.kind !== 'tab') return true;
  if (entry.event === 'tab_closed' || entry.event === 'tab_selected') {
    const openedLabel = entry.label.replace(/^(Closed|Switched to) /, 'Opened ');
    return includeTabActivity && (entry.url || entry.path || !UTILITY_TAB_OPENS.has(openedLabel));
  }
  return entry.event !== 'tab_opened' || entry.url || entry.path || !UTILITY_TAB_OPENS.has(entry.label);
}

export function watchRecentChanges(onEntries, { includeTabActivity = false } = {}) {
  let version = 0;
  const refresh = async () => {
    const request = ++version;
    const entries = await recentChanges();
    if (request === version) onEntries(entries.filter(entry => isVisibleActivity(entry, includeTabActivity)));
  };
  const unsubscribe = subscribeToRecentChanges(refresh);
  void refresh();
  return () => { version += 1; unsubscribe(); };
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const thisYearFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

// A day as people say it: Today, Yesterday, the weekday within the week,
// then the date, with the year only when it isn't this one. Each is a
// distinct day, so lists can group by it.
export function describeChangeTime(at, now = new Date()) {
  const date = new Date(at);
  // Rounded: a day with a clock change is 23 or 25 hours long.
  const daysAgo = Math.round((midnight(now) - midnight(date)) / 86400000);
  return {
    day: daysAgo === 0 ? 'Today' : daysAgo === 1 ? 'Yesterday'
      : daysAgo > 1 && daysAgo < 7 ? weekdayFormat.format(date)
        : date.getFullYear() === now.getFullYear() ? thisYearFormat.format(date) : dateFormat.format(date),
    time: timeFormat.format(date),
    dateTime: date.toISOString(),
  };
}
