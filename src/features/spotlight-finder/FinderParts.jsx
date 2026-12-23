// Building blocks shared by the Finder screens, so every screen has the same
// rhythm: a title row (title, quiet meta, optional filter), then grouped rows.
// Rows are real buttons; ↑↓ moves between them, Enter activates.

const LETTER_BG = ['#4f5bd5', '#2b7bd6', '#6b5bd6', '#b7791f', '#0e7490', '#be185d'];

export function FinderHeader({ title, dot, meta, filter, onFilter, filterLabel = 'Filter' }) {
    return (
        <div className="fv-head">
            {dot && <span className="fv-head-dot" style={{ background: dot }} />}
            <h2 className="fv-head-title">{title}</h2>
            {meta && <span className="fv-head-meta">{meta}</span>}
            <span className="fv-grow" />
            {onFilter && (
                <label className="fv-filter">
                    <span className="fv-sr">{filterLabel}</span>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                        <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
                    </svg>
                    <input value={filter} onChange={(e) => onFilter(e.target.value)} placeholder={filterLabel} />
                </label>
            )}
        </div>
    );
}

/** Moves focus between `.fv-row` buttons inside the list with ↑↓. */
function onListKeyDown(e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...e.currentTarget.querySelectorAll('.fv-row')];
    if (rows.length === 0) return;
    e.preventDefault();
    const i = rows.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1);
    rows[i === -1 ? 0 : next]?.focus();
}

export function FinderList({ children, label }) {
    return (
        <div className="fv-list" role="list" aria-label={label} onKeyDown={onListKeyDown}>
            {children}
        </div>
    );
}

export function FinderGroup({ title, children }) {
    return (
        <>
            <div className="fv-group">{title}</div>
            {children}
        </>
    );
}

export function FinderIcon({ src, letter, mono }) {
    if (src) return <img className="fv-icon fv-icon-img" src={src} alt="" draggable={false} />;
    const ch = (letter || '?').trim();
    const bg = LETTER_BG[(ch.charCodeAt(0) || 0) % LETTER_BG.length];
    return <span className={`fv-icon${mono ? ' is-mono' : ''}`} style={mono ? undefined : { background: bg }} aria-hidden="true">{mono ? ch : ch.slice(0, 1).toUpperCase()}</span>;
}

export function FinderRow({ icon, label, meta, live, mono, onActivate, onContextMenu, trailing, title }) {
    return (
        <div role="listitem" className="fv-row-wrap">
            <button type="button" className="fv-row" onClick={onActivate} onContextMenu={onContextMenu} title={title}>
                {icon}
                <span className={`fv-row-label${mono ? ' is-mono' : ''}`}>{label}</span>
                {meta && <span className="fv-row-meta">{meta}</span>}
                <span className={`fv-live${live ? ' is-on' : ''}`} aria-label={live ? 'Running' : undefined} />
            </button>
            {trailing}
        </div>
    );
}

export function FinderEmpty({ children }) {
    return <div className="fv-empty">{children}</div>;
}
