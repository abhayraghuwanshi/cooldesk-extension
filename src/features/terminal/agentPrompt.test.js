import test from 'node:test';
import assert from 'node:assert/strict';
import { findAgentPrompt, findPermissionNotice, moveKeys, screenLines } from './agentPrompt.js';

const screen = text => text.split('\n');

test('Claude Code: a Bash command, its description, three options', () => {
  const p = findAgentPrompt(screen(`
⏺ I'll build it.

────────────────────────────────────────────────────────────
 Bash command

   npm run build
   Build the project

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for npm run build commands in
   /Users/me/site
   3. No, and tell Claude what to do differently (esc)

`));
  assert.equal(p.title, 'Bash command');
  assert.equal(p.question, 'Do you want to proceed?');
  assert.deepEqual(p.detail, ['npm run build', 'Build the project']);
  assert.deepEqual(p.options.map(o => o.label), [
    'Yes',
    "Yes, and don't ask again for npm run build commands in /Users/me/site",
    'No, and tell Claude what to do differently',
  ]);
  assert.equal(p.options[2].hint, 'esc');
  assert.equal(p.selected, 0);
  // The card shows what runs apart from why.
  assert.equal(p.command, 'npm run build');
  assert.equal(p.reason, 'Build the project');
  assert.equal(p.clipped, false);
});

// Claude Code 2.1.352's dialog, as xterm showed it (recorded in a pty at
// 110 and 72 columns): the reason above a dashed box holding the command,
// a warning under it, and an option with an explanation after " · ".
const dialog = (width, box) => [
  '⏺ Printing the first line of each file',
  '  ⎿  Waiting…',
  '',
  '─'.repeat(width),
  ' Bash command',
  ' Print first line of three files, or (missing) if absent',
  '',
  '╌'.repeat(width),
  ...box,
  '╌'.repeat(width),
  '',
  " A variable in this command can't be checked before it runs",
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. Yes, and switch to auto mode · auto mode handles these prompts for you',
  '   3. No',
  '',
  ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel',
];

test('Claude Code 2.1: the command in its dashed box, the reason above, the warning under', () => {
  const p = findAgentPrompt(dialog(110, [
    ' │ for f in /etc/hosts /etc/shells /nope/settings.json; do echo "=== $f"; [ -f "$f" ] && head -1 "$f" || echo',
    ' │  "(missing)"; done',
  ]));
  assert.equal(p.title, 'Bash command');
  assert.equal(p.question, 'Do you want to proceed?');
  // Claude Code's own wrap is undone: one line, as it will run.
  assert.equal(p.command, 'for f in /etc/hosts /etc/shells /nope/settings.json; do echo "=== $f"; [ -f "$f" ] && head -1 "$f" || echo "(missing)"; done');
  assert.equal(p.reason, 'Print first line of three files, or (missing) if absent');
  assert.deepEqual(p.notes, ["A variable in this command can't be checked before it runs"]);
  assert.deepEqual(p.options.map(o => [o.label, o.note]), [
    ['Yes', null],
    ['Yes, and switch to auto mode', 'auto mode handles these prompts for you'],
    ['No', null],
  ]);
  assert.equal(p.selected, 0);
  assert.equal(p.clipped, false);
});

test('Claude Code 2.1: a narrow screen, a multi-line command keeps its lines and indentation', () => {
  const p = findAgentPrompt(dialog(72, [
    ' │ for f in /etc/hosts /etc/shells /nope/settings.json',
    ' │  /also/missing/file.txt; do',
    ' │   echo "=== $f"',
    ' │   [ -f "$f" ] && head -1 "$f" || echo "(missing)"',
    ' │ done',
  ]));
  assert.equal(p.command, [
    'for f in /etc/hosts /etc/shells /nope/settings.json /also/missing/file.txt; do',
    '  echo "=== $f"',
    '  [ -f "$f" ] && head -1 "$f" || echo "(missing)"',
    'done',
  ].join('\n'));
  assert.equal(p.reason, 'Print first line of three files, or (missing) if absent');
});

test('Claude Code 2.1: a box whose top scrolled away is clipped', () => {
  const p = findAgentPrompt([
    ' │   echo "=== $f"',
    ' │ done',
    '╌'.repeat(72),
    '',
    ' Do you want to proceed?',
    ' ❯ 1. Yes',
    '   2. No',
  ]);
  assert.equal(p.clipped, true);
  // What's left of it still reads as the command (the card says it's cut).
  assert.equal(p.command, null);
  assert.deepEqual(p.other, ['  echo "=== $f"', 'done']);
});

test('Claude Code: a multi-line command with a blank line in it, no reason, stays whole', () => {
  const p = findAgentPrompt(screen(`
────────────────────────────────────────────────────────────
 Bash command

   cat > notes.txt <<'EOF'
   first


   last
   EOF

 Do you want to proceed?
 ❯ 1. Yes
   2. No, and tell Claude what to do differently (esc)
`));
  assert.equal(p.title, 'Bash command');
  assert.equal(p.command, "cat > notes.txt <<'EOF'\nfirst\nlast\nEOF");
  assert.equal(p.reason, null);
});

test('a reason-like last line with command syntax stays part of the command', () => {
  const p = findAgentPrompt(screen(`
────────────────────────────────────────────────────────────
 Bash command
   cd web &&
   Rscript build.R --fast
 Do you want to proceed?
 ❯ 1. Yes
   2. No
`));
  assert.equal(p.command, 'cd web &&\nRscript build.R --fast');
  assert.equal(p.reason, null);
});

test('a prompt whose top scrolled off the screen is marked clipped', () => {
  const p = findAgentPrompt(screen(`   rm -rf dist
   npm run build
 Do you want to proceed?
 ❯ 1. Yes
   2. No
`));
  assert.equal(p.clipped, true);
});

test('Claude Code in a box: an edit, the cursor moved to option 2', () => {
  const p = findAgentPrompt(screen(`
╭──────────────────────────────────────────────╮
│ Edit file                                    │
│   src/app.js                                 │
│                                              │
│ Do you want to make this edit to app.js?     │
│   1. Yes                                     │
│ ❯ 2. Yes, allow all edits during this session (shift+tab) │
│   3. No, and tell Claude what to do differently (esc) │
╰──────────────────────────────────────────────╯`));
  assert.equal(p.title, 'Edit file');
  assert.equal(p.question, 'Do you want to make this edit to app.js?');
  assert.deepEqual(p.detail, ['src/app.js']);
  assert.equal(p.command, null);
  assert.deepEqual(p.other, ['src/app.js']);
  assert.equal(p.options[1].label, 'Yes, allow all edits during this session');
  assert.equal(p.options[1].hint, 'shift+tab');
  assert.equal(p.selected, 1);
});

test('Codex: the command between the question and the menu, a hint line under it', () => {
  const p = findAgentPrompt(screen(`
  Would you like to run the following command?

  Reason: install the dependencies

  $ npm install

› 1. Yes, proceed (y)
  2. Yes, and don't ask again for this command (a)
  3. No, and tell Codex what to do differently (esc)

  Press enter to confirm or esc to cancel
`));
  assert.equal(p.question, 'Would you like to run the following command?');
  assert.deepEqual(p.detail, ['Reason: install the dependencies', '$ npm install']);
  assert.equal(p.command, 'npm install');
  assert.equal(p.reason, 'install the dependencies');
  assert.deepEqual(p.options.map(o => [o.label, o.hint]), [
    ['Yes, proceed', 'y'],
    ["Yes, and don't ask again for this command", 'a'],
    ['No, and tell Codex what to do differently', 'esc'],
  ]);
});

test('a numbered list in a reply is not a menu: no cursor', () => {
  assert.equal(findAgentPrompt(screen(`
⏺ Want me to do any of these?
  1. Add tests
  2. Refactor the parser
`)), null);
});

test('a menu with no question over it (a picker) is not a permission prompt', () => {
  assert.equal(findAgentPrompt(screen(`
 Select model
 ❯ 1. Default
   2. Opus
`)), null);
});

test('a menu that scrolled up under newer output is not the current one', () => {
  assert.equal(findAgentPrompt(screen(`
 Do you want to proceed?
 ❯ 1. Yes
   2. No
⏺ Bash(npm test)
  ⎿ 12 passing
⏺ All tests pass.
>
`)), null);
});

test("opencode's panel is noticed but has no options to press", () => {
  const n = findPermissionNotice(screen(`
  △ Permission required
  → Bash: npm test
     Allow once   Allow always   Reject
`));
  assert.equal(n.question, 'Permission required');
  assert.deepEqual(n.detail, ['→ Bash: npm test']);
  assert.deepEqual(n.options, []);
  assert.equal(findPermissionNotice(screen('just output\n$ ')), null);
});

test('moving the cursor: down or up from where it is, app-cursor mode honoured', () => {
  const p = { selected: 0 };
  assert.deepEqual(moveKeys(p, 2), ['\x1b[B', '\x1b[B']);
  assert.deepEqual(moveKeys({ selected: 2 }, 0, true), ['\x1bOA', '\x1bOA']);
  assert.deepEqual(moveKeys(p, 0), []);
});

test('screen rows: soft-wrapped rows joined, only the live screen', () => {
  const rows = [['old scrollback', false], ['Do you want to', false], [' proceed?', true], ['❯ 1. Yes', false]];
  const term = {
    rows: 3,
    buffer: { active: { baseY: 1, getLine: y => ({ translateToString: () => rows[y][0], isWrapped: rows[y][1] }) } },
  };
  assert.deepEqual(screenLines(term), ['Do you want to proceed?', '❯ 1. Yes']);
});
