import { useEffect, useMemo, useState } from 'react';
import { clipFileUrl, fullClipText, useClipboardHistory, useClipboardStatus } from '../clipboard/useClipboardHistory';
import { FinderEmpty, FinderGroup, FinderHeader, FinderList } from './FinderParts';

// Clipboard history: the list on the left (pinned first), the picked clip in
// full on the right with Copy and Pin. Same data and commands as the
// Clipboard page; history recording itself is switched on in Settings.

const KIND_LABEL = { text: 'Text', code: 'Code', link: 'Link', color: 'Color', image: 'Image', files: 'Files' };
const MONO = new Set(['code', 'link', 'color']);

function ago(ms) {
    const s = Math.max(0, (Date.now() - (ms || 0)) / 1000);
    if (s < 60) return 'now';
    if (s < 3600) return `${Math.round(s / 60)}m`;
    if (s < 86400) return `${Math.round(s / 3600)}h`;
    return `${Math.round(s / 86400)}d`;
}
function firstLine(clip) {
    if (clip.kind === 'image') return `Image ${clip.width || '?'}×${clip.height || '?'}`;
    if (clip.kind === 'files') return (clip.files || []).map(f => f.split(/[/\\]/).pop()).join(', ') || 'Files';
    return (clip.text || '').trim().split('\n')[0].slice(0, 160) || '(empty)';
}

function ClipRow({ clip, selected, onPick }) {
    return (
        <div role="listitem" className="fv-row-wrap">
            <button type="button" className={`fv-row fv-row--two${selected ? ' is-selected' : ''}`} onClick={() => onPick(clip.id)} aria-pressed={selected}>
                <span className={`fv-row-label${MONO.has(clip.kind) ? ' is-mono' : ''}`}>{firstLine(clip)}</span>
                <span className="fv-row-meta">{[KIND_LABEL[clip.kind] || 'Text', clip.source, ago(clip.added)].filter(Boolean).join(' · ')}</span>
            </button>
        </div>
    );
}

function ClipPreview({ clip }) {
    const [text, setText] = useState(null);
    const [src, setSrc] = useState(null);
    useEffect(() => {
        let live = true;
        setText(clip.long ? null : clip.text);
        setSrc(null);
        if (clip.long) fullClipText(clip.id).then(t => live && setText(t)).catch(() => live && setText(clip.text));
        if (clip.kind === 'image' && clip.path) clipFileUrl(clip.path).then(u => live && setSrc(u)).catch(() => { });
        return () => { live = false; };
    }, [clip]);

    if (clip.kind === 'image') return src ? <img className="fv-clip-img" src={src} alt="Copied image" /> : null;
    if (clip.kind === 'color') {
        const c = (clip.text || '').trim();
        return <div className="fv-clip-color"><span style={{ background: c }} /><code>{c}</code></div>;
    }
    if (clip.kind === 'files') return <ul className="fv-clip-files">{(clip.files || []).map(f => <li key={f}>{f}</li>)}</ul>;
    return <pre className={`fv-clip-text${clip.kind === 'code' ? ' is-code' : ''}`}>{text ?? '…'}</pre>;
}

export function FinderClipboard() {
    const { status, setEnabled } = useClipboardStatus();
    const history = useClipboardHistory({ active: !!status?.enabled });
    const [filter, setFilter] = useState('');
    const [selId, setSelId] = useState(null);
    const [copied, setCopied] = useState(false);

    const q = filter.trim().toLowerCase();
    const clips = useMemo(() => history.items
        .filter(c => !q || `${c.text || ''} ${(c.files || []).join(' ')} ${c.source || ''}`.toLowerCase().includes(q))
        .sort((a, b) => (b.pinned - a.pinned) || (b.added - a.added)), [history.items, q]);
    const sel = clips.find(c => c.id === selId) || clips[0] || null;
    const pinned = clips.filter(c => c.pinned);
    const recent = clips.filter(c => !c.pinned);

    useEffect(() => { setCopied(false); }, [sel?.id]);

    if (status && !status.enabled) {
        return (
            <section className="fv-screen" aria-label="Clipboard">
                <FinderHeader title="Clipboard" />
                <FinderEmpty>
                    Clipboard history is off.{' '}
                    <button type="button" className="fv-link" onClick={() => setEnabled(true)}>Turn it on</button>
                </FinderEmpty>
            </section>
        );
    }

    const copy = async () => {
        if (!sel) return;
        try { await history.copy(sel.id); setCopied(true); } catch { /* logged in the hook */ }
    };

    return (
        <section className="fv-screen fv-split" aria-label="Clipboard">
            <div className="fv-split-list">
                <FinderHeader title="Clipboard" meta={status?.paused ? 'Paused' : null} filter={filter} onFilter={setFilter} filterLabel="Search" />
                <FinderList label="Clipboard history">
                    {pinned.length > 0 && (
                        <FinderGroup title="Pinned">
                            {pinned.map(c => <ClipRow key={c.id} clip={c} selected={sel?.id === c.id} onPick={setSelId} />)}
                        </FinderGroup>
                    )}
                    {recent.length > 0 && (
                        <FinderGroup title="Recent">
                            {recent.map(c => <ClipRow key={c.id} clip={c} selected={sel?.id === c.id} onPick={setSelId} />)}
                        </FinderGroup>
                    )}
                    {clips.length === 0 && <FinderEmpty>{q ? `Nothing copied matches “${filter}”.` : 'Nothing copied yet.'}</FinderEmpty>}
                </FinderList>
            </div>
            <div className="fv-split-detail">
                {sel && (
                    <>
                        <div className="fv-detail-meta">
                            {[KIND_LABEL[sel.kind] || 'Text', sel.source && `from ${sel.source}`, ago(sel.added) === 'now' ? 'just now' : `${ago(sel.added)} ago`].filter(Boolean).join(' · ')}
                        </div>
                        <ClipPreview clip={sel} />
                        <div className="fv-detail-actions">
                            <button type="button" className="fv-link" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
                            <button type="button" className="fv-link" onClick={() => history.pin(sel.id, !sel.pinned)}>{sel.pinned ? 'Unpin' : 'Pin'}</button>
                        </div>
                    </>
                )}
            </div>
        </section>
    );
}
