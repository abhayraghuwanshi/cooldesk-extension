import { faChevronDown, faDesktop, faGlobe, faPen, faPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { listWorkspaces, saveWorkspace, subscribeWorkspaceChanges } from '../../../db/unified-api';
import { openSpotlightEdit } from '../../../services/spotlightEdit';
import { workspaceActivityService } from '../../../services/workspaceActivityService';
import { AppMark } from '../../../shared/components/AppMark';
import { fileMarkKind } from '../../../shared/components/appMarks';
import { useCooldeskItems } from '../../../shared/hooks/useCooldeskItems.js';
import { useT } from '../../../shared/i18n';
import { useFavicon } from '../../../utils/faviconSources';
import { SectionHeader, SmallBtn } from '../SettingsUI';

const lastPart = (path) => String(path || '').split(/[\\/]/).filter(Boolean).pop() || '';
const hostOf = (url) => {
  try { return new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, ''); } catch { return url; }
};

function ItemIcon({ item }) {
  const favicon = useFavicon(item.url || '', item.favicon);
  if (item.url) return favicon.failed ? <FontAwesomeIcon icon={faGlobe} /> : <img alt="" {...favicon.props} />;
  if (item.appType === 'folder') return <AppMark kind="folder" size={18} />;
  if (item.appType === 'file') return <AppMark kind={fileMarkKind(item.path)} size={18} />;
  return item.icon ? <img src={item.icon} alt="" /> : <FontAwesomeIcon icon={faDesktop} />;
}

function WorkspaceRow({ workspace, open, onToggle, onError }) {
  const t = useT();
  // Its own items, then what its project folder adds (.cooldesk).
  const { cdLinks, cdFolders, cdFiles, cdProjects } = useCooldeskItems(workspace);
  const items = [
    ...(workspace.apps || []),
    ...cdProjects.filter(p => p.exists && p.path).map(p => ({ name: p.name, path: p.path, appType: 'folder' })),
    ...cdFolders,
    ...cdFiles,
    ...(workspace.urls || []).filter(u => u.status !== 'draft'),
    ...cdLinks,
  ];
  const name = workspace.name || t('db.untitled');
  const activate = (item) => Promise.resolve(workspaceActivityService.activate(item))
    .catch(e => onError(`Could not open ${item.title || item.name || item.url || item.path}. ${e?.message || e}`));

  return (
    <li className="st-ws">
      <div className="st-ws-head">
        <button type="button" className="st-ws-toggle" aria-expanded={open} onClick={onToggle}>
          <AppMark kind="workspace" size={24} />
          <span className="st-ws-name">{name}</span>
          <span className="st-ws-count">{t(items.length === 1 ? 'db.items1' : 'db.itemsN', { n: items.length })}</span>
          <FontAwesomeIcon icon={faChevronDown} className="st-ws-chevron" />
        </button>
        <button type="button" className="st-btn" aria-label={`Edit ${name}`} onClick={() => openSpotlightEdit(workspace)}>
          <FontAwesomeIcon icon={faPen} /> Edit
        </button>
      </div>
      {open && (items.length ? (
        <div className="st-ws-items">
          {items.map((item, i) => {
            const label = item.title || item.name || (item.url ? hostOf(item.url) : lastPart(item.path));
            return (
              <button key={`${item.url || item.path}-${i}`} type="button" title={item.url || item.path} onClick={() => activate(item)}>
                <span className="st-ws-icon" aria-hidden="true"><ItemIcon item={item} /></span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      ) : <p className="st-ws-empty">Nothing here yet. Choose Edit to add apps, folders, files and links.</p>)}
    </li>
  );
}

/** Settings' Home: every workspace, what's in it, and a way to add one. */
export function WorkspacesHome() {
  const [workspaces, setWorkspaces] = useState(null); // null: still loading
  const [openId, setOpenId] = useState(null);
  const [name, setName] = useState(null); // null: the form is closed
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    // Failures come back as a result, not a rejection (withErrorHandling).
    const result = await listWorkspaces();
    const list = Array.isArray(result) ? result : result?.data;
    if (result?.success === false || !Array.isArray(list)) {
      setError('Could not load your workspaces. Close and reopen Settings to try again.');
      setWorkspaces(current => current || []);
      return;
    }
    setWorkspaces(list);
  }, []);
  useEffect(() => {
    load();
    return subscribeWorkspaceChanges(load);
  }, [load]);

  const create = async (event) => {
    event.preventDefault();
    const wanted = name.trim();
    if (!wanted || saving) return;
    if (workspaces?.some(w => w.name?.trim().toLowerCase() === wanted.toLowerCase())) {
      setError(`You already have a workspace called “${wanted}”.`);
      return;
    }
    setSaving(true);
    setError('');
    const now = Date.now();
    const result = await saveWorkspace({
      id: `ws-${now}-${Math.random().toString(36).slice(2, 8)}`,
      name: wanted, icon: 'folder', urls: [], apps: [], createdAt: now, updatedAt: now,
    });
    setSaving(false);
    const saved = result?.success ? result.data : result;
    if (!saved?.id) { setError('Could not create the workspace. Try again.'); return; }
    setName(null);
    setOpenId(saved.id);
    load();
  };

  return (
    <section>
      <div className="st-ws-bar">
        <SectionHeader title={workspaces?.length ? `Workspaces (${workspaces.length})` : 'Workspaces'} />
        {name === null && (
          <SmallBtn onClick={() => { setName(''); setError(''); }}><FontAwesomeIcon icon={faPlus} /> New workspace</SmallBtn>
        )}
      </div>
      {name !== null && (
        <form className="st-ws-form" onSubmit={create}>
          <input type="text" autoFocus value={name} aria-label="Workspace name" placeholder="Workspace name"
            onChange={e => { setName(e.target.value); setError(''); }}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setName(null); setError(''); } }} />
          <button type="submit" className="st-btn is-primary" disabled={!name.trim() || saving}>Create</button>
          <SmallBtn onClick={() => { setName(null); setError(''); }}>Cancel</SmallBtn>
        </form>
      )}
      {error && <p className="st-ws-error" role="alert">{error}</p>}
      {workspaces?.length > 0 && (
        <ul className="st-card st-ws-list">
          {workspaces.map(w => (
            <WorkspaceRow key={w.id} workspace={w} open={openId === w.id} onError={setError}
              onToggle={() => setOpenId(id => (id === w.id ? null : w.id))} />
          ))}
        </ul>
      )}
      {workspaces?.length === 0 && !error && name === null && (
        <div className="st-card st-ws-none">
          <AppMark kind="workspace" size={40} />
          <p>A workspace keeps the apps, folders, files and links for one thing together. Create one to see it in the sidebar and the Dock.</p>
        </div>
      )}
    </section>
  );
}
