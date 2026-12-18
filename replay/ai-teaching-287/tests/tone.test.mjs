import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// 종결 후보: . ? ! ( ) （ ） 바로 앞 또는 문자열 끝. 뒤가 따옴표면 인용 예시라 제외.
const BAD = /(?:[가-힣]니다|[가-힣]니까|십시오)(?=[.?!()（）]|$)/g;

export function findFormalEndings(text) {
  const s = String(text).trim();
  const hits = [];
  for (const m of s.matchAll(BAD)) hits.push(m[0]);
  return hits;
}

const isBad = (t) => findFormalEndings(t).length > 0;

test('판정 함수: 합니다체 종결은 실패', () => {
  for (const t of [
    '요청으로 갑니다.',
    '결과를 봅니다',
    '알겠습니까?',
    '확인하십시오.',
    '결과를 봅니다(괄호 설명).',
    '(이름이 다릅니다)',
  ]) {
    assert.ok(isBad(t), `실패해야 함: ${t}`);
  }
});

test('판정 함수: 해요체·연결어미·인용은 통과', () => {
  for (const t of [
    '요청으로 가요.',
    '있으니까요.',
    '되니까 괜찮아요.',
    "'항상 감사드립니다' 같은 문장이에요.",
    "'어제 본 사진이니까, 열릴 거야'라고 해요.",
    '결과를 봐요(괄호 설명이에요).',
  ]) {
    assert.ok(!isBad(t), `통과해야 함: ${t}`);
  }
});

function walk(node, path, out) {
  if (typeof node === 'string') out.push([path, node]);
  else if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${path}[${i}]`, out));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'prompt') continue;
      walk(v, path ? `${path}.${k}` : k, out);
    }
  }
}

const root = new URL('../content/', import.meta.url);
const files = ['glossary.json', 'diagnosis.json'];
for (const dir of readdirSync(new URL('lessons/', root))) {
  for (const f of readdirSync(new URL(`lessons/${dir}/`, root))) {
    if (f.endsWith('.json')) files.push(`lessons/${dir}/${f}`);
  }
}

test('레슨·용어사전·수준 진단 문장은 해요체다', () => {
  const problems = [];
  for (const f of files) {
    const out = [];
    walk(JSON.parse(readFileSync(new URL(f, root), 'utf8')), '', out);
    for (const [path, text] of out) {
      if (isBad(text)) problems.push(`content/${f} ${path}: ${text.trim().slice(0, 30)}…`);
    }
  }
  assert.deepEqual(problems, []);
});

test('화면 고정 문구(lib/ui-text.ts)는 해요체다', async () => {
  const { UI_TEXT, collectStrings } = await import('../lib/ui-text.ts');
  const strings = collectStrings(UI_TEXT);
  assert.ok(strings.length >= 10, '검사할 문구가 모였어야 함');
  assert.ok(strings.includes(UI_TEXT.header.feedback));
  assert.ok(strings.includes(UI_TEXT.survey.levels.beginner0.who), '설문 선택지 문구도 검사 대상');
  assert.ok(strings.includes(UI_TEXT.survey.unsure.label));
  const problems = strings.filter(isBad);
  assert.deepEqual(problems, []);
});

test('화면 고정 문구 검사기는 합니다체를 잡는다', async () => {
  const { collectStrings } = await import('../lib/ui-text.ts');
  const strings = collectStrings({ a: { b: ['저장합니다.', '좋아요'] } });
  assert.deepEqual(strings.filter(isBad), ['저장합니다.']);
});
