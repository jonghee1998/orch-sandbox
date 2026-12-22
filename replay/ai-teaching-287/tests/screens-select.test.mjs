// 범위 → 돌릴 검사 묶음(selectChecks)과 기대 스크린샷 장수(expectedShotCounts). 브라우저 없이 순수 함수만 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { A11Y_EXTRA_PAGES } from '../scripts/screens/a11y.mjs';
import { HEADER_STATES, INLINE_FEEDBACK_PAGES, PAGES, SIZES, diagramDetailShots, feedbackShots, homeFlows, updateFlows } from '../scripts/screens/checks.mjs';
import { BUNDLE_KEYS, decideScope, expectedShotCounts, scopeLine, selectChecks } from '../scripts/screens/scope.mjs';

const RUN = 'orch/run-9';
const loginScope = decideScope({ baseRef: RUN, changedFiles: ['app/login/page.tsx'] });
const lessonScope = decideScope({ baseRef: RUN, changedFiles: ['content/lessons/1/1-3.json'] });
const onKeys = (sel) => Object.keys(sel.bundles).filter((k) => sel.bundles[k]).sort();

test('selectChecks(full): 모든 묶음을 켜고 PAGES·접근성 경로·레슨 전부', () => {
  const sel = selectChecks({ mode: 'full', reason: 'main으로 가는 PR' });
  assert.equal(sel.mode, 'full');
  assert.deepEqual(sel.pages, PAGES);
  assert.deepEqual(sel.a11yPaths, [...PAGES.map((p) => p.path), ...A11Y_EXTRA_PAGES]);
  assert.equal(sel.lessons, null, 'null = 레슨 전부');
  assert.deepEqual(Object.keys(sel.bundles).sort(), [...BUNDLE_KEYS].sort());
  for (const k of BUNDLE_KEYS) assert.equal(sel.bundles[k], true, k);
  for (const k of ['lessonHtml', 'firstLoad', 'sheet', 'homeFlows', 'updateFlows', 'loginRedirects', 'entryGate', 'feedback', 'headerStates', 'longName', 'inlineFeedback', 'saveUnavailable', 'errorFixture', 'diagramDetail']) {
    assert.ok(BUNDLE_KEYS.includes(k), `지시의 묶음 ${k}`);
  }
});

test("selectChecks(scoped ['/login']): login 항목·entryGate·saveUnavailable·loginRedirects만, errorFixture·레슨 순회는 꺼요", () => {
  assert.equal(loginScope.mode, 'scoped');
  const sel = selectChecks(loginScope);
  assert.deepEqual(sel.pages.map((p) => p.slug), ['login']);
  assert.deepEqual(sel.a11yPaths, ['/login']);
  assert.deepEqual(sel.lessons, []);
  assert.deepEqual(onKeys(sel), ['entryGate', 'firstLoad', 'loginRedirects', 'saveUnavailable']);
  for (const k of ['errorFixture', 'inlineFeedback', 'allLessons', 'lessonHtml', 'sheet', 'homeFlows', 'headerStates', 'feedback', 'diagramDetail']) assert.equal(sel.bundles[k], false, k);
});

test("selectChecks(scoped lessons ['1-3']): 그 레슨만 고르고 /learn/1-3 화면만 찍어요", () => {
  assert.equal(lessonScope.mode, 'scoped');
  const sel = selectChecks(lessonScope);
  assert.deepEqual(sel.lessons, ['1-3']);
  assert.ok(sel.pages.length > 0);
  for (const p of sel.pages) assert.equal(p.path.split('?')[0], '/learn/1-3', p.slug);
  assert.deepEqual(sel.pages.map((p) => p.slug), PAGES.filter((p) => p.path.split('?')[0] === '/learn/1-3').map((p) => p.slug));
  for (const p of sel.a11yPaths) assert.equal(p.split('?')[0], '/learn/1-3', p);
  assert.equal(sel.bundles.lessonHtml, true);
  assert.equal(sel.bundles.allLessons, true);
  assert.equal(sel.bundles.diagramDetail, true, '도식 칸 설명 클릭 검사는 레슨 1-3을 고르면 켜요');
  for (const k of ['errorFixture', 'inlineFeedback', 'sheet', 'entryGate', 'saveUnavailable']) assert.equal(sel.bundles[k], false, k);
});

test("selectChecks(scoped ['/']): 홈 흐름 묶음(시트·홈·변경 표시·의견·위쪽 바·긴 이름)을 켜요", () => {
  const sel = selectChecks(decideScope({ baseRef: RUN, changedFiles: ['app/page.tsx'] }));
  assert.deepEqual(sel.pages.map((p) => p.slug), ['home']);
  for (const k of ['sheet', 'homeFlows', 'updateFlows', 'feedback', 'headerStates', 'longName']) assert.equal(sel.bundles[k], true, k);
  for (const k of ['entryGate', 'saveUnavailable', 'loginRedirects', 'errorFixture', 'inlineFeedback', 'allLessons']) assert.equal(sel.bundles[k], false, k);
});

test('selectChecks: 접근성 전용 경로(/privacy)는 PAGES 없이 접근성만, 레슨이 비면 레슨 순회를 건너뛰어요', () => {
  const sel = selectChecks(decideScope({ baseRef: RUN, changedFiles: ['app/privacy/page.tsx'] }));
  assert.deepEqual(sel.pages, []);
  assert.deepEqual(sel.a11yPaths, ['/privacy']);
  assert.equal(sel.bundles.firstLoad, false);
  assert.equal(sel.bundles.allLessons, false);
});

test('selectChecks: 규칙 없는 새 묶음은 scoped에서도 켜요(안전 쪽), none이면 모두 꺼요', () => {
  const sel = selectChecks(loginScope, { bundleKeys: [...BUNDLE_KEYS, 'brandNew'] });
  assert.equal(sel.bundles.brandNew, true);
  const none = selectChecks({ mode: 'none', reason: '화면에 영향 없는 파일만 바뀜' });
  assert.deepEqual(none.pages, []);
  assert.deepEqual(none.a11yPaths, []);
  assert.deepEqual(onKeys(none), []);
});

test('expectedShotCounts(full): 지금 고정값과 같아요', () => {
  const want = expectedShotCounts(selectChecks({ mode: 'full' }));
  assert.deepEqual(want, {
    pages: SIZES.length * PAGES.length,
    sheet: SIZES.length,
    diag: SIZES.length,
    home: SIZES.length * homeFlows(5).length,
    update: SIZES.length * updateFlows().length,
    feedback: SIZES.reduce((n, s) => n + feedbackShots(s.name).length, 0),
    inline: SIZES.length * Object.values(INLINE_FEEDBACK_PAGES).flat().filter((p) => p.shot).length,
    header: SIZES.length * HEADER_STATES.length,
    diagramDetail: SIZES.length * diagramDetailShots().length,
  });
  assert.equal(want.diagramDetail, 2, '도식 칸 설명 캡처는 크기마다 한 장(PAGES 30장과 따로)');
  // run.mjs 머리 주석의 장수와도 같아요(PAGES 30장, 위쪽 바 8장)
  assert.equal(want.pages, 30);
  assert.equal(want.header, 8);
});

test("expectedShotCounts(scoped ['/login']): PAGES는 SIZES.length × 1, 시트·홈·위쪽 바 등은 0", () => {
  const want = expectedShotCounts(selectChecks(loginScope));
  assert.deepEqual(want, { pages: SIZES.length * 1, sheet: 0, diag: 0, home: 0, update: 0, feedback: 0, inline: 0, header: 0, diagramDetail: 0 });
});

test('expectedShotCounts: /start를 고르면 수준 진단이 크기마다 한 장', () => {
  const want = expectedShotCounts(selectChecks(decideScope({ baseRef: RUN, changedFiles: ['app/start/page.tsx'] })));
  assert.equal(want.pages, SIZES.length);
  assert.equal(want.diag, SIZES.length);
});

test('run.mjs: 첫 줄에 범위를 찍고, none이면 서버 없이 끝내고, 묶음대로 건너뛰어요', () => {
  assert.equal(scopeLine({ mode: 'full', reason: '검사 코드 변경: scripts/screens' }), '[screens] 범위: full — 검사 코드 변경: scripts/screens');
  const src = readFileSync('scripts/screens/run.mjs', 'utf8');
  const main = src.slice(src.indexOf('async function main()'));
  const first = main.indexOf('console.log(scopeLine(scope))');
  assert.ok(first > 0);
  assert.equal(first, main.indexOf('console.'), '범위 줄이 main의 첫 출력');
  assert.ok(main.indexOf("console.log('[screens] 찍을 화면 없음')") < main.indexOf('startServer('), 'none은 서버 전에 끝냄');
  assert.match(src, /for \(const p of SELECTION\.pages\)/);
  assert.match(src, /for \(const path of SELECTION\.a11yPaths\)/);
  assert.match(src, /if \(on\.errorFixture\) \{/);
  assert.match(src, /if \(on\.entryGate\) await checkEntryGate/);
  assert.match(src, /const want = expectedShotCounts\(SELECTION\)/);
});

test('selectChecks: 도식 칸 설명 클릭 검사(diagramDetail)는 레슨 1-3 화면·파일을 고를 때만, 다른 레슨만 바뀌면 꺼요', () => {
  assert.equal(selectChecks(decideScope({ baseRef: RUN, changedFiles: ['app/learn/[lesson]/LessonV3View.ts'] })).bundles.diagramDetail, true);
  assert.equal(selectChecks(decideScope({ baseRef: RUN, changedFiles: ['content/lessons/6/6-1.json'] })).bundles.diagramDetail, false);
  assert.equal(expectedShotCounts(selectChecks(lessonScope)).diagramDetail, SIZES.length);
  const src = readFileSync('scripts/screens/run.mjs', 'utf8');
  assert.match(src, /if \(on\.diagramDetail\) await checkDiagramDetail/);
});
