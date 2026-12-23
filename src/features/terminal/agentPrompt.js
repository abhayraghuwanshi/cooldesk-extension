// An AI CLI asking permission, read off its terminal screen: Claude Code's
// "Do you want to proceed?" and Codex's "Would you like to run the following
// command?" are a question over a numbered menu with a cursor (❯ / ›) on the
// chosen option. Home's Shells cards show it with the options as buttons;
// a button moves the menu's cursor and presses Enter in that shell
// (TerminalTab answerPrompt), after checking the same question is still up.
//
// A numbered list in an agent's reply ("Want me to do any of these? 1. …")
// has no cursor, so it isn't taken for a menu.

const OPTION = /^([❯›>▶➤→]\s*)?(\d{1,2})[.)]\s+(\S.*?)\s*$/;
// Box drawing at a line's edges (│ … │), as some versions frame the prompt.
const EDGES = /^[\s│┃║|]+|[\s│┃║|]+$/g;
const RULE = /^[\s─━═\-_╭╮╰╯┌┐└┘]{6,}$/;
// The dashed lines Claude Code draws above and below the command it would
// run (since 2.1: description first, then the command in this box, then any
// warning about it).
const DASHED = /^[\s╌┄┈╍]{6,}$/;
// A box row's left edge: "│ for f in …".
const BOX_EDGE = /^\s*[│┃]\s?/;
// Lines an agent's transcript or input box starts with.
const TRANSCRIPT = /^(?:[⏺⎿●✻✳⬤$]|>(?!\s*\d))/;
const HINT = /\s*\(((?:esc|shift\+tab|enter|tab|ctrl\+\w|[a-z]))\)$/i;

const clean = line => line.replace(EDGES, '');

// The rows on screen (the live part of the buffer, not scrollback), a row
// the terminal wrapped joined back to the one before it.
export function screenLines(term) {
  const buf = term?.buffer?.active;
  if (!buf) return [];
  const lines = [];
  for (let y = buf.baseY; y < buf.baseY + term.rows; y += 1) {
    const line = buf.getLine(y);
    const text = line?.translateToString(true) ?? '';
    if (line?.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines;
}

/**
 * The permission question on screen, or null.
 * @returns {{ title: string, question: string, detail: string[],
 *   command: string|null, reason: string|null, notes: string[], other: string[],
 *   clipped: boolean, options: { label: string, hint: string|null, note: string|null }[],
 *   selected: number, signature: string } | null}
 */
export function findAgentPrompt(rawLines) {
  const lines = rawLines.map(clean);
  // Its menu sits at the bottom: the last run of options 1, 2, 3… with at
  // most a few lines under it (key hints, a status line). The agent's own
  // output or an input prompt under it means that menu was answered.
  let end = lines.length - 1;
  while (end >= 0 && !lines[end].trim()) end -= 1;
  for (let tail = 0; end >= 0 && !OPTION.test(lines[end].trim()); tail += 1) {
    if (tail >= 3 || TRANSCRIPT.test(lines[end].trim())) return null;
    end -= 1;
    while (end >= 0 && !lines[end].trim()) end -= 1;
  }
  if (end < 0 || !OPTION.test(lines[end].trim())) return null;
  // Up to a blank line, a rule or the question. A long option the CLI
  // wrapped itself goes on under it, indented: part of that option.
  let start = end;
  while (start > 0) {
    const text = lines[start - 1].trim();
    if (!text || RULE.test(text) || DASHED.test(text) || (text.endsWith('?') && !OPTION.test(text))) break;
    start -= 1;
  }
  const options = [];
  const below = [];
  let selected = -1;
  for (let i = start; i <= end; i += 1) {
    const text = lines[i].trim();
    const m = text.match(OPTION);
    if (!m) {
      if (options.length) options[options.length - 1].label += ` ${text}`;
      else below.push(text);
      continue;
    }
    const [, mark, n, label] = m;
    if (Number(n) !== options.length + 1) return null;
    if (mark) {
      if (selected !== -1) return null;
      selected = options.length;
    }
    options.push({ label, hint: null, note: null });
  }
  for (const option of options) {
    option.hint = option.label.match(HINT)?.[1] || null;
    option.label = option.label.replace(HINT, '');
    // "Yes, and switch to auto mode · auto mode handles these prompts for
    // you": the part after the dot explains the choice.
    const dot = option.label.indexOf(' · ');
    if (dot > 0) {
      option.note = option.label.slice(dot + 3).trim() || null;
      option.label = option.label.slice(0, dot).trim();
    }
  }
  if (options.length < 2 || selected === -1) return null;

  // The question just above (Codex puts the command between the two).
  let q = start - 1;
  while (q >= 0 && start - q <= 30) {
    const text = lines[q].trim();
    if (text.endsWith('?')) break;
    if (text && !RULE.test(text) && !DASHED.test(text)) below.unshift(text);
    q -= 1;
  }
  if (q < 0 || !lines[q].trim().endsWith('?')) return null;
  const question = lines[q].trim();

  // Above it: the tool ("Bash command", "Edit file") and what it would do,
  // up to the rule Claude Code draws over the prompt (so a command with
  // blank lines in it stays whole), else up to two blank lines. Running
  // into the top of the screen first means part of it scrolled away:
  // clipped, so the card can say so rather than show half a command.
  let from;
  let clipped = false;
  const rule = lines.slice(Math.max(0, q - 60), q).findLastIndex(l => RULE.test(l.trim()));
  if (rule !== -1) {
    from = Math.max(0, q - 60) + rule + 1;
  } else {
    let blanks = 0;
    let seen = false;
    let i = q - 1;
    for (; i >= 0 && q - i <= 60; i -= 1) {
      if (!lines[i].trim()) {
        blanks += 1;
        if (blanks >= 2 && seen) break;
        continue;
      }
      blanks = 0;
      seen = true;
    }
    from = i + 1;
    clipped = seen && blanks === 0 && (i < 0 || q - i > 60);
  }
  const { head, box, tail } = sections(rawLines, lines, from, q);
  // The tool ("Bash command") heads it when anything follows.
  const titled = head.length > 1 || (box && head.length > 0);
  const title = titled ? head[0] : '';
  const pre = titled ? head.slice(1) : head;
  const detail = [...pre, ...(box || []), ...tail, ...below];
  const signature = [question, ...detail, ...options.map(o => o.label)].join('\n');
  return { title, question, detail, ...describe(title, question, { pre, box, tail, below }), clipped, options, selected, signature };
}

/**
 * Rows `from`…`to` split around a dashed command box, if there is one:
 * what's above it, its rows, what's under it. Blank rows are dropped
 * outside the box. In the box a row Claude Code wrapped to the screen's
 * width is joined back to the one it continues (it starts with the space
 * it broke at, and its first word wouldn't have fit on the row above);
 * other rows keep their indentation.
 */
function sections(rawLines, lines, from, to) {
  const dashed = [];
  for (let i = from; i < to; i += 1) if (DASHED.test(lines[i].trim())) dashed.push(i);
  const text = (a, b) => lines.slice(a, b).map(l => l.trim()).filter(Boolean);
  if (!dashed.length) return { head: text(from, to), box: null, tail: [] };
  // One border only: the bottom one if box rows lead up to it (the top
  // scrolled away), else the top one (the rest is still being drawn).
  const onlyBottom = dashed.length === 1 && dashed[0] > from && BOX_EDGE.test(rawLines[dashed[0] - 1]);
  const top = onlyBottom ? from - 1 : dashed[0];
  const bottom = dashed.length > 1 || onlyBottom ? dashed[dashed.length - 1] : to;
  const width = Math.max(...dashed.map(i => rawLines[i].trimEnd().length));
  const box = [];
  let prevLength = 0;
  for (let i = top + 1; i < bottom; i += 1) {
    const raw = rawLines[i].trimEnd();
    const row = raw.replace(BOX_EDGE, '');
    // Wrapped at a space (kept at the row's start) because its first word
    // didn't fit after the row above; or a long word cut at the edge.
    const word = row.match(/^ (\S+)/)?.[1];
    const wrapped = prevLength >= width - 1 || (word && prevLength + 1 + word.length > width - 1);
    if (box.length && wrapped) {
      box[box.length - 1] += row;
    } else if (row.trim() || box.length) {
      box.push(row);
    }
    prevLength = raw.length;
  }
  while (box.length && !box[box.length - 1].trim()) box.pop();
  // Indentation shared by every row is the box's own padding.
  const indent = Math.min(...box.filter(r => r.trim()).map(r => r.match(/^ */)[0].length));
  return {
    head: text(from, Math.max(from, top)),
    box: box.map(r => r.slice(Number.isFinite(indent) ? indent : 0)),
    tail: text(bottom + 1, to),
  };
}

// A reason reads as a sentence ("Build the project"); a command has
// options, paths, pipes or assignments.
const PROSE = /^[A-Z][a-z]+(?:\s+\S+)+$/;
const SHELLISH = /[|&;<>$`=\\/~*]|\s-{1,2}\w|\.\w+(?:\s|$)/;

/**
 * What it would do, split for the card: the command it would run (shown
 * whole, apart), why, and any warning about it. Claude Code since 2.1 puts
 * the reason, then the command in a dashed box, then warnings ("A variable
 * in this command can't be checked before it runs"); before that, the
 * command then its one-line reason. Codex labels both ("Reason: …",
 * "$ …"). Anything else (a file to edit, a page to fetch) stays as `other`.
 */
function describe(title, question, { pre, box, tail, below }) {
  const runs = /command/i.test(title) || /run the following command/i.test(question);
  if (box) {
    const rest = [...tail, ...below];
    if (runs && box.length) return { command: box.join('\n'), reason: pre.join(' ') || null, notes: rest, other: [] };
    return { command: null, reason: null, notes: rest, other: [...pre, ...box] };
  }
  const lines = [...pre, ...below];
  let reason = null;
  const reasonAt = lines.findIndex(l => /^reason:\s*/i.test(l));
  if (reasonAt !== -1) reason = lines.splice(reasonAt, 1)[0].replace(/^reason:\s*/i, '');
  const dollar = lines.findIndex(l => /^\$\s+/.test(l));
  if (dollar !== -1) {
    return { command: lines.slice(dollar).join('\n').replace(/^\$\s+/, ''), reason, notes: [], other: lines.slice(0, dollar) };
  }
  if (!runs || !lines.length) return { command: null, reason, notes: [], other: lines };
  if (!reason && lines.length >= 2 && PROSE.test(lines.at(-1)) && !SHELLISH.test(lines.at(-1))) reason = lines.pop();
  return { command: lines.join('\n'), reason, notes: [], other: [] };
}

/**
 * Some CLIs ask without a numbered menu (opencode's "Permission required"
 * panel): noticed, so the card can point at the shell, but not answered
 * from Home — its keys aren't known well enough to press for you.
 */
export function findPermissionNotice(rawLines) {
  const lines = rawLines.map(clean).map(l => l.trim()).filter(Boolean).slice(-20);
  const at = lines.findIndex(l => /permission required/i.test(l));
  if (at === -1) return null;
  const detail = lines.slice(at + 1, at + 3).filter(l => !/allow (once|always)|reject|deny/i.test(l));
  return { title: 'Permission required', question: 'Permission required', detail, command: null, reason: null, notes: [], other: detail, clipped: false, options: [], selected: -1, signature: ['notice', ...detail].join('\n') };
}

// The keys that move the menu's cursor from where it is to option `index`.
export function moveKeys(prompt, index, appCursor = false) {
  const csi = appCursor ? '\x1bO' : '\x1b[';
  const steps = index - prompt.selected;
  return Array.from({ length: Math.abs(steps) }, () => `${csi}${steps > 0 ? 'B' : 'A'}`);
}
