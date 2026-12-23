import { faCheck } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './popover.css';

// One popover for the browse header and the board: the ⋯ menu, the + menu,
// the window menu, a tab's tools, the board's selection menus. Same glass,
// radius, padding and row anatomy everywhere (popover.css), so no menu
// looks different from the next.
//
// It's drawn in a portal at fixed coordinates, anchored to its trigger:
// below it (or above when there's no room), its start or end edge lined up
// with the trigger's and kept inside the window. It carries
// data-pane-cutout, so a web page under it gets a hole cut instead of
// disappearing (useNativePane), and it tells the panes the moment it opens,
// moves or closes ('browse-pane-layout'), so there's no gap where the page
// draws over the menu.

const EDGE = 8;
const nudgePanes = () => window.dispatchEvent(new Event('browse-pane-layout'));

// Rows inside a collapsed (inert) section aren't reachable by arrow keys.
const ITEM_SELECTOR = '[role^="menuitem"]:not([disabled]):not([aria-disabled="true"]):not([inert] *)';
// How long a sidebar takes to slide away (popover.css .is-leaving).
const SIDEBAR_LEAVE_MS = 200;

/**
 * @param open      whether it's shown
 * @param anchor    the trigger element (or a ref to it); positions follow it
 * @param onClose   Esc, a click outside (on a web page too), Tab away,
 *                  or the window losing focus
 * @param align     'start' (left edges line up) or 'end' (right edges)
 * @param label     accessible name of the menu
 * @param head      optional header row (e.g. a page's host), above the items
 * @param width     optional fixed width; otherwise sized to content (min 220)
 * @param sidebar   full-height panel at the window's left edge; it slides in
 *                  and out, and a click outside doesn't close it
 * @param autoFocus focus the menu on open (false: a peek that shouldn't take
 *                  the keyboard from the page under the pointer)
 */
export function Popover({ open, anchor, onClose, align = 'start', label, head = null, width, className = '', sidebar = false, autoFocus = true, onPointerEnter, onPointerLeave, children }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  // A sidebar stays drawn while it slides away, then goes. It starts leaving
  // in the same render that closes it: set from an effect, that render drew
  // nothing first, so the panel was torn down and rebuilt (a blank frame
  // when the close came from a timer, as a peek tucking away does, then a
  // fresh panel with its icons still loading).
  const [leaving, setLeaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setLeaving(!open && sidebar);
  }
  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => {
      setLeaving(false);
      setPos(null);
      // Its cut-out in the page goes with it.
      requestAnimationFrame(nudgePanes);
    }, SIDEBAR_LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving]);
  const anchorEl = () => (anchor && 'current' in anchor ? anchor.current : anchor);

  const place = useCallback(() => {
    const el = ref.current;
    const a = anchorEl();
    if (!el || !a) return;
    const r = a.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    const gap = parseFloat(getComputedStyle(el).getPropertyValue('--pop-offset')) || 6;
    let top = r.bottom + gap;
    if (!sidebar && top + h > window.innerHeight - EDGE && r.top - gap - h >= EDGE) top = r.top - gap - h; // flip up
    let left = sidebar ? EDGE : align === 'end' ? r.right - w : r.left;
    left = Math.max(EDGE, Math.min(left, window.innerWidth - w - EDGE)); // flip / clamp sideways
    setPos(p => (p && p.top === top && p.left === left ? p : { top, left }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, align, sidebar]);

  useLayoutEffect(() => {
    if (!open) { if (!sidebar) setPos(null); return undefined; }
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, place, sidebar]);

  // Content can change size (a status line, a ✓): keep it anchored.
  useLayoutEffect(() => {
    if (!open || !ref.current) return undefined;
    const ro = new ResizeObserver(place);
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [open, place]);

  // The panes re-cut their holes once it's placed, and again once it's gone
  // (a microtask: by then React has removed it from the DOM).
  useLayoutEffect(() => {
    if (!open || !pos) return undefined;
    nudgePanes();
    return () => queueMicrotask(nudgePanes);
  }, [open, pos]);
  // …and as a sidebar starts to slide away, so its hole leaves with it
  // (left to the panes' throttled watch, it set off up to 120 ms late).
  useLayoutEffect(() => {
    if (leaving) nudgePanes();
  }, [leaving]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (sidebar || ref.current?.contains(e.target) || anchorEl()?.contains(e.target)) return;
      onClose?.();
    };
    const onKey = (e) => {
      if (e.key === 'Escape' && !e.target.closest?.('.window-rename-form')) {
        e.stopPropagation();
        e.preventDefault();
        onClose?.();
        anchorEl()?.focus?.({ preventScroll: true });
      }
    };
    // A click on a web page never reaches this document (the page is a
    // native view above it): its page script reports it instead, as the
    // 'pointer-down' browser-pane-shortcut. Leaving the window, or it
    // hiding, closes it too.
    const close = () => onClose?.();
    const onHidden = () => { if (document.hidden) close(); };
    let off = null;
    let cancelled = false;
    import('@tauri-apps/api/event')
      .then(({ listen }) => listen('browser-pane-shortcut', ({ payload }) => {
        if (!sidebar && payload?.key === 'pointer-down') close();
      }))
      .then(fn => { if (cancelled) fn(); else off = fn; })
      .catch(() => { });
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    if (!sidebar) window.addEventListener('blur', close);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      cancelled = true;
      off?.();
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      document.removeEventListener('visibilitychange', onHidden);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, onClose, anchor]);

  // Focus the menu itself, so arrow keys work without stealing a visible
  // highlight from mouse users (items only ring on :focus-visible).
  useEffect(() => {
    if (open && pos && autoFocus) ref.current?.focus({ preventScroll: true });
  }, [open, !!pos, autoFocus]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e) => {
    if (e.target.closest?.('.window-rename-form, .window-tab-actions')) return;
    // ⌥↑ / ⌥↓ belong to the row (the groups sidebar moves a tab with them).
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return;
    const items = [...(ref.current?.querySelectorAll(ITEM_SELECTOR) ?? [])];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = i < 0 ? 0 : (i + 1) % items.length;
    else if (e.key === 'ArrowUp') next = i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'Tab') { if (!ref.current?.classList.contains('window-switcher-menu')) onClose?.(); return; }
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // A letter jumps to the item whose key hint it is, else to the next
      // item starting with it.
      const k = e.key.toLowerCase();
      const hit = items.find(el => el.dataset.key?.toLowerCase() === k);
      if (hit) { e.preventDefault(); hit.click(); return; }
      const from = i < 0 ? 0 : i + 1;
      const order = [...items.slice(from), ...items.slice(0, from)];
      const match = order.find(el => el.textContent.trim().toLowerCase().startsWith(k));
      if (match) next = items.indexOf(match);
    }
    if (next === null) return;
    e.preventDefault();
    items[next].focus();
  };

  if (!open && !leaving) return null;
  return createPortal(
    <div
      ref={ref}
      className={`pop ${className}${leaving ? ' is-leaving' : ''}`}
      role="menu"
      aria-label={label}
      aria-hidden={leaving || undefined}
      tabIndex={-1}
      data-pane-cutout=""
      data-pane-cutout-motion={sidebar ? (leaving ? 'out' : 'in') : undefined}
      onKeyDown={onKeyDown}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width, ...(sidebar && pos ? { height: `calc(100vh - ${pos.top + EDGE}px)` } : {}), visibility: pos ? 'visible' : 'hidden' }}
    >
      {head && <div className="pop-head">{head}</div>}
      {children}
    </div>,
    document.body,
  );
}

/**
 * One row: [✓] icon · label · status ……… shortcut.
 * @param icon      a Font Awesome icon (or a node) for the 16px column
 * @param status    muted text after the label ("2 running", "1 new")
 * @param shortcut  right-aligned key hint (⇧⌘X style), or a count
 * @param hintKey   a single letter that runs it while the menu is open
 * @param checked   undefined: no check; true/false: ✓ gutter (radio/check)
 */
export function PopItem({ icon, label, status, shortcut, hintKey, checked, danger, accent, disabled, onSelect, title, children }) {
  const role = checked === undefined ? 'menuitem' : 'menuitemcheckbox';
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked === undefined ? undefined : !!checked}
      className={`pop-item${danger ? ' is-danger' : ''}${accent ? ' is-accent' : ''}${checked ? ' is-checked' : ''}`}
      disabled={disabled}
      data-key={hintKey || undefined}
      title={title}
      onClick={onSelect}
    >
      {checked !== undefined && <span className="pop-check" aria-hidden="true">{checked && <FontAwesomeIcon icon={faCheck} />}</span>}
      <span className="pop-icon" aria-hidden="true">
        {icon && (icon.iconName ? <FontAwesomeIcon icon={icon} /> : icon)}
      </span>
      <span className="pop-label">{label}{status && <span className="pop-status">{status}</span>}</span>
      {children}
      {(shortcut || hintKey) && <span className="pop-key">{shortcut || hintKey.toUpperCase()}</span>}
    </button>
  );
}

/**
 * One tile in a `.pop-tiles` row: icon over name, for a handful of quick
 * actions side by side. `pressed` (true/false) makes it a toggle; an on
 * tile is filled, like an on button in the toolbar.
 */
export function PopTile({ icon, label, hintKey, pressed, disabled, onSelect }) {
  return (
    <button
      type="button"
      role={pressed === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={pressed === undefined ? undefined : !!pressed}
      className={`pop-tile${pressed ? ' is-on' : ''}`}
      disabled={disabled}
      data-key={hintKey || undefined}
      title={hintKey ? `${label} (${hintKey.toUpperCase()})` : label}
      onClick={onSelect}
    >
      <span className="pop-tile-icon" aria-hidden="true">{icon && (icon.iconName ? <FontAwesomeIcon icon={icon} /> : icon)}</span>
      <span className="pop-tile-label">{label}</span>
    </button>
  );
}

export const PopSep = () => <div className="pop-sep" role="separator" />;

export const PopTitle = ({ children }) => <div className="pop-title">{children}</div>;
