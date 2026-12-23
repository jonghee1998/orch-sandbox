import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  LEVEL_KEYS,
  LOGIN_REDIRECTS,
  LONG_NAME_ME,
  LONG_NAME_PAGES,
  ME_PATH,
  OVERFLOW_PROBE,
  PAGES,
  SHEET_FLOW,
  SIZES,
  boxInside,
  FEEDBACK_ENTRY_PAGES,
  FEEDBACK_FLOW,
  HEADER_BOXES,
  HEADER_ITEMS,
  HEADER_PATHS,
  HEADER_STATES,
  headerOverflowProblems,
  headerShotName,
  expectedFeedbackEntry,
  feedbackEntryOk,
  feedbackShots,
  homeFlows,
  homeMatches,
  expectedNewsIds,
  updateFlows,
  UPDATES_STARTED_AT,
  sheetPlacement,
  documentWidth,
  expectedDirection,
  expectedLedes,
  levelSignals,
  changesNewestFirst,
  hasHorizontalScroll,
  isLoggedOutMe,
  isLoginRedirect,
  layoutDirection,
  levelPath,
  normalizeText,
  shotName,
  DIAGRAM_DETAIL,
  detailButtonsMatch,
  detailExpandedOk,
  detailPanelShows,
  diagramDetailPlan,
  diagramDetailShots,
} from '../scripts/screens/checks.mjs';
import { LEVELS } from '../lib/curriculum.ts';
import { homeNews, lessonNotice } from '../lib/lesson-updates.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('두 크기 × 열다섯 페이지 = 스크린샷 30장, 이름은 desktop-*/mobile-*', () => {
  assert.deepEqual(
    SIZES.map((s) => [s.name, s.width, s.height]),
    [
      ['desktop', 1280, 800],
      ['mobile', 390, 844],
    ],
  );
  assert.deepEqual(
    PAGES.map((p) => p.path),
    [
      '/',
      '/start',
      '/learn/1-3?level=beginner&ai=chatgpt:free',
      '/learn/3-1?level=advanced&ai=claude:pro',
      '/learn/5-3?level=beginner&ai=chatgpt:free',
      '/learn/5-7?level=beginner&ai=chatgpt:free',
      '/learn/5-8?level=beginner&ai=chatgpt:free',
      '/learn/8-1?level=beginner&ai=chatgpt:free',
      '/learn/8-1?level=beginner0&ai=none',
      '/learn/1-3?level=beginner&ai=chatgpt:free,claude:free',
      '/signup',
      '/login',
      '/about',
      '/glossary',
      '/progress',
    ],
  );
  const names = SIZES.flatMap((s) => PAGES.map((p) => shotName(s.name, p.slug)));
  assert.equal(new Set(names).size, 30);
  assert.ok(names.every((n) => /^(desktop|mobile)-[a-z0-9-]+\.png$/.test(n)));
});

test('수준 목록은 curriculum의 LEVELS와 같고 levelPath가 쿼리를 만든다', () => {
  assert.deepEqual(LEVEL_KEYS, [...LEVELS]);
  assert.equal(levelPath('1-3', 'advanced'), '/learn/1-3?level=advanced&ai=chatgpt:free');
});

test('가로 스크롤 판정은 설정한 화면 폭과 비교한다', () => {
  assert.equal(hasHorizontalScroll(390, 390), false);
  assert.equal(hasHorizontalScroll(391, 390), true);
  // 측정 실패(NaN)는 통과로 보지 않아요.
  assert.equal(hasHorizontalScroll(NaN, 390), true);
  assert.equal(hasHorizontalScroll(390, NaN), true);
  assert.equal(documentWidth([390, 900]), 900);
  assert.equal(documentWidth([]), NaN);
});

test('run.mjs: 안내 도식(5-3·5-7·5-8 screen)을 두 크기에서 열어 칸·번호 목록·폭·이름표 잘림을 확인한다', () => {
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /if \(p\.screenDiagram\) await checkScreenDiagram\(page, label, size, p\.lesson\);/);
  assert.match(src, /async function checkScreenDiagram\(page, label, size, lessonId\)/);
  assert.match(src, /readLesson\(lessonId\)\.sections\.find\(\(s\) => s\.diagram\?\.kind === 'screen'\)/);
  for (const part of ['.scr-area', '.scr-list > li', "getAttribute('aria-hidden')", 'scrollWidth <= b.clientWidth', 'size.width'])
    assert.ok(src.includes(part), part);
  for (const id of ['5-3', '5-7', '5-8']) assert.ok(PAGES.some((p) => p.lesson === id && p.slug === `lesson-${id}` && p.screenDiagram), id);
});

test('run.mjs: 새 블록 픽스처(lesson-v3-guide)를 두 크기에서 8-1 본문 자리에 넣어 찍고 목차·체크·실수 없음·폭·칸 수를 확인한다', () => {
  const src = read('scripts/screens/run.mjs');
  assert.ok(PAGES.some((p) => p.slug === 'lesson-v3-guide' && p.v3Guide && p.path.startsWith('/learn/8-1?')));
  assert.match(src, /import \{ guideV3Html \} from '\.\/v3-guide-fixture\.mjs';/);
  // 넣은 뒤에 넘침 검사·블록 검사·스크린샷 순서
  const swap = src.indexOf('if (p.v3Guide) await swapInV3Guide(page, label);');
  const scroll = src.indexOf('await noHorizontalScroll(page, size, label);', swap);
  const guide = src.indexOf('if (p.v3Guide) await checkLessonV3Guide(page, label, size);');
  const shot = src.indexOf('await page.screenshot({ path: file, fullPage: true });', guide);
  assert.ok(swap > 0 && scroll > swap && guide > scroll && shot > guide, `${swap} ${scroll} ${guide} ${shot}`);
  for (const part of ["'.v3-pc', '.v3-wt', '.v3-cl', '.v3-secret'", '#mistakes-title', '#quiz-title', 'borderLeftWidth', "size.width < 768 ? 1 : 2", "lv3.style.display = 'none'"])
    assert.ok(src.includes(part), part);
});

test('run.mjs: 레슨 본문 v3(8-1)를 두 크기에서 열어 메타 줄·이름표 없음·목차 이동·글자 크기를 확인한다', () => {
  const src = read('scripts/screens/run.mjs');
  assert.ok(PAGES.some((p) => p.lesson === '8-1' && p.slug === 'lesson-8-1' && p.v3Layout));
  assert.match(src, /if \(p\.v3Layout\) await checkLessonV3Layout\(page, label, size\);/);
  assert.match(src, /if \(p\.v3Layout\) await checkLessonV3Toc\(page, label\);/);
  // 목차 이동 검사는 스크린샷 뒤(찍는 화면은 맨 위 그대로)
  assert.ok(src.indexOf('await checkLessonV3Toc(page, label)') > src.indexOf("await page.screenshot({ path: file, fullPage: true });\n        saved.push(file);"));
  for (const part of ["'.eyeline'", "classList.contains('v3-meta')", '이 레슨에서 알게 되는 것', '왜 중요한가요', "'.lv3 .v3-toc a'", 'header.mast', 'keep-all', "mobile ? 17 : 17.5", "mobile ? 16 : 17"])
    assert.ok(src.includes(part), part);
});

test('run.mjs: 넘침은 window.innerWidth가 아니라 viewportSize 폭과 비교하고 시험 페이지로 먼저 확인한다', () => {
  const src = read('scripts/screens/run.mjs');
  assert.doesNotMatch(src, /window\.innerWidth\s*[,;)]/, '창 폭을 innerWidth로 재면 모바일 넘침을 놓쳐요');
  assert.match(src, /page\.viewportSize\(\)/);
  assert.match(src, /probeOverflowCheck\(page, size\)/);
  assert.match(OVERFLOW_PROBE.wide, /width:2000px/);
  assert.match(OVERFLOW_PROBE.fit, /width:100%/);
});

// 1~10장을 모두 형식 3으로 옮겨 실제 옛 형식 레슨이 없어졌어요. 옛 형식 화면·검사 경로는 옮기기 전 10-1을 떠 둔 픽스처로 봐요.
test('expectedLedes·levelSignals: 옛 형식(픽스처 10-1)은 수준별 explain[0]을 lede로 고른다', () => {
  const lesson = JSON.parse(read('tests/fixtures/legacy-lesson-10-1.json'));
  const ledes = expectedLedes(lesson);
  const sig = levelSignals(lesson);
  for (const lv of LEVEL_KEYS) {
    assert.equal(ledes[lv], lesson.byLevel[lv].explain[0]);
    assert.deepEqual(sig[lv], { lede: ledes[lv] });
  }
  assert.equal(new Set(Object.values(ledes)).size, 4, '네 수준 문구가 서로 달라야 수준 전환을 확인할 수 있어요');
});

// 3-1은 화면 검사 PAGES(lesson-3-1, advanced)가 여는 레슨이라 함께 봐요(3장 형식 3 개편).
// 1장·3장은 기초 장이라 짧게 다시 써서 '조금 더' 소제목이 없어요. 수준 전환은 왕초보 용어 풀이로 확인해요(1-3은 PAGES·시트 흐름이 여는 레슨).
// 아래 '조금 더' 분기(if (more))는 수준별 소제목이 있는 레슨을 다시 검사 대상으로 넣을 때를 위해 남겨 둬요.
for (const id of ['1-1', '1-2', '1-3', '1-4', '3-1']) {
  test(`levelSignals: 형식 3(레슨 ${id} 실제 파일)은 lede 없이 본문 소제목·본문 용어 풀이로 수준 전환을 확인한다`, () => {
    const lesson = JSON.parse(read(`content/lessons/${id.split('-')[0]}/${id}.json`));
    assert.equal(lesson.format, 3);
    const sig = levelSignals(lesson);
    const more = lesson.sections.find((x) => Array.isArray(x.levels));
    const plains = lesson.sections.flatMap((x) => (x.terms ?? []).map((t) => t.plain));
    assert.ok(plains.length > 0, `${id}에는 왕초보 용어 풀이가 있어요`);
    assert.equal(more, undefined, `${id}: '조금 더' 소제목 없음(1·3장은 기초라 짧게)`);
    for (const lv of LEVEL_KEYS) {
      assert.equal(sig[lv].lede, undefined, `${lv}: 형식 3에는 lede가 없어요`);
      for (const part of ['sections', 'terms'])
        assert.ok(sig[lv][part].show.every((w) => !sig[lv][part].hide.includes(w)), `${lv} ${part}: 보이는 글과 숨는 글이 겹치지 않아요`);
    }
    // 왕초보만 용어 풀이
    for (const p of plains) {
      assert.ok(sig.beginner0.terms.show.includes(p));
      for (const lv of ['beginner', 'intermediate', 'advanced']) assert.ok(sig[lv].terms.hide.includes(p), lv);
    }
    assert.notDeepEqual(sig.beginner0, sig.beginner);
    if (more) {
      // 보통·숙련자만 '조금 더'
      for (const lv of ['beginner0', 'beginner']) assert.ok(sig[lv].sections.hide.includes(more.title), lv);
      for (const lv of ['intermediate', 'advanced']) assert.ok(sig[lv].sections.show.includes(more.title), lv);
      assert.notDeepEqual(sig.advanced, sig.beginner);
    } else {
      for (const lv of LEVEL_KEYS) assert.deepEqual(sig[lv].sections, { show: lesson.sections.map((s) => s.title), hide: [] }, lv);
    }
  });
}

test('levelSignals와 화면 검사: 용어 풀이는 main 전체가 아니라 본문 .v3-terms에서 찾는다(모바일 용어사전과 겹쳐도 됨)', () => {
  // 1-4의 왕초보 풀이 문장 중 하나는 용어사전 설명에도 들어 있어요 — main 전체로 보면 초보 이상에서 늘 '보임'으로 걸려요.
  const lesson = JSON.parse(read('content/lessons/1/1-4.json'));
  const glossary = JSON.parse(read('content/glossary.json'));
  const defs = JSON.stringify(glossary);
  const plains = lesson.sections.flatMap((x) => (x.terms ?? []).map((t) => t.plain));
  assert.ok(plains.some((p) => defs.includes(p.split('. ')[0])), '겹침 사례가 실제로 있어요(이 검사가 의미 있는 이유)');
  const run = read('scripts/screens/run.mjs');
  const fn = run.slice(run.indexOf('async function levelShows'), run.indexOf('async function checkHome'));
  assert.match(fn, /main \.lv3/);
  assert.match(fn, /\.v3-sec h2/);
  assert.match(fn, /\.v3-terms li/);
  assert.doesNotMatch(fn, /main\.innerText/);
});

test('changesNewestFirst: 바뀐 점 항목은 최신순(같은 날 허용)', () => {
  assert.ok(changesNewestFirst(['2026-12-05']));
  assert.ok(changesNewestFirst(['2026-12-05', '2026-12-05', '2026-12-04']));
  assert.ok(!changesNewestFirst(['2026-12-04', '2026-12-05']));
  const run = read('scripts/screens/run.mjs');
  assert.match(run, /\.upd-review \.upd-change/);
  assert.doesNotMatch(run, /locator\('\.upd-review li'\)\.count\(\)/, '요약 줄 수는 알림 전체가 아니라 변경 항목마다 세요');
});

test('normalizeText는 공백을 하나로 줄인다', () => {
  assert.equal(normalizeText('  가\n  나\t다 '), '가 나 다');
});

test('layoutDirection: 가로·세로·판정 불가', () => {
  const row = [{ x: 10, y: 100 }, { x: 200, y: 101 }, { x: 400, y: 100 }];
  const col = [{ x: 20, y: 10 }, { x: 21, y: 120 }, { x: 20, y: 260 }];
  assert.equal(layoutDirection(row), 'horizontal');
  assert.equal(layoutDirection(col), 'vertical');
  assert.equal(layoutDirection([{ x: 0, y: 0 }]), 'unknown');
  assert.equal(layoutDirection([{ x: 0, y: 0 }, { x: 100, y: 100 }]), 'unknown');
  assert.equal(layoutDirection([{ x: 200, y: 0 }, { x: 10, y: 0 }]), 'unknown');
  assert.equal(expectedDirection('desktop'), 'horizontal');
  assert.equal(expectedDirection('mobile'), 'vertical');
});

test('package.json에 screens 스크립트와 @playwright/test devDependency가 있다', () => {
  const pkg = JSON.parse(read('package.json'));
  // 화면 확인 전에 빌드 산출물 메타·sitemap·robots 확인(tests/build-meta.test.mjs)을 먼저 돌려요.
  // 2026-12-12: 그 뒤 관리 화면 검사(진짜 관리 경로 404 + 가짜 데이터 화면)까지 돌려요.
  assert.equal(pkg.scripts.screens, 'npm run test:build && node scripts/screens/run.mjs && npm run screens:admin');
  assert.match(pkg.scripts['test:build'], /tests\/build-meta\.test\.mjs/);
  assert.ok(pkg.devDependencies['@playwright/test']);
});

test('run.mjs: SCREENS_DIR 기본값 .screens, 서버 종료, 실패 시 종료 코드 1', () => {
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /process\.env\.SCREENS_DIR \|\| '\.screens'/);
  assert.match(src, /finally\s*\{[\s\S]*cleanup\(\)/);
  assert.match(src, /process\.exitCode = 1/);
  assert.match(src, /chromium\.launch/);
});

test('계정 화면 캡처는 가입·로그인 입력 폼 상태, run.mjs 주석 장수도 맞다', () => {
  const account = PAGES.filter((p) => p.account);
  assert.deepEqual(account.map((p) => [p.slug, p.path, p.account]), [
    ['signup', '/signup', 'signup'],
    ['login', '/login', 'login'],
  ]);
  const src = read('scripts/screens/run.mjs');
  assert.match(src, new RegExp(`${SIZES.length * PAGES.length}장`));
  assert.match(src, /SIZES\.length \* PAGES\.length/);
});

test('/api/auth/me 응답 판정: 200 + user:null만 로그인 안 함', () => {
  assert.equal(ME_PATH, '/api/auth/me');
  assert.equal(isLoggedOutMe(200, { user: null }), true);
  assert.equal(isLoggedOutMe(200, { user: { loginId: 'a', displayName: 'b' } }), false);
  assert.equal(isLoggedOutMe(200, {}), false);
  assert.equal(isLoggedOutMe(200, null), false);
  assert.equal(isLoggedOutMe(500, { user: null }), false);
});

test('run.mjs: 페이지마다 /api/auth/me 응답과 콘솔 오류를 확인한다', () => {
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /waitForResponse\([\s\S]*ME_PATH/);
  assert.match(src, /checkMeResponse\(mePromise, label\)/);
  assert.match(src, /page\.on\('console'/);
  assert.match(src, /page\.on\('pageerror'/);
  assert.match(src, /콘솔 오류 없음/);
});

test('긴 이름(20자) 로그인 상태 상단 바 검사: 가짜 응답·판정 함수·run.mjs 연결', () => {
  const name = LONG_NAME_ME.user.displayName;
  assert.equal([...name].length, 20);
  assert.match(name, /^[가-힣]+$/);
  assert.equal(isLoggedOutMe(200, LONG_NAME_ME), false);
  assert.ok(LONG_NAME_PAGES.includes('/'));
  assert.ok(LONG_NAME_PAGES.some((p) => p.startsWith('/learn/')));
  assert.equal(boxInside({ left: 18, right: 372 }, 390), true);
  assert.equal(boxInside({ left: 18, right: 391 }, 390), false);
  assert.equal(boxInside({ left: -1, right: 100 }, 390), false);
  assert.equal(boxInside(null, 390), false);
  assert.equal(boxInside({ left: NaN, right: 10 }, 390), false);
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /page\.route\([\s\S]*ME_PATH[\s\S]*LONG_NAME_ME/);
  assert.match(src, /await checkLongName\(context, base, size\)/);
});

test('상단 바 이름 링크는 폭을 묶고 말줄임한다(모바일에서 머리가 넘치지 않게)', () => {
  const css = read('app/globals.css');
  const who = css.match(/\n\.me \.who \{[^}]*\}/)?.[0] ?? '';
  assert.match(who, /max-width:/);
  assert.match(who, /overflow: hidden/);
  assert.match(who, /text-overflow: ellipsis/);
  assert.match(css, /\.me \{\s*min-width: 0;/);
  assert.match(css, /grid-template-columns: auto minmax\(0, 1fr\)/);
});

test('/me 비로그인 이동 검사: 캡처 목록(PAGES)에는 없고 run.mjs에 별도 검사로 있다', () => {
  assert.deepEqual(LOGIN_REDIRECTS, [{ from: '/me', to: '/login?next=/me' }]);
  assert.ok(!PAGES.some((p) => p.path.startsWith('/me')), '/me는 캡처 장수에 넣지 않아요');
  assert.equal(SIZES.length * PAGES.length, 30, '스크린샷 장수: 5단계 12장 + 소개 페이지 2장 + AI 둘 고른 레슨 2장 + 용어·내 진도 4장 + 안내 도식 레슨(5-3·5-7·5-8) 6장 + 레슨 본문 v3(8-1) 2장 + 새 블록 픽스처 2장');
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /await checkLoginRedirects\(context, base, size\)/);
  assert.match(src, /isLoginRedirect\(url, to\)/);
});

test('isLoginRedirect: 경로와 next 값이 같아야 통과(인코딩 차이는 같게 봄)', () => {
  const base = 'http://127.0.0.1:3000';
  assert.equal(isLoginRedirect(`${base}/login?next=/me`, '/login?next=/me'), true);
  assert.equal(isLoginRedirect(`${base}/login?next=%2Fme`, '/login?next=/me'), true);
  assert.equal(isLoginRedirect(`${base}/me`, '/login?next=/me'), false);
  assert.equal(isLoginRedirect(`${base}/login`, '/login?next=/me'), false);
  assert.equal(isLoginRedirect(`${base}/login?next=/`, '/login?next=/me'), false);
  assert.equal(isLoginRedirect('not a url', '/login?next=/me'), false);
});

test("'내 AI' 시트 검사: 자리 판정(데스크톱 오른쪽·모바일 아래)과 run.mjs 연결", () => {
  const d = { width: 1280, height: 800 };
  assert.ok(sheetPlacement({ left: 840, top: 0, right: 1280, bottom: 800, width: 440 }, d, 'desktop'));
  assert.ok(!sheetPlacement({ left: 864, top: 0, right: 1304, bottom: 800, width: 440 }, d, 'desktop'), '화면 밖으로 밀리면 실패');
  assert.ok(!sheetPlacement({ left: 0, top: 0, right: 1280, bottom: 800, width: 1280 }, d, 'desktop'), '화면 전체면 실패');
  const m = { width: 390, height: 844 };
  assert.ok(sheetPlacement({ left: 0, top: 185, right: 390, bottom: 844, width: 390 }, m, 'mobile'));
  assert.ok(!sheetPlacement({ left: 0, top: 209, right: 390, bottom: 868, width: 390 }, m, 'mobile'));
  assert.ok(!sheetPlacement(null, m, 'mobile'));
  // 공유 쿼리와 다른 값으로 저장하고, 다음 레슨 링크는 쿼리 없는 주소
  assert.ok(SHEET_FLOW.from.includes(`level=${SHEET_FLOW.startLevel}`));
  assert.notEqual(SHEET_FLOW.startLevel, SHEET_FLOW.saveLevel);
  assert.ok(!SHEET_FLOW.next.includes('?'));
  const run = read('scripts/screens/run.mjs');
  assert.match(run, /await checkSheetFlow\(context, base, size, sheetShots\)/);
  assert.match(run, /sheetShots\.length !== SIZES\.length/);
});

test('내용 변경 표시 검사: 두 상태 × 두 크기 = 4장, 실제 콘텐츠로 새 소식·다시 보기 권장이 보이는 값', () => {
  const flows = updateFlows();
  assert.deepEqual(flows.map((f) => [f.slug, f.path]), [['updates-news', '/'], ['updates-review', '/learn/1-1']]);
  assert.equal(new Set(SIZES.flatMap((s) => flows.map((f) => shotName(s.name, f.slug)))).size, 4);
  const lessons = ['1', '2', '3'].flatMap((m) =>
    readdirSync(new URL(`../content/lessons/${m}/`, import.meta.url))
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(read(`content/lessons/${m}/${f}`))),
  );
  const { storage } = flows[0];
  assert.equal(storage['ait:started-at'], UPDATES_STARTED_AT);
  const want = expectedNewsIds(lessons, storage['ait:progress'], storage['ait:started-at']);
  assert.deepEqual(want, ['3-3', '3-4', '3-5']);
  // 화면 검사의 기대값과 lib 판정이 같아요.
  assert.deepEqual(homeNews(lessons, storage['ait:progress'], storage['ait:started-at']).map((n) => n.lessonId).sort(), want);
  const l11 = lessons.find((l) => l.id === '1-1');
  const p = storage['ait:progress']['1-1'];
  assert.equal(lessonNotice(l11.updates, p.seenAt, !!p.doneAt).kind, 'review');
  const run = read('scripts/screens/run.mjs');
  assert.match(run, /await checkUpdateFlows\(browser, base, size, updateShots\)/);
  assert.match(run, /updateShots\.length !== updateWant/);
});

test('홈 진도 검사: 다섯 상태(로컬 기록·계정 기록·설정만·설정 없음·저장소 막힘)와 기대 값', () => {
  const flows = homeFlows(4);
  assert.deepEqual(flows.map((f) => f.slug), ['home-local', 'home-account', 'home-fresh', 'home-new', 'home-blocked']);
  assert.equal(new Set(SIZES.flatMap((s) => flows.map((f) => shotName(s.name, f.slug)))).size, 10);
  assert.deepEqual(flows[0].expect, { action: 'continue', href: '/learn/1-2', module1: '2/4' });
  assert.deepEqual(flows[1].expect, flows[0].expect, '계정 기록도 같은 결과');
  assert.deepEqual(flows[1].account.progress, flows[0].storage['ait:progress']);
  assert.equal(flows[2].expect.href, '/learn/1-1');
  assert.equal(flows[4].blockStorage, true);
  for (const f of flows.slice(3)) assert.deepEqual(f.expect, { action: 'start', href: '/start' });
  assert.equal(homeMatches({ action: 'continue', href: '/learn/1-2', module1: '2/4' }, flows[0].expect), true);
  assert.equal(homeMatches({ action: 'continue', href: '/learn/1-1', module1: '2/4' }, flows[0].expect), false);
  assert.equal(homeMatches({ action: 'continue', href: '/learn/1-2', module1: '1/4' }, flows[0].expect), false);
  assert.equal(homeMatches({ action: 'start', href: '/start', module1: null }, flows[3].expect), true);
  assert.equal(homeMatches({ action: 'start', href: '/start', module1: '0/4' }, flows[3].expect), false);
  assert.equal(homeMatches(null, flows[3].expect), false);
});

test("의견 진입점 검사: 화면 틀별 대표 경로, 모바일은 하단 탭 화면만 'tabs', 캡처 장수 계약과 따로", () => {
  assert.deepEqual(
    FEEDBACK_ENTRY_PAGES.map((p) => [p.path, p.frame]),
    [
      ['/', 'PageFrame'],
      ['/learn/1-3', 'PageFrame'],
      ['/login', 'AccountShell'],
      ['/privacy', 'LegalDocView'],
      ['/start', 'start'],
    ],
  );
  for (const p of FEEDBACK_ENTRY_PAGES) {
    assert.equal(expectedFeedbackEntry('desktop', p), 'header');
    assert.equal(expectedFeedbackEntry('mobile', p), p.frame === 'PageFrame' ? 'tabs' : 'header-mobile');
  }
  assert.equal(feedbackEntryOk(['tabs'], 'tabs'), true);
  assert.equal(feedbackEntryOk(['tabs', 'header-mobile'], 'tabs'), false, '둘 보이면 실패');
  assert.equal(feedbackEntryOk([], 'tabs'), false, '없으면 실패');
  assert.equal(feedbackEntryOk(['header'], 'tabs'), false);
  // 캡처는 PAGES 장수(12장)와 따로, 이름이 겹치지 않음
  const shots = SIZES.flatMap((s) => feedbackShots(s.name).map((x) => shotName(s.name, x.slug)));
  assert.equal(shots.length, 5);
  assert.equal(new Set(shots).size, 5);
  const pageShots = new Set(SIZES.flatMap((s) => PAGES.map((p) => shotName(s.name, p.slug))));
  assert.ok(shots.every((n) => !pageShots.has(n)));
  assert.deepEqual(feedbackShots('mobile').map((s) => s.entry), ['tabs', 'header-mobile', 'lesson']);
  assert.deepEqual(feedbackShots('desktop').map((s) => s.entry), ['header', 'lesson']);
  // 흐름: 공유 쿼리가 저장값과 다름
  assert.notEqual(FEEDBACK_FLOW.saved.level, FEEDBACK_FLOW.expect.level);
  assert.match(FEEDBACK_FLOW.path, /level=advanced&ai=claude:pro/);
});

test('위쪽 바 캡처: 네 상태 × 두 크기 = 8장(header-*.png), 다른 캡처와 이름이 겹치지 않는다', () => {
  assert.deepEqual(HEADER_STATES.map((s) => s.slug), ['guest', 'user', 'admin', 'two-ais']);
  const names = SIZES.flatMap((s) => HEADER_STATES.map((h) => headerShotName(s.name, h.slug)));
  assert.equal(names.length, 8);
  assert.equal(new Set(names).size, 8);
  assert.ok(names.every((n) => /^header-(desktop|mobile)-[a-z0-9-]+\.png$/.test(n)));
  assert.ok(names.includes('header-mobile-guest.png'));
  const others = new Set(
    SIZES.flatMap((s) => [...PAGES.map((p) => p.slug), ...feedbackShots(s.name).map((x) => x.slug)].map((slug) => shotName(s.name, slug))),
  );
  assert.ok(names.every((n) => !others.has(n)));
  // 하단 탭 있는 레슨(캡처)과 하단 탭 없는 화면(의견 아이콘까지 있는 머리) 둘 다 검사
  assert.equal(HEADER_PATHS[0], '/learn/1-3');
  assert.ok(!HEADER_PATHS[0].includes('?'), "쿼리 없이 열어 저장한 '내 AI'가 보여요");
  assert.ok(HEADER_PATHS.includes('/privacy'));
});

test('위쪽 바 가짜 응답: 지어낸 이름·아이디, 관리자만 admin:true, 두 AI는 ChatGPT Plus·Claude 무료', () => {
  const [guest, user, admin, two] = HEADER_STATES;
  assert.equal(guest.me, null);
  assert.equal(two.me, null);
  assert.equal(user.me.user.displayName, '가나다라마바사아자차');
  assert.equal(user.me.admin, false);
  assert.equal(admin.me.admin, true);
  for (const s of [user, admin]) {
    assert.match(s.me.user.loginId, /sample/, '지어낸 예시 아이디');
    assert.match(s.me.user.displayName, /^[가-힣]+$/);
    assert.equal(isLoggedOutMe(200, s.me), false);
    assert.equal(s.expect.account, 'user');
  }
  assert.deepEqual(HEADER_STATES.map((s) => s.expect.admin), [false, false, true, false]);
  assert.deepEqual(two.storage['ait:profile'].ais, [
    { ai: 'chatgpt', plan: 'plus' },
    { ai: 'claude', plan: 'free' },
  ]);
  const providers = JSON.parse(read('content/providers.json'));
  for (const { ai, plan } of two.storage['ait:profile'].ais) {
    const p = providers.find((x) => x.ai === ai);
    assert.ok(p?.plans.some((x) => x.id === plan), `${ai} 요금제 ${plan}이 providers.json에 있어요`);
  }
  assert.deepEqual(two.expect.ais, ['ChatGPT', 'Claude']);
});

test('위쪽 바 넘침 판정: scrollWidth ≤ clientWidth, 항목은 화면 안, 못 재면 실패', () => {
  const fit = [{ sel: 'header.mast .me', scrollWidth: 300, clientWidth: 300 }];
  const inside = [
    { cls: 'brand', left: 18, right: 120 },
    { cls: 'who-icon', left: 335, right: 379 },
  ];
  assert.deepEqual(headerOverflowProblems(fit, inside, 390), []);
  assert.equal(headerOverflowProblems([{ sel: '.me', scrollWidth: 301, clientWidth: 300 }], inside, 390).length, 1);
  assert.equal(headerOverflowProblems(fit, [...inside, { cls: 'admin-link', left: 380, right: 424 }], 390).length, 1);
  assert.equal(headerOverflowProblems(fit, [{ cls: 'brand', left: -2, right: 100 }], 390).length, 1);
  assert.ok(headerOverflowProblems([], inside, 390).length > 0);
  assert.ok(headerOverflowProblems(fit, [], 390).length > 0);
  assert.ok(headerOverflowProblems([{ sel: '.me', scrollWidth: NaN, clientWidth: NaN }], inside, 390).length > 0);
  assert.deepEqual(HEADER_BOXES, ['header.mast', 'header.mast .mast-in', 'header.mast .me']);
  for (const sel of ['a.who-icon', 'a.admin-link', '[data-feedback-entry]', '.brand']) assert.ok(HEADER_ITEMS.includes(sel));
  // 데스크톱 위쪽 바의 '내 AI' 알약·'바꾸기'도 화면 안이어야 해요(모바일에서는 숨겨 폭 0이라 넘침에 안 걸려요).
  for (const sel of ['button.pill', 'button.change']) assert.ok(HEADER_ITEMS.includes(sel));
});

test("run.mjs: 위쪽 바 '내 AI' 알약·'바꾸기'는 데스크톱(1024px 이상)에 보이고 모바일에 안 보이는지, 데스크톱에서 알약으로 같은 시트가 열리는지 본다", () => {
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /async function checkHeaderAiPill\(page, label\)/);
  assert.match(src, /const desktop = \(page\.viewportSize\(\)\?\.width \?\? 0\) >= 1024;/);
  assert.match(src, /header\.mast button\.pill:visible/);
  assert.match(src, /header\.mast button\.change:visible/);
  // 위쪽 바 상태 검사(두 크기·모든 상태), 시작 흐름, 내 AI 시트 흐름에서 불러요.
  assert.ok((src.match(/await checkHeaderAiPill\(page, label\);/g) ?? []).length >= 3);
  assert.match(src, /await pill\.click\(\);[\s\S]*?\[role="dialog"\]#my-ai-sheet'\)\.count\(\)/);
  assert.doesNotMatch(src, /위쪽 바에 '내 AI' 알약·'바꾸기' 없음/);
});

test('run.mjs: 위쪽 바 상태 검사 연결, 장수가 8장이 아니거나 넘치면 실패로 센다', () => {
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /await checkHeaderStates\(browser, base, size, headerShots\)/);
  assert.match(src, /headerShots\.length !== headerWant/);
  assert.match(src, /SIZES\.length \* HEADER_STATES\.length/);
  assert.match(src, /check\(\s*problems\.length === 0/);
  assert.match(src, /headerOverflowProblems\(containers, items, size\.width\)/);
  assert.match(src, /page\.route\([\s\S]*ME_PATH[\s\S]*JSON\.stringify\(me\)/);
  // 실패가 하나라도 있으면 종료 코드 1
  assert.match(src, /if \(failures\.length > 0\) \{[\s\S]*process\.exitCode = 1/);
  assert.match(src, /위쪽 바 8장\(header-/);
});

// ---------- 도식 칸 설명(detail) 클릭 검사 ----------
const lessonJson = (id) => JSON.parse(read(`content/lessons/${id.split('-')[0]}/${id}.json`));

test('도식 칸 설명 클릭 검사: 실제 레슨 1-3(PAGES에 있는 진짜 페이지)에서 화면 순서 첫·둘째 detail 칸을 눌러요', () => {
  assert.equal(DIAGRAM_DETAIL.path, `/learn/${DIAGRAM_DETAIL.lesson}`);
  assert.ok(PAGES.some((p) => p.path.split('?')[0] === DIAGRAM_DETAIL.path && !p.v3Guide), '하이드레이션되는 진짜 레슨 페이지(정적 픽스처 아님)');
  const plan = diagramDetailPlan(lessonJson(DIAGRAM_DETAIL.lesson));
  assert.ok(plan, '1-3 도식에 detail 칸 2개 이상');
  assert.deepEqual(plan.items.map((it) => it.label), ['내 폰·컴퓨터', '요청', '서버', '응답'], 'flow는 col 순서');
  assert.equal(plan.first.label, '내 폰·컴퓨터');
  assert.equal(plan.second.label, '요청');
  assert.ok(plan.items.every((it) => it.detail.length > 0));
});

test('diagramDetailPlan: 화면 순서(col)로 고르고, 도식이 없거나 detail 칸이 2개 미만이면 null', () => {
  const nodes = [
    { icon: 'a', label: '셋째', col: 2, detail: 'C' },
    { icon: 'b', label: '첫째', col: 0, detail: 'A' },
    { icon: 'c', label: '둘째', col: 1 },
  ];
  const lesson = (ns, kind = 'flow') => ({ sections: [{ heading: 'x' }, { diagram: { kind, caption: 'c', nodes: ns } }] });
  const plan = diagramDetailPlan(lesson(nodes));
  assert.deepEqual(plan.items.map((it) => [it.key, it.label]), [[1, '첫째'], [0, '셋째']]);
  assert.equal(plan.first.label, '첫째');
  assert.equal(diagramDetailPlan(lesson(nodes.slice(0, 1))), null);
  assert.equal(diagramDetailPlan({ sections: [{ heading: 'x' }] }), null);
  assert.equal(diagramDetailPlan(null), null);
});

test('detailExpandedOk: 하나만 열림(열린 칸 이름이 같아야), null이면 모두 닫힘, 버튼이 없으면 실패', () => {
  const b = (open) => ['가', '나', '다'].map((label) => ({ label, expanded: String(label === open) }));
  assert.equal(detailExpandedOk(b('가'), '가'), true);
  assert.equal(detailExpandedOk(b('나'), '가'), false, '다른 칸이 열림');
  assert.equal(detailExpandedOk(b(null), null), true);
  assert.equal(detailExpandedOk(b('가'), null), false);
  assert.equal(detailExpandedOk([{ label: '가', expanded: 'true' }, { label: '나', expanded: 'true' }], '가'), false, '둘이 열리면 실패');
  assert.equal(detailExpandedOk([{ label: '가', expanded: true }], '가'), true, '불리언도 받아요');
  assert.equal(detailExpandedOk([], null), false);
  assert.equal(detailExpandedOk(undefined, null), false);
});

test('detailButtonsMatch·detailPanelShows: 버튼 순서는 화면 순서와 같고, 설명 칸은 이름과 detail을 담는다(공백 차이 무시)', () => {
  const plan = diagramDetailPlan(lessonJson('1-3'));
  assert.equal(detailButtonsMatch(['내 폰·컴퓨터', '요청', '서버', '응답'], plan), true);
  assert.equal(detailButtonsMatch(['요청', '내 폰·컴퓨터', '서버', '응답'], plan), false);
  assert.equal(detailButtonsMatch(['내 폰·컴퓨터', '요청'], plan), false);
  assert.equal(detailButtonsMatch(null, plan), false);
  assert.equal(detailButtonsMatch([], null), false);
  const it = plan.first;
  assert.equal(detailPanelShows(`${it.label}\n  ${it.detail}`, it), true);
  assert.equal(detailPanelShows(it.detail, it), false, '이름 없음');
  assert.equal(detailPanelShows(`${it.label} ${plan.second.detail}`, it), false, '다른 칸 설명');
  assert.equal(detailPanelShows('', it), false);
  assert.equal(detailPanelShows('아무 글', undefined), false);
});

test('도식 칸 설명 캡처: 크기마다 한 장(desktop-/mobile-diagram-detail.png), PAGES·다른 캡처와 이름이 겹치지 않고 PAGES 30장은 그대로', () => {
  const names = SIZES.flatMap((s) => diagramDetailShots().map((x) => shotName(s.name, x.slug)));
  assert.deepEqual(names, ['desktop-diagram-detail.png', 'mobile-diagram-detail.png']);
  const others = new Set(
    SIZES.flatMap((s) => [...PAGES.map((p) => p.slug), ...feedbackShots(s.name).map((x) => x.slug)].map((slug) => shotName(s.name, slug))),
  );
  assert.ok(names.every((n) => !others.has(n)));
  assert.ok(!PAGES.some((p) => p.slug === DIAGRAM_DETAIL.slug), 'PAGES에 넣지 않아요');
  assert.equal(SIZES.length * PAGES.length, 30);
});

test('run.mjs: 도식 칸 설명 검사 연결(펼침·하나만 열림·다시 누르면 닫힘·가로 넘침), 장수가 다르면 실패로 센다', () => {
  const src = read('scripts/screens/run.mjs');
  const fn = src.slice(src.indexOf('async function checkDiagramDetail('), src.indexOf("// 본문 글자 버튼(entry 'inline'"));
  assert.ok(fn.length > 0);
  for (const name of ['diagramDetailPlan', 'detailButtonsMatch', 'detailExpandedOk', 'detailPanelShows', 'noHorizontalScroll', 'diagramDetailShots']) {
    assert.ok(fn.includes(name), `checkDiagramDetail이 ${name}을 써요`);
  }
  assert.match(fn, /detailExpandedOk\(first, null\)/, '처음에는 모두 닫힘');
  assert.match(fn, /detailExpandedOk\(s1, plan\.first\.label\)/, '첫 칸 열림');
  assert.match(fn, /detailExpandedOk\(s2, plan\.second\.label\)/, '다른 칸을 누르면 그 칸만');
  assert.match(fn, /detailExpandedOk\(s3, null\)/, '같은 칸을 다시 누르면 닫힘');
  assert.match(fn, /newPassContext\(browser/);
  assert.ok(!fn.includes('swapInV3Guide'), '정적 픽스처를 쓰지 않아요');
  assert.match(src, /if \(on\.diagramDetail\) await checkDiagramDetail\(browser, base, size, detailShots\)/);
  assert.match(src, /if \(detailShots\.length !== want\.diagramDetail\) fail\(/);
});

