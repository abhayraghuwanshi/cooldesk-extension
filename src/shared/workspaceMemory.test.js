// Run: node --test src/shared/workspaceMemory.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_PER_CALL, MAX_WAITING, MEMORY_TAG, addSuggestions, appendFact, ensureMemoryNote, findMemoryNote,
  isMemoryNote, listSuggestions, newMemoryNote, removeSuggestion, workspaceFor,
} from './workspaceMemory.js';

const memStorage = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};

test('the memory note is the tagged one, the oldest if there are two', () => {
  const notes = [
    { id: 'a', createdAt: 5 },
    { id: 'b', createdAt: 9, tags: [MEMORY_TAG] },
    { id: 'c', createdAt: 3, tags: [MEMORY_TAG] },
  ];
  assert.equal(findMemoryNote(notes).id, 'c');
  assert.equal(findMemoryNote([{ id: 'a' }]), null);
  assert.equal(isMemoryNote({ tags: ['x'] }), false);
});

test('a new memory note is a pinned richtext note of the workspace', () => {
  const n = newMemoryNote({ id: 42, name: 'x'.repeat(80) }, 1000);
  assert.equal(n.workspaceId, '42');
  assert.equal(n.folder.length, 50);
  assert.deepEqual(n.tags, [MEMORY_TAG]);
  assert.equal(n.pinned, true);
  assert.match(n.text, /How to work here/);
  assert.ok(n.id.length <= 100);
});

test('ensureMemoryNote makes the note once, then finds it', async () => {
  const saved = [];
  const db = {
    listWorkspaceNotes: async () => ({ success: true, data: saved }),
    saveWorkspaceNote: async (note) => { saved.push(note); return { success: true, data: note }; },
  };
  const first = await ensureMemoryNote({ id: 'w1', name: 'Billing' }, db);
  const again = await ensureMemoryNote({ id: 'w1', name: 'Billing' }, db);
  assert.equal(saved.length, 1);
  assert.equal(again.id, first.id);
});

test('ensureMemoryNote reports a failed save', async () => {
  const db = { listWorkspaceNotes: async () => [], saveWorkspaceNote: async () => ({ success: false, error: { message: 'disk full' } }) };
  await assert.rejects(ensureMemoryNote({ id: 'w', name: 'W' }, db), /disk full/);
});

test('a workspace is found by name, then by the deepest folder holding a path', () => {
  const list = [
    { id: 1, name: 'Mono', apps: [{ path: '/p/mono', appType: 'folder' }] },
    { id: 2, name: 'Web', apps: [{ path: '/p/mono/web/', appType: 'folder' }] },
    { id: 3, name: 'App', apps: [{ path: '/p/mono/web/src', appType: 'app' }] },
  ];
  assert.equal(workspaceFor(list, { name: ' web ' }).id, 2);
  assert.equal(workspaceFor(list, { folder: '/p/mono/web/src/x' }).id, 2);
  assert.equal(workspaceFor(list, { folder: '/p/mono/api' }).id, 1);
  assert.equal(workspaceFor(list, { folder: '/p/monolith' }), null);
  assert.equal(workspaceFor(list, { name: 'nope', folder: '/p/mono' }).id, 1);
  assert.equal(workspaceFor(list, {}), null);
});

test('suggestions queue per workspace, skipping repeats and lines already in memory', () => {
  const s = memStorage();
  const r = addSuggestions('w', ['Deploys go through  staging', 'deploys go through staging', 'Uses pnpm', ''], { source: 'Claude Code', session: 'Bug 12' }, '<p>uses pnpm</p>', s, 7);
  assert.deepEqual(r.added.map(x => x.text), ['Deploys go through staging']);
  assert.deepEqual(r.skipped.map(x => x.reason), ['already waiting', 'already in memory']);
  assert.equal(r.added[0].session, 'Bug 12');
  assert.equal(listSuggestions('w', s).length, 1);
  assert.equal(listSuggestions('other', s).length, 0);
});

test('suggestions are capped per call and per workspace', () => {
  const s = memStorage();
  const many = Array.from({ length: 25 }, (_, i) => `line ${i}`);
  assert.equal(addSuggestions('w', many, {}, '', s).added.length, MAX_PER_CALL);
  addSuggestions('w', many.slice(10, 20), {}, '', s);
  addSuggestions('w', many.slice(20), {}, '', s);
  const last = addSuggestions('w', Array.from({ length: 10 }, (_, i) => `more ${i}`), {}, '', s);
  assert.equal(listSuggestions('w', s).length, MAX_WAITING);
  assert.equal(last.added.length, MAX_WAITING - 25);
});

test('removing a suggestion takes only that one off', () => {
  const s = memStorage();
  const { added } = addSuggestions('w', ['a', 'b'], {}, '', s);
  assert.equal(removeSuggestion('w', added[0].id, s), true);
  assert.equal(removeSuggestion('w', added[0].id, s), false);
  assert.deepEqual(listSuggestions('w', s).map(x => x.text), ['b']);
  removeSuggestion('w', added[1].id, s);
  assert.equal(s.getItem('cooldesk.memory.suggestions'), '{}');
});

test('an added fact joins the closing list, escaped, with its source', () => {
  const item = { text: 'Use <pnpm>', source: 'Claude Code', session: 'Bug 12', at: 0 };
  const fresh = appendFact('<h2>What we know</h2><p>hint</p>', item);
  assert.match(fresh, /<p>hint<\/p><ul><li><p>Use &lt;pnpm&gt; <em>\(Claude Code · session Bug 12 · .+\)<\/em><\/p><\/li><\/ul>$/);
  const twice = appendFact(fresh, { text: 'Second', at: 0 });
  assert.equal((twice.match(/<ul>/g) || []).length, 1);
  assert.match(twice, /<li><p>Second <em>\(.+\)<\/em><\/p><\/li><\/ul>$/);
});
