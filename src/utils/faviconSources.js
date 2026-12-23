import { useEffect, useMemo, useState } from 'react';
import { getBaseDomainFromUrl } from './helpers.js';

// Icon candidates for a link, most exact first. Shared by the extension's
// suite tiles and favorites (TileIcon) and Kaze Browser's page lists, tabs
// and board cards (useFavicon below).
//   1. an icon we already have for it (open tab's favicon, a pin's saved one)
//   2. Chrome's favicon cache for that exact page (`favicon` permission) —
//      the only source that tells Docs from Sheets, which share a hostname
//   3. Google's favicon service keyed by the full origin (distinct per
//      subdomain; DuckDuckGo returns the same "G" for every *.google.com,
//      and doesn't read SVG favicons at all: for kazekit.com it answers with
//      a grey placeholder *image* on a 404, which loads, so no fallback ran).
//      Preferred over the raw file below: it hands back a normalised PNG
//      (GitHub's comes on a white square instead of a black glyph that
//      vanishes on a dark tile). For a site it doesn't know it still *loads*
//      — a 16px grey globe with a 404 status — so it's asked for 64px and
//      anything under 32px counts as a miss (`minWidth`).
//   4. the site's own /favicon.ico — covers what the icon service doesn't
//      know: *.vercel.app / *.pages.dev, new domains
//   5. a subdomain the service doesn't know gets its site's icon
//      (get.kazekit.com → kazekit.com's), rather than a letter
// Whatever is left after every source misses renders as the caller's fallback.
export function chromeFaviconUrl(pageUrl) {
  try {
    const rt = globalThis.chrome?.runtime;
    if (!rt?.id || !rt.getURL) return null;
    const u = new URL(rt.getURL('/_favicon/'));
    u.searchParams.set('pageUrl', pageUrl);
    u.searchParams.set('size', '64');
    return u.toString();
  } catch {
    return null; // not an extension page
  }
}

const iconService = (origin) => `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(origin)}&sz=64`;

export function faviconSources({ url, favIconUrl }) {
  const out = [];
  if (favIconUrl && /^(https?:|data:)/.test(favIconUrl)) out.push({ src: favIconUrl });
  if (url) {
    const cached = chromeFaviconUrl(url);
    if (cached) out.push({ src: cached });
  }
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      out.push({ src: iconService(u.origin), minWidth: 32 });
      out.push({ src: `${u.origin}/favicon.ico` });
      const base = getBaseDomainFromUrl(url);
      if (base.includes('.') && base !== u.hostname) out.push({ src: iconService(`${u.protocol}//${base}`), minWidth: 32 });
    }
  } catch { /* not a url */ }
  const seen = new Set();
  return out.filter(x => !seen.has(x.src) && seen.add(x.src));
}

// Which source worked for a link, so a list that re-mounts (or the same site
// on many rows) goes straight to it instead of flashing through the misses.
// `sources.length` marks "none did".
const settled = new Map();

/**
 * Walks faviconSources() for a link. Returns `failed` once every source has
 * missed (show a monogram or symbol), else `props` to spread on the <img>.
 * The image stays hidden until it has passed the size check, so a rejected
 * placeholder never shows.
 */
export function useFavicon(url, favIconUrl) {
  const sources = useMemo(() => (url ? faviconSources({ url, favIconUrl }) : []), [url, favIconUrl]);
  const key = `${url}\n${favIconUrl || ''}`;
  const [at, setAt] = useState({ key, i: settled.get(key) ?? 0 });
  const i = at.key === key ? at.i : (settled.get(key) ?? 0);
  const failed = i >= sources.length;
  const ok = settled.get(key) === i;

  useEffect(() => { if (url && failed) settled.set(key, sources.length); }, [url, failed, key, sources.length]);

  const miss = () => setAt({ key, i: i + 1 });
  return {
    failed,
    props: failed ? null : {
      src: sources[i].src,
      style: ok ? undefined : { visibility: 'hidden' },
      onError: miss,
      onLoad: (e) => {
        if (e.currentTarget.naturalWidth < (sources[i].minWidth || 0)) return miss();
        settled.set(key, i);
        setAt({ key, i });
      },
    },
  };
}
