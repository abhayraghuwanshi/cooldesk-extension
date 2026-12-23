// The Finder view's sidebar: places, plain text, one highlighted. Workspaces
// in the middle, the dev tools below them. Pure presentation — the spotlight
// owns which section is open and what picking one does.

import { placeSection, wsDot, wsSection } from './finderData';

const TOOLS = [
    { id: 'shell', label: 'Shell' },
    { id: 'servers', label: 'Servers' },
    { id: 'notes', label: 'Notes' },
    { id: 'clipboard', label: 'Clipboard' },
];

function Item({ active, onClick, dot, children }) {
    return (
        <button
            type="button"
            className={`fv-side-item${active ? ' is-on' : ''}`}
            aria-current={active ? 'page' : undefined}
            onClick={onClick}
        >
            {dot && <span className="fv-side-dot" style={{ background: dot }} />}
            <span className="fv-side-label">{children}</span>
        </button>
    );
}

export function FinderSidebar({ section, workspaces, places = [], onSelect, onCreateSample, onNewWorkspace, showClipboard = true }) {
    const tools = showClipboard ? TOOLS : TOOLS.filter(t => t.id !== 'clipboard');
    return (
        <nav className="fv-side" aria-label="Places">
            <Item active={section === 'recent'} onClick={() => onSelect('recent')}>Recent</Item>
            <Item active={section === 'pinned'} onClick={() => onSelect('pinned')}>Pinned</Item>

            {(workspaces.length > 0 || onCreateSample || onNewWorkspace) && (
                <div className="fv-side-head fv-side-head--action">
                    <span>Workspaces</span>
                    {onNewWorkspace && (
                        <button type="button" className="fv-side-plus" onClick={onNewWorkspace} aria-label="New workspace" title="New workspace">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                        </button>
                    )}
                </div>
            )}
            {workspaces.length === 0 && onCreateSample && (
                <button type="button" className="fv-side-item fv-side-add" onClick={onCreateSample}>
                    <span className="fv-side-label">+ Create a sample</span>
                </button>
            )}
            {workspaces.map((ws, i) => (
                <Item
                    key={ws.id}
                    active={section === wsSection(ws.id)}
                    dot={wsDot(ws, i)}
                    onClick={() => onSelect(wsSection(ws.id))}
                >
                    {ws.name || 'Untitled'}
                </Item>
            ))}

            <div className="fv-side-head">Tools</div>
            {tools.map(t => (
                <Item key={t.id} active={section === t.id} onClick={() => onSelect(t.id)}>{t.label}</Item>
            ))}

            {places.length > 0 && <div className="fv-side-head">Places</div>}
            {places.map(p => (
                <Item key={p.path} active={section === placeSection(p.path)} onClick={() => onSelect(placeSection(p.path))}>
                    {p.name}
                </Item>
            ))}

            <div className="fv-side-spacer" />
            <Item active={section === 'settings'} onClick={() => onSelect('settings')}>Settings</Item>
        </nav>
    );
}
