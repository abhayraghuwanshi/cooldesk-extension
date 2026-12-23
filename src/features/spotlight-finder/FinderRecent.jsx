import { getFaviconUrl } from '../../utils/helpers';
import { FinderEmpty, FinderGroup, FinderHeader, FinderIcon, FinderList, FinderRow } from './FinderParts';

// "Recent": what the regular spotlight shows when it opens — running apps,
// open tabs, shells — drawn as the Finder view's rows. Same items and the same
// opener (`onSelect`) as the spotlight's chips. `onClose` is the chips' ×:
// it closes a tab or quits a running app and keeps the spotlight open.

const hostOf = (url) => {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
};

function itemIcon(it) {
    if (it.type === 'app') return <FinderIcon src={it.icon && it.icon.length > 50 ? it.icon : null} letter={it.name || it.title} />;
    return <FinderIcon src={it.favicon || (it.url ? getFaviconUrl(it.url, 16, null, true) : null)} letter={hostOf(it.url) || it.title} />;
}

function closeButton(onClose, item, what) {
    if (!onClose) return null;
    return (
        <button
            type="button"
            className="fv-row-action is-close"
            onClick={(e) => onClose(item, e)}
            title={`Close ${what}`}
            aria-label={`Close ${what}`}
        >
            ×
        </button>
    );
}

export function FinderRecent({ title = 'Recent', pins = [], apps = [], tabs = [], shells = [], onSelect, onClose, appDetail, emptyText }) {
    const nothing = !pins.length && !apps.length && !tabs.length && !shells.length;
    return (
        <section className="fv-screen" aria-label="Recent">
            <FinderHeader title={title} />
            <FinderList label={title}>
                {pins.length > 0 && (
                    <FinderGroup title="Pinned">
                        {pins.map((p, i) => (
                            <FinderRow
                                key={`pin-${p.url || p.path || p.name}-${i}`}
                                icon={itemIcon(p)}
                                label={p.title || p.name || hostOf(p.url)}
                                meta={p.type === 'app' ? null : hostOf(p.url)}
                                onActivate={() => onSelect(p)}
                            />
                        ))}
                    </FinderGroup>
                )}
                {apps.length > 0 && (
                    <FinderGroup title="Apps">
                        {apps.map((a, i) => (
                            <FinderRow
                                key={`app-${a.path || a.name}-${i}`}
                                icon={itemIcon(a)}
                                label={a.name || a.title}
                                meta={appDetail?.(a) || null}
                                live={!!a.isRunning}
                                onActivate={() => onSelect(a)}
                                trailing={a.isRunning ? closeButton(onClose, a, a.name || a.title || 'app') : null}
                            />
                        ))}
                    </FinderGroup>
                )}
                {tabs.length > 0 && (
                    <FinderGroup title="Tabs">
                        {tabs.map((t, i) => (
                            <FinderRow
                                key={`tab-${t.id ?? t.url}-${i}`}
                                icon={itemIcon(t)}
                                label={t.title || hostOf(t.url) || 'Tab'}
                                meta={hostOf(t.url)}
                                onActivate={() => onSelect(t)}
                                trailing={closeButton(onClose, t, 'tab')}
                            />
                        ))}
                    </FinderGroup>
                )}
                {shells.length > 0 && (
                    <FinderGroup title="Shells">
                        {shells.map(sh => (
                            <FinderRow
                                key={sh.id}
                                icon={<FinderIcon letter="›_" mono />}
                                label={sh.title}
                                live={sh.running}
                                onActivate={() => onSelect(sh)}
                            />
                        ))}
                    </FinderGroup>
                )}
                {nothing && <FinderEmpty>{emptyText || 'Nothing open yet. Type to search apps, files and the web.'}</FinderEmpty>}
            </FinderList>
        </section>
    );
}
