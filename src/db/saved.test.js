import assert from 'node:assert/strict';
import { test } from 'node:test';
import { savedOrThrow } from './saved.js';

test('a failed save rejects, with its reason', async () => {
  const failed = Promise.resolve({ success: false, error: new Error('Database storage quota exceeded') });
  await assert.rejects(failed.then(savedOrThrow), /quota exceeded/);
  assert.throws(() => savedOrThrow({ success: false }), /Could not save/);
});

test('a good save passes through', () => {
  const ok = { success: true, data: { id: 'n1' } };
  assert.equal(savedOrThrow(ok), ok);
  assert.equal(savedOrThrow(undefined), undefined);
});
