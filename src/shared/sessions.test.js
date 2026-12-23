// Run: node --test src/shared/sessions.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_DONE, addLeftover, describeTab, openSessionsByWindow, returningPages, sessionsLeftIn, finishedSessions, isPassingPage, leftoversFor, markSessionDone, removeLeftover, savedWhen, sessionTab, sessionsOpenElsewhere, upsertSession, waitingSessions } from './sessions.js';

test('a blank tab has nothing to keep', () => {
  assert.equal(sessionTab({ url: null, title: '' }), null);
  assert.equal(sessionTab(null), null);
});

test('a shell keeps its folder, not its command', () => {
  assert.deepEqual(sessionTab({ url: null, title: 'dev', term: { cwd: '/p', run: 'npm run dev' } }), { url: null, title: 'dev', term: { cwd: '/p' } });
});

test('a utility tab is left out', () => {
  assert.equal(sessionTab({ url: 'http://localhost:3000', title: 'x', utility: { id: 'u' } }), null);
});

test('pages, files and notes are kept as they are', () => {
  const page = { url: 'https://a.dev/x', title: 'A' };
  assert.deepEqual(sessionTab(page), page);
  const note = { url: null, title: 'N', note: { id: 'n1', workspaceId: null, workspaceName: '' } };
  assert.deepEqual(sessionTab(note), note);
});

test('saving a session again replaces the older copy and puts it first', () => {
  const list = [{ id: 'a', savedAt: 1 }, { id: 'b', savedAt: 2 }];
  assert.deepEqual(upsertSession(list, { id: 'a', savedAt: 3 }).map(s => [s.id, s.savedAt]), [['a', 3], ['b', 2]]);
  assert.deepEqual(upsertSession(undefined, { id: 'c' }).map(s => s.id), ['c']);
});

test('only finished sessions past the limit are dropped, oldest first', () => {
  const list = [];
  for (let i = 0; i < MAX_DONE + 3; i++) list.push({ id: `d${i}`, done: true, doneAt: i, tabs: [] });
  list.push({ id: 'waiting', savedAt: 0, tabs: [{ url: 'https://a' }] });
  const out = upsertSession(list, { id: 'new', savedAt: 9, tabs: [{ url: 'https://b' }] });
  assert.equal(out.filter(s => s.done).length, MAX_DONE);
  assert.ok(out.some(s => s.id === 'waiting'));
  assert.ok(!out.some(s => s.id === 'd0'));
  assert.ok(out.some(s => s.id === `d${MAX_DONE + 2}`));
});

test('done and not done', () => {
  const list = [{ id: 'a', savedAt: 1, tabs: [{ url: 'https://a' }] }, { id: 'b', savedAt: 2, tabs: [{ url: 'https://b' }] }];
  const done = markSessionDone(list, 'a', true, 50);
  assert.deepEqual(waitingSessions(done).map(s => s.id), ['b']);
  assert.deepEqual(finishedSessions(done).map(s => s.id), ['a']);
  assert.deepEqual(waitingSessions(markSessionDone(done, 'a', false)).map(s => s.id), ['b', 'a']);
});

test('waiting sessions skip ones with no tabs', () => {
  assert.deepEqual(waitingSessions([{ id: 'x', tabs: [] }, { id: 'y', tabs: [{ url: 'https://y' }] }]).map(s => s.id), ['y']);
});

test('saved when', () => {
  const now = Date.UTC(2026, 11, 17, 12);
  assert.equal(savedWhen(now - 20 * 1000, now), 'just now');
  assert.equal(savedWhen(now - 5 * 60000, now), '5 min ago');
  assert.equal(savedWhen(now - 3 * 3600000, now), '3 h ago');
  assert.equal(savedWhen(now - 26 * 3600000, now), 'yesterday');
  assert.equal(savedWhen(now - 3 * 86400000, now), '3 days ago');
  assert.equal(savedWhen(0, now), '');
});

test('sessions open in other windows', () => {
  const data = {
    'cooldesk.browse.board': JSON.stringify({ groups: [{ id: 'g1' }], assign: { t1: 'g1' }, order: [] }),
    'cooldesk.browse.tabs': JSON.stringify({ tabs: [{ id: 't1' }] }),
    'cooldesk.browse.board.main-2': JSON.stringify({ groups: [{ id: 'g2' }, { id: 'g3' }], assign: { t2: 'g2', gone: 'g3' }, order: [] }),
    'cooldesk.browse.tabs.main-2': JSON.stringify({ tabs: [{ id: 't2' }] }),
  };
  const storage = { getItem: (k) => data[k] ?? null };
  const open = sessionsOpenElsewhere(['main', 'main-2'], 'main', storage);
  assert.deepEqual([...open], [['g2', 'main-2']]);
  assert.deepEqual([...sessionsOpenElsewhere(['main', 'main-2'], 'main-2', storage)], [['g1', 'main']]);
  assert.equal(sessionsOpenElsewhere(['main-3'], 'main', storage).size, 0);
});

test('search results and sign-in pages are passed through', () => {
  for (const url of ['https://www.google.com/search?q=x', 'https://duckduckgo.com/?q=x', 'https://accounts.google.com/o/x',
    'https://github.com/login', 'https://app.example.com/oauth/authorize', 'chrome://settings', 'not a url']) {
    assert.equal(isPassingPage(url), true, url);
  }
  for (const url of ['https://github.com/org/repo/pull/12', 'http://localhost:5173/', 'https://docs.google.com/document/d/1', 'https://example.com/blog/login-tips']) {
    assert.equal(isPassingPage(url), false, url);
  }
});

test('a page left again moves to the top, and the list is capped', () => {
  let map = {};
  map = addLeftover(map, 'w1', { url: 'https://a', at: 1, sessionId: 's1' });
  map = addLeftover(map, 'w1', { url: 'https://b', at: 2, sessionId: 's1' });
  map = addLeftover(map, 'w1', { url: 'https://a', at: 3, sessionId: 's2' });
  assert.deepEqual(map.w1.map(p => [p.url, p.sessionId]), [['https://a', 's2'], ['https://b', 's1']]);
  let many = {};
  for (let i = 0; i < 5; i++) many = addLeftover(many, 7, { url: `https://p${i}` }, 3);
  assert.deepEqual(many['7'].map(p => p.url), ['https://p4', 'https://p3', 'https://p2']);
});

test('leftovers skip what is saved or open, and the session you are in', () => {
  let map = {};
  map = addLeftover(map, 'w1', { url: 'https://a', at: 1, sessionId: 's1' });
  map = addLeftover(map, 'w1', { url: 'https://b', at: 2, sessionId: 's2' });
  map = addLeftover(map, 'w1', { url: 'https://c', at: 3, sessionId: 's1' });
  assert.deepEqual(leftoversFor(map, 'w1').map(p => p.url), ['https://c', 'https://b', 'https://a']);
  assert.deepEqual(leftoversFor(map, 'w1', { skip: new Set(['https://c']), notSession: 's2' }).map(p => p.url), ['https://a']);
  assert.deepEqual(leftoversFor(map, 'none'), []);
  assert.deepEqual(removeLeftover(map, 'w1', 'https://b').w1.map(p => p.url), ['https://c', 'https://a']);
});

test('an agent sees what a tab is, never a shell command or keys', () => {
  assert.deepEqual(describeTab({ url: 'https://a.dev/x', title: 'A' }), { title: 'A', url: 'https://a.dev/x' });
  assert.deepEqual(describeTab({ term: { cwd: '/p', run: 'npm run dev', keys: ['TOKEN'] }, title: '' }), { title: 'Shell', shell: '/p' });
  assert.deepEqual(describeTab({ file: { path: '/p/README.md' }, title: '' }), { title: 'README.md', file: '/p/README.md' });
  assert.equal(describeTab({ url: null, title: 'New tab' }), null);
});

test('every window lists its sessions and Scratch, from storage', () => {
  const data = {
    'cooldesk.browse.board': JSON.stringify({ groups: [{ id: 'g1', name: 'Login bug', workspaceId: 7 }, { id: 'g2', name: '', workspaceId: null }, { id: 'g3', name: 'Empty' }], assign: { t1: 'g1', t2: 'g1', t3: 'g2' } }),
    'cooldesk.browse.tabs': JSON.stringify({ activeId: 't2', tabs: [
      { id: 't1', url: 'https://github.com/o/r/pull/1', title: 'PR' },
      { id: 't2', term: { cwd: '/repo', run: 'npm test' }, title: 'tests' },
      { id: 't3', url: 'https://figma.com/file/1', title: 'Design' },
      { id: 't4', url: 'https://news.site/a', title: 'News' },
      { id: 't5', url: null, title: 'New tab' },
    ] }),
    'cooldesk.browse.tabs.main-2': JSON.stringify({ activeId: 'x', tabs: [{ id: 'x', url: null, title: 'New tab' }] }),
  };
  const storage = { getItem: (k) => data[k] ?? null };
  const out = openSessionsByWindow(['main', 'main-2', 'main-3'], storage);
  assert.equal(out.length, 1); // main-2 holds only a blank tab; main-3 has nothing
  const [w] = out;
  assert.equal(w.window, 'main');
  assert.deepEqual(w.sessions.map(x => [x.name, x.workspaceId, x.current, x.tabs.length]), [['Login bug', 7, true, 2], ['Figma', null, false, 1]]);
  assert.deepEqual(w.sessions[0].tabs[1], { title: 'tests', shell: '/repo' });
  assert.deepEqual(w.scratch, [{ title: 'News', url: 'https://news.site/a' }]);
  assert.equal(w.scratchCurrent, false);
});

test('a page left in several sessions is suggested for saving', () => {
  let map = {};
  map = addLeftover(map, 'w', { url: 'https://docs', sessionId: 's1', at: 1 });
  map = addLeftover(map, 'w', { url: 'https://docs', sessionId: 's1', at: 2 }); // same session again
  map = addLeftover(map, 'w', { url: 'https://once', sessionId: 's2', at: 3 });
  assert.deepEqual(returningPages(map.w), []);
  map = addLeftover(map, 'w', { url: 'https://docs', sessionId: 's3', at: 4 });
  assert.deepEqual(map.w[0].sessions, ['s3', 's1']);
  assert.deepEqual(returningPages(map.w).map(p => p.url), ['https://docs']);
  // An entry saved before sessions were counted still counts once.
  assert.equal(sessionsLeftIn({ url: 'x', sessionId: 'old' }), 1);
});
