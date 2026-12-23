/**
 * Answers the sidecar's workspace requests from /mcp/edit (src-tauri/src/
 * sidecar/mcp.rs `ask_app`): an agent the user drives directly, such as
 * Claude Code, listing and editing workspaces, listing sessions, and
 * reading a workspace's memory (workspaceMemory.js) or suggesting lines for
 * it, which wait for the user to add them.
 *
 * The app's IndexedDB is the source of truth for workspaces, so edits run
 * here through the same validateActions/applyActions as Spotlight's Apply
 * button, not against the sidecar's merged copy (which would union a removed
 * url straight back in). Spotlight's own agent never gets these tools: it
 * reads /mcp, which stays read-only, and still proposes changes as cards.
 *
 * Started once, from the Spotlight window only, so a request is never
 * applied twice by two windows.
 */
import { SIDECAR_HTTP } from '../../shared/config/sidecar.js';

// Only what /mcp/edit advertises. Project (.cooldesk) resources write files
// in the user's repos and stay a proposal-card action.
const ALLOWED = new Set(['create_workspace', 'rename_workspace', 'add_url', 'remove_url', 'add_app', 'remove_app']);

let started = false;

async function currentWorkspaces() {
    const { listWorkspaces } = await import('../../db/index.js');
    const res = await listWorkspaces();
    return res?.success ? res.data : (Array.isArray(res) ? res : []);
}

async function list() {
    const workspaces = (await currentWorkspaces()).map(w => ({
        name: w.name,
        urls: (w.urls || []).map(u => ({ url: u.url, title: u.title || '' })),
        apps: (w.apps || []).map(a => ({ name: a.name, path: a.path, appType: a.appType || '' })),
    }));
    return { ok: true, workspaces };
}

// Sessions (board groups) open in each window, from what the windows saved,
// and the ones put away in each workspace. Only reads.
async function windowLabels() {
    try {
        const { invoke } = await import('@tauri-apps/api/core');
        const list = await invoke('app_windows_list');
        if (Array.isArray(list) && list.length) return list.map(w => w.label);
    } catch { /* not the desktop app: the first window only */ }
    return ['main'];
}

async function sessions() {
    const { openSessionsByWindow, waitingSessions, finishedSessions, savedWhen } = await import('../../shared/sessions.js');
    const workspaces = await currentWorkspaces();
    const wsName = (id) => (id == null ? null : workspaces.find(w => String(w.id) === String(id))?.name || null);
    let names = {};
    try { names = JSON.parse(localStorage.getItem('cooldesk.window.names') || '{}') || {}; } catch { /* default names */ }
    const windowName = (label) => names[label] || (label === 'main' ? 'Window 1' : `Window ${String(label).replace(/^main-/, '')}`);
    const open = openSessionsByWindow(await windowLabels(), localStorage).map(w => ({
        window: windowName(w.window),
        sessions: w.sessions.map(x => ({ name: x.name, workspace: wsName(x.workspaceId), current: x.current, tabs: x.tabs })),
        scratch: w.scratch,
        scratchCurrent: w.scratchCurrent,
    }));
    const saved = workspaces.map(ws => ({
        workspace: ws.name,
        waiting: waitingSessions(ws.sessions).map(rec => ({
            name: rec.label || rec.name || 'Session',
            saved: savedWhen(rec.savedAt),
            tabs: (rec.tabs || []).map(t => ({
                title: t.title || '',
                ...(t.url ? { url: t.url } : t.file?.path ? { file: t.file.path } : t.term ? { shell: t.term.cwd || '' } : t.note ? { note: true } : {}),
            })),
        })),
        finished: finishedSessions(ws.sessions).length,
    })).filter(x => x.waiting.length || x.finished);
    return { ok: true, open, saved };
}

// A workspace's memory note as text, and its sessions, which all work from
// it. `args`: { workspace } (a name) or { folder } (a path inside one of its
// folders, e.g. the agent's working directory).
async function pickWorkspace(args) {
    const { workspaceFor } = await import('../../shared/workspaceMemory.js');
    const workspaces = await currentWorkspaces();
    const ws = workspaceFor(workspaces, { name: args?.workspace, folder: args?.folder });
    if (ws) return { ws, workspaces };
    const names = workspaces.map(w => w.name).filter(Boolean).join(', ') || '(none yet)';
    const asked = args?.workspace ? `No workspace "${args.workspace}"` : args?.folder ? `No workspace holds the folder ${args.folder}` : 'Say which workspace';
    throw new Error(`${asked}. Pass workspace, one of: ${names}.`);
}

async function memory(args) {
    const { findMemoryNote, listSuggestions } = await import('../../shared/workspaceMemory.js');
    const { noteText } = await import('../../shared/noteText.js');
    const { listWorkspaceNotes } = await import('../../db/index.js');
    const { waitingSessions } = await import('../../shared/sessions.js');
    const { ws } = await pickWorkspace(args);
    const res = await listWorkspaceNotes(String(ws.id));
    const note = findMemoryNote(Array.isArray(res) ? res : res?.data);
    return {
        ok: true,
        workspace: ws.name,
        exists: !!note,
        text: note ? noteText(note.text) : '',
        updatedAt: note?.updatedAt || null,
        waiting: listSuggestions(ws.id).length,
        sessions: waitingSessions(ws.sessions).map(rec => rec.label || rec.name || 'Session'),
    };
}

async function suggestMemory(args) {
    const { addSuggestions, findMemoryNote } = await import('../../shared/workspaceMemory.js');
    const { noteText } = await import('../../shared/noteText.js');
    const { listWorkspaceNotes } = await import('../../db/index.js');
    const { ws } = await pickWorkspace(args);
    const res = await listWorkspaceNotes(String(ws.id));
    const note = findMemoryNote(Array.isArray(res) ? res : res?.data);
    const { added, skipped, waiting } = addSuggestions(ws.id, args?.lines, { source: args?.source, session: args?.session }, note ? noteText(note.text) : '');
    return { ok: true, workspace: ws.name, added: added.map(x => x.text), skipped, waiting };
}

async function apply(actions) {
    const { validateActions, applyActions, describeAction } = await import('../../services/workspaceActions');
    const raw = Array.isArray(actions) ? actions : [];
    const { valid, rejected } = validateActions(raw.filter(a => ALLOWED.has(a?.type)));
    for (const a of raw) {
        if (!ALLOWED.has(a?.type)) rejected.push({ action: a, reason: `"${a?.type}" can't be done from here` });
    }
    if (!valid.length) return { ok: true, applied: 0, results: [], rejected, errors: [] };

    const { applied, errors, ok } = await applyActions(valid, await currentWorkspaces());
    return {
        ok: true,
        applied,
        results: valid.map((a, i) => ({ action: describeAction(a), ok: !!ok[i] })),
        rejected,
        errors,
    };
}

export function initAgentEditBridge() {
    if (started || typeof window === 'undefined' || !window.electronAPI?.subscribe) return;
    started = true;

    window.electronAPI.subscribe('agent-app-request', async (req) => {
        if (!req?.requestId) return;
        let result;
        try {
            if (req.op === 'list') result = await list();
            else if (req.op === 'sessions') result = await sessions();
            else if (req.op === 'apply') result = await apply(req.actions);
            else if (req.op === 'memory') result = await memory(req);
            else if (req.op === 'suggest_memory') result = await suggestMemory(req);
            else result = { ok: false, error: `unknown request "${req.op}"` };
        } catch (e) {
            console.error('[AgentEditBridge] request failed:', e);
            result = { ok: false, error: String(e?.message || e) };
        }
        try {
            await fetch(`${SIDECAR_HTTP}/mcp/app-result`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...result, requestId: req.requestId }),
            });
        } catch (e) {
            console.warn('[AgentEditBridge] could not report result:', e);
        }
    });
}
