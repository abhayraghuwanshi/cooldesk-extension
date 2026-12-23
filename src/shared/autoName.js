function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

// A session nobody has named takes its name from its pages: the most common
// site or kind, "& more" when they're mixed. Blank new tabs don't count; a
// session of only those is a "New session".
const isBlankMember = (m) => !m.url && (!m.kind || m.kind === 'other') && (!m.title || m.title === 'New tab');
export function autoName(members) {
  const KIND = { note: 'Notes', shell: 'Terminals', file: 'Files', folder: 'Files' };
  const counts = {};
  const real = members.filter(m => !isBlankMember(m));
  if (members.length && !real.length) return 'New session';
  for (const m of real) {
    const host = m.kind === 'page' ? hostOf(m.url) : '';
    const key = KIND[m.kind] || (host ? host.split('.').slice(-2, -1)[0] || host : m.title || 'Pages');
    counts[key] = (counts[key] || 0) + 1;
  }
  const keys = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  const top = keys[0] || 'Pages';
  const name = top.charAt(0).toUpperCase() + top.slice(1);
  return keys.length > 1 ? `${name} & more` : name;
}
