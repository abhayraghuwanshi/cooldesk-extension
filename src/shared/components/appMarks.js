import { isLocalhostUrl } from '../../utils/helpers.js';

// Shapes for AppMark (CoolDesk's mini-app marks, "paper" style) and which
// mark a launcher / ⌘ card entry or a tab uses. Designed on a 64 grid
// (canvas "Object icons", O2 · Paper).

export const PAPER = '#e7e2d8';
export const SHEET = '#fbfaf7';
export const LINE = '#a8a29e';

// body (filled paper), panel (filled sheet), detail (stroked lines), mark (filled colour)
export const MARKS = {
  browse: {
    color: '#38bdf8',
    body: 'M14 12h36a6 6 0 0 1 6 6v28a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6V18a6 6 0 0 1 6-6z',
    panel: 'M13 24h38v21a2 2 0 0 1-2 2H15a2 2 0 0 1-2-2z',
    detail: 'M19 32h22M19 39h14',
    mark: 'M14 12h16a3 3 0 0 1 3 3v4H8v-1a6 6 0 0 1 6-6z',
  },
  note: {
    color: '#fbbf24',
    body: 'M18 7h21l12 12v33a5 5 0 0 1-5 5H18a5 5 0 0 1-5-5V12a5 5 0 0 1 5-5z',
    detail: 'M20 31h22M20 39h22M20 47h13',
    mark: 'M39 7l12 12h-8a4 4 0 0 1-4-4z',
  },
  file: {
    color: '#a78bfa',
    body: 'M17 6h20l13 13v34a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5V11a5 5 0 0 1 5-5z',
    detail: 'M21 33h19M21 41h12',
    mark: 'M37 6l13 13h-9a4 4 0 0 1-4-4z',
  },
  pdf: {
    color: '#fb7185',
    body: 'M17 6h20l13 13v34a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5V11a5 5 0 0 1 5-5z',
    panel: 'M37 6l13 13h-9a4 4 0 0 1-4-4z',
    mark: 'M10 28h44v21H10z',
    lettering: 'M16 44V33h7q4 0 4 4t-4 4h-4v3zm3-8v2h4q1 0 1-1t-1-1z M29 33h5q6 0 6 5.5T34 44h-5zm3 3v5h2q3 0 3-2.5t-3-2.5z M42 44V33h9v3h-6v2h5v3h-5v3z',
  },
  todo: {
    color: '#34d399',
    body: 'M14 8h36a5 5 0 0 1 5 5v38a5 5 0 0 1-5 5H14a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5z',
    detail: 'M31 24h15m-15 16h15',
    mark: 'M16 23l3-3 4 4 6-7 3 3-9 11zM16 36h10v10H16z',
  },
  shell: {
    color: '#34d399',
    body: 'M12 12h40a6 6 0 0 1 6 6v28a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6V18a6 6 0 0 1 6-6z',
    detail: 'M15 26l8 6-8 6',
    mark: 'M28 36h13v5H28z',
  },
  folder: {
    color: '#60a5fa',
    body: 'M8 18a5 5 0 0 1 5-5h12l5 6h21a5 5 0 0 1 5 5v23a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5z',
    panel: 'M8 28h48v19a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5z',
    mark: 'M13 13h12l5 6H8v-1a5 5 0 0 1 5-5z',
  },
  downloads: {
    color: '#2dd4bf',
    body: 'M8 36h13l4 6h14l4-6h13v12a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z',
    mark: 'M28 6h8v18h8L32 36 20 24h8z',
  },
  clipboard: {
    color: '#f472b6',
    body: 'M14 11h36a5 5 0 0 1 5 5v37a5 5 0 0 1-5 5H14a5 5 0 0 1-5-5V16a5 5 0 0 1 5-5z',
    panel: 'M16 19h32v32H16z',
    detail: 'M21 29h22M21 37h22M21 45h12',
    mark: 'M23 5h18a3 3 0 0 1 3 3v8H20V8a3 3 0 0 1 3-3z',
  },
  workspace: {
    color: '#a78bfa',
    body: 'M10 24h44a5 5 0 0 1 5 5v21a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5V29a5 5 0 0 1 5-5z',
    panel: 'M14 17h36a3 3 0 0 1 3 3v2H11v-2a3 3 0 0 1 3-3zM19 10h26a3 3 0 0 1 3 3v2H16v-2a3 3 0 0 1 3-3z',
    mark: 'M32 31a6 6 0 1 1 0 12a6 6 0 1 1 0-12z',
  },
  search: {
    color: '#fb7185',
    body: 'M27 7a20 20 0 1 0 0 40a20 20 0 1 0 0-40zm0 7a13 13 0 1 1 0 26a13 13 0 1 1 0-26z',
    panel: 'M27 14a13 13 0 1 1 0 26a13 13 0 1 1 0-26z',
    detail: 'M20 23a9 9 0 0 1 6-5',
    mark: 'M40.5 44.5l4-4 13 13a2.8 2.8 0 0 1-4 4z',
  },
  settings: {
    color: '#94a3b8',
    body: 'M18 20h28a12 12 0 0 1 0 24H18a12 12 0 0 1 0-24z',
    mark: 'M44 24a8 8 0 1 1 0 16a8 8 0 1 1 0-16z',
  },
  server: {
    color: '#34d399',
    body: 'M12 8h40a5 5 0 0 1 5 5v12a5 5 0 0 1-5 5H12a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5zM12 34h40a5 5 0 0 1 5 5v12a5 5 0 0 1-5 5H12a5 5 0 0 1-5-5V39a5 5 0 0 1 5-5z',
    detail: 'M30 19h18M30 45h18',
    mark: 'M14 15.5h8v7h-8zM14 41.5h8v7h-8z',
  },
};

export function fileMarkKind(path) {
  return /\.pdf$/i.test(path || '') ? 'pdf' : 'file';
}

/** Which mark a launcher / ⌘ card entry (or a tab) uses. */
export function appMarkKind(key) {
  if (!key) return 'browse';
  if (key === 'newtab') return 'newtab';
  if (key === 'tab' || key === 'page') return 'browse';
  if (key === 'todo') return 'todo';
  if (key.startsWith('shell')) return 'shell';
  if (key.includes('note')) return 'note';
  if (key.startsWith('files') || key === 'folder') return 'folder';
  if (key === 'file' || key === 'pdf') return key;
  if (key === 'shelf' || key === 'downloads') return 'downloads';
  if (key === 'clipboard') return 'clipboard';
  if (key === 'settings' || key === 'preferences') return 'settings';
  if (key === 'search') return 'search';
  if (key === 'workspace') return 'workspace';
  if (key === 'server') return 'server';
  // Pages only Kaze Browser draws a mark for (KazeTile); elsewhere they fall
  // back to the browse mark, as before.
  if (key === 'utilities' || key === 'history' || key === 'commands' || key === 'performance' || key === 'mcp') return key;
  return 'browse';
}

export function tabAppMarkKind(tab) {
  if (tab.special) return appMarkKind(tab.special);
  if (tab.note) return 'note';
  if (tab.term) return 'shell';
  if (tab.file) return tab.file.isDir ? 'folder' : 'file';
  const url = tab.url || tab.req?.url;
  if (isLocalhostUrl(url)) return 'server';
  return url ? 'browse' : 'newtab';
}

export const APP_MARK_COLORS = Object.fromEntries(Object.entries(MARKS).map(([k, v]) => [k, v.color]));
