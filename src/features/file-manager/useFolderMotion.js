import { useLayoutEffect, useRef } from 'react';
import { folderDirection, isWithin, samePath } from './folderPaths.js';

// Moving between folders, as stepping in and out of them.
//
// Into: the folder's flap swings open, its name flies up to become the title,
// and its contents unfold from the row that was opened. Out: the same backwards
// and quicker — the name drops back into its row, and the rows close in around
// it. A jump elsewhere (a place, the breadcrumb of another tree) just settles.
//
// The new list is live from its first frame; nothing waits for the motion, and
// moving on cuts it short. With Reduce Motion it is a plain fade.

const GLIDE = 'cubic-bezier(0.16, 1, 0.3, 1)';
const INTO_MS = 340;
const OUT_MS = 240;
const SVG = 'http://www.w3.org/2000/svg';
const FLAP_SHUT = 'skewX(0deg) scaleY(1)';
const FLAP_OPEN = 'skewX(-18deg) scaleY(0.72)';

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function folderGlyph(size, color) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  Object.assign(svg.style, { flex: 'none', overflow: 'visible' });
  const back = document.createElementNS(SVG, 'path');
  back.setAttribute('d', 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z');
  back.setAttribute('fill', color);
  back.setAttribute('opacity', '0.55');
  const flap = document.createElementNS(SVG, 'path');
  flap.setAttribute('d', 'M3 9h18v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z');
  flap.setAttribute('fill', color);
  Object.assign(flap.style, { transformBox: 'fill-box', transformOrigin: '0% 100%' });
  svg.append(back, flap);
  return { svg, flap };
}

// Where a row's icon and name are, and how they look.
function measureRow(row, sel) {
  const icon = row?.querySelector(sel.icon);
  const name = row?.querySelector(sel.name);
  if (!icon || !name) return null;
  const i = icon.getBoundingClientRect();
  const n = name.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const s = getComputedStyle(name);
  return {
    top: r.top, bottom: r.bottom, left: i.left, y: i.top + i.height / 2, iconSize: Math.max(i.width, i.height),
    iconColor: icon.querySelector('path[fill^="#"]')?.getAttribute('fill') || getComputedStyle(icon).color,
    text: name.textContent, maxWidth: Math.max(60, n.width + 2),
    font: s.fontFamily, size: parseFloat(s.fontSize), weight: s.fontWeight, color: s.color,
  };
}

/**
 * @param rootRef    the view (the flying name is drawn inside it)
 * @param listRef    the scrolling list
 * @param path       the folder asked for
 * @param shownPath  the folder whose contents are on screen (null while loading)
 * @param sel        selectors: { row, icon, name, title, block } — `block` is
 *                   everything in the list that moves (rows, headings, notes)
 * @param pathOf     row element → its path
 * @param onReturn   called with the folder's row path after going up out of it,
 *                   so it can be selected
 */
export function useFolderMotion({ rootRef, listRef, path, shownPath, sel, pathOf, onReturn }) {
  const last = useRef(null); // the last folder shown
  const trip = useRef(null); // { from, dir, origin }: the move under way
  const stop = useRef(null);
  const latest = useRef(null);
  latest.current = { sel, pathOf, onReturn };

  // The new path is set but the old rows are still up: note the row it opens.
  useLayoutEffect(() => {
    stop.current?.();
    const from = last.current;
    const dir = folderDirection(from, path);
    if (!dir) { trip.current = null; return; }
    const { sel: s, pathOf: of } = latest.current;
    let origin = null;
    if (dir === 'into' && listRef.current) {
      const row = [...listRef.current.querySelectorAll(s.row)].find(el => samePath(of(el), path));
      origin = measureRow(row, s);
    }
    trip.current = { from, dir, origin };
  }, [path, listRef]);

  useLayoutEffect(() => {
    if (!shownPath) return;
    last.current = shownPath;
    const t = trip.current;
    trip.current = null;
    const list = listRef.current;
    const root = rootRef.current;
    if (!t || !list || !root || !list.animate) return;
    const { sel: s, pathOf: of, onReturn: back } = latest.current;

    // Going up lands on the folder just left, not at the top of the list.
    let home = null;
    if (t.dir === 'out') {
      home = [...list.querySelectorAll(s.row)].find(el => of(el) && isWithin(t.from, of(el))) || null;
      home?.scrollIntoView({ block: 'nearest' });
      if (home) back?.(of(home));
    } else {
      list.scrollTop = 0;
    }

    const running = [];
    const play = (el, frames, options) => { if (el) running.push(el.animate(frames, { fill: 'backwards', ...options })); };
    let flyer = null;
    let timer = 0;
    stop.current = () => {
      clearTimeout(timer);
      running.forEach(a => a.cancel());
      flyer?.remove();
      stop.current = null;
    };

    if (reduced()) {
      play(list, [{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
      timer = setTimeout(() => stop.current?.(), 240);
      return;
    }

    // Read everything first, then write.
    const box = list.getBoundingClientRect();
    if (!box.height) return; // the panel is hidden
    const blocks = [];
    for (const el of list.querySelectorAll(s.block)) {
      const r = el.getBoundingClientRect();
      if (r.top > box.bottom) break;
      if (r.bottom >= box.top) blocks.push({ el, y: r.top + r.height / 2 });
    }
    const title = root.querySelector(s.title);
    const tr = title?.getBoundingClientRect();
    const ts = title && getComputedStyle(title);
    const row = t.dir === 'into' ? t.origin : measureRow(home, s);
    const into = t.dir === 'into';
    const ms = into ? INTO_MS : OUT_MS;
    const clamp = (v, m) => Math.max(-m, Math.min(m, v));

    if (row && into) {
      const top = Math.max(0, Math.min(box.height, row.top - box.top));
      const bottom = Math.max(0, Math.min(box.height, box.bottom - row.bottom));
      play(list, [
        { clipPath: `inset(${top}px 6px ${bottom}px 6px round 8px)` },
        { clipPath: 'inset(0px 0px 0px 0px round 0px)' },
      ], { duration: ms, easing: GLIDE });
      for (const b of blocks) {
        const away = b.y - row.y;
        play(b.el, [
          { transform: `translateY(${clamp(-away * 0.4, 72)}px)`, opacity: 0 },
          { transform: 'none', opacity: 1 },
        ], { duration: ms, delay: Math.min(70, Math.abs(away) * 0.18), easing: GLIDE });
      }
    } else if (row) {
      for (const b of blocks) {
        if (b.el === home) continue;
        play(b.el, [
          { transform: `translateY(${clamp((b.y - row.y) * 0.14, 26)}px)`, opacity: 0 },
          { transform: 'none', opacity: 1 },
        ], { duration: ms, easing: GLIDE });
      }
    } else {
      play(list, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: GLIDE });
    }

    // The folder and its name, between the row and the title.
    if (row && tr?.width) {
      flyer = document.createElement('div');
      flyer.setAttribute('aria-hidden', 'true');
      Object.assign(flyer.style, {
        position: 'absolute', left: '0', top: '0', zIndex: '40', pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: '7px',
        fontFamily: row.font, fontSize: `${row.size}px`, fontWeight: row.weight, color: row.color, lineHeight: '1.2', whiteSpace: 'nowrap',
        transformOrigin: '0 50%',
      });
      const { svg, flap } = folderGlyph(row.iconSize + 2, row.iconColor);
      const label = document.createElement('span');
      label.textContent = row.text;
      Object.assign(label.style, { maxWidth: `${row.maxWidth}px`, overflow: 'hidden', textOverflow: 'ellipsis' });
      flyer.append(svg, label);
      root.append(flyer);
      // Placed relative to wherever its containing block put it.
      const at = flyer.getBoundingClientRect();
      const indent = label.getBoundingClientRect().left - at.left;
      const grow = parseFloat(ts.fontSize) / row.size;
      const spot = (x, y, k) => `translate(${x - at.left}px, ${y - at.top - at.height / 2}px) scale(${k})`;
      const inRow = spot(row.left, row.y, 1);
      const inTitle = spot(tr.left + parseFloat(ts.paddingLeft) - indent * grow, tr.top + tr.height / 2, grow);

      play(flyer, [{ transform: into ? inRow : inTitle }, { transform: into ? inTitle : inRow }], { duration: ms, easing: GLIDE, fill: 'both' });
      play(flap, [{ transform: into ? FLAP_SHUT : FLAP_OPEN }, { transform: into ? FLAP_OPEN : FLAP_SHUT }],
        { duration: into ? 200 : ms, easing: GLIDE, fill: 'both' });
      // The title has no icon, so the folder only shows near its row.
      play(svg, into ? [{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1, offset: 0.4 }, { opacity: 1 }],
        { duration: ms, fill: 'both' });
      // Hand over to the real one at the end.
      const land = [{ opacity: 0 }, { opacity: 0, offset: 0.8 }, { opacity: 1 }];
      const leave = [{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }];
      play(label, leave, { duration: ms, fill: 'both' });
      if (into) play(title, land, { duration: ms });
      else {
        // Out of the departing name's way first.
        play(title, [{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], { duration: ms });
        play(home.querySelector(s.icon), land, { duration: ms });
        play(home.querySelector(s.name), land, { duration: ms });
      }
    }
    timer = setTimeout(() => stop.current?.(), ms + 120);
  }, [shownPath, listRef, rootRef]);

  useLayoutEffect(() => () => stop.current?.(), []);
}
