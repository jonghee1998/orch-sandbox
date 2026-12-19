import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateGlossary, glossaryIds } from '../lib/glossary.ts';

const GLOSSARY = JSON.parse(readFileSync(new URL('../content/glossary.json', import.meta.url), 'utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));
const hasError = (errs, re) =>
  assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음. 실제: ${JSON.stringify(errs)}`);
const errsAfter = (mutate) => {
  const g = clone(GLOSSARY);
  mutate(g);
  return validateGlossary(g);
};

test('content/glossary.json이 검사를 통과한다', () => {
  assert.deepEqual(validateGlossary(GLOSSARY), []);
});

test('용어 18개 이상, 모두 short·analogy가 있다', () => {
  assert.ok(GLOSSARY.length >= 18, `용어 ${GLOSSARY.length}개`);
  for (const t of GLOSSARY) {
    assert.ok(typeof t.short === 'string' && t.short.trim(), `${t.id}: short 없음`);
    assert.ok(typeof t.analogy === 'string' && t.analogy.trim(), `${t.id}: analogy 없음`);
  }
});

test('1~3모듈 필수 용어가 모두 있다', () => {
  const words = new Set(GLOSSARY.filter((t) => t.module >= 1 && t.module <= 3).map((t) => t.word.replace(/\(.*\)$/, '')));
  const need = ['파일', '폴더', '브라우저', '인터넷', '서버', '클라이언트', '클라우드', 'AI', 'LLM', '모델', '토큰',
    '컨텍스트 창', '환각', '프롬프트', '맥락', '예시 주기', '메모리', '프로젝트'];
  for (const w of need) assert.ok(words.has(w), `'${w}' 없음`);
  for (const t of GLOSSARY) assert.ok(t.module >= 1 && t.module <= 10, `${t.id}: module ${t.module}`);
});

test('중복 id를 잡는다', () => {
  hasError(errsAfter((g) => g.push({ ...g[0] })), new RegExp(`'${GLOSSARY[0].id}' 중복`));
});

test('빈 설명을 잡는다', () => {
  hasError(errsAfter((g) => { g[0].short = '  '; }), /glossary\[0\]\.short가 비어/);
  hasError(errsAfter((g) => { delete g[1].analogy; }), /glossary\[1\]\.analogy가 비어/);
  hasError(errsAfter((g) => { g[2].word = ''; }), /glossary\[2\]\.word가 비어/);
});

test('잘못된 id 형식을 잡는다', () => {
  for (const bad of ['Context-Window', 'context_window', 'context window', '-file', 'file-', '파일'])
    hasError(errsAfter((g) => { g[0].id = bad; }), /id .* 형식이 틀렸습니다/);
  hasError(errsAfter((g) => { g[0].id = ''; }), /glossary\[0\]\.id가 비어/);
});

test('module 범위(1~10 정수)를 확인한다', () => {
  for (const bad of [0, 11, 1.5, '1', null])
    hasError(errsAfter((g) => { g[0].module = bad; }), /module은 1~10 정수/);
  assert.deepEqual(errsAfter((g) => { g[0].module = 10; }), []);
});

test('어떤 입력에도 예외 없이 오류 배열을 돌려준다', () => {
  for (const x of [undefined, null, 1, 'x', {}, [null], [1], [[]], [{}]]) {
    const errs = validateGlossary(x);
    assert.ok(Array.isArray(errs) && errs.length > 0, `${JSON.stringify(x)}`);
  }
  assert.deepEqual(validateGlossary([]), []);
});

test('glossaryIds는 모든 id를 담는다', () => {
  const ids = glossaryIds(GLOSSARY);
  assert.equal(ids.size, GLOSSARY.length);
  assert.ok(ids.has('context-window'));
});
