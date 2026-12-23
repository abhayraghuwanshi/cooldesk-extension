import { createContext } from 'react';
import { cardLabel } from './overviewLayouts';

const names = {
    searchbar: 'Search bar', wordclock: 'Word clock', analog: 'Analog clock',
    binary: 'Binary clock', flip: 'Flip clock', skyarc: 'Sun path',
};

// A null editor keeps shared desktop views on their original layout.
export const TemplateContext = createContext(null);

export function templateParts(stage, visible) {
    if (!stage) return [
        ...(visible.widgets || visible.summary ? [{ id: 'left', label: 'Widget column' }] : []),
        ...(visible.feed ? [{ id: 'feed', label: 'Activity feed' }] : []),
    ];
    const parts = [];
    function visit(pieces, path) {
        pieces?.forEach((p, index) => {
            const id = path + '.' + index;
            if (p.kind === 'deco') return;
            const text = p.text ?? p.title;
            const label = text || (p.kind === 'widget' ? cardLabel({ type: 'widget', widgetId: p.id })
                : names[p.kind] || p.kind[0].toUpperCase() + p.kind.slice(1));
            parts.push({ id, label, text, type: p.kind });
            if (p.pieces) visit(p.pieces, id);
        });
    }
    for (const region of ['topLeft', 'topRight', 'left', 'center', 'bottom', 'bottomLeft', 'bottomRight']) {
        visit(stage[region], region);
    }
    return parts;
}
