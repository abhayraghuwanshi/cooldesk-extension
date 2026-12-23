import { useMemo, useState } from 'react';
import { FinderEmpty, FinderGroup, FinderHeader, FinderIcon, FinderList, FinderRow } from './FinderParts';
import { serversForProjects, splitWorkspace, useProjectCommands } from './finderData';

// One workspace: what's running from its projects, its saved commands, its
// links, its projects and any other apps — one list, grouped. Nothing runs or
// opens until a row is picked (click or Enter).

const hostOf = (url) => {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
};
const shortPath = (p) => (p || '').replace(/^\/Users\/[^/]+/, '~').replace(/^[A-Z]:\\Users\\[^\\]+/i, '~');

export function FinderWorkspace({ workspace, dot, servers, onOpenItem, onOpenProject, onRunCommand, onOpenServer, onReveal }) {
    const [filter, setFilter] = useState('');
    const { links, projects, apps } = useMemo(() => splitWorkspace(workspace), [workspace]);
    const commands = useProjectCommands(projects);
    const running = useMemo(() => serversForProjects(servers, projects), [servers, projects]);

    const q = filter.trim().toLowerCase();
    const match = (...parts) => !q || parts.some(p => (p || '').toLowerCase().includes(q));
    const fRunning = running.filter(s => match(String(s.port), s.label, s.project));
    const fCommands = commands.filter(c => match(c.label, c.run, c.project));
    const fLinks = links.filter(l => match(l.title, l.url));
    const fProjects = projects.filter(p => match(p.name, p.path));
    const fApps = apps.filter(a => match(a.name, a.path));
    const nothing = !fRunning.length && !fCommands.length && !fLinks.length && !fProjects.length && !fApps.length;

    const meta = [
        running.length ? `${running.length} running` : null,
        `${links.length + projects.length + apps.length} items`,
    ].filter(Boolean).join(' · ');

    return (
        <section className="fv-screen" aria-label={workspace.name}>
            <FinderHeader title={workspace.name || 'Untitled'} dot={dot} meta={meta} filter={filter} onFilter={setFilter} filterLabel="Search" />
            <FinderList label={workspace.name}>
                {fRunning.length > 0 && (
                    <FinderGroup title="Running">
                        {fRunning.map(s => (
                            <FinderRow
                                key={`p${s.port}`}
                                icon={<FinderIcon letter="⇄" mono />}
                                label={`:${s.port}  ${s.label}`}
                                mono
                                meta={s.project}
                                live
                                onActivate={() => onOpenServer(s)}
                                title={`Open http://localhost:${s.port}`}
                            />
                        ))}
                    </FinderGroup>
                )}
                {fCommands.length > 0 && (
                    <FinderGroup title="Commands">
                        {fCommands.map(c => (
                            <FinderRow
                                key={c.key}
                                icon={<FinderIcon letter="▶" mono />}
                                label={c.run}
                                mono
                                meta={c.label !== c.run ? `${c.label} · ${c.project}` : c.project}
                                onActivate={() => onRunCommand(c)}
                                title={`Run in a shell, in ${c.cwd || c.project}`}
                            />
                        ))}
                    </FinderGroup>
                )}
                {fLinks.length > 0 && (
                    <FinderGroup title="Links">
                        {fLinks.map((l, i) => (
                            <FinderRow
                                key={`${l.url}-${i}`}
                                icon={<FinderIcon src={l.favicon} letter={hostOf(l.url)} />}
                                label={l.title || hostOf(l.url)}
                                meta={hostOf(l.url)}
                                onActivate={() => onOpenItem({ kind: 'url', ...l })}
                            />
                        ))}
                    </FinderGroup>
                )}
                {fProjects.length > 0 && (
                    <FinderGroup title="Spaces">
                        {fProjects.map(p => (
                            <FinderRow
                                key={p.path}
                                icon={<FinderIcon letter="{}" mono />}
                                label={p.name}
                                meta={shortPath(p.path)}
                                live={running.some(s => s.project === p.name)}
                                onActivate={() => onOpenProject(p)}
                                onContextMenu={onReveal ? (e) => { e.preventDefault(); onReveal(p.path); } : undefined}
                                title={`${p.editor ? 'Open in editor' : 'Open folder'} · right-click: show in Finder`}
                            />
                        ))}
                    </FinderGroup>
                )}
                {fApps.length > 0 && (
                    <FinderGroup title="Apps & files">
                        {fApps.map((a, i) => (
                            <FinderRow
                                key={`${a.path}-${i}`}
                                icon={<FinderIcon letter={a.name} />}
                                label={a.name || a.path}
                                meta={a.appType === 'file' ? shortPath(a.path) : null}
                                onActivate={() => onOpenItem({ kind: 'app', ...a })}
                            />
                        ))}
                    </FinderGroup>
                )}
                {nothing && <FinderEmpty>{q ? `Nothing in ${workspace.name} matches “${filter}”.` : 'This workspace is empty.'}</FinderEmpty>}
            </FinderList>
        </section>
    );
}
