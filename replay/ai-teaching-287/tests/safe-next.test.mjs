import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeNext, safeNextParam, withNext } from '../lib/safe-next.ts';

const ALLOWED = ['/me', '/learn/a?x=1#b', '/', '/learn/1-3?level=beginner&ai=chatgpt:free', '/%5Cevil.example'];

const REJECTED = [
  'https://evil.example',
  'http://evil.example/me',
  '//evil.example',
  '//evil.example/path',
  '/\\evil.example', // 원문 역슬래시
  '\\\\evil.example',
  'javascript:alert(1)',
  ' /me', // 앞 공백
  '/\t/evil.example',
  '/\n/evil.example',
  '/\r/evil.example',
  '/\u0000me',
  '/\u007Fme',
  '/..//evil.example',
  '/a/../..//evil.example',
  'me',
  '',
  undefined,
  null,
  42,
  ['/me'],
];

test('safeNext: 같은 사이트 경로는 그대로 돌려준다', () => {
  assert.equal(safeNext('/me'), '/me');
  assert.equal(safeNext('/learn/a?x=1#b'), '/learn/a?x=1#b');
});

test("safeNext: 외부·프로토콜 상대·역슬래시·스크립트·공백·제어문자·'/..//'·빈 값은 '/'", () => {
  for (const v of REJECTED) assert.equal(safeNext(v), '/', JSON.stringify(v));
});

test('safeNext: 허용된 모든 반환값은 다른 사이트 기준으로 풀어도 그 사이트 안에 머문다', () => {
  const outputs = [...ALLOWED, ...REJECTED].map((v) => safeNext(v));
  for (const out of outputs) {
    assert.equal(typeof out, 'string');
    assert.ok(out.startsWith('/') && !out.startsWith('//'), out);
    assert.equal(new URL(out, 'https://site.example').origin, 'https://site.example', out);
  }
});

test('safeNext: 경로를 정규화한 결과를 돌려준다(원문을 그대로 쓰지 않음)', () => {
  assert.equal(safeNext('/learn/./a/../b'), '/learn/b');
  assert.equal(safeNext('/%5Cevil.example'), '/%5Cevil.example');
});

test('safeNextParam·withNext', () => {
  assert.equal(safeNextParam(['/me', '//evil.example']), '/me');
  assert.equal(safeNextParam(undefined), '/');
  assert.equal(safeNextParam('//evil.example'), '/');
  assert.equal(withNext('/login', '/'), '/login');
  assert.equal(withNext('/login', '/learn/1-3?level=beginner'), '/login?next=%2Flearn%2F1-3%3Flevel%3Dbeginner');
  assert.equal(withNext('/signup', '//evil.example'), '/signup');
});
