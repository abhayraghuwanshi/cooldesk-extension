import assert from 'node:assert/strict';
import test from 'node:test';
import { HOME_SECTIONS, parseHomeSections, visibleHomeSections } from './homeSections.js';

test('shows everything until told otherwise', () => {
  for (const text of [null, '', 'nonsense', 'null', '{}']) {
    const shown = visibleHomeSections(parseHomeSections(text));
    assert.ok(HOME_SECTIONS.every(key => shown[key]), `for ${text}`);
  }
});

test('search only hides all of it and keeps the choices', () => {
  const home = parseHomeSections('{"searchOnly":true,"pins":false}');
  assert.ok(Object.values(visibleHomeSections(home)).every(on => !on));
  const back = visibleHomeSections({ ...home, searchOnly: false });
  assert.equal(back.pins, false);
  assert.equal(back.workspaces, true);
});
