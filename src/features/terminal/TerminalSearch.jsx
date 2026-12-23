import { faChevronDown, faChevronUp, faMagnifyingGlass, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef, useState } from 'react';

// Find in a terminal's scrollback (TerminalTab, ⌘F): a bar over the output's
// top right, like an editor's. Every match is highlighted, the current one
// brighter, and the count says where you are. Matching is incremental as you
// type; ↵ / ⇧↵ step, Esc closes and gives the keyboard back to the shell.
// Text selected in the terminal when it opens is the first query.

// The addon wants #RRGGBB. Highlights only change the background, so the
// current match stays dark enough for the theme's own text on top of it.
const DECORATIONS = {
  dark: {
    matchBackground: '#4d3a0a', matchBorder: '#7a5c10', matchOverviewRuler: '#d4a017',
    activeMatchBackground: '#9a6700', activeMatchBorder: '#facc15', activeMatchColorOverviewRuler: '#facc15',
  },
  light: {
    matchBackground: '#fff1b8', matchBorder: '#e3c55a', matchOverviewRuler: '#d4a017',
    activeMatchBackground: '#ffd33d', activeMatchBorder: '#9a6700', activeMatchColorOverviewRuler: '#9a6700',
  },
};

const IS_MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

function validPattern(query, regex) {
  if (!regex) return true;
  try { new RegExp(query); return true; } catch { return false; }
}

/**
 * @param addon     the terminal's SearchAddon
 * @param light     the terminal uses its light palette
 * @param initial   { text, n }: opened (again) with this query, or '' to keep
 *                  the last one; n changes on every ⌘F so it refocuses
 * @param onClose   () → the bar was closed
 */
export function TerminalSearch({ addon, light, initial, onClose }) {
  const inputRef = useRef(null);
  const [query, setQuery] = useState(initial?.text || '');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [result, setResult] = useState(null); // { index, count }
  const invalid = !!query && !validPattern(query, regex);

  useEffect(() => {
    const sub = addon.onDidChangeResults(({ resultIndex, resultCount }) =>
      setResult({ index: resultIndex, count: resultCount }));
    return () => sub.dispose();
  }, [addon]);

  // ⌘F again (or with a new selection): back into the box, text selected.
  useEffect(() => {
    if (initial?.text) setQuery(initial.text);
    const id = requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select(); });
    return () => cancelAnimationFrame(id);
  }, [initial?.n]); // eslint-disable-line react-hooks/exhaustive-deps -- once per open

  const options = (incremental) => ({
    caseSensitive, regex, incremental, decorations: light ? DECORATIONS.light : DECORATIONS.dark,
  });

  const find = (step, incremental = false) => {
    if (!query || invalid) return;
    if (step < 0) addon.findPrevious(query, options(false));
    else addon.findNext(query, options(incremental));
  };

  // As you type, or flip a toggle: highlight everything, keep the current
  // match if it still matches (incremental), else go to the next one.
  // Cleared first: addon-search 0.16 records the new options before it
  // compares them, so a toggle (or a theme change, new colours) with the same
  // text kept the old highlights and count. Clearing drops its cached term.
  useEffect(() => {
    addon.clearDecorations();
    if (!query || invalid) {
      setResult(null);
      return;
    }
    addon.findNext(query, options(true));
  }, [query, caseSensitive, regex, light]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => addon.clearDecorations(), [addon]);

  const onKeyDown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); find(e.shiftKey ? -1 : 1); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyC') { e.preventDefault(); setCaseSensitive(v => !v); return; }
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyR') { e.preventDefault(); setRegex(v => !v); return; }
    // ⌘F while already here selects the query, as editors do; other app
    // shortcuts (⌘T, ⌘1…) still reach Browse.
    if ((IS_MAC ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      inputRef.current?.select();
    }
  };

  let count = '';
  if (invalid) count = 'Invalid pattern';
  else if (query && result) {
    if (result.count === 0) count = 'No matches';
    else if (result.index < 0) count = `${result.count}+ matches`;
    else count = `${result.index + 1} of ${result.count}`;
  }
  const none = !query || invalid || !result?.count;

  return (
    <div className="term-find" role="search" aria-label="Find in terminal">
      <FontAwesomeIcon icon={faMagnifyingGlass} className="term-find-icon" />
      <input
        ref={inputRef}
        value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Find"
        aria-label="Find in terminal"
        aria-invalid={invalid || undefined}
        spellCheck={false}
        autoComplete="off"
      />
      <span className={`term-find-count${invalid ? ' is-invalid' : ''}`} role="status" aria-live="polite">{count}</span>
      <button type="button" className={`term-find-toggle${caseSensitive ? ' is-on' : ''}`}
        aria-pressed={caseSensitive} title="Match case (⌥C)" aria-label="Match case"
        onClick={() => { setCaseSensitive(v => !v); inputRef.current?.focus(); }}>Aa</button>
      <button type="button" className={`term-find-toggle${regex ? ' is-on' : ''}`}
        aria-pressed={regex} title="Regular expression (⌥R)" aria-label="Regular expression"
        onClick={() => { setRegex(v => !v); inputRef.current?.focus(); }}>.*</button>
      <button type="button" className="term-find-btn" disabled={none} title="Previous (⇧↵)" aria-label="Previous match"
        onClick={() => { find(-1); inputRef.current?.focus(); }}>
        <FontAwesomeIcon icon={faChevronUp} />
      </button>
      <button type="button" className="term-find-btn" disabled={none} title="Next (↵)" aria-label="Next match"
        onClick={() => { find(1); inputRef.current?.focus(); }}>
        <FontAwesomeIcon icon={faChevronDown} />
      </button>
      <button type="button" className="term-find-btn" title="Close (Esc)" aria-label="Close find" onClick={onClose}>
        <FontAwesomeIcon icon={faXmark} />
      </button>
    </div>
  );
}
