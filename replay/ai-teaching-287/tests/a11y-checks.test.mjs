import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  A11Y_EXTRA_PAGES,
  BUDGET,
  blend,
  contrastFailures,
  contrastRatio,
  focusState,
  focusVisible,
  headingProblems,
  kb,
  parseColor,
  requiredContrast,
} from '../scripts/screens/a11y.mjs';
import { PAGES } from '../scripts/screens/checks.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const hex = (h) => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16), a: 1 });
const token = (css, name) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`))?.[1];

test('parseColor: rgb·rgba·공백 표기, 못 읽으면 null', () => {
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), { r: 1, g: 2, b: 3, a: 1 });
  assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.deepEqual(parseColor('rgb(10 20 30 / 50%)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.equal(parseColor('transparent'), null);
  assert.equal(parseColor(undefined), null);
});

test('contrastRatio: 검정/흰색 21:1, 같은 색 1:1, 순서 무관', () => {
  assert.equal(contrastRatio(hex('#000000'), hex('#ffffff')), 21);
  assert.equal(contrastRatio(hex('#777777'), hex('#777777')), 1);
  assert.equal(contrastRatio(hex('#ffffff'), hex('#767676')), contrastRatio(hex('#767676'), hex('#ffffff')));
  // 흰 바탕 #767676은 잘 알려진 4.5:1 경계예요.
  assert.equal(contrastRatio(hex('#767676'), hex('#ffffff')), 4.54);
  assert.deepEqual(blend({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 255, g: 255, b: 255, a: 1 }), { r: 127.5, g: 127.5, b: 127.5, a: 1 });
});

test('requiredContrast: 큰 글자(24px, 굵게 18.66px)는 3:1, 나머지 4.5:1', () => {
  assert.equal(requiredContrast(17, '400'), 4.5);
  assert.equal(requiredContrast(24, '400'), 3);
  assert.equal(requiredContrast(19, '700'), 3);
  assert.equal(requiredContrast(19, '600'), 4.5);
});

test('contrastFailures: 기준 미달만, 같은 자리·색 조합은 한 번만', () => {
  const s = (where, color, background, fontPx = 14, weight = '400') => ({ where, text: 't', color, background, fontPx, weight });
  const out = contrastFailures([
    s('p.ct', 'rgb(152, 161, 176)', 'rgb(243, 244, 246)'),
    s('p.ct', 'rgb(152, 161, 176)', 'rgb(243, 244, 246)'),
    s('p', 'rgb(23, 32, 44)', 'rgb(255, 255, 255)'),
    s('h1', 'rgb(130, 130, 130)', 'rgb(255, 255, 255)', 30, '800'),
    s('x', 'bad', 'rgb(255, 255, 255)'),
  ]);
  assert.deepEqual(out.map((f) => [f.where, f.ratio, f.need]), [['p.ct', 2.37, 4.5]]);
});

test('headingProblems: h1 하나에서 시작해 한 단계씩만 내려가요', () => {
  assert.deepEqual(headingProblems([1, 2, 3, 2, 3, 2]), []);
  assert.deepEqual(headingProblems([1, 2, 3, 3, 2, 2]), []);
  assert.deepEqual(headingProblems([1, 3]), ['h1 다음에 h3로 건너뛰어요']);
  assert.deepEqual(headingProblems([2, 1]), ['첫 제목이 h2이에요(h1이어야 해요)']);
  assert.deepEqual(headingProblems([1, 2, 1]), ['h1이 2개예요(1개여야 해요)']);
  assert.deepEqual(headingProblems([]), ['h1이 0개예요(1개여야 해요)']);
});

test('focusVisible: 바깥선(none 아님, 굵기>0)이나 그림자가 있어야 보여요', () => {
  assert.equal(focusVisible({ outlineStyle: 'solid', outlineWidth: '2px', boxShadow: 'none' }), true);
  assert.equal(focusVisible({ outlineStyle: 'none', outlineWidth: '0px', boxShadow: 'rgb(0, 0, 0) 0px 0px 0px 2px' }), true);
  assert.equal(focusVisible({ outlineStyle: 'none', outlineWidth: '2px', boxShadow: 'none' }), false);
  assert.equal(focusVisible({ outlineStyle: 'solid', outlineWidth: '0px', boxShadow: 'none' }), false);
  assert.equal(focusVisible(null), false);
});

test('focusState: 감춘 입력(1px·opacity 0)은 자기 바깥선 대신 감싼 칸의 링만 봐요', () => {
  const ring = { outlineStyle: 'solid', outlineWidth: '2px', boxShadow: 'none', opacity: '1' };
  const none = { outlineStyle: 'none', outlineWidth: '0px', boxShadow: 'none', opacity: '1' };
  const node = (style, rect, extra = {}) => ({
    style,
    tagName: 'INPUT',
    className: 'x',
    textContent: '',
    getAttribute: () => null,
    getBoundingClientRect: () => rect,
    closest: () => null,
    querySelectorAll: () => [],
    ...extra,
  });
  const run = (el) => {
    const saved = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
    globalThis.document = { activeElement: el, body: {} };
    globalThis.getComputedStyle = (n) => n.style;
    try {
      return focusState();
    } finally {
      globalThis.document = saved.document;
      globalThis.getComputedStyle = saved.getComputedStyle;
    }
  };
  const tiny = { width: 1, height: 1 };
  const big = { width: 100, height: 40 };
  const span = (style) => ({ style });
  const wrapped = (wrapStyle, spanStyle) => node({ ...ring, opacity: '0' }, tiny, {
    closest: () => ({ style: wrapStyle, querySelectorAll: () => [span(spanStyle)] }),
  });
  // 감싼 칸에 링이 없으면, 감춘 입력 자신의 2px 바깥선이 있어도 안 보임으로 봐요.
  assert.equal(run(wrapped(none, none)).candidates.some(focusVisible), false);
  // 감싼 label이나 그 안 span이 링을 그리면 보여요.
  assert.equal(run(wrapped(ring, none)).candidates.some(focusVisible), true);
  assert.equal(run(wrapped(none, ring)).candidates.some(focusVisible), true);
  // 감싼 칸이 없는 감춘 입력은 후보가 없어요.
  assert.deepEqual(run(node({ ...ring, opacity: '0' }, tiny)).candidates, []);
  // 보이는 요소는 자기 바깥선을 봐요.
  assert.equal(run(node(ring, big)).candidates.some(focusVisible), true);
});

test('성능 예산과 접근성 추가 페이지(404 포함)', () => {
  assert.ok(BUDGET.lessonHtmlKb > 0 && BUDGET.lessonGzipKb > 0 && BUDGET.firstLoadRequests > 0);
  assert.equal(kb(2048), 2);
  assert.ok(A11Y_EXTRA_PAGES.includes('/no-such-page'));
  // 캡처 목록과 겹치지 않아요(같은 페이지를 두 번 보지 않게).
  for (const p of A11Y_EXTRA_PAGES) assert.ok(!PAGES.some((q) => q.path === p), p);
});

test('run.mjs: 접근성·첫 화면 요청·레슨 HTML 크기 점검이 화면 검사에 연결돼요', () => {
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /await checkLessonHtml\(base\)/);
  assert.match(src, /await checkFirstLoad\(browser, base, size\)/);
  assert.match(src, /await checkA11y\(a11yContext, base, size\)/);
  assert.match(src, /page\.evaluate\(collectA11y\)/);
  assert.match(src, /page\.keyboard\.press\('Tab'\)/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['screens:quality'], 'node scripts/screens/run.mjs --quality');
});

test('글자 색 대비: sub는 쓰이는 바탕마다 4.5:1 이상, faint는 글자에 쓰지 않아요(비활성 버튼만)', () => {
  const css = read('app/globals.css');
  const sub = hex(token(css, 'sub'));
  for (const bg of ['sheet', 'ground', 'spot-soft', 'note', 'ok-soft', 'dg-soft']) {
    // --sheet는 #fff(세 자리)라 흰색으로 봐요.
    const v = bg === 'sheet' ? '#ffffff' : token(css, bg);
    assert.ok(v, bg);
    assert.ok(contrastRatio(sub, hex(v)) >= 4.5, `sub on ${bg}`);
  }
  const textUses = [...css.matchAll(/([^{}]+)\{[^}]*?[^-]color:\s*var\(--faint\)/g)].map((m) => m[1].trim());
  // 비활성 표시(.btn:disabled, 관리 화면 쪽 넘김의 aria-disabled)에만 써요 — WCAG 대비 기준 예외.
  assert.ok(textUses.includes('.btn:disabled'));
  for (const sel of textUses) assert.match(sel, /:disabled|\[aria-disabled='true'\]/, sel);
});

test('목차·모듈 목록 링크는 미리 받지 않아요(첫 화면 요청 수)', () => {
  const home = read('app/page.tsx');
  assert.equal((home.match(/href=\{`\/learn\/\$\{lesson\}`\} prefetch=\{false\}/g) ?? []).length, 1);
  // 홈 '배울 순서'의 레슨 줄 링크(HomeLessons)도 미리 받지 않아요.
  assert.match(read('components/HomeLessons.tsx'), /<Link href=\{href\} prefetch=\{false\}/);
  const lesson = read('app/learn/[lesson]/page.tsx');
  assert.match(lesson, /href=\{`\/learn\/\$\{l\.id\}`\} prefetch=\{false\}/);
  assert.match(lesson, /href=\{`\/learn\/\$\{first\}`\} prefetch=\{false\}/);
});
