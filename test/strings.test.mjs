import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify, truncate } from '../src/strings.mjs';

test('slugify basic', () => {
  assert.equal(slugify('Hello, World 2026!'), 'hello-world-2026');
});

test('slugify trims and collapses hyphens', () => {
  assert.equal(slugify('  --a--b--  '), 'a-b');
});

test('slugify returns empty string for non-strings', () => {
  assert.equal(slugify(null), '');
  assert.equal(slugify(42), '');
  assert.equal(slugify(undefined), '');
});

test('truncate empty string', () => {
  assert.equal(truncate('', 5), '');
});

test('truncate non-string returns empty', () => {
  assert.equal(truncate(null, 5), '');
  assert.equal(truncate(42, 5), '');
  assert.equal(truncate(undefined, 5), '');
});

test('truncate invalid max returns text', () => {
  for (const m of [-1, 1.5, '3', NaN, undefined]) assert.equal(truncate('hello', m), 'hello');
});

test('truncate max 0 and 1', () => {
  assert.equal(truncate('abc', 0), '');
  assert.equal(truncate('ab', 1), '…');
});

test('truncate boundary', () => {
  assert.equal(truncate('abc', 3), 'abc');
  assert.equal(truncate('abcd', 3), 'ab…');
});

test('truncate counts code points', () => {
  assert.equal(truncate('😀😀😀', 3), '😀😀😀');
  assert.equal(truncate('😀😀😀😀', 3), '😀😀…');
});

test('slugify is idempotent on repeated application', () => {
  const once = slugify('  Hello, --World 2026!  ');
  assert.equal(once, 'hello-world-2026');
  assert.equal(slugify(once), once);
});

test('truncate result never exceeds max and is stable when repeated', () => {
  const out = truncate('abcdefghij', 4);
  assert.equal(out, 'abc…');
  assert.equal(Array.from(out).length, 4);
  assert.equal(truncate(out, 4), out);
});
