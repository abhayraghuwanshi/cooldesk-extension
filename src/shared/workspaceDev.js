// Shared by the Workspaces panel (WorkspaceTools) and BrowseView: where a
// workspace's commands come from, and the keys its shells get.

/** The folders a workspace's commands come from: its folders and shells. */
export function workspaceFolders(ws) {
  const seen = new Set();
  const out = [];
  const add = (p) => {
    const path = (p || '').replace(/(.)[\\/]+$/, '$1');
    if (!path || seen.has(path)) return;
    seen.add(path);
    out.push(path);
  };
  for (const a of ws?.apps || []) if (a?.appType === 'folder' && a.path) add(a.path);
  for (const s of ws?.shells || []) add(s?.cwd || s?.path);
  return out;
}

/** Running servers from linked project folders or explicitly saved in this workspace. */
export function workspaceRunningServers(ws, servers) {
  if (!ws) return [];
  const pathKey = path => String(path || '').replace(/\\/g, '/').replace(/(.)\/+$/, '$1').toLowerCase();
  const folders = workspaceFolders({ apps: ws.apps }).map(pathKey);
  const saved = (ws.servers || []).filter(server => server?.cwd);
  const within = (path, root) => !!path && !!root && (path === root || path.startsWith(root.endsWith('/') ? root : root + '/'));
  return servers.filter(server => {
    const dir = pathKey(server.dir);
    if (folders.some(folder => within(dir, folder))) return true;
    return saved.some(entry => {
      if (dir) return within(dir, pathKey(entry.cwd)) && (!entry.port || Number(entry.port) === Number(server.port));
      return Boolean(entry.port) && Number(entry.port) === Number(server.port);
    });
  });
}

/** A path with the home folder as ~ (macOS and Windows). */
export const tildePath = (p) => (p || '').replace(/^\/Users\/[^/]+/, '~').replace(/^C:\\Users\\[^\\]+/i, '~');

/** The keys a shell started by `ws` gets (names only), or null. */
export function workspaceKeysFor(ws) {
  const names = (ws?.envKeys || []).filter(Boolean);
  return names.length ? { workspaceId: String(ws.id), names } : null;
}
