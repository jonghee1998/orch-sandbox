// 레슨 '실습' 칸을 실제로 렌더해(PracticeSectionView, LessonBody가 쓰는 그대로) 순서와 표시 횟수를 확인해요.
// - 새 형식: AI별 준비(가입 등) → 공통 단계 → 공통 프롬프트 → 확인할 것, 공통 실습은 AI 수와 관계없이 한 번
// - 공통 단계·프롬프트의 TODO(확인 필요)는 원문 표시를 숨기고 공통 안내를 한 번만
// - 옛 형식: 고른 AI 블록 하나에 자기 프롬프트, 공통 칸 없음
// - 고른 AI 하나만: 하나면 그 AI, 둘 이상이면 탭 + 블록 하나, 미선택·안 써봄은 via 블록 하나
// 문장은 모두 지어낸 픽스처예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PracticeSectionView } from '../app/learn/[lesson]/PracticeSectionView.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { displayUnverified } from '../lib/unverified.ts';
import { v3Practice } from '../lib/lesson-view.ts';
import { blockTexts } from '../lib/curriculum.ts';
import { bareV2, goodV2 } from './helpers/lesson-v2.mjs';

const PROVIDERS = JSON.parse(readFileSync(new URL('../content/providers.json', import.meta.url), 'utf8'));
const T = 'TODO(확인 필요)';
const t = UI_TEXT.lesson;

/** 복사 상자 대신 표지를 남겨 위치를 찾기 쉽게 해요 */
const copy = (text, label, kind = 'prompt') => createElement('pre', { 'data-copy': kind, 'data-label': label }, text);
const render = (practice, profile, extra = {}) =>
  renderToStaticMarkup(
    createElement(PracticeSectionView, {
      practice,
      profile,
      providers: PROVIDERS,
      copy,
      noAiLink: createElement('a', { href: '/start' }, t.noAiLink),
      ...extra,
    }),
  );
const count = (html, s) => html.split(s).length - 1;
/** renderToStaticMarkup과 같은 방식으로 글자를 HTML로 바꿔요(프롬프트 개수 세기용) */
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
/** 각 표지가 html에 한 번씩 있고 주어진 순서대로 나오는지 */
function assertOrder(html, marks) {
  const at = marks.map((m) => {
    assert.equal(count(html, m), 1, `'${m}'가 한 번이 아님:\n${html}`);
    return html.indexOf(m);
  });
  for (let i = 1; i < at.length; i++) assert.ok(at[i - 1] < at[i], `'${marks[i - 1]}' 다음에 '${marks[i]}'가 와야 해요:\n${html}`);
}

test('새 형식 + AI 안 써봄: 가입 단계 → 공통 단계 → 프롬프트 → 확인할 것, 공통 실습은 한 번', () => {
  const p = goodV2().byLevel.beginner.practice;
  const html = render(p, { ais: [{ ai: 'none' }] });
  assertOrder(html, [
    'class="pr-ai"',
    '가짜 가입 단계',
    'class="pr-common"',
    p.steps[0],
    p.steps[1],
    `data-copy="prompt" data-label="${t.promptLabel}"`,
    p.prompt,
    'class="pr-check"',
    p.check,
  ]);
  // AI 블록에는 프롬프트 복사 상자가 없어요(공통에서 한 번만)
  assert.equal(count(html, 'data-copy="prompt"'), 1);
  assert.equal(count(html, 'pr-unverified'), 0);
});

test('새 형식 + 여러 AI: 탭은 AI 수만큼, AI 블록은 고른 하나, 공통 단계·프롬프트는 그 뒤 한 번', () => {
  const p = goodV2().byLevel.beginner.practice;
  p.byAi.claude = { note: 'Claude에서는 기능 이름이 달라요.' };
  const three = { ais: [{ ai: 'chatgpt', plan: 'free' }, { ai: 'claude', plan: 'free' }, { ai: 'gemini', plan: 'free' }] };
  const first = render(p, three);
  assert.equal(count(first, 'type="radio"'), 3);
  assert.equal(count(first, 'class="pr-ai"'), 1);
  assert.match(first, /<h3>ChatGPT /, '처음엔 처음 고른 AI');
  assert.ok(!first.includes('Claude에서는 기능 이름이 달라요.'), '고르지 않은 AI의 차이 블록은 안 보여요');
  const html = render(p, three, { picked: 'claude' });
  assertOrder(html, ['class="seg pr-pick"', 'class="pr-ai"', 'Claude에서는 기능 이름이 달라요.', 'class="pr-common"', p.steps[0], p.prompt, 'class="pr-check"']);
  assert.match(html, /<input type="radio" name="practice-ai" checked="" value="claude"\/>/);
  assert.equal(count(html, 'checked=""'), 1);
});

test('공통 단계와 프롬프트에 모두 TODO가 있으면 원문 표시는 숨기고 공통 안내는 한 번만', () => {
  const p = goodV2().byLevel.beginner.practice;
  p.steps = [`파일 올리기 메뉴를 열어요 (${T})`, '답을 레슨 설명과 비교해요.'];
  p.prompt = `세 줄로 줄여 줘 ${T}`;
  for (const profile of [{ ais: [{ ai: 'none' }] }, { ais: [{ ai: 'chatgpt', plan: 'free' }, { ai: 'claude', plan: 'free' }] }, null]) {
    const html = render(p, profile);
    assert.ok(!html.includes('TODO'), `원문 표시가 보임:\n${html}`);
    const common = html.slice(html.indexOf('class="pr-common"'), html.indexOf('class="pr-check"'));
    assert.equal(count(common, 'pr-unverified'), 1, '공통 칸 안내는 한 번');
    assert.equal(count(common, t.unverifiedNote), 1);
    // AI 블록은 공통 문자열을 보지 않으므로 공통 TODO 때문에 안내를 또 붙이지 않아요
    assert.equal(count(html, 'data-unverified="content"'), 1);
  }
});

test('AI를 안 골랐으면 AI 고르기 안내 뒤에 via 블록 하나와 공통 실습을 한 번 보여 줘요', () => {
  const p = goodV2().byLevel.beginner.practice;
  const html = render(p, null);
  assertOrder(html, ['class="pr-empty"', 'class="pr-ai"', '가짜 가입 단계', 'class="pr-common"', p.prompt, 'class="pr-check"']);
  assert.equal(count(html, 'type="radio"'), 0);
});

test('도식·AI별 블록이 없는 새 형식: AI 제목만 있는 블록 뒤 공통 실습 한 번', () => {
  const p = bareV2().byLevel.advanced.practice;
  const html = render(p, { ais: [{ ai: 'gemini', plan: 'free' }] });
  assertOrder(html, ['class="pr-ai"', 'class="pr-common"', p.prompt, 'class="pr-check"', p.selfCheck[0]]);
  assert.ok(!html.includes('<ol class="steps"></ol>'));
});

// 1~10장을 모두 형식 3으로 옮겨 실제 옛 형식 레슨이 없어졌어요. 옛 형식 화면·검사 경로는 옮기기 전 10-1을 떠 둔 픽스처로 봐요.
const OLD = JSON.parse(readFileSync(new URL('./fixtures/legacy-lesson-10-1.json', import.meta.url), 'utf8'));
const OLD_P = OLD.byLevel.beginner.practice;

test('옛 형식(실제 레슨): 고른 AI 블록 하나에 자기 프롬프트가 있고 공통 칸은 없어요', () => {
  assert.equal(OLD.format, undefined);
  const html = render(OLD_P, { ais: [{ ai: 'chatgpt', plan: 'free' }, { ai: 'claude', plan: 'free' }] });
  assert.equal(count(html, 'class="pr-common"'), 0);
  assert.equal(count(html, 'class="pr-ai"'), 1);
  assert.equal(count(html, 'data-copy="prompt"'), 1);
  assert.ok(html.indexOf('class="pr-ai"') < html.indexOf('class="pr-check"'));
});

// 완료 기준: 하나 → 그 AI만, 둘 → 탭 2개 + 실습 1개, 미선택·안 써봄 → via 하나(새 형식·옛 형식 모두)
for (const [name, p] of [['새 형식', goodV2().byLevel.beginner.practice], ['옛 형식', OLD_P]]) {
  test(`${name}: AI 하나만 골랐으면 탭 없이 그 AI 블록만`, () => {
    for (const ai of ['chatgpt', 'claude', 'gemini']) {
      const html = render(p, { ais: [{ ai, plan: 'free' }] }, { picked: ai === 'chatgpt' ? 'claude' : 'chatgpt' });
      assert.equal(count(html, 'type="radio"'), 0);
      assert.equal(count(html, 'class="pr-ai"'), 1);
      assert.equal(count(html, 'class="pr-empty"'), 0);
      assert.match(html, new RegExp(`<h3>${UI_TEXT.survey.ais[ai]} `), `${ai} 블록이어야 해요`);
      assert.equal(count(html, 'data-copy="prompt"'), 1);
    }
  });

  test(`${name}: AI 둘이면 탭 2개 + 실습 1개, 처음엔 처음 고른 AI`, () => {
    const two = { ais: [{ ai: 'gemini', plan: 'free' }, { ai: 'chatgpt', plan: 'free' }] };
    for (const [picked, want] of [[null, 'Gemini'], ['chatgpt', 'ChatGPT'], ['claude', 'Gemini']]) {
      const html = render(p, two, { picked });
      assert.equal(count(html, 'type="radio"'), 2);
      assert.equal(count(html, 'checked=""'), 1);
      assert.equal(count(html, 'class="pr-ai"'), 1);
      assert.match(html, new RegExp(`<h3>${want} `), `picked=${picked}`);
      assert.equal(count(html, 'data-copy="prompt"'), 1);
    }
  });

  test(`${name}: 미선택·안 써봄은 via 블록 하나`, () => {
    for (const profile of [null, { ais: [{ ai: 'none' }] }]) {
      const html = render(p, profile, { picked: 'chatgpt' });
      assert.equal(count(html, 'type="radio"'), 0);
      assert.equal(count(html, 'class="pr-ai"'), 1);
      assert.match(html, new RegExp(`<h3>${UI_TEXT.survey.ais.none}<small>[^<]+ ${t.via}</small></h3>`), 'via(무료 가입) 블록');
      assert.equal(count(html, 'data-copy="prompt"'), 1);
      assert.equal(count(html, 'class="pr-empty"'), profile ? 0 : 1, 'AI 고르기 안내는 미선택일 때만');
    }
  });
}

test('탭이 없을 때만 basis 한 줄을 그려요(탭이 있으면 탭이 그 역할)', () => {
  const basis = createElement('p', { className: 'basis-mark' }, '기준 한 줄');
  const p = goodV2().byLevel.beginner.practice;
  assert.equal(count(render(p, { ais: [{ ai: 'claude', plan: 'free' }] }, { basis }), 'basis-mark'), 1);
  assert.equal(count(render(p, { ais: [{ ai: 'claude', plan: 'free' }, { ai: 'gemini', plan: 'free' }] }, { basis }), 'basis-mark'), 0);
});

test('LessonBody는 실습 칸을 PracticeSection → PracticeSectionView로 그려요', () => {
  const src = readFileSync(new URL('../app/learn/[lesson]/LessonBody.tsx', import.meta.url), 'utf8');
  const wrap = readFileSync(new URL('../app/learn/[lesson]/PracticeSection.tsx', import.meta.url), 'utf8');
  assert.match(src, /<PracticeSection\b/);
  assert.match(wrap, /<PracticeSectionView\b/);
  assert.match(wrap, /STORAGE_KEYS\.practiceAi/, '고른 탭은 브라우저에 기억');
  for (const x of [src, wrap]) assert.doesNotMatch(x, /function (AiPractice|CommonSteps)\b/, '실습 그림은 한 곳(PracticeSectionView)에만');
});

// 완료 기준: 1장 레슨은 어떤 수준·AI 구성으로 열어도 같은 프롬프트가 레슨 화면에 두 번 이상 나오지 않아요.
// 실습 칸 렌더 + 실습 밖 글(요약·설명·오해·퀴즈)을 합친 글에서 세요.
test('1장 레슨: 같은 프롬프트가 레슨 어디에도 두 번 이상 나오지 않아요', () => {
  const dir = new URL('../content/lessons/1/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 4);
  const profiles = [
    null,
    { ais: [{ ai: 'none' }] },
    { ais: [{ ai: 'chatgpt', plan: 'free' }] },
    { ais: [{ ai: 'claude', plan: 'free' }, { ai: 'gemini', plan: 'free' }] },
    { ais: [{ ai: 'chatgpt', plan: 'free' }, { ai: 'claude', plan: 'free' }, { ai: 'gemini', plan: 'free' }] },
  ];
  let checked = 0;
  for (const f of files) {
    const lesson = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    // 형식 3(1장)은 공통 본문·실습 하나: 실습 밖 글은 알게 되는 것·왜 중요한가요·소제목(모든 수준 것을 합침)·실수·체크
    // 실습이 없는 형식 3 레슨은 볼 실습이 없어요.
    const views =
      lesson.format === 3 && !lesson.practice
        ? []
        : lesson.format === 3
        ? [
            [
              'all',
              v3Practice(lesson.practice),
              [
                ...lesson.learn,
                ...lesson.why,
                ...lesson.sections.flatMap((x) => [x.title, ...x.paragraphs.flatMap(blockTexts), ...(x.terms ?? []).map((t) => t.plain)]),
                ...lesson.mistakes.flatMap((m) => [m.title, m.body]),
                ...lesson.quiz.flatMap((q) => [q.q, ...q.choices, q.why]),
              ],
            ],
          ]
        : Object.entries(lesson.byLevel).map(([lv, c]) => [
            lv,
            c.practice,
            [...lesson.summary, ...c.explain, c.misconception, ...c.quiz.flatMap((q) => [q.q, ...q.choices, q.why])],
          ]);
    for (const [lv, p, texts] of views) {
      // 단계 안에 따옴표로 쓴 프롬프트("…라고 보내요")도 세요.
      const quoted = (p.steps ?? []).flatMap((st) => [...st.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
      const prompts = new Set(
        [p.prompt, ...quoted, ...Object.values(p.byAi ?? {}).map((b) => b?.prompt)]
          .filter((x) => typeof x === 'string' && x.trim() !== '')
          .map((x) => displayUnverified(x).text),
      );
      const outside = escapeHtml(texts.join('\n'));
      for (const profile of profiles) {
        for (const picked of [null, 'gemini']) {
          const html = render(p, profile, { picked }) + outside;
          for (const pr of prompts) {
            const n = count(html, escapeHtml(pr));
            assert.ok(n <= 1, `${lesson.id} ${lv} ${JSON.stringify(profile)}: 프롬프트가 ${n}번 나와요 — ${pr}`);
            checked++;
          }
        }
      }
    }
  }
  assert.ok(checked > 0);
});
