import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { openSearchPanel } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import { placeholder } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { basicSetup, EditorView } from 'codemirror';
import { faMagnifyingGlass, faTurnDown } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef, useState } from 'react';
import { findBar } from './codeEditorSearch';
import { languageSupport } from './codeLanguages';

// Token colours are CSS variables (browse.css, .code-editor), one set per
// theme, so the palette follows light / dark without rebuilding the editor.
const highlight = syntaxHighlighting(HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.moduleKeyword, t.definitionKeyword, t.modifier, t.self], color: 'var(--ce-keyword)' },
  { tag: [t.string, t.special(t.string), t.character, t.docString], color: 'var(--ce-string)' },
  { tag: [t.regexp, t.escape], color: 'var(--ce-regexp)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit], color: 'var(--ce-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--ce-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName))], color: 'var(--ce-function)' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.variableName)], color: 'var(--ce-type)' },
  { tag: [t.propertyName, t.definition(t.propertyName), t.labelName], color: 'var(--ce-property)' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--ce-tag)' },
  { tag: [t.attributeName], color: 'var(--ce-attribute)' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket, t.derefOperator], color: 'var(--ce-punctuation)' },
  { tag: [t.meta, t.annotation, t.processingInstruction], color: 'var(--ce-meta)' },
  { tag: [t.heading], color: 'var(--ce-heading)', fontWeight: '700' },
  { tag: [t.strong], fontWeight: '700' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.strikethrough], textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--ce-function)', textDecoration: 'underline', textUnderlineOffset: '3px' },
  { tag: [t.quote, t.monospace], color: 'var(--ce-string)' },
  { tag: [t.invalid], color: 'var(--ce-invalid)' },
]));

// Layout and state colours. Surfaces and accents come from browse.css's
// --ce-* variables, so this only says where they go.
const editorTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--ce-text)', backgroundColor: 'var(--ce-bg)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--ce-mono)', fontSize: '12.5px', lineHeight: '1.7',
    fontVariantLigatures: 'none', scrollbarColor: 'var(--ce-scrollbar) transparent',
  },
  '.cm-content': { caretColor: 'var(--ce-caret)', padding: '14px 0 40vh' },
  '.cm-line': { paddingInline: '6px 20px' },
  '.cm-cursor, .cm-dropCursor': { borderLeft: '2px solid var(--ce-caret)', marginLeft: '-1px' },
  // One surface: the gutter is the page's colour, with numbers in a quiet
  // tabular column; the current line's number lights up instead of a bar.
  '.cm-gutters': {
    backgroundColor: 'var(--ce-bg)', color: 'var(--ce-gutter)', border: 'none',
    fontVariantNumeric: 'tabular-nums', paddingLeft: '8px',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 10px', minWidth: '28px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ce-text)' },
  '.cm-activeLine': { backgroundColor: 'var(--ce-active-line)' },
  // Fold arrows only while the pointer is over the gutter.
  '.cm-foldGutter .cm-gutterElement': { padding: '0 4px', opacity: '0', transition: 'opacity 140ms ease-out', cursor: 'pointer' },
  '.cm-gutters:hover .cm-foldGutter .cm-gutterElement': { opacity: '1' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--ce-chip)', border: 'none', color: 'var(--ce-gutter)',
    borderRadius: '4px', padding: '0 6px', margin: '0 4px',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--ce-selection)',
  },
  '.cm-selectionMatch': { backgroundColor: 'var(--ce-selection-match)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'transparent', outline: '1px solid var(--ce-bracket)', borderRadius: '2px' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent', outline: '1px solid var(--ce-invalid)', borderRadius: '2px' },
  '.cm-searchMatch': { backgroundColor: 'var(--ce-match)', borderRadius: '2px' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--ce-match-current)', outline: '1px solid var(--ce-match-ring)' },
  '.cm-placeholder': { color: 'var(--ce-gutter)', fontStyle: 'italic' },
  '.cm-panels': { backgroundColor: 'var(--ce-chrome)', color: 'var(--ce-text)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--ce-line)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--ce-line)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--ce-popover)', color: 'var(--ce-text)', border: '1px solid var(--ce-line)',
    borderRadius: '8px', boxShadow: '0 12px 32px -12px rgba(0, 0, 0, 0.5)', overflow: 'hidden',
  },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--ce-mono)', fontSize: '12px', padding: '4px' },
  '.cm-tooltip-autocomplete > ul > li': { borderRadius: '5px', padding: '2px 8px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--ce-selection)', color: 'var(--ce-text)' },
});

// The file's own indentation, so Tab and auto-indent write what's there:
// tabs if most indented lines start with one, else the step its spaces use.
function detectIndent(text) {
  let tabs = 0;
  let spaced = 0;
  let two = 0;
  let four = 0;
  const lines = text.split('\n', 4000);
  for (const line of lines) {
    if (line[0] === '\t') { tabs += 1; continue; }
    const m = /^( +)\S/.exec(line);
    if (!m) continue;
    const n = m[1].length;
    spaced += 1;
    if (n % 4 === 0) four += 1;
    if (n % 2 === 0) two += 1;
  }
  if (!tabs && !spaced) return null;
  if (tabs > spaced) return { unit: '\t', label: 'Tabs' };
  const size = four === spaced ? 4 : two >= spaced * 0.8 ? 2 : 4;
  return { unit: ' '.repeat(size), label: `Spaces: ${size}` };
}

const EOL_TITLE = {
  LF: 'Line endings: LF (macOS, Linux)',
  CRLF: 'Line endings: CRLF (Windows), kept when you save',
  CR: 'Line endings: CR (classic Mac), kept when you save',
};

const caretOf = (state) => {
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  const chosen = state.selection.ranges.reduce((n, r) => n + (r.to - r.from), 0);
  return {
    line: line.number,
    col: sel.head - line.from + 1,
    chosen,
    cursors: state.selection.ranges.length,
    lines: state.doc.lines,
  };
};

/**
 * One toolbar row over the buffer. `toolbarStart` / `toolbarEnd` let the
 * host put its own status and buttons (Save, Done) in that row. Undo/Redo
 * have no buttons: ⌘Z / ⇧⌘Z (basicSetup's history keys) do it.
 *
 * @param statusBar   show the bar under the buffer: line and column,
 *                    selection, line count, indentation, line endings
 * @param lineEnding  'LF' | 'CRLF' | 'CR' for the status bar (the host
 *                    knows it; the buffer always holds LF)
 * @param encoding    the file's encoding, when the host knows it
 * @param placeholderText  shown in an empty buffer
 */
export default function CodeEditor({
  path, text, onChange, label = 'File contents', busy = false, autoFocus = true,
  toolbarStart = null, toolbarEnd = null, statusBar = false, lineEnding = null, encoding = null, placeholderText = 'Empty file. Start typing…',
}) {
  const host = useRef(null);
  const editor = useRef(null);
  const initialText = useRef(text);
  const onChangeRef = useRef(onChange);
  const labelRef = useRef(label);
  const autoFocusRef = useRef(autoFocus);
  const placeholderRef = useRef(placeholderText);
  const [wrapConfig] = useState(() => new Compartment());
  // While busy (saving) the text is read-only. Not `inert`: that took the
  // keyboard away, so after ⌘S neither typing nor ⌘F reached the editor.
  const [lockConfig] = useState(() => new Compartment());
  const [wrapping, setWrapping] = useState(false);
  const [caret, setCaret] = useState(null);
  const [indent] = useState(() => detectIndent(text || ''));
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => {
    // Packaged Tauri pages authorize inline styles with a per-page nonce.
    const styleNonce = host.current.ownerDocument.head.querySelector('style[nonce]')?.nonce;
    const view = new EditorView({
      doc: initialText.current,
      parent: host.current,
      extensions: [
        EditorView.cspNonce.of(styleNonce || ''),
        basicSetup, findBar, languageSupport(path), editorTheme, highlight, wrapConfig.of([]), lockConfig.of([]),
        indent ? indentUnit.of(indent.unit) : [],
        placeholder(placeholderRef.current),
        EditorView.contentAttributes.of({ 'aria-label': labelRef.current, spellcheck: 'false' }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          if (update.docChanged || update.selectionSet) setCaret(caretOf(update.state));
        }),
      ],
    });
    editor.current = view;
    setCaret(caretOf(view.state));
    if (autoFocusRef.current) view.focus();
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [path, wrapConfig, lockConfig, indent]);
  useEffect(() => {
    editor.current?.dispatch({ effects: lockConfig.reconfigure(busy ? EditorState.readOnly.of(true) : []) });
  }, [busy, lockConfig, path]);

  function run(action) {
    const view = editor.current;
    if (!view) return;
    if (action !== openSearchPanel) view.focus();
    action(view);
  }

  function toggleWrap() {
    const view = editor.current;
    if (!view) return;
    const next = !wrapping;
    view.dispatch({ effects: wrapConfig.reconfigure(next ? EditorView.lineWrapping : []) });
    setWrapping(next);
  }

  return (
    <div className={`code-editor${busy ? ' is-busy' : ''}`} aria-busy={busy || undefined}>
      <div className="code-editor-tools" role="group" aria-label="Text editing tools">
        {toolbarStart}
        <span className="code-editor-tools-gap" />
        <button type="button" className="code-editor-icon" disabled={busy} onClick={() => run(openSearchPanel)}
          title="Find and replace (⌘F)" aria-label="Find and replace">
          <FontAwesomeIcon icon={faMagnifyingGlass} />
        </button>
        <button type="button" className={`code-editor-icon ${wrapping ? 'on' : ''}`} aria-pressed={wrapping} disabled={busy}
          onClick={toggleWrap} title={wrapping ? 'Wrap lines: on' : 'Wrap lines: off'} aria-label="Wrap lines">
          <FontAwesomeIcon icon={faTurnDown} rotation={90} />
        </button>
        {toolbarEnd && <span className="code-editor-tools-sep" aria-hidden="true" />}
        {toolbarEnd}
      </div>
      <div className="code-editor-buffer" ref={host} />
      {statusBar && caret && (
        <div className="code-editor-status" aria-label="Editor status">
          <span className="ces-item">Ln {caret.line}, Col {caret.col}</span>
          {caret.chosen > 0 && (
            <span className="ces-item">
              {caret.chosen.toLocaleString()} selected{caret.cursors > 1 ? ` · ${caret.cursors} cursors` : ''}
            </span>
          )}
          {!caret.chosen && caret.cursors > 1 && <span className="ces-item">{caret.cursors} cursors</span>}
          <span className="ces-gap" />
          <span className="ces-item ces-extra">{caret.lines.toLocaleString()} {caret.lines === 1 ? 'line' : 'lines'}</span>
          {indent && <span className="ces-item ces-extra">{indent.label}</span>}
          {lineEnding && <span className="ces-item" title={EOL_TITLE[lineEnding]}>{lineEnding}</span>}
          {encoding && <span className="ces-item ces-extra">{encoding}</span>}
        </div>
      )}
    </div>
  );
}
