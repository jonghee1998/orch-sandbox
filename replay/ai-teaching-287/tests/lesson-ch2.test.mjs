// 2장 레슨(2-1~2-4, AI는 어떻게 동작하나)을 '기초 = 짧게' 구성으로 다시 쓴 결과 검사(docs/CONTENT_GUIDE.md '장 성격별 구성').
// - 레슨마다 도입 문단 1개, 소제목 1~3개(수준마다 같음), 읽는 시간 4분 이하, 체크 0~1개, 자주 하는 실수 0~2개.
// - 2026-12-07 겹침 정리: 2-1은 다음 말 예측(조각)·흔한/드문 내용만, 토큰은 2-2에서 처음 설명(토큰 쪼개 보기도 2-2에만),
//   2-3은 '환각이 생기는 원리'(환각이 생기는 구조), 2-4는 두 모델이 답을 내는 순서의 구조 비교.
// - 실습은 직접 해 봐야 감이 오는 2-2(컨텍스트 창 — 새 대화로 옮기기)에만 짧게 있어요.
// - 비교는 두 칸 비교(pair), 순서는 흐름(flow)·번호 단계(steps)로 보여 줘요.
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
const lessonOf = (id) => JSON.parse(read(`content/lessons/2/${id}.json`));
const IDS = ['2-1', '2-2', '2-3', '2-4'];
const CH2 = IDS.map(lessonOf);
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;
const blocksOf = (l, type) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && b.type === type));

test('2장 네 레슨은 형식 3이고 스키마·분량·금지 표현·구조 검사를 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    CH2.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 2]),
  );
  for (const l of CH2) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    assert.deepEqual(v3BodyWarnings(l), [], `${l.id}: 본문 문단 120자·2문장 이하`);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
  }
});

test('기초 = 짧게: 도입 1문단, 소제목 1~3개(수준마다 같음), 읽는 시간 4분 이하, 체크 0~1개, 실수 0~2개', () => {
  for (const l of CH2) {
    assert.equal(l.why.length, 1, `${l.id}: 도입 문단 하나`);
    assert.ok(l.sections.length >= 1 && l.sections.length <= 3, `${l.id}: 소제목 ${l.sections.length}개`);
    assert.ok(l.sections.every((s) => !s.levels), `${l.id}: 조금 더 소제목 없음`);
    for (const lv of LEVELS) assert.equal(v3Sections(l, lv).length, l.sections.length, `${l.id} ${lv}`);
    const min = v3ReadingMinutes(l);
    assert.ok(min <= 4, `${l.id}: 읽는 데 ${min}분`);
    assert.match(v3MetaLine(l, '2장'), new RegExp(`읽는 데 ${min}분`));
    assert.ok(l.quiz.length <= 1, `${l.id}: 체크 ${l.quiz.length}개`);
    assert.ok(l.mistakes.length <= 2, `${l.id}: 실수 ${l.mistakes.length}개`);
  }
});

test('체크는 흔한 오해를 잡는 2-1(다시 물으면 다른 답)·2-3(다시 물어 확인)에만 상황 판단 한 문제', () => {
  assert.deepEqual(
    CH2.map((l) => l.quiz.length),
    [1, 0, 1, 0],
  );
  for (const id of ['2-1', '2-3']) {
    const [q] = lessonOf(id).quiz;
    assert.equal(q.kind, 'situation', id);
    assert.equal(q.choices.length, 3, id);
    assert.ok(q.why.length >= 80, `${id}: 해설에 오답 이유까지`);
  }
});

test('비교·순서는 블록으로: 2-1 흐름+두 칸 비교, 2-2 토큰 쪼개 보기(창 막대)+흐름, 2-3 흐름+강조+점 목록+번호 단계, 2-4 구조 비교(두 칸)+점 목록', () => {
  const kinds = (id) => lessonOf(id).sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object').map((b) => b.type));
  assert.deepEqual(kinds('2-1'), ['flow', 'pair']);
  assert.deepEqual(kinds('2-2'), ['tokens', 'callout', 'flow']);
  assert.deepEqual(kinds('2-3'), ['flow', 'callout', 'list', 'steps']);
  assert.deepEqual(kinds('2-4'), ['pair', 'list', 'callout']);
  assert.deepEqual(blocksOf(lessonOf('2-1'), 'flow')[0].steps, ['내 질문', '다음 조각 고르기', '답에 붙이기', '다시 고르기']);
  for (const l of CH2) assert.ok(l.sections.every((s) => !s.diagram), `${l.id}: 아이콘 도식 없음`);
});

test('역할 나누기: 2-1은 토큰이라는 말 없이 조각으로만 쓰고, 토큰은 2-2에서 처음 설명해요(같은 문단이 두 레슨에 겹치지 않음)', () => {
  const [l1, l2] = [lessonOf('2-1'), lessonOf('2-2')];
  const body1 = JSON.stringify({ why: l1.why, learn: l1.learn, sections: l1.sections, mistakes: l1.mistakes, quiz: l1.quiz });
  assert.doesNotMatch(body1, /토큰/, '2-1에는 토큰이라는 말이 없어요');
  assert.match(body1, /조각/);
  assert.ok(!l1.terms.includes('token') && l2.terms.includes('token'));
  assert.match(l2.sections[0].paragraphs[0], /토큰이라고 해요/, '2-2 첫 문단이 토큰을 설명');
  const paras = (l) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'string'));
  const p2 = new Set(paras(l2));
  for (const p of paras(l1)) assert.ok(!p2.has(p), `2-1·2-2 같은 문단: ${p}`);
});

test('토큰 쪼개 보기는 2장에서 2-2 첫 소제목에만 하나 있고, 설명용 작은 창(windowSize) 막대를 둬요', () => {
  assert.deepEqual(
    CH2.map((l) => blocksOf(l, 'tokens').length),
    [0, 1, 0, 0],
  );
  const l2 = lessonOf('2-2');
  const [t2] = blocksOf(l2, 'tokens');
  assert.ok(l2.sections[0].paragraphs.includes(t2), '2-2 첫 소제목');
  assert.equal(t2.windowSize, 2000, '2-2는 설명용 작은 창');
  for (const lv of LEVELS) {
    const h1 = renderToStaticMarkup(h(LessonV3View, { lesson: lessonOf('2-1'), level: lv }));
    const h2 = renderToStaticMarkup(h(LessonV3View, { lesson: l2, level: lv }));
    assert.ok(!h1.includes('class="v3-tk"'), `2-1 ${lv}: 토큰 쪼개 보기 없음`);
    assert.ok(h2.includes('class="v3-tk"') && h2.includes('role="meter"'), `2-2 ${lv}`);
    assert.ok(h2.includes(T3.tokens.real), `2-2 ${lv}: 실제 창은 훨씬 커요`);
  }
});

test("2-3: 첫 소제목 '환각이 생기는 원리'에 질문 → 그럴듯한 다음 말 → 사실 확인 없이 완성 흐름과 근거를 주면 줄어든다는 강조가 있어요", () => {
  const l = lessonOf('2-3');
  assert.deepEqual(
    l.sections.map((s) => s.title),
    ['환각이 생기는 원리', '확인이 필요한 답의 유형', '출처 확인 방법'],
  );
  const why = l.sections[0];
  const flow = why.paragraphs.find((b) => b.type === 'flow');
  assert.deepEqual(flow.steps, ['질문', '그럴듯한 다음 말', '사실 확인 없이 완성']);
  const text = why.paragraphs.map((b) => (typeof b === 'string' ? b : b.text ?? '')).join(' ');
  assert.match(text, /다음 말을 이어 쓰/, '① 2-1과 연결');
  assert.match(text, /모르겠어요/, "② '모른다'보다 그럴듯한 답");
  assert.match(text, /드물거나 최근/, '③ 잘 틀리는 곳');
  assert.match(text, /숫자·이름·인용·링크/, '③ 정확해야 하는 것');
  assert.match(text, /근거를 함께 주면/, '④ 근거를 주면 줄어요');
  for (const lv of LEVELS) {
    const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
    assert.ok(html.includes('환각이 생기는 원리'), `2-3 ${lv}: 소제목`);
    assert.ok(html.includes('class="v3-toc"'), `2-3 ${lv}: 소제목 셋이라 목차`);
  }
});

test('2-4: 빠른 모델과 생각하는 모델이 답을 내는 순서를 두 칸 비교로 보여 주고(질문 → 답 / 질문 → 생각 → 답), 고르는 기준은 목록', () => {
  const l = lessonOf('2-4');
  assert.equal(l.sections[0].title, '빠른 모델과 생각하는 모델');
  const [pair] = l.sections[0].paragraphs.filter((b) => b.type === 'pair');
  assert.ok(pair, '구조 비교 블록');
  assert.deepEqual([pair.left.label, pair.left.title], ['빠른 모델', '질문 → 답']);
  assert.deepEqual([pair.right.label, pair.right.title], ['생각하는 모델', '질문 → 생각 → 답']);
  assert.ok(pair.right.items.length > pair.left.items.length, '생각하는 모델은 단계가 더 많아요');
  assert.match(l.sections[0].paragraphs.filter((b) => typeof b === 'string').join(' '), /느리고 토큰을 더 쓰지만, 여러 단계가 필요한 문제에 강해요/);
  const [list] = l.sections[1].paragraphs.filter((b) => b.type === 'list');
  assert.deepEqual(list.items.map((i) => i.head).slice(0, 2), ['빠른 모델', '생각하는 모델']);
});

test('실습은 2-2(컨텍스트 창 — 새 대화로 옮기기)에만 짧게, 무료로 되는 두 단계', () => {
  for (const id of ['2-1', '2-3', '2-4']) assert.equal(lessonOf(id).practice, undefined, `${id}: 실습 없음`);
  const p = lessonOf('2-2').practice;
  assert.equal(p.steps.length, 2);
  assert.ok(p.prompt.trim() && p.check.trim());
  assert.match(p.prompt, /새 대화/);
  assert.equal(p.minPlan, 'free');
  assert.equal(p.byAi, undefined, 'AI마다 다른 점이 없어 차이 블록 없음');
});

test('2장 용어: 왕초보 용어 풀이는 레슨마다 있고, 낱말은 용어사전과 레슨 terms에 있다', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH2) {
    assert.ok(v3Sections(l, 'beginner0').some((s) => s.section.terms?.length), `${l.id}: 왕초보 용어 풀이 있음`);
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  assert.equal(GLOSSARY.find((t) => t.id === 'temperature')?.module, 2, 'temperature는 용어사전에 2모듈 용어로 남아요');
});

test('2장 네 레슨은 모든 수준에서 형식 3 화면으로 그려지고, 비어 있는 칸(실수·목차)은 그리지 않는다', () => {
  for (const l of CH2) {
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.ok(!html.includes(T3.learn) && !html.includes(T3.why), `${l.id} ${lv}: 이름표 없음`);
      assert.equal(html.includes('class="v3-toc"'), l.sections.length >= 2, `${l.id} ${lv}: 목차는 소제목 2개 이상일 때만`);
      assert.equal(html.includes(`id="mistakes-title">${T3.mistakes}<`), l.mistakes.length > 0, `${l.id} ${lv}: 실수 칸`);
      assert.equal(html.includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
  }
});

test('2장 updates: 형식 3 개편 major는 그대로, 짧게 다시 정리한 minor(2026-12-06)와 겹침 정리 minor(2026-12-07) 기록', () => {
  for (const l of CH2) {
    const major = (l.updates ?? []).filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)'));
    assert.equal(major.length, 1, l.id);
    assert.equal(major[0].date, '2026-12-05', l.id);
    assert.ok(major[0].summary.some((s) => s.includes('끝낸 진도는 그대로예요')), l.id);
    const [prev, last] = l.updates.slice(-2);
    assert.deepEqual([prev.date, prev.level], ['2026-12-06', 'minor'], l.id);
    assert.ok(prev.note.includes('배우는 내용은 그대로예요'), l.id);
    assert.deepEqual([last.date, last.level], ['2026-12-07', 'minor'], l.id);
    assert.ok(last.note.startsWith('내용 정리') && last.note.includes('진도는 그대로예요'), l.id);
  }
});

test('2장은 지어낸 수치·모델 이름을 쓰지 않는다(창 크기·토큰 수·특정 모델 이름 없음)', () => {
  for (const l of CH2) {
    const text = JSON.stringify({ ...l, updates: undefined });
    assert.doesNotMatch(text, /\d[\d,]*\s*(토큰|tokens?)\b/i, `${l.id}: 토큰 수치`);
    assert.doesNotMatch(text, /GPT-\d|Claude \d|Gemini \d|Opus|Sonnet|Haiku|o\d-|Flash|Pro\b/, `${l.id}: 특정 모델 이름`);
  }
});
