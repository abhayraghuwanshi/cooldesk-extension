// Local addresses a shell prints — a dev server's "Local: http://localhost:5173/"
// (Vite, Next, Astro, Django, Flask, Rails, `python -m http.server` …). A
// printed address is only the hint to ask which ports the shell's own
// programs listen on (terminal.rs `terminal_servers`); the chip comes from
// that answer, never from the text alone.

// CSI (colours: Vite bolds the port), OSC (titles, links) and two-byte escapes.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

// A port is required: dev servers always print one, and a bare
// http://localhost is as likely a docs link as a server.
const LOCAL_URL = /\bhttps?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|[a-z0-9-]+\.localhost):(\d{2,5})(\/[^\s'"<>`)\]]*)?/gi;

export const stripAnsi = (text) => String(text || '').replace(ANSI, '');

/**
 * Local addresses in `text` (ANSI codes removed), one per port, in the order
 * printed: [{ port, url }]. 0.0.0.0 and [::] mean "every interface": opened as
 * localhost. Only matches ending past `from` count, so a caller that carries
 * the previous chunk's tail for split addresses doesn't see one twice.
 */
export function localUrlsIn(text, from = 0) {
  const plain = stripAnsi(text);
  const found = new Map();
  for (const m of plain.matchAll(LOCAL_URL)) {
    if (m.index + m[0].length <= from) continue;
    const port = Number(m[2]);
    if (!port || port > 65535 || found.has(port)) continue;
    const host = /^(0\.0\.0\.0|\[::\])$/.test(m[1]) ? 'localhost' : m[1].toLowerCase();
    const path = (m[3] || '/').replace(/[.,;:!?]+$/, '') || '/';
    found.set(port, { port, url: `${m[0].slice(0, m[0].indexOf('://') + 3).toLowerCase()}${host}:${port}${path}` });
  }
  return [...found.values()];
}

/**
 * Reads a shell's output chunk by chunk: (text) → addresses that completed in
 * it. The last bit of each chunk is kept (colour codes already removed, so
 * offsets line up) for an address split across two reads.
 */
export function createUrlScanner() {
  let tail = '';
  return (chunk) => {
    const text = tail + stripAnsi(chunk);
    const found = /localhost|127\.0\.0\.1|0\.0\.0\.0|\[::/i.test(text) ? localUrlsIn(text, tail.length) : [];
    tail = text.slice(-200);
    return found;
  };
}

/** The shell's listening ports as chips: the address it printed for a port, else plain localhost. */
export function serverChips(listening, printed) {
  return (Array.isArray(listening) ? listening : []).map(s => ({
    port: s.port,
    process: s.process || '',
    url: printed?.get(s.port) || `http://localhost:${s.port}/`,
  }));
}
