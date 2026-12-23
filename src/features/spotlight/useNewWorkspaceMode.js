/* global chrome */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { browseUrls } from '../../services/searchService';
import { suggestLinks } from './suggestLinks';
import { recordFeature } from '../../services/analytics';
import { runningAppsService } from '../../services/runningAppsService';
import { buildNewWorkspaceSuggestions, hostOf } from './newWorkspaceSuggestions';

// The user's own tabs/history/bookmarks that share a word with the request,
// handed to the AI as candidates — the exact query already matched nothing
// in search, but "react docs" for a workspace named "Frontend" can still hit
// individual words. Unrelated recent urls are left out: they only mislead.
function relatedUserUrls(name, topic, limit = 25) {
    const words = `${name} ${topic}`.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3);
    if (words.length === 0) return [];
    let pool = [];
    try { pool = browseUrls(400) || []; } catch { return []; }
    const out = [];
    for (const item of pool) {
        if (!item?.url || !/^https?:/i.test(item.url)) continue;
        const hay = `${item.title || ''} ${item.url}`.toLowerCase();
        if (words.some(w => hay.includes(w))) out.push({ title: item.title || '', url: item.url });
        if (out.length >= limit) break;
    }
    return out;
}

/** Open tabs, the same sources GlobalSpotlight's own context list reads. */
async function fetchOpenTabs() {
    try {
        if (window.electronAPI?.getTabs) {
            const tabs = await window.electronAPI.getTabs();
            return Array.isArray(tabs) ? tabs : [];
        }
        if (typeof chrome !== 'undefined' && chrome?.tabs?.query) {
            const tabs = await chrome.tabs.query({});
            return tabs.map(t => ({ ...t, tabId: t.id, favicon: t.favIconUrl }));
        }
    } catch (e) {
        console.warn('[Spotlight] new-workspace: could not read tabs', e);
    }
    return [];
}

async function fetchFrequentFolders() {
    try {
        const { invoke } = await import('@tauri-apps/api/core');
        const folders = await invoke('get_frequent_folders');
        return Array.isArray(folders) ? folders : [];
    } catch {
        return []; // the extension has no folders to offer
    }
}

/**
 * State machine behind `/new-workspace`: one screen instead of a three-step
 * wizard. The spotlight input holds the name; under it CoolDesk suggests
 * names and a list of things open right now (the busiest browser window's
 * tabs, the project open in the editor), each with one tick. "Search for
 * more" turns the input into the old picker (step 'folders') for anything
 * not suggested; Enter on an empty box or Backspace comes back.
 *
 * Nothing is saved on its own: suggestions only pre-tick rows, and creating
 * takes ⌘↵ or the Create button — a reflex Enter after typing a name never
 * creates (see newWorkspaceKeydown.js).
 *
 * When a picked folder looks like a real project, Create hands off to the
 * existing /agent scaffold flow (`runCreateWorkspace`) so progress shows in
 * the same transcript panel.
 *
 * GlobalSpotlight.jsx owns `commandMode`/`query`/`expandedWorkspaceId` (the
 * setters are passed in here); this hook only owns the form's own state.
 *
 * @param {object} deps
 * @param {ReturnType<typeof import('./useAiCli').useAiCli>} deps.aiCli
 * @param {(message: string, type?: string) => void} deps.showFeedback
 * @param {(folders: Array<{name:string,path:string}>) => Promise<{hub, members, plain}>} deps.buildScaffoldPlan
 * @param {(plan: object) => void} deps.setWsScaffoldPlan
 * @param {(focusHint?: string, planOverride?: object) => Promise<void>} deps.runCreateWorkspace
 * @param {(mode: string|null) => void} deps.setCommandMode
 * @param {(q: string) => void} deps.setQuery
 * @param {(id: string) => void} deps.setExpandedWorkspaceId
 * @param {Array} [deps.workspaces] existing workspaces, for "name already taken"
 * @param {(list: Array) => void} [deps.setWorkspaces] keeps the spotlight's
 *   own workspace list in sync so "type an existing workspace's name" (see
 *   useEditWorkspaceMode.js) sees this one immediately, not after a reload.
 * @param {(workspace: object, opts: {afterScaffold: boolean}) => void} [deps.openCreatedWorkspace]
 *   lands the user inside the new workspace (/edit-workspace) once it exists,
 *   where search + the "Ask the agent" row keep working for adding more.
 */
export function useNewWorkspaceMode({
    aiCli, showFeedback, buildScaffoldPlan, setWsScaffoldPlan, runCreateWorkspace,
    setCommandMode, setQuery, setExpandedWorkspaceId, workspaces, setWorkspaces, openCreatedWorkspace,
}) {
    const [step, setStep] = useState('name'); // 'name' (the form) | 'folders' (searching for more)
    const [name, setName] = useState(''); // the name, kept while the input is used for search
    // Everything that can go in, suggested or searched: one tick each.
    // [{key, kind:'url'|'app', url,title,favicon | path,name,appType,icon, meta, on, source}]
    const [candidates, setCandidates] = useState([]);
    const [more, setMore] = useState([]); // history, revealed by "Show more"
    const [nameSuggestions, setNameSuggestions] = useState([]); // [{label, from}]
    const [loadingSuggestions, setLoadingSuggestions] = useState(false);
    const [scaffoldChecked, setScaffoldChecked] = useState(true);
    const [plan, setPlan] = useState(null); // {hub, members, plain} for the ticked folders
    const [creating, setCreating] = useState(false);
    // "Ask the agent" while searching — only offered when the typed text
    // matches nothing. Suggestions are shown, never auto-attached.
    const [aiSuggestions, setAiSuggestions] = useState([]); // [{title, url}]
    const [aiLoading, setAiLoading] = useState(false);
    const [aiError, setAiError] = useState(null);
    const aiRunRef = useRef(null); // { cancel } of the in-flight suggestion run
    const loadRef = useRef(0); // ignores a suggestion load that a newer enter() replaced
    // Closing the spotlight mid-run must not leave the CLI process running.
    useEffect(() => () => aiRunRef.current?.cancel(), []);

    const reset = useCallback(() => {
        loadRef.current += 1;
        setStep('name');
        setName('');
        setCandidates([]);
        setMore([]);
        setNameSuggestions([]);
        setLoadingSuggestions(false);
        setScaffoldChecked(true);
        setPlan(null);
        setCreating(false);
        aiRunRef.current?.cancel();
        aiRunRef.current = null;
        setAiSuggestions([]);
        setAiLoading(false);
        setAiError(null);
    }, []);

    const workspacesRef = useRef(workspaces);
    workspacesRef.current = workspaces;

    const loadSuggestions = useCallback(async () => {
        const run = ++loadRef.current;
        setLoadingSuggestions(true);
        try {
            const [tabs, runningApps, frequentFolders] = await Promise.all([
                fetchOpenTabs(),
                runningAppsService.getApps().then(r => r?.runningApps || []).catch(() => []),
                fetchFrequentFolders(),
            ]);
            let history = [];
            try { history = browseUrls(400) || []; } catch { /* no history cache yet */ }
            if (loadRef.current !== run) return;
            const { names, items, more: extra } = buildNewWorkspaceSuggestions({
                tabs, runningApps, frequentFolders, history,
                takenNames: (workspacesRef.current || []).map(w => w.name),
            });
            setNameSuggestions(names);
            // Keep anything the user already ticked or searched in meanwhile.
            setCandidates(prev => {
                const have = new Set(prev.map(c => c.key));
                return [...items.filter(i => !have.has(i.key)), ...prev];
            });
            setMore(extra);
        } catch (e) {
            console.warn('[Spotlight] new-workspace: suggestions failed', e);
        } finally {
            if (loadRef.current === run) setLoadingSuggestions(false);
        }
    }, []);

    /** Enter the mode fresh — called from the /new-workspace detection block. */
    const enter = useCallback(() => {
        reset();
        setCommandMode('new-workspace');
        loadSuggestions();
    }, [reset, setCommandMode, loadSuggestions]);

    /** Esc/Backspace-to-empty leaves the form entirely, same grammar as /agent. */
    const exit = useCallback(() => {
        reset();
        setCommandMode(null);
        setQuery('');
    }, [reset, setCommandMode, setQuery]);

    /** A suggested name chip: fills the input, which is the name. */
    const pickName = useCallback((label) => setQuery(label), [setQuery]);

    /** "Search for more": the input becomes a search box until Enter/⌫ on empty. */
    const openSearch = useCallback((typedName) => {
        setName((typedName || '').trim());
        setStep('folders');
        setQuery('');
    }, [setQuery]);

    const closeSearch = useCallback(() => {
        aiRunRef.current?.cancel();
        aiRunRef.current = null;
        setAiLoading(false);
        setAiSuggestions([]);
        setAiError(null);
        setStep('name');
        setQuery(name);
    }, [name, setQuery]);

    const toggleCandidate = useCallback((key) => {
        setCandidates(prev => prev.map(c => (c.key === key ? { ...c, on: !c.on } : c)));
    }, []);

    const setAllCandidates = useCallback((on) => {
        setCandidates(prev => prev.map(c => ({ ...c, on })));
    }, []);

    const revealMore = useCallback(() => {
        setCandidates(prev => {
            const have = new Set(prev.map(c => c.key));
            return [...prev, ...more.filter(m => !have.has(m.key))];
        });
        setMore([]);
    }, [more]);

    /** A search result picked — added ticked, or re-ticked if it's listed. */
    const addCandidate = useCallback((c) => {
        setCandidates(prev => (prev.some(x => x.key === c.key)
            ? prev.map(x => (x.key === c.key ? { ...x, on: true } : x))
            : [...prev, c]));
        setQuery('');
    }, [setQuery]);

    /** A folder/file/app result picked while searching — attach, don't open. */
    const addFolder = useCallback((mapped) => {
        if (!mapped?.path) return;
        addCandidate({
            key: `app:${mapped.path}`, kind: 'app', path: mapped.path, name: mapped.name,
            appType: mapped.appType, icon: mapped.icon || null,
            meta: mapped.appType === 'folder' ? 'folder' : (mapped.appType || 'app'), on: true, source: 'search',
        });
    }, [addCandidate]);

    /** A tab/history/bookmark result picked while searching. */
    const addUrl = useCallback((mapped) => {
        if (!mapped?.url) return;
        addCandidate({
            key: `url:${mapped.url}`, kind: 'url', url: mapped.url, title: mapped.title || mapped.url,
            favicon: mapped.favicon || null, meta: hostOf(mapped.url), on: true, source: 'search',
        });
    }, [addCandidate]);

    const removeFolder = useCallback((path) => {
        setCandidates(prev => prev.filter(c => !(c.kind === 'app' && c.path === path)));
    }, []);

    const removeUrl = useCallback((url) => {
        setCandidates(prev => prev.filter(c => !(c.kind === 'url' && c.url === url)));
    }, []);

    const urls = useMemo(() => candidates.filter(c => c.kind === 'url' && c.on), [candidates]);
    const folders = useMemo(() => candidates.filter(c => c.kind === 'app' && c.on), [candidates]);

    // The .cooldesk/ checkbox follows the ticked folders: offered only when
    // one of them looks like a real project.
    const folderKey = folders.filter(f => f.appType === 'folder').map(f => f.path).join('\n');
    useEffect(() => {
        if (!folderKey) { setPlan(null); return; }
        let live = true;
        Promise.resolve(buildScaffoldPlan(folderKey.split('\n').map(path => ({ path, name: path.split(/[\\/]/).pop() }))))
            .then((p) => { if (live) { setPlan(p); setScaffoldChecked(!!p?.hub); } })
            .catch(() => { if (live) setPlan(null); });
        return () => { live = false; };
    }, [folderKey, buildScaffoldPlan]);

    /**
     * Ask the user's AI CLI (the /agent adapter) for links relevant to the
     * typed text + workspace name. Results are only *shown* — each one still
     * needs its own pick to attach (they render as result rows — see
     * aiLinkRows in GlobalSpotlight.jsx).
     */
    const askAiForLinks = useCallback(async (typed) => {
        const topic = (typed || '').trim();
        if (!topic) return;
        aiRunRef.current?.cancel(); // re-asking supersedes the previous run

        const adapter = aiCli?.adapter;
        if (adapter && aiCli?.available && aiCli.available[adapter.bin] === false) {
            setAiSuggestions([]);
            setAiError(`${adapter.label} isn't installed — pick another AI in /agent.`);
            return;
        }

        setAiLoading(true);
        setAiError(null);
        setAiSuggestions([]);
        const run = suggestLinks({
            adapter,
            workspaceName: name,
            topic,
            candidates: relatedUserUrls(name, topic),
        });
        aiRunRef.current = run;
        try {
            const links = await run.promise;
            if (aiRunRef.current !== run) return;
            setAiSuggestions(links);
        } catch (e) {
            if (e?.cancelled || aiRunRef.current !== run) return;
            console.warn('[Spotlight] new-workspace: AI link suggestions failed', e);
            setAiError(e?.message || 'AI request failed');
        } finally {
            if (aiRunRef.current === run) {
                aiRunRef.current = null;
                setAiLoading(false);
            }
        }
    }, [name, aiCli]);

    /** Stop an in-flight suggestion run without leaving the form. */
    const cancelAi = useCallback(() => {
        aiRunRef.current?.cancel();
        aiRunRef.current = null;
        setAiLoading(false);
    }, []);

    /** The search picker dispatches here regardless of what kind of result it is. */
    const addItem = useCallback((mapped) => {
        if (mapped?.kind === 'url') addUrl(mapped);
        else if (mapped?.kind === 'app') addFolder(mapped);
    }, [addUrl, addFolder]);

    /** The workspace a typed name would collide with, if any. */
    const findExisting = useCallback((typedName) => {
        const key = (typedName || '').trim().toLowerCase();
        if (!key) return null;
        return (workspaces || []).find(w => (w?.name || '').trim().toLowerCase() === key) || null;
    }, [workspaces]);

    /** "Kaze release" → "Kaze release 2" (or 3, …) — a free name. */
    const freeName = useCallback((typedName) => {
        const base = (typedName || '').trim();
        for (let n = 2; n < 100; n++) {
            if (!findExisting(`${base} ${n}`)) return `${base} ${n}`;
        }
        return `${base} ${Date.now()}`;
    }, [findExisting]);

    const refreshWorkspaces = useCallback(async () => {
        try {
            const { listWorkspaces } = await import('../../db/index.js');
            const res = await listWorkspaces();
            const list = res?.success ? res.data : (Array.isArray(res) ? res : []);
            setWorkspaces?.(list);
            return list;
        } catch {
            return null; // the change still saved — a stale list here is cosmetic
        }
    }, [setWorkspaces]);

    /** Name already taken: add the ticked items to that workspace instead. */
    const addToExisting = useCallback(async (existing) => {
        if (!existing || creating) return;
        setCreating(true);
        try {
            const { applyActions } = await import('../../services/workspaceActions');
            const actions = [
                ...urls.map(u => ({ type: 'add_url', workspace: existing.name, url: u.url, title: u.title })),
                ...folders.map(f => ({ type: 'add_app', workspace: existing.name, path: f.path, name: f.name, appType: f.appType })),
            ];
            const { applied, errors } = await applyActions(actions, workspaces || []);
            if (errors.length) console.warn('[Spotlight] new-workspace: add to existing errors', errors);
            showFeedback(errors.length ? `Added ${applied}, ${errors.length} failed` : `Added ${applied} to "${existing.name}"`, errors.length ? 'error' : 'success');
            const list = await refreshWorkspaces();
            const fresh = list?.find(w => w.id === existing.id) || existing;
            reset();
            if (openCreatedWorkspace) openCreatedWorkspace(fresh, { afterScaffold: false });
            else exit();
        } catch (e) {
            console.error('[Spotlight] new-workspace: add to existing failed', e);
            showFeedback('Could not add to the workspace — see console', 'error');
        } finally {
            setCreating(false);
        }
    }, [creating, urls, folders, workspaces, showFeedback, refreshWorkspaces, reset, openCreatedWorkspace, exit]);

    /** Create (⌘↵ or the button): save the workspace, then optionally scaffold. */
    const confirmCreate = useCallback(async (typedName) => {
        const finalName = (typedName ?? name).trim();
        if (!finalName || creating) return;
        if (findExisting(finalName)) {
            showFeedback(`"${finalName}" is already a workspace`, 'error');
            return;
        }
        setCreating(true);
        try {
            const { saveWorkspace } = await import('../../db/index.js');
            const workspace = {
                id: `ws_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                name: finalName,
                description: '',
                createdAt: Date.now(),
                gridType: 'ItemGrid',
                status: 'active',
                urls: urls.map(u => ({ url: u.url, title: u.title, addedAt: Date.now() })),
                apps: folders.map(f => ({ name: f.name, path: f.path, appType: f.appType, icon: f.icon || null })),
            };
            await saveWorkspace(workspace);
            recordFeature('workspace_created');
            showFeedback(`Created workspace "${workspace.name}"`, 'success');
            await refreshWorkspaces();

            if (scaffoldChecked && plan?.hub) {
                // Hand off to the exact same panel /agent's button already
                // uses — the transcript it renders is what shows progress
                // here. `planOverride` sidesteps setWsScaffoldPlan's state
                // update not being visible to this same callback invocation.
                const fullPlan = { workspace, hub: plan.hub, members: plan.members, plain: plan.plain };
                setExpandedWorkspaceId(workspace.id);
                setWsScaffoldPlan(fullPlan);
                aiCli.reset();
                setQuery('');
                setCommandMode('agent');
                reset();
                // Once the scaffold succeeds, leave /agent's transcript for the
                // workspace itself. On failure, stay put so the transcript's
                // error is readable.
                Promise.resolve(runCreateWorkspace(undefined, fullPlan)).then((res) => {
                    if (res?.ok) openCreatedWorkspace?.(workspace, { afterScaffold: true });
                });
            } else if (openCreatedWorkspace) {
                reset();
                openCreatedWorkspace(workspace, { afterScaffold: false });
            } else {
                exit();
            }
        } catch (e) {
            console.error('[Spotlight] new-workspace: create failed', e);
            showFeedback('Could not create workspace — see console', 'error');
        } finally {
            setCreating(false);
        }
    }, [
        name, creating, findExisting, urls, folders, scaffoldChecked, plan, aiCli, runCreateWorkspace, showFeedback,
        refreshWorkspaces, setCommandMode, setExpandedWorkspaceId, setQuery, setWsScaffoldPlan, reset, exit,
        openCreatedWorkspace,
    ]);

    return {
        step, name, candidates, urls, folders, hasMore: more.length > 0, moreCount: more.length,
        nameSuggestions, loadingSuggestions, scaffoldChecked, setScaffoldChecked, plan, creating,
        aiSuggestions, aiLoading, aiError, askAiForLinks, cancelAi,
        enter, exit, pickName, openSearch, closeSearch, toggleCandidate, setAllCandidates, revealMore,
        addFolder, removeFolder, addUrl, removeUrl, addItem,
        findExisting, freeName, addToExisting, confirmCreate,
    };
}
