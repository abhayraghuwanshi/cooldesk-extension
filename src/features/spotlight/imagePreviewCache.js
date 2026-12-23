// The last few images read for a preview, so stepping through a folder
// (← / → in a file tab, which reads the neighbours ahead) shows the next one
// at once instead of a skeleton. Small, and short-lived: each entry is a
// whole image as a data: URI, and a file edited elsewhere should show its
// new self the next time it's opened.

const MAX = 5;
const FRESH_MS = 60_000;
const cache = new Map(); // path → { data: { data_url, size }, at }
const reading = new Set();

export function cacheImage(path, data) {
  cache.delete(path);
  cache.set(path, { data, at: Date.now() });
  while (cache.size > MAX) cache.delete(cache.keys().next().value);
}

/** The cached preview for `path`, or null if there's none (or it's stale). */
export function cachedImage(path) {
  const hit = path ? cache.get(path) : null;
  if (!hit) return null;
  if (Date.now() - hit.at > FRESH_MS) { cache.delete(path); return null; }
  return hit.data;
}

/** Read an image into the cache ahead of being shown (no-op if it's there). */
export function prefetchImagePreview(path) {
  if (!path || cachedImage(path) || reading.has(path)) return;
  reading.add(path);
  import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('preview_image_file', { path }))
    .then(data => cacheImage(path, data))
    .catch(() => { /* read again when it's shown */ })
    .finally(() => reading.delete(path));
}
