import {
  closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext,
  SearchQuery, search, selectMatches, setSearchQuery,
} from '@codemirror/search';
import { runScopeHandlers } from '@codemirror/view';
import { faArrowDown, faArrowUp, faChevronRight, faMagnifyingGlass, faXmark } from '@fortawesome/free-solid-svg-icons';

// The editor's find bar, in place of CodeMirror's stock panel (lowercase
// text buttons and bare checkboxes). One row at the top of the buffer:
// › (show Replace) · the field with "3 of 12" in it · Aa / .* / whole word
// toggles · previous, next, select all · close. Replace opens as a second
// row under it. Keys as before: Return / ⇧Return step through matches, Esc
// closes, ⌘G / ⇧⌘G work in the field too (CodeMirror's search keymap); in
// Replace, Return replaces one and ⌘Return replaces all.

const COUNT_CAP = 9999;

// A Font Awesome icon as an inline SVG, so the bar uses the app's icons
// without React.
function icon(def) {
  const [w, h, , , d] = def.icon;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ce-find-svg');
  for (const path of Array.isArray(d) ? d : [d]) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', path);
    p.setAttribute('fill', 'currentColor');
    svg.appendChild(p);
  }
  return svg;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) node.append(c);
  return node;
}

/** { total, current, capped } for `query` in `state`; current is 0 unless the selection is a match. */
function countMatches(state, query) {
  if (!query.search || !query.valid) return { total: 0, current: 0, capped: false };
  const { from, to } = state.selection.main;
  const cursor = query.getCursor(state);
  let total = 0;
  let current = 0;
  for (let r = cursor.next(); !r.done; r = cursor.next()) {
    total += 1;
    if (!current && r.value.from === from && r.value.to === to) current = total;
    if (total >= COUNT_CAP) return { total, current, capped: true };
  }
  return { total, current, capped: false };
}

class FindPanel {
  constructor(view) {
    this.view = view;
    this.query = getSearchQuery(view.state);
    this.frame = 0;
    const readOnly = view.state.readOnly;

    this.searchField = el('input', {
      class: 'ce-find-input', type: 'text', placeholder: 'Find', 'aria-label': 'Find',
      'main-field': 'true', spellcheck: 'false', autocomplete: 'off', value: this.query.search,
      oninput: () => this.commit(),
    });
    this.searchField.value = this.query.search;
    this.count = el('span', { class: 'ce-find-count', 'aria-live': 'polite' });
    this.replaceField = el('input', {
      class: 'ce-find-input', type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with',
      spellcheck: 'false', autocomplete: 'off', oninput: () => this.commit(),
    });
    this.replaceField.value = this.query.replace;

    const toggle = (label, text, key) => el('button', {
      type: 'button', class: 'ce-find-toggle', title: label, 'aria-label': label,
      'aria-pressed': String(!!this.query[key]), 'data-key': key,
      onclick: (e) => {
        const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
        e.currentTarget.setAttribute('aria-pressed', String(on));
        this.commit();
      },
    }, text);
    this.caseBtn = toggle('Match case', 'Aa', 'caseSensitive');
    this.wordBtn = toggle('Whole word', 'ab', 'wholeWord');
    this.reBtn = toggle('Regular expression', '.*', 'regexp');
    this.wordBtn.classList.add('is-word');

    const action = (label, def, run, extra = {}) => el('button', {
      type: 'button', class: 'ce-find-btn', title: label, 'aria-label': label,
      onclick: () => run(view), ...extra,
    }, def ? icon(def) : label);

    this.replaceToggle = el('button', {
      type: 'button', class: 'ce-find-expand', title: 'Show Replace', 'aria-label': 'Show Replace',
      'aria-expanded': 'false', hidden: readOnly,
      onclick: () => this.showReplace(!this.dom.classList.contains('has-replace')),
    }, icon(faChevronRight));

    const findRow = el('div', { class: 'ce-find-row' }, [
      this.replaceToggle,
      el('label', { class: 'ce-find-field' }, [icon(faMagnifyingGlass), this.searchField, this.count]),
      el('div', { class: 'ce-find-group', role: 'group', 'aria-label': 'Search options' }, [this.caseBtn, this.wordBtn, this.reBtn]),
      el('div', { class: 'ce-find-group', role: 'group', 'aria-label': 'Matches' }, [
        action('Previous match (⇧↵)', faArrowUp, findPrevious),
        action('Next match (↵)', faArrowDown, findNext),
        el('button', { type: 'button', class: 'ce-find-btn is-text', title: 'Select all matches', onclick: () => selectMatches(view) }, 'All'),
      ]),
      action('Close (Esc)', faXmark, closeSearchPanel, { class: 'ce-find-btn ce-find-close' }),
    ]);
    const replaceRow = el('div', { class: 'ce-find-row ce-find-replace' }, [
      el('span', { class: 'ce-find-spacer', 'aria-hidden': 'true' }),
      el('label', { class: 'ce-find-field' }, [this.replaceField]),
      el('div', { class: 'ce-find-group' }, [
        el('button', { type: 'button', class: 'ce-find-btn is-text', title: 'Replace (↵)', onclick: () => replaceNext(view) }, 'Replace'),
        el('button', { type: 'button', class: 'ce-find-btn is-text', title: 'Replace all (⌘↵)', onclick: () => replaceAll(view) }, 'All'),
      ]),
    ]);
    this.dom = el('div', { class: 'ce-find', onkeydown: (e) => this.keydown(e) }, [findRow, readOnly ? [] : replaceRow]);
    // Opened with text already in Replace (the last search): show the row.
    if (this.query.replace && !readOnly) this.showReplace(true, false);
  }

  get top() { return true; }
  get pos() { return 80; }

  showReplace(on, focus = true) {
    this.dom.classList.toggle('has-replace', on);
    this.replaceToggle.setAttribute('aria-expanded', String(on));
    const label = on ? 'Hide Replace' : 'Show Replace';
    this.replaceToggle.title = label;
    this.replaceToggle.setAttribute('aria-label', label);
    if (focus) (on ? this.replaceField : this.searchField).focus();
  }

  commit() {
    const query = new SearchQuery({
      search: this.searchField.value,
      replace: this.replaceField.value,
      caseSensitive: this.caseBtn.getAttribute('aria-pressed') === 'true',
      wholeWord: this.wordBtn.getAttribute('aria-pressed') === 'true',
      regexp: this.reBtn.getAttribute('aria-pressed') === 'true',
    });
    if (query.eq(this.query)) return;
    this.query = query;
    this.view.dispatch({ effects: setSearchQuery.of(query) });
  }

  keydown(e) {
    if (runScopeHandlers(this.view, e, 'search-panel')) { e.preventDefault(); return; }
    if (e.key !== 'Enter') return;
    if (e.target === this.searchField) {
      e.preventDefault();
      (e.shiftKey ? findPrevious : findNext)(this.view);
    } else if (e.target === this.replaceField) {
      e.preventDefault();
      ((e.metaKey || e.ctrlKey) ? replaceAll : replaceNext)(this.view);
    }
  }

  setQuery(query) {
    this.query = query;
    this.searchField.value = query.search;
    this.replaceField.value = query.replace;
    this.caseBtn.setAttribute('aria-pressed', String(query.caseSensitive));
    this.wordBtn.setAttribute('aria-pressed', String(query.wholeWord));
    this.reBtn.setAttribute('aria-pressed', String(query.regexp));
  }

  // "3 of 12" / "12 results" / "No results" / "Invalid pattern", counted
  // once a frame at most.
  scheduleCount() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const q = this.query;
      const field = this.searchField.closest('.ce-find-field');
      if (!q.search) {
        this.count.textContent = '';
        field.classList.remove('is-miss');
        return;
      }
      if (!q.valid) {
        this.count.textContent = 'Invalid pattern';
        field.classList.add('is-miss');
        return;
      }
      const { total, current, capped } = countMatches(this.view.state, q);
      const n = `${total}${capped ? '+' : ''}`;
      this.count.textContent = total === 0 ? 'No results'
        : current ? `${current} of ${n}` : `${n} ${total === 1 ? 'result' : 'results'}`;
      field.classList.toggle('is-miss', total === 0);
    });
  }

  update(update) {
    let changed = update.docChanged || update.selectionSet;
    for (const tr of update.transactions) {
      for (const effect of tr.effects) {
        if (!effect.is(setSearchQuery)) continue;
        changed = true;
        if (!effect.value.eq(this.query)) this.setQuery(effect.value);
      }
    }
    if (changed) this.scheduleCount();
  }

  mount() {
    this.searchField.select();
    this.scheduleCount();
  }

  destroy() {
    if (this.frame) cancelAnimationFrame(this.frame);
  }
}

/** CodeMirror's search, with the find bar above at the top of the buffer. */
export const findBar = search({ top: true, createPanel: (view) => new FindPanel(view) });
