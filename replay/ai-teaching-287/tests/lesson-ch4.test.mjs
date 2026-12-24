// 4장 레슨(4-1~4-6, 일상에 쓰기)을 '기초 = 짧게, 써먹는 실습만' 구성으로 다시 쓴 결과 검사(docs/CONTENT_GUIDE.md '장 성격별 구성').
// - 레슨마다 도입 문단 1개, 소제목 1~2개(수준마다 같음, '조금 더' 없음), 읽는 시간 4분 이하, 체크 0~1개, 자주 하는 실수 0~2개.
// - 바로 써먹는 장이라 레슨마다 실제 일(요약, 엑셀 수식, 출처 검색, 그림 만들기, 음성 대화, 프롬프트 틀)을 짧은 실습으로 두고,
//   맨 위에 실제로 보낼 부탁 두 줄을 견줘요(lead_compare).
// - 그림을 만들지 않는 AI(Claude)는 AI별 차이 블록에 무료 대안(ChatGPT·Gemini 무료 요금제)을 적고 TODO(확인 필요)로 남겨요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { lessonStyleProblems, v3BodyWarnings, v3StructureProblems } from '../lib/lesson-style.ts';
import { v3MetaLine, v3ReadingMinutes, v3Sections } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lessonOf = (id) => JSON.parse(read(`content/lessons/4/${id}.json`));
const IDS = ['4-1', '4-2', '4-3', '4-4', '4-5', '4-6'];
const CH4 = IDS.map(lessonOf);
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;
const blocksOf = (l, type) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && b.type === type));

test('4장 여섯 레슨은 형식 3이고 스키마·분량·금지 표현·구조 검사를 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    CH4.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 4]),
  );
  for (const l of CH4) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    assert.deepEqual(v3BodyWarnings(l), [], `${l.id}: 본문 문단 120자·2문장 이하`);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
    assert.equal(l.sections.filter((s) => s.diagram).length, 0, `${l.id}: 도식 없음(순서는 번호 단계로 충분)`);
  }
});

test('기초 = 짧게: 도입 1문단, 소제목 1~2개(수준마다 같음), 읽는 시간 4분 이하, 체크 0~1개, 실수 0~2개', () => {
  for (const l of CH4) {
    assert.equal(l.why.length, 1, `${l.id}: 도입 문단 하나`);
    assert.ok(l.sections.length >= 1 && l.sections.length <= 2, `${l.id}: 소제목 ${l.sections.length}개`);
    assert.ok(l.sections.every((s) => !s.levels), `${l.id}: 조금 더 소제목 없음`);
    for (const lv of LEVELS) assert.equal(v3Sections(l, lv).length, l.sections.length, `${l.id} ${lv}`);
    const min = v3ReadingMinutes(l);
    assert.ok(min <= 4, `${l.id}: 읽는 데 ${min}분`);
    assert.match(v3MetaLine(l, '4장'), new RegExp(`읽는 데 ${min}분 · 실습 있음`));
    assert.ok(l.quiz.length <= 1, `${l.id}: 체크 ${l.quiz.length}개`);
    assert.ok(l.mistakes.length <= 2, `${l.id}: 실수 ${l.mistakes.length}개`);
  }
});

test('체크는 흔한 오해를 잡는 4-2(AI가 낸 합계)·4-3(옮겨 쓴 블로그)에만 상황 판단 한 문제', () => {
  assert.deepEqual(
    CH4.map((l) => l.quiz.length),
    [0, 1, 1, 0, 0, 0],
  );
  for (const id of ['4-2', '4-3']) {
    const [q] = lessonOf(id).quiz;
    assert.equal(q.kind, 'situation', id);
    assert.equal(q.choices.length, 3, id);
    assert.ok(q.why.length >= 80, `${id}: 해설에 오답 이유까지`);
  }
  const quiz = h('section', { id: 'quiz-slot' }, T3.quiz);
  for (const l of CH4)
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv, quiz }));
      assert.equal(html.includes('quiz-slot'), l.quiz.length > 0, `${l.id} ${lv}: 체크 칸`);
    }
});

test('써먹는 실습: 레슨마다 실제 일을 2~3단계로(무료로 끝까지)', () => {
  const want = { '4-1': /요약/, '4-2': /수식/, '4-3': /출처/, '4-4': /그림/, '4-5': /말로/, '4-6': /\[자료\]/ };
  for (const l of CH4) {
    const p = l.practice;
    assert.ok(p, `${l.id}: 실습 있음`);
    assert.ok(p.steps.length >= 2 && p.steps.length <= 3, l.id);
    assert.ok(p.prompt.trim() && p.check.trim(), l.id);
    assert.equal(p.minPlan, 'free', l.id);
    assert.match(p.prompt, want[l.id], l.id);
  }
  // 음성 대화 버튼이 없으면 받아쓰기로 이어 갈 수 있어요
  assert.match(lessonOf('4-5').practice.steps[0], /받아쓰기/);
});

test('부탁 비교: 레슨마다 맨 위에 실제로 보낼 문장 두 줄(넓은 쪽 plain, 좁은 쪽 good)', () => {
  for (const l of CH4) {
    const rows = l.lead_compare?.rows;
    assert.ok(rows, `${l.id}: 부탁 비교 있음`);
    assert.deepEqual(rows.map((r) => r.tone), ['plain', 'good'], l.id);
    assert.ok(rows[1].text.length > rows[0].text.length, `${l.id}: 좁은 부탁에 조건이 더 들어 있어요`);
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.ok(html.includes('v3-ask'), `${l.id} ${lv}: 부탁 비교 그림`);
    }
  }
});

test('비교는 표로: 할 일 나누기(4-2), 그림에 정할 것(4-4), 받아쓰기와 음성 대화(4-5)', () => {
  for (const id of ['4-2', '4-4', '4-5']) assert.equal(blocksOf(lessonOf(id), 'table').length, 1, `${id}: 비교 표 하나`);
  // 순서가 있는 일은 번호 단계로: 원문과 맞춰 보기(4-1), 수식 확인(4-2), 출처 확인(4-3), 틀 다시 쓰기(4-6)
  for (const id of ['4-1', '4-2', '4-3', '4-6']) assert.equal(blocksOf(lessonOf(id), 'steps').length, 1, `${id}: 번호 단계 하나`);
});

test('그림 만들기(4-4): Claude 차이 블록에 무료 대안과 TODO(확인 필요), 다른 레슨은 AI별 차이 블록 없음', () => {
  const by = lessonOf('4-4').practice.byAi;
  assert.deepEqual(Object.keys(by), ['claude']);
  assert.match(by.claude.note, /ChatGPT나 Gemini의 무료 요금제/);
  assert.match(by.claude.note, /TODO\(확인 필요\)/);
  for (const l of CH4.filter((x) => x.id !== '4-4')) assert.equal(l.practice.byAi, undefined, l.id);
});

test('4장 여섯 레슨은 모든 수준에서 그려지고, 소제목 2개면 목차, 용어 풀이는 왕초보만', () => {
  for (const l of CH4)
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.ok(!html.includes(T3.learn) && !html.includes(T3.why), `${l.id} ${lv}: 이름표 없음`);
      assert.equal(html.includes('class="v3-toc"'), l.sections.length >= 2, `${l.id} ${lv}: 목차는 소제목 2개 이상일 때만`);
      assert.equal(html.includes(`id="mistakes-title">${T3.mistakes}<`), l.mistakes.length > 0, `${l.id} ${lv}: 실수 칸`);
      assert.equal(html.includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
});

test('4장 용어: 왕초보 용어 풀이는 레슨마다 있고, 낱말은 용어사전과 레슨 terms에 있다, 음성 대화는 4모듈 용어', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH4) {
    assert.ok(v3Sections(l, 'beginner0').some((s) => s.section.terms?.length), `${l.id}: 왕초보 용어 풀이 있음`);
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  assert.equal(GLOSSARY.find((t) => t.id === 'voice-mode')?.module, 4);
  assert.ok(lessonOf('4-5').terms.includes('voice-mode'));
});

test('4장 updates: 형식 3 개편 major는 그대로, 짧게 다시 정리한 minor 기록(2026-12-06)', () => {
  for (const l of CH4) {
    const major = (l.updates ?? []).filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)'));
    assert.equal(major.length, 1, l.id);
    assert.equal(major[0].date, '2026-12-05', l.id);
    assert.ok(major[0].summary.some((s) => s.includes('끝낸 진도는 그대로예요')), l.id);
    const last = l.updates.at(-1);
    assert.deepEqual([last.date, last.level], ['2026-12-06', 'minor'], l.id);
    assert.ok(last.note.includes('배우는 내용은 그대로예요'), l.id);
  }
});

test('4장은 지어낸 모델 이름·버튼 이름·요금 수치를 쓰지 않는다', () => {
  for (const l of CH4) {
    const text = JSON.stringify({ ...l, updates: undefined });
    assert.doesNotMatch(text, /GPT-\d|Claude \d|Gemini \d|Opus|Sonnet|Haiku|Flash|DALL|Imagen|Gemini Live|Advanced Voice/, `${l.id}: 특정 모델·기능 이름`);
    assert.doesNotMatch(text, /하루 \d+장|\d+분까지|\$\d/, `${l.id}: 지어낸 한도·요금`);
  }
});

test('4-2 실습 메모의 점심 합계는 확인할 것에 적은 값(2만 5,500원)과 같다', () => {
  const p = lessonOf('4-2').practice;
  const memo = p.prompt.split('\n')[1];
  const lunch = memo
    .split(' / ')
    .filter((x) => x.includes('점심'))
    .map((x) => Number(x.split(' ').at(-1).replace(',', '')));
  assert.equal(lunch.reduce((a, b) => a + b, 0), 25500);
  assert.match(p.check, /2만 5,500원/);
});
