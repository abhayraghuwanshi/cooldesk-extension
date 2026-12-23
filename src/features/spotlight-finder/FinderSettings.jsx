import { useEffect, useState } from 'react';
import { SIDECAR_HTTP } from '../../shared/config/sidecar.js';
import { availableEngines, getEngineKey, getWebSuggestEnabled, setEngineKey, setWebSuggestEnabled } from '../../shared/searchEngines';
import { shortcutFromEvent } from '../../shared/shortcutKeys';
import { useClipboardStatus } from '../clipboard/useClipboardHistory';
import { FinderHeader } from './FinderParts';

// The spotlight's own settings: the things that change how it behaves, in the
// same quiet rows as every other screen. Each row is a label + hint on the
// left and one control on the right. Saved the same way the main Settings
// window saves them, so the two always agree.

function Switch({ on, onChange, label, disabled }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={!!on}
            aria-label={label}
            disabled={disabled}
            className={`fv-switch${on ? ' is-on' : ''}`}
            onClick={() => onChange(!on)}
        >
            <span className="fv-switch-knob" />
        </button>
    );
}

function Row({ label, hint, children }) {
    return (
        <div className="fv-set-row">
            <div className="fv-set-text">
                <div className="fv-set-label">{label}</div>
                {hint && <div className="fv-set-hint">{hint}</div>}
            </div>
            <div className="fv-set-control">{children}</div>
        </div>
    );
}

function Keycaps({ value }) {
    return (
        <span className="fv-keycaps">
            {value.split('+').map(k => <kbd key={k}>{k === 'Cmd' ? '⌘' : k === 'Alt' ? '⌥' : k === 'Shift' ? '⇧' : k === 'Ctrl' ? '⌃' : k}</kbd>)}
        </span>
    );
}

function HotkeyRow() {
    const [shortcut, setShortcut] = useState('Alt+K');
    const [recording, setRecording] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        window.electronAPI?.getSettings?.()
            .then(s => { const v = s?.spotlightShortcut; if (typeof v === 'string' && v.trim()) setShortcut(v.trim()); })
            .catch(() => { });
    }, []);

    useEffect(() => {
        if (!recording) return undefined;
        const onKey = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') { setRecording(false); return; }
            const next = shortcutFromEvent(e);
            if (!next) return; // only modifiers so far
            setRecording(false);
            try {
                const result = await window.electronAPI?.setSettings?.({ spotlightShortcut: next });
                if (result?.ok === false) {
                    setError(result.error || 'That shortcut couldn’t be used.');
                    if (result.spotlightShortcut) setShortcut(result.spotlightShortcut);
                } else {
                    setShortcut(result?.spotlightShortcut || next);
                    setError('');
                }
            } catch (err) {
                setError(err?.message || 'That shortcut couldn’t be saved.');
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [recording]);

    return (
        <Row label="Open Spotlight" hint={error || (recording ? 'Press the new keys… (Esc to cancel)' : 'Works from any app.')}>
            {recording ? <span className="fv-recording">Recording…</span> : <Keycaps value={shortcut} />}
            <button type="button" className="fv-link" onClick={() => setRecording(r => !r)}>{recording ? 'Cancel' : 'Change'}</button>
        </Row>
    );
}

export function FinderSettings({ onOpenAllSettings }) {
    const [engine, setEngine] = useState(getEngineKey);
    const [suggest, setSuggest] = useState(getWebSuggestEnabled);
    const { status: clip, setEnabled: setClipEnabled, setPaused: setClipPaused } = useClipboardStatus();
    const [copied, setCopied] = useState(false);
    const mcpUrl = `${SIDECAR_HTTP}/mcp`;

    const copyMcp = async () => {
        try { await navigator.clipboard.writeText(mcpUrl); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
    };

    return (
        <section className="fv-screen" aria-label="Settings">
            <FinderHeader title="Settings" />
            <div className="fv-set">
                <h3 className="fv-set-head">Shortcut</h3>
                <HotkeyRow />

                <h3 className="fv-set-head">Search</h3>
                <Row label="Search engine" hint="Used for “Search the web” and suggestions.">
                    <label className="fv-select">
                        <span className="fv-sr">Search engine</span>
                        <select value={engine} onChange={(e) => { setEngine(e.target.value); setEngineKey(e.target.value); }}>
                            {availableEngines().map(en => <option key={en.key} value={en.key}>{en.label}</option>)}
                        </select>
                    </label>
                </Row>
                <Row label="Suggestions while typing" hint="What you type is sent to the search engine.">
                    <Switch label="Suggestions while typing" on={suggest} onChange={(v) => { setSuggest(v); setWebSuggestEnabled(v); }} />
                </Row>

                <h3 className="fv-set-head">Clipboard</h3>
                <Row label="Keep clipboard history" hint="Stays on this Mac. Passwords and keys are skipped.">
                    <Switch label="Keep clipboard history" on={!!clip?.enabled} disabled={!clip} onChange={(v) => setClipEnabled(v).catch(() => { })} />
                </Row>
                <Row label="Pause recording" hint="Stop saving new copies for now.">
                    <Switch label="Pause recording" on={!!clip?.paused} disabled={!clip?.enabled} onChange={(v) => setClipPaused(v).catch(() => { })} />
                </Row>

                <h3 className="fv-set-head">Connections</h3>
                <Row label="AI apps can read CoolDesk" hint="MCP address for apps like Claude Code. Read-only: they can look, never change.">
                    <code className="fv-code">{mcpUrl}</code>
                    <button type="button" className="fv-link" onClick={copyMcp}>{copied ? 'Copied' : 'Copy'}</button>
                </Row>

                {onOpenAllSettings && (
                    <button type="button" className="fv-link fv-set-more" onClick={onOpenAllSettings}>All CoolDesk settings…</button>
                )}
            </div>
        </section>
    );
}
