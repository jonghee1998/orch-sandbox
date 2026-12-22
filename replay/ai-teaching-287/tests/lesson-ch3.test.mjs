// 3장 레슨(3-1~3-5, 대화 잘하기)을 '기초 = 짧게, 써먹는 실습만' 구성으로 다시 쓴 결과 검사(docs/CONTENT_GUIDE.md '장 성격별 구성').
// - 레슨마다 도입 문단 1개, 소제목 1~2개(수준마다 같음, '조금 더' 없음), 읽는 시간 4분 이하, 체크 0~1개, 자주 하는 실수 0~2개.
// - 바로 써먹는 장이라 3-1~3-4에는 짧은 실습(2~3단계)을 두고, 3-1·3-2·3-3은 첫 소제목에 부탁 바꿔 보기(askswitch — 보낸 부탁과 AI 답 예시를 바꿔 봄)를 둬요.
// - 3-1은 화면 검사(PAGES lesson-3-1, 숙련자·Claude)가 여는 레슨이라 네 가지 재료 흐름 도식과 실습을 유지해요.
// - 메모리·프로젝트의 AI별 이름·위치는 3-4 실습의 AI별 차이 블록에만, 확실하지 않은 곳은 TODO(확인 필요)로 둬요.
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
import { assertDiagramDetail, updatesBeforeDetail } from './helpers/diagram-detail.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lessonOf = (id) => JSON.parse(read(`content/lessons/3/${id}.json`));
const IDS = ['3-1', '3-2', '3-3', '3-4', '3-5'];
const CH3 = IDS.map(lessonOf);
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;
const TODO = 'TODO(확인 필요)';
const blocksOf = (l, type) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && b.type === type));

test('3장 다섯 레슨은 형식 3이고 스키마·분량·금지 표현·구조 검사를 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    CH3.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 3]),
  );
  for (const l of CH3) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    assert.deepEqual(v3BodyWarnings(l), [], `${l.id}: 본문 문단 120자·2문장 이하`);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
  }
});

test('기초 = 짧게: 도입 1문단, 소제목 1~2개(수준마다 같음), 읽는 시간 4분 이하, 체크 0~1개, 실수 0~2개', () => {
  for (const l of CH3) {
    assert.equal(l.why.length, 1, `${l.id}: 도입 문단 하나`);
    assert.ok(l.sections.length >= 1 && l.sections.length <= 2, `${l.id}: 소제목 ${l.sections.length}개`);
    assert.ok(l.sections.every((s) => !s.levels), `${l.id}: 조금 더 소제목 없음`);
    for (const lv of LEVELS) assert.equal(v3Sections(l, lv).length, l.sections.length, `${l.id} ${lv}`);
    const min = v3ReadingMinutes(l);
    assert.ok(min <= 4, `${l.id}: 읽는 데 ${min}분`);
    assert.match(v3MetaLine(l, '3장'), new RegExp(`읽는 데 ${min}분`));
    assert.ok(l.quiz.length <= 1, `${l.id}: 체크 ${l.quiz.length}개`);
    assert.ok(l.mistakes.length <= 2, `${l.id}: 실수 ${l.mistakes.length}개`);
  }
});

test('체크는 오해하기 쉬운 3-2(맞장구)·3-4(메모리와 프로젝트)·3-5(긴 대화와 한도)에만 상황 판단 한 문제', () => {
  assert.deepEqual(
    CH3.map((l) => l.quiz.length),
    [0, 1, 0, 1, 1],
  );
  for (const id of ['3-2', '3-4', '3-5']) {
    const [q] = lessonOf(id).quiz;
    assert.equal(q.kind, 'situation', id);
    assert.equal(q.choices.length, 3, id);
    assert.ok(q.why.length >= 80, `${id}: 해설에 오답 이유까지`);
  }
  // 체크가 없으면 체크 칸을 그리지 않아요(슬롯을 받아도).
  const quiz = h('section', { id: 'quiz-slot' }, T3.quiz);
  for (const l of CH3)
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv, quiz }));
      assert.equal(html.includes('quiz-slot'), l.quiz.length > 0, `${l.id} ${lv}: 체크 칸`);
    }
});

test('써먹는 실습: 3-1~3-4에 2~3단계로 있고(무료), 개념 레슨 3-5에는 없다', () => {
  for (const id of ['3-1', '3-2', '3-3', '3-4']) {
    const p = lessonOf(id).practice;
    assert.ok(p, `${id}: 실습 있음`);
    assert.ok(p.steps.length >= 2 && p.steps.length <= 3, id);
    assert.ok(p.prompt.trim() && p.check.trim(), id);
    assert.equal(p.minPlan, 'free', id);
  }
  assert.equal(lessonOf('3-5').practice, undefined);
  assert.match(v3MetaLine(lessonOf('3-5'), '3장'), /실습 없음/);
  for (const id of ['3-1', '3-2', '3-3', '3-4']) assert.match(v3MetaLine(lessonOf(id), '3장'), /실습 있음/, id);
});

test('부탁 바꿔 보기: 3-1(처음/다듬은)·3-2(다시 써 줘/짚어서 고쳐 묻기)·3-3(자료만/할 일 먼저)은 첫 소제목에 askswitch', () => {
  const labels = {
    '3-1': ['기본 요청', '구체적 요청'],
    '3-2': ['다시 써 줘', '짚어서 고쳐 묻기'],
    '3-3': ['자료만 보냄', '할 일 먼저'],
  };
  for (const [id, want] of Object.entries(labels)) {
    const l = lessonOf(id);
    assert.equal(l.lead_compare, undefined, `${id}: 같은 역할의 부탁 비교는 askswitch로 바꿈`);
    const sw = l.sections[0].paragraphs.find((b) => typeof b === 'object' && b.type === 'askswitch');
    assert.ok(sw, `${id}: 첫 소제목에 부탁 바꿔 보기`);
    assert.deepEqual(sw.options.map((o) => o.label), want, id);
    for (const o of sw.options) assert.ok(o.prompt.trim() && o.answer.trim() && o.note?.trim(), `${id} ${o.label}: 보낸 부탁·답 예시·설명`);
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.ok(html.includes('v3-sw'), `${id} ${lv}: 부탁 바꿔 보기 그림`);
      assert.ok(html.includes(T3.askswitch.foot), `${id} ${lv}: 실제 답은 다르다는 안내`);
    }
  }
  assert.equal(blocksOf(lessonOf('3-2'), 'askswitch')[0].options[0].prompt, '다시 써 줘');
  // 넓은 부탁 답은 엉뚱하게(3-2는 시간을 바꿈, 3-3은 메모 속 부탁을 내 부탁으로 착각), 좁은 부탁 답은 조건대로
  const [vague, pointed] = blocksOf(lessonOf('3-2'), 'askswitch')[0].options;
  assert.match(vague.answer, /오후 3시/);
  assert.match(pointed.answer, /오후 4시/);
  assert.match(blocksOf(lessonOf('3-3'), 'askswitch')[0].options[0].answer, /검토할게요/);
  assert.equal(blocksOf(lessonOf('3-1'), 'askswitch')[0].options[1].answer.split('\n').length, 5, '다섯 줄로 뽑아 달라는 부탁에는 다섯 줄');
  assert.ok(CH3.filter((l) => blocksOf(l, 'askswitch').length > 0).length >= 2, '3장에 2개 이상');
  for (const id of ['3-4', '3-5']) assert.equal(blocksOf(lessonOf(id), 'askswitch').length, 0, `${id}: 부탁을 견주는 레슨이 아니라 없음`);
});

test("3-1: 버튼 이름 '기본 요청'·'구체적 요청'을 본문·표에서도 같게 쓰고, 옛 이름('한 줄 부탁'·'재료를 넣은 부탁')은 남지 않아요", () => {
  const l = lessonOf('3-1');
  const text = JSON.stringify({ ...l, updates: undefined });
  assert.doesNotMatch(text, /한 줄 부탁|재료를 넣은 부탁|더한 부탁/);
  assert.deepEqual(blocksOf(l, 'table')[0].head, ['빠진 것', '기본 요청', '구체적 요청']);
  assert.match(l.why[0], /^기본 요청에/);
  for (const lv of LEVELS) {
    const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
    assert.ok(html.includes('기본 요청') && html.includes('구체적 요청'), `3-1 ${lv}: 버튼 이름`);
  }
});

test('3-1: 좋은 요청의 네 가지(목적·맥락·형식·예시)를 목록과 흐름 도식으로 보여 주고, 실습은 나쁜·좋은 요청 비교(화면 검사 대상)', () => {
  const l = lessonOf('3-1');
  const s = l.sections.find((x) => x.diagram);
  assert.ok(s, '도식 있는 소제목');
  assert.equal(s.levels, undefined, '도식은 모든 수준에 보여요(화면 검사는 숙련자 3-1에서 도식을 확인)');
  const [list] = s.paragraphs.filter((b) => b.type === 'list');
  assert.deepEqual(
    list.items.map((i) => i.head),
    ['목적', '맥락', '형식', '예시'],
  );
  assert.equal(s.diagram.kind, 'flow');
  assert.deepEqual(
    s.diagram.nodes.map((n) => n.label),
    ['목적', '맥락', '형식', '예시'],
  );
  assert.ok(s.paragraphs.some((b) => b.type === 'diagram'), '도식 자리 블록');
  assert.ok(l.practice.prompt.includes('나쁜 요청') && l.practice.prompt.includes('좋은 요청'));
  // 다른 레슨은 구조·흐름 도식이 필요 없어 두지 않아요.
  for (const x of CH3.filter((y) => y.id !== '3-1')) assert.equal(x.sections.filter((y) => y.diagram).length, 0, x.id);
});

test('3-4: 메모리·프로젝트의 AI별 이름·위치는 차이 블록에, 확실하지 않은 곳은 TODO(확인 필요)와 무료 대안', () => {
  const l = lessonOf('3-4');
  const { byAi, freeAlt } = l.practice;
  assert.deepEqual(Object.keys(byAi).sort(), ['chatgpt', 'claude', 'gemini']);
  for (const [ai, b] of Object.entries(byAi)) {
    assert.ok(b.note.includes(TODO), `${ai}: 메뉴 위치·무료 여부는 확인 필요`);
    assert.equal(b.paidOnly, true, `${ai}: 무료 제공이 확실하지 않아 무료 대안을 보여 줘요`);
    assert.equal(b.steps, undefined, `${ai}: 공통 단계를 AI마다 복사하지 않아요`);
  }
  assert.ok(freeAlt.includes('메모장'), '기능이 없을 때 규칙 메모를 붙이는 무료 대안');
  // 본문 소제목은 AI 이름 없이 닿는 범위(메모리·프로젝트·내 소개 메모)를 비교해요.
  const [table] = blocksOf(l, 'table');
  assert.deepEqual(
    table.rows.map((r) => r[0]),
    ['메모리', '프로젝트', '내 소개 메모 붙이기'],
  );
  assert.doesNotMatch(JSON.stringify(l.sections), /ChatGPT|Claude|Gemini|TODO/);
});

test('3-5: 많이 쓰는 습관과 아끼는 습관은 두 칸 비교, 한도에 걸렸을 때는 번호 단계', () => {
  const l = lessonOf('3-5');
  const [pair] = blocksOf(l, 'pair');
  assert.ok(pair, '두 칸 비교');
  assert.equal(pair.left.items.length, pair.right.items.length);
  assert.equal(blocksOf(l, 'steps').length, 1);
});

test('3장 용어: 왕초보 용어 풀이는 레슨마다 있고, 낱말은 용어사전과 레슨 terms에 있다, 3장 용어는 3모듈', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH3) {
    assert.ok(v3Sections(l, 'beginner0').some((s) => s.section.terms?.length), `${l.id}: 왕초보 용어 풀이 있음`);
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  for (const id of ['prompt', 'context', 'few-shot', 'output-format', 'role', 'follow-up', 'sycophancy', 'memory', 'project', 'attachment', 'usage-limit'])
    assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 3, id);
});

test('3장 다섯 레슨은 모든 수준에서 그려지고, 소제목 2개면 목차, 용어 풀이는 왕초보만', () => {
  for (const l of CH3)
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.ok(!html.includes(T3.learn) && !html.includes(T3.why), `${l.id} ${lv}: 이름표 없음`);
      assert.equal(html.includes('class="v3-toc"'), l.sections.length >= 2, `${l.id} ${lv}: 목차는 소제목 2개 이상일 때만`);
      assert.equal(html.includes(`id="mistakes-title">${T3.mistakes}<`), l.mistakes.length > 0, `${l.id} ${lv}: 실수 칸`);
      assert.equal(html.includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
});

test('3장 updates: 형식 3 개편 major는 그대로, 3-3~3-5 added도 그대로, 짧게 다시 정리한 minor 기록(2026-12-06)', () => {
  for (const l of CH3) {
    const major = (l.updates ?? []).filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)'));
    assert.equal(major.length, 1, l.id);
    assert.equal(major[0].date, '2026-12-05', l.id);
    assert.ok(major[0].summary.some((s) => s.includes('끝낸 진도는 그대로예요')), l.id);
    // 3-1은 버튼 이름을 바꾼 '내용 정리' minor(2026-12-07)가 detail 기록 앞에 더 있어요.
    const tidy = updatesBeforeDetail(l).filter((u) => u.note.startsWith('내용 정리'));
    assert.equal(tidy.length, l.id === '3-1' ? 1 : 0, l.id);
    if (tidy.length) {
      assert.deepEqual([tidy[0].date, tidy[0].level], ['2026-12-07', 'minor'], l.id);
      assert.ok(tidy[0].note.includes('기본 요청') && tidy[0].note.includes('진도는 그대로예요'), l.id);
    }
    const last = updatesBeforeDetail(l).filter((u) => !tidy.includes(u)).at(-1);
    assert.deepEqual([last.date, last.level], ['2026-12-06', 'minor'], l.id);
    assert.ok(last.note.includes('배우는 내용은 그대로예요'), l.id);
  }
  for (const id of ['3-3', '3-4', '3-5']) assert.ok(lessonOf(id).updates.some((u) => u.level === 'added' && u.date === '2026-12-04'), id);
});

test('3장은 지어낸 수치·모델 이름·실데이터를 쓰지 않는다', () => {
  for (const l of CH3) {
    const text = JSON.stringify({ ...l, updates: undefined });
    assert.doesNotMatch(text, /\d[\d,]*\s*(토큰|tokens?|회|번까지)\b/i, `${l.id}: 한도·토큰 수치`);
    assert.doesNotMatch(text, /GPT-\d|Claude \d|Gemini \d|Opus|Sonnet|Haiku|o\d-|Flash|Pro\b|Plus\b/, `${l.id}: 특정 모델·요금제 이름`);
    assert.doesNotMatch(text, /\d{2,3}-\d{3,4}-\d{4}|@[a-z0-9-]+\.[a-z]/i, `${l.id}: 연락처`);
  }
});

// 도식 칸을 누르면 보이는 설명(detail): 레슨 본문을 읽고 칸마다 한 단계 자세한 장면을 적었어요.
test('3-1: 이 레슨 도식은 detail 칸이 2개 이상이고 강조 칸에 detail이 있다(updates에 minor 한 줄)', () => {
  for (const id of ['3-1']) assertDiagramDetail(lessonOf(id));
});
