import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActivityFeed } from './parts/ActivityFeed';
import { SearchHero } from './parts/SearchHero';
import { ActivityOverview } from '../../features/activity/ActivityOverview';
import { WidgetBoard, WidgetEmbed } from '../../features/widgets/WidgetBoard';
import { CardStyleContext } from './cardStyles';
import { EditorToolbar } from './EditorToolbar';
import { TRANSPARENT_ACCENT } from '../../shared/components/AccentColorPicker.jsx';
import { accentTextVars } from '../../utils/readableColor.js';
import { ColumnColorChip } from './ColumnColorChip.jsx';
import { DEFAULT_COLORLESS_OPACITY, colorlessStyle } from './columnColor.js';
import { getSkin, skinLabel } from './boardSkins.js';
import { useLook } from './looks.js';
import { CARD_MAX, cardLabel, firstFreeCell, getVibe, makeCard, resolveLayout, useOverviewCards, widgetRows } from './overviewLayouts';

// Custom layout: the page as a free grid of cards (macOS-desktop-widget
// style). Each card is one existing piece of the page, spanning 1–6 cells each
// way, and sits on its own cell: drop it anywhere (empty space is fine) and it
// stays; cards it lands on are pushed down (resolveLayout). Cells are small
// squares sized to the screen (macOS proportions: small 2×2, medium 4×2,
// large 4×4); as many columns fit as the width allows, and the board centers.
const NO_TABS = ['all', 'tabs', 'local', 'suites', 'search', 'media'];

const GAP = 16;

// Cell size tracks the board width (≈ 1/10.5 of it, 124–168px). It may also
// shrink a little so `rows` rows fit the available height — but only ~10%
// and never under 124px: a board taller than that scrolls the page rather
// than shrinking every card (that made 1×1 cards tiny on tall boards).
// Columns are however many cells fit, 2..12.
function gridFor(width, height = Infinity, rows = 6) {
    const byWidth = Math.min(168, Math.max(124, width / 10.5));
    const byHeight = (height - (rows - 1) * GAP) / rows;
    const cell = Math.round(Math.max(124, byWidth * 0.9, Math.min(byWidth, byHeight)));
    const cols = Math.max(2, Math.min(12, Math.floor((width + GAP) / (cell + GAP))));
    return { cell, cols };
}

// The store's Web Search widget is a small iframe form (no suggestions). On a
// card board it renders as the native search bar instead — same spot, same
// size, nothing rewritten in storage.
const kindOf = (card) => (card.type === 'widget' && card.widgetId === 'search' ? 'searchbar' : card.type);

// pinnedTabs: sections that already have their own card. The all-tabs feed
// card drops those from its tab bar so nothing shows twice.
// centerGlance: on the vibe boards, single-block glanceable widgets center in
// their card instead of hugging its left edge. Only these: centering widgets
// with their own row layout (Pomodoro's buttons, Moon, Year in Dots) breaks
// them.
const CENTERABLE = new Set(['clock', 'quotes', 'focus', 'countdown', 'year-progress']);

export function CardContent({ card, pinnedTabs, centerGlance = false }) {
    switch (kindOf(card)) {
        case 'widgets':
            return <WidgetBoard />;
        case 'searchbar':
            return <SearchHero />;
        case 'widget':
            return <WidgetEmbed widgetId={card.widgetId} center={centerGlance && CENTERABLE.has(card.widgetId)} />;
        case 'summary':
            return <ActivityOverview embedded />;
        case 'favorites':
            return <ActivityFeed showList={false} />;
        case 'feed':
            return (
                <ActivityFeed
                    showFavorites={false}
                    hiddenTabs={card.tab ? NO_TABS.filter(t => t !== card.tab) : pinnedTabs}
                />
            );
        default:
            return null;
    }
}

// 4×4 cell picker: hover to preview a size, click to apply.
function SizePicker({ anchor, w, h, onPick, onClose }) {
    const [hover, setHover] = useState(null);
    const ref = useRef(null);
    useEffect(() => {
        const dismiss = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('mousedown', dismiss);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('mousedown', dismiss);
            window.removeEventListener('keydown', onKey);
        };
    }, [onClose]);
    const shown = hover || { w, h };
    return createPortal(
        <div ref={ref} className="ocb-size-picker" style={{ top: anchor.top, left: anchor.left }}>
            <div className="ocb-size-grid" onMouseLeave={() => setHover(null)}>
                {Array.from({ length: CARD_MAX * CARD_MAX }, (_, i) => {
                    const cw = (i % CARD_MAX) + 1;
                    const ch = Math.floor(i / CARD_MAX) + 1;
                    const on = cw <= shown.w && ch <= shown.h;
                    return (
                        <button
                            key={i}
                            type="button"
                            className={`ocb-size-cell ${on ? 'on' : ''}`}
                            aria-label={`${cw} by ${ch}`}
                            onMouseEnter={() => setHover({ w: cw, h: ch })}
                            onClick={() => onPick(cw, ch)}
                        />
                    );
                })}
            </div>
            <div className="ocb-size-label">{shown.w} × {shown.h}</div>
        </div>,
        document.body
    );
}

// Same card-colour treatment as the column layouts' ◍ chip, per card: an
// accent tint over the glass, or Colorless (no blur, darkness slider).
function cardColorClass(color) {
    return color === TRANSPARENT_ACCENT ? 'is-colorless' : color ? 'has-accent' : '';
}

function cardColorStyle(card, wall) {
    if (card.color === TRANSPARENT_ACCENT) return colorlessStyle(card.opacity ?? DEFAULT_COLORLESS_OPACITY, wall);
    if (card.color) return { '--card-accent': card.color, ...accentTextVars(card.color, 0.13) };
    return null;
}

const CardBoard = memo(function CardBoard({ board = 'custom', editing = false, onDone, wall = null }) {
    const [cards, setCards, resetCards, defaults] = useOverviewCards(board);
    const [selection, select] = useState('');
    const active = cards.find(c => c.id === selection) || cards[0];
    const original = defaults.find(c => c.id === active?.id);
    const vibe = getVibe(board);
    // The board's look (looks.js — a Workflow board's own skin, or one the
    // user picked): backdrop, card labels and a header/footer frame whose
    // height comes out of the cells' budget.
    const skinName = useLook(board);
    const skin = getSkin(skinName);
    const chrome = skin?.chrome || 0;
    const [{ cell, cols }, setGrid] = useState(() => gridFor(window.innerWidth * 0.9, window.innerHeight - 110 - chrome));
    // Rows the stored board spans — what the cell size must fit vertically.
    const storedRows = useMemo(() => cards.reduce((m, c) => Math.max(m, c.y + c.h), 1), [cards]);
    // drag: { id, grabX, grabY, colW, rowH, gap, dx, dy, target: {x, y} }
    const [drag, setDrag] = useState(null);
    const [sizing, setSizing] = useState(null); // { id, top, left }
    const gridRef = useRef(null);
    const boardRef = useRef(null);

    // Measure the board's available width (not the grid's — the grid is sized
    // from the result and centered inside it).
    // Height available = window minus the board's own top/bottom margins (the
    // frame space under the corner buttons). Re-measured on width changes
    // (ResizeObserver) and window resizes (height-only changes).
    useLayoutEffect(() => {
        const el = boardRef.current;
        if (!el) return;
        const measure = () => {
            const cs = getComputedStyle(el);
            const height = window.innerHeight - parseFloat(cs.marginTop) - parseFloat(cs.marginBottom) - 2 - chrome;
            const next = gridFor(el.clientWidth, height, storedRows);
            setGrid(prev => (prev.cell === next.cell && prev.cols === next.cols ? prev : next));
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        window.addEventListener('resize', measure);
        return () => {
            ro.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, [storedRows, chrome]);

    // Esc finishes editing (unless the size picker is open — Esc closes that).
    useEffect(() => {
        if (!editing) return;
        const onKey = (e) => {
            if (e.key === 'Escape' && !sizing && !drag) onDone?.();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [editing, sizing, drag, onDone]);

    // Stored cells, re-flowed for the current column count. While dragging,
    // the preview places the dragged card at its target first so the others
    // visibly make room before you let go.
    const layout = useMemo(() => {
        if (!drag) return resolveLayout(cards, cols);
        return resolveLayout(cards.map(c => (c.id === drag.id ? { ...c, ...drag.target } : c)), cols, drag.id);
    }, [cards, cols, drag]);

    // Commit a layout: store every card's resolved cell.
    const commit = (nextCards, priorityId) => {
        const placed = resolveLayout(nextCards, cols, priorityId);
        setCards(nextCards.map(c => ({ ...c, x: placed[c.id].x, y: placed[c.id].y })));
    };

    const resize = (id, w, h) => commit(cards.map(c => (c.id === id ? { ...c, w, h } : c)), id);
    const styles = useContext(CardStyleContext);
    const remove = id => {
        styles?.save(id);
        setCards(prev => prev.filter(c => c.id !== id));
    };
    const patch = (id, fields) => setCards(prev => prev.map(c => (c.id === id ? { ...c, ...fields } : c)));
    const add = (t) => {
        // macOS-ish starting sizes: widgets small (2×2, tall ones 2×3), the
        // Favorites strip 4×1, everything else a 4×4 large card (summary 2×3).
        const w = t.type === 'widget' || t.type === 'summary' ? 2 : t.type === 'searchbar' ? 6 : 4;
        const h = t.type === 'widget' ? widgetRows(t.widgetId)
            : t.type === 'favorites' || t.type === 'searchbar' ? 1
                : t.type === 'summary' ? 3 : 4;
        const cell = firstFreeCell(Object.values(layout), w, h, cols);
        const card = makeCard({ type: t.type, tab: t.tab, widgetId: t.widgetId, w, h, x: cell.x, y: cell.y });
        select(card.id);
        setCards(prev => [...prev, card]);
    };

    // Pointer drag (edit mode). The card follows the pointer; the target cell
    // is wherever its top-left corner is nearest to.
    const onPointerDown = (e, card) => {
        if (!editing || e.button !== 0 || e.target.closest('button')) return;
        const r = e.currentTarget.getBoundingClientRect();
        const cell = layout[card.id];
        const gap = parseFloat(getComputedStyle(gridRef.current).rowGap) || 0;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({
            id: card.id,
            startX: e.clientX,
            startY: e.clientY,
            grabX: e.clientX - r.left,
            grabY: e.clientY - r.top,
            colW: (r.width - (cell.w - 1) * gap) / cell.w,
            rowH: (r.height - (cell.h - 1) * gap) / cell.h,
            gap,
            dx: 0,
            dy: 0,
            // The dragged card stays anchored on the cell it started from and
            // follows the pointer via transform; the ghost shows the target.
            origin: { x: cell.x, y: cell.y },
            target: { x: cell.x, y: cell.y },
        });
    };

    const onPointerMove = (e) => {
        if (!drag) return;
        const g = gridRef.current.getBoundingClientRect();
        const cell = layout[drag.id];
        const left = e.clientX - drag.grabX - g.left;
        const top = e.clientY - drag.grabY - g.top;
        const x = Math.min(Math.max(0, Math.round(left / (drag.colW + drag.gap))), cols - cell.w);
        const y = Math.max(0, Math.round(top / (drag.rowH + drag.gap)));
        setDrag(d => ({
            ...d,
            dx: e.clientX - d.startX,
            dy: e.clientY - d.startY,
            target: d.target.x === x && d.target.y === y ? d.target : { x, y },
        }));
    };

    const onPointerUp = () => {
        if (!drag) return;
        commit(cards.map(c => (c.id === drag.id ? { ...c, ...drag.target } : c)), drag.id);
        setDrag(null);
    };

    const sizingCard = sizing && cards.find(c => c.id === sizing.id);
    const pinnedTabs = useMemo(
        () => [...new Set(cards.filter(c => c.type === 'feed' && c.tab).map(c => c.tab))],
        [cards]
    );
    // Room below the lowest card while editing, so cards can be dropped lower.
    const bottom = Object.values(layout).reduce((m, p) => Math.max(m, p.y + p.h), 0);
    // Outside edit mode the grid is only as wide as the cards reach, so the
    // board centers on what's there instead of trailing empty columns.
    const usedCols = Object.values(layout).reduce((m, p) => Math.max(m, p.x + p.w), 0);
    const shownCols = editing ? cols : Math.max(1, Math.min(cols, usedCols || cols));
    const draggedCell = drag && layout[drag.id];

    return (
        <div
            ref={boardRef}
            className={`ocb ${editing ? 'is-editing' : ''} ${vibe?.center ? 'is-centered' : ''}`}
            data-vibe={vibe ? vibe.key.replace(/^(vibe|start|fun)-/, '') : undefined}
            data-skin={skin ? skinName : undefined}
        >
            <div className={skin ? 'ocb-skin-frame' : 'ocb-frame-none'}>
            {skin?.header && <skin.header />}
            <div ref={gridRef} className="ocb-grid" style={{ '--ocb-cols': shownCols, '--ocb-cell': `${cell}px`, '--ocb-gap': `${GAP}px` }}>
                {cards.map((card, i) => {
                    const isDragged = drag?.id === card.id;
                    const label = skin?.label ? skinLabel(skin.label, card, cardLabel(card), i) : null;
                    const cell = layout[card.id];
                    const at = isDragged ? { ...cell, ...drag.origin } : cell;
                    return (
                    <div
                        key={card.id}
                        className={`ocb-card ocb-card-${kindOf(card)} ${cardColorClass(card.color)} ${isDragged ? 'is-dragging' : ''} ${label ? 'has-label' : ''}`}
                        data-style-card={card.id}
                        data-selected={editing && card.id === active?.id ? '' : undefined}
                        onPointerDownCapture={editing ? () => select(card.id) : undefined}
                        data-w={cell.w}
                        style={{
                            gridColumn: `${at.x + 1} / span ${cell.w}`,
                            gridRow: `${at.y + 1} / span ${cell.h}`,
                            ...cardColorStyle(card, wall),
                            ...(isDragged ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {}),
                        }}
                        onPointerDown={e => onPointerDown(e, card)}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onPointerCancel={onPointerUp}
                    >
                        {label && (
                            <div className="ocb-card-label" data-ext={label.ext}>
                                <span>{label.text}</span>
                                {label.sub && <em>{label.sub}</em>}
                            </div>
                        )}
                        <div className="ocb-card-body">
                            <CardContent card={card} pinnedTabs={pinnedTabs} centerGlance={!!vibe} />
                        </div>
                        {!editing && kindOf(card) !== 'searchbar' && (
                            <ColumnColorChip
                                color={card.color || null}
                                onChange={color => patch(card.id, { color })}
                                opacity={card.opacity ?? DEFAULT_COLORLESS_OPACITY}
                                onOpacityChange={opacity => patch(card.id, { opacity })}
                            />
                        )}
                        {editing && (
                            <div className="ocb-card-edit">
                                <button
                                    type="button"
                                    className="ocb-remove"
                                    title="Remove card"
                                    aria-label={`Remove ${cardLabel(card)}`}
                                    onClick={() => remove(card.id)}
                                >
                                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8h8" /></svg>
                                </button>
                                <span className="ocb-card-title">{cardLabel(card)}</span>
                                <button
                                    type="button"
                                    className="ocb-resize"
                                    title="Resize"
                                    onClick={e => {
                                        const r = e.currentTarget.getBoundingClientRect();
                                        setSizing({ id: card.id, top: r.bottom + 6, left: Math.min(r.left, window.innerWidth - 190) });
                                    }}
                                >
                                    <svg viewBox="0 0 16 16" aria-hidden="true">
                                        <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
                                    </svg>
                                    {card.w}×{card.h}
                                </button>
                            </div>
                        )}
                    </div>
                    );
                })}
                {/* Drop target while dragging. */}
                {draggedCell && (
                    <div
                        className="ocb-ghost"
                        style={{
                            gridColumn: `${draggedCell.x + 1} / span ${draggedCell.w}`,
                            gridRow: `${draggedCell.y + 1} / span ${draggedCell.h}`,
                        }}
                    />
                )}
                {/* One spare row under the lowest card in edit mode, so a card
                    can be dropped lower than everything else without leaving a
                    big empty gap on small boards. */}
                {editing && (
                    <div className="ocb-spacer" style={{ gridColumn: '1 / -1', gridRow: `${bottom + 1} / span 1` }} />
                )}
                {cards.length === 0 && (
                    <div className="ocb-empty">No cards yet — open Layout → Customize cards to add some.</div>
                )}
            </div>
            {skin?.footer && <skin.footer />}
            </div>

            {editing && (
                <EditorToolbar cards={cards} onAdd={add}
                    options={cards.map(card => ({ id: card.id, label: cardLabel(card) }))}
                    selected={active?.id} onSelect={select}
                    size={active && <button type="button" className="ocb-bar-btn" onClick={e => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setSizing({ id: active.id, top: Math.max(6, r.top - 194), left: Math.min(r.left, window.innerWidth - 162) });
                    }}>Size {active.w} × {active.h}</button>}
                    action="Remove" onAction={() => remove(active.id)}
                    onRestore={original && (() => {
                        const { x, y, w, h } = original;
                        commit(cards.map(c => c.id === active.id ? { ...c, x, y, w, h } : c), active.id);
                    })}
                    onReset={() => { select(''); resetCards(); }} onDone={onDone}
                />
            )}

            {sizingCard && (
                <SizePicker
                    anchor={sizing}
                    w={sizingCard.w}
                    h={sizingCard.h}
                    onPick={(w, h) => {
                        resize(sizingCard.id, w, h);
                        setSizing(null);
                    }}
                    onClose={() => setSizing(null)}
                />
            )}
        </div>
    );
});

export { CardBoard };
