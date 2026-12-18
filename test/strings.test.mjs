import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify, capitalize } from '../src/strings.mjs';

test('capitalize basic and preserves rest', () => {
  assert.equal(capitalize('hello'), 'Hello');
  assert.equal(capitalize('hELlo'), 'HELlo');
});

test('capitalize empty string', () => {
  assert.equal(capitalize(''), '');
});

test('capitalize returns empty string for non-strings', () => {
  assert.equal(capitalize(null), '');
  assert.equal(capitalize(undefined), '');
  assert.equal(capitalize(42), '');
  assert.equal(capitalize({}), '');
});

test('capitalize keeps already capitalized', () => {
  assert.equal(capitalize('Hello'), 'Hello');
  assert.equal(capitalize(capitalize('abc')), 'Abc');
});

test('capitalize emoji start', () => {
  assert.equal(capitalize('😀abc'), '😀abc');
});

test('capitalize single char', () => {
  assert.equal(capitalize('a'), 'A');
});

test('capitalize without argument returns empty string', () => {
  assert.equal(capitalize(), '');
});

test('capitalize does not split surrogate pairs', () => {
  assert.equal(capitalize('\u{10428}x'), '\u{10400}x');
});

test('capitalize then slugify differs from slugify then capitalize', () => {
  assert.equal(slugify(capitalize('hello World')), 'hello-world');
  assert.equal(capitalize(slugify('hello World')), 'Hello-world');
});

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
