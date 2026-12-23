import { useEffect, useMemo, useRef, useState } from 'react';
import { FEED_TABS, OVERVIEW_PARTS, getVibe, isBoardLayout, isStageLayout } from './overviewLayouts';
import { LOOKS } from './boardSkins';
import { setLook, useLookChoice } from './looks';
import { LayoutBrowser, LayoutPreview } from './LayoutPicker';
import { ALL_OPTIONS, layoutOption } from './layoutOptions';
import { useQuickSettings } from './useQuickSettings';
import { NEW_TAB_HOSTS } from '../../services/syncConfig';
import { FEATURED_WALLPAPERS, moreWallpapers } from '../../shared/data/wallpapers';
import { THEME_PRESETS, applyTheme, currentTheme } from '../../shared/data/themePresets';
import { fontFamilies, fontSizes, getCurrentFontFamily, setAndSaveFontFamily } from '../../utils/fontUtils';
import ExportData from '../../shared/components/ExportData';
import { useT } from '../../shared/i18n';
import { LanguageSelect } from '../../shared/i18n/LanguageSelect';
import { getWebSuggestEnabled, setWebSuggestEnabled } from '../../shared/searchEngines';

// Everything about the new tab, in one panel behind the bottom-right
// Customize button — three tabs, no other windows:
//   Layout    pick a layout (the full browser: groups, search, shuffle) and
//             what's shown on it
//   Look      wallpaper or gradient, brightness, rotation, font, text size
//   Settings  the extension's few real settings: tab grouping, session
//             tracking, desktop sync, export/import, updates
// Everything applies instantly. The desktop app keeps its own Settings window
// (it has many more settings); this panel is the extension's only one.

const TABS = ['layout', 'look', 'settings'];
const TAB_KEY = 'cooldesk-customize-tab';

const ALL_WALLPAPERS = [...FEATURED_WALLPAPERS, ...moreWallpapers()];

function Check({ checked, onChange, children, disabled }) {
    return (
        <label className={`cz-check ${disabled ? 'is-disabled' : ''}`}>
            <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
            <span className="cz-box" aria-hidden="true" />
            <span className="cz-text">{children}</span>
        </label>
    );
}

function Switch({ checked, onChange, label }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            className={`cz-switch ${checked ? 'on' : ''}`}
            onClick={() => onChange(!checked)}
        />
    );
}

function Row({ title, hint, children }) {
    return (
        <div className="cz-row">
            <div className="cz-row-text">
                <div className="cz-row-title">{title}</div>
                {hint && <div className="cz-row-hint">{hint}</div>}
            </div>
            {children}
        </div>
    );
}

// Thumbnail strips scroll sideways; let a plain vertical wheel do that too.
const wheelSideways = (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
};

// The first tile always restores the layout's native appearance.
function LookTile({ look, on, onPick }) {
    const skin = look.skin ?? (look.key === 'auto' || look.key === 'none' ? null : look.key);
    return (
        <button
            type="button"
            role="radio"
            aria-checked={on}
            className={`cz-look ${on ? 'on' : ''}`}
            onClick={onPick}
            title={look.label}
        >
            <b
                className={`cz-look-swatch ${skin ? 'skin-' + skin : ''}`}
                data-skin={skin || undefined}
                aria-hidden="true"
            >
                {look.preview ? <LayoutPreview {...look.preview} /> : <strong>Aa</strong>}
            </b>
            <small className="cz-look-name">{look.label}</small>
        </button>
    );
}

function LookStrip({ layout, onLayoutChange, clearBackground, hasBackground }) {
    const t = useT();
    const choice = useLookChoice(layout);
    const stripRef = useRef(null);
    // Keep the chosen tile in view (a surprise can land past the edge).
    useEffect(() => {
        const strip = stripRef.current;
        const on = strip?.querySelector('.cz-look.on');
        if (!strip || !on) return;
        const left = on.offsetLeft - strip.offsetLeft;
        if (left < strip.scrollLeft || left + on.offsetWidth > strip.scrollLeft + strip.clientWidth) {
            strip.scrollTo({ left: left - strip.clientWidth / 2 + on.offsetWidth / 2, behavior: 'smooth' });
        }
    }, [layout, choice]);
    const vibe = getVibe(layout);
    const own = vibe?.skin;
    const ownLook = own && LOOKS.find(l => l.key === own);
    const surprise = () => {
        const pool = ALL_OPTIONS.filter(o => o.key !== layout);
        const next = pool[Math.floor(Math.random() * pool.length)];
        if (!next) return;
        setLook(next.key, LOOKS[Math.floor(Math.random() * LOOKS.length)].key);
        onLayoutChange(next.key);
        clearBackground();
    };
    const pick = key => {
        setLook(layout, key);
        clearBackground();
    };
    const original = { key: 'auto', label: t('cz.lookOriginal'), skin: own, preview: layoutOption(layout) };
    const firsts = ownLook ? [original, { key: 'none', label: t('cz.lookPlain') }] : [original];
    // With no look of its own, 'none' and 'auto' are the same thing.
    const current = !ownLook && choice === 'none' ? 'auto' : choice;
    return (
        <div className="cz-looks-wrap">
            <div className="cz-looks-head">
                <div className="cz-heading">{t('cz.look')}</div>
                {(hasBackground || current !== 'auto') && (
                    <button type="button" className="cz-link cz-restore" onClick={() => pick('auto')}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M3 4v6h6M3 10a9 9 0 1 1 2 8" />
                        </svg>
                        {t('cz.restoreOriginal')}
                    </button>
                )}
                <button type="button" className="cz-link cz-surprise" onClick={surprise}>✦ {t('cz.surprise')}</button>
            </div>
            <div className="cz-looks" ref={stripRef} role="radiogroup" aria-label={t('cz.look')} onWheel={wheelSideways}>
                {[...firsts, ...LOOKS].map(l => (
                    <LookTile key={l.key} look={l} on={current === l.key && !(l.key === 'auto' && hasBackground)} onPick={() => pick(l.key)} />
                ))}
            </div>
        </div>
    );
}

function LayoutTab({ layout, onLayoutChange, visible, onVisibleChange, onCustomizeCards, closePanel }) {
    const t = useT();
    const current = layoutOption(layout);
    const isBoard = isBoardLayout(layout);
    const isColumns = !isBoard && !isStageLayout(layout);
    const hiddenTabs = visible.hiddenFeedTabs || [];
    const setPart = (key, on) => onVisibleChange({ ...visible, [key]: on });
    const setFeedTab = (key, on) => {
        const next = on ? hiddenTabs.filter(k => k !== key) : [...hiddenTabs, key];
        if (next.length >= FEED_TABS.length) return; // keep at least one tab
        onVisibleChange({ ...visible, hiddenFeedTabs: next });
    };

    return (
        <>
            <LayoutBrowser
                layout={layout}
                onChange={onLayoutChange}
                visible={visible}
                customizeAction={onCustomizeCards ? (
                    <button
                        type="button"
                        className="lb-icon-btn lb-customize"
                        onClick={() => { closePanel(); onCustomizeCards(); }}
                        title={t('cz.customizeCards')}
                        aria-label={t('cz.customizeCards')}
                    >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M7 7h4v4H7zM13 7h4v4h-4zM7 13h4v4H7zM13 13h4v4h-4z" />
                        </svg>
                        Edit
                    </button>
                ) : null}
            />
            <div className="cz-current">
                <span className="cz-current-name">{current.label}</span>
                <span className="cz-current-hint">{current.hint}</span>
            </div>
            {isColumns && (
                <div className="cz-show">
                    <div className="cz-heading">{t('cz.show')}</div>
                    <div className="cz-checks">
                        {OVERVIEW_PARTS.map(p => (
                            <Check key={p.key} checked={!!visible[p.key]} onChange={on => setPart(p.key, on)}>{t(`part.${p.key}`)}</Check>
                        ))}
                        <Check checked={visible.favorites !== false} disabled={!visible.feed} onChange={on => setPart('favorites', on)}>{t('cz.favorites')}</Check>
                    </div>
                    {visible.feed && (
                        <div className="cz-chips" role="group" aria-label={t('cz.feedTabs')}>
                            {FEED_TABS.map(ft => {
                                const on = !hiddenTabs.includes(ft.key);
                                return (
                                    <button
                                        key={ft.key}
                                        type="button"
                                        className={`cz-chip ${on ? 'on' : ''}`}
                                        aria-pressed={on}
                                        disabled={on && hiddenTabs.length === FEED_TABS.length - 1}
                                        onClick={() => setFeedTab(ft.key, !on)}
                                    >
                                        {t(`feed.${ft.key}`)}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
        </>
    );
}

function LookTab({ clearBackground, layout, onLayoutChange, wallpaper, onWallpaperChange, fontSize, onFontSizeChange }) {
    const t = useT();
    const [theme, setTheme] = useState(currentTheme);
    const [font, setFont] = useState(getCurrentFontFamily);
    const [urlOpen, setUrlOpen] = useState(false);
    const [url, setUrl] = useState('');
    const urlOk = /^https?:\/\/\S+$/i.test(url.trim());

    useEffect(() => {
        const sync = () => setTheme(currentTheme());
        window.addEventListener('cooldesk-theme-changed', sync);
        return () => window.removeEventListener('cooldesk-theme-changed', sync);
    }, []);

    const fontGroups = useMemo(() => {
        const by = {};
        fontFamilies.forEach(f => { (by[f.category] ||= []).push(f); });
        return Object.entries(by);
    }, []);

    const backgroundHeading = (mode) => (
        <div className="cz-looks-head">
            <div className="cz-heading">{t(`cz.${mode}`)}</div>
            {wallpaper.background === mode && (
                <button type="button" className="cz-link cz-background-off" onClick={clearBackground}>
                    {t('cz.turnOff')}
                </button>
            )}
        </div>
    );
    const pickWallpaper = (wallUrl) => onWallpaperChange({ enabled: true, url: wallUrl, background: 'wallpaper' });
    const pickTheme = (id) => {
        if (wallpaper.background === 'gradient' && theme === id) return clearBackground();
        applyTheme(id);
        setTheme(id);
        onWallpaperChange({ enabled: false, background: 'gradient' });
    };
    const submitUrl = (e) => {
        e.preventDefault();
        if (!urlOk) return;
        pickWallpaper(url.trim());
        setUrl('');
        setUrlOpen(false);
    };

    return (
        <>
            <LookStrip layout={layout} onLayoutChange={onLayoutChange} clearBackground={clearBackground} hasBackground={wallpaper.background !== 'template'} />

            {backgroundHeading('wallpaper')}
            <div className="cz-strip" role="listbox" aria-label={t('cz.wallpapers')} onWheel={wheelSideways}>
                <button
                    type="button"
                    className={`cz-tile cz-add ${urlOpen ? 'on' : ''}`}
                    onClick={() => setUrlOpen(o => !o)}
                    title={t('cz.imageFromUrl')}
                    aria-label={t('cz.imageFromUrl')}
                >
                    +
                </button>
                {ALL_WALLPAPERS.map(w => (
                    <button
                        key={w.id}
                        type="button"
                        role="option"
                        aria-selected={wallpaper.enabled && wallpaper.url === w.url}
                        className={`cz-tile ${wallpaper.enabled && wallpaper.url === w.url ? 'on' : ''}`}
                        style={{ backgroundImage: `url("${w.thumbnail}")` }}
                        title={w.name}
                        onClick={() => wallpaper.enabled && wallpaper.url === w.url ? clearBackground() : pickWallpaper(w.url)}
                    />
                ))}
            </div>
            {urlOpen && (
                <form className="cz-url" onSubmit={submitUrl}>
                    <input
                        autoFocus
                        value={url}
                        onChange={e => setUrl(e.target.value)}
                        placeholder={t('cz.pasteImageUrl')}
                        aria-label={t('cz.imageUrl')}
                        spellCheck={false}
                    />
                    <button type="submit" className="cz-btn" disabled={!urlOk}>{t('cz.use')}</button>
                </form>
            )}

            {backgroundHeading('gradient')}
            <div className="cz-strip" role="listbox" aria-label={t('cz.gradientThemes')} onWheel={wheelSideways}>
                {THEME_PRESETS.map(th => (
                    <button
                        key={th.id}
                        type="button"
                        role="option"
                        aria-selected={wallpaper.background === 'gradient' && theme === th.id}
                        className={`cz-tile cz-swatch ${wallpaper.background === 'gradient' && theme === th.id ? 'on' : ''}`}
                        style={{ background: th.preview }}
                        title={th.name}
                        onClick={() => pickTheme(th.id)}
                    />
                ))}
            </div>

            {wallpaper.enabled && (
                <>
                    <label className="cz-range">
                        <span className="cz-range-label">{t('cz.brightness')}</span>
                        <input
                            type="range"
                            min="0.1"
                            max="1"
                            step="0.05"
                            value={wallpaper.opacity}
                            onChange={e => onWallpaperChange({ opacity: parseFloat(e.target.value) })}
                        />
                        <span className="cz-range-value">{Math.round(wallpaper.opacity * 100)}%</span>
                    </label>
                    <Check checked={wallpaper.autoRotate} onChange={on => onWallpaperChange({ autoRotate: on })}>
                        {t('cz.rotateWallpaper')}
                    </Check>
                </>
            )}

            <div className="cz-heading">{t('cz.text')}</div>
            <div className="cz-text-row">
                <select
                    className="cz-select"
                    value={font}
                    onChange={e => { setFont(e.target.value); setAndSaveFontFamily(e.target.value); }}
                    aria-label={t('cz.font')}
                >
                    {fontGroups.map(([cat, list]) => (
                        <optgroup key={cat} label={cat}>
                            {list.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                        </optgroup>
                    ))}
                </select>
                <div className="cz-seg" role="radiogroup" aria-label={t('cz.textSize')}>
                    {fontSizes.map(s => (
                        <button
                            key={s.id}
                            type="button"
                            role="radio"
                            aria-checked={fontSize === s.id}
                            className={fontSize === s.id ? 'on' : ''}
                            title={s.name}
                            style={{ fontSize: s.size }}
                            onClick={() => onFontSizeChange(s.id)}
                        >
                            A
                        </button>
                    ))}
                </div>
            </div>
        </>
    );
}

function SettingsTab({ onStartTour, closePanel }) {
    const t = useT();
    const s = useQuickSettings();
    const [webSuggest, setWebSuggest] = useState(getWebSuggestEnabled);
    const syncHint = !s.hostSync
        ? t('cz.off')
        : s.hostAvailable === null ? t('cz.checking')
            : s.hostAvailable ? t('cz.connected') : t('cz.notFound');
    return (
        <>
            <Row title={t('cz.language')} hint={t('cz.languageHint')}>
                <LanguageSelect className="cz-select cz-lang" />
            </Row>
            <Row title={t('cz.webSuggest')} hint={t('cz.webSuggestHint')}>
                <Switch checked={webSuggest} onChange={v => { setWebSuggest(v); setWebSuggestEnabled(v); }} label={t('cz.webSuggest')} />
            </Row>
            <Row title={t('cz.autoGroup')} hint={t('cz.autoGroupHint')}>
                <Switch checked={s.autoGroup} onChange={s.setAutoGroup} label={t('cz.autoGroup')} />
            </Row>
            <Row title={t('cz.sessionTracking')} hint={t('cz.sessionTrackingHint')}>
                <Switch checked={s.sessionTracking} onChange={s.setSessionTracking} label={t('cz.sessionTracking')} />
            </Row>
            <Row
                title={t('cz.desktopSync')}
                hint={(
                    <>
                        <i className={`cz-dot ${!s.hostSync ? '' : s.hostAvailable ? 'ok' : s.hostAvailable === false ? 'bad' : 'wait'}`} />
                        {syncHint}
                        {s.hostSync && s.hostAvailable === false && (
                            <button type="button" className="cz-link" onClick={s.retryHost}>{t('cz.retry')}</button>
                        )}
                    </>
                )}
            >
                <Switch checked={s.hostSync} onChange={s.setHostSync} label={t('cz.desktopSync')} />
            </Row>
            {s.hostSync && !window.__TAURI_INTERNALS__ && (
                <Row title="Connect New Tab to">
                    <select className="cz-select" aria-label="Connect New Tab to" value={s.hostApp}
                        onChange={event => void s.setHostApp(event.target.value)}>
                        {Object.entries(NEW_TAB_HOSTS).map(([id, host]) => (
                            <option key={id} value={id}>{host.label}</option>
                        ))}
                    </select>
                </Row>
            )}
            <Row
                title={t('cz.version', { v: s.version || '' })}
                hint={s.update ? t('cz.updateAvailable', { v: s.update.latest }) : t('cz.autoUpdateHint')}
            >
                {s.update
                    ? <button type="button" className="cz-btn cz-accent" onClick={s.installUpdate}>{t('cz.install')}</button>
                    : <Switch checked={s.autoUpdate} onChange={s.setAutoUpdate} label={t('cz.autoUpdate')} />}
            </Row>
            <div className="cz-data">
                <ExportData compact />
            </div>
            {onStartTour && (
                <button type="button" className="cz-link cz-tour" onClick={() => { closePanel(); onStartTour(); }}>
                    {t('cz.replayTour')}
                </button>
            )}
        </>
    );
}

export function CustomizeMenu({
    layout,
    onLayoutChange,
    visible,
    onVisibleChange,
    onCustomizeCards,
    onStartTour,
    wallpaper,
    onWallpaperChange,
    fontSize,
    onFontSizeChange,
}) {
    const clearBackground = () => onWallpaperChange({ enabled: false, background: 'template' });
    const applyLayout = next => {
        setLook(next, 'auto');
        clearBackground();
        onLayoutChange(next);
    };
    const t = useT();
    const [open, setOpen] = useState(false);
    const [tab, setTab] = useState(() => {
        try { return TABS.includes(localStorage.getItem(TAB_KEY)) ? localStorage.getItem(TAB_KEY) : 'layout'; } catch { return 'layout'; }
    });
    const rootRef = useRef(null);

    const pickTab = (key) => {
        setTab(key);
        try { localStorage.setItem(TAB_KEY, key); } catch { /* won't persist */ }
    };

    useEffect(() => {
        if (!open) return;
        const dismiss = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
        window.addEventListener('mousedown', dismiss);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('mousedown', dismiss);
            window.removeEventListener('keydown', onKey);
        };
    }, [open]);

    const close = () => setOpen(false);

    return (
        <div className="cz" ref={rootRef}>
            {open && (
                <div className="cz-panel" role="dialog" aria-label={t('cz.customizePage')}>
                    <div className="cz-tabs" role="tablist">
                        {TABS.map(key => (
                            <button
                                key={key}
                                type="button"
                                role="tab"
                                aria-selected={tab === key}
                                className={`cz-tab ${tab === key ? 'on' : ''}`}
                                onClick={() => pickTab(key)}
                            >
                                {t(`cz.tab.${key}`)}
                            </button>
                        ))}
                    </div>
                    <div className="cz-body">
                        {tab === 'layout' && (
                            <LayoutTab
                                layout={layout}
                                onLayoutChange={applyLayout}
                                visible={visible}
                                onVisibleChange={onVisibleChange}
                                onCustomizeCards={onCustomizeCards}
                                closePanel={close}
                            />
                        )}
                        {tab === 'look' && (
                            <LookTab
                                clearBackground={clearBackground}
                                layout={layout}
                                onLayoutChange={onLayoutChange}
                                wallpaper={wallpaper}
                                onWallpaperChange={onWallpaperChange}
                                fontSize={fontSize}
                                onFontSizeChange={onFontSizeChange}
                            />
                        )}
                        {tab === 'settings' && <SettingsTab onStartTour={onStartTour} closePanel={close} />}
                    </div>
                </div>
            )}

            <button
                type="button"
                className={`cz-trigger ${open ? 'on' : ''}`}
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                aria-label={t('cz.customizePage')}
                title={t('cz.customizePage')}
            >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 3v2.5M12 18.5V21M4.22 4.22l1.77 1.77M17.01 17.01l1.77 1.77M3 12h2.5M18.5 12H21M4.22 19.78l1.77-1.77M17.01 6.99l1.77-1.77" />
                    <circle cx="12" cy="12" r="3.5" />
                </svg>
                <span>{t('cz.customize')}</span>
            </button>
        </div>
    );
}
