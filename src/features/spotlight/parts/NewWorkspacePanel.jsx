import { faCheck, faFolder, faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { getFaviconUrl } from '../../../utils/helpers';

// /new-workspace — one form instead of a three-step wizard. The spotlight
// input is the name; this panel shows name ideas, then one list of things to
// add (suggested from what's open, plus anything searched), one tick per
// row. "Search for more" turns the input into the usual result picker
// (step 'folders'), whose rows attach the same way /agent's context chips do.
//
// Buttons use onMouseDown + preventDefault so the input keeps focus and
// typing the name never gets interrupted.

const keep = (fn) => (e) => { e.preventDefault(); fn(); };

function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function Summary({ urls, folders }) {
    const parts = [];
    if (urls.length) parts.push(plural(urls.length, 'link'));
    if (folders.length) parts.push(plural(folders.length, 'folder'));
    return <span className="spotlight-nw-summary">{parts.length ? parts.join(' and ') : 'Empty workspace'}</span>;
}

function ItemIcon({ item }) {
    if (item.kind === 'app') {
        return <span className="spotlight-nw-icon"><FontAwesomeIcon icon={faFolder} /></span>;
    }
    const src = item.favicon || getFaviconUrl(item.url, 16, null, true);
    return (
        <span className="spotlight-nw-icon">
            {src ? <img src={src} alt="" width="14" height="14" /> : (item.meta || '?').charAt(0).toUpperCase()}
        </span>
    );
}

export function NewWorkspacePanel({ newWorkspace, query = '', focusInput }) {
    const nw = newWorkspace;
    const refocus = (fn) => keep(() => { fn(); focusInput?.(); });

    if (nw.step === 'folders') {
        return (
            <div className="spotlight-ai-mode spotlight-agent-mode">
                <div className="spotlight-ai-header">
                    <FontAwesomeIcon icon={faMagnifyingGlass} style={{ color: '#4ADE80' }} />
                    <span>Add to “{nw.name || 'new workspace'}”</span>
                    <span style={{ flex: 1 }} />
                    <Summary urls={nw.urls} folders={nw.folders} />
                    <button type="button" className="spotlight-nw-link" onMouseDown={refocus(nw.closeSearch)}>Done</button>
                </div>
                <div className="spotlight-ai-messages">
                    <div className="spotlight-ai-hint">
                        Search below and click a folder, file, app or link to add it (or arrow to it and press Enter).
                        If nothing matches, pick “Ask the agent” to have AI find links. Enter on an empty box goes back.
                    </div>
                    {nw.aiLoading && (
                        <div className="spotlight-ai-hint">Asking AI for links (it may search the web — can take ~30s)… Esc to stop.</div>
                    )}
                    {!nw.aiLoading && nw.aiSuggestions.length > 0 && (
                        <div className="spotlight-ai-hint">
                            AI found {plural(nw.aiSuggestions.length, 'link')}: they're in the list below (badged AI) while the box is empty.
                        </div>
                    )}
                    {nw.aiError && !nw.aiLoading && (
                        <div className="spotlight-ai-hint" style={{ color: '#F87171' }}>{nw.aiError}</div>
                    )}
                </div>
            </div>
        );
    }

    const typed = query.trim();
    const existing = nw.findExisting(typed);
    const allOn = nw.candidates.length > 0 && nw.candidates.every(c => c.on);
    const canCreate = !!typed && !existing && !nw.creating;

    return (
        <div className="spotlight-ai-mode spotlight-agent-mode spotlight-nw">
            {nw.nameSuggestions.length > 0 && (
                <div className="spotlight-nw-names">
                    <span className="spotlight-nw-muted">Suggested</span>
                    {nw.nameSuggestions.map(s => (
                        <button
                            key={s.label}
                            type="button"
                            className={`spotlight-nw-name${typed.toLowerCase() === s.label.toLowerCase() ? ' is-on' : ''}`}
                            onMouseDown={refocus(() => nw.pickName(s.label))}
                        >
                            {s.label}
                            <span className="spotlight-nw-muted">{s.from}</span>
                        </button>
                    ))}
                </div>
            )}

            {existing && (
                <div className="spotlight-nw-taken" role="status">
                    <span>“{existing.name}” is already a workspace.</span>
                    <span style={{ flex: 1 }} />
                    <button type="button" className="spotlight-agent-apply" disabled={nw.creating}
                        onMouseDown={keep(() => nw.addToExisting(existing))}>
                        Add to “{existing.name}”
                    </button>
                    <button type="button" className="spotlight-agent-discard"
                        onMouseDown={refocus(() => nw.pickName(nw.freeName(typed)))}>
                        Use “{nw.freeName(typed)}”
                    </button>
                </div>
            )}

            <div className="spotlight-nw-head">
                <span>Add</span>
                {nw.candidates.length > 0 && (
                    <button type="button" className="spotlight-nw-link" onMouseDown={keep(() => nw.setAllCandidates(!allOn))}>
                        {allOn ? 'Clear all' : 'Select all'}
                    </button>
                )}
            </div>

            <div className="spotlight-nw-list" role="list" aria-label="Things to add">
                {nw.candidates.map(c => (
                    <button
                        key={c.key}
                        type="button"
                        role="listitem"
                        aria-pressed={c.on}
                        className={`spotlight-nw-row${c.on ? ' is-on' : ''}`}
                        title={c.url || c.path}
                        onMouseDown={keep(() => nw.toggleCandidate(c.key))}
                    >
                        <ItemIcon item={c} />
                        <span className="spotlight-nw-title">{c.kind === 'app' ? c.name : c.title}</span>
                        <span className="spotlight-nw-meta">{c.meta}</span>
                        <span className="spotlight-nw-tick" aria-hidden="true">
                            {c.on && <FontAwesomeIcon icon={faCheck} />}
                        </span>
                    </button>
                ))}
                {nw.candidates.length === 0 && (
                    <div className="spotlight-ai-hint">
                        {nw.loadingSuggestions
                            ? 'Looking at what you have open…'
                            : 'No tabs or spaces open to suggest. Search to add tabs, history, apps or folders, or create it empty.'}
                    </div>
                )}
                <div className="spotlight-nw-more">
                    {nw.hasMore && (
                        <button type="button" className="spotlight-nw-chip" onMouseDown={keep(nw.revealMore)}>
                            Show {nw.moreCount} more from history
                        </button>
                    )}
                    <button type="button" className="spotlight-nw-chip" onMouseDown={refocus(() => nw.openSearch(query))}>
                        <FontAwesomeIcon icon={faMagnifyingGlass} /> Search for more
                        <span className="spotlight-nw-kbd">/</span>
                    </button>
                </div>
            </div>

            <div className="spotlight-nw-foot">
                <Summary urls={nw.urls} folders={nw.folders} />
                {nw.plan?.hub && (
                    <label className="spotlight-nw-check">
                        <input
                            type="checkbox"
                            checked={nw.scaffoldChecked}
                            onChange={(e) => nw.setScaffoldChecked(e.target.checked)}
                        />
                        Set up <code>.cooldesk/</code>
                        {nw.plan.members.length > 0 && ` and link ${nw.plan.members.length + 1} spaces`}
                    </label>
                )}
                <span style={{ flex: 1 }} />
                <button
                    type="button"
                    className="spotlight-agent-apply spotlight-nw-create"
                    disabled={!canCreate}
                    title={!typed ? 'Type a name first' : existing ? 'That name is taken' : 'Create workspace (⌘↵)'}
                    onMouseDown={keep(() => { if (canCreate) nw.confirmCreate(typed); })}
                >
                    {nw.creating ? 'Creating…' : 'Create workspace'}
                    <span className="spotlight-nw-kbd">⌘↵</span>
                </button>
            </div>
        </div>
    );
}
