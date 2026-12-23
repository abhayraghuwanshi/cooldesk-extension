import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CardStyleContext, readStyles, styleSheet, writeStyles } from './cardStyles';

function applyFrame(frame, styles) {
    const css = styleSheet(styles, frame);
    if (frame.hasAttribute('sandbox')) {
        frame.contentWindow?.postMessage({ type: 'cooldesk:card-css', css }, '*');
        return;
    }
    const doc = frame.contentDocument;
    if (!doc?.head) return;
    let sheet = doc.head.querySelector('style[data-card-styles]');
    if (!sheet && css) {
        sheet = doc.createElement('style');
        sheet.dataset.cardStyles = '';
        doc.head.append(sheet);
    }
    if (sheet) sheet.textContent = css;
}

export function CardStyleProvider({ layout, children }) {
    const [styles, setStyles] = useState(null);
    const [error, setError] = useState('');
    const state = useRef(null);
    useEffect(() => {
        let disposed = false;
        readStyles(layout).then(value => {
            if (disposed) return;
            state.current = value;
            setStyles(value);
        }).catch(() => setError('Could not load card styles. Reopen this tab to retry.'));
        return () => { disposed = true; };
    }, [layout]);

    useLayoutEffect(() => {
        if (!styles) return;
        const load = e => {
            if (e.target.matches?.('[data-style-card] iframe.wgb-frame')) applyFrame(e.target, styles);
        };
        document.querySelectorAll('[data-style-card] iframe.wgb-frame').forEach(frame => applyFrame(frame, styles));
        document.addEventListener('load', load, true);
        return () => document.removeEventListener('load', load, true);
    }, [styles]);

    function save(id, rules = []) {
        if (!state.current) return;
        const next = id == null ? {} : { ...state.current, [id]: rules };
        state.current = next;
        setStyles(next);
        writeStyles(layout, id, rules).catch(() => setError('Could not save styles. Changes may be lost on reload.'));
    }

    return (
        <CardStyleContext.Provider value={{ styles, save, error }}>
            {styles && <style>{styleSheet(styles)}</style>}
            {children}
        </CardStyleContext.Provider>
    );
}
