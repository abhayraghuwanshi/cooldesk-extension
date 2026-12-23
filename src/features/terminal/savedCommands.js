import { useEffect, useState } from 'react';

// Commands you pin from the sidebar's Commands list. Kept on this machine
// (localStorage), keyed by the project folder they belong to, so the list
// for a folder comes back whenever the file explorer is in it.

const KEY = 'cooldesk.savedCommands.v1';
const EVENT = 'cooldesk-saved-commands';

function read() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter(item => item?.command && item?.cwd) : [];
  } catch {
    return [];
  }
}

function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
  window.dispatchEvent(new Event(EVENT));
}

export const savedKey = ({ cwd, command }) => `${cwd}\u0000${command}`;

export function saveCommand({ folder, cwd, command, label }) {
  const list = read();
  const key = savedKey({ cwd, command });
  if (list.some(item => savedKey(item) === key)) return;
  write([...list, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, folder: folder || cwd, cwd, command, label: label || command, at: Date.now() }]);
}

export function unsaveCommand(item) {
  const key = savedKey(item);
  write(read().filter(saved => savedKey(saved) !== key));
}

export function useSavedCommands() {
  const [list, setList] = useState(read);
  useEffect(() => {
    const sync = () => setList(read());
    const onStorage = event => { if (event.key === KEY) sync(); };
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return list;
}

// The folder the file explorer is showing. FileManager announces every move;
// the last one is kept so a list that mounts later still starts there.
const EXPLORER_EVENT = 'cooldesk-explorer-path';

export function announceExplorerPath(path) {
  if (!path || window.__cooldeskExplorerPath === path) return;
  window.__cooldeskExplorerPath = path;
  window.dispatchEvent(new CustomEvent(EXPLORER_EVENT, { detail: path }));
}

export function useExplorerPath() {
  const [path, setPath] = useState(() => window.__cooldeskExplorerPath || null);
  useEffect(() => {
    const onMove = event => setPath(event.detail || null);
    window.addEventListener(EXPLORER_EVENT, onMove);
    return () => window.removeEventListener(EXPLORER_EVENT, onMove);
  }, []);
  return path;
}

/** The deepest known project that contains `path`, else `path` itself. */
export function projectFor(path, projects) {
  if (!path) return null;
  const norm = p => p.replace(/[\\/]+$/, '');
  const target = norm(path);
  let best = null;
  for (const project of projects) {
    const root = norm(project);
    if ((target === root || target.startsWith(`${root}/`) || target.startsWith(`${root}\\`))
        && (!best || root.length > best.length)) best = root;
  }
  return best || target;
}
