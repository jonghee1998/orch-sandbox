// 레슨 형식 3(format 3): 스키마(validateLesson)·분량과 금지 표현 검사(lessonStyleProblems)·수준별 소제목(v3Sections)·렌더(LessonV3View).
// 픽스처는 확정 본보기 1-1(docs/content/LESSON_V3_EXEMPLAR.md) 문장을 그대로 썼어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { PracticeSectionView } from '../app/learn/[lesson]/PracticeSectionView.ts';
import { LESSON_FORMAT_V3, LEVELS, V3_LIMITS, blockTexts, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { V3_LEARN_MAX, V3_PARAGRAPH_MAX_SENTENCES, V3_SECTIONS_MAX, isV3Lesson, lessonStyleProblems } from '../lib/lesson-style.ts';
import { v3Practice, v3Sections } from '../lib/lesson-view.ts';
import { lessonDescription } from '../lib/seo.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const GLOSSARY = new Set(['server']);
const ICONS = loadIconNames();
const PROVIDERS = JSON.parse(read('content/providers.json'));
const T3 = UI_TEXT.lessonV3;
const t = UI_TEXT.lesson;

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

// ---------- 스키마 ----------
test('확정 본보기 1-1 픽스처는 형식 3 스키마와 분량·금지 표현 검사를 통과한다', () => {
  const l = goodV3();
  assert.equal(l.format, LESSON_FORMAT_V3);
  assert.equal(isLessonV3(l), true);
  assert.equal(isV3Lesson(l), true);
  assert.deepEqual(validateLesson(l, GLOSSARY, ICONS), []);
  assert.deepEqual(lessonStyleProblems(l), []);
});

test('형식 3 필드 개수: 알게 되는 것 2~4·왜 중요한가요 1~2·실수 0~3·공통 단계 2~3·체크 0~3', () => {
  assert.deepEqual([...V3_LIMITS.learn], [2, 4]);
  hasError(errorsOf((l) => (l.learn = ['하나'])), /learn/);
  hasError(errorsOf((l) => (l.learn = ['1', '2', '3', '4', '5'])), /learn/);
  hasError(errorsOf((l) => (l.learn = ['하나', '  '])), /learn/);
  hasError(errorsOf((l) => (l.why = [])), /why/);
  hasError(errorsOf((l) => (l.why = ['가.', '나.', '다.'])), /why/);
  assert.deepEqual(errorsOf((l) => (l.mistakes = [])), [], '실수 0개는 통과');
  assert.deepEqual(errorsOf((l) => (l.mistakes = l.mistakes.slice(0, 1))), [], '실수 1개는 통과');
  hasError(errorsOf((l) => (l.mistakes = '실수')), /mistakes/);
  hasError(errorsOf((l) => l.mistakes.push({ title: '넷.', body: '넷.' }, { title: '다섯.', body: '다섯.' })), /mistakes/);
  hasError(errorsOf((l) => (l.mistakes[0].body = '')), /mistakes\[0\]/);
  hasError(errorsOf((l) => (l.practice.steps = ['하나만 해요.'])), /practice\.steps.*2~3개/);
  hasError(errorsOf((l) => l.practice.steps.push('넷째 단계예요.')), /practice\.steps.*2~3개/);
  hasError(errorsOf((l) => (l.practice.check = '')), /practice\.check/);
  assert.deepEqual(errorsOf((l) => (l.quiz = [])), [], '체크 0개는 통과(종류 규칙 없음)');
  assert.deepEqual(errorsOf((l) => (l.quiz = l.quiz.slice(0, 1))), [], '체크 1개(상황 판단)는 통과');
  hasError(errorsOf((l) => (l.quiz = l.quiz.slice(1, 2))), /situation/);
  hasError(errorsOf((l) => l.quiz.push({ ...l.quiz[1], kind: 'misconception', q: '셋째?' }, { ...l.quiz[1], kind: 'misconception', q: '넷째?' })), /quiz는 0~3개/);
  hasError(errorsOf((l) => (l.quiz[0].kind = 'apply')), /situation/);
  hasError(errorsOf((l) => (l.quiz[0].why = '짧아요')), /why/);
});

test('형식 3 소제목: 제목·문단 필수, levels는 네 수준 중에서, 용어 풀이는 { word, plain }, 도식은 소제목 안에서 검사', () => {
  hasError(errorsOf((l) => (l.sections = [])), /sections/);
  hasError(errorsOf((l) => (l.sections[0].title = ' ')), /sections\[0\]\.title/);
  hasError(errorsOf((l) => (l.sections[0].paragraphs = [])), /sections\[0\]\.paragraphs/);
  hasError(errorsOf((l) => (l.sections[2].levels = ['expert'])), /sections\[2\]\.levels/);
  hasError(errorsOf((l) => (l.sections[2].levels = [])), /sections\[2\]\.levels/);
  hasError(errorsOf((l) => (l.sections[2].levels = ['advanced', 'advanced'])), /중복/);
  hasError(errorsOf((l) => (l.sections[0].terms = [{ word: '서버' }])), /sections\[0\]\.terms\[0\]/);
  hasError(errorsOf((l) => (l.sections[1].diagram.nodes[0].icon = 'no-such-icon-xyz')), /sections\[1\]\.diagram\.nodes\[0\]\.icon/);
  hasError(errorsOf((l) => (l.sections[0].lede = '핵심')), /sections\[0\]\.lede: 모르는 필드/);
});

test('형식 3에는 3줄 요약·레슨 머리 도식·수준별 byLevel·예시 자료·실습 소개·selfCheck를 쓰지 않는다', () => {
  hasError(errorsOf((l) => (l.summary = ['가.', '나.', '다.'])), /summary: format 3/);
  hasError(errorsOf((l) => (l.diagram = l.sections[1].diagram)), /diagram: format 3/);
  hasError(errorsOf((l) => (l.byLevel = {})), /byLevel: format 3/);
  hasError(errorsOf((l) => (l.practice.material = '지어낸 자료')), /practice\.material/);
  hasError(errorsOf((l) => (l.practice.common = '소개')), /practice\.common/);
  hasError(errorsOf((l) => (l.practice.selfCheck = ['가', '나'])), /practice\.selfCheck/);
  // 유료 실습이면 무료 대안이 필요한 규칙은 그대로
  hasError(errorsOf((l) => (l.practice.minPlan = 'paid')), /freeAlt/);
  hasError(errorsOf((l) => (l.practice.byAi = { claude: { prompt: 'x' } })), /byAi\.claude\.prompt/);
  assert.deepEqual(errorsOf((l) => (l.practice.byAi = { none: { via: 'chatgpt', steps: ['무료로 가입해요.'] } })), []);
  // format 값은 2·3이거나 없어야 해요
  hasError(errorsOf((l) => (l.format = 4)), /format/);
});

// ---------- 분량·금지 표현 ----------
test(`형식 3 분량: 알게 되는 것 ≤ ${V3_LEARN_MAX}, 수준마다 소제목 ≤ ${V3_SECTIONS_MAX}, 문단당 문장 ≤ ${V3_PARAGRAPH_MAX_SENTENCES}`, () => {
  assert.equal(V3_LEARN_MAX, 4);
  assert.equal(V3_SECTIONS_MAX, 4);
  assert.equal(V3_PARAGRAPH_MAX_SENTENCES, 3);
  assert.ok(styleOf((l) => (l.learn = ['1', '2', '3', '4', '5'])).some((e) => /learn: 5개/.test(e)));
  const more = (l) => {
    for (const n of [1, 2, 3]) l.sections.push({ title: `더 ${n}`, paragraphs: ['문단이에요.'] });
  };
  // 공통 2개 + 보통·숙련자 '조금 더' 1개에 공통 3개를 더하면 숙련자는 6개, 왕초보는 5개
  const six = styleOf(more);
  assert.ok(six.some((e) => /advanced: 소제목 6개/.test(e)), six.join('\n'));
  assert.ok(six.some((e) => /beginner0: 소제목 5개/.test(e)), six.join('\n'));
  // 왕초보에게 4개, 숙련자에게 5개면 숙련자만 걸려요
  const one = styleOf((l) => l.sections.push({ title: '더', paragraphs: ['문단이에요.'] }, { title: '또', paragraphs: ['문단이에요.'] }));
  assert.ok(one.some((e) => /advanced: 소제목 5개/.test(e)));
  assert.ok(!one.some((e) => /beginner0: 소제목/.test(e)));
  assert.ok(styleOf((l) => (l.why[0] += ' 넷째 문장이에요.')).some((e) => /why\[0\]: 문장 4개/.test(e)));
  assert.ok(styleOf((l) => (l.sections[1].paragraphs[0] = '하나요. 둘이요. 셋이요. 넷이요.')).some((e) => /sections\[1\]\.paragraphs\[0\]: 문장 4개/.test(e)));
  assert.ok(styleOf((l) => (l.mistakes[0].body = '하나요. 둘이요. 셋이요. 넷이요.')).some((e) => /mistakes\[0\]\.body: 문장 4개/.test(e)));
});

test('형식 3 금지 표현: 이모지·느낌표·금지 비유·과한 칭찬(용어 풀이·실수 설명까지)', () => {
  assert.ok(styleOf((l) => (l.learn[0] += ' 😊')).some((e) => /learn\[0\]: 이모지/.test(e)));
  assert.ok(styleOf((l) => (l.why[0] = '정말 쉬워요!')).some((e) => /'!' 1개/.test(e)));
  assert.ok(styleOf((l) => (l.sections[0].paragraphs[1] = '컴퓨터는 서랍장이에요.')).some((e) => /금지 표현 '서랍장'/.test(e)));
  assert.ok(styleOf((l) => (l.sections[0].terms[0].plain = '마법 같은 컴퓨터예요.')).some((e) => /sections\[0\]\.terms\[0\]\.plain: 금지 표현 '마법'/.test(e)));
  assert.ok(styleOf((l) => (l.mistakes[1].body = '알면 대단해요.')).some((e) => /금지 표현 '대단해요'/.test(e)));
  // 복붙 프롬프트 원문의 느낌표는 세지 않아요
  assert.deepEqual(styleOf((l) => (l.practice.prompt = '급해! 세 줄로 줄여 줘.')), []);
});

// ---------- 수준별 차이 ----------
test('v3Sections: levels가 있는 소제목은 그 수준에만, 용어 풀이는 왕초보에게만', () => {
  const l = goodV3();
  const titles = (lv) => v3Sections(l, lv).map((s) => s.section.title);
  assert.equal(titles('beginner0').length, 2);
  assert.equal(titles('beginner').length, 2);
  assert.equal(titles('intermediate').length, 3);
  assert.deepEqual(
    v3Sections(l, 'advanced').map((s) => s.index),
    [0, 1, 2],
  );
  assert.ok(v3Sections(l, 'beginner0')[0].section.terms?.length === 1);
  for (const lv of LEVELS.filter((x) => x !== 'beginner0')) assert.equal(v3Sections(l, lv)[0].section.terms, undefined, lv);
  // 원본 레슨은 바꾸지 않아요
  assert.equal(l.sections[0].terms.length, 1);
});

// ---------- 렌더 ----------
const copy = (text, label, kind = 'prompt') => h('pre', { 'data-copy': kind, 'data-label': label }, text);
const practiceOf = (lesson, profile) =>
  h(PracticeSectionView, {
    practice: v3Practice(lesson.practice),
    profile,
    providers: PROVIDERS,
    copy,
    noAiLink: h('a', { href: '/start' }, t.noAiLink),
    title: T3.practice,
  });
// QuizSection(클라이언트, TSX)은 node에서 불러올 수 없어서 같은 머리 모양의 자리로 대신해요. 제목 문구는 아래 소스 검사로 확인해요.
const quizSlot = h('section', { className: 'quiz', 'aria-labelledby': 'quiz-title' }, h('div', { className: 'sec' }, h('h2', { id: 'quiz-title' }, T3.quiz)));
const render = (lesson, level, extra = {}) =>
  renderToStaticMarkup(
    h(LessonV3View, {
      lesson,
      level,
      diagrams: { 1: h('figure', { 'data-diagram': 'sec1' }, 'DIAGRAM') },
      stuck: h('div', { className: 'stuck' }, t.stuck),
      practice: practiceOf(lesson, { ais: [{ ai: 'chatgpt', plan: 'free' }] }),
      quiz: quizSlot,
      ...extra,
    }),
  );
const count = (html, s) => html.split(s).length - 1;
function assertOrder(html, marks) {
  const at = marks.map((m) => {
    assert.equal(count(html, m), 1, `'${m}'가 한 번이 아님:\n${html}`);
    return html.indexOf(m);
  });
  for (let i = 1; i < at.length; i++) assert.ok(at[i - 1] < at[i], `'${marks[i - 1]}' 다음에 '${marks[i]}'가 와야 해요`);
}

test('렌더 순서: 도입 문단 → 목차 → 소제목 → 자주 하는 실수 → 실습 → 체크(이름표 없음)', () => {
  for (const lv of LEVELS) {
    const html = render(goodV3(), lv);
    const secs = v3Sections(goodV3(), lv).map((s) => `id="sec-${s.index}-title"`);
    assertOrder(html, [
      'class="v3-lead"',
      'class="v3-toc"',
      ...secs,
      `id="mistakes-title">${T3.mistakes}<`,
      `id="practice-title">${T3.practice}<`,
      `id="quiz-title">${T3.quiz}<`,
    ]);
    // '이 레슨에서 알게 되는 것'·'왜 중요한가요' 칸 이름은 화면에 없어요
    for (const s of [T3.learn, T3.why, 'learn-title', 'why-title']) assert.ok(!html.includes(s), `${lv}: '${s}'가 보임`);
  }
  assert.deepEqual([T3.learn, T3.why, T3.mistakes, T3.practice, T3.quiz], ['이 레슨에서 알게 되는 것', '왜 중요한가요', '자주 하는 실수', '실습', '체크']);
});

test('렌더 내용: 도입 문단 첫 문장 굵게, learn 목록 없음, 실수는 굵은 한 줄 + 설명, 도식은 그 소제목 안, 용어 풀이는 왕초보만', () => {
  const l = goodV3();
  const html = render(l, 'beginner0');
  const [first] = l.why[0].split(/(?<=[.?!])\s+/);
  assert.ok(html.includes(`<p class="v3-lead"><strong>${first}</strong> `), html.slice(0, 400));
  for (const s of l.learn) assert.ok(!html.includes(`<li>${s}</li>`), `learn 목록이 보임: ${s}`);
  assert.match(html, /<li><b>고친 답만 보고 창을 닫아요\.<\/b> 원본에는 아무것도 반영되지 않아요\.<\/li>/);
  // 도식은 소제목 1(올리면 복사본이 가요) 안, 다음 소제목·실수 칸보다 앞
  const d = html.indexOf('data-diagram="sec1"');
  assert.ok(d > html.indexOf('id="sec-1-title"'));
  assert.ok(d < html.indexOf('id="mistakes-title"'));
  assert.equal(count(html, 'DIAGRAM'), 1);
  assert.match(html, /class="v3-terms" aria-label="용어 풀이"><li><b>서버<\/b> 서비스 회사가/);
  assert.ok(!render(l, 'beginner').includes('v3-terms'));
  // '조금 더' 소제목은 보통·숙련자만
  assert.ok(!html.includes('조금 더'));
  assert.ok(render(l, 'advanced').includes('조금 더: 올린 파일은 얼마나 남나요'));
  // '이해 안 돼요' 줄은 실수 칸 끝(실습 앞)
  assert.ok(html.indexOf('class="stuck"') < html.indexOf('id="practice-title"'));
});

test('형식 3 렌더에는 3줄 요약·알아두기·예시 자료 칸·핵심 한 문장(lede)이 없다', () => {
  // 파일에 예시 자료·실습 소개가 잘못 들어 있어도 그리지 않아요(v3Practice가 지움)
  const l = goodV3();
  l.practice.material = '지어낸 공지: 회의가 미뤄졌어요.';
  l.practice.common = '실습 소개 한 줄이에요.';
  l.practice.selfCheck = ['가', '나'];
  for (const lv of LEVELS) {
    for (const profile of [null, { ais: [{ ai: 'claude', plan: 'free' }] }, { ais: [{ ai: 'chatgpt', plan: 'free' }, { ai: 'gemini', plan: 'free' }] }]) {
      const html = render(l, lv, { practice: practiceOf(l, profile) });
      for (const s of [t.summary, t.note, t.material, t.materialNote, t.body, t.selfCheck, '지어낸 공지', '실습 소개 한 줄']) assert.ok(!html.includes(s), `'${s}'가 보임`);
      for (const cls of ['class="sum"', 'class="note"', 'class="lede"', 'pr-material']) assert.ok(!html.includes(cls), `${cls}가 보임`);
    }
  }
});

test('실습: 기존 실습 칸 규칙 그대로(고른 AI 하나·둘 이상이면 탭·하나면 기준 한 줄 자리)', () => {
  const l = goodV3();
  const basis = h('p', { className: 'pr-basis' }, 'BASIS');
  const one = renderToStaticMarkup(h(PracticeSectionView, { ...practiceOf(l, { ais: [{ ai: 'claude', plan: 'free' }] }).props, basis }));
  assert.equal(count(one, 'BASIS'), 1);
  assert.equal(count(one, 'pr-pick'), 0);
  assert.equal(count(one, '<h3>Claude'), 1);
  const two = renderToStaticMarkup(
    h(PracticeSectionView, { ...practiceOf(l, { ais: [{ ai: 'chatgpt', plan: 'free' }, { ai: 'gemini', plan: 'free' }] }).props, basis }),
  );
  assert.equal(count(two, 'pr-pick'), 1);
  assert.equal(count(two, 'BASIS'), 0);
  assert.equal(count(two, '<h3>'), 2, 'AI 블록 하나 + 확인할 것');
  // 공통 단계 3개가 한 번만
  assert.equal(count(two, '요약해 줘'), 1);
});

test('LessonBody는 형식 3을 LessonV3View로 그리고 실습·체크 제목을 넘긴다(옛 형식 경로는 그대로)', () => {
  const body = read('app/learn/[lesson]/LessonBody.tsx');
  assert.match(body, /if \(isLessonV3\(lesson\)\)/);
  assert.match(body, /<LessonV3View\b/);
  assert.match(body, /practice=\{v3Practice\(lesson\.practice\)\}\s*profile=\{profile\}\s*providers=\{providers\}\s*title=\{t3\.practice\}/);
  assert.match(body, /lesson\.quiz\.length > 0 \? \(\s*<QuizSection [^\n]*quiz=\{lesson\.quiz\}[^\n]*title=\{t3\.quiz\}/);
  assert.match(body, /levelView\(lesson, level\)/);
  const quiz = read('app/learn/[lesson]/QuizSection.tsx');
  assert.match(quiz, /title = t\.quiz/);
  assert.match(quiz, /<h2 id="quiz-title">\{title\}<\/h2>/);
  const page = read('app/learn/[lesson]/page.tsx');
  assert.match(page, /isLessonV3\(lesson\)/);
});

test('형식 3 레슨 설명(검색 미리보기)은 왜 중요한가요 첫 문단', () => {
  const l = goodV3();
  assert.equal(lessonDescription(l), l.why[0]);
  assert.equal(lessonDescription({ summary: ['요약 첫 줄이에요.'] }), '요약 첫 줄이에요.');
});

// ---------- 작성 기준 문서 ----------
test('CONTENT_GUIDE: 확정 구성·본보기 1-1(글자 그대로)·비유/도식 원칙이 있다', () => {
  const guide = read('docs/CONTENT_GUIDE.md');
  const exemplar = read('docs/content/LESSON_V3_EXEMPLAR.md');
  for (const s of ['## 확정 구성', '## 본보기: 1-1', '## 비유와 도식 원칙', '비유는 꼭 필요할 때만', '도식은 구조·흐름을 설명할 때만'])
    assert.ok(guide.includes(s), s);
  for (const s of [T3.learn, T3.why, T3.mistakes, T3.practice, T3.quiz]) assert.ok(guide.includes(`**${s}**`), s);
  // 본보기 블록(알게 되는 것 ~ 체크 질문)은 확정 문서의 1-1 블록과 글자까지 같아요
  const block = (doc, start) => {
    const from = doc.indexOf('**이 레슨에서 알게 되는 것**\n- AI가', doc.indexOf(start));
    const end = doc.indexOf('가장 먼저 의심할 것은?', from);
    assert.ok(from > 0 && end > from, `${start} 블록을 못 찾음`);
    return doc.slice(from, end);
  };
  assert.equal(block(guide, '## 본보기: 1-1'), block(exemplar, '## 확정 본보기: 1-1'));
  // 픽스처(본보기 그대로)의 학습자용 문장도 모두 문서에 있어요
  const l = goodV3();
  const lines = [
    ...l.learn,
    ...l.why,
    ...l.sections.filter((s) => !s.levels).flatMap((s) => [s.title, ...s.paragraphs.flatMap(blockTexts)]),
    ...l.mistakes.flatMap((m) => [m.title, m.body]),
    ...l.practice.steps,
    ...l.quiz.map((q) => q.q),
  ];
  for (const s of lines) assert.ok(guide.includes(s), `문서에 없음: ${s}`);
});
