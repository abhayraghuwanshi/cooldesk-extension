import assert from 'node:assert/strict';
import { test } from 'node:test';
import { elementPath, styleSheet, targetKey, validPath, whole } from './cardStyles.js';

// Fixture IDs contain only simple ASCII letters.
globalThis.CSS = { escape: value => value };
const frame = { closest: selector => selector === '[data-style-card="clock"]' };
const card = { ...whole, values: { background: '#010203', alpha: 50, color: '#ffeeaa', radius: 10 } };
const time = { ...whole, frame: true, path: '#time', values: { color: '#112233', size: 56 } };

test('keep card material outside the widget and apply element text last', () => {
    const styles = { clock: [time, card] };
    const host = styleSheet(styles);
    assert.match(host, /background:#01020380!important/);
    assert.match(host, /border-radius:10px/);
    assert.doesNotMatch(host, /#time/);
    const widget = styleSheet(styles, frame);
    assert.match(widget, /#time.*font-size:56px/);
    assert.ok(widget.indexOf('#ffeeaa') < widget.indexOf('#112233'));
    assert.doesNotMatch(widget, /background|border-radius/);
});

test('isolate cards, nested tiles and frame targets', () => {
    assert.equal(styleSheet({ other: [card] }, frame), '');
    assert.equal(styleSheet({ clock: [{ ...time, tile: 'other' }] }, frame), '');
    assert.notEqual(targetKey(time), targetKey({ ...time, frame: false }));
    assert.notEqual(targetKey(time), targetKey({ ...time, tile: 'clock' }));
});

test('restrict selectors and values to supported style fields', () => {
    assert.equal(validPath('main:nth-of-type(1) > span:nth-of-type(2)'), true);
    assert.equal(validPath('body, .template-tools'), false);
    assert.equal(styleSheet({ clock: [{ ...time, path: '#time, body' }] }, frame), '');
    assert.equal(styleSheet({ clock: [{ ...whole, values: { color: 'red', radius: -1, background: 'url(x)' } }] }), '');
});

test('anchor descendants to a unique ID and distinguish siblings', () => {
    const root = { querySelectorAll: () => [{}] };
    const parent = { id: 'clock', parentElement: root };
    const el = { id: '', localName: 'span', parentElement: parent, previousElementSibling: { localName: 'span' } };
    assert.equal(elementPath(el, root), '#clock > span:nth-of-type(2)');
});
