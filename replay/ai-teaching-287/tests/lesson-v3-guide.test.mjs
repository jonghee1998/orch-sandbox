// 장마다 다른 구성(2026-12-06): 체크·자주 하는 실수 0~3개(0개면 칸 없음), 소제목 1개면 목차 없음,
// 새 블록 proscons(장단점)·walkthrough(따라 하기)·checklist(준비물)·secret(시크릿 키)의 스키마·렌더·CSS.
// 픽스처 문장은 형식 확인용으로 지어낸 것이에요(scripts/screens/v3-guide-fixture.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View, walkthroughView } from '../app/learn/[lesson]/LessonV3View.ts';
import { PracticeSectionView } from '../app/learn/[lesson]/PracticeSectionView.ts';
import { LEVELS, SECTION_BLOCK_TYPES, V3_LIMITS, blockTexts, validateLesson } from '../lib/curriculum.ts';
import { lessonStyleProblems } from '../lib/lesson-style.ts';
import { v3BodyTexts, v3Practice } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { GUIDE_BLOCKS, guideV3, guideV3Html } from '../scripts/screens/v3-guide-fixture.mjs';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const GLOSSARY = new Set(['server']);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;
const render = (lesson, level = 'beginner', slots = {}) => renderToStaticMarkup(h(LessonV3View, { lesson, level, ...slots }));
const slots = { stuck: h('div', { className: 'stuck' }, '이해 안 돼요'), quiz: h('section', { id: 'quiz-slot' }, T3.quiz) };
const errorsOf = (mutate, base = guideV3) => {
  const l = base();
  mutate(l);
  return validateLesson(l, GLOSSARY, ICONS);
};
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음:\n${errs.join('\n')}`);
const block = (type) => (l) => l.sections[0].paragraphs.find((b) => typeof b === 'object' && b.type === type);

// ---------- 체크·실수 선택, 목차 ----------
test('체크·자주 하는 실수는 0~3개: 0개면 스키마 통과, 4개면 오류', () => {
  assert.deepEqual([...V3_LIMITS.quiz], [0, 3]);
  assert.deepEqual([...V3_LIMITS.mistakes], [0, 3]);
  assert.deepEqual(validateLesson(guideV3(), GLOSSARY, ICONS), []);
  assert.deepEqual(lessonStyleProblems(guideV3()), []);
  const four = { title: '넷.', body: '넷.' };
  hasError(errorsOf((l) => (l.mistakes = [four, four, four, four])), /mistakes\(자주 하는 실수\)는 0~3개/);
});

test("quiz·mistakes 0개면 '체크'·'자주 하는 실수' 칸이 없고, '이해 안 돼요' 줄은 본문 끝에 남는다", () => {
  for (const lv of LEVELS) {
    const html = render(guideV3(), lv, slots);
    assert.ok(!html.includes('mistakes-title') && !html.includes(`>${T3.mistakes}<`), `${lv}: 실수 칸 없음`);
    assert.ok(!html.includes('quiz-slot'), `${lv}: 체크 칸 없음(quiz 슬롯을 받아도 그리지 않음)`);
    assert.match(html, /<div class="v3-stuck"><div class="stuck">이해 안 돼요<\/div><\/div><\/div>$/, lv);
  }
  // 있으면 그대로(기존 레슨)
  const html = render(goodV3(), 'beginner', slots);
  assert.ok(html.includes(`id="mistakes-title">${T3.mistakes}<`));
  assert.ok(html.includes('quiz-slot'));
  assert.ok(!html.includes('v3-stuck'), '실수 칸이 있으면 이해 안 돼요 줄은 그 안');
});

test('LessonBody: 체크가 없으면 QuizSection을 넘기지 않고, 실습 따라 하기(·연습용 터미널)는 실습 칸 안(extra)에 넘긴다', () => {
  const body = read('app/learn/[lesson]/LessonBody.tsx');
  assert.match(body, /lesson\.quiz\.length > 0 \? \(\s*<QuizSection /);
  assert.match(body, /extra=\{practiceExtra\(lesson\.practice\)\}/);
});

test('소제목이 1개 이하면 목차를 그리지 않고, 2개 이상이면 그린다', () => {
  assert.ok(!render(guideV3()).includes('v3-toc'), '소제목 1개: 목차 없음');
  const two = guideV3();
  two.sections.push({ title: '배포한 곳에도 넣어요', paragraphs: ['배포 서비스의 환경 변수에도 같은 이름으로 넣어요.'] });
  const html = render(two);
  assert.equal(html.split('<nav class="v3-toc"').length - 1, 1);
  assert.equal(html.split('href="#sec-').length - 1, 2);
  // 수준에 따라 보이는 소제목이 1개가 되면 그 수준에서는 목차가 없어요
  const levelled = goodV3();
  levelled.sections = [levelled.sections[0], { ...levelled.sections[2] }];
  assert.ok(!render(levelled, 'beginner').includes('v3-toc'), 'beginner: 보이는 소제목 1개');
  assert.ok(render(levelled, 'advanced').includes('v3-toc'), 'advanced: 보이는 소제목 2개');
});

// ---------- 새 블록 스키마 ----------
test('새 블록 4종은 블록 목록에 있고 글자는 blockTexts·읽는 시간 계산에 들어간다', () => {
  for (const t of ['proscons', 'walkthrough', 'checklist', 'secret']) assert.ok(SECTION_BLOCK_TYPES.includes(t), t);
  assert.deepEqual(blockTexts(GUIDE_BLOCKS.secret), ['EXAMPLE_API_KEY', '.env.local 파일', '배포 서비스의 환경 변수', '코드 파일 안', 'GitHub에 올리는 파일', '채팅·메신저']);
  assert.ok(blockTexts(GUIDE_BLOCKS.proscons).includes('공식 요금표 확인'));
  assert.ok(blockTexts(GUIDE_BLOCKS.walkthrough).includes('= 앞뒤에 빈칸 없이 붙여 써요.'));
  assert.ok(blockTexts(GUIDE_BLOCKS.checklist).includes('코드를 올려 둘 곳이에요.'));
  const body = v3BodyTexts(guideV3());
  assert.ok(body.includes('브라우저에서 페이지가 열리고, 코드 어디에도 키가 적혀 있지 않아요.'));
});

test('proscons 검사: pros·cons 1~4개 { title, body }, cost(선택) 1~4칸 { label, value }', () => {
  hasError(errorsOf((l) => (block('proscons')(l).pros = [])), /pros\(좋은 점\)는 1~4개/);
  hasError(errorsOf((l) => (block('proscons')(l).cons[0] = { title: '하나' })), /cons\[0\]는 \{ title/);
  hasError(errorsOf((l) => (block('proscons')(l).cons[0].icon = 'x')), /cons\[0\]/);
  hasError(errorsOf((l) => (block('proscons')(l).cost = [])), /cost\(한 줄 표\)/);
  hasError(errorsOf((l) => (block('proscons')(l).cost[0] = { label: '토큰' })), /cost\[0\]/);
  hasError(errorsOf((l) => (block('proscons')(l).note = '덧말')), /note: proscons 블록에 모르는 필드/);
  assert.deepEqual(errorsOf((l) => delete block('proscons')(l).cost), [], 'cost 없이도 통과');
});

test('walkthrough 검사: goal·need(1~8)·steps(2~10, { do, see?, ifStuck? })·done, 실습 안(practice.walkthrough)도 같은 규칙', () => {
  hasError(errorsOf((l) => (block('walkthrough')(l).goal = ' ')), /goal\(목표 한 줄\)/);
  hasError(errorsOf((l) => (block('walkthrough')(l).need = [])), /need\(준비물\)/);
  hasError(errorsOf((l) => (block('walkthrough')(l).steps = [{ do: '하나만 해요.' }])), /steps\(단계\)는 2~10개/);
  hasError(errorsOf((l) => (block('walkthrough')(l).steps[0].see = '')), /steps\[0\]는 \{ do/);
  hasError(errorsOf((l) => (block('walkthrough')(l).steps[0].tip = '팁')), /steps\[0\]/);
  hasError(errorsOf((l) => delete block('walkthrough')(l).done), /done\(끝난 모습\)/);
  const { type: _t, ...w } = GUIDE_BLOCKS.walkthrough;
  assert.deepEqual(errorsOf((l) => (l.practice.walkthrough = structuredClone(w)), goodV3), [], '실습 안 따라 하기 통과');
  hasError(errorsOf((l) => (l.practice.walkthrough = { ...structuredClone(w), done: '' }), goodV3), /practice\.walkthrough\.done/);
  hasError(errorsOf((l) => (l.practice.walkthrough = { ...structuredClone(w), type: 'walkthrough' }), goodV3), /practice\.walkthrough\.type: 모르는 필드/);
  // 실습 칸에 넘기는 Practice에서는 빠져요(따라 하기는 extra로 따로 그려요)
  const pr = v3Practice({ ...goodV3().practice, walkthrough: structuredClone(w) });
  assert.ok(!('walkthrough' in pr));
});

test('checklist·secret 검사: checklist는 title + items 2~10개 { text, note? }, secret은 name + where·never 1~5개', () => {
  hasError(errorsOf((l) => (block('checklist')(l).title = '')), /title\(목록 제목\)/);
  hasError(errorsOf((l) => (block('checklist')(l).items = [{ text: '하나' }])), /items\(목록\)는 2~10개/);
  hasError(errorsOf((l) => (block('checklist')(l).items[0] = '글자만')), /items\[0\]는 \{ text, note/);
  hasError(errorsOf((l) => (block('checklist')(l).items[0].done = true)), /items\[0\]/);
  hasError(errorsOf((l) => (block('secret')(l).name = ' ')), /name\(키 이름\)/);
  hasError(errorsOf((l) => (block('secret')(l).where = [])), /where\(넣는 곳\)/);
  hasError(errorsOf((l) => block('secret')(l).never.push('넷', '다섯', '여섯')), /never\(넣으면 안 되는 곳\)/);
});

test('새 블록도 본문 문단 외 요소로 센다(구조 검사)', () => {
  const l = guideV3();
  l.sections[0].paragraphs = ['키를 둘 곳을 먼저 정해요.', GUIDE_BLOCKS.secret, GUIDE_BLOCKS.checklist];
  assert.deepEqual(lessonStyleProblems(l), []);
  l.sections[0].paragraphs = ['키를 둘 곳을 먼저 정해요.', GUIDE_BLOCKS.secret];
  assert.ok(lessonStyleProblems(l).some((e) => /문단 외 요소/.test(e)));
});

// ---------- 새 블록 렌더 ----------
test('proscons 렌더: 두 칸 좋은 점·조심할 점(굵은 한 줄 + 설명) + 아래 한 줄 표(dl), 아이콘 없음', () => {
  const html = render(guideV3());
  const pc = html.slice(html.indexOf('<div class="v3-pc">'), html.indexOf('<div class="v3-wt">'));
  assert.match(
    pc,
    /^<div class="v3-pc"><div class="v3-pc-cols"><div class="v3-pc-pros"><p class="v3-pc-h">좋은 점<\/p><ul><li><b>키가 코드 밖에 있어요\.<\/b> <span>저장소를 공개해도 키는 드러나지 않아요\.<\/span><\/li>/,
  );
  assert.match(pc, /<div class="v3-pc-cons"><p class="v3-pc-h">조심할 점<\/p><ul><li><b>넣을 곳이 두 군데예요\.<\/b>/);
  assert.match(pc, /<dl class="v3-pc-cost" aria-label="드는 것"><div><dt>토큰<\/dt><dd>주고받는 글자만큼<\/dd><\/div><div><dt>대기 시간<\/dt>/);
  assert.ok(!pc.includes('<svg'), '아이콘 상자 없음');
  const noCost = guideV3();
  delete block('proscons')(noCost).cost;
  assert.ok(!render(noCost).includes('v3-pc-cost'), 'cost 없으면 표 없음');
});

test('walkthrough 렌더: 목표 → 준비물 → 번호 단계(아래 작은 줄 see·ifStuck) → 끝난 모습 순서', () => {
  const html = render(guideV3());
  const wt = html.slice(html.indexOf('<div class="v3-wt">'));
  const order = ['v3-wt-goal', `<p class="v3-wt-h">${T3.need}</p>`, 'v3-wt-steps', 'v3-wt-done'].map((s) => wt.indexOf(s));
  assert.ok(order.every((n, i) => n > (i === 0 ? -1 : order[i - 1])), `순서 ${order}`);
  assert.match(wt, /<p class="v3-wt-goal"><strong>내 컴퓨터에서 키를 읽는 페이지를 띄워요\.<\/strong><\/p>/);
  assert.match(wt, /<ul><li>프로젝트 폴더<\/li><li>터미널<\/li><li>가짜 키 한 줄<\/li><\/ul>/);
  assert.match(wt, new RegExp(`<ol class="v3-wt-steps" aria-label="${T3.walkSteps}"><li><p class="v3-wt-do">프로젝트 폴더 맨 위에 \\.env\\.local 파일을 만들어요\\.</p><p class="v3-wt-sub v3-wt-see"><b>${T3.see}</b> 파일 목록에`));
  // 둘째 단계는 see 없이 ifStuck만, 셋째는 둘 다
  assert.match(wt, new RegExp(`저장해요\\.</p><p class="v3-wt-sub v3-wt-stuck"><b>${T3.ifStuck}</b> = 앞뒤에`));
  assert.equal(wt.split('<li><p class="v3-wt-do">').length - 1, 3);
  assert.match(wt, new RegExp(`<p class="v3-wt-done"><b>${T3.done}</b> 브라우저에서 페이지가 열리고`));
});

test('walkthrough는 실습 칸 안(공통 단계 뒤·확인할 것 앞)에도 그린다', () => {
  const { type: _t, ...w } = GUIDE_BLOCKS.walkthrough;
  const lesson = goodV3();
  const html = renderToStaticMarkup(
    h(PracticeSectionView, {
      practice: v3Practice(lesson.practice),
      profile: { ais: [{ ai: 'chatgpt', plan: 'free' }] },
      providers: JSON.parse(read('content/providers.json')),
      copy: (text) => h('pre', null, text),
      noAiLink: null,
      title: T3.practice,
      extra: walkthroughView(w),
    }),
  );
  const common = html.indexOf('class="pr-common"');
  const wt = html.indexOf('class="v3-wt"');
  const check = html.indexOf('class="pr-check"');
  assert.ok(common > 0 && wt > common && check > wt, `${common} < ${wt} < ${check}`);
});

test('checklist 렌더: 체크 상자 모양(꾸밈)이고 입력·저장 요소가 없다', () => {
  const html = render(guideV3());
  const cl = html.slice(html.indexOf('<div class="v3-cl">'), html.indexOf('<div class="v3-secret">'));
  assert.match(cl, /^<div class="v3-cl"><p class="v3-cl-t">시작 전에 준비할 것<\/p><ul><li><span class="v3-cl-box" aria-hidden="true"><\/span><span>GitHub 계정<small>코드를 올려 둘 곳이에요\.<\/small><\/span><\/li>/);
  assert.equal(cl.split('<li>').length - 1, 3);
  assert.doesNotMatch(cl, /<input|<button|checkbox/);
  const src = read('app/learn/[lesson]/LessonV3View.ts');
  assert.doesNotMatch(src, /localStorage|browserStorage/, '체크 상자는 저장하지 않아요');
});

test('secret 렌더: 키 이름(code) + 두 칸 넣는 곳·넣으면 안 되는 곳, 긴 글이면 좁은 화면에서 접는 표시', () => {
  const html = render(guideV3());
  const s = html.slice(html.indexOf('<div class="v3-secret">'), html.indexOf('<div class="v3-pc">'));
  assert.match(
    s,
    new RegExp(
      `^<div class="v3-secret"><p class="v3-secret-name"><code>EXAMPLE_API_KEY</code></p><div class="v3-secret-cols v3-secret-stack"><div class="v3-secret-where"><p class="v3-secret-h">${T3.secretWhere}</p><ul><li>\\.env\\.local 파일</li>`,
    ),
  );
  assert.match(s, new RegExp(`<div class="v3-secret-never"><p class="v3-secret-h">${T3.secretNever}</p><ul><li>코드 파일 안</li><li>GitHub에 올리는 파일</li><li>채팅·메신저</li></ul>`));
  const short = guideV3();
  Object.assign(block('secret')(short), { where: ['.env.local'], never: ['코드 안'] });
  assert.match(render(short), /<div class="v3-secret-cols"><div class="v3-secret-where">/);
});

test('CSS: 새 블록은 pair 결(굵은 윗선·오른쪽 가는 세로선)이고 한쪽 색 띠·eyebrow가 없다', () => {
  const css = read('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /border-left(-color|-width)?\s*:/);
  assert.doesNotMatch(css, /border-inline-start(-color|-width)?\s*:/);
  assert.doesNotMatch(css, /eyebrow/);
  const rule = (sel) => {
    const at = css.indexOf(`\n${sel} {`);
    assert.ok(at >= 0, `${sel} 규칙 없음`);
    return css.slice(at, css.indexOf('}', at));
  };
  assert.match(rule('.lv3 .v3-pc-cols,\n.lv3 .v3-secret-cols'), /border-top: 1px solid var\(--ink\)/);
  assert.match(rule('.lv3 .v3-pc-cols > div,\n.lv3 .v3-secret-cols > div'), /border-right: 1px solid var\(--rule\)/);
  assert.match(rule('.lv3 .v3-wt'), /border-top: 1px solid var\(--ink\)/);
  for (const sel of ['.lv3 .v3-pc-cost', '.lv3 .v3-cl li', '.lv3 .v3-cl-box', '.lv3 .v3-stuck']) rule(sel);
  // 새 칸은 기존 토큰만(새 색 값 없음)
  const block = css.slice(css.indexOf('.lv3 .v3-pc,'), css.indexOf('.lv3 .v3-table {'));
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgb\(/i);
  // 좁은 화면: 장단점은 늘 위아래, 시크릿 키는 긴 글일 때만
  assert.match(css, /\.lv3 \.v3-pc-cols,\s*\.lv3 \.v3-secret-stack \{\s*grid-template-columns: minmax\(0, 1fr\);/);
});

test('화면 검사 픽스처: 8-1 화면 본문 자리에 넣을 HTML(제목·메타 한 줄·본문)을 만든다', () => {
  const got = guideV3Html();
  assert.equal(got.title, '키를 안전하게 두고 띄우기');
  assert.match(got.meta, /^<p class="v3-meta">10장 졸업 프로젝트 · 읽는 데 \d+분 · 실습 없음<\/p>$/);
  assert.match(got.body, /^<div class="lv3">/);
  for (const cls of ['v3-pc', 'v3-wt', 'v3-cl', 'v3-secret']) assert.ok(got.body.includes(`class="${cls}"`), cls);
  assert.ok(!got.body.includes('v3-toc') && !got.body.includes('mistakes-title'));
});

test('기존 레슨은 모두 그대로 검사를 통과하고 형식 3이면 그대로 렌더된다', () => {
  const root = new URL('../content/lessons/', import.meta.url);
  const glossary = new Set(JSON.parse(read('content/glossary.json')).map((t) => t.id));
  let n = 0;
  for (const dir of readdirSync(root))
    for (const f of readdirSync(new URL(`${dir}/`, root)).filter((x) => x.endsWith('.json'))) {
      const l = JSON.parse(readFileSync(new URL(`${dir}/${f}`, root), 'utf8'));
      assert.deepEqual(validateLesson(l, glossary, ICONS), [], l.id);
      if (l.format !== 3) continue;
      n++;
      const html = render(l, 'beginner', slots);
      // 지금 레슨은 모두 실수·체크가 있어서 칸이 그대로 있어요
      assert.equal(html.includes('mistakes-title'), l.mistakes.length > 0, l.id);
      assert.equal(html.includes('quiz-slot'), l.quiz.length > 0, l.id);
    }
  assert.ok(n > 0);
});
