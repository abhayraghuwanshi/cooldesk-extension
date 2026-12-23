import assert from 'node:assert/strict';
import test from 'node:test';
import { folderDirection, isWithin, samePath } from './folderPaths.js';

test('knows whether a folder is below, above or beside the last one', () => {
  assert.equal(folderDirection('/a/b', '/a/b/c'), 'into');
  assert.equal(folderDirection('/a/b/c/d', '/a/b'), 'out');
  assert.equal(folderDirection('/a/b', '/a/bc'), 'jump'); // a shared prefix isn't a parent
  assert.equal(folderDirection('/a/b', '/a/b/'), null);
  assert.equal(folderDirection(null, '/a'), null);
  assert.equal(folderDirection('/', '/Users'), 'into');
  assert.equal(folderDirection('C:\\Users\\me', 'C:\\'), 'out');
});

test('finds the row that holds the folder just left', () => {
  assert.ok(isWithin('/a/b/c/d', '/a/b'));
  assert.ok(isWithin('/a/b', '/a/b'));
  assert.ok(!isWithin('/a/bc', '/a/b'));
  assert.ok(samePath('C:\\Users\\', 'c:/users'));
});
