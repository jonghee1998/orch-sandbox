// 본문 v3 작성 규칙(docs/CONTENT_GUIDE.md '본문 v3'): 본문 문단 120자 이하·3문장 이상 금지.
// - 본문 v3로 다시 쓴 레슨(V3_BODY_LESSONS, 지금 8-1)은 lessonStyleProblems 오류, 나머지 형식 3 레슨은 경고(v3BodyWarnings)만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  V3_BODY_LESSONS,
  V3_BODY_PARAGRAPH_MAX_CHARS,
  V3_BODY_PARAGRAPH_MAX_SENTENCES,
  isV3BodyLesson,
  lessonStyleProblems,
  v3BodyWarnings,
} from '../lib/lesson-style.ts';
import { loadLessons } from '../scripts/content-check.mjs';
import { v3WarningsByLesson } from '../scripts/lesson-v3-warnings.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ROOT = new URL('..', import.meta.url).pathname;
const LONG = '가'.repeat(V3_BODY_PARAGRAPH_MAX_CHARS + 1) + '요.';
const THREE = '하나예요. 둘이에요. 셋이에요.';

test('본문 v3 상한: 문단 120자, 문단당 2문장(3문장 이상 금지)', () => {
  assert.equal(V3_BODY_PARAGRAPH_MAX_CHARS, 120);
  assert.equal(V3_BODY_PARAGRAPH_MAX_SENTENCES, 2);
  assert.deepEqual([...V3_BODY_LESSONS], ['8-1']);
});

test('v3BodyWarnings: 소제목 문단·p·강조 한 줄·덧붙임의 120자 초과와 3문장 이상을 잡는다', () => {
  const l = goodV3();
  assert.deepEqual(v3BodyWarnings(l), []);
  l.sections[0].paragraphs[0] = LONG;
  l.sections[0].paragraphs[1] = { type: 'p', text: THREE };
  l.sections[1].paragraphs[2].text = THREE;
  l.aside = LONG;
  const w = v3BodyWarnings(l);
  assert.ok(w.some((e) => /^\[1-1\] sections\[0\]\.paragraphs\[0\]: 12[0-9]자/.test(e)), w.join('\n'));
  assert.ok(w.some((e) => /sections\[0\]\.paragraphs\[1\]: 문장 3개/.test(e)), w.join('\n'));
  assert.ok(w.some((e) => /sections\[1\]\.paragraphs\[2\]: 문장 3개/.test(e)), '강조 한 줄도 대상');
  assert.ok(w.some((e) => /^\[1-1\] aside: /.test(e)), '덧붙임도 대상');
});

test('v3BodyWarnings: 딱 120자·2문장은 통과, **굵게** 표시는 글자 수에 넣지 않는다, 도입(why)은 대상이 아니다', () => {
  const l = goodV3();
  l.sections[0].paragraphs[0] = '가'.repeat(V3_BODY_PARAGRAPH_MAX_CHARS - 2) + '요.';
  l.sections[0].paragraphs[1] = `**${'나'.repeat(V3_BODY_PARAGRAPH_MAX_CHARS - 2)}요.**`;
  l.why = [THREE];
  assert.deepEqual(v3BodyWarnings(l), []);
  assert.deepEqual(v3BodyWarnings({ ...goodV3(), format: 2 }), [], '형식 3이 아니면 검사하지 않음');
});

test('lessonStyleProblems: 본문 v3 레슨만 오류, 나머지 형식 3 레슨은 경고로만 둔다', () => {
  const other = goodV3();
  other.sections[0].paragraphs[0] = LONG;
  assert.ok(!isV3BodyLesson(other));
  assert.equal(v3BodyWarnings(other).length, 1);
  assert.ok(!lessonStyleProblems(other).some((e) => /자\(문단당 최대/.test(e)), '경고는 오류가 아님');

  const body = { ...other, id: '8-1' };
  assert.ok(isV3BodyLesson(body));
  assert.ok(lessonStyleProblems(body).some((e) => /^\[8-1\] sections\[0\]\.paragraphs\[0\]: \d+자\(문단당 최대 120자\)/.test(e)));
  const three = goodV3();
  three.id = '8-1';
  three.sections[0].paragraphs[1] = THREE;
  assert.ok(lessonStyleProblems(three).some((e) => /문장 3개\(본문 v3 문단당 최대 2개\)/.test(e)));
});

test('실제 레슨: 본문 v3 레슨은 경고 0건, 경고 목록 스크립트는 본문 v3 레슨을 빼고 레슨별로 센다', () => {
  const lessons = loadLessons(ROOT);
  for (const { data } of lessons.filter(({ data }) => isV3BodyLesson(data))) assert.deepEqual(v3BodyWarnings(data), [], data.id);
  const rows = v3WarningsByLesson(lessons);
  assert.ok(rows.every(([id, w]) => !V3_BODY_LESSONS.includes(id) && w.length > 0));
  assert.ok(rows.every(([id, w]) => w.every((e) => e.startsWith(`[${id}] `))));
  assert.match(JSON.parse(read('package.json')).scripts['content:v3-warnings'], /scripts\/lesson-v3-warnings\.mjs/);
});

test('작성 기준 문서에 본문 v3 규칙이 있다(CONTENT_GUIDE·LESSON_V3_EXEMPLAR)', () => {
  for (const p of ['docs/CONTENT_GUIDE.md', 'docs/content/LESSON_V3_EXEMPLAR.md']) {
    const doc = read(p);
    assert.match(doc, /## 본문 v3/, p);
    for (const re of [/120자/, /3문장 이상/, /lead_compare/, /pair/, /flow/, /steps/, /소제목은 레슨당 2~4개/, /첫 문장/]) assert.match(doc, re, `${p}: ${re}`);
  }
});
