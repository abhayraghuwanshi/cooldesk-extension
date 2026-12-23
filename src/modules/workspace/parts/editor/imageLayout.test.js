// Run: node --test src/modules/workspace/parts/editor/imageLayout.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Schema } from '@tiptap/pm/model';
import { history, undo } from '@tiptap/pm/history';
import { EditorState, NodeSelection, Plugin } from '@tiptap/pm/state';
import {
    canPlaceBeside, evenShares, imageAbove, imageAt, moveInRow, normalizeImageRows,
    placeBeside, placeOnLine, setImageAttrs, setRowShares, takeOutOfRow,
} from './imageLayout.js';

const schema = new Schema({
    nodes: {
        doc: { content: 'block+' },
        paragraph: { group: 'block', content: 'text*' },
        text: {},
        image: { group: 'block', atom: true, attrs: { src: { default: null }, width: { default: null }, share: { default: null } } },
        imageRow: { group: 'block', content: 'image+' },
    },
});

const img = (src, attrs = {}) => schema.nodes.image.create({ src, ...attrs });
const row = (...images) => schema.nodes.imageRow.create(null, images);
const p = (text = '') => schema.nodes.paragraph.create(null, text ? schema.text(text) : null);
const stateOf = (...blocks) => EditorState.create({ schema, doc: schema.nodes.doc.create(null, blocks) });

// The document as a short string: p(text) img(src) [a b] for a row.
const shape = (doc) => {
    const out = [];
    doc.forEach(node => {
        if (node.type.name === 'paragraph') out.push(`p(${node.textContent})`);
        else if (node.type.name === 'image') out.push(node.attrs.src);
        else out.push(`[${node.content.content.map(c => c.attrs.src).join(' ')}]`);
    });
    return out.join(' ');
};
// Position of the image with this src.
const at = (doc, src) => {
    let found = null;
    doc.descendants((node, pos) => {
        if (node.attrs?.src === src) found = pos;
        return found == null;
    });
    return found;
};
const apply = (state, tr) => {
    assert.ok(tr, 'expected a change');
    return state.apply(tr);
};
const selectedSrc = (state) => state.selection instanceof NodeSelection ? state.selection.node.attrs.src : null;

test('even shares follow aspect ratios, so a row has one height', () => {
    assert.deepEqual(evenShares([1, 1]), [1, 1]);
    assert.deepEqual(evenShares([2, 1]), [1.333, 0.667]);
    assert.deepEqual(evenShares([NaN, 0]), [1, 1]);
});

test('dropping an image beside another makes a row, in the side it was dropped', () => {
    let state = stateOf(p('top'), img('a'), p('mid'), img('b'), p());
    const aspects = { [at(state.doc, 'a')]: 2, [at(state.doc, 'b')]: 1 };
    state = apply(state, placeBeside(state, at(state.doc, 'b'), at(state.doc, 'a'), 'left', pos => aspects[pos]));
    assert.equal(shape(state.doc), 'p(top) [b a] p(mid) p()');
    assert.equal(selectedSrc(state), 'b');
    const [b, a] = state.doc.child(1).content.content;
    assert.deepEqual([b.attrs.share, a.attrs.share], [0.667, 1.333]);
});

test('an image joins an existing row next to the image it was dropped on', () => {
    let state = stateOf(row(img('a'), img('b')), img('c'), p());
    state = apply(state, placeBeside(state, at(state.doc, 'c'), at(state.doc, 'a'), 'right'));
    assert.equal(shape(state.doc), '[a c b] p()');
});

test('moving within a row reorders it; dropping in place changes nothing', () => {
    let state = stateOf(row(img('a'), img('b'), img('c')), p());
    assert.equal(placeBeside(state, at(state.doc, 'a'), at(state.doc, 'b'), 'left'), null);
    state = apply(state, placeBeside(state, at(state.doc, 'a'), at(state.doc, 'c'), 'right'));
    assert.equal(shape(state.doc), '[b c a] p()');
});

test('leaving a row of two turns the other image back into a plain image', () => {
    let state = stateOf(row(img('a', { width: 40 }), img('b')), img('c'), p());
    state = apply(state, placeBeside(state, at(state.doc, 'b'), at(state.doc, 'c'), 'right'));
    assert.equal(shape(state.doc), 'a [c b] p()');
    const a = state.doc.child(0);
    assert.equal(a.attrs.share, null);
    assert.equal(a.attrs.width, 40, 'keeps the width it had on its own line');
});

test('a row holds at most four images', () => {
    const state = stateOf(row(img('a'), img('b'), img('c'), img('d')), img('e'), p());
    assert.equal(canPlaceBeside(state.doc, at(state.doc, 'e'), at(state.doc, 'a')), false);
    assert.equal(placeBeside(state, at(state.doc, 'e'), at(state.doc, 'a'), 'left'), null);
    assert.equal(canPlaceBeside(state.doc, at(state.doc, 'b'), at(state.doc, 'a')), true, 'reordering a full row is fine');
});

test('dropping on a line moves the image there and out of its row', () => {
    let state = stateOf(p('one'), row(img('a'), img('b')), p('two'), p());
    const before = state.doc.child(0).nodeSize; // between "one" and the row
    state = apply(state, placeOnLine(state, at(state.doc, 'b'), before));
    assert.equal(shape(state.doc), 'p(one) b a p(two) p()');
    assert.equal(selectedSrc(state), 'b');

    const end = state.doc.content.size - state.doc.lastChild.nodeSize;
    state = apply(state, placeOnLine(state, at(state.doc, 'b'), end));
    assert.equal(shape(state.doc), 'p(one) a p(two) b p()');
});

test('dropping a lone image right where it is changes nothing', () => {
    const state = stateOf(p('x'), img('a'), p());
    const pos = at(state.doc, 'a');
    assert.equal(placeOnLine(state, pos, pos), null);
    assert.equal(placeOnLine(state, pos, pos + 1), null);
});

test('take out puts the image after its row', () => {
    let state = stateOf(row(img('a'), img('b'), img('c')), p());
    state = apply(state, takeOutOfRow(state, at(state.doc, 'b')));
    assert.equal(shape(state.doc), '[a c] b p()');
    assert.equal(takeOutOfRow(state, at(state.doc, 'b')), null, 'already out');
});

test('move left and right swap neighbours in a row and keep the image selected', () => {
    let state = stateOf(row(img('a'), img('b'), img('c')), p());
    state = apply(state, moveInRow(state, at(state.doc, 'c'), -1));
    assert.equal(shape(state.doc), '[a c b] p()');
    assert.equal(selectedSrc(state), 'c');
    assert.equal(moveInRow(state, at(state.doc, 'a'), -1), null);
});

test('row shares and image attributes update in place', () => {
    let state = stateOf(row(img('a'), img('b')), img('c'), p());
    state = apply(state, setRowShares(state, 0, [1.5, 0.5]));
    assert.deepEqual(state.doc.child(0).content.content.map(c => c.attrs.share), [1.5, 0.5]);
    assert.equal(setRowShares(state, 0, [1.5, 0.5]), null);
    state = apply(state, setImageAttrs(state, at(state.doc, 'c'), { width: 50 }));
    assert.equal(state.doc.child(1).attrs.width, 50);
    assert.equal(selectedSrc(state), 'c');
});

test('the image above: a plain image or a row with room, right before it', () => {
    const state = stateOf(img('a'), img('b'), p('x'), img('c'), row(img('d'), img('e')), img('f'), p());
    assert.equal(imageAbove(state.doc, at(state.doc, 'b')), at(state.doc, 'a'));
    assert.equal(imageAbove(state.doc, at(state.doc, 'c')), null);
    assert.equal(imageAbove(state.doc, at(state.doc, 'f')), at(state.doc, 'e'));
    assert.equal(imageAbove(state.doc, at(state.doc, 'd')), null, 'already in a row');
});

test('a row left with one image unwraps; an image in a row knows its row', () => {
    const state = stateOf(row(img('a')), p());
    const tr = state.tr;
    assert.equal(normalizeImageRows(tr), true);
    assert.equal(shape(tr.doc), 'a p()');
    const two = stateOf(p(), row(img('a'), img('b')));
    const info = imageAt(two.doc, at(two.doc, 'b'));
    assert.equal(info.row.index, 1);
    assert.equal(imageAt(two.doc, 0), null);
});

test('one undo puts back a whole move, including the row it broke up', () => {
    // As in the editor: history, and rows normalized after every change.
    const rows = new Plugin({
        appendTransaction: (trs, _old, state) => {
            const tr = state.tr;
            return trs.some(t => t.docChanged) && normalizeImageRows(tr) ? tr : null;
        },
    });
    const doc = schema.nodes.doc.create(null, [row(img('a'), img('b')), p('x'), img('c'), p()]);
    let state = EditorState.create({ schema, doc, plugins: [history(), rows] });
    // A plain delete that leaves a row of one: the plugin unwraps it.
    state = state.apply(state.tr.delete(at(state.doc, 'b'), at(state.doc, 'b') + 1));
    assert.equal(shape(state.doc), 'a p(x) c p()');
    undo(state, tr => { state = state.apply(tr); });
    assert.equal(shape(state.doc), '[a b] p(x) c p()');

    state = apply(state, placeBeside(state, at(state.doc, 'a'), at(state.doc, 'c'), 'left'));
    assert.equal(shape(state.doc), 'b p(x) [a c] p()');
    assert.equal(undo(state, tr => { state = state.apply(tr); }), true);
    assert.equal(shape(state.doc), '[a b] p(x) c p()');
});
