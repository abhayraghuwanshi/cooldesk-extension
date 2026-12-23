import assert from 'node:assert/strict';
import test from 'node:test';
import Color from 'colorjs.io';
import { assignGroupAccents, GROUP_ACCENTS } from './groupAccents.js';

test('groups get different colours, whatever order they come in', () => {
  const keys = ['github-a', 'github-b', 'misc-GitHub', 'google.com', 'cloudflare.com', 'vercel.com', 'linear-x', 'notion.so'];
  const map = assignGroupAccents(keys);
  assert.equal(new Set([...map.values()].map((c) => c.accent)).size, keys.length);
  const reversed = assignGroupAccents([...keys].reverse());
  keys.forEach((k) => assert.equal(reversed.get(k), map.get(k)));
});

test('more groups than colours still all get one', () => {
  const keys = Array.from({ length: 20 }, (_, i) => `site${i}.com`);
  assert.ok([...assignGroupAccents(keys).values()].every(Boolean));
});

test('every colour reads as small text on its theme, count pill included', () => {
  const check = (fg, base) => {
    const c = new Color(fg).to('srgb').toGamut();
    const pill = new Color(base).mix(c, 0.14, { space: 'srgb' });
    const ratio = pill.contrast(c, 'WCAG21');
    assert.ok(ratio >= 4.5, `${fg} on ${base}: ${ratio.toFixed(2)}`);
  };
  GROUP_ACCENTS.forEach(({ accent, light }) => { check(accent, '#10141f'); check(light, '#eceef3'); });
});
