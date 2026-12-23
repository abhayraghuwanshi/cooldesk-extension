import { useCallback, useEffect, useState } from 'react';

// Folders and files pinned to a file manager's sidebar: [{ name, path,
// isDir? }] in localStorage (isDir: false marks a file; older entries, all
// folders, have no flag). One list for every file manager (the sidebar's Files panel,
// a folder tab's left column), so a pin made in one shows in the others —
// in this window at once (an event), in other windows through 'storage'.

export const PINNED_FOLDERS_KEY = 'cooldesk.fm.pinned';
const CHANGED = 'cooldesk-pinned-folders';

const norm = (p) => (p || '').replace(/[\\/]+$/, '').toLowerCase();
const nameOf = (p) => (p || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || p;

export function loadPinnedFolders() {
  try {
    const list = JSON.parse(localStorage.getItem(PINNED_FOLDERS_KEY) || '[]');
    return Array.isArray(list) ? list.filter(f => f && typeof f.path === 'string') : [];
  } catch {
    return [];
  }
}

function savePinnedFolders(list) {
  try { localStorage.setItem(PINNED_FOLDERS_KEY, JSON.stringify(list)); } catch { /* kept for this session only */ }
  window.dispatchEvent(new Event(CHANGED));
  return list;
}

/** Calls `fn(list)` whenever the pins change; returns the unsubscribe. */
export function onPinnedFoldersChange(fn) {
  const changed = () => fn(loadPinnedFolders());
  const storage = (e) => { if (e.key === PINNED_FOLDERS_KEY) changed(); };
  window.addEventListener(CHANGED, changed);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener('storage', storage);
  };
}

export const isFolderPinned = (list, path) => list.some(f => norm(f.path) === norm(path));

/** A pinned entry is a file (not a folder). */
export const isPinnedFile = (entry) => entry?.isDir === false;

/** Pins `item` ({ path, name?, isDir? }) at the end; already pinned: no change. */
export function pinFolder(item) {
  const list = loadPinnedFolders();
  if (isFolderPinned(list, item.path)) return list;
  const entry = { name: item.name || nameOf(item.path), path: item.path, ...(item.isDir === false ? { isDir: false } : {}) };
  return savePinnedFolders([...list, entry]);
}

export function unpinFolder(path) {
  return savePinnedFolders(loadPinnedFolders().filter(f => norm(f.path) !== norm(path)));
}

/** Pins it, or unpins it if it was pinned. Returns the new list. */
export function togglePinnedFolder(item) {
  return isFolderPinned(loadPinnedFolders(), item.path) ? unpinFolder(item.path) : pinFolder(item);
}

/** The pinned folders and files, kept current, with ways to change them. */
export function usePinnedFolders() {
  const [pinned, setPinned] = useState(loadPinnedFolders);
  useEffect(() => onPinnedFoldersChange(setPinned), []);
  const isPinned = useCallback((path) => isFolderPinned(pinned, path), [pinned]);
  return { pinned, isPinned, pin: pinFolder, unpin: unpinFolder, toggle: togglePinnedFolder };
}
