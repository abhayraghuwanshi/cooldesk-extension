// Sessions put away in a workspace (`ws.sessions`): one piece of work in a
// project — a ticket, a task — whose tabs closed for now and come back on
// Continue. Pure helpers; BrowseView puts sessions away and continues them.
//
// A saved session: { id, name, label, tabs: [tab snapshot], active, savedAt,
// createdAt, done, doneAt } — `id` is the session's own (its board group's),
// `name` what you called it ('' when unnamed), `label` the name it showed
// with (an unnamed one's comes from its pages), `tabs` what tabSnapshot
// keeps of each, `active` the index of the tab you were last on. Saved
// sessions are never removed on their own except finished (`done`) ones
// past MAX_DONE, oldest first.

import { autoName } from './autoName.js';

/** Workspace context to show beside a session, when it adds a distinct name. */
export function sessionWorkspaceLabel(sessionName, workspaceName) {
  const label = workspaceName?.trim();
  return label && label.toLowerCase() !== sessionName?.trim().toLowerCase() ? label : '';
}

export const MAX_DONE = 30;

/** What a saved session keeps of a tab snapshot: its page, file, folder,
 *  note, shell folder or built-in page. A shell's start command is left
 *  out, so continuing a session never runs anything on its own. Null when
 *  there's nothing to come back to (a blank tab). */
export function sessionTab(snap) {
  if (!snap || snap.utility) return null;
  if (!(snap.url || snap.file || snap.term || snap.note || snap.special)) return null;
  const { utility: _utility, ...rest } = snap;
  return rest.term ? { ...rest, term: { cwd: rest.term.cwd ?? null } } : rest;
}

/** `list` with `rec` saved: first, in place of an older copy of it. */
export function upsertSession(list, rec) {
  return trimDone([rec, ...(Array.isArray(list) ? list : []).filter(s => s && s.id !== rec.id)]);
}

/** `list` with session `id` marked finished (or not). */
export function markSessionDone(list, id, done = true, now = Date.now()) {
  return trimDone((Array.isArray(list) ? list : []).map(s => (s?.id === id ? { ...s, done, doneAt: done ? now : null } : s)));
}

// Past MAX_DONE finished sessions, the oldest finished ones go.
function trimDone(list) {
  const done = list.filter(s => s.done).sort((a, b) => (b.doneAt || b.savedAt || 0) - (a.doneAt || a.savedAt || 0));
  if (done.length <= MAX_DONE) return list;
  const drop = new Set(done.slice(MAX_DONE).map(s => s.id));
  return list.filter(s => !drop.has(s.id));
}

/** The sessions waiting to be continued (not finished), last saved first. */
export function waitingSessions(list) {
  return (Array.isArray(list) ? list : []).filter(s => s && !s.done && Array.isArray(s.tabs) && s.tabs.length)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

/** The finished sessions, last finished first. */
export function finishedSessions(list) {
  return (Array.isArray(list) ? list : []).filter(s => s?.done && Array.isArray(s.tabs))
    .sort((a, b) => (b.doneAt || b.savedAt || 0) - (a.doneAt || a.savedAt || 0));
}

/** When it was saved, short: "just now", "5 min ago", "yesterday", "Dec 3". */
export function savedWhen(ts, now = Date.now()) {
  if (!ts) return '';
  const min = Math.round((now - ts) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// Each window keeps its tabs and board under its own key (surface.js
// windowKey): the main window's plain, another's suffixed with its label.
const keyFor = (base, label) => (label && label !== 'main' ? `${base}.${label}` : base);

/** The sessions open in the other windows `labels` (not `me`): session id →
 *  that window's label. Read from their saved tabs and boards, so as of
 *  each window's last change. A session counts as open there while one of
 *  that window's tabs is in it. */
export function sessionsOpenElsewhere(labels, me, storage) {
  const out = new Map();
  for (const label of labels || []) {
    if (!label || label === me) continue;
    try {
      const board = JSON.parse(storage.getItem(keyFor('cooldesk.browse.board', label)) || 'null');
      const tabs = JSON.parse(storage.getItem(keyFor('cooldesk.browse.tabs', label)) || 'null')?.tabs || [];
      if (!board?.assign || !Array.isArray(board.groups)) continue;
      const ids = new Set(board.groups.map(g => g.id));
      for (const tab of tabs) {
        const gid = board.assign[tab?.id];
        if (gid && ids.has(gid) && !out.has(gid)) out.set(gid, label);
      }
    } catch { /* that window's storage is unreadable: treat as closed */ }
  }
  return out;
}

// ── What's open, for agents ─────────────────────────────────────────
// list_sessions (MCP /mcp/edit, answered by agentEditBridge) reads every
// window's tabs and board from storage, as the windows saved them.

const tabKind = (t) => (t.url ? 'page' : t.file ? (t.file.isDir ? 'folder' : 'file') : t.term ? 'shell' : t.note ? 'note' : 'other');

/** A saved tab as an agent sees it: its title and what it is (a page's
 *  url, a file's path, a shell's folder, a note), never a shell's command
 *  or keys. A blank new tab is null. */
export function describeTab(t) {
  if (!t) return null;
  const title = t.title || '';
  if (t.url) return { title, url: t.url };
  if (t.file?.path) return { title: title || t.file.path.split('/').pop(), file: t.file.path };
  if (t.term) return { title: title || 'Shell', shell: t.term.cwd || '' };
  if (t.note) return { title: title || 'Note', note: true };
  if (t.special) return { title: title || t.special, special: t.special };
  return null;
}

/** Each window in `labels` with what it has open: [{ window (its label),
 *  sessions: [{ id, name, workspaceId, current, tabs }], scratch: [tabs],
 *  scratchCurrent }]; tabs as describeTab gives them, blank ones left out.
 *  `current`: the session of the tab the window is on. A window with
 *  nothing open is left out. */
export function openSessionsByWindow(labels, storage) {
  const out = [];
  for (const label of labels || []) {
    try {
      const saved = JSON.parse(storage.getItem(keyFor('cooldesk.browse.tabs', label)) || 'null');
      const tabs = Array.isArray(saved?.tabs) ? saved.tabs : [];
      if (!tabs.length) continue;
      const board = JSON.parse(storage.getItem(keyFor('cooldesk.browse.board', label)) || 'null') || {};
      const assign = board.assign || {};
      const groups = new Map((Array.isArray(board.groups) ? board.groups : [])
        .map(g => [g.id, { id: g.id, name: g.name || '', workspaceId: g.workspaceId ?? null, tabs: [], members: [] }]));
      const scratch = [];
      let currentGid = null;
      for (const t of tabs) {
        const group = groups.get(assign[t?.id]) || null;
        if (t?.id === saved.activeId) currentGid = group ? group.id : 'scratch';
        const d = describeTab(t);
        if (!d) continue;
        if (group) { group.tabs.push(d); group.members.push({ url: t.url, title: t.title, kind: tabKind(t) }); } else scratch.push(d);
      }
      const sessions = [...groups.values()].filter(g => g.tabs.length).map(({ members, ...g }) => ({
        ...g, name: g.name || autoName(members), current: g.id === currentGid,
      }));
      if (!sessions.length && !scratch.length) continue;
      out.push({ window: label, sessions, scratch, scratchCurrent: currentGid === 'scratch' });
    } catch { /* that window's storage is unreadable: left out */ }
  }
  return out;
}

// ── Pages left behind ───────────────────────────────────────────────
// A page you left in a session (went on from, or closed) after a few
// seconds on it, kept per workspace (every window shares them), so a new
// session's home can offer it under "From last session". Each: { url,
// title, sessionId, session (its name then), at, sessions (every session it
// was left in) }. One left in several sessions is suggested for saving.

export const LEFTOVERS_KEY = 'cooldesk.sessions.leftovers';
export const MAX_LEFTOVERS = 40;
export const MIN_DWELL_MS = 4000;

const SEARCH_HOST = /^(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.brave\.com|search\.yahoo\.com|ecosia\.org|kagi\.com|perplexity\.ai)$/;
/** Search results and sign-in pages: places you pass through on the way to
 *  the work, not the work. */
export function isPassingPage(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return true;
    const host = u.hostname.replace(/^www\./, '');
    if (SEARCH_HOST.test(host)) return true;
    if (/^(accounts|login|auth|signin|sso)\./.test(host)) return true;
    return /\/(login|log-in|signin|sign-in|signup|sign-up|oauth2?|authorize|sso)(\/|$)/i.test(u.pathname);
  } catch {
    return true;
  }
}

/** `map` (workspace id → pages) with `entry` added for workspace `wsId`:
 *  first, in place of an older visit to the same page. */
export function addLeftover(map, wsId, entry, max = MAX_LEFTOVERS) {
  const key = String(wsId);
  const list = Array.isArray(map?.[key]) ? map[key] : [];
  const before = list.find(p => p?.url === entry.url);
  // Every session it was left in (newest first): a page you keep coming
  // back to is one to suggest saving.
  const sessions = [...new Set([entry.sessionId, ...(before?.sessions || (before?.sessionId != null ? [before.sessionId] : []))]
    .filter(id => id != null))].slice(0, MAX_SESSIONS_PER_PAGE);
  return { ...(map || {}), [key]: [{ ...entry, sessions }, ...list.filter(p => p?.url !== entry.url)].slice(0, max) };
}

const MAX_SESSIONS_PER_PAGE = 8;
/** How many sessions page `p` was left behind in. */
export const sessionsLeftIn = (p) => (Array.isArray(p?.sessions) ? p.sessions.length : p?.sessionId != null ? 1 : 0);
/** The pages left behind in at least `min` sessions, most sessions first:
 *  worth saving in the workspace. */
export function returningPages(pages, min = 2) {
  return (pages || []).filter(p => sessionsLeftIn(p) >= min).sort((a, b) => sessionsLeftIn(b) - sessionsLeftIn(a) || (b.at || 0) - (a.at || 0));
}

/** `map` without page `url` in workspace `wsId`. */
export function removeLeftover(map, wsId, url) {
  const key = String(wsId);
  if (!Array.isArray(map?.[key])) return map || {};
  return { ...map, [key]: map[key].filter(p => p?.url !== url) };
}

/** Workspace `wsId`'s pages left behind, newest first, less the URLs in
 *  `skip` (saved in the workspace, open now) and the ones left in session
 *  `notSession` (the one you're in). */
export function leftoversFor(map, wsId, { skip = new Set(), notSession = null } = {}) {
  const list = Array.isArray(map?.[String(wsId)]) ? map[String(wsId)] : [];
  return list.filter(p => p?.url && !skip.has(p.url) && (notSession == null || p.sessionId !== notSession))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}
