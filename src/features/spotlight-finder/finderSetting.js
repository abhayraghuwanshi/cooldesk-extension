import { useEffect, useState } from 'react';

// "Use the Finder view" — the spotlight's new two-pane layout (sidebar of
// places + one screen at a time). Off by default while it's being built.
// localStorage, like holdZ: Settings and the spotlight overlay are separate
// webviews of the same origin, so a change in one fires `storage` in the other.

/**
 * Hidden for now: the spotlight always uses its classic layout, even for people
 * who had switched the Finder view on, and Settings doesn't offer it. Set to
 * true to bring both back; the saved choice is left alone.
 */
export const FINDER_VIEW_AVAILABLE = false;

const STORAGE_KEY = 'cooldesk.spotlight.finderView';

/** The spotlight-only app (`npm run dev:tauri:spotlight`): no Settings window. */
export const IS_SPOTLIGHT_APP = import.meta.env?.VITE_STANDALONE_SURFACE === 'spotlight';

export function getFinderViewEnabled() {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        // The spotlight-only app has no Settings to switch it on, so it starts on.
        if (stored === null) return IS_SPOTLIGHT_APP;
        return stored === 'true';
    } catch {
        return IS_SPOTLIGHT_APP;
    }
}

export function setFinderViewEnabled(enabled) {
    localStorage.setItem(STORAGE_KEY, String(!!enabled));
    // `storage` only fires in *other* documents; tell this one too.
    window.dispatchEvent(new CustomEvent('cooldesk-finder-view', { detail: !!enabled }));
}

/** Live value of the setting, following changes made in any window. */
export function useFinderViewEnabled() {
    const [on, setOn] = useState(getFinderViewEnabled);
    useEffect(() => {
        const onStorage = (e) => { if (e.key === STORAGE_KEY) setOn(e.newValue === 'true'); };
        const onLocal = (e) => setOn(!!e.detail);
        window.addEventListener('storage', onStorage);
        window.addEventListener('cooldesk-finder-view', onLocal);
        return () => {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener('cooldesk-finder-view', onLocal);
        };
    }, []);
    return FINDER_VIEW_AVAILABLE && on;
}
