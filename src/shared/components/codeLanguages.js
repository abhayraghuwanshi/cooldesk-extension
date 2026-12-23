import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';

// What CodeEditor knows about a file's language: its name (for the editor's
// toolbar) and, for the ones it colours, the CodeMirror support to load.

const LANGUAGES = {
  ts: ['TypeScript', () => javascript({ typescript: true })],
  mts: ['TypeScript', () => javascript({ typescript: true })],
  cts: ['TypeScript', () => javascript({ typescript: true })],
  tsx: ['TypeScript JSX', () => javascript({ typescript: true, jsx: true })],
  jsx: ['JavaScript JSX', () => javascript({ jsx: true })],
  js: ['JavaScript', () => javascript()],
  mjs: ['JavaScript', () => javascript()],
  cjs: ['JavaScript', () => javascript()],
  html: ['HTML', () => html()],
  htm: ['HTML', () => html()],
  css: ['CSS', () => css()],
  json: ['JSON', () => json()],
  md: ['Markdown', () => markdown()],
  markdown: ['Markdown', () => markdown()],
};
// Named, though not coloured, so the status bar can still say what it is.
const NAMES = {
  txt: 'Plain text', log: 'Log', py: 'Python', rs: 'Rust', go: 'Go', rb: 'Ruby', java: 'Java', kt: 'Kotlin',
  swift: 'Swift', c: 'C', h: 'C header', cpp: 'C++', cs: 'C#', php: 'PHP', sh: 'Shell', zsh: 'Shell', bash: 'Shell',
  yml: 'YAML', yaml: 'YAML', toml: 'TOML', ini: 'INI', xml: 'XML', svg: 'SVG', sql: 'SQL', csv: 'CSV', tsv: 'TSV',
  env: 'Env', scss: 'SCSS', less: 'Less', vue: 'Vue', svelte: 'Svelte', lua: 'Lua', dockerfile: 'Dockerfile',
};

function extensionOf(path = '') {
  const name = path.split(/[/\\]/).pop() || '';
  if (/^dockerfile$/i.test(name)) return 'dockerfile';
  if (/^\.env(\.|$)/i.test(name)) return 'env';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** The editor's name for a file's language ("JavaScript", "Plain text"). */
export function languageName(path) {
  const ext = extensionOf(path);
  return LANGUAGES[ext]?.[0] || NAMES[ext] || (ext ? ext.toUpperCase() : 'Plain text');
}

/** CodeMirror language support for the file, or none (plain text). */
export function languageSupport(path) {
  return LANGUAGES[extensionOf(path)]?.[1]() || [];
}
