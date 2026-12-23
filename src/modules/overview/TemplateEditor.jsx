import { CardStyleProvider } from './CardStyleProvider';
import { CardStyleContext } from './cardStyles';
import { useContext, useEffect, useRef, useState } from 'react';
import { EditorToolbar } from './EditorToolbar';
import { CardContent } from './CardBoard';
import { cardLabel, getVibe, isBoardLayout, makeCard, widgetRows } from './overviewLayouts';
import { TemplateContext, templateParts } from './templateParts';
import { TemplateTheme } from './TemplateTheme';
import './templateEditor.css';

const empty = { edits: {}, cards: [] };

function load(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key));
        if (value?.edits && Array.isArray(value.cards)) return value;
    } catch { /* Start with the original layout if storage is unavailable. */ }
    return empty;
}

export function TemplateEditor(props) {
    return (
        <TemplateTheme layout={props.layout} background={props.background}>
            <CardStyleProvider key={props.layout} layout={props.layout}>
                {isBoardLayout(props.layout) ? props.children : <RegionEditor {...props} />}
            </CardStyleProvider>
        </TemplateTheme>
    );
}

// Keep the original responsive layout and apply only user overrides. Offsets
// are viewport-relative so a saved position adapts to different window sizes.
function RegionEditor({ layout, visible, editing, onDone, children }) {
    const styles = useContext(CardStyleContext);
    const key = 'cooldesk-template-v1-' + layout;
    const [model, setModel] = useState(() => load(key));
    const [failed, setFailed] = useState(false);
    const [selection, select] = useState('');
    const drag = useRef(null);
    const { edits, cards } = model;
    const parts = templateParts(getVibe(layout)?.stage, visible);
    const options = [...parts, ...cards.map(c => ({ id: c.id, label: cardLabel(c), added: true }))];
    const active = options.find(p => p.id === selection) || options[0];
    const id = active?.id;
    const current = edits[id] || {};

    useEffect(() => {
        if (!editing) return;
        const escape = e => { if (e.key === 'Escape') onDone(); };
        window.addEventListener('keydown', escape);
        return () => window.removeEventListener('keydown', escape);
    }, [editing, onDone]);

    function save(next) {
        setModel(next);
        try {
            if (next === empty) localStorage.removeItem(key);
            else localStorage.setItem(key, JSON.stringify(next));
            setFailed(false);
        } catch { setFailed(true); }
    }

    function change(patch, target = id, commit = true) {
        const next = { cards, edits: { ...edits, [target]: { ...edits[target], ...patch } } };
        if (commit) save(next);
        else setModel(next);
    }

    function add(type) {
        const widget = type.type === 'widget';
        const card = makeCard({ ...type, w: widget ? 2 : 4, h: widget ? widgetRows(type.widgetId) : type.type === 'searchbar' ? 1 : 3 });
        select(card.id);
        save({ edits, cards: [...cards, card] });
    }

    function remove() {
        if (!active.added) return change({ hidden: !current.hidden });
        styles.save(id);
        const remaining = { ...edits };
        delete remaining[id];
        save({ edits: remaining, cards: cards.filter(c => c.id !== id) });
    }

    function nudge(e) {
        const direction = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
        if (!direction) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        change({
            x: (current.x || 0) + direction[0] * step * 100 / window.innerWidth,
            y: (current.y || 0) + direction[1] * step * 100 / window.innerHeight,
        });
    }

    function start(e) {
        if (e.button !== 0 || !e.isPrimary) return;
        const el = e.target.closest('[data-template-part]');
        if (!el) return;
        e.preventDefault();
        e.stopPropagation();
        const target = el.dataset.templatePart;
        select(target);
        // CSS scale on a group also scales its children's translations.
        let parentScale = 1;
        for (let parent = el.parentElement.closest('[data-template-part]'); parent; parent = parent.parentElement.closest('[data-template-part]')) {
            parentScale *= edits[parent.dataset.templatePart]?.scale || 1;
        }
        const old = edits[target];
        drag.current = { target, parentScale, x: e.clientX, y: e.clientY, dx: old?.x || 0, dy: old?.y || 0 };
        e.currentTarget.setPointerCapture(e.pointerId);
    }

    function move(e, commit) {
        const d = drag.current;
        if (!d) return;
        if (commit) drag.current = null;
        change({
            x: d.dx + (e.clientX - d.x) * 100 / window.innerWidth / d.parentScale,
            y: d.dy + (e.clientY - d.y) * 100 / window.innerHeight / d.parentScale,
        }, d.target, commit);
    }

    const editor = {
        edits,
        attrs: target => editing ? {
            'data-style-card': target,
            'data-template-part': target,
            'data-selected': target === id || undefined,
            tabIndex: 0,
            onFocus: e => { if (e.target === e.currentTarget) select(target); },
            onKeyDown: e => { if (e.target === e.currentTarget) nudge(e); },
        } : { 'data-style-card': target },
        style(target) {
            const item = edits[target];
            if (!item) return;
            return {
                ...(item.hidden ? { display: 'none' } : {}),
                ...(item.x || item.y ? { translate: `${item.x || 0}vw ${item.y || 0}vh` } : {}),
                ...(item.scale ? { scale: item.scale } : {}),
            };
        },
    };

    // Placement is independent from the widget. Keep existing saved anchors.
    function renderCard(card) {
        const inline = card.placement === 'before-search';
        return (
            <div key={card.id} {...editor.attrs(card.id)}
                className={`template-extra ${inline ? 'is-inline' : 'is-floating'} ocb-card ocb-card-${card.type}`}
                style={{
                    width: card.w * 144, height: card.h * 144,
                    ...(!inline && { marginLeft: `max(-46vw, -${card.w * 72}px)`, marginTop: -card.h * 72 }),
                    ...editor.style(card.id),
                }}>
                <div className="ocb-card-body"><CardContent card={card} pinnedTabs={[]} centerGlance /></div>
            </div>
        );
    }
    editor.beforeSearch = cards.filter(c => c.placement === 'before-search').map(renderCard);

    return (
        <TemplateContext.Provider value={editor}>
            <div className={editing ? 'template-surface is-editing' : 'template-surface'}
                onPointerDownCapture={editing ? start : undefined}
                onPointerMove={editing ? e => move(e, false) : undefined}
                onPointerUp={editing ? e => move(e, true) : undefined}
                onPointerCancel={() => { if (drag.current) { drag.current = null; save(model); } }}
                onClickCapture={editing ? e => { e.preventDefault(); e.stopPropagation(); } : undefined}
            >
                {children}
                {cards.filter(c => c.placement !== 'before-search').map(renderCard)}
            </div>
            {editing && (
                <EditorToolbar cards={[...parts, ...cards]} onAdd={add}
                    options={options.map(p => ({ ...p, hidden: edits[p.id]?.hidden }))}
                    selected={id} onSelect={select}
                    text={active?.text != null ? current.text ?? active.text : null} onText={text => change({ text })}
                    size={<label>Size <input type="range" min="0.4" max="2" step="0.05" value={current.scale ?? 1}
                        onChange={e => change({ scale: Number(e.target.value) })} /></label>}
                    action={active?.added ? 'Remove' : current.hidden ? 'Show' : 'Hide'} onAction={remove}
                    onRestore={() => change({ x: 0, y: 0, scale: 1, text: undefined, hidden: false })}
                    onReset={() => { select(''); save(empty); }} onDone={onDone} failed={failed}
                />
            )}
        </TemplateContext.Provider>
    );
}
