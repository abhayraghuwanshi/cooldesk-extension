import { useMemo, useState } from 'react';
import { DEFAULT_VISIBLE } from './overviewLayouts';
import { ALL_OPTIONS } from './layoutOptions';
import { useT } from '../../shared/i18n';

// The layout/template chooser inside Customize: one simple list (search +
// shuffle) shown together. Picking applies instantly so clicking through is
// a live preview.

// `show` dims the cells for hidden columns, so a column layout's thumbnail
// reflects what's actually on the page. `rects`: a vibe / start page's own
// thumbnail, drawn as-is instead of two columns.
export function LayoutPreview({ cells, extra, rects, show = { w: true, f: true } }) {
    // A slightly larger canvas reads as a real layout, not a postage stamp.
    const frame = { x: 0.75, y: 0.75, w: 54.5, h: 34.5, rx: 4.5 };
    if (rects) {
        return (
            <svg width="56" height="36" viewBox="0 0 56 36" aria-hidden="true" className="lb-preview">
                <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} rx={frame.rx} fill="none" stroke="currentColor" strokeOpacity="0.22" />
                {rects.map(([x, y, w, h], i) => (
                    <rect key={i} x={x * 1.4} y={y * 1.2857} width={w * 1.4} height={h * 1.2857} rx="1.8" fill="currentColor" fillOpacity={i % 2 ? 0.38 : 0.68} />
                ))}
            </svg>
        );
    }
    return (
        <svg width="56" height="36" viewBox="0 0 56 36" aria-hidden="true" className="lb-preview">
            <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} rx={frame.rx} fill="none" stroke="currentColor" strokeOpacity="0.22" />
            <rect x={cells.w[0] * 1.4} y={cells.w[1] * 1.2857} width={cells.w[2] * 1.4} height={cells.w[3] * 1.2857} rx="2.2" fill="currentColor" fillOpacity={show.w ? 0.32 : 0.06} />
            <rect x={cells.f[0] * 1.4} y={cells.f[1] * 1.2857} width={cells.f[2] * 1.4} height={cells.f[3] * 1.2857} rx="2.2" fill="currentColor" fillOpacity={show.f ? 0.78 : 0.06} />
            {extra?.map(([x, y, w, h], i) => (
                <rect key={i} x={x * 1.4} y={y * 1.2857} width={w * 1.4} height={h * 1.2857} rx="2.2" fill="currentColor" fillOpacity={i % 2 ? 0.32 : 0.58} />
            ))}
        </svg>
    );
}

export function LayoutBrowser({ layout, onChange, visible = DEFAULT_VISIBLE, customizeAction = null }) {
    const t = useT();
    const [query, setQuery] = useState('');
    const show = { w: visible.widgets || visible.summary, f: visible.feed };

    const q = query.trim().toLowerCase();
    const options = useMemo(() => (q
        ? ALL_OPTIONS.filter(o => o.label.toLowerCase().includes(q) || (o.hint || '').toLowerCase().includes(q))
        : ALL_OPTIONS), [q]);

    const shuffle = () => {
        const pool = options.filter(o => o.key !== layout);
        if (pool.length) onChange(pool[Math.floor(Math.random() * pool.length)].key);
    };

    return (
        <div className="lb">
            <div className="lb-tools">
                <label className="lb-search">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                    <input
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); } }}
                        placeholder={t('lb.search', { n: ALL_OPTIONS.length })}
                        aria-label={t('lb.searchLabel')}
                        spellCheck={false}
                    />
                </label>
                <button type="button" className="lb-shuffle" onClick={shuffle} title={t('lb.random')} aria-label={t('lb.random')}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></svg>
                </button>
                {customizeAction}
            </div>
            <div className="lb-meta" aria-live="polite">
                <span className="lb-meta-count">{q ? `${options.length} result${options.length === 1 ? '' : 's'}` : `${options.length} templates`}</span>
                <span className="lb-meta-tip">Pick one to preview it live</span>
            </div>
            <div className="lb-grid" role="radiogroup" aria-label={t('lb.group.layout')}>
                {options.map(o => {
                    const active = o.key === layout;
                    return (
                        <button
                            key={o.key}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`lb-option ${active ? 'on' : ''}`}
                            title={o.hint}
                            onClick={() => onChange(o.key)}
                        >
                            <div className="lb-preview-wrap">
                                <LayoutPreview cells={o.cells} extra={o.extra} rects={o.rects} show={o.key === 'custom' || o.rects ? undefined : show} />
                                {active && <span className="lb-active-dot" aria-hidden="true" />}
                            </div>
                            <span className="lb-copy">
                                <span className="lb-label">{o.label}</span>
                                {o.hint && <span className="lb-hint">{o.hint}</span>}
                            </span>
                        </button>
                    );
                })}
                {options.length === 0 && <div className="lb-empty">{t('lb.none', { q: query })}</div>}
            </div>
        </div>
    );
}
