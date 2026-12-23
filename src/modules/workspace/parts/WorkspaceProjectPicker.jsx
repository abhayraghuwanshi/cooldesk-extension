import { useState } from 'react';
import { getWorkspace, saveWorkspace } from '../../../db/unified-api';
import { discoverCooldeskProjects } from '../../../services/cooldeskService';

export function WorkspaceProjectPicker({ workspace }) {
  const [projects, setProjects] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const available = projects?.filter(project =>
    !(workspace.apps || []).some(app => app.path === project.path),
  );

  const open = async () => {
    setBusy(true);
    setProjects(await discoverCooldeskProjects());
    setBusy(false);
  };

  const link = async event => {
    event.preventDefault();
    const project = available?.find(item => item.path === selected);
    if (!project || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await getWorkspace(workspace.id);
      const current = result?.success ? result.data : result?.id ? result : null;
      if (!current) throw new Error('Workspace could not be loaded.');
      const apps = current.apps || [];
      if (!apps.some(app => app.path === project.path)) {
        const saved = await saveWorkspace({
          ...current,
          apps: [...apps, { path: project.path, name: project.name || project.project?.name || project.path.split(/[\\/]/).filter(Boolean).pop(), appType: 'folder' }],
          updatedAt: Date.now(),
        });
        if (saved?.success === false) throw new Error(saved.error?.message || 'Project could not be linked.');
      }
      setProjects(null);
      setSelected('');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sidebar-project-picker">
      {projects === null ? (
        <button type="button" className="spotlight-btn" onClick={open} disabled={busy} aria-label="Link project" title="Link project">
          {busy ? '…' : '+'}
        </button>
      ) : (
        <form onSubmit={link}>
          {available.length ? (
            <select aria-label="Available projects" value={selected} onChange={event => setSelected(event.target.value)}>
              <option value="" disabled>Choose a project</option>
              {available.map(project => <option key={project.path} value={project.path}>{project.name || project.project?.name || project.path}</option>)}
            </select>
          ) : <span>No available projects found.</span>}
          {available.length > 0 && <button className="spotlight-btn" disabled={busy || !selected}>Link</button>}
          <button type="button" className="spotlight-btn" disabled={busy} onClick={() => {
            setProjects(null);
            setSelected('');
            setError('');
          }}>Cancel</button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}
