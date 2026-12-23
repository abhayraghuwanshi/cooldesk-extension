// A workspace's memory: one note per workspace that every session in it,
// and every agent working in it, reads first. Its top part says how to work
// here (what an AGENTS.md would say); the rest is what is known about the
// project: facts and decisions that outlive one session.
//
// It is an ordinary workspace note, marked by a tag, so the user reads and
// edits it like any other note and it syncs and backs up with them.
//
// Agents read it with workspace_memory on /mcp/edit (src-tauri/src/sidecar/
// mcp.rs → agentEditBridge.js). They never write it: suggest_memory queues
// lines here (`SUGGESTIONS_KEY`, localStorage, shared by the app's windows)
// and the user adds or dismisses each one on the note itself (NoteTab). A
// page an agent read can't plant a line that every later session would
// then be told.

export const MEMORY_TAG = 'workspace-memory';
export const MEMORY_TITLE = 'Memory';
export const SUGGESTIONS_KEY = 'cooldesk.memory.suggestions';
export const SUGGESTIONS_EVENT = 'cooldesk-memory-suggestions';

/** At most this many lines per suggest_memory call, and waiting per workspace. */
export const MAX_PER_CALL = 10;
export const MAX_WAITING = 30;
export const MAX_LINE = 400;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const MEMORY_TEMPLATE = [
  '<h2>How to work here</h2>',
  '<p><em>For agents and for you: the commands to use, what to avoid, where things are. Like an AGENTS.md for this workspace.</em></p>',
  '<h2>What we know</h2>',
  '<p><em>Facts and decisions that hold for the whole workspace, not one session. Lines agents suggest wait above until you add them.</em></p>',
].join('');

export const isMemoryNote = (note) => Array.isArray(note?.tags) && note.tags.includes(MEMORY_TAG);

/** The workspace's memory note among its notes; the oldest if there are two. */
export function findMemoryNote(notes) {
  const found = (notes || []).filter(isMemoryNote);
  if (!found.length) return null;
  return found.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0];
}

/** A new memory note for `ws` (not saved). */
export function newMemoryNote(ws, now = Date.now()) {
  return {
    id: `wsmem_${now}_${Math.random().toString(36).slice(2, 7)}`,
    workspaceId: String(ws.id),
    title: MEMORY_TITLE,
    text: MEMORY_TEMPLATE,
    folder: String(ws.name || '').slice(0, 50),
    type: 'richtext',
    tags: [MEMORY_TAG],
    pinned: true,
    createdAt: now,
    updatedAt: now,
  };
}

// The db layer wraps results as { success, data }; tests pass bare arrays.
const unwrap = (res) => (Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : []);

/** `ws`'s memory note, made from the template the first time. */
export async function ensureMemoryNote(ws, db) {
  const api = db || await import('../db/index.js');
  const found = findMemoryNote(unwrap(await api.listWorkspaceNotes(String(ws.id))));
  if (found) return found;
  const note = newMemoryNote(ws);
  const saved = await api.saveWorkspaceNote(note);
  if (saved?.success === false) throw new Error(saved.error?.message || 'Could not save the memory note');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cooldesk-notes-changed', { detail: { workspaceId: note.workspaceId } }));
  }
  return note;
}

// ── Which workspace an agent means ─────────────────────────────────────

const trimSlash = (p) => String(p || '').replace(/\/+$/, '');
const inside = (path, dir) => {
  const p = trimSlash(path);
  const d = trimSlash(dir);
  return !!d && (p === d || p.startsWith(`${d}/`));
};

/**
 * The workspace named `name` (exact, case ignored), else the one with a
 * folder holding `folder` (the deepest such folder wins: a monorepo's
 * package before the monorepo). Null when neither matches.
 */
export function workspaceFor(workspaces, { name, folder } = {}) {
  const list = workspaces || [];
  if (name) {
    const want = String(name).trim().toLowerCase();
    const ws = list.find(w => String(w.name || '').trim().toLowerCase() === want) || list.find(w => String(w.id) === String(name));
    if (ws) return ws;
  }
  if (folder) {
    let best = null;
    let depth = -1;
    for (const ws of list) {
      for (const app of ws.apps || []) {
        if (app?.appType && app.appType !== 'folder') continue;
        if (!app?.path || !inside(folder, app.path)) continue;
        const d = trimSlash(app.path).length;
        if (d > depth) { best = ws; depth = d; }
      }
    }
    if (best) return best;
  }
  return null;
}

// ── Suggestions waiting for the user ───────────────────────────────────

function readAll(storage) {
  try {
    const all = JSON.parse(storage.getItem(SUGGESTIONS_KEY) || '{}');
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  } catch { return {}; }
}

function writeAll(storage, all) {
  for (const key of Object.keys(all)) if (!all[key]?.length) delete all[key];
  storage.setItem(SUGGESTIONS_KEY, JSON.stringify(all));
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SUGGESTIONS_EVENT));
}

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The lines waiting for `workspaceId`, oldest first. */
export function listSuggestions(workspaceId, storage = globalThis.localStorage) {
  if (!storage || workspaceId == null) return [];
  const list = readAll(storage)[String(workspaceId)];
  return Array.isArray(list) ? list : [];
}

/**
 * Queue `lines` for the user to add to `workspaceId`'s memory. A line
 * already waiting, or already in `memoryText`, is skipped. `from`:
 * { source: who suggests it (e.g. "Claude Code"), session: its session's
 * name }. Returns { added, skipped, waiting }.
 */
export function addSuggestions(workspaceId, lines, from = {}, memoryText = '', storage = globalThis.localStorage, now = Date.now()) {
  const all = readAll(storage);
  const key = String(workspaceId);
  const list = Array.isArray(all[key]) ? all[key] : [];
  const known = new Set(list.map(s => norm(s.text)));
  const inMemory = norm(memoryText);
  const source = String(from.source || 'An agent').trim().slice(0, 60);
  const session = from.session ? String(from.session).trim().slice(0, 80) : null;
  const added = [];
  const skipped = [];
  for (const raw of (Array.isArray(lines) ? lines : [lines]).slice(0, MAX_PER_CALL)) {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE);
    if (!text) continue;
    const n = norm(text);
    if (known.has(n)) { skipped.push({ text, reason: 'already waiting' }); continue; }
    if (inMemory.includes(n)) { skipped.push({ text, reason: 'already in memory' }); continue; }
    if (list.length >= MAX_WAITING) { skipped.push({ text, reason: `${MAX_WAITING} lines are already waiting for the user` }); continue; }
    const item = { id: `ms_${now}_${list.length}_${Math.random().toString(36).slice(2, 6)}`, text, source, session, at: now };
    list.push(item);
    known.add(n);
    added.push(item);
  }
  all[key] = list;
  if (added.length) writeAll(storage, all);
  return { added, skipped, waiting: list.length };
}

/** Take one waiting line off `workspaceId`'s list (added or dismissed). */
export function removeSuggestion(workspaceId, id, storage = globalThis.localStorage) {
  const all = readAll(storage);
  const key = String(workspaceId);
  const list = Array.isArray(all[key]) ? all[key] : [];
  const next = list.filter(s => s.id !== id);
  if (next.length === list.length) return false;
  all[key] = next;
  writeAll(storage, all);
  return true;
}

/** Call `fn` when any window changes the waiting lines. Returns a stop. */
export function onSuggestionsChanged(fn) {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e) => { if (!e.key || e.key === SUGGESTIONS_KEY) fn(); };
  window.addEventListener('storage', onStorage);
  window.addEventListener(SUGGESTIONS_EVENT, fn);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(SUGGESTIONS_EVENT, fn);
  };
}

const shortDate = (at) => {
  try { return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch { return ''; }
};

/**
 * The note's html with `item` added as the last bullet, saying who
 * suggested it and when, so a later reader can tell its age and source.
 * Joins the note's closing list if it ends in one.
 */
export function appendFact(html, item) {
  const body = String(html || '');
  const from = [item.source, item.session && `session ${item.session}`, shortDate(item.at)].filter(Boolean).join(' · ');
  const li = `<li><p>${esc(item.text)}${from ? ` <em>(${esc(from)})</em>` : ''}</p></li>`;
  const end = body.trimEnd();
  if (end.endsWith('</ul>')) return `${end.slice(0, -'</ul>'.length)}${li}</ul>`;
  return `${body}<ul>${li}</ul>`;
}
