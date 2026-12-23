import { useEffect, useMemo, useState } from 'react';
import { fallbackTint, loadIconInfo } from '../../../utils/iconTint.js';
import { readableTint } from '../../../utils/readableColor.js';
import { chromeFaviconUrl, faviconSources } from '../../../utils/faviconSources.js';

// Icon sources and their order: see faviconSources.js.

// The icon box shared by suite tiles and favorites: walks faviconSources()
// on error, and tints itself from the icon's own dominant colour — sampled
// from Chrome's same-origin `_favicon` cache, since the displayed source may
// be cross-origin and unreadable. Without the extension it stays neutral; the
// monogram fallback gets a stable per-host colour.
export function TileIcon({ item, label, children }) {
    const sources = useMemo(() => faviconSources(item), [item.url, item.favIconUrl]); // eslint-disable-line react-hooks/exhaustive-deps
    const [i, setI] = useState(0);
    const [info, setInfo] = useState({ tint: null, darkMono: false });
    const failed = i >= sources.length;
    const chromeSrc = chromeFaviconUrl(item.url);

    useEffect(() => { setI(0); }, [sources]);
    useEffect(() => {
        let alive = true;
        loadIconInfo(chromeSrc).then(x => { if (alive) setInfo(x); });
        return () => { alive = false; };
    }, [chromeSrc]);

    let host = '';
    try { host = new URL(item.url).hostname; } catch { /* keep '' */ }
    const tint = info.tint;
    // Every local dev server is "localhost" — colour its monogram by name instead.
    const local = !host || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(host);
    // The monogram is text on its own tinted tile, so it gets a contrast-checked
    // version of the tint (--tint-text); the tile background keeps the raw one.
    const fallback = failed ? fallbackTint((local ? label : host) || '?') : null;
    const style = fallback ? { '--tint': fallback, '--tint-text': readableTint(fallback) } : tint ? { '--tint': tint } : undefined;
    // Inversion is only known for the same-origin Chrome cache copy, so only
    // applied when that's the one on screen.
    const invert = !failed && info.darkMono && sources[i].src === chromeSrc;
    return (
        <div className="suite-tile-icon" style={style}>
            {failed
                ? <span className="suite-tile-fallback">{(label || host || '?').charAt(0).toUpperCase()}</span>
                : <img
                    src={sources[i].src}
                    alt=""
                    className={`suite-tile-img${invert ? ' is-inverted' : ''}`}
                    onError={() => setI(n => n + 1)}
                    onLoad={e => { if (e.currentTarget.naturalWidth < (sources[i].minWidth || 0)) setI(n => n + 1); }}
                />}
            {children}
        </div>
    );
}

