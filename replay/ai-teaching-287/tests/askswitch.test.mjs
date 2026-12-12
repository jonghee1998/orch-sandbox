// 부탁 바꿔 보기(askswitch) 블록 검사: 스키마·글자 목록·답 예시 표시(짧은 목록·굵게)·렌더·전환·aria·높이 고정 CSS·브라우저 안에서만 동작.
// 블록 문장은 형식 확인용으로 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AskSwitch } from '../app/learn/[lesson]/AskSwitch.ts';
import { AskSwitchView, askSwitchLive } from '../app/learn/[lesson]/AskSwitchView.ts';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { ASKSWITCH_OPTIONS, SECTION_BLOCK_TYPES, blockTexts, validateLesson } from '../lib/curriculum.ts';
import { answerInline, parseAnswer } from '../lib/askswitch.ts';
import { lessonStyleProblems, v3StructureProblems } from '../lib/lesson-style.ts';
import { v3BodyTexts } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const T = UI_TEXT.lessonV3.askswitch;
const GLOSSARY = new Set(['server']);
const ICONS = loadIconNames();
const count = (html, s) => html.split(s).length - 1;
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음:\n${errs.join('\n')}`);

const SW = {
  type: 'askswitch',
  title: '같은 메모, 두 가지 부탁',
  options: [
    { label: '넓은 부탁', prompt: '정리해 줘', answer: '**정리**\n- 여러 이야기가 나왔어요.\n- 다음에 또 이야기해요.', note: '어디에 쓸지 몰라 다 옮겼어요.' },
    { label: '좁은 부탁', prompt: '할 일만 세 줄로 뽑아 줘', answer: '1. 시안 공유: 금요일\n2. 견적 받기: 화요일\n3. 장소 정리: 수요일' },
  ],
};

function withSwitch(mut) {
  const l = goodV3();
  const sw = structuredClone(SW);
  l.sections[0].paragraphs.splice(1, 0, sw);
  mut?.(sw, l);
  return l;
}
const errorsOf = (mut) => validateLesson(withSwitch(mut), GLOSSARY, ICONS);

test('askswitch는 블록 목록에 있고 스키마 검사(선택지 2~3개·label·prompt·answer 필수·note·title 선택·모르는 키·겹치는 이름)를 한다', () => {
  assert.ok(SECTION_BLOCK_TYPES.includes('askswitch'));
  assert.deepEqual([...ASKSWITCH_OPTIONS], [2, 3]);
  assert.deepEqual(errorsOf(), []);
  assert.deepEqual(errorsOf((sw) => delete sw.title), [], '제목은 없어도 돼요');
  assert.deepEqual(errorsOf((sw) => sw.options.push({ label: '셋째', prompt: '가', answer: '나' })), [], '선택지 3개까지');
  hasError(errorsOf((sw) => (sw.options = [sw.options[0]])), /options\(고를 부탁\)는 2~3개/);
  hasError(errorsOf((sw) => sw.options.push({ label: '셋', prompt: '가', answer: '나' }, { label: '넷', prompt: '가', answer: '나' })), /2~3개/);
  hasError(errorsOf((sw) => (sw.options[1].answer = ' ')), /options\[1\]/);
  hasError(errorsOf((sw) => (sw.options[0].prompt = '')), /options\[0\]/);
  hasError(errorsOf((sw) => (sw.options[0].note = '')), /options\[0\]/);
  hasError(errorsOf((sw) => (sw.options[0].tone = 'good')), /options\[0\]/);
  hasError(errorsOf((sw) => (sw.options[1].label = '넓은 부탁')), /버튼 이름\(label\)이 겹쳐요/);
  hasError(errorsOf((sw) => (sw.title = ' ')), /title\(제목\)/);
  hasError(errorsOf((sw) => (sw.extra = 1)), /extra: askswitch 블록에 모르는 필드/);
});

test('askswitch 글자는 blockTexts·읽는 시간에 들어가고, 문단 외 요소로 센다', () => {
  assert.deepEqual(blockTexts(SW), [
    SW.title,
    '넓은 부탁',
    '정리해 줘',
    SW.options[0].answer,
    SW.options[0].note,
    '좁은 부탁',
    '할 일만 세 줄로 뽑아 줘',
    SW.options[1].answer,
  ]);
  const l = withSwitch();
  assert.ok(v3BodyTexts(l).includes('할 일만 세 줄로 뽑아 줘'));
  assert.deepEqual(lessonStyleProblems(l), []);
  // 문단 둘 + askswitch 하나 + 강조 한 줄 하나 + 도식 = 문단 외 요소가 충분해요
  assert.deepEqual(v3StructureProblems(l), []);
});

test('답 예시 표시: 점 목록(- •)·번호 목록(1.)·**굵게**만, 나머지 줄은 문단', () => {
  assert.deepEqual(answerInline('앞 **굵게** 뒤'), [
    { text: '앞 ', strong: false },
    { text: '굵게', strong: true },
    { text: ' 뒤', strong: false },
  ]);
  assert.deepEqual(answerInline('짝 없는 ** 표시'), [{ text: '짝 없는 ** 표시', strong: false }]);
  const blocks = parseAnswer('첫 줄이에요.\n\n- 가\n• 나\n1. 하나\n2) 둘\n# 제목 아님');
  assert.deepEqual(
    blocks.map((b) => [b.kind, b.kind === 'p' ? b.parts.length : b.items.length]),
    [['p', 1], ['ul', 2], ['ol', 2], ['p', 1]],
  );
  assert.equal(blocks.at(-1).parts[0].text, '# 제목 아님', '다른 마크다운은 글자 그대로');
});

test('렌더: 제목·세그먼트 버튼(첫 선택지 눌림)·보낸 부탁·AI 답 예시·안내 한 줄·빈 알림 줄', () => {
  const html = renderToStaticMarkup(h(AskSwitch, { block: SW }));
  assert.match(html, /^<div class="v3-sw">/);
  assert.match(html, /<p class="v3-sw-t" id="([^"]+)-t">같은 메모, 두 가지 부탁<\/p>/);
  const titleId = /<p class="v3-sw-t" id="([^"]+)"/.exec(html)[1];
  assert.match(html, new RegExp(`<div class="v3-sw-seg" role="group" aria-labelledby="${titleId}">`), '버튼 묶음 이름은 제목');
  assert.equal(count(html, '<button type="button"'), 2);
  assert.match(html, /<button type="button" aria-pressed="true"[^>]*>넓은 부탁<\/button>/);
  assert.match(html, /<button type="button" aria-pressed="false"[^>]*>좁은 부탁<\/button>/);
  // 두 선택지를 다 그려 두고(높이 고정) 고른 것만 보여요. 안 보이는 쪽은 aria-hidden
  assert.equal(count(html, 'class="v3-sw-panel'), 2);
  assert.equal(count(html, 'class="v3-sw-panel is-on"'), 1);
  assert.equal(count(html, 'aria-hidden="true"'), 1);
  assert.match(html, /class="v3-sw-panel is-on"><p class="v3-sw-k">보낸 부탁<\/p><p class="v3-sw-q">정리해 줘<\/p><p class="v3-sw-k">AI 답 예시<\/p>/);
  assert.match(html, /<div class="v3-sw-a"><p><strong>정리<\/strong><\/p><ul><li>여러 이야기가 나왔어요.<\/li>/);
  assert.match(html, /<ol><li>시안 공유: 금요일<\/li>/);
  assert.match(html, /<p class="v3-sw-note">어디에 쓸지 몰라 다 옮겼어요.<\/p>/);
  assert.equal(count(html, 'v3-sw-note'), 1, '설명은 있는 선택지만');
  assert.match(html, /<p class="v3-sw-foot">실제 답은 AI·요금제마다 달라요<\/p>/);
  assert.match(html, /<p class="sr-only" aria-live="polite" aria-atomic="true"><\/p><\/div>$/, '처음에는 알리지 않아요');
  // 버튼은 자기가 바꾸는 칸을 가리켜요
  const controls = [...html.matchAll(/aria-controls="([^"]+)"/g)].map((m) => m[1]);
  for (const id of controls) assert.ok(html.includes(`id="${id}"`), id);
  // 제목이 없으면 버튼 묶음 이름은 '부탁 고르기'
  const { title: _t, ...noTitle } = SW;
  const html2 = renderToStaticMarkup(h(AskSwitch, { block: noTitle }));
  assert.ok(!html2.includes('v3-sw-t'));
  assert.match(html2, /role="group" aria-label="부탁 고르기"/);
});

test('전환: 고른 자리에 따라 눌린 버튼·보이는 칸이 바뀌고, 버튼을 누르면 그 자리로 onSelect, 알림 줄에 바뀐 부탁을 알려요', () => {
  const html = renderToStaticMarkup(h(AskSwitchView, { block: SW, selected: 1, id: 'x', live: askSwitchLive(SW, 1) }));
  assert.match(html, /aria-pressed="false" aria-controls="x-p0">넓은 부탁/);
  assert.match(html, /aria-pressed="true" aria-controls="x-p1">좁은 부탁/);
  assert.match(html, /<div id="x-p0" class="v3-sw-panel" aria-hidden="true">/);
  assert.match(html, /<div id="x-p1" class="v3-sw-panel is-on">/);
  assert.match(html, /aria-live="polite" aria-atomic="true">지금 보는 부탁: 좁은 부탁\. 보낸 부탁: 할 일만 세 줄로 뽑아 줘\. 아래 AI 답 예시가 바뀌었어요\.<\/p>/);
  assert.equal(askSwitchLive(SW, 9), '');
  // 범위 밖 자리는 가장 가까운 선택지로
  assert.match(renderToStaticMarkup(h(AskSwitchView, { block: SW, selected: 7, id: 'x' })), /aria-pressed="true" aria-controls="x-p1"/);

  // 버튼 onClick → onSelect(자리)
  const picked = [];
  const tree = AskSwitchView({ block: SW, selected: 0, id: 'x', onSelect: (i) => picked.push(i) });
  const buttons = [];
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement(n)) return;
    if (n.type === 'button') buttons.push(n);
    walk(n.props.children);
  };
  walk(tree);
  assert.equal(buttons.length, 2);
  buttons[1].props.onClick();
  buttons[0].props.onClick();
  assert.deepEqual(picked, [1, 0]);
});

test('레슨 본문: askswitch 블록은 그 소제목 자리에 그려져요', () => {
  const html = renderToStaticMarkup(h(LessonV3View, { lesson: withSwitch(), level: 'beginner' }));
  const sec = html.indexOf('id="sec-0-title"');
  const sw = html.indexOf('class="v3-sw"');
  const next = html.indexOf('id="sec-1-title"');
  assert.ok(sec < sw && sw < next, '첫 소제목 안');
  assert.ok(html.indexOf('그래서 파일은 내가 직접') > sw, '정해 둔 블록 순서대로');
});

test('CSS: 선택지를 같은 칸에 겹쳐 높이가 튀지 않고, 고른 것만 보이고, 움직임 줄이기를 따르고, 안내는 작은 회색 글씨', () => {
  const css = read('app/globals.css');
  const rule = (sel) => {
    const at = css.indexOf(`${sel} {`);
    assert.ok(at >= 0, sel);
    return css.slice(at, css.indexOf('}', at));
  };
  assert.match(rule('.lv3 .v3-sw-stage'), /display: grid/);
  assert.match(rule('.lv3 .v3-sw-panel'), /grid-area: 1 \/ 1/);
  assert.match(rule('.lv3 .v3-sw-panel'), /visibility: hidden/);
  assert.match(rule('.lv3 .v3-sw-panel.is-on'), /visibility: visible/);
  assert.match(rule('.lesson .lv3 .v3-sw .v3-sw-q'), /background: var\(--ground\)/, '보낸 부탁은 옅은 면');
  assert.match(rule('.lv3 .v3-sw-a'), /border: 1px solid var\(--rule\)/, '답 예시는 가는 선');
  assert.doesNotMatch(rule('.lv3 .v3-sw-a'), /border-left: [2-9]/, '한쪽 색 띠 없음');
  const foot = rule('.lesson .lv3 .v3-sw .v3-sw-foot');
  assert.match(foot, /font-size: 12\.5px/);
  assert.match(foot, /color: var\(--sub\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.lv3 \.v3-sw-panel \{\n    transition: none;/);
  assert.match(css, /@media \(max-width: 767px\) \{\n  \.lv3 \.v3-sw-seg button \{\n    min-height: 44px;/, '모바일 누르기 쉬운 크기');
});

test('브라우저 안에서만: AI 호출·저장·바깥 요청 코드가 없어요', () => {
  for (const p of ['app/learn/[lesson]/AskSwitch.ts', 'app/learn/[lesson]/AskSwitchView.ts', 'lib/askswitch.ts']) {
    const src = read(p);
    for (const re of [/fetch\(/, /XMLHttpRequest/, /localStorage/, /sessionStorage/, /WebSocket/, /sendBeacon/, /https?:\/\//])
      assert.doesNotMatch(src, re, `${p}: ${re}`);
  }
  assert.match(read('app/learn/[lesson]/AskSwitch.ts'), /^'use client';/);
});

test('UI 글자: 안내·이름표는 해요체', () => {
  assert.equal(T.foot, '실제 답은 AI·요금제마다 달라요');
  assert.equal(T.prompt, '보낸 부탁');
  assert.equal(T.answer, 'AI 답 예시');
});
