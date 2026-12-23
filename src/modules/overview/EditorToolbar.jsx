import { StylePanel } from './StylePanel';
import { CardStyleContext } from './cardStyles';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CARD_TYPES } from './overviewLayouts';
import { WIDGET_CATALOG } from '../../data/widgetCatalog';
import { loadCustomWidgets } from '../../data/customWidgets';

// Keep editor controls outside the template's typography, transforms and clipping.
export function EditorToolbar({ cards, onAdd, options, selected, onSelect, size, action, onAction,
    onRestore, onReset, onDone, text, onText, failed }) {
    const editor = useContext(CardStyleContext);
    const [styling, setStyling] = useState(false);
    return createPortal(
        <div className="ocb-bar template-tools" role="group" aria-label="Edit template">
            <AddMenu cards={cards} onAdd={onAdd} />
            {selected && <>
                <select aria-label="Select item" value={selected} onChange={e => onSelect(e.target.value)}>
                    {options.map((item, i) => (
                        <option key={item.id} value={item.id}>{i + 1}. {item.label}{item.hidden ? ' (hidden)' : ''}</option>
                    ))}
                </select>
                {editor && <button type="button" className="ocb-bar-btn tool-style" aria-expanded={styling}
                    disabled={!editor.styles} onClick={() => setStyling(!styling)}>Style</button>}
                <div className="tool-size">{size}</div>
                <button type="button" className="ocb-bar-btn tool-action" onClick={onAction}>{action}</button>
                <button type="button" className="ocb-bar-btn tool-restore" aria-label="Restore selected item"
                    title="Restore selected item" disabled={!onRestore && !editor?.styles?.[selected]?.length} onClick={() => {
                        editor?.save(selected);
                        onRestore?.();
                    }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 4v6h6M3 10a9 9 0 1 1 2 8" />
                    </svg>
                </button>
            </>}
            <button type="button" className="ocb-bar-btn ocb-bar-ghost" onClick={() => { editor?.save(null); onReset(); }}>Reset all</button>
            <button type="button" className="ocb-bar-btn ocb-bar-done" onClick={onDone}>Done</button>
            {styling && selected && <StylePanel selected={selected} onSelect={onSelect} onClose={() => setStyling(false)} />}
            {!styling && text != null && <label className="tool-text">Text
                <input type="text" aria-label="Edit text" value={text} onChange={e => onText(e.target.value)} />
            </label>}
            {editor?.error && <span role="alert">{editor.error}</span>}
            {failed && <span role="alert">Couldn’t save changes</span>}
        </div>,
        document.body
    );
}

// Two parts: the page's own pieces, then every widget (store + your custom
// ones) as its own card, searchable.
function AddMenu({ cards, onAdd }) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const ref = useRef(null);
    useEffect(() => {
        if (!open) return;
        const dismiss = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
        window.addEventListener('mousedown', dismiss);
        return () => window.removeEventListener('mousedown', dismiss);
    }, [open]);
    const widgets = useMemo(() => {
        if (!open) return [];
        const q = query.trim().toLowerCase();
        return [...WIDGET_CATALOG, ...loadCustomWidgets()]
            .filter(w => !q || w.name.toLowerCase().includes(q) || (w.category || '').toLowerCase().includes(q));
    }, [open, query]);
    const pick = (t) => {
        onAdd(t);
        setOpen(false);
        setQuery('');
    };
    return (
        <div className="ocb-add" ref={ref} onKeyDown={e => {
            if (open && e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
                ref.current.querySelector('button').focus();
            }
        }}>
            <button type="button" className="ocb-bar-btn" aria-expanded={open} onClick={() => setOpen(o => !o)}>+ Add card</button>
            {open && (
                <div className="ocb-add-menu">
                    <div className="ocb-add-label">Page</div>
                    {CARD_TYPES.map(t => {
                        const taken = t.single && cards.some(c => c.type === t.type);
                        return (
                            <button
                                key={`${t.type}-${t.tab || ''}`}
                                type="button"
                                className="ocb-add-item"
                                disabled={taken}
                                title={taken ? 'Already on the board' : undefined}
                                onClick={() => pick(t)}
                            >
                                {t.tab ? `Feed · ${t.label}` : t.label}
                            </button>
                        );
                    })}
                    <div className="ocb-add-label">Widgets</div>
                    <input
                        className="ocb-add-search"
                        placeholder="Search widgets…"
                        value={query}
                        autoFocus
                        onChange={e => setQuery(e.target.value)}
                    />
                    <div className="ocb-add-widgets">
                        {widgets.map(w => (
                            <button
                                key={w.id}
                                type="button"
                                className="ocb-add-item"
                                onClick={() => pick({ type: 'widget', widgetId: w.id })}
                            >
                                {w.name}
                                <span className="ocb-add-meta">{w.category}</span>
                            </button>
                        ))}
                        {widgets.length === 0 && <div className="ocb-add-none">No widgets match</div>}
                    </div>
                </div>
            )}
        </div>
    );
}
