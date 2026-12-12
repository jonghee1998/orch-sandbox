// 레슨 형식 3 본문 블록 6종(p·list·steps·table·callout·diagram)·실습 선택·구조 검사(연속 문단 ≤ 2, 문단 외 요소 ≥ 2).
// 블록 문장은 형식 확인용으로 지어낸 것이에요. 기준 픽스처는 확정 본보기 1-1(tests/helpers/lesson-v3.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, SECTION_BLOCK_TYPES, blockTexts, blockType, validateLesson } from '../lib/curriculum.ts';
import { V3_MAX_CONSECUTIVE_PARAGRAPHS, V3_MIN_NON_PARAGRAPH, lessonStyleProblems } from '../lib/lesson-style.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const GLOSSARY = new Set(['server']);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;

const errorsOf = (mutate) => {
  const l = goodV3();
  mutate(l);
  return validateLesson(l, GLOSSARY, ICONS);
};
const styleOf = (mutate) => {
  const l = goodV3();
  mutate(l);
  return lessonStyleProblems(l);
};
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음:\n${errs.join('\n')}`);
const count = (html, s) => html.split(s).length - 1;

const practiceSlot = h('section', { className: 'practice', 'aria-labelledby': 'practice-title' }, h('h2', { id: 'practice-title' }, T3.practice));
const quizSlot = h('section', { className: 'quiz', 'aria-labelledby': 'quiz-title' }, h('div', { className: 'sec' }, h('h2', { id: 'quiz-title' }, T3.quiz)));
const render = (lesson, level, extra = {}) =>
  renderToStaticMarkup(
    h(LessonV3View, {
      lesson,
      level,
      diagrams: { 1: h('figure', { 'data-diagram': 'sec1' }, 'DIAGRAM') },
      practice: practiceSlot,
      quiz: quizSlot,
      ...extra,
    }),
  );

/** 블록 6종을 다 쓴 소제목 하나 */
function withAllBlocks() {
  const l = goodV3();
  l.sections[1].paragraphs = [
    '파일을 올려도 원본이 옮겨지지 않아요.',
    { type: 'p', text: '복사본이 AI 쪽으로 가요.' },
    { type: 'list', items: ['보고서', { head: '사진.', text: '찍은 화면도 돼요.' }] },
    { type: 'steps', items: ['+를 눌러요.', '파일을 골라요.'] },
    { type: 'diagram' },
    {
      type: 'table',
      head: ['무엇', '원본', '복사본'],
      rows: [
        ['위치', '내 컴퓨터', '회사 서버'],
        ['고치면', '그대로', '바뀐 답'],
      ],
    },
    { type: 'callout', tone: 'remember', text: '고친 결과는 직접 저장해요.' },
    { type: 'callout', tone: 'caution', text: '주민번호가 든 파일은 올리지 않아요.' },
  ];
  return l;
}

test('블록 종류는 15가지(pair·flow·proscons·walkthrough·checklist·secret·askswitch·tokens·terminal 포함 — 렌더는 lesson-v3-render·lesson-v3-guide·askswitch·tokens·terminal 테스트)이고 문자열은 문단(p)으로 읽는다', () => {
  assert.deepEqual([...SECTION_BLOCK_TYPES], ['p', 'list', 'steps', 'table', 'callout', 'pair', 'flow', 'proscons', 'walkthrough', 'checklist', 'secret', 'askswitch', 'tokens', 'terminal', 'diagram']);
  assert.equal(blockType('문단이에요.'), 'p');
  assert.deepEqual(
    withAllBlocks().sections[1].paragraphs.map(blockType),
    ['p', 'p', 'list', 'steps', 'diagram', 'table', 'callout', 'callout'],
  );
  assert.deepEqual(blockTexts({ type: 'list', items: ['가', { head: '나', text: '다' }] }), ['가', '나', '다']);
  assert.deepEqual(blockTexts({ type: 'table', head: ['a', 'b'], rows: [['c', 'd']] }), ['a', 'b', 'c', 'd']);
  assert.deepEqual(blockTexts({ type: 'diagram' }), []);
});

test('형식 3 본문 블록 6종(p·list·steps·table·callout·diagram)은 스키마를 통과하고 화면에 그려진다', () => {
  const l = withAllBlocks();
  assert.deepEqual(validateLesson(l, GLOSSARY, ICONS), []);
  assert.deepEqual(lessonStyleProblems(l), []);
  const html = render(l, 'beginner');
  // 문자열과 p 블록은 문단
  assert.match(html, /<p>파일을 올려도 원본이 옮겨지지 않아요\.<\/p><p>복사본이 AI 쪽으로 가요\.<\/p>/);
  // 점 목록: 글자만 또는 굵은 머리말 + 설명
  assert.match(html, /<ul class="v3-list"><li>보고서<\/li><li><b>사진\.<\/b> 찍은 화면도 돼요\.<\/li><\/ul>/);
  // 번호 단계
  assert.match(html, /<ol class="v3-steps"><li>\+를 눌러요\.<\/li><li>파일을 골라요\.<\/li><\/ol>/);
  // 표: 머리행 th(col), 줄 머리 th(row), 칸마다 data-label(좁은 화면 카드용)
  assert.match(html, /<div class="v3-table"><table><thead><tr><th scope="col">무엇<\/th><th scope="col">원본<\/th><th scope="col">복사본<\/th><\/tr><\/thead>/);
  assert.match(html, /<tr><th scope="row">위치<\/th><td data-label="원본">내 컴퓨터<\/td><td data-label="복사본">회사 서버<\/td><\/tr>/);
  // 강조 한 줄: 머리말 없이 옅은 면 + 첫 문장 굵게(한 문장이면 전체). '주의'는 스크린 리더에만 앞말
  assert.match(html, /<p class="v3-callout v3-callout-remember"><strong>고친 결과는 직접 저장해요\.<\/strong><\/p>/);
  assert.match(html, /<p class="v3-callout v3-callout-caution"><span class="sr-only">주의: <\/span><strong>주민번호가 든 파일은 올리지 않아요\.<\/strong><\/p>/);
  assert.ok(!html.includes('<b>기억할 것</b>'));
  // 도식은 자리 블록 위치(단계와 표 사이)에 한 번만
  assert.equal(count(html, 'DIAGRAM'), 1);
  const d = html.indexOf('data-diagram="sec1"');
  assert.ok(html.indexOf('class="v3-steps"') < d && d < html.indexOf('class="v3-table"'));
  // 자리 블록이 없으면 도식은 블록들 아래(기존 동작)
  const plain = render(goodV3(), 'beginner');
  assert.equal(count(plain, 'DIAGRAM'), 1);
  assert.ok(plain.indexOf('data-diagram="sec1"') > plain.indexOf('v3-callout-caution'));
});

test('형식 3 블록 스키마: 종류·필드·표 2~5열·줄 칸 수·강조 종류·도식 자리 검사', () => {
  const blocksOf = (b) => errorsOf((l) => (l.sections[1].paragraphs = ['문단이에요.', b]));
  hasError(blocksOf({ type: 'quote', text: '가' }), /paragraphs\[1\]: .*type/);
  hasError(blocksOf(''), /paragraphs\[1\]: 빈 문단/);
  hasError(blocksOf(3), /paragraphs\[1\]: .*type/);
  hasError(blocksOf({ type: 'p', text: ' ' }), /paragraphs\[1\]\.text/);
  hasError(blocksOf({ type: 'p', text: '가', extra: 1 }), /paragraphs\[1\]\.extra/);
  hasError(blocksOf({ type: 'list', items: ['하나'] }), /items\(점 목록\)/);
  hasError(blocksOf({ type: 'list', items: ['하나', { head: '머리' }] }), /items\[1\]/);
  hasError(blocksOf({ type: 'steps', items: ['하나', ''] }), /items\(번호 단계\)/);
  hasError(blocksOf({ type: 'table', head: ['하나'], rows: [['가']] }), /head\(머리행\).*2~5칸/);
  hasError(blocksOf({ type: 'table', head: ['1', '2', '3', '4', '5', '6'], rows: [['가', '나', '다', '라', '마', '바']] }), /2~5칸/);
  assert.deepEqual(blocksOf({ type: 'table', head: ['1', '2', '3', '4', '5'], rows: [['가', '나', '다', '라', '마']] }), []);
  hasError(blocksOf({ type: 'table', head: ['가', '나'], rows: [] }), /rows/);
  hasError(blocksOf({ type: 'table', head: ['가', '나'], rows: [['하나']] }), /rows\[0\].*2칸/);
  hasError(blocksOf({ type: 'callout', tone: 'tip', text: '가' }), /tone/);
  hasError(errorsOf((l) => (l.sections[0].paragraphs = ['문단이에요.', { type: 'diagram' }])), /sections\[0\]\.paragraphs: 도식 자리가 있는데/);
  hasError(errorsOf((l) => (l.sections[1].paragraphs = ['문단이에요.', { type: 'diagram' }, { type: 'diagram' }])), /하나만/);
  hasError(errorsOf((l) => (l.sections[1].paragraphs = [{ type: 'diagram' }])), /글이 없습니다/);
});

test('블록 안 글도 금지 표현·문장 수 검사를 받는다', () => {
  assert.ok(styleOf((l) => (l.sections[1].paragraphs[2].text = '마법 같아요.')).some((e) => /paragraphs\[2\]\.text: 금지 표현 '마법'/.test(e)));
  assert.ok(styleOf((l) => (l.sections[1].paragraphs[2].text = '하나요. 둘이요. 셋이요. 넷이요.')).some((e) => /sections\[1\]\.paragraphs\[2\]: 문장 4개/.test(e)));
  assert.ok(
    styleOf((l) => l.sections[0].paragraphs.push({ type: 'list', items: ['가요!', '나요.'] })).some((e) => /'!' 1개/.test(e)),
  );
});

test('실습은 선택: practice가 없으면 스키마를 통과하고 실습 칸 없이 체크로 넘어간다', () => {
  const l = goodV3();
  delete l.practice;
  assert.deepEqual(validateLesson(l, GLOSSARY, ICONS), []);
  assert.deepEqual(lessonStyleProblems(l), []);
  for (const lv of LEVELS) {
    const html = render(l, lv, { practice: undefined });
    assert.ok(!html.includes('practice-title'), lv);
    assert.ok(!html.includes(`>${T3.practice}<`), lv);
    const m = html.indexOf(`id="mistakes-title">${T3.mistakes}<`);
    const q = html.indexOf(`id="quiz-title">${T3.quiz}<`);
    assert.ok(m > 0 && q > m, lv);
  }
  // 있으면 여전히 검사해요
  hasError(errorsOf((x) => (x.practice = '실습')), /practice: 객체가 아닙니다/);
  // LessonBody는 practice가 있을 때만 실습 칸(PracticeSection)을 넘겨요
  const body = read('app/learn/[lesson]/LessonBody.tsx');
  assert.match(body, /practice=\{\s*lesson\.practice \? \(\s*<PracticeSection\b[\s\S]*?\) : null\s*\}/);
});

test(`형식 3 구조 검사: 소제목 안 연속 문단 ≤ ${V3_MAX_CONSECUTIVE_PARAGRAPHS}, 본문 문단 외 요소 ≥ ${V3_MIN_NON_PARAGRAPH}`, () => {
  assert.equal(V3_MAX_CONSECUTIVE_PARAGRAPHS, 2);
  assert.equal(V3_MIN_NON_PARAGRAPH, 2);
  // 문단 셋이 이어지면 걸려요(문자열·p 블록이 섞여도)
  const three = styleOf((l) => (l.sections[0].paragraphs = ['가요.', { type: 'p', text: '나요.' }, '다요.']));
  assert.ok(three.some((e) => /sections\[0\]: 문단 3개가 이어져요/.test(e)), three.join('\n'));
  // 사이에 다른 요소가 끼면 괜찮아요
  const split = styleOf((l) => (l.sections[0].paragraphs = ['가요.', '나요.', { type: 'callout', tone: 'remember', text: '다요.' }, '라요.']));
  assert.ok(!split.some((e) => /이어져요/.test(e)), split.join('\n'));
  // 본보기 픽스처는 강조 한 줄 + 도식 = 2개. 둘 다 빼면 0개, 도식만 빼면 1개
  const none = styleOf((l) => {
    l.sections[1].paragraphs = l.sections[1].paragraphs.slice(0, 2);
    delete l.sections[1].diagram;
  });
  assert.ok(none.some((e) => /문단 외 요소.* 0개\(레슨당 최소 2개\)/.test(e)), none.join('\n'));
  assert.ok(styleOf((l) => delete l.sections[1].diagram).some((e) => /문단 외 요소.* 1개/.test(e)));
  // 도식 자리 블록과 diagram 필드는 한 번만 세요
  const marked = styleOf((l) => (l.sections[1].paragraphs = [...l.sections[1].paragraphs.slice(0, 2), { type: 'diagram' }]));
  assert.ok(marked.some((e) => /문단 외 요소.* 1개/.test(e)), marked.join('\n'));
  // 알게 되는 것·자주 하는 실수 목록은 본문이 아니라 세지 않아요(이 픽스처에도 둘 다 있지만 위에서 0개)
  assert.deepEqual(lessonStyleProblems(withAllBlocks()), []);
});

test('CSS: 강조 한 줄은 한쪽 색 띠 없이 옅은 면, 표는 얇은 선, 기존 토큰만, 표는 390에서 줄마다 카드로 접힘', () => {
  const css = read('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (sel) => {
    const at = css.indexOf(`\n${sel} {`);
    assert.ok(at >= 0, `${sel} 규칙 없음`);
    return css.slice(at, css.indexOf('}', at));
  };
  const callout = rule('.lesson .lv3 section p.v3-callout');
  assert.doesNotMatch(callout, /border-left/);
  assert.match(callout, /background: var\(--spot-soft\)/);
  const caution = rule('.lesson .lv3 section p.v3-callout-caution');
  assert.doesNotMatch(caution, /border-left/);
  assert.match(caution, /background: var\(--note\)/);
  assert.match(rule('.lv3 .v3-table td'), /border-bottom: 1px solid var\(--rule\)/);
  // 새 색 값(#…·rgb)을 쓰지 않아요
  for (const sel of [
    '.lesson .lv3 section p.v3-callout',
    '.lesson .lv3 section p.v3-callout-caution',
    '.lv3 .v3-table thead th',
    '.lv3 .v3-table tbody th',
    '.lv3 .v3-list li::marker',
  ])
    assert.doesNotMatch(rule(sel), /#[0-9a-f]{3,6}\b|rgb/i, sel);
  // 좁은 화면 접기: 390에서 켜지고 1280에서는 꺼지는 max-width 미디어 쿼리 안에서 thead 숨김, 줄·칸 block, 칸 이름은 data-label
  const m = /@media \(max-width: (\d+)px\) \{\s*\.lv3 \.v3-table thead \{/.exec(css);
  assert.ok(m, '표 접기 미디어 쿼리 없음');
  assert.ok(Number(m[1]) >= 390 && Number(m[1]) < 1280, `접는 폭 ${m[1]}px`);
  const block = css.slice(m.index, css.indexOf('\n}\n', m.index));
  assert.match(block, /\.v3-table thead \{[^}]*position: absolute/);
  assert.match(block, /\.v3-table tr,[\s\S]*display: block/);
  assert.match(block, /\.v3-table tr \{[^}]*border: 1px solid var\(--rule\)/);
  assert.match(block, /\.v3-table td::before \{[^}]*content: attr\(data-label\)/);
});

test('1장 네 레슨은 구조 검사(연속 문단 ≤ 2·문단 외 요소 ≥ 2)를 통과하고, 블록으로 바꿔도 문장은 그대로다', () => {
  for (const id of ['1-1', '1-2', '1-3', '1-4']) {
    const l = JSON.parse(read(`content/lessons/1/${id}.json`));
    const problems = lessonStyleProblems(l).filter((e) => /이어져요|문단 외 요소/.test(e));
    assert.deepEqual(problems, [], id);
  }
  // 1-1: 강조 한 줄 두 개(기억할 것·주의)로 구조만 바꿨어요 — 확정 문장은 lesson-ch1 테스트가 글자 그대로 비교해요
  const l = JSON.parse(read('content/lessons/1/1-1.json'));
  const kinds = l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b !== 'string').map((b) => `${b.type}:${b.tone}`));
  assert.deepEqual(kinds, ['callout:remember', 'callout:caution']);
});
