import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify, capitalize, padCenter, countWords, initials } from '../src/strings.mjs';

test('initials returns empty string for non-strings', () => {
  assert.equal(initials(null), '');
  assert.equal(initials(undefined), '');
  assert.equal(initials(42), '');
  assert.equal(initials({}), '');
  assert.equal(initials(), '');
});

test('initials empty and whitespace-only', () => {
  assert.equal(initials(''), '');
  assert.equal(initials('   '), '');
  assert.equal(initials(' \t\n '), '');
});

test('initials handles single word and consecutive whitespace', () => {
  assert.equal(initials('Hello'), 'H');
  assert.equal(initials('  Ab   Cd \t Ef\n'), 'ACE');
});

test('initials uppercases ASCII lowercase', () => {
  assert.equal(initials('john ronald reuel'), 'JRR');
  assert.equal(initials('Ann bob'), 'AB');
});

test('initials uses code points for emoji', () => {
  assert.equal(initials('😀 smile 🎉party'), '😀S🎉');
});

test('initials handles Korean words', () => {
  assert.equal(initials('안녕 하세요  세계'), '안하세');
});

test('initials is stateless across repeated calls', () => {
  assert.equal(initials('a b'), 'AB');
  assert.equal(initials('a b'), 'AB');
  assert.equal(initials(''), '');
});

test('countWords returns 0 for non-strings', () => {
  assert.equal(countWords(null), 0);
  assert.equal(countWords(undefined), 0);
  assert.equal(countWords(42), 0);
  assert.equal(countWords({}), 0);
  assert.equal(countWords(), 0);
});

test('countWords empty and whitespace-only', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('   '), 0);
  assert.equal(countWords(' \t\n '), 0);
});

test('countWords collapses consecutive spaces', () => {
  assert.equal(countWords('hello'), 1);
  assert.equal(countWords('  a   b    c  '), 3);
});

test('countWords splits on tabs and newlines', () => {
  assert.equal(countWords('a\tb\nc\r\nd'), 4);
});

test('countWords counts Korean words', () => {
  assert.equal(countWords('안녕하세요 세계'), 2);
  assert.equal(countWords('  가  나\t다\n라 '), 4);
});

test('countWords splits on commas', () => {
  assert.equal(countWords('a,b c'), 3);
});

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

test('slugify keeps Korean: Hangul title', () => {
  assert.equal(slugify('한글 제목'), '한글-제목');
});

test('slugify keeps Korean: mixed', () => {
  assert.equal(slugify('2026년 Hello, 세계!'), '2026년-hello-세계');
});

test('slugify keeps Korean: symbols only and lone jamo give empty', () => {
  assert.equal(slugify('!!!'), '');
  assert.equal(slugify('ㅋㅋ'), '');
  assert.equal(slugify(''), '');
  assert.equal(slugify('   '), '');
});

test('slugify keeps Korean: NFD input', () => {
  assert.equal(slugify('한글'.normalize('NFD')), '한글');
});

test('slugify keeps Korean: apostrophe and newline', () => {
  assert.equal(slugify("Don't\nStop"), 'don-t-stop');
});

test('slugify keeps Korean: accented Latin dropped', () => {
  assert.equal(slugify('café'), 'caf');
});

test('slugify keeps Korean: repeated calls are stable', () => {
  assert.equal(slugify('한글 제목'), '한글-제목');
  assert.equal(slugify('한글 제목'), '한글-제목');
});

test('padCenter pads both sides evenly', () => {
  assert.equal(padCenter('ab', 6), '  ab  ');
  assert.equal(padCenter('ab', 6, '*'), '**ab**');
});

test('padCenter empty text fills width', () => {
  assert.equal(padCenter('', 3, '-'), '---');
  assert.equal(padCenter('', 0), '');
});

test('padCenter returns empty string for non-strings', () => {
  assert.equal(padCenter(null, 5), '');
  assert.equal(padCenter(undefined, 5), '');
  assert.equal(padCenter(42, 5), '');
});

test('padCenter returns text when width is not larger', () => {
  assert.equal(padCenter('abc', 3), 'abc');
  assert.equal(padCenter('abc', 2), 'abc');
  assert.equal(padCenter('abc', 0), 'abc');
  assert.equal(padCenter('abc', 4), 'abc ');
});

test('padCenter returns text for invalid width', () => {
  assert.equal(padCenter('a', -1), 'a');
  assert.equal(padCenter('a', 3.5), 'a');
  assert.equal(padCenter('a', NaN), 'a');
  assert.equal(padCenter('a', '5'), 'a');
  assert.equal(padCenter('a'), 'a');
});

test('padCenter odd remainder goes right', () => {
  assert.equal(padCenter('ab', 5, '*'), '*ab**');
  assert.equal(padCenter('a', 2, '*'), 'a*');
});

test('padCenter counts code points for emoji', () => {
  assert.equal(padCenter('😀', 5, '*'), '**😀**');
  assert.equal(padCenter('a', 4, '😀'), '😀a😀😀');
  assert.equal(padCenter('😀😀', 2), '😀😀');
});

test('padCenter falls back to space for invalid ch', () => {
  assert.equal(padCenter('a', 3, '**'), ' a ');
  assert.equal(padCenter('a', 3, ''), ' a ');
  assert.equal(padCenter('a', 3, null), ' a ');
  assert.equal(padCenter('a', 3, 5), ' a ');
});
