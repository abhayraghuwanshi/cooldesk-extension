// Draws a <select>'s open list inside the page instead of as a native menu.
//
// CoolDesk's windows float over other apps' fullscreen Spaces through a
// private Spaces call made per window (src-tauri/src/dock/cgs.rs). The native
// menu WebKit opens for a <select> is another window, which doesn't get that
// call, so over a fullscreen app the dropdowns seemed dead. This listens at
// the document, so every <select> on the page is covered as it is.
import './inPageSelect.css';

const GAP = 4;
let open = null; // { select, menu, rows, active, at }

function close() {
  open?.menu.remove();
  open = null;
}

function setActive(index) {
  if (!open || !open.rows[index]) return;
  open.rows[open.active]?.el.classList.remove('is-active');
  open.active = index;
  open.rows[index].el.classList.add('is-active');
  open.rows[index].el.scrollIntoView({ block: 'nearest' });
}

function step(from, by) {
  for (let i = from + by; i >= 0 && i < open.rows.length; i += by) {
    if (!open.rows[i].option.disabled) { setActive(i); return; }
  }
}

function choose(index) {
  const { select, rows } = open;
  const option = rows[index]?.option;
  if (!option || option.disabled) return;
  close();
  if (option.selected) return;
  select.selectedIndex = option.index;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function show(select) {
  close();
  const menu = document.createElement('div');
  menu.className = 'in-page-select';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', select.getAttribute('aria-label') || '');
  menu.setAttribute('popover', 'manual'); // top layer where supported
  const rows = [...select.options].filter(option => !option.hidden).map(option => {
    const el = document.createElement('div');
    el.setAttribute('role', 'option');
    el.setAttribute('aria-selected', String(option.selected));
    if (option.disabled) el.setAttribute('aria-disabled', 'true');
    el.textContent = option.label;
    menu.append(el);
    return { el, option };
  });
  if (!rows.length) return;
  document.body.append(menu);
  menu.showPopover?.();

  const box = select.getBoundingClientRect();
  const below = window.innerHeight - box.bottom - GAP * 2;
  const above = box.top - GAP * 2;
  menu.style.minWidth = `${box.width}px`;
  menu.style.maxWidth = `${window.innerWidth - GAP * 2}px`;
  const wanted = Math.min(menu.offsetHeight, 320);
  const up = below < wanted && above > below;
  menu.style.maxHeight = `${Math.max(60, Math.min(320, up ? above : below))}px`;
  const { offsetWidth: width, offsetHeight: height } = menu;
  menu.style.left = `${Math.max(GAP, Math.min(box.left, window.innerWidth - width - GAP))}px`;
  menu.style.top = `${Math.max(GAP, up ? box.top - GAP - height : box.bottom + GAP)}px`;

  open = { select, menu, rows, active: -1, at: Date.now() };
  setActive(rows.findIndex(row => row.option.selected));

  const indexOf = event => rows.findIndex(row => row.el.contains(event.target));
  menu.addEventListener('mousemove', event => {
    const i = indexOf(event);
    if (i >= 0 && !rows[i].option.disabled && i !== open?.active) setActive(i);
  });
  // On mouseup, so press, drag to an item and release works like a Mac menu.
  menu.addEventListener('mouseup', event => {
    const i = indexOf(event);
    if (event.button === 0 && i >= 0 && open && Date.now() - open.at > 200) choose(i);
  });
}

function onMouseDown(event) {
  if (open?.menu.contains(event.target)) {
    // Keep focus on the select, and other "clicked outside" handlers quiet.
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  const wasOpen = open?.select;
  close();
  const select = event.target.closest?.('select');
  if (event.button !== 0 || !select || select.disabled || select.multiple || select.size > 1) return;
  event.preventDefault(); // no native menu
  select.focus({ preventScroll: true });
  if (select !== wasOpen) show(select);
}

function onKeyDown(event) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
  const { key } = event;
  if (!open) {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement) || select.multiple || select.size > 1) return;
    if (key !== ' ' && key !== 'ArrowDown' && key !== 'ArrowUp') return;
    event.preventDefault();
    event.stopPropagation();
    show(select);
    return;
  }
  if (key === 'Tab') { close(); return; }
  event.preventDefault();
  event.stopPropagation();
  if (key === 'Escape') close();
  else if (key === 'Enter' || key === ' ') choose(open.active);
  else if (key === 'ArrowDown') step(open.active, 1);
  else if (key === 'ArrowUp') step(open.active, -1);
  else if (key === 'Home') step(-1, 1);
  else if (key === 'End') step(open.rows.length, -1);
  else if (key.length === 1) {
    const n = open.rows.length;
    for (let k = 1; k <= n; k++) {
      const i = (open.active + k) % n;
      const { option } = open.rows[i];
      if (!option.disabled && option.label.trim().toLowerCase().startsWith(key.toLowerCase())) { setActive(i); break; }
    }
  }
}

/** Every <select> on this page opens its list in the page (macOS app only;
 *  elsewhere the native list works). */
export function initInPageSelect() {
  if (!window.__TAURI_INTERNALS__ || !/Mac/.test(navigator.platform)) return;
  window.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', event => { if (open && !open.menu.contains(event.target)) close(); }, true);
  window.addEventListener('resize', close);
  window.addEventListener('blur', event => { if (event.target === window) close(); });
}
