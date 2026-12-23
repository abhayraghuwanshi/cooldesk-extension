import { useEffect, useState } from 'react';

// What the spotlight shows around its search field before you type. Everything
// is on by default; `searchOnly` hides it all without losing the choices under it.
// localStorage, like holdZ: Settings and the spotlight are separate webviews of
// the same origin, so a change in one fires `storage` in the other.
const STORAGE_KEY = 'cooldesk.spotlight.home';
const CHANGED = 'cooldesk-spotlight-home';

export const HOME_SECTIONS = ['tools', 'context', 'pins', 'workspaces', 'hints'];

/** Stored text → { searchOnly, tools, context, pins, workspaces, hints }, all booleans. */
export function parseHomeSections(text) {
  let saved = null;
  try { saved = JSON.parse(text); } catch { /* unreadable: the defaults */ }
  return {
    searchOnly: saved?.searchOnly === true,
    ...Object.fromEntries(HOME_SECTIONS.map(key => [key, saved?.[key] !== false])),
  };
}

/** Which sections are on screen, given the setting. */
export function visibleHomeSections(home) {
  return Object.fromEntries(HOME_SECTIONS.map(key => [key, !home.searchOnly && home[key]]));
}

export function getHomeSections() {
  try {
    return parseHomeSections(localStorage.getItem(STORAGE_KEY));
  } catch {
    return parseHomeSections(null);
  }
}

/** Throws when storage is unavailable. */
export function setHomeSections(home) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(home));
  // `storage` only fires in *other* documents; tell this one too.
  window.dispatchEvent(new CustomEvent(CHANGED));
}

/** The setting, following changes made in any window. */
export function useHomeSections() {
  const [home, setHome] = useState(getHomeSections);
  useEffect(() => {
    const sync = () => setHome(getHomeSections());
    const onStorage = (e) => { if (e.key === STORAGE_KEY || e.key === null) sync(); };
    window.addEventListener('storage', onStorage);
    window.addEventListener(CHANGED, sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(CHANGED, sync);
    };
  }, []);
  return home;
}
