// Images in notes you arrange by hand: drag one beside another to share a
// row, or between blocks to give it a line of its own; drag an edge to
// resize; drag the line between two images in a row to share out the room.
// The page follows the pointer while you drag, and only the release changes
// the note, in one step, so ⌘Z puts it back. The document side of each move
// is in imageLayout.js.

import { mergeAttributes, Node } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { noteBlockDropTarget } from './NoteBlockControls';
import {
    IMAGE_ROW, canPlaceBeside, evenShares, imageAt, normalizeImageRows,
    placeBeside, placeOnLine, setImageAttrs, setRowShares,
} from './imageLayout';

export const IMAGE_ALIGNMENTS = ['left', 'center', 'right'];

const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);
const parseNumber = (value, lo, hi) => {
    const n = parseFloat(value);
    return Number.isFinite(n) ? clamp(n, lo, hi) : null;
};
const make = (tag, className) => {
    const el = document.createElement(tag);
    el.className = className;
    return el;
};

// How far beside an image the pointer can be and still pair with it.
const REACH = 36;
// How close to a snap point (in CSS pixels) a resize jumps to it.
const SNAP = 6;
const MIN_WIDTH = 48;

/** Aspect ratio (width / height) of the image at `pos`, once it has loaded. */
export function aspectAt(view, pos) {
    const img = view.nodeDOM(pos)?.kzImage?.img;
    return img?.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
}

/** Shares that give the images of the row at `rowPos` the same height. */
export function rowEvenShares(view, rowPos) {
    const row = view.state.doc.nodeAt(rowPos);
    const aspects = [];
    row?.forEach((_child, offset) => aspects.push(aspectAt(view, rowPos + 1 + offset)));
    return evenShares(aspects);
}

function scrollParent(el) {
    for (let node = el.parentElement; node; node = node.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
    }
    return null;
}

const inside = (point, r) => point.left >= r.left && point.left <= r.right && point.top >= r.top && point.top <= r.bottom;

// One drag of an image, from the moment it leaves its place to the drop.
class ImageDrag {
    constructor(source, event) {
        this.source = source;
        this.view = source.editor.view;
        this.scroller = scrollParent(this.view.dom);
        this.point = null;
        this.target = null;

        const rect = source.dom.getBoundingClientRect();
        const width = Math.min(160, rect.width);
        const scale = width / rect.width;
        this.grab = { x: (event.clientX - rect.left) * scale, y: (event.clientY - rect.top) * scale };
        this.ghost = make('img', 'kz-image-ghost');
        this.ghost.src = source.img.currentSrc || source.img.src;
        this.ghost.alt = '';
        this.ghost.style.width = `${width}px`;
        this.bar = make('div', 'kz-image-drop');
        this.bar.hidden = true;
        document.body.append(this.ghost, this.bar);
        source.dom.classList.add('is-moving');
        document.documentElement.classList.add('kz-image-dragging');

        this.tick = this.tick.bind(this);
        this.frame = requestAnimationFrame(this.tick);
    }

    move(event) {
        this.point = { left: event.clientX, top: event.clientY };
        this.ghost.style.transform = `translate(${event.clientX - this.grab.x}px, ${event.clientY - this.grab.y}px)`;
        this.show(this.find(this.point));
    }

    // Where a drop at `point` would put the image: beside another image,
    // on a line between blocks, or nowhere (back over itself, or outside).
    find(point) {
        const { view, source } = this;
        const from = source.getPos();
        const area = (this.scroller ?? view.dom).getBoundingClientRect();
        if (typeof from !== 'number' || !inside(point, area)) return null;
        if (inside(point, source.dom.getBoundingClientRect())) return null;

        let best = null;
        for (const dom of view.dom.querySelectorAll('.kz-image')) {
            const image = dom.kzImage;
            if (!image || image === source) continue;
            const rect = dom.getBoundingClientRect();
            if (point.top < rect.top || point.top > rect.bottom) continue;
            const distance = Math.max(rect.left - point.left, point.left - rect.right, 0);
            if (distance <= REACH && (!best || distance < best.distance)) best = { image, rect, distance };
        }
        const target = best?.image.getPos();
        if (best && typeof target === 'number' && canPlaceBeside(view.state.doc, from, target)) {
            const side = point.left < best.rect.left + best.rect.width / 2 ? 'left' : 'right';
            return { kind: 'beside', target, side, image: best.image, rect: best.rect };
        }

        const line = noteBlockDropTarget(source.editor, point);
        if (!line) return null;
        const here = imageAt(view.state.doc, from);
        if (!here || (!here.row && (line.pos === from || line.pos === from + here.node.nodeSize))) return null;
        return { kind: 'line', pos: line.pos, y: line.y };
    }

    show(target) {
        if (this.target?.image !== target?.image) {
            this.target?.image?.dom.classList.remove('is-drop-target');
            target?.image?.dom.classList.add('is-drop-target');
        }
        this.target = target;
        const { bar } = this;
        if (!target) { bar.hidden = true; return; }
        bar.hidden = false;
        if (target.kind === 'beside') {
            const { rect, side } = target;
            // In the gap between two images when there is one.
            const x = side === 'left' ? rect.left - 7 : rect.right + 4;
            Object.assign(bar.style, { left: `${x}px`, top: `${rect.top}px`, width: '3px', height: `${rect.height}px` });
            return;
        }
        const editorRect = this.view.dom.getBoundingClientRect();
        const style = getComputedStyle(this.view.dom);
        const scale = editorRect.width / (this.view.dom.offsetWidth || editorRect.width) || 1;
        const left = editorRect.left + parseFloat(style.paddingLeft) * scale;
        const right = editorRect.right - parseFloat(style.paddingRight) * scale;
        Object.assign(bar.style, { left: `${left}px`, top: `${target.y - 1}px`, width: `${right - left}px`, height: '2px' });
    }

    // Scroll the note while the pointer rests near its top or bottom edge.
    tick() {
        this.frame = requestAnimationFrame(this.tick);
        const { scroller, point } = this;
        if (!scroller || !point) return;
        const r = scroller.getBoundingClientRect();
        if (point.left < r.left || point.left > r.right) return;
        const edge = 40;
        let dy = 0;
        if (point.top < r.top + edge) dy = -(r.top + edge - point.top);
        else if (point.top > r.bottom - edge) dy = point.top - (r.bottom - edge);
        if (!dy) return;
        const before = scroller.scrollTop;
        scroller.scrollTop += clamp(Math.round(dy / 3), -24, 24);
        if (scroller.scrollTop !== before) this.show(this.find(point));
    }

    drop() {
        const { view, source, point } = this;
        const target = point ? this.find(point) : null;
        const from = source.getPos();
        this.end();
        if (!target || typeof from !== 'number') return;
        const tr = target.kind === 'beside'
            ? placeBeside(view.state, from, target.target, target.side, pos => aspectAt(view, pos))
            : placeOnLine(view.state, from, target.pos);
        if (tr) view.dispatch(tr);
        view.focus();
    }

    end() {
        cancelAnimationFrame(this.frame);
        this.ghost.remove();
        this.bar.remove();
        this.target?.image?.dom.classList.remove('is-drop-target');
        this.source.dom.classList.remove('is-moving');
        document.documentElement.classList.remove('kz-image-dragging');
    }
}

// The node view: the picture, a size readout, and a handle on each side.
class ImageView {
    constructor({ node, editor, getPos }) {
        this.node = node;
        this.editor = editor;
        this.getPos = getPos;
        this.gesture = null;

        this.dom = make('div', 'kz-image');
        this.img = make('img', 'tiptap-image');
        this.img.draggable = false;
        this.readout = make('span', 'kz-image-size');
        this.readout.setAttribute('aria-hidden', 'true');
        this.dom.append(this.img, this.readout);
        for (const edge of ['left', 'right']) {
            const handle = make('span', 'kz-image-handle');
            handle.dataset.edge = edge;
            handle.title = 'Drag to resize. Double-click to reset.';
            handle.setAttribute('aria-hidden', 'true');
            this.dom.append(handle);
        }
        this.dom.kzImage = this;
        this.render();

        this.onPointerDown = this.onPointerDown.bind(this);
        this.onDoubleClick = this.onDoubleClick.bind(this);
        this.dom.addEventListener('pointerdown', this.onPointerDown);
        this.dom.addEventListener('dblclick', this.onDoubleClick);
    }

    render() {
        const { src, alt, title, width, share, alignment } = this.node.attrs;
        if (this.img.getAttribute('src') !== src) this.img.setAttribute('src', src || '');
        this.img.alt = alt || '';
        if (title) this.img.title = title; else this.img.removeAttribute('title');
        this.dom.dataset.align = IMAGE_ALIGNMENTS.includes(alignment) ? alignment : 'left';
        this.setWidth(width);
        this.setShare(share);
    }

    setWidth(width) {
        if (width) {
            this.dom.style.setProperty('--kz-width', `${width}%`);
            this.dom.dataset.sized = '';
        } else {
            this.dom.style.removeProperty('--kz-width');
            delete this.dom.dataset.sized;
        }
    }

    setShare(share) {
        if (share) this.dom.style.setProperty('--kz-share', String(share));
        else this.dom.style.removeProperty('--kz-share');
    }

    update(node) {
        if (node.type !== this.node.type) return false;
        this.node = node;
        if (!this.gesture) this.render();
        return true;
    }

    selectNode() { this.dom.classList.add('ProseMirror-selectednode'); }
    deselectNode() { this.dom.classList.remove('ProseMirror-selectednode'); }

    // The view handles its own pointer work; drops of files still reach the editor.
    stopEvent(event) { return /^(pointer|mouse)/.test(event.type) || event.type === 'dblclick'; }
    ignoreMutation() { return true; }

    destroy() {
        this.gesture?.cancel();
        this.dom.removeEventListener('pointerdown', this.onPointerDown);
        this.dom.removeEventListener('dblclick', this.onDoubleClick);
    }

    commit(build) {
        const { view } = this.editor;
        const tr = build(view.state);
        if (tr) view.dispatch(tr);
        view.focus();
    }

    select() {
        const pos = this.getPos();
        if (typeof pos !== 'number') return;
        const { view } = this.editor;
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
        view.focus();
    }

    // Follow one pointer until it lifts, is cancelled, or Escape is pressed.
    track(event, { move, up, cancel }) {
        const id = event.pointerId;
        const stop = () => {
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', onUp, true);
            window.removeEventListener('pointercancel', onCancel, true);
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('blur', onCancel);
            this.gesture = null;
        };
        const onMove = e => { if (e.pointerId === id) move(e); };
        const onUp = e => { if (e.pointerId !== id) return; stop(); up(e); };
        const onCancel = e => { if (e.pointerId != null && e.pointerId !== id) return; stop(); cancel(); };
        const onKey = e => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            stop();
            cancel();
        };
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onCancel, true);
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('blur', onCancel);
        this.gesture = { cancel: () => { stop(); cancel(); } };
    }

    onPointerDown(event) {
        if (event.button !== 0 || event.ctrlKey || !this.editor.isEditable || this.gesture) return;
        event.preventDefault();
        const handle = event.target.closest?.('.kz-image-handle');
        if (handle) this.resize(event, handle.dataset.edge);
        else this.press(event);
    }

    // A click selects the image; a drag past a few pixels moves it.
    press(event) {
        const start = { x: event.clientX, y: event.clientY };
        let drag = null;
        this.track(event, {
            move: e => {
                if (!drag && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) return;
                drag ??= new ImageDrag(this, e);
                drag.move(e);
            },
            up: () => (drag ? drag.drop() : this.select()),
            cancel: () => drag?.end(),
        });
    }

    resize(event, edge) {
        const pos = this.getPos();
        const info = typeof pos === 'number' ? imageAt(this.editor.state.doc, pos) : null;
        if (!info) return;
        if (info.row) this.resizeInRow(event, info);
        else this.resizeAlone(event, edge, pos);
    }

    begin(className) {
        this.dom.classList.add('is-resizing');
        document.documentElement.classList.add(className);
        return () => {
            this.dom.classList.remove('is-resizing');
            document.documentElement.classList.remove(className);
            this.readout.textContent = '';
        };
    }

    // An image on its own line: a width in percent of the column, snapping
    // to quarters, thirds, the full column and the picture's own size.
    resizeAlone(event, edge, pos) {
        const parent = this.dom.parentElement;
        const style = getComputedStyle(parent);
        const column = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        if (!(column > 0)) return;
        const scale = this.dom.getBoundingClientRect().width / (this.dom.offsetWidth || 1) || 1;
        const start = this.dom.offsetWidth;
        const align = this.dom.dataset.align;
        const direction = (edge === 'right' ? 1 : -1) * (align === 'center' ? 2 : 1);
        const natural = this.img.naturalWidth;
        const snaps = [25, 100 / 3, 50, 200 / 3, 75, 100].map(p => ({ px: column * p / 100, label: `${Math.round(p)}%` }));
        if (natural && natural < column) snaps.push({ px: natural, label: 'Actual size' });
        const before = this.node.attrs.width;
        let width = null;
        const done = this.begin('kz-image-resizing');
        this.track(event, {
            move: e => {
                let px = clamp(start + (e.clientX - event.clientX) / scale * direction, Math.min(MIN_WIDTH, column), column);
                const snap = snaps.find(s => Math.abs(s.px - px) <= SNAP);
                if (snap) px = snap.px;
                width = Math.round(px / column * 1000) / 10;
                this.setWidth(width);
                this.readout.textContent = snap?.label ?? `${Math.round(width)}%`;
            },
            up: () => {
                done();
                if (width == null) return;
                this.commit(state => setImageAttrs(state, pos, { width: width >= 99.5 ? 100 : width }));
            },
            cancel: () => { done(); this.setWidth(before); },
        });
    }

    // An image in a row: its right edge is the line it shares with the next
    // image. Dragging it trades room between the two; it snaps to an even
    // split and to the split that gives both the same height.
    resizeInRow(event, info) {
        const next = this.dom.nextElementSibling?.kzImage;
        if (!next) return;
        const { view } = this.editor;
        const { index, pos: rowPos } = info.row;
        const shares = [];
        info.row.node.forEach(child => shares.push(child.attrs.share || 1));
        const pair = shares[index] + shares[index + 1];
        const scale = this.dom.getBoundingClientRect().width / (this.dom.offsetWidth || 1) || 1;
        const a0 = this.dom.offsetWidth;
        const total = a0 + next.dom.offsetWidth;
        const aspects = [aspectAt(view, rowPos + 1 + index), aspectAt(view, rowPos + 2 + index)];
        const snaps = [
            { px: total / 2, label: 'Even' },
            { px: total * aspects[0] / (aspects[0] + aspects[1]), label: 'Same height' },
        ];
        let result = null;
        const done = this.begin('kz-image-resizing');
        this.track(event, {
            move: e => {
                let a = clamp(a0 + (e.clientX - event.clientX) / scale, total * 0.15, total * 0.85);
                const snap = snaps.find(s => Math.abs(s.px - a) <= SNAP);
                if (snap) a = snap.px;
                const left = Math.round(pair * a / total * 1000) / 1000;
                const right = Math.round((pair - left) * 1000) / 1000;
                this.setShare(left);
                next.setShare(right);
                const percent = Math.round(a / total * 100);
                this.readout.textContent = snap?.label ?? `${percent} : ${100 - percent}`;
                result = shares.slice();
                result[index] = left;
                result[index + 1] = right;
            },
            up: () => {
                done();
                if (result) this.commit(state => setRowShares(state, rowPos, result));
            },
            cancel: () => {
                done();
                this.setShare(this.node.attrs.share);
                next.setShare(next.node.attrs.share);
            },
        });
    }

    // Double-click a handle: back to the fitted size, or same heights in a row.
    onDoubleClick(event) {
        if (!this.editor.isEditable || !event.target.closest?.('.kz-image-handle')) return;
        event.preventDefault();
        const pos = this.getPos();
        const info = typeof pos === 'number' ? imageAt(this.editor.state.doc, pos) : null;
        if (!info) return;
        const { view } = this.editor;
        if (info.row) this.commit(state => setRowShares(state, info.row.pos, rowEvenShares(view, info.row.pos)));
        else this.commit(state => setImageAttrs(state, pos, { width: null }));
    }
}

/** The image node: a block with a width, a row share and an alignment. */
export const LayoutImage = Image.extend({
    draggable: false,
    addAttributes() {
        return {
            ...this.parent?.(),
            // Percent of the column, on a line of its own (null: fitted).
            width: {
                default: null,
                parseHTML: el => parseNumber(el.getAttribute('data-width'), 5, 100)
                    ?? (el.getAttribute('data-image-size') === 'small' ? 40 : null),
                renderHTML: ({ width }) => (width ? { 'data-width': width } : {}),
            },
            // Flex weight in an image row.
            share: {
                default: null,
                parseHTML: el => parseNumber(el.getAttribute('data-share'), 0.05, 20),
                renderHTML: ({ share }) => (share ? { 'data-share': share } : {}),
            },
            alignment: {
                default: 'left',
                parseHTML: el => {
                    const alignment = el.getAttribute('data-image-align');
                    return IMAGE_ALIGNMENTS.includes(alignment) ? alignment : 'left';
                },
                renderHTML: ({ alignment }) => (alignment === 'left' ? {} : { 'data-image-align': alignment }),
            },
        };
    },
    addNodeView() {
        return props => new ImageView(props);
    },
});

/** Two to four images side by side. A row left with one image turns back
 *  into that image (normalizeImageRows), whatever made the change. */
export const ImageRow = Node.create({
    name: IMAGE_ROW,
    group: 'block',
    content: 'image+',
    isolating: true,
    parseHTML() {
        return [{ tag: 'div[data-type="image-row"]' }];
    },
    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'image-row', class: 'tiptap-image-row' }), 0];
    },
    addProseMirrorPlugins() {
        return [new Plugin({
            key: new PluginKey('imageRows'),
            appendTransaction: (transactions, _old, state) => {
                if (!transactions.some(tr => tr.docChanged)) return null;
                const tr = state.tr;
                return normalizeImageRows(tr) ? tr : null;
            },
        })];
    },
});
