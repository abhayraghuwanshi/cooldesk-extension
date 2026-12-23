import { createContext } from 'react';

export const CardStyleContext = createContext(null);
export const whole = { tile: '', frame: false, path: '', label: 'Whole card' };
export const targetKey = t => JSON.stringify([t.tile, t.frame, t.path]);
export const cardSelector = id => '[data-style-card="' + CSS.escape(id) + '"]';
const tileSelector = id => '[data-style-tile="' + CSS.escape(id) + '"]';

// One record per card. Keep presentation separate from the widget data that
// embedded scripts can read, and never store the page's text or HTML.
let database;
function openStyles() {
    if (!database) database = new Promise((resolve, reject) => {
        const request = indexedDB.open('cooldesk-newtab-styles', 1);
        request.onupgradeneeded = () => {
            const store = request.result.createObjectStore('cards', { keyPath: ['layout', 'id'] });
            store.createIndex('layout', 'layout');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    return database;
}

export async function readStyles(layout) {
    const db = await openStyles();
    const request = db.transaction('cards').objectStore('cards').index('layout').getAll(layout);
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(Object.fromEntries(request.result.map(row => [row.id, row.rules])));
        request.onerror = () => reject(request.error);
    });
}

export async function writeStyles(layout, id, rules) {
    const db = await openStyles();
    const tx = db.transaction('cards', 'readwrite');
    const store = tx.objectStore('cards');
    if (id == null) {
        const request = store.index('layout').getAllKeys(layout);
        request.onsuccess = () => request.result.forEach(key => store.delete(key));
    } else if (rules.length) store.put({ layout, id, rules });
    else store.delete([layout, id]);
    return new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
    });
}

// Only generated paths and typed values reach a style sheet. In particular,
// sandboxed frames never supply raw CSS or selectors for the parent document.
export const validPath = path => typeof path === 'string' && path.length <= 2048 &&
    path.split(' > ').every(s => /^[a-z][a-z0-9-]*:nth-of-type\([1-9]\d*\)$/.test(s) || /^#[\w-]+$/.test(s));

export function elementPath(element, root) {
    const steps = [];
    for (let el = element; el && el !== root; el = el.parentElement) {
        if (/^[\w-]+$/.test(el.id) && root.querySelectorAll('#' + CSS.escape(el.id)).length === 1 && /^[a-zA-Z_]/.test(el.id)) {
            steps.unshift('#' + el.id);
            break;
        }
        let n = 1;
        for (let sibling = el.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
            if (sibling.localName === el.localName) n++;
        }
        steps.unshift(el.localName.toLowerCase() + ':nth-of-type(' + n + ')');
    }
    return steps.join(' > ');
}

const hex = value => /^#[\da-f]{6}$/i.test(value);
const within = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function cssFor(selector, v, textOnly = false) {
    const text = [];
    const box = [];
    if (hex(v.color)) text.push('color:' + v.color, '-webkit-text-fill-color:' + v.color);
    if (within(v.size, 8, 160)) text.push('font-size:' + v.size + 'px');
    if (within(v.weight, 100, 900)) text.push('font-weight:' + v.weight);
    if (hex(v.background)) {
        const alpha = within(v.alpha, 0, 100) ? Math.round(255 * v.alpha / 100) : 255;
        box.push('background:' + v.background + alpha.toString(16).padStart(2, '0'));
    }
    if (within(v.radius, 0, 120)) box.push('border-radius:' + v.radius + 'px');
    if (hex(v.border)) box.push('border:1px solid ' + v.border);
    const rule = (s, props) => props.length ? s + '{' + props.join('!important;') + '!important}' : '';
    return (textOnly ? '' : rule(selector, box)) + rule(selector + ', ' + selector + ' :where(*)', text);
}

export function styleSheet(styles, frame = null) {
    let css = '';
    for (const [id, rules] of Object.entries(styles)) {
        if (frame && !frame.closest(cardSelector(id))) continue;
        // Broad rules go first, regardless of which swatch was edited last.
        const depth = rule => (rule.tile ? 1 : 0) + (rule.path ? rule.path.split(' > ').length : 0);
        for (const { tile, path, frame: inside, values } of [...rules].sort((a, b) => depth(a) - depth(b))) {
            if (path && !validPath(path)) continue;
            const scope = cardSelector(id) + (tile ? ' ' + tileSelector(tile) : '');
            if (!frame && inside) continue;
            if (frame && tile && !frame.closest(tileSelector(tile))) continue;
            if (frame && !inside && path) continue;
            const root = frame ? 'html body' : '.template-theme ' + scope;
            const suffix = path ? (path.startsWith('#') ? ' ' : ' > ') + path : '';
            css += cssFor(root + suffix, values, frame && !inside);
        }
    }
    return css;
}
