// Run: node --test src/shared/recentChanges.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeChangeTime } from './recentChanges.js';

const now = new Date(2026, 11, 15, 10, 0); // a Tuesday
const dayOf = (y, m, d, h = 12) => describeChangeTime(new Date(y, m, d, h).getTime(), now).day;

test('today and yesterday by name, across midnight', () => {
  assert.equal(dayOf(2026, 11, 15, 0), 'Today');
  assert.equal(dayOf(2026, 11, 14, 23), 'Yesterday');
});

test('the rest of the week by weekday', () => {
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
  assert.equal(dayOf(2026, 11, 12), weekday.format(new Date(2026, 11, 12)));
  assert.equal(dayOf(2026, 11, 9), weekday.format(new Date(2026, 11, 9)));
});

test('a week or more back: the date, with the year only for another year', () => {
  assert.doesNotMatch(dayOf(2026, 11, 8), /2026/);
  assert.notEqual(dayOf(2026, 11, 8), new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(2026, 11, 8)));
  assert.match(dayOf(2025, 11, 20), /2025/);
});

test('each of the last fourteen days has a name of its own', () => {
  const names = Array.from({ length: 14 }, (_, i) => dayOf(2026, 11, 15 - i));
  assert.equal(new Set(names).size, 14);
});
