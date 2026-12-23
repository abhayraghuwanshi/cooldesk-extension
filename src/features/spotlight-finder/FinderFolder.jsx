import { useMemo, useState } from 'react';
import { FinderEmpty, FinderHeader, FinderList, FinderRow } from './FinderParts';
import { useFolder } from './finderData';

// A folder, Finder-style: its path as the title (each part clickable, to go
// back up), then its folders and files. Picking a folder goes into it; picking
// a file opens it with its default app. ⌫ on a row goes up a level.

const sepOf = (p) => (p.includes('\\') && !p.includes('/') ? '\\' : '/');
const trimEnd = (p) => (p.length > 1 ? p.replace(/[\\/]+$/, '') : p);
const nameOf = (p) => trimEnd(p).split(/[\\/]/).filter(Boolean).pop() || p;
const parentOf = (p) => {
    const t = trimEnd(p);
    const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
    if (i <= 0) return t.startsWith('/') ? '/' : t;
    return t.slice(0, i + (/^[A-Z]:$/i.test(t.slice(0, i)) ? 1 : 0));
};

function sizeText(bytes) {
    if (!bytes) return null;
    const units = ['B', 'KB', 'MB', 'GB'];
    let n = bytes;
    let u = 0;
    while (n >= 1024 && u < units.length - 1) { n /= 1024; u++; }
    return `${n < 10 && u > 0 ? n.toFixed(1) : Math.round(n)} ${units[u]}`;
}

function FolderGlyph({ dir }) {
    return (
        <svg className="fv-glyph" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={dir ? '#e3a648' : 'currentColor'} strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
            {dir
                ? <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
                : <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></>}
        </svg>
    );
}

export function FinderFolder({ root, rootName, onOpenFile, onReveal }) {
    const [path, setPath] = useState(root);
    const [filter, setFilter] = useState('');
    const { items, error, loading } = useFolder(path);

    // Breadcrumb from the place down to here: [{ name, path }].
    const crumbs = useMemo(() => {
        const out = [{ name: rootName || nameOf(root), path: root }];
        const base = trimEnd(root);
        const here = trimEnd(path);
        if (here !== base && here.startsWith(base)) {
            const sep = sepOf(here);
            let acc = base;
            for (const part of here.slice(base.length).split(/[\\/]/).filter(Boolean)) {
                acc = `${acc}${acc.endsWith(sep) ? '' : sep}${part}`;
                out.push({ name: part, path: acc });
            }
        }
        return out;
    }, [root, rootName, path]);

    const go = (p) => { setPath(p); setFilter(''); };
    const q = filter.trim().toLowerCase();
    const shown = items
        .filter(it => !it.hidden)
        .filter(it => !q || nameOf(it.path).toLowerCase().includes(q));

    const onKeyDown = (e) => {
        if (e.key === 'Backspace' && e.target.classList?.contains('fv-row') && trimEnd(path) !== trimEnd(root)) {
            e.preventDefault();
            go(parentOf(path));
        }
    };

    const title = (
        <span className="fv-crumbs">
            {crumbs.map((c, i) => (
                <span key={c.path} className="fv-crumb">
                    {i > 0 && <span className="fv-crumb-sep" aria-hidden="true">›</span>}
                    {i < crumbs.length - 1
                        ? <button type="button" className="fv-crumb-link" onClick={() => go(c.path)}>{c.name}</button>
                        : <span>{c.name}</span>}
                </span>
            ))}
        </span>
    );

    return (
        <section className="fv-screen" aria-label={nameOf(path)} onKeyDown={onKeyDown}>
            <FinderHeader title={title} filter={filter} onFilter={setFilter} filterLabel="Search" />
            <FinderList label={nameOf(path)}>
                {shown.map(it => (
                    <FinderRow
                        key={it.path}
                        icon={<FolderGlyph dir={it.is_dir} />}
                        label={nameOf(it.path)}
                        meta={it.is_dir ? it.date : [sizeText(it.size), it.date].filter(Boolean).join(' · ')}
                        onActivate={() => (it.is_dir ? go(it.path) : onOpenFile(it))}
                        onContextMenu={onReveal ? (e) => { e.preventDefault(); onReveal(it.is_dir ? it.path : parentOf(it.path)); } : undefined}
                        title={it.is_dir ? 'Open folder · right-click: show in Finder' : 'Open file · right-click: show in Finder'}
                    />
                ))}
                {!loading && shown.length === 0 && (
                    <FinderEmpty>{error || (q ? `Nothing here matches “${filter}”.` : 'This folder is empty.')}</FinderEmpty>
                )}
            </FinderList>
        </section>
    );
}
