import { createPortal } from 'react-dom';
import { useContext, useEffect, useRef, useState } from 'react';
import { CardStyleContext, cardSelector, elementPath, targetKey, validPath, whole } from './cardStyles';

function describe(path) {
    const last = path.split(' > ').pop();
    return last.startsWith('#') ? last : last.replace(':nth-of-type(', ' ').replace(')', '');
}

// Hit test behind a shield so picking cannot follow links, drag a card,
// focus a form field or trigger a widget's own gestures.
function ElementPicker({ onPick, onCancel }) {
    const pending = useRef(null);
    const outline = useRef(null);
    useEffect(() => {
        const receive = event => {
            const request = pending.current;
            if (!request || event.source !== request.source || event.data?.type !== 'cooldesk:picked') return;
            const path = event.data.path;
            if (path === '' || validPath(path)) request.finish(path);
        };
        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
    }, []);

    function inspect(e, preview) {
        const { clientX: x, clientY: y } = e;
        const node = document.elementsFromPoint(x, y).find(el => el.closest('[data-style-card]'));
        if (preview) {
            const marker = outline.current;
            marker.hidden = !node;
            if (!node) return;
            const box = node.getBoundingClientRect();
            let { left, top, width, height } = box;
            if (node.matches('iframe.wgb-frame') && node.contentDocument) {
                const sx = width / node.clientWidth, sy = height / node.clientHeight;
                const hit = node.contentDocument.elementFromPoint((x - left) / sx, (y - top) / sy);
                if (hit) {
                    const rect = hit.getBoundingClientRect();
                    left += rect.left * sx;
                    top += rect.top * sy;
                    width = rect.width * sx;
                    height = rect.height * sy;
                }
            }
            Object.assign(marker.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
            return;
        }
        if (!node) return onCancel();
        const card = node.closest('[data-style-card]');
        const tile = node.closest('[data-style-tile]');
        const root = tile || card;
        const frame = node.matches('iframe.wgb-frame');
        const finish = path => {
            const widget = tile?.querySelector('iframe')?.title;
            const label = [widget, path && describe(path)].filter(Boolean).join(' · ') || whole.label;
            onPick(card.dataset.styleCard, { tile: tile?.dataset.styleTile || '', frame: frame && !!path, path, label });
        };
        if (!frame) return finish(elementPath(node, root));
        const rect = node.getBoundingClientRect();
        const fx = (x - rect.left) * node.clientWidth / rect.width;
        const fy = (y - rect.top) * node.clientHeight / rect.height;
        if (node.hasAttribute('sandbox')) {
            pending.current = { source: node.contentWindow, finish };
            node.contentWindow.postMessage({ type: 'cooldesk:pick', x: fx, y: fy }, '*');
            return;
        }
        const doc = node.contentDocument;
        const hit = doc?.elementFromPoint(fx, fy);
        finish(hit && doc.body.contains(hit) ? elementPath(hit, doc.body) : '');
    }
    return createPortal(
        <div className="style-shield" onPointerMove={e => inspect(e, true)} onClick={e => inspect(e, false)}>
            <i hidden ref={outline} />
            <span>Click an element to style it · Esc to cancel</span>
        </div>, document.body
    );
}

function ColorField({ label, value, fallback, onChange }) {
    return <div className="style-color">
        <input type="color" aria-label={label} value={value || fallback} onChange={e => onChange(e.target.value)} />
        <span>{label}</span>
        <input key={value || 'auto'} type="text" aria-label={label + ' hex'} placeholder="Auto" maxLength={7} pattern="#?[a-fA-F0-9]{6}"
            defaultValue={value || ''} spellCheck={false}
            onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}
            onBlur={e => {
                const hex = e.target.value.trim().replace(/^#/, '');
                if (!hex) onChange(undefined);
                else if (/^[a-f0-9]{6}$/i.test(hex)) onChange('#' + hex);
                else e.target.value = value || '';
            }} />
        {value && <button type="button" aria-label={'Reset ' + label} onClick={e => { e.preventDefault(); onChange(undefined); }}>×</button>}
    </div>;
}

export function StylePanel({ selected, onSelect, onClose }) {
    const { styles, save } = useContext(CardStyleContext);
    const [picked, setPicked] = useState(null);
    const [picking, setPicking] = useState(false);
    const [tiles, setTiles] = useState([]);
    const rules = styles?.[selected] || [];
    const target = picked?.id === selected ? picked.target : whole;
    const key = targetKey(target);
    const values = rules.find(r => targetKey(r) === key)?.values || {};
    const targets = new Map([whole, ...tiles, ...rules, target].map(t => [targetKey(t), t]));
    useEffect(() => {
        const root = document.querySelector(cardSelector(selected));
        setTiles(Array.from(root?.querySelectorAll('[data-style-tile]') || [], el => ({
            ...whole, tile: el.dataset.styleTile, label: el.querySelector('iframe')?.title || el.dataset.styleTile,
        })));
    }, [selected]);
    useEffect(() => {
        const escape = e => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            if (picking) setPicking(false);
            else onClose();
        };
        window.addEventListener('keydown', escape, true);
        return () => window.removeEventListener('keydown', escape, true);
    }, [picking, onClose]);

    function bound(e) {
        const { value, min, max } = e.target;
        return value === '' ? undefined : Math.min(+max, Math.max(+min, Math.round(+value)));
    }

    function update(patch) {
        const next = patch ? { ...values, ...patch } : {};
        for (const name of Object.keys(next)) if (next[name] == null) delete next[name];
        if (!next.background) delete next.alpha;
        if (Object.keys(next).length === Object.keys(values).length &&
            Object.keys(next).every(k => next[k] === values[k])) return;
        const remaining = rules.filter(r => targetKey(r) !== key);
        if (Object.keys(next).length) remaining.push({ ...target, values: next });
        save(selected, remaining);
    }
    if (picking) return <ElementPicker onCancel={() => setPicking(false)} onPick={(id, item) => {
        onSelect(id);
        setPicked({ id, target: item });
        setPicking(false);
    }} />;
    return <section className="style-panel" aria-label="Card style">
        <div className="style-row">
            <select aria-label="Style target" value={key} title={target.path || target.label}
                onChange={e => setPicked({ id: selected, target: targets.get(e.target.value) })}>
                {Array.from(targets, ([value, t]) => <option key={value} value={value}>{t.label}</option>)}
            </select>
            <button type="button" onClick={() => setPicking(true)}>Pick element</button>
            <button type="button" aria-label="Close style editor" onClick={onClose}>×</button>
        </div>
        <div className="style-row">
            <ColorField label="Text" value={values.color} fallback="#ffffff" onChange={color => update({ color })} />
            <ColorField label="Background" value={values.background} fallback="#20242e" onChange={background => update({ background })} />
            <ColorField label="Border" value={values.border} fallback="#888888" onChange={border => update({ border })} />
        </div>
        {values.background && <label>Fill opacity
            <input type="range" min="0" max="100" value={values.alpha ?? 100} onChange={e => update({ alpha: +e.target.value })} />
            {values.alpha ?? 100}%
        </label>}
        <div className="style-row">
            <label>Font size<input type="number" min="8" max="160" placeholder="Auto" value={values.size ?? ''}
                onBlur={e => update({ size: bound(e) })} onChange={e => update({ size: e.target.value ? +e.target.value : undefined })} /></label>
            <label>Weight<select value={values.weight || ''} onChange={e => update({ weight: +e.target.value || undefined })}>
                <option value="">Auto</option>
                {[100,200,300,400,500,600,700,800,900].map(n => <option key={n}>{n}</option>)}
            </select></label>
            <label>Radius<input type="number" min="0" max="120" placeholder="Auto" value={values.radius ?? ''}
                onBlur={e => update({ radius: bound(e) })} onChange={e => update({ radius: e.target.value ? +e.target.value : undefined })} /></label>
        </div>
        <div className="style-row">
            <button type="button" disabled={!Object.keys(values).length} onClick={() => update(null)}>Reset target</button>
            <button type="button" disabled={!rules.length} onClick={() => save(selected)}>Clear card styles</button>
        </div>
    </section>;
}
