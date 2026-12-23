import { useCallback, useState } from 'react';
import { VIDEO_EXTS } from './filePreviewKind.js';

// Arranging a folder's entries, shared by the file manager (FileManager.jsx)
// and the Finder-style folder view (FinderFolderView.jsx, also the upload
// picker's). Entries come from `list_dir`: { path, is_dir, size, date },
// with `date` the modified time as "YYYY-MM-DD HH:MM" (local).
//
// Arranged by date, the list is split under Finder's headings: Today,
// Yesterday, Previous 7 days, Previous 30 days, then months, then years.

/** The ways to arrange, each with the direction it starts in. */
export const ARRANGE_OPTIONS = [
  { key: 'date', label: 'Date modified', dir: -1 },
  { key: 'name', label: 'Name', dir: 1 },
  { key: 'size', label: 'Size', dir: -1 },
  { key: 'kind', label: 'Kind', dir: 1 },
];

const DAY = 86400000;

const baseName = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
const extOf = (p) => { const m = /\.([^./\\]+)$/.exec(baseName(p)); return m ? m[1].toLowerCase() : ''; };

/** `list_dir`'s date as a Date, or null. */
export function parseFileDate(s) {
  if (!s) return null;
  const d = new Date(String(s).replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d;
}

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const daysAgo = (d, now) => Math.round((startOfDay(now) - startOfDay(d)) / DAY);
const timeOf = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "Today at 10:42", "Yesterday at 09:10", else "12 Nov 2026 at 10:42". */
export function fileDateLong(s, now = new Date()) {
  const d = parseFileDate(s);
  if (!d) return s || '--';
  const ago = daysAgo(d, now);
  if (ago === 0) return `Today at ${timeOf(d)}`;
  if (ago === 1) return `Yesterday at ${timeOf(d)}`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })} at ${timeOf(d)}`;
}

/** For a narrow column: "10:42" today, "Yesterday", "Mon", "12 Dec", "12 Dec 2025". */
export function fileDateShort(s, now = new Date()) {
  const d = parseFileDate(s);
  if (!d) return s || '';
  const ago = daysAgo(d, now);
  if (ago === 0) return timeOf(d);
  if (ago === 1) return 'Yesterday';
  if (ago > 1 && ago < 7) return d.toLocaleDateString([], { weekday: 'short' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The date heading an entry goes under. */
export function fileDateGroup(s, now = new Date()) {
  const d = parseFileDate(s);
  if (!d) return 'No date';
  const ago = daysAgo(d, now);
  if (ago <= 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return 'Previous 7 days';
  if (ago < 30) return 'Previous 30 days';
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'long' });
  return String(d.getFullYear());
}

const KIND_GROUPS = [
  ['Images', /^(png|jpe?g|gif|webp|svg|heic|heif|bmp|tiff?|avif|ico|raw|cr2|nef)$/],
  ['Videos', new RegExp(`^(${[...VIDEO_EXTS].join('|')})$`)],
  ['Audio', /^(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/],
  ['Documents', /^(pdf|docx?|pages|txt|rtf|md|markdown|odt|xlsx?|csv|tsv|numbers|pptx?|key|epub)$/],
  ['Archives', /^(zip|gz|tgz|tar|rar|7z|bz2|xz|dmg|pkg|iso)$/],
  ['Code', /^(js|jsx|ts|tsx|mjs|cjs|json|html?|css|scss|py|rs|go|rb|java|kt|swift|c|cc|cpp|h|hpp|sh|zsh|yml|yaml|toml|xml|sql|lua|php)$/],
];

/** A broad kind for arranging by kind: Folders, Images, Videos, … Other. */
export function fileKindGroup(entry) {
  if (entry.is_dir) return extOf(entry.path) === 'app' ? 'Applications' : 'Folders';
  const ext = extOf(entry.path);
  if (ext === 'app') return 'Applications';
  return KIND_GROUPS.find(([, re]) => re.test(ext))?.[0] || 'Other';
}

const KIND_ORDER = ['Folders', 'Applications', ...KIND_GROUPS.map(([k]) => k), 'Other'];

/**
 * Sort entries for `sort` ({ key, dir }). By name and by kind, folders lead
 * (as in Finder); by date, folders sit among the files by when they changed.
 * `kindOf(entry)` names a finer kind to sort by within a kind group.
 */
export function arrangeEntries(entries, sort, kindOf = null) {
  const { key, dir } = sort;
  const name = (e) => baseName(e.path).toLowerCase();
  const byName = (a, b) => name(a).localeCompare(name(b), undefined, { numeric: true });
  return [...entries].sort((a, b) => {
    if ((key === 'name' || key === 'size') && a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    let cmp = 0;
    if (key === 'date') cmp = String(a.date || '').localeCompare(String(b.date || ''));
    else if (key === 'size') cmp = (a.size || 0) - (b.size || 0);
    else if (key === 'kind') {
      cmp = KIND_ORDER.indexOf(fileKindGroup(a)) - KIND_ORDER.indexOf(fileKindGroup(b));
      if (!cmp && kindOf) cmp = String(kindOf(a)).localeCompare(String(kindOf(b)));
    } else cmp = byName(a, b);
    // Ties go A–Z whichever way the list runs.
    return cmp ? cmp * dir : byName(a, b);
  });
}

/**
 * The heading for each entry, when this arrangement has headings (by date
 * and by kind), else null: `headings[i]` is set on the first entry of each
 * group.
 */
export function arrangeHeadings(rows, sort, now = new Date()) {
  if (sort.key !== 'date' && sort.key !== 'kind') return null;
  const label = sort.key === 'date' ? (e) => fileDateGroup(e.date, now) : fileKindGroup;
  let last = null;
  return rows.map(e => {
    const g = label(e);
    if (g === last) return null;
    last = g;
    return g;
  });
}

function readSort(storageKey, fallback) {
  if (!storageKey) return fallback;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (saved && ARRANGE_OPTIONS.some(o => o.key === saved.key) && (saved.dir === 1 || saved.dir === -1)) return saved;
  } catch { /* fall through */ }
  return fallback;
}

/**
 * The arrangement, remembered under `storageKey` (none: not remembered).
 * `setSort` takes { key, dir }; `arrangeBy(key)` picks a way with its
 * starting direction, or flips the direction if it's already the one.
 */
export function useArrange(storageKey, fallback = { key: 'date', dir: -1 }) {
  const [sort, setSortState] = useState(() => readSort(storageKey, fallback));
  const setSort = useCallback((next) => {
    setSortState(prev => {
      const value = typeof next === 'function' ? next(prev) : next;
      if (storageKey) {
        try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* ignore */ }
      }
      return value;
    });
  }, [storageKey]);
  const arrangeBy = useCallback((key) => {
    setSort(prev => (prev.key === key
      ? { key, dir: -prev.dir }
      : { key, dir: ARRANGE_OPTIONS.find(o => o.key === key)?.dir ?? 1 }));
  }, [setSort]);
  return { sort, setSort, arrangeBy };
}
