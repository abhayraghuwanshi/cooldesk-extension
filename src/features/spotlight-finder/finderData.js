import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchLocalServers } from '../../shared/devServers';
import { fetchCooldesk } from '../../services/cooldeskService';
import { commandCwd } from '../terminal/runInTerminal';

// Data the Finder screens read: running dev servers (sidecar /local/servers),
// and a workspace's projects with their saved `.cooldesk/commands.json`.

const EDITORS = ['vscode', 'cursor', 'zed', 'windsurf', 'webstorm', 'idea'];
const DOTS = ['#8b7cf6', '#38bdf8', '#f59e0b', '#4ade80', '#f472b6', '#fb923c'];

/** The sidebar section id for a workspace. */
export const wsSection = (id) => `ws:${id}`;
/** The sidebar section id for a folder place (Home, Downloads, …). */
export const placeSection = (path) => `place:${path}`;

async function invoke(cmd, args) {
    const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
    return tauriInvoke(cmd, args);
}

/** Standard folders that exist on this machine: [{ name, path }]. */
export function useUserPlaces(active) {
    const [places, setPlaces] = useState([]);
    useEffect(() => {
        if (!active) return undefined;
        let live = true;
        invoke('get_user_places')
            .then(list => { if (live) setPlaces(Array.isArray(list) ? list : []); })
            .catch(() => { if (live) setPlaces([]); });
        return () => { live = false; };
    }, [active]);
    return places;
}

/** Folders used lately (macOS's own record, via get_frequent_folders): [{ name, path }]. */
export function useRecentFolders(active) {
    const [folders, setFolders] = useState([]);
    useEffect(() => {
        if (!active) return undefined;
        let live = true;
        invoke('get_frequent_folders')
            .then(list => { if (live) setFolders(Array.isArray(list) ? list : []); })
            .catch(() => { if (live) setFolders([]); });
        return () => { live = false; };
    }, [active]);
    return folders;
}

/**
 * Save a sample workspace built from this machine: up to two of the folders
 * you use most (preferring ones with a `.cooldesk/` setup, so their saved
 * commands show), opened as VS Code projects, plus a few links. Returns it.
 */
export async function createSampleWorkspace() {
    const frequent = await invoke('get_frequent_folders').catch(() => []);
    const folders = Array.isArray(frequent) ? frequent.slice(0, 12) : [];
    const withSetup = [];
    for (const f of folders) {
        if (withSetup.length >= 2) break;
        const cd = await fetchCooldesk(f.path).catch(() => null);
        if (cd?.exists) withSetup.push(f);
    }
    const projects = (withSetup.length ? withSetup : folders.slice(0, 2));
    const now = Date.now();
    const workspace = {
        id: `ws_${now}_${Math.random().toString(36).slice(2, 8)}`,
        name: 'Sample workspace',
        description: 'Made from the Finder view — delete it any time.',
        createdAt: now,
        gridType: 'ItemGrid',
        status: 'active',
        urls: [
            { url: 'https://cool-desk.com', title: 'CoolDesk', addedAt: now },
            { url: 'https://github.com', title: 'GitHub', addedAt: now },
            { url: 'http://localhost:5173', title: 'Local dev server', addedAt: now },
        ],
        apps: projects.flatMap(f => [
            { name: f.name, path: f.path, appType: 'folder', icon: null },
            { name: f.name, path: f.path, appType: 'vscode', icon: null },
        ]),
    };
    const { saveWorkspace } = await import('../../db/index.js');
    await saveWorkspace(workspace);
    return workspace;
}

/** A folder's children (folders first), reloaded when `path` changes. */
export function useFolder(path) {
    const [state, setState] = useState({ items: [], error: null, loading: true, path: null }); // path: whose items these are
    const [rev, setRev] = useState(0);
    const shown = useRef(null);
    useEffect(() => {
        let live = true;
        // `reload()` of the folder on screen keeps its list up meanwhile.
        if (shown.current !== path) setState(s => ({ ...s, loading: true, error: null }));
        invoke('list_dir', { path })
            .then(items => { if (live) { shown.current = path; setState({ items: Array.isArray(items) ? items : [], error: null, loading: false, path }); } })
            .catch(err => { if (live) { shown.current = null; setState({ items: [], error: String(err || 'Could not read this folder'), loading: false, path }); } });
        return () => { live = false; };
    }, [path, rev]);
    const reload = useCallback(() => setRev(r => r + 1), []);
    return { ...state, reload };
}

/** A workspace's dot colour: its own, else one from the palette by position. */
export const wsDot = (ws, i) => ws?.color || DOTS[Math.max(0, i) % DOTS.length];

/** Running dev servers, refreshed every few seconds while `active`. */
export function useLocalServers(active) {
    const [servers, setServers] = useState([]);
    const [error, setError] = useState(false);
    const refresh = useCallback(async () => {
        try {
            setServers(await fetchLocalServers());
            setError(false);
        } catch {
            setError(true);
        }
    }, []);
    useEffect(() => {
        if (!active) return undefined;
        refresh();
        const t = setInterval(refresh, 5000);
        return () => clearInterval(t);
    }, [active, refresh]);
    return { servers, error, refresh };
}

const norm = (p) => (p || '').replace(/[\\/]+$/, '').toLowerCase();
const baseName = (p) => (p || '').split(/[\\/]/).filter(Boolean).pop() || p;

/**
 * A workspace's items, sorted into the screen's groups. A folder and the
 * editor project for the same path are one project row (opens in the editor
 * when there is one).
 */
export function splitWorkspace(ws) {
    const links = (ws?.urls || []).filter(u => u?.url);
    const projects = new Map();
    const apps = [];
    for (const a of ws?.apps || []) {
        const type = (a.appType || '').toLowerCase();
        if (a.path && (type === 'folder' || EDITORS.includes(type))) {
            const key = norm(a.path);
            const prev = projects.get(key) || { path: a.path, name: a.name || baseName(a.path), folder: null, editor: null };
            if (type === 'folder') prev.folder = a; else prev.editor = a;
            projects.set(key, prev);
        } else {
            apps.push(a);
        }
    }
    return { links, projects: [...projects.values()], apps };
}

/** Saved commands for each project path: [{ key, label, run, cwd, project }]. */
export function useProjectCommands(projects) {
    const [commands, setCommands] = useState([]);
    const key = projects.map(p => norm(p.path)).join('|');
    useEffect(() => {
        let live = true;
        setCommands([]);
        Promise.all(projects.map(async (p) => {
            const cd = await fetchCooldesk(p.path).catch(() => null);
            if (!cd?.exists) return [];
            return cd.commands
                .filter(c => c?.run)
                .map((c, i) => ({
                    key: `${norm(cd.path)}#${c.id || i}`,
                    label: c.label || c.run,
                    run: c.run,
                    cwd: commandCwd(cd.path, c.cwd),
                    project: p.name,
                }));
        })).then(lists => { if (live) setCommands(lists.flat()); });
        return () => { live = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    return commands;
}

/** Servers whose folder is inside one of the workspace's projects. */
export function serversForProjects(servers, projects) {
    const roots = projects.map(p => ({ root: norm(p.path), name: p.name }));
    return servers.flatMap(s => {
        const dir = norm(s.dir);
        const hit = dir && roots.find(r => dir === r.root || dir.startsWith(`${r.root}/`) || dir.startsWith(`${r.root}\\`));
        return hit ? [{ ...s, project: hit.name }] : [];
    });
}

export const projectNameOf = baseName;
