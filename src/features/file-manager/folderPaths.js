const norm = (p) => (p || '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();

/**
 * How `to` relates to `from`: 'into' (a folder below it), 'out' (one above it)
 * or 'jump' (anywhere else). null when it's the same folder, or there was none.
 */
export function folderDirection(from, to) {
  if (!from || !to) return null;
  const a = norm(from), b = norm(to);
  if (a === b) return null;
  if (b.startsWith(`${a}/`)) return 'into';
  if (a.startsWith(`${b}/`)) return 'out';
  return 'jump';
}

/** Whether `child` is `folder` or somewhere inside it. */
export const isWithin = (child, folder) => {
  const a = norm(child), b = norm(folder);
  return a === b || a.startsWith(`${b}/`);
};

export const samePath = (a, b) => norm(a) === norm(b);
