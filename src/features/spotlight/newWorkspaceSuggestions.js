import { getRunningAppContext } from './parts/appContext';

// What /new-workspace offers before the user searches for anything: name
// ideas and a ticked list of things they have open right now. Pure — the
// hook (useNewWorkspaceMode) fetches tabs, apps, folders and history and
// passes them in, so this can be reasoned about (and tested) on its own.
//
// Everything here is only a suggestion. Items start ticked or not, but
// nothing is saved until the user presses Create (⌘↵ or the button).

const MAX_ITEMS = 8;
const MAX_MORE = 5;

// Sites that are almost never part of a task's workspace. Their tabs are
// still listed, just unticked.
const NOISE = [
    'youtube.com', 'music.youtube.com', 'netflix.com', 'spotify.com', 'primevideo.com', 'hotstar.com',
    'twitch.tv', 'twitter.com', 'x.com', 'reddit.com', 'instagram.com', 'facebook.com', 'linkedin.com',
    'mail.google.com', 'outlook.live.com', 'web.whatsapp.com',
];

const EDITORS = ['code', 'vscode', 'visual studio code', 'cursor', 'windsurf', 'zed'];

export function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}

const isWebPage = (url) => /^https?:\/\//i.test(url || '') && !!hostOf(url) && !/^(localhost|127\.|0\.)/.test(hostOf(url));
const isNoise = (host) => NOISE.some(n => host === n || host.endsWith(`.${n}`));

/** "dash.cloudflare.com" → "Cloudflare", "github.com" → "GitHub". */
function siteLabel(host) {
    const known = { 'github.com': 'GitHub', 'gitlab.com': 'GitLab', 'figma.com': 'Figma', 'notion.so': 'Notion', 'linear.app': 'Linear' };
    const parts = host.split('.');
    const base = parts.length >= 2 ? parts.slice(-2).join('.') : host;
    if (known[base]) return known[base];
    const word = parts.length >= 2 ? parts[parts.length - 2] : host;
    return word.charAt(0).toUpperCase() + word.slice(1);
}

/** github.com/owner/repo/... → "repo". */
function githubRepo(url) {
    try {
        const u = new URL(url);
        if (!/(^|\.)github\.com$/i.test(u.hostname)) return null;
        const [, , repo] = u.pathname.split('/');
        return repo && !['settings', 'notifications', 'pulls', 'issues', 'search'].includes(repo) ? repo : null;
    } catch { return null; }
}

/**
 * The browser window that looks most like one task: the one with the most
 * real (non-noise) pages. Tabs without a windowId count as one window.
 */
function pickWindow(tabs) {
    const windows = new Map();
    for (const t of tabs) {
        const key = `${t._deviceId || t.browser || ''}:${t.windowId ?? 'all'}`;
        if (!windows.has(key)) windows.set(key, []);
        windows.get(key).push(t);
    }
    let best = [];
    let bestScore = -1;
    for (const list of windows.values()) {
        const score = list.filter(t => !isNoise(hostOf(t.url))).length;
        if (score > bestScore) { best = list; bestScore = score; }
    }
    return { tabs: best, windowCount: windows.size };
}

/** Running editors whose project matches a folder the user really uses. */
function editorProjects(runningApps, frequentFolders) {
    const out = [];
    for (const app of runningApps || []) {
        const proc = (app?.name || '').toLowerCase().replace(/\.exe$/i, '');
        if (!EDITORS.some(e => proc.includes(e))) continue;
        const project = getRunningAppContext(app);
        if (!project) continue;
        const folder = (frequentFolders || []).find(f => (f?.name || '').toLowerCase() === project.toLowerCase());
        if (folder?.path && !out.some(o => o.path === folder.path)) {
            out.push({ name: folder.name, path: folder.path, editor: app.name });
        }
    }
    return out;
}

/**
 * @param {object} input
 * @param {Array} input.tabs  open tabs ({url, title, favicon|favIconUrl, windowId, browser, _deviceId})
 * @param {Array} input.runningApps  running apps ({name, title, ...}) from runningAppsService
 * @param {Array} input.frequentFolders  [{name, path}] from get_frequent_folders
 * @param {Array} input.history  [{url, title}] from browseUrls
 * @param {Array<string>} input.takenNames  existing workspace names
 * @returns {{ names: Array<{label, from}>, items: Array, more: Array }}
 */
export function buildNewWorkspaceSuggestions({ tabs = [], runningApps = [], frequentFolders = [], history = [], takenNames = [] }) {
    const pages = tabs.filter(t => isWebPage(t.url));
    const { tabs: windowTabs, windowCount } = pickWindow(pages);
    const windowLabel = windowCount > 1 ? 'this window' : 'open tabs';

    const seen = new Set();
    const items = [];
    for (const t of windowTabs) {
        if (items.length >= MAX_ITEMS) break;
        if (seen.has(t.url)) continue;
        seen.add(t.url);
        const host = hostOf(t.url);
        items.push({
            key: `url:${t.url}`, kind: 'url', url: t.url, title: t.title || host, favicon: t.favicon || t.favIconUrl || null,
            meta: host, on: !isNoise(host), source: 'window',
        });
    }

    const projects = editorProjects(runningApps, frequentFolders);
    for (const p of projects.slice(0, 2)) {
        items.push({
            key: `app:${p.path}`, kind: 'app', path: p.path, name: p.name, appType: 'folder', icon: null,
            meta: `folder · open in ${p.editor}`, on: true, source: 'editor',
        });
    }

    // History on the same sites as the window: shown only behind "Show more",
    // and unticked when it is.
    const domains = new Set(items.filter(i => i.kind === 'url' && i.on).map(i => hostOf(i.url)));
    const more = [];
    for (const h of history || []) {
        if (more.length >= MAX_MORE) break;
        if (!isWebPage(h?.url) || seen.has(h.url) || !domains.has(hostOf(h.url))) continue;
        seen.add(h.url);
        more.push({
            key: `url:${h.url}`, kind: 'url', url: h.url, title: h.title || hostOf(h.url), favicon: null,
            meta: `${hostOf(h.url)} · history`, on: false, source: 'history',
        });
    }

    // Names: the editor's project, a GitHub repo from the window, the
    // window's main site. Never one that is already a workspace.
    const taken = new Set(takenNames.map(n => (n || '').trim().toLowerCase()));
    const names = [];
    const addName = (label, from) => {
        const clean = (label || '').trim();
        if (!clean || taken.has(clean.toLowerCase()) || names.some(n => n.label.toLowerCase() === clean.toLowerCase())) return;
        names.push({ label: clean, from });
    };
    if (projects[0]) addName(projects[0].name, projects[0].editor);
    const ticked = items.filter(i => i.kind === 'url' && i.on);
    const repo = ticked.map(i => githubRepo(i.url)).find(Boolean);
    if (repo) addName(repo, 'GitHub');
    const counts = new Map();
    for (const i of ticked) {
        const label = siteLabel(hostOf(i.url));
        counts.set(label, (counts.get(label) || 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([label]) => label);
    if (top.length >= 2) addName(`${top[0]} + ${top[1]}`, windowLabel);
    else if (top[0]) addName(top[0], windowLabel);

    return { names: names.slice(0, 3), items, more };
}
