// Image layout in notes, as document changes: images that share a row, and
// moves between rows and lines. No DOM here (imageView.js does the pointer
// work), so it runs under `node --test`.
//
// An image row is a block that holds 2-4 images side by side. Each image's
// `share` is its flex weight in the row; `width` is its width on a line of
// its own, as a percent of the column. An image keeps both, so one taken
// out of a row goes back to the size it had before.
//
// Every function returns one transaction (or null when nothing would
// change), so each arrangement is one step to undo.

import { Fragment } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';

export const IMAGE = 'image';
export const IMAGE_ROW = 'imageRow';
export const MAX_ROW = 4;

const round = (n, places = 3) => Math.round(n * 10 ** places) / 10 ** places;
const withAttrs = (node, attrs) => node.type.create({ ...node.attrs, ...attrs }, node.content, node.marks);
const children = (node) => {
    const list = [];
    node.forEach(child => list.push(child));
    return list;
};

/** Shares that give every image in a row the same height: each image's
 *  part of the width is its aspect ratio (width / height). */
export function evenShares(aspects) {
    const safe = aspects.map(a => (Number.isFinite(a) && a > 0 ? Math.min(Math.max(a, 0.2), 5) : 1));
    const mean = safe.reduce((sum, a) => sum + a, 0) / safe.length;
    return safe.map(a => round(a / mean));
}

/** The image at `pos`, and the row it sits in, if any. */
export function imageAt(doc, pos) {
    const node = typeof pos === 'number' && pos >= 0 && pos < doc.content.size ? doc.nodeAt(pos) : null;
    if (node?.type.name !== IMAGE) return null;
    const $pos = doc.resolve(pos);
    const row = $pos.parent.type.name === IMAGE_ROW
        ? { pos: $pos.before(), node: $pos.parent, index: $pos.index() }
        : null;
    return { pos, node, row };
}

/** A row left with one image becomes that image again; an empty row goes.
 *  Adds the steps to `tr`; true if it changed anything. */
export function normalizeImageRows(tr) {
    const broken = [];
    tr.doc.descendants((node, pos) => {
        if (node.type.name !== IMAGE_ROW) return !node.isTextblock;
        if (node.childCount < 2) broken.push({ pos, node });
        return false;
    });
    for (const { pos, node } of broken.reverse()) {
        if (node.childCount) tr.replaceWith(pos, pos + node.nodeSize, withAttrs(node.firstChild, { share: null }));
        else tr.delete(pos, pos + node.nodeSize);
    }
    return broken.length > 0;
}

// Select the image that ended up at `pos` before the last `since` steps.
function selectMoved(tr, pos, since) {
    const at = tr.mapping.slice(since).map(pos);
    if (tr.doc.nodeAt(at)?.type.name === IMAGE) tr.setSelection(NodeSelection.create(tr.doc, at));
    return tr;
}

/** Can the image at `from` join the image at `target`'s side? */
export function canPlaceBeside(doc, from, target) {
    const src = imageAt(doc, from);
    const tgt = imageAt(doc, target);
    if (!src || !tgt || from === target) return false;
    if (!tgt.row) return true;
    const sameRow = src.row?.pos === tgt.row.pos;
    return sameRow || tgt.row.node.childCount < MAX_ROW;
}

/** Put the image at `from` to the `side` ('left' | 'right') of the image at
 *  `target`: into the target's row, or into a new row the two share. Shares
 *  are reset so the row's images have the same height; `aspectAt(pos)` gives
 *  the aspect ratio of the image at a position of the current document. */
export function placeBeside(state, from, target, side, aspectAt = () => 1) {
    const { doc, schema } = state;
    if (!canPlaceBeside(doc, from, target)) return null;
    const src = imageAt(doc, from);
    const tgt = imageAt(doc, target);
    const sameRow = !!src.row && src.row.pos === tgt.row?.pos;

    const members = [];
    if (tgt.row) tgt.row.node.forEach((node, offset) => members.push({ node, pos: tgt.row.pos + 1 + offset }));
    else members.push({ node: tgt.node, pos: target });
    if (sameRow) members.splice(members.findIndex(m => m.pos === from), 1);
    const at = members.findIndex(m => m.pos === target) + (side === 'right' ? 1 : 0);
    members.splice(at, 0, { node: src.node, pos: from });
    if (sameRow && members.every((m, i) => m.pos === tgt.row.pos + 1 + i)) return null;

    const shares = evenShares(members.map(m => aspectAt(m.pos)));
    const row = schema.nodes[IMAGE_ROW].create(
        tgt.row?.node.attrs ?? null,
        members.map((m, i) => withAttrs(m.node, { share: shares[i] })),
    );
    const region = tgt.row ?? { pos: target, node: tgt.node };
    const tr = state.tr;
    if (!sameRow) tr.delete(from, from + src.node.nodeSize);
    const start = tr.mapping.map(region.pos, 1);
    const end = tr.mapping.map(region.pos + region.node.nodeSize, -1);
    tr.replaceWith(start, end, row);
    const moved = start + 1 + at;
    const steps = tr.steps.length;
    normalizeImageRows(tr);
    return selectMoved(tr, moved, steps);
}

/** Move the image at `from` onto a line of its own at `pos` (a position
 *  between blocks, as noteBlockDropTarget gives). */
export function placeOnLine(state, from, pos) {
    const src = imageAt(state.doc, from);
    if (!src) return null;
    if (!src.row && (pos === from || pos === from + src.node.nodeSize)) return null;
    const tr = state.tr.delete(from, from + src.node.nodeSize);
    const at = tr.mapping.map(pos);
    tr.insert(at, withAttrs(src.node, { share: null }));
    const steps = tr.steps.length;
    normalizeImageRows(tr);
    return selectMoved(tr, at, steps);
}

/** Take the image at `pos` out of its row, onto the line after the row. */
export function takeOutOfRow(state, pos) {
    const img = imageAt(state.doc, pos);
    return img?.row ? placeOnLine(state, pos, img.row.pos + img.row.node.nodeSize) : null;
}

/** Swap the image at `pos` with its neighbour in the row (-1 left, 1 right). */
export function moveInRow(state, pos, direction) {
    const img = imageAt(state.doc, pos);
    if (!img?.row) return null;
    const { index, node, pos: rowPos } = img.row;
    const to = index + direction;
    if (to < 0 || to >= node.childCount) return null;
    const kids = children(node);
    [kids[index], kids[to]] = [kids[to], kids[index]];
    const tr = state.tr.replaceWith(rowPos, rowPos + node.nodeSize, node.copy(Fragment.from(kids)));
    return tr.setSelection(NodeSelection.create(tr.doc, rowPos + 1 + to));
}

/** Set the shares of the images in the row at `rowPos`. */
export function setRowShares(state, rowPos, shares) {
    const row = state.doc.nodeAt(rowPos);
    if (row?.type.name !== IMAGE_ROW) return null;
    const selected = state.selection instanceof NodeSelection ? state.selection.from : null;
    const tr = state.tr;
    row.forEach((child, offset, i) => {
        const share = shares[i] == null ? null : round(shares[i]);
        if (child.attrs.share !== share) tr.setNodeMarkup(rowPos + 1 + offset, null, { ...child.attrs, share });
    });
    if (!tr.docChanged) return null;
    if (selected != null && tr.doc.nodeAt(selected)?.type.name === IMAGE) tr.setSelection(NodeSelection.create(tr.doc, selected));
    return tr;
}

/** Change attributes of the image at `pos`, keeping it selected. */
export function setImageAttrs(state, pos, attrs) {
    const img = imageAt(state.doc, pos);
    if (!img || Object.entries(attrs).every(([key, value]) => img.node.attrs[key] === value)) return null;
    const tr = state.tr.setNodeMarkup(pos, null, { ...img.node.attrs, ...attrs });
    return tr.setSelection(NodeSelection.create(tr.doc, pos));
}

/** The image the image at `pos` can join with "Place beside the image
 *  above": the block right before it is an image, or a row with room. */
export function imageAbove(doc, pos) {
    const img = imageAt(doc, pos);
    if (!img || img.row) return null;
    const before = doc.resolve(pos).nodeBefore;
    if (before?.type.name === IMAGE) return pos - before.nodeSize;
    if (before?.type.name === IMAGE_ROW && before.childCount < MAX_ROW) return pos - 2;
    return null;
}
