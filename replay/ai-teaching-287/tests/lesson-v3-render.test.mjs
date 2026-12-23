// 레슨 본문 v3 화면(docs/design/README.md '레슨 본문 v3', 시안 docs/design/comp-lesson-v3.html):
// 이름표 없는 도입 문단(첫 문장 굵게)·메타 한 줄·목차·부탁 비교(lead_compare)·덧붙임(aside)·두 칸 비교(pair)·흐름(flow)·
// 문단 첫 문장 굵게·강조 한 줄(색 띠 없음)·CSS(한쪽 색 띠·eyebrow 없음). 블록 문장은 형식 확인용으로 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ARROW_DOWN_LIGHT_PATH,
  ARROW_RIGHT_LIGHT_PATH,
  LessonMeta,
  LessonV3View,
  PAIR_STACK_CHARS,
} from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { lessonStyleProblems } from '../lib/lesson-style.ts';
import { READ_CHARS_PER_MIN, READ_MIN_MINUTES, emphasizeFirst, v3BodyTexts, v3MetaLine, v3ReadingMinutes, v3Sections } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const GLOSSARY = new Set(['server']);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;
const count = (html, s) => html.split(s).length - 1;
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음:\n${errs.join('\n')}`);
const render = (lesson, level = 'beginner') => renderToStaticMarkup(h(LessonV3View, { lesson, level }));

const LEAD_COMPARE = {
  rows: [
    { label: '넓은 부탁', note: '무엇을 넣을지 AI가 정함', text: '사이트 만들어 줘', tone: 'plain' },
    { label: '좁은 부탁', note: '결과를 바로 맞춰 볼 수 있음', text: '이번 달 모임 안내 한 장. 날짜, 장소만 보여 줘.', tone: 'good' },
  ],
};
const ASIDE = '인터넷 공개는 선택이에요. 이 장 마지막에 고르고, 안 해도 끝까지 갈 수 있어요.';
const PAIR = {
  type: 'pair',
  left: { label: '처음 생각', title: '모임 사이트', items: ['회원 가입', '후기 게시판'] },
  right: { label: '줄인 뒤', title: '이번 달 안내 한 장', items: ['날짜', '장소'] },
};
const FLOW = { type: 'flow', steps: ['부탁', '확인', '고치기'] };

/** 새 선택 필드와 새 블록을 다 쓴 픽스처 */
function withV3Extras() {
  const l = goodV3();
  l.lead_compare = structuredClone(LEAD_COMPARE);
  l.aside = ASIDE;
  l.sections[0].paragraphs.push(structuredClone(PAIR), '작게 끝까지 만들어 봐야 한 바퀴를 겪어요.', structuredClone(FLOW));
  return l;
}

const allLessons = () => {
  const root = new URL('../content/lessons/', import.meta.url);
  return readdirSync(root).flatMap((dir) =>
    readdirSync(new URL(`${dir}/`, root))
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(new URL(`${dir}/${f}`, root), 'utf8'))),
  );
};

// ---------- 이름표 없음·목차·메타 ----------
test("형식 3 HTML에 '이 레슨에서 알게 되는 것'·'왜 중요한가요' 글자가 없고, 도입 문단 첫 문장이 굵다", () => {
  for (const l of [goodV3(), withV3Extras()])
    for (const lv of LEVELS) {
      const html = render(l, lv);
      assert.ok(!html.includes(T3.learn), lv);
      assert.ok(!html.includes(T3.why), lv);
      for (const s of l.learn) assert.ok(!html.includes(s), `learn 목록이 보임: ${s}`);
      assert.match(html, /^<div class="lv3"><div class="v3-intro"><p class="v3-lead"><strong>AI를 질문하고 답받는 채팅으로만 쓰면 절반만 쓰는 거예요\.<\/strong> 보고서/);
    }
});

test('목차: 이 수준에 보이는 소제목마다 링크 하나, 누르면 그 소제목 h2 id로 이동, 오른쪽 아래 화살표', () => {
  const l = goodV3();
  for (const lv of LEVELS) {
    const html = render(l, lv);
    const secs = v3Sections(l, lv);
    const nav = html.slice(html.indexOf('<nav class="v3-toc"'), html.indexOf('</nav>') + 6);
    assert.match(nav, new RegExp(`^<nav class="v3-toc" aria-label="${T3.toc}"><ol>`));
    assert.equal(count(nav, '<a href="#'), secs.length, lv);
    for (const { index, section } of secs) {
      assert.ok(nav.includes(`<a href="#sec-${index}-title"><span>${section.title}</span><svg`), `${lv}: ${section.title}`);
      assert.equal(count(html, `id="sec-${index}-title"`), 1, '링크 대상 h2 id가 하나');
    }
    assert.equal(count(nav, ARROW_DOWN_LIGHT_PATH), secs.length);
    // 목차는 도입 문단 다음, 첫 소제목 앞
    assert.ok(html.indexOf('class="v3-lead"') < html.indexOf('class="v3-toc"'));
    assert.ok(html.indexOf('class="v3-toc"') < html.indexOf(`id="sec-${secs[0].index}-title"`));
  }
});

test(`메타 한 줄: '<장 제목> · 읽는 데 N분 · 실습 있음|없음' — 본문 글자 ${READ_CHARS_PER_MIN}자에 1분(올림), 최소 ${READ_MIN_MINUTES}분`, () => {
  assert.equal(READ_CHARS_PER_MIN, 500);
  assert.equal(READ_MIN_MINUTES, 2);
  const l = goodV3();
  const chars = v3BodyTexts(l).join('').replace(/\s+/g, '').length;
  assert.equal(v3ReadingMinutes(l), Math.max(2, Math.ceil(chars / 500)));
  // 짧은 레슨은 최소 2분
  const short = goodV3();
  short.sections = [{ title: '짧게', paragraphs: ['한 줄이에요.'] }];
  short.why = ['짧아요.'];
  short.mistakes = [{ title: '가.', body: '나.' }];
  assert.equal(v3ReadingMinutes(short), 2);
  // 긴 레슨: 공백 빼고 2,600자면 6분, 실습·체크 글자는 세지 않아요
  const long = goodV3();
  long.why = ['가'.repeat(2600)];
  long.sections = [{ title: '', paragraphs: [] }];
  long.mistakes = [];
  assert.equal(v3ReadingMinutes(long), 6);
  long.practice.prompt = '나'.repeat(5000);
  assert.equal(v3ReadingMinutes(long), 6);
  // 줄 모양
  assert.equal(v3MetaLine(l, '1장 AI와 친해지기'), `1장 AI와 친해지기 · 읽는 데 ${v3ReadingMinutes(l)}분 · 실습 있음`);
  delete l.practice;
  assert.equal(v3MetaLine(l, '1장 AI와 친해지기'), `1장 AI와 친해지기 · 읽는 데 ${v3ReadingMinutes(l)}분 · 실습 없음`);
  assert.equal(renderToStaticMarkup(h(LessonMeta, { lesson: l, chapter: '1장 AI와 친해지기' })), `<p class="v3-meta">${v3MetaLine(l, '1장 AI와 친해지기')}</p>`);
});

test('page: 형식 3은 제목 바로 아래 메타 한 줄, 제목 위 작은 라벨(레슨 번호·진도 점)은 없음', () => {
  const page = read('app/learn/[lesson]/page.tsx');
  assert.match(page, /<h1>\{lesson\.title\}<\/h1>\n\s*\{isLessonV3\(lesson\) \? <LessonMeta lesson=\{lesson\} chapter=\{chapterTitle\} \/> : null\}/);
  assert.doesNotMatch(page, /className="eyeline"|className="dots"/);
  assert.match(page, /const chapterTitle = `\$\{chapterLabel\(lesson\.module\)\} \$\{mod\?\.title \?\? ''\}`/);
});

// ---------- 부탁 비교·덧붙임 ----------
test('lead_compare: 도입 문단 바로 뒤 두 줄(위 plain·아래 good), 줄마다 머리말·오른쪽 설명·문장', () => {
  const l = withV3Extras();
  assert.deepEqual(validateLesson(l, GLOSSARY, ICONS), []);
  assert.deepEqual(lessonStyleProblems(l), []);
  const html = render(l);
  assert.ok(
    html.includes(
      '<div class="v3-ask"><div class="v3-ask-row v3-ask-plain"><p class="v3-ask-who"><span>넓은 부탁</span> <span class="v3-ask-note">무엇을 넣을지 AI가 정함</span></p><p class="v3-ask-q">사이트 만들어 줘</p></div>' +
        '<div class="v3-ask-row v3-ask-good"><p class="v3-ask-who"><span>좁은 부탁</span> <span class="v3-ask-note">결과를 바로 맞춰 볼 수 있음</span></p><p class="v3-ask-q">이번 달 모임 안내 한 장. 날짜, 장소만 보여 줘.</p></div></div>',
    ),
  );
  // 순서: 도입 문단 → 부탁 비교 → 목차 → 덧붙임 → 소제목
  const at = ['</p><div class="v3-ask">', 'class="v3-toc"', 'class="v3-aside"', 'id="sec-0-title"'].map((s) => html.indexOf(s));
  for (let i = 1; i < at.length; i++) assert.ok(at[i - 1] >= 0 && at[i - 1] < at[i], `${i}`);
  assert.ok(html.indexOf('class="v3-lead"') < at[0]);
  // 없으면 그리지 않아요(기존 레슨 그대로)
  assert.ok(!render(goodV3()).includes('v3-ask'));
  // 스키마
  const errorsOf = (mutate) => {
    const x = withV3Extras();
    mutate(x);
    return validateLesson(x, GLOSSARY, ICONS);
  };
  hasError(errorsOf((x) => (x.lead_compare = { rows: [x.lead_compare.rows[0]] })), /lead_compare\.rows는 2~3줄/);
  hasError(errorsOf((x) => (x.lead_compare.rows[1].tone = 'bad')), /lead_compare\.rows\[1\]/);
  hasError(errorsOf((x) => (x.lead_compare.rows[0].note = ' ')), /lead_compare\.rows\[0\]/);
  hasError(errorsOf((x) => (x.lead_compare.rows[0].extra = '가')), /lead_compare\.rows\[0\]/);
  hasError(errorsOf((x) => (x.lead_compare = [])), /lead_compare는/);
});

test('aside: 목차 아래 한 줄, 첫 문장은 진하게·나머지는 그대로(작은 회색은 CSS)', () => {
  const html = render(withV3Extras());
  assert.ok(html.includes('<p class="v3-aside"><strong>인터넷 공개는 선택이에요.</strong> 이 장 마지막에 고르고, 안 해도 끝까지 갈 수 있어요.</p>'));
  assert.ok(html.indexOf('</nav><p class="v3-aside">') > 0, '목차 바로 아래');
  assert.ok(!render(goodV3()).includes('v3-aside'));
  const l = withV3Extras();
  l.aside = ' ';
  hasError(validateLesson(l, GLOSSARY, ICONS), /aside/);
  l.aside = '하나요. 둘이요. 셋이요. 넷이요.';
  assert.ok(lessonStyleProblems(l).some((e) => /aside: 문장 4개/.test(e)));
});

// ---------- 두 칸 비교·흐름 ----------
test('pair: 왼쪽(빼는 쪽)·오른쪽(남기는 쪽) 두 칸, 머리말 → 제목 → 항목. 글이 길면 좁은 화면에서 접는 표시', () => {
  const html = render(withV3Extras());
  assert.ok(
    html.includes(
      '<div class="v3-pair"><div class="v3-pair-out"><p class="v3-pair-k">처음 생각</p><p class="v3-pair-t">모임 사이트</p><ul><li>회원 가입</li><li>후기 게시판</li></ul></div>' +
        '<div class="v3-pair-in"><p class="v3-pair-k">줄인 뒤</p><p class="v3-pair-t">이번 달 안내 한 장</p><ul><li>날짜</li><li>장소</li></ul></div></div>',
    ),
  );
  assert.equal(PAIR_STACK_CHARS, 12);
  const long = withV3Extras();
  long.sections[0].paragraphs[2].right.items = ['이번 달에 읽을 책 제목과 지은이'];
  assert.ok(render(long).includes('<div class="v3-pair v3-pair-stack">'));
  // 스키마
  const errorsOf = (side) => {
    const x = withV3Extras();
    x.sections[0].paragraphs[2].left = side;
    return validateLesson(x, GLOSSARY, ICONS);
  };
  hasError(errorsOf({ label: '가', title: '나', items: [] }), /paragraphs\[2\]\.left/);
  hasError(errorsOf({ label: '가', title: ' ', items: ['다'] }), /paragraphs\[2\]\.left/);
  hasError(errorsOf({ label: '가', title: '나', items: ['1', '2', '3', '4', '5', '6'] }), /paragraphs\[2\]\.left/);
  hasError(errorsOf({ label: '가', title: '나', items: ['다'], tone: 'x' }), /paragraphs\[2\]\.left/);
});

test('flow: 단계 이름 2~5개, 사이에 가는 화살표 아이콘(단계 수 - 1개), 이름마다 밑줄용 span', () => {
  const html = render(withV3Extras());
  const at = html.indexOf('<ol class="v3-flow">');
  assert.ok(at > 0);
  const flow = html.slice(at, html.indexOf('</ol>', at) + 5);
  assert.equal(count(flow, '<li>'), 3);
  assert.equal(count(flow, ARROW_RIGHT_LIGHT_PATH), 2);
  assert.match(flow, /^<ol class="v3-flow"><li><span>부탁<\/span><\/li><li><svg [^>]*aria-hidden="true"[^>]*><path d="[^"]+"><\/path><\/svg><span>확인<\/span><\/li>/);
  const stepsErr = (steps) => {
    const x = withV3Extras();
    x.sections[0].paragraphs[4].steps = steps;
    return validateLesson(x, GLOSSARY, ICONS);
  };
  hasError(stepsErr(['하나']), /steps\(흐름 단계\).*2~5개/);
  hasError(stepsErr(['1', '2', '3', '4', '5', '6']), /2~5개/);
  hasError(stepsErr(['가', ' ']), /2~5개/);
  // pair·flow는 본문 문단 외 요소로 세요(연속 문단을 끊어요)
  const y = goodV3();
  y.sections[0].paragraphs = ['가요.', '나요.', structuredClone(FLOW), '다요.'];
  assert.ok(!lessonStyleProblems(y).some((e) => /이어져요/.test(e)));
});

test('화살표 아이콘 path는 @phosphor-icons/core 파일과 같다', () => {
  const pathOf = (name) => /<path d="([^"]+)"/.exec(read(`node_modules/@phosphor-icons/core/assets/light/${name}-light.svg`))[1];
  assert.equal(ARROW_DOWN_LIGHT_PATH, pathOf('arrow-down'));
  assert.equal(ARROW_RIGHT_LIGHT_PATH, pathOf('arrow-right'));
});

// ---------- 문단 첫 문장 굵게 ----------
test('본문 문단은 첫 문장을 자동으로 굵게, **굵게** 표시가 있으면 그것을 따른다, 한 문장 문단은 그대로', () => {
  assert.deepEqual(emphasizeFirst('첫 문장이에요. 둘째예요.'), [
    { text: '첫 문장이에요.', strong: true },
    { text: ' 둘째예요.', strong: false },
  ]);
  assert.deepEqual(emphasizeFirst('왜일까요? 이유가 있어요.')[0], { text: '왜일까요?', strong: true });
  assert.deepEqual(emphasizeFirst('한 문장뿐이에요.'), [{ text: '한 문장뿐이에요.', strong: false }]);
  assert.deepEqual(emphasizeFirst('한 문장뿐이에요.', true), [{ text: '한 문장뿐이에요.', strong: true }]);
  assert.deepEqual(emphasizeFirst('앞은 그대로, **여기만** 굵게요. 다음 문장이에요.'), [
    { text: '앞은 그대로, ', strong: false },
    { text: '여기만', strong: true },
    { text: ' 굵게요. 다음 문장이에요.', strong: false },
  ]);
  const l = goodV3();
  l.sections[0].paragraphs[1] = { type: 'p', text: '파일은 **내가 직접** 골라요. 다음 문장이에요.' };
  l.sections[0].paragraphs.push('한 줄 문단이에요.');
  const html = render(l);
  assert.ok(html.includes('<p><strong>채팅창에 &quot;바탕화면에 있는 이력서 고쳐 줘&quot;라고 쓰면 AI는 그 파일을 찾지 못해요.</strong> AI는 내 컴퓨터가'));
  assert.ok(html.includes('<p>파일은 <strong>내가 직접</strong> 골라요. 다음 문장이에요.</p>'));
  assert.ok(html.includes('<p>한 줄 문단이에요.</p>'));
  assert.ok(!html.includes('**'));
  // TODO(확인 필요) 표시는 지운 뒤 굵게 해요
  l.sections[0].paragraphs[0] = '메뉴 이름은 바뀔 수 있어요 TODO(확인 필요). 다음 문장이에요.';
  assert.ok(!render(l).includes('TODO'));
});

// ---------- 기존 레슨 그대로 ----------
// 목차는 그 수준에 보이는 소제목이 2개 이상일 때만 그려요(짧은 기초 레슨은 소제목 1개도 돼요 — 예: 2-4).
test('기존 레슨 파일(새 필드 없음)은 그대로 스키마를 통과하고 모든 수준에서 그려진다(소제목 2개 이상이면 목차와 함께)', () => {
  const lessons = allLessons().filter(isLessonV3);
  assert.ok(lessons.length >= 50, `${lessons.length}`);
  for (const l of lessons)
    for (const lv of LEVELS) {
      const html = render(l, lv);
      const shown = l.sections.filter((s) => !s.levels || s.levels.includes(lv)).length;
      assert.equal(html.includes('<nav class="v3-toc"'), shown >= 2, `${l.id} ${lv}: 소제목 ${shown}개`);
      assert.ok(html.includes('<p class="v3-lead"><strong>'), `${l.id} ${lv}: 도입 첫 문장 굵게`);
      assert.ok(!html.includes(T3.learn) && !html.includes(T3.why), `${l.id} ${lv}`);
      assert.ok(/^\d+$/.test(String(v3ReadingMinutes(l))) && v3ReadingMinutes(l) >= 2, l.id);
    }
});

// ---------- CSS ----------
test('CSS: 한쪽 색 띠(border-left 강조)·eyebrow가 없고, 새 칸은 기존 토큰만 쓴다', () => {
  const css = read('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '');
  // 한쪽 색 띠: border-left·border-inline-start 강조가 없어요(구분선은 오른쪽 가는 선·위아래 선만)
  assert.doesNotMatch(css, /border-left(-color|-width)?\s*:/);
  assert.doesNotMatch(css, /border-inline-start(-color|-width)?\s*:/);
  // eyebrow(제목 위 작은 라벨): 클래스도, 예전 레슨 머리 줄(.eyeline·.dots)도 없어요
  assert.doesNotMatch(css, /eyebrow|\.eyeline|\.dots\b/);
  const rule = (sel) => {
    const at = css.indexOf(`\n${sel} {`);
    assert.ok(at >= 0, `${sel} 규칙 없음`);
    return css.slice(at, css.indexOf('}', at));
  };
  assert.match(rule('.lv3 .v3-toc'), /border-top: 1px solid var\(--ink\)/);
  assert.match(rule('.lv3 .v3-toc a'), /border-bottom: 1px solid var\(--rule\)/);
  assert.match(rule('.lv3 .v3-lead'), /font-size: 17\.5px/);
  assert.match(rule('.lv3 .v3-pair'), /border-top: 1px solid var\(--ink\)/);
  assert.match(rule('.lv3 .v3-pair > .v3-pair-out'), /border-right: 1px solid var\(--rule\)/);
  assert.match(rule('.lv3 .v3-pair-out li'), /text-decoration: line-through/);
  assert.match(rule('.lesson .lv3 .v3-pair-in .v3-pair-t'), /color: var\(--spot\)/);
  assert.match(rule('.lv3 .v3-flow span'), /border-bottom: 2px solid var\(--select\)/);
  assert.match(rule('.lv3 .v3-ask-good'), /background: var\(--spot-soft\)/);
  assert.match(rule('.lv3 .v3-aside'), /font-size: 14px/);
  assert.match(rule('.lv3'), /line-height: 1\.7/);
  assert.match(rule('.lv3'), /word-break: keep-all/);
  for (const sel of ['.lv3 .v3-toc', '.lv3 .v3-lead', '.lv3 .v3-ask', '.lv3 .v3-ask-who', '.lv3 .v3-aside', '.lv3 .v3-pair', '.lv3 .v3-flow', '.lv3 .v3-flow span', '.lesson .v3-meta'])
    assert.doesNotMatch(rule(sel), /#[0-9a-f]{3,6}\b|rgb/i, sel);
  // 모바일(1023px 이하): 본문 16px, 도입 문단 17px. 두 칸 비교는 767px 이하에서 긴 것만 접어요
  const mobile = /@media \(max-width: 1023px\) \{\s*\.lv3 \{\s*font-size: 16px;\s*\}\s*\.lv3 \.v3-lead \{\s*font-size: 17px;/.exec(css);
  assert.ok(mobile, '모바일 본문 16px·도입 17px');
  assert.match(css, /@media \(max-width: 767px\) \{\s*\.lv3 \.v3-pair-stack \{\s*grid-template-columns: minmax\(0, 1fr\);/);
});
