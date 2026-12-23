import { useEffect, useState } from 'react';
import { stopLocalServer } from '../../shared/devServers';
import { FinderEmpty, FinderHeader, FinderIcon, FinderList, FinderRow } from './FinderParts';
import { projectNameOf } from './finderData';

// Every running dev server: port, what it is, its folder. Picking a row opens
// it in the browser; Stop shows on the focused/hovered row and asks once more
// before it kills anything.

export function FinderServers({ servers, error, refresh, onOpenServer }) {
    const [filter, setFilter] = useState('');
    const [confirmPort, setConfirmPort] = useState(null);
    const [stopping, setStopping] = useState(null);

    useEffect(() => {
        if (confirmPort == null) return undefined;
        const t = setTimeout(() => setConfirmPort(null), 4000);
        return () => clearTimeout(t);
    }, [confirmPort]);

    const stop = async (port) => {
        if (confirmPort !== port) { setConfirmPort(port); return; }
        setConfirmPort(null);
        setStopping(port);
        try { await stopLocalServer(port); } catch (e) { console.warn('[Finder] stop failed', e); }
        setStopping(null);
        refresh();
    };

    const q = filter.trim().toLowerCase();
    const shown = servers.filter(s => !q || `${s.port} ${s.label} ${s.dir}`.toLowerCase().includes(q));

    return (
        <section className="fv-screen" aria-label="Servers">
            <FinderHeader title="Servers" meta={servers.length ? `${servers.length} running` : null} filter={filter} onFilter={setFilter} filterLabel="Search" />
            <FinderList label="Servers">
                {shown.map(s => (
                    <FinderRow
                        key={s.port}
                        icon={<FinderIcon letter="⇄" mono />}
                        label={`:${s.port}  ${s.label}`}
                        mono
                        meta={s.dir ? projectNameOf(s.dir) : null}
                        live
                        onActivate={() => onOpenServer(s)}
                        title={`Open http://localhost:${s.port}`}
                        trailing={(
                            <button
                                type="button"
                                className={`fv-row-action${confirmPort === s.port ? ' is-confirm' : ''}`}
                                onClick={() => stop(s.port)}
                                disabled={stopping === s.port}
                            >
                                {stopping === s.port ? 'Stopping…' : confirmPort === s.port ? 'Stop it?' : 'Stop'}
                            </button>
                        )}
                    />
                ))}
                {shown.length === 0 && (
                    <FinderEmpty>
                        {error ? 'Can’t reach CoolDesk’s background service to list servers.'
                            : q ? `No server matches “${filter}”.` : 'No dev servers running.'}
                    </FinderEmpty>
                )}
            </FinderList>
        </section>
    );
}
