import { faArrowUpRightFromSquare, faBroom, faLocationArrow, faMagnifyingGlass, faRobot, faRotateRight, faTableColumns, faTerminal, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import '@xterm/xterm/css/xterm.css';
import './terminal.css';
import { TabTitle } from '../../shared/components/TabTitle';
import { AppMark } from '../../shared/components/AppMark';
import { quotePath } from './runInTerminal';
import { diagnosticPaths, explainCommandFailure, registerCommandBlocks } from './commandBlocks';
import { TerminalSearch } from './TerminalSearch';
import { createUrlScanner, serverChips } from './shellServers';
import { findAgentPrompt, findPermissionNotice, moveKeys, screenLines } from './agentPrompt';
import { webglSwitch } from './webglSwitch';

// A Browse tab running a real shell (src-tauri/src/terminal.rs) drawn by
// xterm.js. The shell lives as long as the tab is mounted: switching tabs
// only hides it, closing the tab ends it. Tabs restored after a restart
// start a fresh shell in the same folder.

/** Terminal output as terminal.rs sends it (base64) to bytes for xterm. */
const fromBase64 = Uint8Array.fromBase64
  ? (text) => Uint8Array.fromBase64(text)
  : (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const IS_MAC = /Mac/.test(navigator.platform);
// WebGL draws the terminal; set localStorage `cooldesk.terminal.renderer` to
// 'dom' to use xterm's DOM renderer instead (read when a terminal starts).
const webglWanted = () => {
  try { return localStorage.getItem('cooldesk.terminal.renderer') !== 'dom'; } catch { return true; }
};
// The WebGL renderer's class, once the first terminal has imported it: kept
// so a terminal coming back on screen takes WebGL back synchronously, before
// anything re-fits it (webglSwitch.js).
let WebglAddonClass = null;
// Off screen this long, a terminal drops WebGL (its GPU memory). Quick tab
// switches never get there.
const GPU_PARK_MS = 10000;

const baseName = (p) => p.split(/[/\\]/).filter(Boolean).pop() || p;

// A tab's shell outlives its TerminalTab being remounted: a page reload
// (terminal.rs keeps it running), a hot update re-running this component's
// effects in a dev build, StrictMode's second mount, a tab moving between
// the strip and a tile. The new mount asks for it back (terminal_open with
// attach) and gets its screen replayed. Kept on globalThis, so a hot-updated
// copy of this module sees what the old copy left; a reload starts afresh.
//
// Tabs whose shell this page has asked for: the first ask may find one
// running from before a reload; later ones (a restart) start a new shell.
const askedTabs = (globalThis.__kazeAskedShellTabs ||= new Set());
// Shells whose tab went away just now: closed after REMOUNT_GRACE_MS unless
// a mount of the same tab takes them first. tabId -> timer.
const pendingCloses = (globalThis.__kazePendingShellCloses ||= new Map());
// Each open of a tab's shell, numbered: an open that finished after a newer
// one began leaves the shell to the newer one. tabId -> number.
const shellOwners = (globalThis.__kazeShellOwners ||= new Map());
const REMOUNT_GRACE_MS = 3000;

function closeShellLater(tabId, id) {
  clearTimeout(pendingCloses.get(tabId));
  pendingCloses.set(tabId, setTimeout(() => {
    pendingCloses.delete(tabId);
    invoke('terminal_close', { id }).catch(() => { });
  }, REMOUNT_GRACE_MS));
}

async function invoke(cmd, args) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(cmd, args);
}

// Colours follow Browse's light/dark tokens (read off the element, whose CSS
// colour is --bv-text): a dark ink means the light theme.
// Pure black is the browser's default text colour, i.e. Browse's styles
// haven't applied yet (a terminal created in the same frame as its tab, a
// hidden multi-view tile): that reads as "light theme" and painted a white
// terminal for good — so treat it as unknown and stay dark until re-checked
// (syncTheme, once laid out and each time the tab is shown).
function syncTheme(term, el) {
  if (!term || !el) return;
  const next = themeFor(el);
  const current = term.options.theme;
  if (Object.keys(next).some(key => current?.[key] !== next[key])) term.options.theme = next;
}

// The palette in use is light (find's highlights follow it).
function lightPalette(term) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(term?.options.theme?.background || '');
  if (!m) return false;
  const [r, g, b] = m.slice(1).map(h => parseInt(h, 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.5;
}

function themeFor(el) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(el).color);
  const unstyled = !m || (m[1] === '0' && m[2] === '0' && m[3] === '0');
  const light = !unstyled && (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) / 255 < 0.5;
  const styles = getComputedStyle(el);
  const background = styles.getPropertyValue('--terminal-background').trim();
  const foreground = styles.getPropertyValue('--terminal-foreground').trim();
  const accent = styles.getPropertyValue('--bv-accent').trim() || '#60a5fa';
  return light ? {
    background: background || '#fbfbfc', foreground: foreground || '#1f2328', cursor: accent, cursorAccent: background || '#fbfbfc',
    selectionBackground: 'rgba(96, 165, 250, 0.28)',
    black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#9a6700', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
    brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#7d4e00', brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f',
  } : {
    background: background || '#0d0f16', foreground: foreground || '#d7dae0', cursor: accent, cursorAccent: background || '#0d0f16',
    selectionBackground: 'rgba(148, 163, 184, 0.3)',
    black: '#1c1f26', red: '#f87171', green: '#4ade80', yellow: '#facc15', blue: '#60a5fa', magenta: '#c084fc', cyan: '#22d3ee', white: '#d7dae0',
    brightBlack: '#5c6370', brightRed: '#fca5a5', brightGreen: '#86efac', brightYellow: '#fde68a', brightBlue: '#93c5fd', brightMagenta: '#d8b4fe', brightCyan: '#67e8f9', brightWhite: '#ffffff',
  };
}

/**
 * @param tabId       Browse tab id (shell ids derive from it)
 * @param cwd         folder the shell starts in (home if missing)
 * @param active      this tab is on screen: fit and focus
 * @param onTitle     (title) → the tab's title (from the shell, else the folder)
 * @param onOpenUrl   (url) → open a link printed in the terminal
 * @param variant     'tab' (main view, full toolbar) | 'panel' (the drawer:
 *                    a slim bar, plus "cd" to the folder you're viewing)
 * @param filesPath   panel: that folder, for the cd button
 * @param onPopOut    panel: (cwd) → open a terminal tab in the main view
 * @param onHide      panel: hide the drawer (the shell keeps running)
 * @param run         a command typed in once the shell starts (and again on
 *                    Restart) — a project's dev server, build, tests…
 * @param input       { text, n }: typed into the running shell (followed by
 *                    Enter) each time n changes; held until the shell starts
 * @param compact     a very narrow terminal (the docked sidebar): smaller
 *                    text and a bare `>` prompt (terminal.rs)
 * @param onExit      (code | null) → the shell ended with `code`; null when a
 *                    (new) shell starts — lets a host show running vs exited
 * @param reportTools / onTools  multi view: this shell's controls for the
 *                    bar's shell tools (ShellToolStrip), reported while set
 * @param onOpenServer (url) → open a dev server this shell started (its chip,
 *                    see shellServers.js) — Browse puts it beside the shell;
 *                    without it the chip opens it like a link (onOpenUrl)
 * @param agent       the AI CLI running in this shell (Browse's terminal_agents
 *                    poll), or null: while one runs, its servers are looked
 *                    for every few seconds, as its output may never show the
 *                    address (a TUI folds it away; opencode's run elsewhere)
 * @param onPrompt    (prompt|null) → the agent's permission question on screen
 *                    (agentPrompt.js), with answer(index) → Promise<bool>
 *                    that picks that option, or null once it's gone
 * @param onAttention (bool) → true when something in this terminal asks for
 *                    you while the tab is off screen (a bell, or a desktop-
 *                    notification escape: Claude Code, Codex… waiting for
 *                    input); false once the tab is shown again
 * @param gpu         drawn on screen at full size (not hidden, not a scaled
 *                    Multi view card): keeps the WebGL renderer. Defaults to
 *                    `active`. Off screen a while, it falls back to the DOM
 *                    renderer to free GPU memory (webglSwitch.js).
 */
// The home folder, asked once for every shell.
let homeAsk = null;
function useHomeDir() {
  const [home, setHome] = useState(null);
  useEffect(() => {
    let live = true;
    homeAsk ||= import('@tauri-apps/api/path')
      .then(m => m.homeDir())
      .then(h => (h ? h.replace(/[\\/]+$/, '') || h : null))
      .catch(() => null);
    homeAsk.then(h => { if (live) setHome(h); });
    return () => { live = false; };
  }, []);
  return home;
}
/** `~` or `~/x` with the home folder in place of `~` (left as is until it's known). */
function withHome(path, home) {
  if (!path || !home || !/^~(?=$|[\\/])/.test(path)) return path;
  return home + path.slice(1);
}

export function TerminalTab({ tabId, cwd, run = null, envKeys = null, input = null, compact = false, active, gpu: gpuProp, onTitle, onOpenUrl, onOpenServer, agent = null, onPrompt = null, onOpenPath, variant = 'tab', filesPath = null, onPopOut, onHide, onExit, onAttention, reportTools = false, onTools, toolbarStart = null, toolbarControls = null, sidebarPanel = false }) {
  const hostRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const [exited, setExited] = useState(null);   // exit code once the shell ends
  const [generation, setGeneration] = useState(0); // bump to restart the shell
  // What the running shell was started with: the shell effect's cleanup
  // compares, to tell a restart (or a new folder) from the tab going away.
  const shellKey = [generation, tabId, cwd, run, compact, variant].join('\u0001');
  const shellKeyRef = useRef(shellKey);
  shellKeyRef.current = shellKey;
  const [error, setError] = useState(null);
  const [title, setTitle] = useState(null); // the shell's own title (panel bar)
  const [commandBlock, setCommandBlock] = useState(null);
  const [commandFeedback, setCommandFeedback] = useState('');
  const [search, setSearch] = useState(null); // the SearchAddon, once loaded
  const [find, setFind] = useState(null); // open: { text, n } (TerminalSearch)
  const shellIdRef = useRef(null); // the running shell, for the panel's cd
  const pendingInputRef = useRef(null); // input sent before the shell started
  const onTitleRef = useRef(onTitle);
  onTitleRef.current = onTitle;
  const onOpenUrlRef = useRef(onOpenUrl);
  onOpenUrlRef.current = onOpenUrl;
  const onOpenServerRef = useRef(onOpenServer);
  onOpenServerRef.current = onOpenServer;
  // Dev servers this shell's programs listen on: [{ port, url, process }].
  const [servers, setServers] = useState([]);
  const serversRef = useRef(servers);
  serversRef.current = servers;
  const serverCheckRef = useRef(null); // (soon) → ask terminal.rs again
  // An agent's permission question on screen (agentPrompt.js), reported to
  // Browse for Home's Shells card and answered from there: the menu's cursor
  // is moved to the option and Enter pressed, each step only while the same
  // question is still up, so a click never lands on something else.
  const agentRef = useRef(agent);
  agentRef.current = agent;
  const onPromptRef = useRef(onPrompt);
  onPromptRef.current = onPrompt;
  const promptSigRef = useRef(null);
  const promptTimerRef = useRef(0);
  const readPrompt = () => {
    const lines = screenLines(termRef.current);
    return findAgentPrompt(lines) || findPermissionNotice(lines);
  };
  const answerPrompt = async (signature, index) => {
    const term = termRef.current;
    const id = shellIdRef.current;
    const now = term && id ? readPrompt() : null;
    if (!now || now.signature !== signature || !now.options[index]) return false;
    const send = data => invoke('terminal_write', { id, data });
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    // One key per write: a TUI can misread several arriving together.
    for (const key of moveKeys(now, index, term.modes?.applicationCursorKeysMode)) {
      await send(key);
      await pause(60);
    }
    await pause(150);
    const moved = readPrompt();
    if (!moved || moved.signature !== signature || moved.selected !== index || shellIdRef.current !== id) return false;
    await send('\r');
    return true;
  };
  const scanPromptRef = useRef(null);
  scanPromptRef.current = () => {
    clearTimeout(promptTimerRef.current);
    promptTimerRef.current = setTimeout(() => {
      const found = agentRef.current && termRef.current ? readPrompt() : null;
      const signature = found?.signature ?? null;
      if (signature === promptSigRef.current) return;
      promptSigRef.current = signature;
      onPromptRef.current?.(found ? { ...found, answer: index => answerPrompt(found.signature, index) } : null);
    }, 250);
  };
  // An agent started or ended here: look now.
  useEffect(() => { scanPromptRef.current?.(); }, [agent]);
  // "Share with agents": MCP's terminal_output may read this shell
  // (terminal.rs). Off for every new shell, never saved.
  const [shared, setShared] = useState(false);
  const toggleShareRef = useRef(null); // for the multi view's tool strip
  const onOpenPathRef = useRef(onOpenPath);
  onOpenPathRef.current = onOpenPath;
  const envKeysRef = useRef(envKeys);
  envKeysRef.current = envKeys;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const onAttentionRef = useRef(onAttention);
  onAttentionRef.current = onAttention;
  const activeRef = useRef(active);
  activeRef.current = active;
  const flaggedRef = useRef(false);
  // WebGL only while on screen (webglSwitch.js).
  const gpu = gpuProp ?? active ?? true;
  const glRef = useRef(null);
  glRef.current ||= webglSwitch({ create: () => (WebglAddonClass ? new WebglAddonClass() : null), wanted: webglWanted });

  // xterm itself: once per tab.
  useEffect(() => {
    const host = hostRef.current;
    let disposed = false;
    let cleanup = () => { };
    (async () => {
      const [{ Terminal }, { FitAddon }, { WebLinksAddon }, { Unicode11Addon }, { SearchAddon }] = await Promise.all([
        import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/addon-web-links'), import('@xterm/addon-unicode11'),
        import('@xterm/addon-search'),
      ]);
      if (disposed) return;
      const term = new Terminal({
        fontFamily: '"SF Mono", Menlo, Monaco, Consolas, "DejaVu Sans Mono", monospace',
        fontSize: compact ? 11.5 : 13,
        lineHeight: 1.15,
        cursorBlink: true,
        scrollback: 10000,
        macOptionIsMeta: true,
        macOptionClickForcesSelection: true,
        theme: themeFor(host),
        allowProposedApi: true, // unicode11 sets term.unicode.activeVersion
      });
      // Modern TUIs (Claude Code, etc.) assume Unicode 11 widths for ❯ ⏵ and
      // emoji; xterm's default v6 table miscounts them and the cursor drifts.
      term.loadAddon(new Unicode11Addon());
      term.unicode.activeVersion = '11';
      const fit = new FitAddon();
      term.loadAddon(fit);
      // No fit while WebGL is parked: the DOM renderer's cells are wider, so
      // a fit then would resize the shell, and again once WebGL is back. It
      // runs when the terminal is on screen again (webglSwitch.js).
      const rawFit = fit.fit.bind(fit);
      fit.fit = () => { if (!glRef.current.holdFit()) rawFit(); };
      term.loadAddon(new WebLinksAddon((e, url) => {
        e.preventDefault();
        onOpenUrlRef.current?.(url);
      }));
      const searchAddon = new SearchAddon({ highlightLimit: 2000 });
      term.loadAddon(searchAddon);
      term.open(host);
      setSearch(searchAddon);
      const commandBlocks = variant === 'tab' ? registerCommandBlocks(term, block => {
        setCommandFeedback('');
        setCommandBlock(block);
      }) : null;
      const listings = [];
      const diagnosticDirectories = new Map();
      const commitLinks = new Map();
      let pendingListing;
      const listingMarkers = term.parser.registerOscHandler(633, data => {
        if (data.startsWith('cooldesk-ls;') && onOpenPathRef.current) {
          pendingListing?.start.dispose();
          pendingListing = undefined;
          const mode = data.slice('cooldesk-ls;'.length);
          const flags = /^[01]{1,2};/.exec(mode)?.[0] || '';
          const long = flags[0] === '1';
          const recursive = flags[1] === '1';
          const payload = mode.slice(flags.length);
          const separator = flags.length === 3 ? payload.indexOf(';') : -1;
          const heading = separator >= 0 ? payload.slice(0, separator).replace(/%3B/g, ';').replace(/%25/g, '%') : '.';
          const path = payload.slice(separator + 1);
          const start = term.registerMarker();
          if (start && path.startsWith('/')) pendingListing = { start, path, long, recursive, heading };
          else start?.dispose();
          return true;
        }
        if (data === 'cooldesk-ls-end') {
          const listing = pendingListing;
          pendingListing = undefined;
          const end = listing && term.registerMarker();
          if (end) {
            listings.push({
              ...listing, end,
              directories: new Map(),
            });
            if (listings.length > 32) {
              const oldest = listings.shift();
              oldest.start.dispose();
              oldest.end.dispose();
            }
          } else listing?.start.dispose();
          return true;
        }
        return false;
      });
      const fileLinks = term.registerLinkProvider({
        provideLinks(lineNumber, callback) {
          const row = lineNumber - 1;
          const listing = listings.find(item => !item.end.isDisposed &&
            row >= Math.max(0, item.start.line) && row < item.end.line);
          const line = term.buffer.active.getLine(row);
          if (!line) { callback(undefined); return; }
          const text = line.translateToString(true);
          const columns = [];
          for (let i = 0; i < line.length && columns.length < text.length; i++) {
            const cell = line.getCell(i);
            if (!cell?.getWidth()) continue;
            for (let k = 0; k < (cell.getChars() || ' ').length; k++) columns.push(i + 1);
          }
          if (!listing) {
            const cwd = commandBlocks?.cwdAt(row);
            const candidates = cwd && onOpenPathRef.current ? diagnosticPaths(text) : [];
            const commit = cwd && onOpenUrlRef.current ? /^(?:commit\s+)?([a-f0-9]{7,40})(?:\s|$)/i.exec(text) : null;
            if (!candidates.length && !commit) { callback(undefined); return; }
            const fileCandidates = candidates.map(async ({ path, index }) => {
              const absolute = path.startsWith('/') ? path : `${cwd}/${path}`;
              const slash = absolute.lastIndexOf('/');
              const parent = absolute.slice(0, slash) || '/';
              if (!diagnosticDirectories.has(parent)) {
                if (diagnosticDirectories.size >= 64) diagnosticDirectories.delete(diagnosticDirectories.keys().next().value);
                diagnosticDirectories.set(parent, invoke('list_dir', { path: parent }).catch(() => []));
              }
              const items = await diagnosticDirectories.get(parent);
              const file = items.find(item => !item.is_dir && baseName(item.path) === absolute.slice(slash + 1));
              const x = columns[index];
              const last = columns[index + path.length - 1];
              if (!file || !x || !last) return null;
              return {
                text: path,
                range: { start: { x, y: lineNumber }, end: { x: last, y: lineNumber } },
                activate: event => { event.preventDefault(); onOpenPathRef.current?.(file.path, false); },
              };
            });
            if (commit) {
              const hash = commit[1];
              const key = `${cwd}\0${hash}`;
              if (!commitLinks.has(key)) {
                if (commitLinks.size >= 128) commitLinks.delete(commitLinks.keys().next().value);
                commitLinks.set(key, invoke('terminal_commit_link', { cwd, hash }).catch(() => null));
              }
              const index = text.indexOf(hash);
              fileCandidates.push(commitLinks.get(key).then(url => url ? {
                text: hash,
                range: { start: { x: columns[index], y: lineNumber }, end: { x: columns[index + hash.length - 1], y: lineNumber } },
                activate: event => { event.preventDefault(); onOpenUrlRef.current?.(url); },
              } : null));
            }
            Promise.all(fileCandidates).then(links => {
              const stillCurrent = !disposed && term.buffer.active.getLine(row)?.translateToString(true) === text;
              callback(stillCurrent ? links.filter(Boolean) : undefined);
            });
            return;
          }
          let directory = listing.path;
          if (listing.recursive) {
            const buffer = term.buffer.active;
            const prefix = listing.heading.replace(/\/+$/, '');
            let foundHeading = false;
            for (let i = row; i > listing.start.line && i >= 0; i--) {
              const heading = buffer.getLine(i)?.translateToString(true);
              if (!heading?.startsWith(`${prefix}/`) || !heading.endsWith(':') ||
                  (i > 0 && buffer.getLine(i - 1)?.translateToString(true) !== '')) continue;
              if (i === row) { callback(undefined); return; }
              const suffix = heading.slice(prefix.length + 1, -1).replace(/^\/+/, '');
              if (suffix.split('/').some(part => !part || part === '.' || part === '..')) {
                callback(undefined);
                return;
              }
              directory = `${listing.path.replace(/\/+$/, '')}/${suffix}`;
              foundHeading = true;
              break;
            }
            if (listing.start.isDisposed && !foundHeading) { callback(undefined); return; }
            if (row === listing.start.line && text === `${prefix || '/'}:`) { callback(undefined); return; }
          }
          if (!listing.directories.has(directory)) {
            if (listing.directories.size >= 128) listing.directories.delete(listing.directories.keys().next().value);
            listing.directories.set(directory, invoke('list_dir', { path: directory }).then(items =>
              new Map(items.map(item => [baseName(item.path), item]))).catch(() => new Map()));
          }
          listing.directories.get(directory).then(entries => {
            if (disposed || listing.end.isDisposed ||
                row < Math.max(0, listing.start.line) || row >= listing.end.line ||
                term.buffer.active.getLine(row)?.translateToString(true) !== text) {
              callback(undefined);
              return;
            }
            const links = [];
            const matches = [];
            const names = [...entries.keys()].sort((a, b) => b.length - a.length);
            if (listing.long) {
              if (/^[bcdlps-][rwxstST-]{9}/.test(text)) {
                const filename = text.replace(/ -> .*$/, '');
                const name = names.find(candidate => filename.endsWith(` ${candidate}`) ||
                  /[\/@*|=]$/.test(filename) && filename.slice(0, -1).endsWith(` ${candidate}`));
                if (name) matches.push({ name, index: filename.lastIndexOf(name) });
              }
            } else {
              // Columns are padded to their widest name plus one space (BSD
              // ls with color), so the widest entry in a column is followed by
              // a single space: accept that when another entry starts there.
              const endsEntry = end => {
                const gap = /^(?:[\/@*|=])?( *)/.exec(text.slice(end));
                if (end + gap[0].length >= text.length || gap[1].length >= 2) return true;
                const next = end + gap[0].length;
                return gap[1].length === 1 && names.some(candidate => text.startsWith(candidate, next));
              };
              let index = text.search(/\S/);
              while (index >= 0 && index < text.length) {
                const name = names.find(candidate => text.startsWith(candidate, index) &&
                  endsEntry(index + candidate.length));
                if (!name) {
                  const gap = / {2,}/.exec(text.slice(index));
                  if (!gap) break;
                  index += gap.index + gap[0].length;
                  continue;
                }
                matches.push({ name, index });
                index += name.length;
                if (/[\/@*|=]/.test(text[index] || '')) index++;
                while (text[index] === ' ') index++;
              }
            }
            for (const { name, index } of matches) {
              const item = entries.get(name);
              const x = columns[index];
              const last = columns[index + name.length - 1];
              if (!x || !last) continue;
              links.push({
                text: name,
                range: { start: { x, y: lineNumber }, end: { x: last, y: lineNumber } },
                activate: event => {
                  event.preventDefault();
                  onOpenPathRef.current?.(item.path, item.is_dir);
                },
              });
            }
            callback(links.length ? links : undefined);
          });
        },
      });
      // A command ended while a server chip is up: the server may have been
      // what ended (Ctrl-C on `npm run dev`). Registered after the other 633
      // handlers so it sees the mark first; false passes it on to them.
      const serverMarks = term.parser.registerOscHandler(633, data => {
        if (data.startsWith('cooldesk-command-end;') && serversRef.current.length) serverCheckRef.current?.();
        return false;
      });
      // WebGL renderer: faster with an agent's streaming output, and block
      // and box characters (TUI logos, borders) join up — the DOM renderer
      // leaves gaps between rows at this line height. It was off for a while
      // to test whether it garbled TUIs on resize and kept opencode from
      // drawing: replaying recorded opencode and Claude Code sessions in
      // WKWebView, resizes and a terminal created hidden included, drew the
      // same as the DOM renderer, from identical buffers. The resize mess was
      // the SIGWINCH storm (debounced below). A lost context (WebKit caps how
      // many a page may hold: many shell tabs) drops back to the DOM renderer.
      // Off screen a while, it's dropped again to free GPU memory and taken
      // back when shown (webglSwitch.js, the layout effect below).
      if (webglWanted()) {
        try {
          WebglAddonClass ||= (await import('@xterm/addon-webgl')).WebglAddon;
          if (!disposed) glRef.current.attach(term);
        } catch { /* DOM renderer is fine */ }
      }
      // ⌘K clears, as in Terminal.app; ⌘F finds (the host's key listener
      // opens the bar); other ⌘ combos are the app's.
      term.attachCustomKeyEventHandler((e) => {
        if (e.type === 'keydown' && IS_MAC && e.metaKey && e.key.toLowerCase() === 'k') {
          term.clear();
          return false;
        }
        if (IS_MAC && e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') return false;
        // Ctrl+` toggles the terminal drawer (the app's), not a key for the shell.
        if (e.ctrlKey && e.key === '`') return false;
        return true;
      });
      const offTitle = term.onTitleChange(t => {
        if (!t) return;
        setTitle(t);
        onTitleRef.current?.(t);
      });
      // "Needs you": an agent waiting on a prompt rings the bell or sends a
      // desktop-notification escape (OSC 9 iTerm2, OSC 777 urxvt/Ghostty,
      // OSC 99 kitty). Only a tab you can't see is flagged; a bell while
      // you're typing (tab completion) is just a bell. Nothing is answered
      // for you — the flag only points at the tab.
      const flag = () => {
        if (activeRef.current || flaggedRef.current) return;
        flaggedRef.current = true;
        onAttentionRef.current?.(true);
      };
      const offBell = term.onBell(flag);
      const oscs = [
        // OSC 9;4;… is a progress bar (ConEmu / Windows Terminal), not a notification.
        term.parser.registerOscHandler(9, (data) => { if (!data.startsWith('4;')) flag(); return true; }),
        term.parser.registerOscHandler(777, (data) => { if (data.startsWith('notify')) flag(); return true; }),
        // OSC 99 with p=? asks which notification features the terminal has
        // (opencode sends it at start) — a question, not a notification.
        term.parser.registerOscHandler(99, (data) => {
          if (!/(^|:)p=\?(:|;|$)/.test(data.split(';')[0])) flag();
          return true;
        }),
      ];
      termRef.current = term;
      fitRef.current = fit;
      try { fit.fit(); } catch { /* not laid out yet */ }
      requestAnimationFrame(() => syncTheme(term, host));

      // Re-fit whenever the tab's box changes (window, side panel, focus mode).
      // Laid out for the first time (a hidden tile shown) is also when its
      // styles are surely in, so the colours are re-checked then too.
      //
      // Debounced: focus mode, window full screen and the side panel animate
      // the box (CSS width transitions), firing this every frame. Each fit is
      // a SIGWINCH, and a TUI like Claude Code redraws for every one while
      // xterm reflows underneath it — the redraws land at stale widths and
      // leave stacked prompt fragments. Fit once the box has settled. A box
      // coming out of hiding (zero size before) fits at once, so it never
      // shows at the wrong size.
      let fitTimer = 0;
      let wasHidden = host.offsetWidth === 0 || host.offsetHeight === 0;
      const refit = () => {
        fitTimer = 0;
        if (host.offsetWidth === 0 || host.offsetHeight === 0) return;
        // No theme re-sync here: a resize never changes the palette, and
        // resetting the theme mid-resize forces a full redraw on top of the
        // reflow a TUI is already redrawing for. Showing the tab and body
        // class/style changes still re-sync it.
        try { fit.fit(); } catch { /* ignore */ }
      };
      const ro = new ResizeObserver(() => {
        const hidden = host.offsetWidth === 0 || host.offsetHeight === 0;
        if (hidden) { wasHidden = true; return; }
        clearTimeout(fitTimer);
        if (wasHidden) { wasHidden = false; refit(); return; }
        fitTimer = setTimeout(refit, 150);
      });
      ro.observe(host);
      const themeObserver = new MutationObserver(() => syncTheme(term, host));
      themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
      setGeneration(g => g + 1);
      cleanup = () => {
        clearTimeout(fitTimer);
        ro.disconnect();
        themeObserver.disconnect();
        offTitle.dispose();
        offBell.dispose();
        oscs.forEach(o => o.dispose());
        listingMarkers.dispose();
        serverMarks.dispose();
        fileLinks.dispose();
        commandBlocks?.dispose();
        glRef.current.detach();
        term.dispose();
        termRef.current = null;
        setSearch(null);
      };
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once per tab; compact never changes

  // WebGL only while on screen. Shown: take it back now, in a layout effect,
  // so it's in place before the ResizeObserver re-fits a tab coming out of
  // display: none; then run any fit held while parked. Off screen for
  // GPU_PARK_MS: drop it (the shell and its size are untouched).
  useLayoutEffect(() => {
    if (generation === 0) return undefined; // no xterm yet
    const gl = glRef.current;
    if (gpu) {
      if (gl.unpark()) {
        try { fitRef.current?.fit(); } catch { /* not laid out yet */ }
      }
      return undefined;
    }
    const timer = setTimeout(() => gl.park(), GPU_PARK_MS);
    return () => clearTimeout(timer);
  }, [gpu, generation]);

  // The shell: started once xterm exists, and again on restart.
  useEffect(() => {
    const term = termRef.current;
    if (!term || generation === 0) return undefined;
    const id = `${tabId}-${generation}`;
    let alive = true;
    // Cleanup's verdict: close at once (restarted, other folder) or after the
    // grace (gone, or about to be remounted).
    let closeNow = false;
    setExited(null);
    setError(null);
    setCommandBlock(null);
    setServers([]);
    setShared(false);
    if (promptSigRef.current) {
      promptSigRef.current = null;
      onPromptRef.current?.(null);
    }
    onExitRef.current?.(null);
    const subs = [];
    // Dev servers: a local address in the output (shellServers.js) asks
    // terminal.rs which ports this shell's own programs listen on; the chips
    // are that answer. Asked again when a command ends and now and then
    // while one is up, so a chip goes when its server stops.
    const printed = new Map(); // port → the address the shell printed
    const scan = createUrlScanner();
    const decoder = new TextDecoder();
    let serverTimer = 0;
    let retries = 0;
    const checkServers = () => {
      serverTimer = 0;
      invoke('terminal_servers', { id }).then(list => {
        if (!alive) return;
        const next = serverChips(list, printed);
        setServers(prev => (prev.length === next.length && prev.every((s, i) => s.port === next[i].port && s.url === next[i].url) ? prev : next));
        // Some servers print their address a moment before they listen.
        if (retries > 0 && [...printed.keys()].some(port => !list.some(s => s.port === port))) {
          retries -= 1;
          serverTimer = setTimeout(checkServers, 2000);
        }
      }).catch(() => { });
    };
    const soon = (ms = 300) => {
      clearTimeout(serverTimer);
      serverTimer = setTimeout(checkServers, ms);
    };
    serverCheckRef.current = soon;
    (async () => {
      const { Channel } = await import('@tauri-apps/api/core');
      if (!alive) return;
      let position = 0;
      let ended = false;
      let checking = false;
      let lastOutputAt = 0;
      let output;
      const write = (bytes) => {
        if (!bytes.length) return;
        term.write(bytes);
        lastOutputAt = performance.now();
        if (agentRef.current || promptSigRef.current) scanPromptRef.current?.();
        const urls = scan(decoder.decode(bytes, { stream: true }));
        if (urls.length) {
          urls.forEach(u => printed.set(u.port, u.url));
          retries = 2;
          soon(400);
        }
      };
      const accept = (msg) => {
        if (typeof msg.data === 'string') {
          if (msg.offset > position) return;
          const bytes = fromBase64(msg.data).subarray(position - msg.offset);
          position += bytes.length;
          write(bytes);
        } else if (typeof msg.exit === 'number') {
          ended = true;
          term.write(`\r\n\x1b[2m[Process exited${msg.exit ? ` with code ${msg.exit}` : ''} — press Enter to start a new shell]\x1b[0m\r\n`);
          setExited(msg.exit);
          onExitRef.current?.(msg.exit);
        }
      };
      const connect = () => {
        let pending = [];
        const channel = new Channel((msg) => {
          if (!alive || (!pending && channel !== output)) return;
          if (pending) pending.push(msg);
          else accept(msg);
        });
        return {
          channel,
          ready(snapshot, from = 0) {
            if (snapshot?.reset && snapshot.offset >= position) {
              term.write('\x1bc');
              position = snapshot.offset;
              write(fromBase64(snapshot.data));
            } else if (snapshot && !snapshot.reset) {
              accept({ offset: from, data: snapshot.data });
            }
            pending.forEach(accept);
            pending = null;
          },
        };
      };
      const first = connect();
      output = first.channel;
      // The native log keeps receiving bytes even if a missed callback
      // stalls Tauri's ordered channel. Check quiet, visible terminals and
      // recover from their last byte without replaying the part already drawn.
      const checkOutput = async () => {
        if (!activeRef.current || ended || checking || performance.now() - lastOutputAt < 450) return;
        checking = true;
        try {
          const expected = await invoke('terminal_output_position', { id });
          if (!alive || ended || expected == null || expected <= position) return;
          const previous = output;
          const next = connect();
          const from = position;
          try {
            const snapshot = await invoke('terminal_restore_output', {
              id, offset: from, previousId: previous.id, output: next.channel,
            });
            if (!alive) return;
            output = next.channel;
            next.ready(snapshot, from);
            previous.cleanupCallback();
          } catch {
            next.channel.cleanupCallback();
          }
        } catch { /* The shell may have just closed. */ }
        finally { checking = false; }
      };
      // A mount just after this tab's last one went: take its shell over.
      const handedOver = pendingCloses.has(tabId);
      clearTimeout(pendingCloses.get(tabId));
      pendingCloses.delete(tabId);
      const attach = handedOver || !askedTabs.has(tabId);
      askedTabs.add(tabId);
      const owner = (shellOwners.get(tabId) || 0) + 1;
      shellOwners.set(tabId, owner);
      let opened;
      try {
        // Short prompt everywhere but the drawer: the sidebar is narrow, and
        // a Browse tab shows the shell's folder in its header instead (from
        // the title the short prompt sets — terminal.rs ZSH_RC_TAIL), so a
        // long path or themed prompt doesn't eat every line. Text size is
        // `compact` alone.
        opened = await invoke('terminal_open', {
          id, cwd: cwd || null, cols: term.cols, rows: term.rows, compact: compact || variant === 'tab',
          // A workspace's keys: names only; terminal.rs reads the values.
          envKeys: envKeysRef.current?.names?.length ? envKeysRef.current : null,
          output, attach,
        });
      } catch (err) {
        if (alive) setError(String(err));
        return;
      }
      if (!alive) {
        // Gone while opening. A newer mount that has since asked for this
        // tab's shell has it now; otherwise end it as cleanup decided.
        if (shellOwners.get(tabId) !== owner) return;
        if (closeNow) invoke('terminal_close', { id }).catch(() => { });
        else closeShellLater(tabId, id);
        return;
      }
      shellIdRef.current = id;
      subs.push(term.onData(data => invoke('terminal_write', { id, data }).catch(() => { })));
      first.ready(opened.replay);
      const outputTimer = setInterval(checkOutput, 800);
      subs.push({ dispose: () => clearInterval(outputTimer) });
      // Back from before a reload: its screen was replayed, and its startup
      // command ran long ago.
      if (opened?.shared) setShared(true);
      // Typed ahead: the shell reads it once its startup files have run.
      if (run && !opened?.attached) invoke('terminal_write', { id, data: `${run}\r` }).catch(() => { });
      const queued = pendingInputRef.current;
      pendingInputRef.current = null;
      if (queued) invoke('terminal_write', { id, data: `${queued}\r` }).catch(() => { });
      subs.push(term.onResize(({ cols, rows }) => invoke('terminal_resize', { id, cols, rows }).catch(() => { })));
      // xterm may have been re-fit while terminal_open was in flight (the
      // first layout, a hidden tile shown): that resize had no listener yet,
      // so the pty would keep its startup size and full-screen programs
      // would draw for the wrong width. Sync it now.
      try { fitRef.current?.fit(); } catch { /* ignore */ }
      invoke('terminal_resize', { id, cols: term.cols, rows: term.rows }).catch(() => { });
    })();
    return () => {
      alive = false;
      clearTimeout(serverTimer);
      if (serverCheckRef.current === soon) serverCheckRef.current = null;
      clearTimeout(promptTimerRef.current);
      if (promptSigRef.current) {
        promptSigRef.current = null;
        onPromptRef.current?.(null);
      }
      if (shellIdRef.current === id) shellIdRef.current = null;
      subs.forEach(s => s.dispose());
      // Same inputs as it started with: the tab went away or is being
      // remounted, so wait for a mount to take the shell over.
      closeNow = shellKeyRef.current !== shellKey;
      if (closeNow) invoke('terminal_close', { id }).catch(() => { });
      else closeShellLater(tabId, id);
    };
  }, [generation, tabId, cwd, run, compact, variant, shellKey]);

  // While a server chip is up and the shell is on screen, look again now and
  // then (a server can stop without the prompt coming back: a drawer shell
  // has no command marks, a background job, a crash). With an agent in the
  // shell, look every few seconds even without a chip: the server it starts
  // may never print its address here.
  const hasServers = servers.length > 0;
  const watching = !!agent;
  useEffect(() => {
    if ((!hasServers && !watching) || !active) return undefined;
    serverCheckRef.current?.();
    const timer = setInterval(() => serverCheckRef.current?.(), watching ? 5000 : 10000);
    return () => clearInterval(timer);
  }, [hasServers, watching, active]);
  const toggleShare = () => {
    const id = shellIdRef.current;
    if (!id) return;
    invoke('terminal_share', { id, on: !shared }).then(on => setShared(!!on)).catch(() => { });
  };
  toggleShareRef.current = toggleShare;
  const shareTitle = shared
    ? 'Your agents can read this shell’s output (Kaze MCP: terminal_output). Click to stop sharing.'
    : 'Share with agents: let AI agents connected to Kaze’s MCP read this shell’s output — a dev server’s log, a build’s errors. Off for every new shell.';
  const openServer = (server) => (onOpenServerRef.current || onOpenUrlRef.current)?.(server.url);
  const hostLabel = (server) => server.url.replace(/^https?:\/\//, '').replace(/\/$/, '');

  // Commands handed in from outside (the docked sidebar's terminal host).
  useEffect(() => {
    if (!input?.text) return;
    const id = shellIdRef.current;
    if (id) invoke('terminal_write', { id, data: `${input.text}\r` }).catch(() => { });
    else pendingInputRef.current = input.text;
  }, [input?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // After the shell ends, Enter starts a new one.
  useEffect(() => {
    const term = termRef.current;
    if (exited === null || !term) return undefined;
    const sub = term.onData(d => { if (d === '\r') setGeneration(g => g + 1); });
    return () => sub.dispose();
  }, [exited]);

  // Shown: fit to the (possibly changed) box and take the keyboard.
  useEffect(() => {
    if (!active) return;
    if (flaggedRef.current) {
      flaggedRef.current = false;
      onAttentionRef.current?.(false);
    }
    let cancelled = false;
    const id = requestAnimationFrame(() => {
      syncTheme(termRef.current, hostRef.current);
      try { fitRef.current?.fit(); } catch { /* ignore */ }
      termRef.current?.focus();
      // A web tab shown just before (a native child webview) can keep the
      // keyboard even once hidden: take it back natively, then focus xterm
      // again, so you can type without clicking the terminal first.
      invoke('terminal_focus')
        .catch(() => { })
        .finally(() => { if (!cancelled) termRef.current?.focus(); });
    });
    return () => { cancelled = true; cancelAnimationFrame(id); };
  }, [active, generation]);

  // Keys typed in the terminal belong to the shell: Ctrl+R/L/F/K/[ and
  // friends must not reach the app's window shortcuts. ⌘ combos (macOS) and
  // Ctrl+Shift combos (elsewhere) still do, so tabs and Home keep working.
  useEffect(() => {
    const host = hostRef.current;
    const onKey = (e) => {
      // ⌘F: find in this terminal, not the page tab's find (Browse's ⌘F).
      if (IS_MAC && e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        openFindRef.current();
        return;
      }
      const appCombo = IS_MAC ? e.metaKey : (e.ctrlKey && e.shiftKey);
      if (!appCombo && !(e.ctrlKey && (e.key === 'Tab' || e.key === '`'))) e.stopPropagation();
    };
    host.addEventListener('keydown', onKey);
    return () => host.removeEventListener('keydown', onKey);
  }, []);

  // Find: opens with the terminal's selection (one line of it) as the query.
  const openFind = () => {
    const term = termRef.current;
    if (!term) return;
    const selected = term.hasSelection() ? term.getSelection().split('\n')[0].trim() : '';
    setFind(prev => ({ text: selected, n: (prev?.n || 0) + 1 }));
  };
  const openFindRef = useRef(openFind);
  openFindRef.current = openFind;
  const closeFind = () => {
    setFind(null);
    termRef.current?.focus();
  };
  const findBar = find && search && (
    <TerminalSearch addon={search} light={lightPalette(termRef.current)} initial={find} onClose={closeFind} />
  );

  const folder = cwd || '~';
  // The shell's current folder, when its title is one (a short-prompt zsh
  // sets it to `%~` before each prompt); other shells' titles are left out.
  const liveDir = title && /^(~|\/|[A-Za-z]:[\\/])/.test(title) ? title : null;
  const clear = () => { termRef.current?.clear(); termRef.current?.focus(); };

  // Multi view: the bar's shell tools act through these.
  const onToolsRef = useRef(onTools);
  onToolsRef.current = onTools;
  // As a real path: the title says `~/projects/x` (or just `~` at home), but
  // the Files tab, Finder and Copy path need `/Users/you/projects/x`. A
  // `~` they were handed opened an empty folder tab, or nothing at all.
  // A shell with no folder of its own started at home.
  const home = useHomeDir();
  const dir = withHome(liveDir, home) || cwd || home || null;
  useEffect(() => {
    if (!reportTools || variant !== 'tab') return;
    const write = (data) => shellIdRef.current && invoke('terminal_write', { id: shellIdRef.current, data }).catch(() => { });
    onToolsRef.current?.({
      kind: 'shell',
      tabId,
      dir,
      run,
      exited,
      clear: () => { termRef.current?.clear(); termRef.current?.focus(); },
      restart: () => setGeneration(g => g + 1),
      find: () => openFindRef.current(),
      shared,
      toggleShare: () => toggleShareRef.current(),
      // Ctrl-C, as if typed.
      interrupt: () => { write('\x03'); termRef.current?.focus(); },
      // Everything in the scrollback, trailing blank lines dropped.
      output: () => {
        const buf = termRef.current?.buffer.active;
        if (!buf) return '';
        const lines = [];
        for (let i = 0; i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? '');
        return lines.join('\n').replace(/\s+$/, '');
      },
    });
  }, [reportTools, variant, tabId, dir, run, exited, shared]);

  if (variant === 'panel') {
    // cd into the Files tab's folder — typed into the shell, as you would.
    const cdHere = () => {
      if (!filesPath || !shellIdRef.current) return;
      invoke('terminal_write', { id: shellIdRef.current, data: `cd ${quotePath(filesPath)}\r` }).catch(() => { });
      termRef.current?.focus();
    };
    return (
      <div className="term-root term-panel">
        <div className="term-panel-bar">
          {sidebarPanel
            ? <AppMark kind="shell" size={18} />
            : <FontAwesomeIcon icon={faTerminal} className="term-address-icon" />}
          {/* The shell's title — a compact shell's current folder (its
              prompt is a bare %, terminal.rs; the full path is the tooltip)
              — else where it started. */}
          <span className="term-panel-name" title={title || folder}>{title ? baseName(title) : (cwd ? baseName(cwd) : 'Shell')}</span>
          {servers.slice(0, 1).map(server => (
            <button key={server.port} type="button" className="term-server is-compact" onClick={() => openServer(server)}
              title={`${hostLabel(server)}${server.process ? ` — ${server.process}` : ''} is running in this shell. Open it`}>
              <span className="term-server-dot" aria-hidden="true" />:{server.port}
            </button>
          ))}
          {filesPath && (
            <button className="bp-btn" onClick={cdHere} title={`cd to ${baseName(filesPath)} — the folder you're viewing`}>
              <FontAwesomeIcon icon={faLocationArrow} />
            </button>
          )}
          <button className={`bp-btn term-share-btn${shared ? ' is-on' : ''}`} onClick={toggleShare} aria-pressed={shared}
            aria-label="Share with agents" title={shareTitle}>
            <FontAwesomeIcon icon={faRobot} />
          </button>
          <button className="bp-btn" onClick={openFind} aria-label="Find in terminal" title={IS_MAC ? 'Find (⌘F)' : 'Find'}>
            <FontAwesomeIcon icon={faMagnifyingGlass} />
          </button>
          <button className="bp-btn" onClick={clear} aria-label="Clear terminal" title={IS_MAC ? 'Clear (⌘K)' : 'Clear'}>
            <FontAwesomeIcon icon={faBroom} />
          </button>
          <button className="bp-btn" onClick={() => setGeneration(g => g + 1)} aria-label="Restart shell" title="Restart the shell">
            <FontAwesomeIcon icon={faRotateRight} />
          </button>
          {onPopOut && (
            <button className="bp-btn" onClick={() => onPopOut(cwd)} title="New shell tab in the main view">
              <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
            </button>
          )}
          {onHide && (
            <button className="bp-btn" onClick={onHide} aria-label="Close Shell" title="Hide the shell (Ctrl+`) — it keeps running">
              <FontAwesomeIcon icon={faXmark} />
            </button>
          )}
        </div>
        <div className="term-body">
          <div ref={hostRef} className="term-host" />
          {findBar}
          {error && <div className="term-error">Couldn’t start a shell — {error}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="bp-root ft-root term-root">
      <div className="bp-toolbar">
        {toolbarControls}
        <TabTitle
          leading={toolbarStart}
          icon={<AppMark kind="shell" size={16} className="ft-address-icon" />}
          label={liveDir ? baseName(liveDir) : (cwd ? baseName(cwd) : 'Shell')}
          sub={run ? `$ ${run}` : (liveDir || folder)}
          title={liveDir || folder}
        />
        {servers.length > 0 && (
          <div className="term-servers" role="group" aria-label="Servers running in this shell">
            {servers.slice(0, 2).map(server => (
              <button key={server.port} type="button" className="term-server" onClick={() => openServer(server)}
                title={`${hostLabel(server)}${server.process ? ` — ${server.process}` : ''} is running in this shell. ${onOpenServer ? 'Open it beside the shell' : 'Open it'}`}>
                <span className="term-server-dot" aria-hidden="true" />
                <span className="term-server-host">{hostLabel(server)}</span>
                <span className="term-server-action">
                  {onOpenServer && <FontAwesomeIcon icon={faTableColumns} />}
                  {onOpenServer ? 'Open beside' : 'Open'}
                </span>
              </button>
            ))}
            {servers.length > 2 && <span className="term-server-more" title={servers.slice(2).map(hostLabel).join('\n')}>+{servers.length - 2}</span>}
          </div>
        )}
        <button type="button" className={`term-share${shared ? ' is-on' : ''}`} onClick={toggleShare} aria-pressed={shared}
          aria-label="Share with agents" title={shareTitle}>
          <FontAwesomeIcon icon={faRobot} />
          {shared && <span>Shared with agents</span>}
        </button>
      </div>
      <div className="term-body">
        <div ref={hostRef} className="term-host" />
        {findBar}
        {error && <div className="term-error">Couldn’t start a shell — {error}</div>}
        {commandBlock && (
          <section className="term-command-actions" aria-label="Command actions" onKeyDown={event => {
            if (event.key === 'Escape') { event.stopPropagation(); setCommandBlock(null); termRef.current?.focus(); }
          }}>
            <header>
              <span>{commandBlock.exitCode === 0 ? 'Command completed' : `Exit code ${commandBlock.exitCode}`}</span>
              <button type="button" autoFocus aria-label="Close command actions" onClick={() => { setCommandBlock(null); termRef.current?.focus(); }}>
                <FontAwesomeIcon icon={faXmark} />
              </button>
            </header>
            <span className="term-command-folder" title={commandBlock.cwd}>{commandBlock.cwd}</span>
            <div className="term-command-buttons">
              <button type="button" disabled={!commandBlock.output} onClick={async () => {
                try { await navigator.clipboard.writeText(commandBlock.output); setCommandFeedback('Copied output'); }
                catch { setCommandFeedback('Couldn’t copy output'); }
              }}>Copy output</button>
              {onOpenPath && commandBlock.cwd.startsWith('/') && <button type="button" onClick={() => {
                onOpenPath(commandBlock.cwd, true);
                setCommandBlock(null);
              }}>Open folder</button>}
              {commandBlock.exitCode !== 0 && <button type="button" onClick={() => setCommandFeedback(explainCommandFailure(commandBlock))}>Explain error</button>}
            </div>
            {commandFeedback && <p role="status">{commandFeedback}</p>}
          </section>
        )}
      </div>
    </div>
  );
}
