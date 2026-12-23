// 두 크기 화면 테스트: 빌드된 앱을 next start로 띄우고 chromium으로 찍고 검사해요.
// 사용: npm run build && npm run screens   (CI screens 잡도 같은 순서)
// 결과: SCREENS_DIR(기본 .screens)에 desktop-*.png·mobile-*.png 30장(용어·내 진도·AI 둘 고른 레슨·안내 도식 레슨 5-3·5-7·5-8·레슨 본문 v3 8-1·새 블록 픽스처 lesson-v3-guide 포함) + 시트 2장 + 수준 진단 2장 + 홈 진도 10장(home-*) + 내용 변경 표시 4장(updates-*)
//       + 의견 시트 5장(feedback-*: 데스크톱 상단 바·레슨 버튼, 모바일 하단 메뉴·상단 바 모바일 버튼·레슨 버튼)
//       + 404·오류 화면 4장(*-not-found·*-error: 본문 '의견 보내기' 검사 뒤).
//       + 도식 칸 설명 펼침 2장(desktop-/mobile-diagram-detail.png: 실제 레슨 1-3에서 칸을 눌러 펼침·하나만 열림·다시 누르면 닫힘·가로 넘침 검사 뒤).
// 본문 '의견 보내기'(inline) 검사는 서버 세 개로 해요: 기본 서버(/about·404), DATABASE_URL을 빈 값으로 띄운 두 번째 서버
// (/login = 저장 준비 중), 별도 프로젝트 scripts/screens/error-fixture를 빌드해 띄운 세 번째 서버(/boom = app/error,
// /layout-boom = app/global-error). 두·세 번째 서버는 spawn env로 최소 값만 넘기고(isolatedServerEnv), 끝나면 셋 다 꺼요.
//       + 위쪽 바 8장(header-<크기>-<상태>.png: 비로그인·로그인 일반·로그인 관리자·'내 AI' 두 개 × 두 크기, 넘침 검사 포함).
//       위쪽 바에는 '내 AI' 알약·'바꾸기'가 없어요 — 고른 AI는 레슨 실습 칸 위 한 줄('지금 ○○ 기준이에요 · 바꾸기'), 둘 이상이면 AI 고르기 탭으로 확인해요.
// 위 장수는 전체(full) 검사 기준이에요. 첫 줄에 범위('[screens] 범위: full|scoped|none — 이유')를 찍고(scope.mjs),
// scoped면 바뀐 화면의 묶음만, none이면 서버 없이 끝내요(종료 코드 0). 기대 장수는 expectedShotCounts로 계산해요.
// 검사가 하나라도 어긋나면 종료 코드 1.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { guideV3Html } from './v3-guide-fixture.mjs';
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
  boxInViewport,
  FEEDBACK_ENTRY_PAGES,
  bottomTabsProblems,
  FEEDBACK_FLOW,
  INLINE_FEEDBACK_PAGES,
  errorBoundaryOk,
  isolatedServerEnv,
  lessonWorkers,
  HEADER_BOXES,
  HEADER_ITEMS,
  HEADER_PATHS,
  HEADER_STATES,
  headerOverflowProblems,
  headerShotName,
  expectedFeedbackEntry,
  feedbackEntryOk,
  feedbackShots,
  DIAGRAM_DETAIL,
  detailButtonsMatch,
  detailExpandedOk,
  detailPanelShows,
  diagramDetailPlan,
  diagramDetailShots,
  homeFlows,
  expectedNewsIds,
  updateFlows,
  changesNewestFirst,
  homeMatches,
  sheetPlacement,
  documentWidth,
  expectedDirection,
  expectedPracticeBlocks,
  levelSignals,
  hasHorizontalScroll,
  isLoggedOutMe,
  isLoginRedirect,
  layoutDirection,
  levelPath,
  normalizeText,
  screensDatabaseUrl,
  shotName,
} from './checks.mjs';
import {
  A11Y_EXTRA_PAGES,
  BUDGET,
  FOCUS_TABS,
  collectA11y,
  contrastFailures,
  focusState,
  focusVisible,
  headingProblems,
  kb,
} from './a11y.mjs';
import { expectedShotCounts, resolveScope, scopeLine, selectChecks } from './scope.mjs';
import { gzipSync } from 'node:zlib';
import { STATUS_TEXT } from '../../lib/status-text.ts';
import { ENTRY_GATE_ATTR, ENTRY_PASS_KEY } from '../../lib/entry-gate.ts';

const ROOT = process.cwd();
// --quality: 접근성·성능 점검만 돌려요(개발 중 빠르게 보기). CI는 플래그 없이 전부 돌려요.
const QUALITY_ONLY = process.argv.includes('--quality');
const OUT = resolve(ROOT, process.env.SCREENS_DIR || '.screens');
const WAIT_MS = 15000;
// 돌릴 검사(scope.mjs selectChecks 결과). main 시작에서 범위대로 정해요 — 기본은 전체.
let SELECTION = selectChecks({ mode: 'full' });

const failures = [];
const ok = (msg) => console.log(`  ✓ ${msg}`);
const fail = (msg) => {
  failures.push(msg);
  console.log(`  ✗ ${msg}`);
};
const check = (cond, msg) => (cond ? ok(msg) : fail(msg));

/**
 * 첫 진입 게이트(lib/entry-gate.ts)를 건너뛰는 컨텍스트: 페이지마다 문서 스크립트보다 먼저 sessionStorage에 'guest' 기억을 넣어요.
 * 기존 비로그인·가짜 로그인 검사는 모두 이 헬퍼로 열어요(EntryGate가 /api/auth/me를 더 부르지 않아 요청 수도 그대로예요).
 * 게이트 자체는 checkEntryGate·checkSaveUnavailableGuest가 기억 없는 browser.newContext로 따로 확인해요.
 */
async function newPassContext(browser, opts) {
  const context = await browser.newContext(opts);
  await context.addInitScript((key) => {
    try {
      window.sessionStorage.setItem(key, 'guest');
    } catch {
      /* 막혀 있으면 게이트 검사에서 드러나요 */
    }
  }, ENTRY_PASS_KEY);
  return context;
}

function readLesson(id) {
  const [mod] = id.split('-');
  return JSON.parse(readFileSync(join(ROOT, 'content/lessons', mod, `${id}.json`), 'utf8'));
}

function freePort() {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });
}

function startServer(port) {
  const bin = join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
  const child = spawn(process.execPath, [bin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: ROOT,
    // 계정 화면은 DATABASE_URL이 없으면 '저장 기능 준비 중' 안내로 바뀌어요(lib/save-availability.ts).
    // 입력 폼 상태를 찍으려고 연결되지 않는 자리 표시 주소를 넘겨요 — 화면 검사는 세션 쿠키를 쓰지 않아 DB에 닿지 않아요.
    env: { ...process.env, DATABASE_URL: screensDatabaseUrl(process.env) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child.stdout.on('data', (d) => process.stdout.write(`[next] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[next] ${d}`));
  return child;
}

function stopServer(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    // detached로 띄웠으니 프로세스 그룹째 끝내요(next가 띄운 자식까지).
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
    else child.kill('SIGTERM');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* 이미 끝남 */
    }
  }
}

const NEXT_BIN = join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
// 오류 화면 검사용 별도 Next 프로젝트(배포 안 함). 루트 app/ 아래에는 테스트용 경로를 만들지 않아요.
const ERROR_FIXTURE = join('scripts', 'screens', 'error-fixture');
const PRERENDER_ERROR = /Error occurred prerendering|Export encountered errors|Build error occurred/;

/**
 * 두 번째(저장 준비 중)·세 번째(오류 fixture) 서버. 셸에서 환경변수를 붙이지 않고 spawn의 env로 최소 값만 넘겨요
 * (isolatedServerEnv — process.env를 펼치지 않음, DATABASE_URL은 빈 문자열).
 */
function startIsolatedServer(port, dir, tag) {
  const args = [NEXT_BIN, 'start', ...(dir ? [dir] : []), '-p', String(port), '-H', '127.0.0.1'];
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: isolatedServerEnv(process.env),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child.stdout.on('data', (d) => process.stdout.write(`[${tag}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${tag}] ${d}`));
  return child;
}

/** 오류 fixture를 빌드해요(최소 env). 끝난 코드와 출력(사전 렌더링 오류 확인용)을 돌려줘요. */
function buildErrorFixture() {
  return new Promise((res) => {
    const child = spawn(process.execPath, [NEXT_BIN, 'build', ERROR_FIXTURE], {
      cwd: ROOT,
      env: isolatedServerEnv(process.env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const log = (d) => {
      out += d;
      process.stdout.write(`[fixture build] ${d}`);
    };
    child.stdout.on('data', log);
    child.stderr.on('data', log);
    child.on('error', (err) => res({ code: -1, out: out + String(err) }));
    child.on('exit', (code) => res({ code, out }));
  });
}

/** 서버를 끄고 정말 끝났는지 기다려요(안 끝나면 SIGKILL). 끝났으면 true. */
async function stopServerAndWait(child, timeoutMs = 10000) {
  if (!child) return true;
  const done = () => child.exitCode !== null || child.signalCode !== null;
  if (done()) return true;
  const exited = new Promise((r) => child.once('exit', () => r(true)));
  const timeout = (ms) => new Promise((r) => setTimeout(() => r(false), ms));
  stopServer(child);
  if (await Promise.race([exited, timeout(timeoutMs)])) return true;
  try {
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    /* 이미 끝남 */
  }
  return Promise.race([exited, timeout(3000)]);
}

async function waitReady(base, child, timeoutMs = 60000, path = '/') {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`next start가 종료됐어요(코드 ${child.exitCode})`);
    try {
      const r = await fetch(base + path);
      if (r.ok) return;
    } catch {
      /* 아직 준비 안 됨 */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('next start가 준비되지 않았어요(시간 초과)');
}

// 창 폭은 window.innerWidth가 아니라 컨텍스트에 설정한 폭(390·1280)을 기준으로 해요.
// isMobile 창에서는 넘치는 내용에 맞춰 innerWidth도 커지기 때문이에요.
async function measureWidths(page, size) {
  const widths = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.body ? document.body.scrollWidth : 0,
  ]);
  const viewport = page.viewportSize()?.width ?? NaN;
  return { doc: documentWidth(widths), viewport: Math.min(viewport, size.width) };
}

async function noHorizontalScroll(page, size, label) {
  const { doc, viewport } = await measureWidths(page, size);
  check(!hasHorizontalScroll(doc, viewport), `${label}: 가로 스크롤 없음 (문서 ${doc}px, 화면 ${viewport}px)`);
}

// 넘침 판정 자체가 이 브라우저 설정에서 통하는지 시험 페이지로 먼저 확인해요.
async function probeOverflowCheck(page, size) {
  await page.setContent(OVERFLOW_PROBE.wide);
  const wide = await measureWidths(page, size);
  check(hasHorizontalScroll(wide.doc, wide.viewport), `${size.name} 시험: 넓은 칸(2000px)을 넘침으로 잡음 (문서 ${wide.doc}px, 화면 ${wide.viewport}px)`);
  await page.setContent(OVERFLOW_PROBE.fit);
  const fit = await measureWidths(page, size);
  check(!hasHorizontalScroll(fit.doc, fit.viewport), `${size.name} 시험: 맞는 칸은 넘침 아님 (문서 ${fit.doc}px, 화면 ${fit.viewport}px)`);
}

// 수준별 본문이 보이는지: 옛·새 형식은 그 수준 lede(p.lede)가, 형식 3은 그 수준 소제목·용어 풀이가 보이고
// 다른 수준에만 있는 글은 안 보여야 해요(checks.mjs levelSignals).
// 형식 3은 main 전체가 아니라 본문 요소만 봐요: 소제목은 `.lv3 .v3-sec` 제목, 용어 풀이는 `.lv3 .v3-terms`.
// main에는 모바일 용어사전(같은 풀이 문장이 들어 있음)도 있어 main 전체로 보면 수준과 상관없이 걸려요.
async function levelShows(page, signal) {
  const lede = signal?.lede === undefined ? null : normalizeText(signal.lede);
  const sections = signal?.sections ?? { show: [], hide: [] };
  const terms = signal?.terms ?? { show: [], hide: [] };
  const norm = (o) => ({ show: o.show.map(normalizeText), hide: o.hide.map(normalizeText) });
  try {
    await page.waitForFunction(
      ([l, sec, trm]) => {
        const flat = (el) => el.textContent.replace(/\s+/g, ' ').trim();
        const seen = (el) => el.offsetParent !== null;
        if (l !== null) return [...document.querySelectorAll('p.lede')].some((el) => flat(el) === l && seen(el));
        const root = document.querySelector('main .lv3');
        if (!root) return false;
        const titles = [...root.querySelectorAll('.v3-sec h2')].filter(seen).map(flat);
        const plains = [...root.querySelectorAll('.v3-terms li')].filter(seen).map(flat);
        const ok = (list, want) => want.show.every((w) => list.some((x) => x.includes(w))) && want.hide.every((w) => !list.some((x) => x.includes(w)));
        return ok(titles, sec) && ok(plains, trm);
      },
      [lede, norm(sections), norm(terms)],
      { timeout: WAIT_MS },
    );
    return true;
  } catch {
    return false;
  }
}

async function checkBottomTabs(page, size, label) {
  const vp = { width: Math.min(page.viewportSize()?.width ?? NaN, size.width), height: size.height };
  const cells = await page.$$eval('nav.tabs > .tab', (els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const svg = el.querySelector('svg');
      const s = svg ? svg.getBoundingClientRect() : null;
      return {
        box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        hasIcon: !!s && s.width > 0 && s.height > 0,
        label: (el.querySelector('.tab-label')?.textContent ?? '').trim(),
      };
    }),
  );
  const problems = bottomTabsProblems(cells, vp);
  check(problems.length === 0, `${label}: 하단 탭 4칸(아이콘+글자, 44px 이상) 화면 안 (${problems.join(', ') || cells.map((c) => c.label).join('·')})`);
}

async function checkHome(page, label, sizeName) {
  const n = await page.locator('section.modules > ol > li').count();
  check(n === 10, `${label}: 홈 모듈 항목 10개 (${n}개)`);
  const about = await page.locator('main a[href="/about"]').count();
  check(about === 1, `${label}: 소개 페이지 링크 (${about}개)`);
  // 시안 A: 장마다 레슨 3개 + '나머지 N개 레슨' 단추(접힘). 1장 단추를 키보드(Enter)로 펼쳐 전부 보이고 '접기'가 되는지 봐요.
  // 390은 1장을 펼친 채로 찍고(펼친 장 하나 포함), 1280은 다시 접어 처음 모습으로 찍어요.
  const rows = await page.locator('section.home-modules .ml-list').evaluateAll((els) => els.map((e) => e.querySelectorAll('li').length));
  check(rows.length > 0 && rows.every((r) => r <= 3), `${label}: 장마다 레슨 3개까지 보임 (${rows.join(',')})`);
  const total1 = readdirSync(join(ROOT, 'content/lessons', '1')).filter((f) => f.endsWith('.json')).length;
  const btn = page.locator('button.ml-more[aria-controls="home-lessons-1"]');
  if (total1 <= 3) return;
  check((await btn.getAttribute('aria-expanded')) === 'false', `${label}: 1장 '나머지' 단추 aria-expanded=false`);
  await btn.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('button.ml-more[aria-controls="home-lessons-1"]')?.getAttribute('aria-expanded') === 'true', null, { timeout: WAIT_MS }).catch(() => {});
  const open = await page.locator('#home-lessons-1 li').count();
  check((await btn.getAttribute('aria-expanded')) === 'true' && open === total1, `${label}: 1장 펼치면 레슨 ${total1}개 (${open}개)`);
  check(((await btn.textContent()) ?? '').includes('접기'), `${label}: 펼친 뒤 단추 '접기'`);
  if (sizeName !== 'mobile') {
    await btn.click();
    const closed = await page.locator('#home-lessons-1 li').count();
    check((await btn.getAttribute('aria-expanded')) === 'false' && closed === 3, `${label}: 다시 접으면 3개 (${closed}개)`);
  }
}

async function checkAbout(page, label) {
  // 앞 페이지(설문)에서 저장한 설정이 남아 있을 수 있어 '시작하기'·'이어서 하기' 둘 다 받아요.
  const start = await page.locator('main a.btn[data-home-action]').count();
  const blocks = await page.locator('main.about section.block').count();
  check(start === 1, `${label}: 소개 페이지 '시작하기'·'이어서 하기' (${start}개)`);
  check(blocks === 6, `${label}: 소개 페이지 블록 6개 (${blocks}개)`);
}

// 용어: 용어 전체가 보이고, 장 거르기·글자 검색이 브라우저에서 목록을 줄여요(서버 호출 없음). 확인 뒤 처음 상태로 돌려요.
// 모바일은 하단 탭 '용어'가 지금 탭이에요.
async function checkGlossary(page, label, sizeName) {
  const total = JSON.parse(readFileSync(join(ROOT, 'content/glossary.json'), 'utf8')).length;
  const items = () => page.locator('main .gl-item').count();
  check((await items()) === total, `${label}: 용어 ${total}개 모두 보임 (${await items()}개)`);
  const apiCalls = [];
  const onReq = (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) apiCalls.push(r.url());
  };
  page.on('request', onReq);
  await page.selectOption('#gl-module', '1');
  const ch1 = await items();
  check(ch1 > 0 && ch1 < total, `${label}: 1장 거르기 (${ch1}개)`);
  await page.fill('#gl-q', '브라우저');
  const q = await page.locator('main .gl-item[data-term="browser"]').count();
  check(q === 1 && (await items()) <= ch1, `${label}: '브라우저' 검색 (${await items()}개)`);
  await page.fill('#gl-q', '');
  await page.selectOption('#gl-module', '0');
  check((await items()) === total, `${label}: 거르기를 풀면 다시 ${total}개`);
  page.off('request', onReq);
  check(apiCalls.length === 0, `${label}: 거르기·검색에 서버 호출 없음 (${apiCalls.length}건)`);
  if (sizeName === 'mobile') {
    const cur = await page.locator('nav.tabs a.tab[aria-current="page"]').getAttribute('href');
    check(cur === '/glossary', `${label}: 하단 탭 지금 탭 = 용어 (${cur})`);
  } else {
    await checkDesktopNav(page, label, '/glossary');
  }
}

// 내 진도: 비로그인(DB 없음)이면 로그인 안내 한 줄, '시작하기'·'이어서 하기' 중 하나, 장 10줄. 모바일은 '내 진도'가 지금 탭.
async function checkProgress(page, label, sizeName) {
  const note = await page.locator('main [data-progress-login]').count();
  check(note === 1, `${label}: 비로그인 안내 한 줄 (${note}개)`);
  const action = await page.locator('main a.btn[data-home-action]').count();
  check(action === 1, `${label}: '시작하기'·'이어서 하기' (${action}개)`);
  const rows = await page.locator('main .modules li').count();
  check(rows === 10, `${label}: 장 10줄 (${rows}줄)`);
  if (sizeName === 'mobile') {
    const cur = await page.locator('nav.tabs a.tab[aria-current="page"]').getAttribute('href');
    check(cur === '/progress', `${label}: 하단 탭 지금 탭 = 내 진도 (${cur})`);
  } else {
    await checkDesktopNav(page, label, '/progress');
  }
}

// 데스크톱(하단 탭 숨김): 위쪽 바 '용어'·'내 진도' 링크가 보이고, 지금 화면에 aria-current가 있어요.
async function checkDesktopNav(page, label, current) {
  const links = page.locator('header.mast nav.site-nav a:visible');
  const hrefs = await links.evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  check(hrefs.join(',') === '/glossary,/progress', `${label}: 위쪽 바 '용어'·'내 진도' 링크 보임 (${hrefs.join(',')})`);
  const cur = await page.locator('header.mast nav.site-nav a[aria-current="page"]').getAttribute('href');
  check(cur === current, `${label}: 위쪽 바 지금 화면 = ${current} (${cur})`);
}

async function checkStart(page, label) {
  const levels = await page.locator('input[name="level"]').count();
  const unsure = await page.locator('label.choice.unsure', { hasText: '잘 모르겠어요' }).count();
  const ais = await page.locator('input[name="ai"]').count();
  check(levels === 5 && unsure === 1, `${label}: 수준 선택지 4개 + '잘 모르겠어요' (${levels}개, 모르겠어요 ${unsure})`);
  check(ais === 4, `${label}: AI 선택지 4개 (${ais}개)`);
}

const PENDING = '확인 중';

// 설문 요금제 표시·독립 선택·완료 링크와, 이동한 레슨의 제목·안내·알약을 검사해요.
// 다른 페이지로 이동하므로 start 스크린샷을 찍은 뒤에 불러요.
// 설문 저장은 DB 없이 page.route로 /api/me/profile을 가짜로 돌려줘요: 로그인한 것처럼 GET 200(세션 티켓) → PUT 200.
const FAKE_TICKET = 'f'.repeat(64);
async function fakeLoggedInProfile(page) {
  const puts = [];
  await page.route((url) => url.pathname === '/api/me/profile', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const body = JSON.parse(req.postData() || '{}');
      puts.push(body);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ profile: body.profile, applied: true }) });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ profile: null, progressEpoch: 0, startedAt: null, loginId: 'sample01', sessionTicket: FAKE_TICKET }),
    });
  });
  return puts;
}

// 로그인 상태(가짜)의 진도: GET /api/me/progress는 주어진 진도, POST(seen·done)는 그대로 200으로 돌려줘요(DB 없음).
async function fakeAccountProgress(page, progress = {}) {
  const posts = [];
  await page.route((url) => url.pathname === '/api/me/progress', (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      posts.push(body);
      const now = new Date().toISOString();
      const entry = { seenAt: body.seen ? now : null, doneAt: body.done ? now : null };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ lessonId: body.lessonId, progress: entry }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ progress, progressEpoch: 0, startedAt: null }) });
  });
  return posts;
}

// 위쪽 바 '내 AI' 알약·'바꾸기': 데스크톱(1024px 이상)에는 하나씩 보이고, 모바일(1023px 이하)에서는 보이지 않아요(CSS로 숨김).
async function checkHeaderAiPill(page, label) {
  const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
  const want = desktop ? 1 : 0;
  const pills = await page.locator('header.mast button.pill:visible').count();
  const changes = await page.locator('header.mast button.change:visible').count();
  check(
    pills === want && changes === want,
    `${label}: 위쪽 바 '내 AI' 알약·'바꾸기' ${desktop ? '보임' : '안 보임'} (알약 ${pills}, 바꾸기 ${changes})`,
  );
}

async function checkStartFlow(page, base, label) {
  const puts = await fakeLoggedInProfile(page);
  await page.goto(base + '/start', { waitUntil: 'networkidle' });
  const pick = (sel) => page.locator(`label:has(${sel})`).first().click();
  await page.locator('input[name="level"][value="beginner"]').evaluate((el) => el.closest('label').click());
  await pick('input[name="ai"][value="chatgpt"]');
  await pick('input[name="ai"][value="gemini"]');
  const area = page.locator('fieldset', { has: page.locator('[role="radiogroup"]') }).first();
  const text = await area.innerText();
  check(!text.includes('TODO'), `${label}: 요금제 영역에 TODO 없음`);
  for (const ai of ['chatgpt', 'gemini']) {
    const n = await page.locator(`[data-plan-pending="${ai}"]`).count();
    const t = n === 1 ? await page.locator(`[data-plan-pending="${ai}"]`).innerText() : '';
    check(n === 1 && t.includes(PENDING), `${label}: ${ai} 줄에 확인 중 안내 한 번 (${n}개)`);
  }
  await pick('input[name="plan-chatgpt"][value="go"]');
  await pick('input[name="plan-gemini"][value="ai-pro"]');
  const checkedOf = (name, value) => page.locator(`input[name="${name}"][value="${value}"]`).isChecked();
  check((await checkedOf('plan-chatgpt', 'go')) && (await checkedOf('plan-gemini', 'ai-pro')), `${label}: ChatGPT Go와 Gemini Google AI Pro가 동시에 선택됨`);
  await pick('input[name="plan-gemini"][value="free"]');
  check((await checkedOf('plan-chatgpt', 'go')) && (await checkedOf('plan-gemini', 'free')), `${label}: Gemini를 무료로 바꿔도 ChatGPT Go 유지`);

  const link = page.locator('a.btn');
  let linked = true;
  try {
    await link.first().waitFor({ state: 'visible', timeout: WAIT_MS });
  } catch {
    linked = false;
  }
  check(linked, `${label}: 완료 링크(a.btn) 나타남`);
  if (!linked) return;
  await Promise.all([page.waitForURL(/\/learn\/1-1\?/, { timeout: WAIT_MS }), link.first().click()]);
  await page.unroute((url) => url.pathname === '/api/me/profile');
  const put = puts[0];
  check(
    puts.length === 1 && put.ticket === FAKE_TICKET && put.profile?.level === 'beginner' && put.profile?.ais?.length === 2,
    `${label}: 로그인 상태면 설문을 세션 티켓과 함께 PUT /api/me/profile로 저장 (${puts.length}번)`,
  );
  const url = new URL(page.url());
  const aiQ = url.searchParams.get('ai') ?? '';
  check(url.searchParams.get('level') === 'beginner' && aiQ.includes('chatgpt:go'), `${label}: 이동 주소 level=beginner, ai에 chatgpt:go (${url.search})`);

  // 이동한 레슨: ChatGPT(Go)·Gemini(무료) 블록
  const blockOf = (name) => page.locator('section.practice .pr-ai', { has: page.locator('h3', { hasText: name }) });
  const info = async (name) => {
    const b = blockOf(name).first();
    try {
      await b.waitFor({ state: 'visible', timeout: WAIT_MS });
    } catch {
      return null;
    }
    return b.evaluate((el) => {
      const h3 = el.querySelector('h3');
      const title = [...h3.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim();
      const notes = [...el.querySelectorAll('.pr-unverified')];
      return { title, count: notes.length, reasons: notes.length ? notes[0].getAttribute('data-unverified') : '' };
    });
  };
  const gpt = await info('ChatGPT');
  check(!!gpt && gpt.title.includes('Go') && !gpt.title.includes('TODO'), `${label}: ChatGPT 블록 제목에 Go, TODO 없음 (${gpt?.title})`);
  const gr = (gpt?.reasons ?? '').split(' ');
  // 개정한 1-1 실습 본문에는 TODO가 없어 'content'는 붙지 않고, Go 요금제 미확인('plan')만 한 번 붙어요.
  // 'content' 안내와 plan·content 중복 방지는 tests/practice-note.test.mjs가 입력을 명시해 확인해요.
  check(!!gpt && gpt.count === 1 && gr.length === 1 && gr[0] === 'plan', `${label}: ChatGPT 안내 한 번, data-unverified는 plan만 (${gpt?.count}, '${gpt?.reasons}')`);
  // AI 둘(ChatGPT·Gemini): 실습은 하나만, 처음엔 처음 고른 ChatGPT. Gemini는 탭을 눌러 봐요.
  const tabs = await page.locator('section.practice .pr-pick input[type="radio"]').count();
  const shown = await page.locator('section.practice .pr-ai').count();
  check(tabs === 2 && shown === 1, `${label}: 실습 칸 탭 2개 + 실습 1개 (${tabs}, ${shown})`);
  await page.locator('section.practice .pr-pick label', { hasText: 'Gemini' }).click();
  const gem = await info('Gemini');
  // Gemini 무료는 요금제가 확인됐고 1-1 실습 본문에 TODO가 없어 안내가 붙지 않아요.
  check(!!gem && gem.count === 0, `${label}: Gemini 무료 블록 안내 없음 (${gem?.count}, '${gem?.reasons}')`);
  await page.evaluate(() => localStorage.removeItem('ait:practice-ai'));
  // 위쪽 바 '내 AI' 알약·'바꾸기'는 데스크톱에만 보여요(실습 칸 위 한 줄·탭은 두 크기 모두).
  await checkHeaderAiPill(page, label);
}

// 로그인 전(profile GET 401)이면 설문 결과가 이 브라우저('ait:profile')에 저장되는지 확인해요.
// 401은 로그인 전이라는 정상 신호라 이 페이지의 콘솔은 검사하지 않고, 스크린샷 장수에도 넣지 않아요.
async function checkStartSavesToBrowser(context, base, label) {
  const page = await context.newPage();
  await page.route((url) => url.pathname === '/api/me/profile', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: '로그인이 필요해요.' }) }),
  );
  try {
    await page.goto(base + '/start', { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.removeItem('ait:profile'));
    await page.locator('input[name="level"][value="beginner0"]').evaluate((el) => el.closest('label').click());
    await page.locator('label:has(input[name="ai"][value="none"])').first().click();
    const link = page.locator('a.btn').first();
    await link.waitFor({ state: 'visible', timeout: WAIT_MS });
    await Promise.all([page.waitForURL(/\/learn\/1-1\?/, { timeout: WAIT_MS }), link.click()]);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ait:profile') || 'null'));
    check(
      !!saved && saved.level === 'beginner0' && saved.ais?.[0]?.ai === 'none' && typeof saved.updatedAt === 'string',
      `${label}: 로그인 전이면 설문을 브라우저(ait:profile)에 저장하고 1-1로 이동`,
    );
  } catch (err) {
    fail(`${label}: 로그인 전 설문 저장 확인 실패 (${err?.message ?? err})`);
  } finally {
    await page.close();
  }
}

// 수준 진단: '잘 모르겠어요' → 5문제(content/diagnosis.json) → 추천 수준 → 확정 → 설문 저장(로그인 전이면 ait:profile).
// 정답 3개·오답 2개로 풀어 추천이 '보통'(intermediate)인지 보고, 추천과 다른 '숙련자'로 확정해 그 값이 저장되는지 확인해요.
// 결과 칸까지 펼친 화면을 크기마다 한 장(start-diagnosis) 찍어요. 401 콘솔 줄 때문에 별도 페이지예요.
async function checkStartDiagnosis(context, base, size, shots) {
  const label = `${size.name} /start 수준 진단`;
  const qs = JSON.parse(readFileSync(join(ROOT, 'content/diagnosis.json'), 'utf8')).questions;
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err?.message ?? err)));
  await page.route((url) => url.pathname === '/api/me/profile', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: '로그인이 필요해요.' }) }),
  );
  try {
    await page.goto(base + '/start', { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.removeItem('ait:profile'));
    check((await page.locator('.dx').count()) === 0, `${label}: 처음에는 진단이 닫혀 있음`);
    await page.locator('input[name="level"][value="unsure"]').evaluate((el) => el.closest('label').click());
    await page.locator('.dx').waitFor({ state: 'visible', timeout: WAIT_MS });
    const n = await page.locator('.dx [data-dx-q]').count();
    check(n === 5, `${label}: 문제 5개 (${n}개)`);
    await page.locator('label:has(input[name="ai"][value="none"])').first().click();
    check((await page.locator('a.btn').count()) === 0, `${label}: 진단 확정 전에는 시작 링크 없음`);
    for (let i = 0; i < qs.length; i++) {
      const ci = i < 3 ? qs[i].answer : qs[i].answer === 0 ? 1 : 0;
      await page.locator(`.dx [data-dx-q="${i}"] button.qz-c`).nth(ci).click();
    }
    const result = page.locator('.dx-result');
    await result.waitFor({ state: 'visible', timeout: WAIT_MS });
    const rec = await result.getAttribute('data-dx-recommended');
    check(rec === 'intermediate', `${label}: 3개 맞히면 추천 '보통' (${rec})`);
    check((await result.innerText()).includes('5문제 중 3문제를 맞혔어요.'), `${label}: 맞힌 수 문구`);
    check(await page.locator('input[name="dx-level"][value="intermediate"]').isChecked(), `${label}: 추천 수준이 미리 골라져 있음`);
    await noHorizontalScroll(page, size, label);
    const file = join(OUT, `${size.name}-start-diagnosis.png`);
    await page.screenshot({ path: file, fullPage: true });
    shots.push(file);
    await page.locator('label:has(input[name="dx-level"][value="advanced"])').click();
    await page.locator('.dx-actions button.btn').click();
    await page.locator('.dx-ok').waitFor({ state: 'visible', timeout: WAIT_MS });
    const link = page.locator('a.btn').first();
    await link.waitFor({ state: 'visible', timeout: WAIT_MS });
    await Promise.all([page.waitForURL(/\/learn\/1-1\?/, { timeout: WAIT_MS }), link.click()]);
    check(new URL(page.url()).searchParams.get('level') === 'advanced', `${label}: 확정한 수준으로 이동 (${page.url()})`);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ait:profile') || 'null'));
    check(!!saved && saved.level === 'advanced', `${label}: 확정한 수준을 설문 저장 경로로 저장 (${saved?.level})`);
    check(errors.length === 0, `${label}: 페이지 예외 없음${errors.length ? ` (${errors[0]})` : ''}`);
  } catch (err) {
    fail(`${label}: 확인 실패 (${err?.message ?? err})`);
  } finally {
    await page.close();
  }
}

async function checkDiagram(page, label, sizeName) {
  const boxes = await page.locator('figure.dg-fig .dg-grid > .dg-col, figure.dg-fig .dg-grid > li > .dg-col').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top) };
    }),
  );
  const dir = layoutDirection(boxes);
  const want = expectedDirection(sizeName);
  check(dir === want, `${label}: 도식 ${want === 'horizontal' ? '가로' : '세로'} 배치 (판정 ${dir}, 칸 ${boxes.length}개)`);
}

// 안내 도식(screen, 5-3·5-7·5-8 — PAGES의 screenDiagram): 화면 틀의 칸 수 = 번호 설명 줄 수 = 레슨 데이터 칸 수, 번호가 1부터 차례로,
// 틀과 칸이 화면 폭 안에 있고 칸 안 이름표가 잘리거나 넘치지 않아요(390·1280 모두).
async function checkScreenDiagram(page, label, size, lessonId) {
  const want = readLesson(lessonId).sections.find((s) => s.diagram?.kind === 'screen').diagram.areas.map((a) => a.label);
  const got = await page.locator('figure.dg-fig .dg-screen').first().evaluate((el) => {
    const frame = el.querySelector('.scr');
    const r = frame.getBoundingClientRect();
    const areas = [...el.querySelectorAll('.scr-area')].map((a) => {
      const b = a.querySelector('b');
      const ar = a.getBoundingClientRect();
      return {
        mark: a.querySelector('.scr-num')?.textContent ?? '',
        label: b?.textContent ?? '',
        fits: b ? b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= ar.right + 1 : false,
        width: Math.round(ar.width),
      };
    });
    const items = [...el.querySelectorAll('.scr-list > li')].map((li) => ({
      mark: li.querySelector('.scr-num')?.textContent ?? '',
      label: li.querySelector('.scr-txt b')?.textContent ?? '',
    }));
    return { left: r.left, right: r.right, hidden: frame.getAttribute('aria-hidden'), areas, items };
  });
  const marks = got.areas.map((a) => a.mark);
  check(JSON.stringify(got.areas.map((a) => a.label)) === JSON.stringify(want), `${label}: 화면 틀 칸 ${want.join('·')} (${got.areas.map((a) => a.label).join('·')})`);
  check(JSON.stringify(got.items.map((i) => i.label)) === JSON.stringify(want), `${label}: 번호 설명 목록 ${got.items.length}줄이 칸과 같은 순서`);
  check(JSON.stringify(marks) === JSON.stringify(want.map((_, i) => String(i + 1))) && JSON.stringify(got.items.map((i) => i.mark)) === JSON.stringify(marks), `${label}: 번호 1~${want.length}가 틀과 목록에 같게 (${marks.join(',')})`);
  check(got.hidden === 'true', `${label}: 화면 틀은 그림이라 aria-hidden (${got.hidden})`);
  check(got.left >= 0 && got.right <= size.width, `${label}: 화면 틀이 화면 폭 안 (${Math.round(got.left)}~${Math.round(got.right)} / ${size.width})`);
  const bad = got.areas.filter((a) => !a.fits || a.width < 40);
  check(bad.length === 0, `${label}: 칸 안 이름표가 잘리지 않음${bad.length ? ` (${bad.map((a) => `${a.label} ${a.width}px`).join(', ')})` : ''}`);
}

// 레슨 본문 v3(PAGES의 v3Layout, 시안 docs/design/comp-lesson-v3.html): 제목 위 작은 라벨(.eyeline) 없음, 제목 바로 아래 메타 한 줄,
// 칸 이름표('이 레슨에서 알게 되는 것'·'왜 중요한가요') 없음, 도입 문단 첫 문장 굵게, 목차 링크 = 보이는 소제목(순서 그대로),
// 글자: 도입 17.5px(390은 17px)·본문 17px(390은 16px)·줄간격 1.7·keep-all, 두 칸 비교(있으면)는 화면 폭 안.
// 스크린샷을 찍은 뒤 목차 마지막 링크를 눌러 그 소제목이 상단 고정 머리 아래에 보이는지 확인해요.
async function checkLessonV3Layout(page, label, size) {
  const got = await page.evaluate(() => {
    const art = document.querySelector('article.lesson');
    const lv3 = art?.querySelector('.lv3');
    if (!art || !lv3) return null;
    const h1 = art.querySelector('h1');
    const meta = h1?.nextElementSibling;
    const lead = lv3.querySelector('.v3-lead');
    const body = lv3.querySelector('.v3-sec p');
    const px = (el, k) => (el ? parseFloat(getComputedStyle(el)[k]) : NaN);
    return {
      eyeline: Boolean(art.querySelector('.eyeline')),
      metaOk: meta?.classList.contains('v3-meta') ?? false,
      metaText: meta?.textContent ?? '',
      text: art.textContent ?? '',
      leadBold: lead?.firstElementChild?.tagName === 'STRONG',
      leadSize: px(lead, 'fontSize'),
      bodySize: px(body, 'fontSize'),
      lineHeight: px(body, 'lineHeight') / px(body, 'fontSize'),
      wordBreak: body ? getComputedStyle(body).wordBreak : '',
      toc: [...lv3.querySelectorAll('.v3-toc a')].map((a) => a.getAttribute('href')),
      heads: [...lv3.querySelectorAll('.v3-sec h2')].filter((h) => h.offsetParent !== null).map((h) => `#${h.id}`),
      pairs: [...lv3.querySelectorAll('.v3-pair')].map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right };
      }),
    };
  });
  if (!got) return void check(false, `${label}: 형식 3 본문(.lv3) 없음`);
  const mobile = size.width < 1024;
  check(!got.eyeline, `${label}: 제목 위 작은 라벨(레슨 번호·진도 점) 없음`);
  check(got.metaOk && /^\d+장 .+ · 읽는 데 \d+분 · 실습 (있음|없음)$/.test(got.metaText), `${label}: 제목 바로 아래 메타 한 줄 (${got.metaText})`);
  check(!got.text.includes('이 레슨에서 알게 되는 것') && !got.text.includes('왜 중요한가요'), `${label}: 칸 이름표('알게 되는 것'·'왜 중요한가요') 없음`);
  check(got.leadBold, `${label}: 도입 문단 첫 문장 굵게`);
  check(got.toc.length > 0 && JSON.stringify(got.toc) === JSON.stringify(got.heads), `${label}: 목차 링크 ${got.toc.length}개 = 소제목 ${got.heads.length}개`);
  const lead = mobile ? 17 : 17.5;
  const body = mobile ? 16 : 17;
  check(Math.abs(got.leadSize - lead) < 0.1, `${label}: 도입 문단 ${lead}px (${got.leadSize}px)`);
  check(Math.abs(got.bodySize - body) < 0.1, `${label}: 본문 ${body}px (${got.bodySize}px)`);
  check(Math.abs(got.lineHeight - 1.7) < 0.02 && got.wordBreak === 'keep-all', `${label}: 줄간격 1.7·keep-all (${got.lineHeight.toFixed(2)}, ${got.wordBreak})`);
  const outside = got.pairs.filter((p) => p.left < 0 || p.right > size.width);
  check(outside.length === 0, `${label}: 두 칸 비교 ${got.pairs.length}개가 화면 폭 안`);
}

// 새 블록 픽스처(PAGES의 v3Guide): 8-1 화면 본문(.lv3)을 숨기고 그 뒤에 픽스처 본문을 넣어요(React가 그린 칸은 지우지 않아요 —
// 지우면 이후 다시 그릴 때 오류가 날 수 있어서). 제목·메타 한 줄은 서버가 그린 정적 글자라 픽스처 것으로 바꿔요.
async function swapInV3Guide(page, label) {
  const html = guideV3Html('beginner0');
  const ok = await page.evaluate(({ title, meta, body }) => {
    const art = document.querySelector('article.lesson');
    const lv3 = art?.querySelector('.lv3');
    const h1 = art?.querySelector('h1');
    const metaEl = art?.querySelector('.v3-meta');
    if (!lv3 || !h1 || !metaEl) return false;
    h1.textContent = title;
    metaEl.outerHTML = meta;
    lv3.style.display = 'none';
    lv3.insertAdjacentHTML('afterend', `<div data-fixture="v3-guide">${body}</div>`);
    return true;
  }, html);
  check(ok, `${label}: 새 블록 픽스처를 본문 자리에 넣음`);
}

// 새 블록 픽스처 검사: 소제목 1개라 목차 없음, 체크·자주 하는 실수 칸 없음, 네 블록이 화면 폭 안(가로 넘침 없음),
// 장단점은 데스크톱 두 칸·390 한 칸(위아래), 따라 하기 작은 줄은 14px, 한쪽 색 띠(왼쪽 테두리) 없음.
async function checkLessonV3Guide(page, label, size) {
  const got = await page.evaluate(() => {
    const root = document.querySelector('[data-fixture="v3-guide"] .lv3');
    if (!root) return null;
    const pc = root.querySelector('.v3-pc-cols');
    const sub = root.querySelector('.v3-wt-sub');
    return {
      toc: Boolean(root.querySelector('.v3-toc')),
      mistakes: Boolean(root.querySelector('#mistakes-title')),
      quiz: Boolean(root.querySelector('#quiz-title')),
      blocks: ['.v3-pc', '.v3-wt', '.v3-cl', '.v3-secret'].map((sel) => {
        const el = root.querySelector(sel);
        if (!el) return { sel, missing: true };
        const r = el.getBoundingClientRect();
        return { sel, left: r.left, right: r.right, fits: el.scrollWidth <= el.clientWidth + 1 };
      }),
      pcCols: pc ? getComputedStyle(pc).gridTemplateColumns.split(' ').length : 0,
      subSize: sub ? parseFloat(getComputedStyle(sub).fontSize) : NaN,
      // 한쪽 색 띠 = 왼쪽 테두리만 있는 요소(체크 상자처럼 네 변 다 있는 테두리는 괜찮아요)
      leftBars: [...root.querySelectorAll('*')].filter((el) => {
        const cs = getComputedStyle(el);
        return parseFloat(cs.borderLeftWidth) > 0 && parseFloat(cs.borderRightWidth) === 0;
      }).length,
    };
  });
  if (!got) return void check(false, `${label}: 새 블록 픽스처 본문 없음`);
  check(!got.toc, `${label}: 소제목 1개라 목차 없음`);
  check(!got.mistakes && !got.quiz, `${label}: 체크·자주 하는 실수 칸 없음`);
  const bad = got.blocks.filter((b) => b.missing || !b.fits || b.left < 0 || b.right > size.width);
  check(bad.length === 0, `${label}: 장단점·따라 하기·준비물·시크릿 키 블록이 화면 폭 안${bad.length ? ` (${bad.map((b) => b.sel).join(', ')})` : ''}`);
  const cols = size.width < 768 ? 1 : 2;
  check(got.pcCols === cols, `${label}: 장단점 ${cols}칸 (${got.pcCols})`);
  check(Math.abs(got.subSize - 14) < 0.1, `${label}: 따라 하기 작은 줄 14px (${got.subSize}px)`);
  check(got.leftBars === 0, `${label}: 한쪽 색 띠(왼쪽 테두리만 있는 요소) 없음 (${got.leftBars})`);
}

async function checkLessonV3Toc(page, label) {
  const links = page.locator('.lv3 .v3-toc a');
  const href = await links.last().getAttribute('href');
  await links.last().click();
  let landed = true;
  try {
    await page.waitForFunction(
      (id) => {
        const h = document.getElementById(id);
        const mast = document.querySelector('header.mast');
        if (!h || !mast) return false;
        const top = h.getBoundingClientRect().top;
        return top >= mast.getBoundingClientRect().bottom - 1 && top < window.innerHeight / 2;
      },
      (href ?? '#').slice(1),
      { timeout: WAIT_MS },
    );
  } catch {
    landed = false;
  }
  check(landed, `${label}: 목차 마지막 링크(${href})를 누르면 그 소제목이 상단 머리 아래에 보임`);
  await page.evaluate(() => window.scrollTo(0, 0));
}

// AI 둘을 고른 레슨: 실습 칸 맨 위 탭(고른 AI 순서) + 실습 하나, 탭을 바꾸면 그 AI로, 새로고침해도 기억해요.
// 끝나면 기억한 값을 지워 다음 검사(처음 고른 AI 기대)에 영향을 주지 않아요.
async function checkPracticeTabs(page, label, names) {
  const tabLabels = page.locator('section.practice .pr-pick label');
  const blocks = page.locator('section.practice .pr-ai');
  const head = async () => normalizeText(await blocks.first().locator('h3').innerText());
  const got = (await tabLabels.allInnerTexts()).map(normalizeText);
  check(JSON.stringify(got) === JSON.stringify(names), `${label}: 실습 탭 ${names.join('·')} (${got.join('·')})`);
  check((await blocks.count()) === 1 && (await head()).startsWith(names[0]), `${label}: 실습 하나, 처음엔 ${names[0]} (${await head()})`);
  const prompts = await page.locator('section.practice .copy.prompt').count();
  check(prompts === 1, `${label}: 프롬프트 복사 상자 하나 (${prompts})`);
  const last = names[names.length - 1];
  await tabLabels.filter({ hasText: last }).click();
  let switched = true;
  try {
    await page.waitForFunction((n) => document.querySelector('section.practice .pr-ai h3')?.textContent?.startsWith(n), last, { timeout: WAIT_MS });
  } catch {
    switched = false;
  }
  check(switched && (await blocks.count()) === 1, `${label}: 탭 ${last}를 누르면 ${last} 실습 하나로 바뀜`);
  await page.reload({ waitUntil: 'networkidle' });
  let kept = true;
  try {
    await page.waitForFunction((n) => document.querySelector('section.practice .pr-ai h3')?.textContent?.startsWith(n), last, { timeout: WAIT_MS });
  } catch {
    kept = false;
  }
  const checked = await page.locator(`section.practice .pr-pick input:checked`).getAttribute('value').catch(() => null);
  check(kept && checked === last.toLowerCase(), `${label}: 새로고침해도 고른 탭(${last}) 기억 (${checked})`);
  await page.evaluate(() => localStorage.removeItem('ait:practice-ai'));
}

async function checkLesson13(page, base, label, sizeName) {
  const ledes = levelSignals(readLesson('1-3'));
  check(await levelShows(page, ledes.beginner), `${label}: beginner 본문 보임`);
  await checkDiagram(page, label, sizeName);
  for (const lv of LEVEL_KEYS) {
    await page.goto(base + levelPath('1-3', lv));
    check(await levelShows(page, ledes[lv]), `${label}: ?level=${lv} → ${lv} 본문(형식 3은 그 수준 소제목·용어 풀이) 보임`);
  }
}

async function checkLesson31(page, label, sizeName) {
  const ledes = levelSignals(readLesson('3-1'));
  check(await levelShows(page, ledes.advanced), `${label}: advanced explain[0] 보임`);
  const claude = page.locator('section.practice .pr-ai h3', { hasText: 'Claude' }).first();
  let seen = false;
  try {
    await claude.waitFor({ state: 'visible', timeout: WAIT_MS });
    seen = true;
  } catch {
    /* 없음 */
  }
  check(seen, `${label}: Claude 실습 블록 보임`);
  await checkDiagram(page, label, sizeName);
}

async function checkAccountForm(page, label, kind) {
  const ids = kind === 'signup'
    ? ['signup-displayName', 'signup-loginId', 'signup-password', 'signup-passwordConfirm', 'signup-agree']
    : ['login-id', 'login-password'];
  let labelled = 0;
  for (const id of ids) {
    if ((await page.locator(`label[for="${id}"]`).count()) === 1 && (await page.locator(`#${id}`).count()) === 1) labelled += 1;
  }
  check(labelled === ids.length, `${label}: 입력 칸 ${ids.length}개에 라벨 연결 (${labelled}개)`);
  const submit = await page.locator('main form button[type="submit"]').count();
  check(submit === 1, `${label}: 제출 버튼 1개 (${submit}개)`);
  if (kind === 'signup') {
    const links = await page.locator('label[for="signup-agree"] a[href="/terms"], label[for="signup-agree"] a[href="/privacy"]').count();
    check(links === 2, `${label}: 동의 칸에 약관·개인정보 링크 (${links}개)`);
  }
}

// 상단 바 로그인 표시가 부르는 /api/auth/me가 DB 없이 200 user:null인지 확인해요.
async function checkMeResponse(mePromise, label) {
  try {
    const res = await mePromise;
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* 본문 없음 */
    }
    check(isLoggedOutMe(res.status(), body), `${label}: ${ME_PATH} 200 user:null (상태 ${res.status()}, user ${JSON.stringify(body?.user)})`);
  } catch (err) {
    fail(`${label}: ${ME_PATH} 응답을 못 받았어요 (${err?.message ?? err})`);
  }
}

async function checkLoginLink(page, label) {
  let shown = false;
  try {
    await page.locator('header.mast a.who', { hasText: '로그인' }).first().waitFor({ state: 'visible', timeout: WAIT_MS });
    shown = true;
  } catch {
    /* 없음 */
  }
  check(shown, `${label}: 상단 바 '로그인' 링크 보임`);
}

// 로그인한 사용자 이름이 최대 길이(20자)여도 상단 바가 화면 폭을 넘지 않는지 확인해요.
// /api/auth/me 응답만 가짜로 돌려주고(DB 없음), 스크린샷 장수에는 넣지 않아요.
async function checkLongName(context, base, size) {
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err?.message ?? err}`));
  await page.route((url) => url.pathname === ME_PATH, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LONG_NAME_ME) }),
  );
  // 로그인 상태면 '내 AI' 저장값을 계정에서 읽어요(GET /api/me/profile) — 같은 가짜 로그인으로 돌려줘요.
  await fakeLoggedInProfile(page);
  // 진도도 계정에서 읽고 써요(GET·POST /api/me/progress).
  await fakeAccountProgress(page);
  const name = LONG_NAME_ME.user.displayName;
  for (const path of LONG_NAME_PAGES) {
    const label = `${size.name} ${path} (긴 이름 로그인)`;
    console.log(`\n${label}`);
    await page.goto(base + path, { waitUntil: 'networkidle' });
    // 데스크톱은 이름 글자(a.who), 모바일은 사람 아이콘(a.who-icon, 접근 이름 '내 정보 (이름)')이 보여요.
    const who = page.locator('header.mast a.who[href="/me"]:visible, header.mast a.who-icon[href="/me"]:visible').first();
    let shown = false;
    try {
      await who.waitFor({ state: 'visible', timeout: WAIT_MS });
      shown = true;
    } catch {
      /* 없음 */
    }
    check(shown, `${label}: 상단 바 '${name} 님'(모바일은 내 정보 아이콘) 링크 보임`);
    await noHorizontalScroll(page, size, label);
    const viewport = Math.min(page.viewportSize()?.width ?? NaN, size.width);
    const boxes = await page.locator('header.mast .brand, header.mast a.who, header.mast a.who-icon').evaluateAll((els) =>
      els
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { cls: el.className, left: r.left, right: r.right, w: r.width };
        })
        .filter((b) => b.w > 0),
    );
    const outside = boxes.filter((b) => !boxInside(b, viewport));
    check(boxes.length === 2 && outside.length === 0, `${label}: 상단 바 항목이 화면 안 (${boxes.length}개, 넘침 ${outside.map((b) => `${b.cls}→${Math.round(b.right)}px`).join(', ') || '없음'})`);
  }
  check(errors.length === 0, `${size.name} 긴 이름 로그인: 콘솔 오류 없음${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
  await page.close();
}

// '내 AI' 시트: 공유 쿼리가 있는 레슨 주소에서 실습 칸 위 '바꾸기'로 열고(위쪽 바에는 '내 AI' 버튼이 없어요)
// Esc·포커스 복귀·Tab 가두기를 본 뒤,
// AI 빼기·더하기·요금제·수준을 바꿔 저장 → 주소에서 level·ai가 빠지고 본문·실습 칸 기준 한 줄에 바로 반영, 새로 고쳐도 유지,
// 다음 레슨 링크에 옛 쿼리 없음. 로그인 전(브라우저 저장)과 로그인 상태(세션 티켓 PUT, 가짜 응답) 둘 다 확인해요.
// 로그인 전 저장은 profile GET 401(로그인 전이라는 정상 신호)이 콘솔에 찍혀서 이 페이지의 콘솔은 검사하지 않아요.
// 시트를 열자마자(스크롤 없이) 아래 버튼 줄의 첫 버튼(저장·보내기)이 화면 안에 다 보이는지 봐요.
// 버튼 줄은 시트 안에 붙어 있고(sticky), 아래에 안전 영역 여백이 있어요(app/globals.css .aisheet-foot).
async function footInViewport(dialog, vp, label) {
  const r = await dialog.locator('.aisheet-foot button.btn').first().boundingBox();
  const b = r ? { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height } : null;
  const shown = b ? `${Math.round(b.top)}~${Math.round(b.bottom)}px / 화면 높이 ${vp.height}px` : '없음';
  check(boxInViewport(b, vp), `${label}: 아래 버튼 줄 첫 버튼이 스크롤 없이 화면 안 (${shown})`);
}

// 시트를 연 모습을 크기마다 한 장(sheet) 찍어요(PAGES 장수와 따로).
async function checkSheetFlow(context, base, size, sheetShots) {
  const f = SHEET_FLOW;
  const label = `${size.name} 내 AI 시트`;
  console.log(`\n${label}`);
  const page = await context.newPage();
  const ledes = levelSignals(readLesson(f.lesson));
  const active = () => page.evaluate(() => {
    const el = document.activeElement;
    return el
      ? { cls: el.className || '', id: el.id || '', text: (el.textContent || '').trim(), inSheet: !!el.closest('[role="dialog"]'), entry: el.getAttribute('data-ai-sheet-entry') }
      : null;
  });
  const dialog = page.locator('[role="dialog"]#my-ai-sheet');
  try {
    await page.goto(base + f.from, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.removeItem('ait:profile'));
    await page.reload({ waitUntil: 'networkidle' });
    check(await levelShows(page, ledes[f.startLevel]), `${label}: 공유 쿼리(${f.startLevel}) 본문 보임`);

    // 위쪽 바 알약·'바꾸기'는 데스크톱에만 보여요. 데스크톱이면 알약을 눌러 같은 시트(#my-ai-sheet 하나)가 열리고,
    // Esc로 닫으면 알약으로 포커스가 돌아오는지 봐요. 아래 흐름은 두 크기 모두 실습 칸 위 '지금 Claude Pro 기준이에요 · 바꾸기'로 열어요.
    await checkHeaderAiPill(page, label);
    if (size.name === 'desktop') {
      const pill = page.locator('header.mast button.pill');
      const pillName = (await pill.getAttribute('aria-label')) ?? '';
      check(pillName.includes('Claude Pro'), `${label}: 알약 접근 이름에 고른 AI (${pillName})`);
      await pill.click();
      await dialog.waitFor({ state: 'visible', timeout: WAIT_MS });
      const sheets = await page.locator('[role="dialog"]#my-ai-sheet').count();
      check(sheets === 1, `${label}: 알약을 누르면 같은 '내 AI' 시트 하나가 열림 (${sheets}개)`);
      check((await pill.getAttribute('aria-expanded')) === 'true', `${label}: 열린 동안 알약 aria-expanded=true`);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
      const pillBack = await active();
      check(pillBack?.cls === 'pill', `${label}: Esc로 닫으면 알약으로 포커스 복귀 (${pillBack?.cls})`);
    }
    const basis = page.locator(`section.practice .pr-basis[data-practice-basis="${f.remove}"]`);
    const basisText = ((await basis.textContent()) ?? '').replace(/\s+/g, ' ').trim();
    check(basisText.includes('Claude Pro 기준이에요') && basisText.includes('바꾸기'), `${label}: 실습 칸 위 기준 한 줄 (${basisText})`);
    const opener = basis.locator('button[data-ai-sheet-entry="practice"]');
    await opener.scrollIntoViewIfNeeded();
    await opener.click();
    await dialog.waitFor({ state: 'visible', timeout: WAIT_MS });
    const first = await active();
    check(!!first?.inSheet, `${label}: 열면 포커스가 시트 안 (${first?.id || first?.cls})`);
    await noHorizontalScroll(page, size, `${label}(열림)`);
    await page.waitForTimeout(300); // 여는 움직임(0.2초)이 끝난 뒤 재고 찍어요
    const r = await dialog.boundingBox();
    const box = r ? { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, width: r.width } : null;
    const vp = { width: Math.min(page.viewportSize()?.width ?? NaN, size.width), height: size.height };
    check(sheetPlacement(box, vp, size.name), `${label}: ${size.name === 'desktop' ? '오른쪽' : '아래'} 시트 자리 (${JSON.stringify(box)})`);
    await footInViewport(dialog, vp, label);
    const file = join(OUT, shotName(size.name, f.slug));
    await page.screenshot({ path: file });
    sheetShots.push(file);

    // Tab 가두기: 제목에서 Shift+Tab → 마지막(취소), 거기서 Tab → 처음(닫기)
    await page.keyboard.press('Shift+Tab');
    const last = await active();
    check(!!last?.inSheet && last.text === '취소', `${label}: Shift+Tab은 시트 마지막 칸(취소)으로 (${last?.text})`);
    await page.keyboard.press('Tab');
    const wrap = await active();
    check(!!wrap?.inSheet && wrap.cls.includes('aisheet-close'), `${label}: 끝에서 Tab은 시트 처음 칸(닫기)으로 (${wrap?.cls})`);

    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
    const back = await active();
    check(back?.entry === 'practice' && back.text === '바꾸기', `${label}: Esc로 닫으면 연 버튼으로 포커스 복귀 (${back?.entry} ${back?.text})`);

    // 같은 버튼으로 다시 열어 바꾸고 저장
    await opener.click();
    await dialog.waitFor({ state: 'visible', timeout: WAIT_MS });
    await dialog.locator(`[data-ai="${f.remove}"] button.aisheet-x`).click();
    await dialog.locator('button.sheet-add').click();
    await dialog.locator(`button[data-add="${f.add}"]`).click();
    await dialog.locator(`input[name="sheet-plan-${f.add}"][value="${f.addPlan}"]`).evaluate((el) => el.closest('label').click());
    await dialog.locator(`input[name="sheet-level"][value="${f.saveLevel}"]`).evaluate((el) => el.closest('label').click());
    await dialog.locator('.aisheet-foot button.btn:not(.outline)').click();
    await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
    await page.waitForURL((u) => !u.searchParams.has('level') && !u.searchParams.has('ai'), { timeout: WAIT_MS });
    check(true, `${label}: 저장 뒤 주소에서 level·ai가 빠짐 (${page.url().replace(base, '')})`);
    check(await levelShows(page, ledes[f.saveLevel]), `${label}: 저장한 수준(${f.saveLevel}) 본문이 바로 보임`);
    const basisIds = () => page.locator('section.practice .pr-basis').evaluateAll((els) => els.map((el) => el.getAttribute('data-practice-basis')));
    const ids = await basisIds();
    check(ids.includes(f.add) && !ids.includes(f.remove), `${label}: 실습 칸 기준 한 줄에 저장한 AI (${ids.join(', ')})`);
    // 연 버튼(뺀 AI의 칸)이 사라졌으니 남은 진입점(실습 칸 위 버튼)으로 포커스가 가요.
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-ai-sheet-entry'), null, { timeout: WAIT_MS }).catch(() => {});
    const focused = await active();
    check(focused?.entry === 'practice', `${label}: 저장해 닫으면 실습 칸 위 버튼으로 포커스 (${focused?.entry ?? focused?.cls})`);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ait:profile') || 'null'));
    check(saved?.level === f.saveLevel && saved?.ais?.[0]?.ai === f.add, `${label}: 로그인 전이면 브라우저(ait:profile)에 저장`);
    const nextHref = await page.locator('nav.next a.go').getAttribute('href');
    check(nextHref === f.next, `${label}: 다음 레슨 링크에 옛 쿼리 없음 (${nextHref})`);

    await page.reload({ waitUntil: 'networkidle' });
    check(await levelShows(page, ledes[f.saveLevel]), `${label}: 새로 고쳐도 저장한 수준 유지`);
    const idsAfter = await basisIds();
    check(idsAfter.includes(f.add) && !idsAfter.includes(f.remove), `${label}: 새로 고쳐도 기준 한 줄 유지 (${idsAfter.join(', ')})`);

    // 공유 링크가 저장값보다 먼저: 쿼리로 열면 쿼리 값
    await page.goto(base + f.from, { waitUntil: 'networkidle' });
    check(await levelShows(page, ledes[f.startLevel]), `${label}: 저장값이 있어도 공유 쿼리가 먼저`);
  } catch (err) {
    fail(`${label}: 확인 실패 (${err?.message ?? err})`);
  } finally {
    await page.close();
  }

  // 로그인 상태(가짜 응답): 세션 티켓을 붙여 PUT /api/me/profile, 브라우저에는 쓰지 않음
  const page2 = await context.newPage();
  const label2 = `${size.name} 내 AI 시트(로그인)`;
  const errors = [];
  page2.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  try {
    await page2.route((url) => url.pathname === ME_PATH, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LONG_NAME_ME) }),
    );
    const puts = await fakeLoggedInProfile(page2);
    await fakeAccountProgress(page2);
    await page2.goto(base + f.from, { waitUntil: 'networkidle' });
    await page2.evaluate(() => localStorage.removeItem('ait:profile'));
    await page2.locator('section.practice button[data-ai-sheet-entry="practice"]').first().click();
    const d2 = page2.locator('[role="dialog"]#my-ai-sheet');
    await d2.waitFor({ state: 'visible', timeout: WAIT_MS });
    await d2.locator('input[name="sheet-level"][value="intermediate"]').evaluate((el) => el.closest('label').click());
    await d2.locator('.aisheet-foot button.btn:not(.outline)').click();
    await d2.waitFor({ state: 'detached', timeout: WAIT_MS });
    await page2.waitForURL((u) => !u.searchParams.has('level'), { timeout: WAIT_MS });
    check(
      puts.length === 1 && puts[0].ticket === FAKE_TICKET && puts[0].profile?.level === 'intermediate' && puts[0].profile?.ais?.[0]?.ai === 'claude',
      `${label2}: 세션 티켓과 함께 PUT /api/me/profile (${puts.length}번)`,
    );
    const local = await page2.evaluate(() => localStorage.getItem('ait:profile'));
    check(local === null, `${label2}: 브라우저에는 쓰지 않음`);
    check(await levelShows(page2, ledes.intermediate), `${label2}: 저장한 수준 본문이 바로 보임`);
    check(errors.length === 0, `${label2}: 콘솔 오류 없음${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
  } catch (err) {
    fail(`${label2}: 확인 실패 (${err?.message ?? err})`);
  } finally {
    await page2.close();
  }
}

// 홈 진도(4단계): 크기마다 다섯 상태를 새 컨텍스트에서 열어 '이어서 하기'·'시작하기' 주소와 1모듈 진도 글자를 보고,
// 한 장씩 찍고(가로 스크롤 없음), 콘솔 오류가 없는지 확인해요. DB 없이 localStorage·page.route 가짜 응답만 써요.
function module1Total() {
  return readdirSync(join(ROOT, 'content/lessons', '1')).filter((f) => f.endsWith('.json')).length;
}

async function readHome(page) {
  return page.evaluate(() => {
    const a = document.querySelector('.start a.btn[data-home-action]');
    const m = document.querySelector('[data-module-progress="1"]');
    return a ? { action: a.getAttribute('data-home-action'), href: a.getAttribute('href'), module1: m ? m.textContent.trim() : null } : null;
  });
}

async function checkHomeFlows(browser, base, size, homeShots) {
  for (const flow of homeFlows(module1Total())) {
    const label = `${size.name} 홈 진도 · ${flow.label}`;
    console.log(`\n${label}`);
    const context = await newPassContext(browser, {
      viewport: { width: size.width, height: size.height },
      isMobile: size.name === 'mobile',
      hasTouch: size.name === 'mobile',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err?.message ?? err}`));
    try {
      if (flow.blockStorage) {
        await page.addInitScript(() => {
          Object.defineProperty(window, 'localStorage', {
            configurable: true,
            get() {
              throw new DOMException('막힌 저장소', 'SecurityError');
            },
          });
        });
      } else if (flow.storage && Object.keys(flow.storage).length > 0) {
        await page.addInitScript((items) => {
          for (const [k, v] of Object.entries(items)) window.localStorage.setItem(k, JSON.stringify(v));
        }, flow.storage);
      }
      if (flow.account) {
        await page.route((url) => url.pathname === ME_PATH, (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LONG_NAME_ME) }),
        );
        await page.route((url) => url.pathname === '/api/me/profile', (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ profile: flow.account.profile, progressEpoch: 0, startedAt: null, loginId: LONG_NAME_ME.user.loginId, sessionTicket: FAKE_TICKET }),
          }),
        );
        await fakeAccountProgress(page, flow.account.progress);
      }
      await page.goto(base + '/', { waitUntil: 'networkidle' });
      const want = flow.expect;
      let got = null;
      try {
        await page.waitForFunction(
          (w) => {
            const a = document.querySelector('.start a.btn[data-home-action]');
            const m = document.querySelector('[data-module-progress="1"]');
            if (!a || a.getAttribute('data-home-action') !== w.action || a.getAttribute('href') !== w.href) return false;
            return w.action === 'continue' ? !!m && m.textContent.trim() === w.module1 : !m;
          },
          want,
          { timeout: WAIT_MS },
        );
      } catch {
        /* 아래 비교에서 실패로 잡혀요 */
      }
      if (want.action === 'start') await page.waitForTimeout(300); // 늦게 바뀌지 않는지 잠깐 더 봐요
      got = await readHome(page);
      const what = want.action === 'continue' ? `'이어서 하기' ${want.href}, 1모듈 ${want.module1}` : `'시작하기' ${want.href}`;
      check(homeMatches(got, want), `${label}: ${what} (화면 ${JSON.stringify(got)})`);
      await noHorizontalScroll(page, size, label);
      const file = join(OUT, shotName(size.name, flow.slug));
      await page.screenshot({ path: file, fullPage: true });
      homeShots.push(file);
      if (!flow.account) {
        const apiMe = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /\/api\/me\//.test(e.name)).length);
        check(apiMe === 0, `${label}: 로그인 전이면 /api/me/* 요청 없음 (${apiMe}번)`);
      }
      check(errors.length === 0, `${label}: 콘솔 오류 없음${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
    } catch (err) {
      fail(`${label}: 확인 실패 (${err?.message ?? err})`);
    } finally {
      await context.close();
    }
  }
}

// 내용 변경 표시(6단계): 크기마다 두 상태(홈 '새 소식', 끝낸 레슨 '다시 보기 권장')를 새 컨텍스트에서 열어
// localStorage에 진도·startedAt을 넣고 확인한 뒤 한 장씩 찍어요(가로 스크롤 없음, 화면 글자에 TODO 없음, 콘솔 오류 없음).
async function checkUpdateFlows(browser, base, size, updateShots) {
  const lessons = allLessons();
  for (const flow of updateFlows()) {
    const label = `${size.name} 내용 변경 · ${flow.label}`;
    console.log(`\n${label}`);
    const context = await newPassContext(browser, {
      viewport: { width: size.width, height: size.height },
      isMobile: size.name === 'mobile',
      hasTouch: size.name === 'mobile',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err?.message ?? err}`));
    try {
      await page.addInitScript((items) => {
        // 첫 로드 때만 넣어요(이 페이지가 쓴 seen 기록을 덮지 않게).
        if (window.sessionStorage.getItem('ait-test-seeded')) return;
        window.sessionStorage.setItem('ait-test-seeded', '1');
        for (const [k, v] of Object.entries(items)) window.localStorage.setItem(k, JSON.stringify(v));
      }, flow.storage);
      await page.goto(base + flow.path, { waitUntil: 'networkidle' });
      if (flow.expect.news) {
        const want = expectedNewsIds(lessons, flow.storage['ait:progress'], flow.storage['ait:started-at']);
        check(want.length > 0, `${label}: 실제 콘텐츠에 보여 줄 추가(added) 레슨이 있음 (${want.join(', ')})`);
        try {
          await page.waitForSelector('[data-home-news]', { timeout: WAIT_MS });
        } catch {
          /* 아래 비교에서 실패로 잡혀요 */
        }
        const got = await page.$$eval('[data-news-lesson]', (els) => els.map((e) => e.getAttribute('data-news-lesson')).sort());
        check(JSON.stringify(got) === JSON.stringify(want), `${label}: 새 소식 레슨 ${JSON.stringify(got)} = ${JSON.stringify(want)}`);
      }
      if (flow.expect.notice) {
        let shown = null;
        try {
          await page.waitForSelector('[data-lesson-notice]', { timeout: WAIT_MS });
          shown = await page.getAttribute('[data-lesson-notice]', 'data-lesson-notice');
        } catch {
          /* 아래에서 실패로 잡혀요 */
        }
        check(shown === flow.expect.notice, `${label}: 표시 '${flow.expect.notice}' (화면 '${shown}')`);
        // 요약 1~3줄 제한은 변경 항목(.upd-change)마다예요. 여러 변경은 최신순이에요(docs/LESSON_FORMAT.md 'updates 표시 규칙').
        const changes = await page.$$eval('.upd-review .upd-change', (els) =>
          els.map((el) => ({ date: el.querySelector('time')?.getAttribute('datetime') ?? '', lines: el.querySelectorAll('li').length })),
        );
        check(changes.length >= 1, `${label}: 바뀐 점 항목 1개 이상 (${changes.length}개)`);
        for (const c of changes) check(c.lines >= 1 && c.lines <= 3, `${label}: ${c.date} 바뀐 점 요약 1~3줄 (${c.lines}줄)`);
        check(changesNewestFirst(changes.map((c) => c.date)), `${label}: 바뀐 점 최신순 (${changes.map((c) => c.date).join(', ')})`);
      }
      const text = await page.evaluate(() => document.body.innerText);
      check(!text.includes('TODO'), `${label}: 화면 글자에 TODO 없음`);
      await noHorizontalScroll(page, size, label);
      const file = join(OUT, shotName(size.name, flow.slug));
      await page.screenshot({ path: file, fullPage: true });
      updateShots.push(file);
      check(errors.length === 0, `${label}: 콘솔 오류 없음${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
    } catch (err) {
      fail(`${label}: 확인 실패 (${err?.message ?? err})`);
    } finally {
      await context.close();
    }
  }
}

// '의견 보내기'(2단계): 화면 틀별 대표 경로에서 보이는 진입점이 정확히 하나인지, 눌러서 시트가 열리는지,
// Esc로 닫으면 연 버튼으로 포커스가 돌아오는지, 상단 바가 넘치지 않는지 봐요(캡처 없음).
// 그다음 크기별 캡처(feedbackShots — PAGES 장수와 따로)와, 레슨 버튼 흐름(429 → 입력 유지 → 다시 보내기 201 → '고마워요',
// 보낸 level·ai = 레슨이 적용한 공유 쿼리 값)을 확인해요. /api/feedback은 가짜 응답이라 DB가 필요 없어요.
const visibleFeedbackEntries = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-feedback-entry]')]
      // 레슨 '이해 안 돼요'와 본문 글자 버튼(inline — 빈·오류·저장 준비 중·소개)은 상단 바·하단 탭 진입점이 아니라 빼요.
      .filter((el) => !['lesson', 'inline'].includes(el.getAttribute('data-feedback-entry')))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      })
      .map((el) => el.getAttribute('data-feedback-entry')),
  );

async function openFeedback(page, entry) {
  const btn = page.locator(`[data-feedback-entry="${entry}"]:visible`).first();
  const dialog = page.locator('[role="dialog"]#feedback-sheet');
  // 정적 HTML의 버튼은 하이드레이션 뒤에 동작해요 — 한 번에 안 열리면 잠깐 기다렸다 다시 눌러요.
  for (let i = 0; i < 3; i++) {
    await btn.click();
    try {
      await dialog.waitFor({ state: 'visible', timeout: 3000 });
      return dialog;
    } catch {
      /* 다시 눌러요 */
    }
  }
  await dialog.waitFor({ state: 'visible', timeout: WAIT_MS });
  return dialog;
}

async function checkFeedbackEntries(browser, base, size, shots) {
  const context = await newPassContext(browser, {
    viewport: { width: size.width, height: size.height },
    isMobile: size.name === 'mobile',
    hasTouch: size.name === 'mobile',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err?.message ?? err}`));
  const vp = { width: size.width, height: size.height };
  for (const p of FEEDBACK_ENTRY_PAGES) {
    const want = expectedFeedbackEntry(size.name, p);
    const label = `${size.name} 의견 진입점 ${p.path} (${p.frame})`;
    console.log(`\n${label}`);
    try {
      await page.goto(base + p.path, { waitUntil: 'networkidle' });
      const visible = await visibleFeedbackEntries(page);
      check(feedbackEntryOk(visible, want), `${label}: 보이는 진입점 하나(${want}) (${JSON.stringify(visible)})`);
      const boxes = await page.locator(HEADER_ITEMS).evaluateAll((els) =>
        els
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { cls: String(el.className), left: r.left, right: r.right, w: r.width };
          })
          .filter((b) => b.w > 0),
      );
      const outside = boxes.filter((b) => !boxInside(b, size.width));
      check(outside.length === 0, `${label}: 상단 바 항목이 화면 안 (${boxes.length}개, 넘침 ${outside.map((b) => `${b.cls}→${Math.round(b.right)}px`).join(', ') || '없음'})`);
      await noHorizontalScroll(page, size, label);
      const dialog = await openFeedback(page, want);
      check(await dialog.isVisible(), `${label}: 눌러서 시트가 열림`);
      await page.waitForTimeout(300);
      const r = await dialog.boundingBox();
      const box = r ? { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, width: r.width } : null;
      check(sheetPlacement(box, vp, size.name), `${label}: ${size.name === 'desktop' ? '오른쪽' : '아래'} 시트 자리`);
      await footInViewport(dialog, vp, label);
      const radios = await dialog.locator('input[name="feedback-kind"]').count();
      check(radios === 5, `${label}: 종류 5개 (${radios}개)`);
      await noHorizontalScroll(page, size, `${label}(열림)`);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
      const back = await page.evaluate(() => document.activeElement?.getAttribute('data-feedback-entry') ?? null);
      check(back === want, `${label}: Esc로 닫으면 연 버튼으로 포커스 (${back})`);
    } catch (err) {
      fail(`${label}: 확인 실패 (${err?.message ?? err})`);
    }
  }

  for (const s of feedbackShots(size.name)) {
    const label = `${size.name} 의견 시트 캡처 ${s.slug} (${s.path}, ${s.entry})`;
    console.log(`\n${label}`);
    try {
      await page.goto(base + s.path, { waitUntil: 'networkidle' });
      const dialog = await openFeedback(page, s.entry);
      if (s.entry === 'lesson') {
        const confused = await dialog.locator('input[name="feedback-kind"][value="confused"]').isChecked();
        check(confused, `${label}: '이해 안 돼요'가 골라져 있음`);
      }
      await page.waitForTimeout(300); // 여는 움직임(0.2초)이 끝난 뒤 찍어요
      const file = join(OUT, shotName(size.name, s.slug));
      await page.screenshot({ path: file });
      shots.push(file);
      await page.keyboard.press('Escape');
    } catch (err) {
      fail(`${label}: 확인 실패 (${err?.message ?? err})`);
    }
  }
  check(errors.length === 0, `${size.name} 의견 진입점: 페이지 예외 없음${errors.length ? ` (${errors[0]})` : ''}`);
  await page.close();

  // 레슨 버튼 흐름(저장값과 다른 공유 쿼리)
  const f = FEEDBACK_FLOW;
  const label = `${size.name} 의견 보내기 흐름(레슨 버튼, 공유 쿼리)`;
  console.log(`\n${label}`);
  const page2 = await context.newPage();
  const posts = [];
  try {
    await page2.addInitScript((saved) => window.localStorage.setItem('ait:profile', JSON.stringify(saved)), f.saved);
    await page2.route((url) => url.pathname === '/api/feedback', (route) => {
      let body = null;
      try {
        body = JSON.parse(route.request().postData() || 'null');
      } catch {
        /* 없음 */
      }
      posts.push(body);
      const first = posts.length === 1;
      return route.fulfill({
        status: first ? 429 : 201,
        contentType: 'application/json',
        body: JSON.stringify(first ? { error: '잠시 뒤 다시 해 주세요.' } : { ok: true }),
      });
    });
    await page2.goto(base + f.path, { waitUntil: 'networkidle' });
    const dialog = await openFeedback(page2, 'lesson');
    check(await dialog.locator('input[name="feedback-kind"][value="confused"]').isChecked(), `${label}: '이해 안 돼요' 선택됨`);
    const attach = await dialog.locator('.fbsheet-attach').innerText();
    check(attach.includes(f.expect.levelLabel) && attach.includes(f.expect.aiLabel) && attach.includes('레슨 1.3'), `${label}: 함께 보내는 정보에 레슨이 적용한 값 (${attach.replace(/\s+/g, ' ')})`);
    await dialog.locator('#feedback-body').fill(f.body);
    await dialog.locator('[data-feedback-send]').click();
    await dialog.locator('.aisheet-msg', { hasText: '잠시 뒤' }).waitFor({ state: 'visible', timeout: WAIT_MS });
    check((await dialog.locator('#feedback-body').inputValue()) === f.body, `${label}: 429 뒤 입력 유지`);
    const retry = (await dialog.locator('[data-feedback-send]').innerText()).trim();
    check(retry === '다시 보내기', `${label}: '다시 보내기' 버튼 (${retry})`);
    await dialog.locator('[data-feedback-send]').click();
    await dialog.locator('[data-feedback-sent]').waitFor({ state: 'visible', timeout: WAIT_MS });
    check((await dialog.locator('h2').innerText()).includes('고마워요'), `${label}: 성공 문구 '고마워요'`);
    const e = f.expect;
    const same = posts.length === 2 && posts.every((b) => b && b.kind === e.kind && b.body === f.body && b.page === e.page && b.lessonId === e.lessonId && b.level === e.level && b.ai === e.ai);
    check(same, `${label}: POST 본문 level·ai = 레슨 적용 값 (${JSON.stringify(posts.map((b) => b && { level: b.level, ai: b.ai, page: b.page }))})`);
  } catch (err) {
    fail(`${label}: 확인 실패 (${err?.message ?? err})`);
  } finally {
    await page2.close();
    await context.close();
  }
}

// 도식 칸 설명(detail) 클릭 검사: 하이드레이션되는 실제 레슨(DIAGRAM_DETAIL, /learn/1-3)을 크기마다 열어요.
// 누를 칸·기대값은 checks.mjs 순수 함수(diagramDetailPlan·detailExpandedOk·detailButtonsMatch·detailPanelShows)로 정해요.
// 순서: 버튼이 화면 순서대로 있고 모두 닫힘 → 첫 칸 열림(설명 칸 보임·가로 넘침 없음) → 둘째 칸을 누르면 첫 칸은 닫히고 둘째만 열림
// → 둘째 칸을 다시 누르면 모두 닫힘(설명 칸 숨음) → 첫 칸을 다시 열고 캡처(diagramDetailShots — PAGES 장수와 따로).
async function checkDiagramDetail(browser, base, size, shots) {
  const context = await newPassContext(browser, {
    viewport: { width: size.width, height: size.height },
    isMobile: size.name === 'mobile',
    hasTouch: size.name === 'mobile',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err?.message ?? err}`));
  const label = `${size.name} 도식 칸 설명 ${DIAGRAM_DETAIL.path}`;
  console.log(`\n${label}`);
  try {
    const plan = diagramDetailPlan(readLesson(DIAGRAM_DETAIL.lesson));
    check(plan !== null, `${label}: 레슨 ${DIAGRAM_DETAIL.lesson} 도식에 detail 칸 2개 이상`);
    if (!plan) return;
    await page.goto(base + DIAGRAM_DETAIL.path, { waitUntil: 'networkidle' });
    const btns = page.locator('figure.dg-fig .dg-cell-btn');
    // 버튼은 하이드레이션(mounted) 뒤에 생겨요.
    await btns.first().waitFor({ state: 'visible', timeout: WAIT_MS });
    const states = () => btns.evaluateAll((els) => els.map((el) => ({ label: el.getAttribute('aria-label'), expanded: el.getAttribute('aria-expanded') })));
    const btnOf = (item) => page.locator(`figure.dg-fig .dg-cell-btn[aria-label="${item.label}"]`);
    const panelId = await btns.first().getAttribute('aria-controls');
    const panel = page.locator(`[id="${panelId}"]`);
    const panelState = () =>
      panel.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const shown = getComputedStyle(el).display !== 'none' && r.width > 0 && r.height > 0;
        return { shown, text: el.textContent ?? '', left: r.left, right: r.right };
      });
    const panelInside = (p) => p.left >= 0 && p.right <= size.width + 1;

    const first = await states();
    check(detailButtonsMatch(first.map((b) => b.label), plan), `${label}: 칸 버튼이 화면 순서대로 (${first.map((b) => b.label).join('·')})`);
    check(detailExpandedOk(first, null), `${label}: 처음에는 모두 닫힘`);

    await btnOf(plan.first).click();
    await page.waitForFunction((id) => document.getElementById(id)?.textContent !== '', panelId, { timeout: WAIT_MS });
    const s1 = await states();
    check(detailExpandedOk(s1, plan.first.label), `${label}: '${plan.first.label}' 누르면 aria-expanded=true (${JSON.stringify(s1.map((b) => b.expanded))})`);
    const p1 = await panelState();
    check(p1.shown && detailPanelShows(p1.text, plan.first), `${label}: 설명 칸이 보이고 '${plan.first.label}' 설명을 담음`);
    check(panelInside(p1), `${label}: 설명 칸이 화면 폭 안 (${Math.round(p1.left)}~${Math.round(p1.right)} / ${size.width})`);
    await noHorizontalScroll(page, size, `${label}(첫 칸 열림)`);

    await btnOf(plan.second).click();
    const s2 = await states();
    check(detailExpandedOk(s2, plan.second.label), `${label}: '${plan.second.label}' 누르면 그 칸만 열리고 '${plan.first.label}'은 aria-expanded=false (${JSON.stringify(s2.map((b) => b.expanded))})`);
    const p2 = await panelState();
    check(p2.shown && detailPanelShows(p2.text, plan.second), `${label}: 설명 칸이 '${plan.second.label}' 설명으로 바뀜`);
    await noHorizontalScroll(page, size, `${label}(둘째 칸 열림)`);

    await btnOf(plan.second).click();
    const s3 = await states();
    check(detailExpandedOk(s3, null), `${label}: 같은 칸을 다시 누르면 닫힘 (${JSON.stringify(s3.map((b) => b.expanded))})`);
    const p3 = await panelState();
    check(!p3.shown, `${label}: 닫으면 설명 칸이 숨음`);

    for (const s of diagramDetailShots()) {
      await btnOf(plan.first).click();
      check(detailExpandedOk(await states(), plan.first.label), `${label}: 캡처 전 '${plan.first.label}' 펼침`);
      await page.locator('figure.dg-fig').first().scrollIntoViewIfNeeded();
      await page.evaluate(() => {
        const fig = document.querySelector('figure.dg-fig');
        if (fig) window.scrollBy(0, fig.getBoundingClientRect().top - 72);
      });
      await page.waitForTimeout(200);
      await noHorizontalScroll(page, size, `${label}(캡처)`);
      const file = join(OUT, shotName(size.name, s.slug));
      await page.screenshot({ path: file });
      shots.push(file);
    }
  } catch (err) {
    fail(`${label}: 확인 실패 (${err?.message ?? err})`);
  } finally {
    check(errors.length === 0, `${label}: 페이지 예외 없음${errors.length ? ` (${errors[0]})` : ''}`);
    await page.close();
    await context.close();
  }
}

// 본문 글자 버튼(entry 'inline' — 빈·오류·저장 준비 중·소개): 보이는 버튼이 하나이고, 눌러 대화상자가 정확히 하나 열리며,
// Esc로 닫히면 그 버튼으로 포커스가 돌아오고, 열림·닫힘 모두 가로 넘침이 없는지 봐요. 실제 전송은 누르지 않아요.
// headerWant: 상단 바·하단 탭 진입점 기대값('header'·'header-mobile'), 오류 화면(StatusShell 머리)은 null(진입점 없음).
async function checkInlineOn(page, size, label, headerWant) {
  const visible = await visibleFeedbackEntries(page);
  if (headerWant) check(feedbackEntryOk(visible, headerWant), `${label}: 상단 바·하단 탭 진입점 하나(${headerWant}) (${JSON.stringify(visible)})`);
  else check(visible.length === 0, `${label}: StatusShell 머리에는 진입점 없음 (${JSON.stringify(visible)})`);
  const inline = page.locator('main [data-feedback-entry="inline"]:visible');
  const n = await inline.count();
  check(n === 1, `${label}: 본문 '의견 보내기' 버튼 하나 (${n}개)`);
  if (n < 1) return;
  const info = await inline.first().evaluate((el) => {
    el.setAttribute('data-screens-opener', '1');
    return { tag: el.tagName, popup: el.getAttribute('aria-haspopup'), cls: String(el.className), href: el.getAttribute('href') };
  });
  check(info.tag === 'BUTTON' && info.popup === 'dialog' && /\blinkbtn\b/.test(info.cls) && info.href === null, `${label}: 링크가 아닌 시트 버튼 (${JSON.stringify(info)})`);
  await noHorizontalScroll(page, size, label);
  const dialog = await openFeedback(page, 'inline');
  await page.waitForTimeout(300); // 여는 움직임(0.2초)이 끝난 뒤 재요
  const dialogs = await page.locator('[role="dialog"]').count();
  const sheets = await page.locator('#feedback-sheet').count();
  check(dialogs === 1 && sheets === 1, `${label}: 대화상자 정확히 하나 열림 (role=dialog ${dialogs}개, #feedback-sheet ${sheets}개)`);
  await noHorizontalScroll(page, size, `${label}(열림)`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
  const left = await page.locator('[role="dialog"]').count();
  check(left === 0, `${label}: Esc로 닫힘 (남은 대화상자 ${left}개)`);
  const back = await page.evaluate(() => {
    const a = document.activeElement;
    return a ? { entry: a.getAttribute('data-feedback-entry'), same: a.getAttribute('data-screens-opener') === '1' } : null;
  });
  check(!!back && back.same && back.entry === 'inline', `${label}: 닫으면 같은 본문 버튼으로 포커스 (${JSON.stringify(back)})`);
  await noHorizontalScroll(page, size, `${label}(닫힘)`);
}

// 서버 세 개(기본·저장 준비 중·오류 fixture)의 본문 '의견 보내기' 검사. bases[그룹]이 없으면(서버를 못 띄움) 그 화면은 실패로 남겨요.
async function checkInlineFeedback(browser, size, bases, shots) {
  const context = await newPassContext(browser, {
    viewport: { width: size.width, height: size.height },
    isMobile: size.name === 'mobile',
    hasTouch: size.name === 'mobile',
  });
  const page = await context.newPage();
  try {
    for (const [group, list] of Object.entries(INLINE_FEEDBACK_PAGES)) {
      for (const p of list) {
        const label = `${size.name} 본문 의견 버튼 ${p.path} (${p.frame})`;
        console.log(`\n${label}`);
        const base = bases[group];
        if (!base) {
          fail(`${label}: 서버를 띄우지 못해 확인하지 못했어요`);
          continue;
        }
        const browserErrors = [];
        const onPageError = (err) => browserErrors.push(`pageerror: ${err?.message ?? err}`);
        const onConsole = (msg) => {
          if (msg.type() === 'error') browserErrors.push(`console: ${msg.text()}`);
        };
        const onRequestFailed = (req) => browserErrors.push(`requestfailed: ${new URL(req.url()).pathname} ${req.failure()?.errorText ?? ''}`);
        page.on('pageerror', onPageError);
        page.on('console', onConsole);
        page.on('requestfailed', onRequestFailed);
        // 어느 단계에서 실패했는지 메시지에 남겨요(탐색 → 오류 경계 표시 → 시트 조작).
        let stage = '탐색';
        try {
          if (group === 'error') {
            // 오류 fixture는 마운트 뒤에 일부러 깨져요 — networkidle을 기다리지 않고 문서가 읽히면 바로 다음 단계로 가요.
            await page.goto(base + p.path, { waitUntil: 'domcontentloaded', timeout: WAIT_MS * 2 });
          } else {
            await page.goto(base + p.path, { waitUntil: 'networkidle' });
          }
          if (group === 'saveUnavailable') {
            // 먼저 저장 준비 중 분기인지 봐요 — 아니면 .env* 등에서 DATABASE_URL이 들어간 것이라 검사 실패예요.
            const want = STATUS_TEXT.saveUnavailable.title;
            const h1 = ((await page.locator('h1').first().textContent()) ?? '').trim();
            check(h1 === want, `${label}: 제목 '${want}' (${h1})`);
            if (h1 !== want) continue;
          }
          if (group === 'error') {
            // 마운트 뒤에 깨지므로 오류 화면이 뜰 때까지 기다려요. 두 경계 제목이 같아 body 표시로 구분해요 —
            // 제목과 body 표시(/boom은 main 남음, /layout-boom은 속성 없음)가 '함께' 맞을 때까지 제한 시간 안에서 기다려요.
            stage = '오류 경계 표시';
            const title = STATUS_TEXT.error.title;
            const readSeen = () =>
              page.evaluate(() => ({
                title: document.querySelector('h1')?.textContent.trim() ?? null,
                fixtureRoot: document.body ? document.body.getAttribute('data-fixture-root') : null,
              }));
            try {
              await page.waitForFunction(
                ({ t, root }) => {
                  const h1 = document.querySelector('h1');
                  if (!h1 || h1.textContent.trim() !== t || !document.body) return false;
                  return document.body.getAttribute('data-fixture-root') === root;
                },
                { t: title, root: p.fixtureRoot },
                { timeout: WAIT_MS },
              );
            } catch {
              /* 아래에서 본 값으로 실패를 남겨요 */
            }
            const seen = await readSeen();
            const where = p.fixtureRoot ? `body[data-fixture-root="${p.fixtureRoot}"] 남음` : 'body에 data-fixture-root 없음';
            const okBoundary = errorBoundaryOk(seen, p, title);
            check(okBoundary, `${label}: 제목 '${title}' · ${where} (${JSON.stringify(seen)})`);
            if (!okBoundary) {
              fail(`${label}: 오류 경계 표시 단계 실패 — 브라우저 오류 ${JSON.stringify(browserErrors.slice(0, 5))}`);
              continue;
            }
          }
          stage = '시트 조작';
          await checkInlineOn(page, size, label, group === 'error' ? null : expectedFeedbackEntry(size.name, p));
          if (p.shot) {
            const file = join(OUT, shotName(size.name, p.shot));
            await page.screenshot({ path: file, fullPage: true });
            shots.push(file);
          }
        } catch (err) {
          fail(`${label}: ${stage} 단계에서 확인 실패 (${err?.message ?? err}) — 브라우저 오류 ${JSON.stringify(browserErrors.slice(0, 5))}`);
        } finally {
          page.off('pageerror', onPageError);
          page.off('console', onConsole);
          page.off('requestfailed', onRequestFailed);
        }
      }
    }
  } finally {
    await context.close();
  }
}

// 위쪽 바 네 상태(비로그인·로그인 일반·로그인 관리자·'내 AI' 두 개): 상태마다 새 컨텍스트를 열고,
// HEADER_PATHS 첫 경로에서 화면 한 장(header-<크기>-<slug>.png)을 찍고, 경로마다 보여야 할 것과 넘침을 확인해요.
// 넘침: 머리 묶음(HEADER_BOXES) scrollWidth ≤ clientWidth, 보이는 항목(HEADER_ITEMS)이 모두 화면 폭 안(headerOverflowProblems).
// 로그인 상태는 /api/auth/me·/api/me/profile·/api/me/progress를 가짜 응답(지어낸 이름·아이디)으로 돌려줘요 — DB 없음.
async function checkHeaderStates(browser, base, size, shots) {
  const desktop = size.name === 'desktop';
  for (const state of HEADER_STATES) {
    const context = await newPassContext(browser, {
      viewport: { width: size.width, height: size.height },
      isMobile: !desktop,
      hasTouch: !desktop,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err?.message ?? err}`));
    try {
      if (Object.keys(state.storage).length > 0) {
        await page.addInitScript((items) => {
          for (const [k, v] of Object.entries(items)) window.localStorage.setItem(k, JSON.stringify(v));
        }, state.storage);
      }
      if (state.me) {
        const me = state.me;
        await page.route((url) => url.pathname === ME_PATH, (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
        );
        await page.route((url) => url.pathname === '/api/me/profile', (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ profile: null, progressEpoch: 0, startedAt: null, loginId: me.user.loginId, sessionTicket: FAKE_TICKET }),
          }),
        );
        await fakeAccountProgress(page);
      }
      for (const [i, path] of HEADER_PATHS.entries()) {
        const label = `${size.name} 위쪽 바 · ${state.label} (${path})`;
        console.log(`\n${label}`);
        await page.goto(base + path, { waitUntil: 'networkidle' });
        const e = state.expect;
        // 계정 표시: 로그인 전은 '로그인' 글자, 로그인은 데스크톱 이름 글자·모바일 사람 아이콘
        const account =
          e.account === 'login'
            ? page.locator('header.mast a.who', { hasText: '로그인' })
            : page.locator(desktop ? 'header.mast a.who-name' : 'header.mast a.who-icon');
        let shown = false;
        try {
          await account.first().waitFor({ state: 'visible', timeout: WAIT_MS });
          shown = true;
        } catch {
          /* 아래에서 실패로 잡혀요 */
        }
        const name = state.me?.user.displayName;
        const accountText = shown
          ? e.account === 'login'
            ? await account.first().innerText()
            : desktop
              ? await account.first().getAttribute('title')
              : await account.first().getAttribute('aria-label')
          : '';
        check(shown && (e.account === 'login' || (accountText ?? '').includes(name)), `${label}: 계정 표시 ${e.account === 'login' ? "'로그인'" : `'${name}'`} 보임 (${accountText})`);
        const admins = await page.locator('header.mast a.admin-link:visible').count();
        check(admins === (e.admin ? 1 : 0), `${label}: '관리' 링크 ${e.admin ? '보임' : '없음'} (${admins}개)`);
        // 위쪽 바 '내 AI' 알약·'바꾸기': 데스크톱(1280)에는 보이고, 모바일(390)에는 보이지 않아요(모든 상태).
        await checkHeaderAiPill(page, label);
        // 고른 AI는 레슨 실습 칸 위에 보여요: AI가 하나(또는 미선택)면 기준 한 줄(.pr-basis),
        // 둘 이상이면 실습은 하나만 하므로 그 자리에 'AI 고르기' 탭(.pr-pick)이 나와요(run #123, PracticeSectionView).
        if (path.startsWith('/learn/')) {
          const want = e.ais.length > 0 ? e.ais : ['아직 쓰는 AI를 안 골랐어요'];
          const sel = e.ais.length > 1 ? 'section.practice .pr-pick' : 'section.practice .pr-basis';
          const what = e.ais.length > 1 ? '실습 칸 위 AI 고르기 탭' : '실습 칸 위 기준 한 줄';
          try {
            await page.waitForFunction(
              ([names, s]) => {
                const t = [...document.querySelectorAll(s)].map((el) => el.textContent ?? '').join(' / ');
                return names.every((n) => t.includes(n));
              },
              [want, sel],
              { timeout: WAIT_MS },
            );
          } catch {
            /* 아래 비교에서 실패로 잡혀요 */
          }
          const basisText = (await page.locator(sel).allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()).join(' / ');
          check(want.every((n) => basisText.includes(n)), `${label}: ${what} ${want.join('·')} (${basisText})`);
        }
        const containers = await page.evaluate((sels) =>
          sels.map((sel) => {
            const el = document.querySelector(sel);
            return el ? { sel, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth } : { sel, scrollWidth: NaN, clientWidth: NaN };
          }),
        HEADER_BOXES);
        const items = await page.locator(HEADER_ITEMS).evaluateAll((els) =>
          els
            .filter((el) => getComputedStyle(el).visibility !== 'hidden')
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { cls: String(el.className), left: r.left, right: r.right, w: r.width };
            })
            .filter((b) => b.w > 0),
        );
        const problems = headerOverflowProblems(containers, items, size.width);
        check(
          problems.length === 0,
          `${label}: 위쪽 바 넘침 없음 (항목 ${items.length}개, ${containers.map((c) => `${c.sel} ${c.scrollWidth}/${c.clientWidth}`).join(', ')})${problems.length ? ' — ' + problems.join(', ') : ''}`,
        );
        await noHorizontalScroll(page, size, label);
        if (i === 0) {
          const file = join(OUT, headerShotName(size.name, state.slug));
          await page.screenshot({ path: file });
          shots.push(file);
        }
      }
      check(errors.length === 0, `${size.name} 위쪽 바 · ${state.label}: 콘솔 오류 없음${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
    } catch (err) {
      fail(`${size.name} 위쪽 바 · ${state.label}: 확인 실패 (${err?.message ?? err})`);
    } finally {
      await context.close();
    }
  }
}

// 로그인이 필요한 화면(/me)에 비로그인으로 가면 로그인 화면으로 옮겨지는지 확인해요.
// 캡처는 하지 않아요(스크린샷 장수 SIZES.length × PAGES.length에 들어가지 않음).
async function checkLoginRedirects(context, base, size) {
  const page = await context.newPage();
  for (const { from, to } of LOGIN_REDIRECTS) {
    const label = `${size.name} ${from} (비로그인 이동)`;
    console.log(`\n${label}`);
    try {
      await page.context().clearCookies();
      await page.goto(base + from, { waitUntil: 'networkidle' });
      const url = page.url();
      check(isLoginRedirect(url, to), `${label}: ${to}로 이동 (도착 ${url.replace(base, '')})`);
      const form = await page.locator('#login-id').count();
      check(form === 1, `${label}: 로그인 폼 보임 (${form}개)`);
      await noHorizontalScroll(page, size, label);
    } catch (err) {
      fail(`${label}: 확인 실패 (${err?.message ?? err})`);
    }
  }
  await page.close();
}

// ── 첫 진입 게이트(lib/entry-gate.ts·components/EntryGate.tsx) ──
// 기억 없는 새 컨텍스트(newPassContext가 아님)로 확인해요. 실패 라벨 앞머리 '게이트'로 헬퍼 누락(기존 검사 쪽 실패)과 구분해요.
const GUEST_BUTTON = 'button[data-guest-entry]';

function gateContext(browser, size) {
  return browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: size.name === 'mobile', hasTouch: size.name === 'mobile' });
}

const hasGateAttr = (page) => page.evaluate((a) => document.documentElement.hasAttribute(a), ENTRY_GATE_ATTR);

async function visible(page, selector) {
  try {
    await page.locator(selector).first().waitFor({ state: 'visible', timeout: WAIT_MS });
    return await page.locator(selector).first().isVisible();
  } catch {
    return false;
  }
}

/** 이동이 끝난 뒤 잠깐 더 기다려 늦게 /login으로 가지 않는지 봐요. */
async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(500);
}

async function checkEntryGate(browser, base, size) {
  const lessons = allLessons();
  const first = `/learn/${lessons[0].id}?level=beginner`;
  const other = `/learn/${lessons[1].id}`;
  for (const from of ['/', first]) {
    const label = `${size.name} 게이트 ${from}`;
    console.log(`\n${label}`);
    const context = await gateContext(browser, size);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err?.message ?? err}`));
    let stage = '로그인 화면 도착';
    try {
      await page.goto(base + from, { waitUntil: 'domcontentloaded' });
      await page.waitForURL((u) => u.pathname === '/login', { timeout: WAIT_MS }).catch(() => {});
      const url = page.url();
      check(isLoginRedirect(url, `/login?next=${encodeURIComponent(from)}`), `${label}: /login?next=${from} 도착 (도착 ${url.replace(base, '')})`);
      await settle(page);
      check(!(await hasGateAttr(page)), `${label}: /login에서 html[${ENTRY_GATE_ATTR}] 속성 없음 (속성 남음이면 실패)`);
      check(await visible(page, '#login-id'), `${label}: 로그인 폼 보임`);
      check(await visible(page, GUEST_BUTTON), `${label}: 게스트 버튼 보임`);
      await noHorizontalScroll(page, size, `${label}(로그인 화면)`);
      stage = '게스트 버튼';
      await page.locator(GUEST_BUTTON).first().click();
      const want = new URL(from, base);
      await page.waitForURL((u) => u.pathname === want.pathname && u.search === want.search, { timeout: WAIT_MS }).catch(() => {});
      await settle(page);
      const back = new URL(page.url());
      check(back.pathname + back.search === from, `${label}: 게스트 버튼 → ${from} 도착 (도착 ${back.pathname + back.search})`);
      check(!(await hasGateAttr(page)), `${label}: 게스트 뒤 html[${ENTRY_GATE_ATTR}] 속성 없음`);
      check(await visible(page, 'main'), `${label}: 게스트 뒤 본문 보임`);
      const pass = await page.evaluate((k) => sessionStorage.getItem(k), ENTRY_PASS_KEY);
      check(pass === 'guest', `${label}: 탭 기억 'guest' (${pass})`);
      stage = '다른 레슨 이동';
      await page.goto(base + other, { waitUntil: 'domcontentloaded' });
      await settle(page);
      const moved = new URL(page.url());
      check(moved.pathname === other, `${label}: 다른 레슨 ${other}은 /login으로 안 감 (도착 ${moved.pathname + moved.search})`);
      check(!(await hasGateAttr(page)), `${label}: 다른 레슨에서 html[${ENTRY_GATE_ATTR}] 속성 없음`);
      check(await visible(page, 'main'), `${label}: 다른 레슨 본문 보임`);
      check(errors.length === 0, `${label}: 페이지 오류 없음${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
    } catch (err) {
      fail(`${label}: ${stage} 단계에서 확인 실패 (${err?.message ?? err})`);
    } finally {
      await context.close();
    }
  }
  // 예외 경로: 기억 없이도 이동 없음·속성 없음
  const context = await gateContext(browser, size);
  const page = await context.newPage();
  try {
    for (const path of ['/terms', '/privacy']) {
      const label = `${size.name} 게이트 예외 ${path}`;
      console.log(`\n${label}`);
      try {
        await page.goto(base + path, { waitUntil: 'domcontentloaded' });
        await settle(page);
        const at = new URL(page.url()).pathname;
        check(at === path, `${label}: 이동 없음 (도착 ${at})`);
        check(!(await hasGateAttr(page)), `${label}: html[${ENTRY_GATE_ATTR}] 속성 없음`);
        check(await visible(page, 'main'), `${label}: 본문 보임`);
      } catch (err) {
        fail(`${label}: 확인 실패 (${err?.message ?? err})`);
      }
    }
  } finally {
    await context.close();
  }
}

// DATABASE_URL 빈 값 서버의 /login(저장 준비 중 안내)에서도 게스트 버튼으로 빠져나갈 수 있는지 확인해요.
async function checkSaveUnavailableGuest(browser, base, size) {
  const label = `${size.name} 게이트 저장 준비 중 /login?next=/`;
  console.log(`\n${label}`);
  if (!base) {
    fail(`${label}: 서버를 띄우지 못해 확인하지 못했어요`);
    return;
  }
  const context = await gateContext(browser, size);
  const page = await context.newPage();
  try {
    await page.goto(base + '/login?next=/', { waitUntil: 'networkidle' });
    const want = STATUS_TEXT.saveUnavailable.title;
    const h1 = ((await page.locator('h1').first().textContent()) ?? '').trim();
    check(h1 === want, `${label}: 제목 '${want}' (${h1})`);
    check(await visible(page, GUEST_BUTTON), `${label}: 게스트 버튼 보임`);
    await noHorizontalScroll(page, size, label);
    await page.locator(GUEST_BUTTON).first().click();
    await page.waitForURL((u) => u.pathname === '/', { timeout: WAIT_MS }).catch(() => {});
    await settle(page);
    const at = new URL(page.url()).pathname;
    check(at === '/', `${label}: 게스트 버튼 → / 도착, 다시 /login으로 안 감 (도착 ${at})`);
    check(!(await hasGateAttr(page)), `${label}: / 에서 html[${ENTRY_GATE_ATTR}] 속성 없음`);
    check(await visible(page, 'main'), `${label}: / 본문 보임`);
  } catch (err) {
    fail(`${label}: 확인 실패 (${err?.message ?? err})`);
  } finally {
    await context.close();
  }
}

// ── 접근성(4단계 공개 전 마무리) ──
// 페이지마다 lang·제목 순서·그림 대체 텍스트·컨트롤 이름·글자 대비를 재고, Tab으로 옮겨 다니며 포커스 표시를 봐요.
// 새 페이지(깨끗한 상태)로 열어 다른 검사와 섞이지 않게 해요. 캡처는 하지 않아요.
async function checkA11y(context, base, size) {
  // full이면 PAGES + A11Y_EXTRA_PAGES 전부, scoped면 고른 경로만(SELECTION.a11yPaths)
  for (const path of SELECTION.a11yPaths) {
    const label = `${size.name} ${path} (접근성)`;
    console.log(`\n${label}`);
    const page = await context.newPage();
    try {
      await page.goto(base + path, { waitUntil: 'networkidle' });
      const r = await page.evaluate(collectA11y);
      check(r.lang === 'ko', `${label}: html lang="ko" (${r.lang || '없음'})`);
      check(r.title.trim().length > 0, `${label}: 문서 제목 있음`);
      const hp = headingProblems(r.headings.map((h) => h.level));
      check(hp.length === 0, `${label}: 제목 순서 (${r.headings.map((h) => 'h' + h.level).join(' ')})${hp.length ? ' — ' + hp.join(', ') : ''}`);
      check(r.images.length === 0, `${label}: 그림·아이콘 대체 텍스트${r.images.length ? ' — ' + r.images.slice(0, 3).join(' | ') : ''}`);
      check(r.unnamed.length === 0, `${label}: 버튼·링크·입력 이름${r.unnamed.length ? ' — 이름 없음: ' + r.unnamed.slice(0, 5).join(', ') : ''}`);
      const low = contrastFailures(r.samples);
      check(
        low.length === 0,
        `${label}: 글자 대비 ${r.samples.length}곳${low.length ? ' — 미달: ' + low.slice(0, 6).map((f) => `${f.where} '${f.text}' ${f.ratio}:1<${f.need}`).join(' | ') : ''}`,
      );
      // 포커스 표시: 맨 위부터 Tab을 눌러 포커스가 간 요소마다 바깥선·그림자가 보이는지
      const misses = [];
      let moved = 0;
      for (let i = 0; i < FOCUS_TABS; i++) {
        await page.keyboard.press('Tab');
        const st = await page.evaluate(focusState);
        if (!st) continue;
        moved++;
        if (!st.candidates.some(focusVisible)) misses.push(`${st.where} '${st.label}'`);
      }
      check(moved > 0 && misses.length === 0, `${label}: 키보드 포커스 보임 (Tab ${moved}번)${misses.length ? ' — 안 보임: ' + [...new Set(misses)].slice(0, 5).join(', ') : ''}`);
    } catch (err) {
      fail(`${label}: 확인 실패 (${err?.message ?? err})`);
    }
    await page.close();
  }
}

// ── 성능 ──
// 첫 화면 요청 수: 크기마다 새 컨텍스트(캐시 없음)로 PAGES를 열고 networkidle까지 요청을 세요.
async function checkFirstLoad(browser, base, size) {
  const rows = [];
  for (const p of SELECTION.pages) {
    const context = await newPassContext(browser, { viewport: { width: size.width, height: size.height }, isMobile: size.name === 'mobile', hasTouch: size.name === 'mobile' });
    const page = await context.newPage();
    let count = 0;
    page.on('request', () => count++);
    try {
      await page.goto(base + p.path, { waitUntil: 'networkidle' });
      check(count <= BUDGET.firstLoadRequests, `${size.name} ${p.path}: 첫 화면 요청 ${count}개 (예산 ${BUDGET.firstLoadRequests}개)`);
      rows.push(`${p.slug} ${count}개`);
    } catch (err) {
      fail(`${size.name} ${p.path}: 첫 화면 요청 확인 실패 (${err?.message ?? err})`);
    }
    await context.close();
  }
  console.log(`  ${size.name} 첫 화면 요청: ${rows.join(', ')}`);
}

// 레슨 HTML 크기: 레슨 전부를 쿼리 없이 받아 압축 전·gzip 크기를 재요(브라우저 없이 한 번만).
async function checkLessonHtml(base) {
  let maxRaw = { id: '', bytes: 0 };
  let maxGz = { id: '', bytes: 0 };
  let over = 0;
  const lessons = selectedLessons();
  for (const l of lessons) {
    const res = await fetch(`${base}/learn/${l.id}`, { headers: { 'accept-encoding': 'identity' } });
    const body = Buffer.from(await res.arrayBuffer());
    const gz = gzipSync(body).length;
    if (body.length > maxRaw.bytes) maxRaw = { id: l.id, bytes: body.length };
    if (gz > maxGz.bytes) maxGz = { id: l.id, bytes: gz };
    if (!res.ok || kb(body.length) > BUDGET.lessonHtmlKb || kb(gz) > BUDGET.lessonGzipKb) {
      over++;
      fail(`레슨 ${l.id} HTML: ${res.status}, ${kb(body.length)}KB (gzip ${kb(gz)}KB) — 예산 ${BUDGET.lessonHtmlKb}KB (gzip ${BUDGET.lessonGzipKb}KB)`);
    }
  }
  check(
    over === 0,
    `레슨 HTML ${lessons.length}개 크기 예산 안 — 가장 큰 것 ${maxRaw.id} ${kb(maxRaw.bytes)}KB, gzip 가장 큰 것 ${maxGz.id} ${kb(maxGz.bytes)}KB`,
  );
}

function allLessons() {
  const dir = join(ROOT, 'content/lessons');
  const out = [];
  for (const d of readdirSync(dir).sort()) {
    for (const f of readdirSync(join(dir, d)).sort()) if (f.endsWith('.json')) out.push(JSON.parse(readFileSync(join(dir, d, f), 'utf8')));
  }
  return out;
}

/** 범위에서 고른 레슨(SELECTION.lessons가 null이면 전부) */
function selectedLessons() {
  const ids = SELECTION.lessons;
  return ids === null ? allLessons() : allLessons().filter((l) => ids.includes(l.id));
}

// 모든 레슨(content/lessons에서 읽음, scoped면 고른 레슨만) x 수준 x AI 쿼리를 열어 실습 블록(수·제목·via·안내)과 TODO 없음을 검사해요. 스크린샷은 찍지 않아요.
// 레슨마다 페이지를 하나씩 차례로 여는 게 화면 검사 시간의 대부분이라(2026-12 CI: 크기마다 약 370초), 레슨을 갈래(lessonWorkers)로 나눠 동시에 열어요.
// 갈래마다 따로 컨텍스트를 열고 원래 컨텍스트의 쿠키·저장값(storageState)을 복사해 시작 상태를 같게 해요. 레슨 하나는 한 갈래가 처음부터 끝까지 차례로 봐요.
async function checkAllLessons(browser, context, base, size) {
  const sizeName = size.name;
  const lessons = selectedLessons();
  const n = Math.max(1, Math.min(lessonWorkers(process.env, availableParallelism()), lessons.length));
  const state = await context.storageState();
  const queue = [...lessons];
  const counts = { bad: 0, total: 0 };
  const worker = async () => {
    const ctx = await newPassContext(browser, {
      viewport: { width: size.width, height: size.height },
      isMobile: size.name === 'mobile',
      hasTouch: size.name === 'mobile',
      storageState: state,
    });
    const page = await ctx.newPage();
    try {
      for (let lesson = queue.shift(); lesson; lesson = queue.shift()) await checkLessonBlocks(page, base, sizeName, lesson, counts);
    } finally {
      await ctx.close();
    }
  };
  console.log(`  (${lessons.length}개 레슨을 ${n}갈래로)`);
  await Promise.all(Array.from({ length: n }, worker));
  const expected = lessons.length * LEVEL_KEYS.length * 2;   // 레슨 × 수준 × AI 쿼리 2개
  check(counts.total === expected, `${sizeName}: 레슨 순회 조합 ${expected}곳 모두 열어 봄 (${n}갈래)`);
  check(counts.bad === 0, `${sizeName}: 레슨 실습 블록 순회 ${counts.total}곳 (어긋남 ${counts.bad}곳)`);
}

async function checkLessonBlocks(page, base, sizeName, lesson, counts) {
  const providers = JSON.parse(readFileSync(join(ROOT, 'content/providers.json'), 'utf8'));
  const queries = ['chatgpt:free,claude:free,gemini:free', 'none'];
  const report = (msg) => {
    counts.bad++;
    fail(msg);
  };
  {
    const ledes = levelSignals(lesson);
    for (const lv of LEVEL_KEYS) {
      for (const q of queries) {
        counts.total++;
        const label = `${sizeName} ${lesson.id} ${lv} ai=${q}`;
        await page.goto(base + levelPath(lesson.id, lv, q), { waitUntil: 'networkidle' });
        if (!(await levelShows(page, ledes[lv]))) {
          report(`${label}: 수준 본문(explain[0] 또는 형식 3 소제목)이 안 보여요`);
          continue;
        }
        const picked = await page.evaluate(() => {
          try {
            return localStorage.getItem('ait:practice-ai');
          } catch {
            return null;
          }
        });
        const want = expectedPracticeBlocks(lesson, lv, q, providers, picked);
        const blocks = page.locator('section.practice .pr-ai');
        if (want.length > 0) {
          try {
            await page.waitForFunction((n) => document.querySelectorAll('section.practice .pr-ai').length === n, want.length, { timeout: WAIT_MS });
          } catch {
            /* 아래 개수 비교에서 실패로 잡혀요 */
          }
        }
        const got = await blocks.evaluateAll((els) =>
          els.map((el) => {
            const h3 = el.querySelector('h3');
            const title = h3 ? [...h3.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('') : '';
            const small = h3?.querySelector('small');
            const notes = [...el.querySelectorAll('.pr-unverified')];
            return {
              title: title.replace(/\s+/g, ' ').trim(),
              via: small ? small.textContent.replace(/\s+/g, ' ').trim() : null,
              noteCount: notes.length,
              reasons: notes.length ? notes[0].getAttribute('data-unverified') : null,
            };
          }),
        );
        if (got.length !== want.length) {
          report(`${label}: 블록 ${got.length}개, 기대 ${want.length}개`);
          continue;
        }
        const tabs = (await page.locator('section.practice .pr-pick label').allInnerTexts()).map(normalizeText);
        const wantTabs = want[0]?.tabs ?? [];
        if (JSON.stringify(tabs) !== JSON.stringify(wantTabs)) report(`${label}: 탭 '${tabs.join('·')}' ≠ '${wantTabs.join('·')}'`);
        const prompts = await page.locator('section.practice .copy.prompt').count();
        if (prompts > 1) report(`${label}: 프롬프트 복사 상자가 ${prompts}개예요(하나여야 해요)`);
        want.forEach((w, i) => {
          const g = got[i];
          if (g.title !== normalizeText(w.title)) report(`${label} #${i}: 제목 '${g.title}' ≠ '${w.title}'`);
          if (g.via !== w.via) report(`${label} #${i}: via '${g.via}' ≠ '${w.via}'`);
          if (g.noteCount !== w.noteCount) report(`${label} #${i}: 안내 ${g.noteCount}개, 기대 ${w.noteCount}개`);
          else if (w.noteCount === 1 && g.reasons !== w.reasons) report(`${label} #${i}: 안내 이유 '${g.reasons}' ≠ '${w.reasons}'`);
        });
        const text = await page.evaluate(() => document.body.innerText);
        if (text.includes('TODO')) report(`${label}: 화면 글자에 TODO가 있어요`);
      }
    }
  }
}

async function main() {
  // 범위 먼저(서버를 띄우기 전): 스텝 PR은 바뀐 화면만, main으로 가는 PR·SCREENS_FULL=1·scripts/screens 변경은 전체.
  const scope = resolveScope();
  console.log(scopeLine(scope));
  if (scope.mode === 'none') {
    console.log('[screens] 찍을 화면 없음');
    return;
  }
  SELECTION = selectChecks(scope);
  const on = SELECTION.bundles;
  if (scope.mode === 'scoped') {
    const offs = Object.keys(on).filter((k) => !on[k]);
    console.log(`[screens] 고른 화면 ${SELECTION.pages.map((p) => p.slug).join(', ') || '없음'} · 접근성 ${SELECTION.a11yPaths.length}곳 · 꺼진 묶음 ${offs.join(', ') || '없음'}`);
  }
  if (!existsSync(join(ROOT, '.next', 'BUILD_ID'))) {
    console.error('빌드 결과(.next)가 없어요. 먼저 npm run build를 실행해요.');
    process.exitCode = 1;
    return;
  }
  mkdirSync(OUT, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = startServer(port);
  // 기본 서버 + (전체 검사 때) 저장 준비 중 서버·오류 fixture 서버. 끝나면(실패해도) 모두 꺼요.
  const servers = [server];
  const cleanup = () => servers.forEach(stopServer);
  process.on('exit', cleanup);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => (cleanup(), process.exit(1)));

  let browser;
  const saved = [];
  const sheetShots = [];
  const homeShots = [];
  const diagShots = [];
  const updateShots = [];
  const feedbackShotFiles = [];
  const inlineShots = [];
  const headerShots = [];
  const detailShots = [];
  try {
    await waitReady(base, server);
    browser = await chromium.launch();
    if (on.lessonHtml) {
      console.log('\n레슨 HTML 크기');
      await checkLessonHtml(base);
    }
    for (const size of SIZES) {
      if (on.firstLoad) {
        console.log(`\n${size.name} 첫 화면 요청 수`);
        await checkFirstLoad(browser, base, size);
      }
      const a11yContext = await newPassContext(browser, {
        viewport: { width: size.width, height: size.height },
        isMobile: size.name === 'mobile',
        hasTouch: size.name === 'mobile',
      });
      await checkA11y(a11yContext, base, size);
      await a11yContext.close();
    }
    for (const size of QUALITY_ONLY ? [] : SIZES) {
      const context = await newPassContext(browser, {
        viewport: { width: size.width, height: size.height },
        isMobile: size.name === 'mobile',
        hasTouch: size.name === 'mobile',
      });
      const page = await context.newPage();
      // 페이지 콘솔 오류·예외를 모아 페이지마다 '없음'을 확인해요.
      let consoleErrors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err?.message ?? err}`));
      console.log(`\n${size.name} 넘침 판정 시험`);
      await probeOverflowCheck(page, size);
      // full이면 PAGES 전부, scoped면 고른 항목만(항목별 검사는 같아요)
      for (const p of SELECTION.pages) {
        const label = `${size.name} ${p.path}`;
        console.log(`\n${label}`);
        consoleErrors = [];
        const mePromise = page.waitForResponse((r) => new URL(r.url()).pathname === ME_PATH, { timeout: WAIT_MS });
        await page.goto(base + p.path, { waitUntil: 'networkidle' });
        await checkMeResponse(mePromise, label);
        await checkLoginLink(page, label);
        if (p.v3Guide) await swapInV3Guide(page, label);
        await noHorizontalScroll(page, size, label);
        if (p.slug === 'home') await checkHome(page, label, size.name);
        if (size.name === 'mobile' && (p.slug === 'home' || p.lesson === '1-3')) await checkBottomTabs(page, size, label);
        if (p.slug === 'start') await checkStart(page, label);
        if (p.slug === 'about') await checkAbout(page, label);
        if (p.slug === 'progress') await checkProgress(page, label, size.name);
        if (p.account) await checkAccountForm(page, label, p.account);
        if (p.lesson === '3-1') await checkLesson31(page, label, size.name);
        if (p.screenDiagram) await checkScreenDiagram(page, label, size, p.lesson);
        if (p.v3Layout) await checkLessonV3Layout(page, label, size);
        if (p.v3Guide) await checkLessonV3Guide(page, label, size);
        if (p.practiceTabs) await page.locator('section.practice .pr-pick').first().waitFor({ state: 'visible', timeout: WAIT_MS }).catch(() => {});
        if (p.lesson === '1-3') {
          // 스크린샷은 지시한 주소(beginner) 상태로 먼저 찍고, 그다음 네 수준을 바꿔 가며 확인해요.
          await levelShows(page, levelSignals(readLesson('1-3')).beginner);
        }
        const file = join(OUT, shotName(size.name, p.slug));
        await page.screenshot({ path: file, fullPage: true });
        saved.push(file);
        if (p.lesson === '1-3') await checkLesson13(page, base, label, size.name);
        if (p.slug === 'glossary') await checkGlossary(page, label, size.name);
        if (p.practiceTabs) await checkPracticeTabs(page, label, p.practiceTabs);
        if (p.v3Layout) await checkLessonV3Toc(page, label);
        if (p.slug === 'start') await checkStartFlow(page, base, label);
        if (p.slug === 'start') await checkStartSavesToBrowser(context, base, label);
        if (p.slug === 'start') await checkStartDiagnosis(context, base, size, diagShots);
        check(consoleErrors.length === 0, `${label}: 콘솔 오류 없음${consoleErrors.length ? ` (${consoleErrors.slice(0, 3).join(' | ')})` : ''}`);
      }
      if (on.longName) await checkLongName(context, base, size);
      if (on.sheet) await checkSheetFlow(context, base, size, sheetShots);
      if (on.homeFlows) await checkHomeFlows(browser, base, size, homeShots);
      if (on.updateFlows) await checkUpdateFlows(browser, base, size, updateShots);
      if (on.loginRedirects) await checkLoginRedirects(context, base, size);
      if (on.entryGate) await checkEntryGate(browser, base, size);
      if (on.feedback) await checkFeedbackEntries(browser, base, size, feedbackShotFiles);
      if (on.headerStates) await checkHeaderStates(browser, base, size, headerShots);
      if (on.diagramDetail) await checkDiagramDetail(browser, base, size, detailShots);
      if (on.allLessons) {
        console.log(`\n${size.name} 레슨 전체 실습 블록 순회`);
        await checkAllLessons(browser, context, base, size);
      }
      await context.close();
    }
    if (!QUALITY_ONLY) {
      const bases = { main: base, saveUnavailable: null, error: null };
      // 두 번째 서버는 저장 준비 중 게스트 검사(/login 고를 때)·본문 의견 버튼(full)에만 써요.
      if (on.saveUnavailable || on.inlineFeedback) {
        // (b) 저장 준비 중: 같은 빌드를 DATABASE_URL 빈 값(최소 env)으로 다른 포트에 띄워요.
        console.log('\n저장 준비 중 서버(DATABASE_URL 빈 값) 시작');
        try {
          const port2 = await freePort();
          const saveServer = startIsolatedServer(port2, null, 'next:save');
          servers.push(saveServer);
          await waitReady(`http://127.0.0.1:${port2}`, saveServer);
          bases.saveUnavailable = `http://127.0.0.1:${port2}`;
        } catch (err) {
          fail(`저장 준비 중 서버: 시작 실패 (${err?.message ?? err})`);
        }
      }
      // 세 번째 서버(fixture 빌드 = next build 한 번 더)는 full에서만.
      if (on.errorFixture) {
        // (c) 오류 화면: 별도 프로젝트 scripts/screens/error-fixture를 빌드해 띄워요(루트 app/ 아래에 경로를 만들지 않아요).
        console.log('\n오류 화면 fixture 빌드');
        const built = await buildErrorFixture();
        const builtOk = built.code === 0 && !PRERENDER_ERROR.test(built.out);
        check(builtOk, `오류 화면 fixture: next build가 사전 렌더링 오류 없이 끝남 (종료 코드 ${built.code})`);
        if (builtOk) {
          try {
            const port3 = await freePort();
            const fixtureServer = startIsolatedServer(port3, ERROR_FIXTURE, 'next:fixture');
            servers.push(fixtureServer);
            // fixture에는 '/' 페이지가 없어요 — 정상으로 사전 렌더링되는 /boom으로 준비를 확인해요.
            await waitReady(`http://127.0.0.1:${port3}`, fixtureServer, 60000, '/boom');
            bases.error = `http://127.0.0.1:${port3}`;
          } catch (err) {
            fail(`오류 화면 fixture 서버: 시작 실패 (${err?.message ?? err})`);
          }
        }
      }
      if (on.inlineFeedback) for (const size of SIZES) await checkInlineFeedback(browser, size, bases, inlineShots);
      if (on.saveUnavailable) for (const size of SIZES) await checkSaveUnavailableGuest(browser, bases.saveUnavailable, size);
    }
  } catch (err) {
    fail(`실행 오류: ${err?.message ?? err}`);
  } finally {
    if (browser) await browser.close();
    const stopped = await Promise.all(servers.map((s) => stopServerAndWait(s)));
    check(stopped.every(Boolean), `next 서버 ${servers.length}개 모두 꺼짐 (${stopped.filter(Boolean).length}개 꺼짐)`);
  }

  if (QUALITY_ONLY) {
    // 접근성·성능만 돌렸으니 스크린샷 장수는 보지 않아요.
    if (failures.length > 0) process.exitCode = 1;
    console.log(failures.length ? `\n실패 ${failures.length}개` : '\n접근성·성능 점검 통과');
    return;
  }
  // 기대 장수는 고른 묶음 기준(꺼진 묶음 0장, PAGES는 SIZES.length × 고른 PAGES 수). full이면 예전 고정값과 같아야 해요.
  const want = expectedShotCounts(SELECTION);
  if (SELECTION.mode === 'full') {
    const legacy = {
      pages: SIZES.length * PAGES.length,
      sheet: SIZES.length,
      diag: SIZES.length,
      home: SIZES.length * homeFlows(module1Total()).length,
      update: SIZES.length * updateFlows().length,
      feedback: SIZES.reduce((n, s) => n + feedbackShots(s.name).length, 0),
      inline: SIZES.length * Object.values(INLINE_FEEDBACK_PAGES).flat().filter((p) => p.shot).length,
      header: SIZES.length * HEADER_STATES.length,
      diagramDetail: SIZES.length * diagramDetailShots().length,
    };
    const drift = Object.keys(legacy).filter((k) => want[k] !== legacy[k]);
    if (drift.length) fail(`전체 검사 기대 장수가 고정값과 달라요: ${drift.map((k) => `${k} ${want[k]}≠${legacy[k]}`).join(', ')}`);
  }
  console.log(`\n저장한 스크린샷 ${saved.length}장 → ${OUT}`);
  if (saved.length !== want.pages) fail(`스크린샷 ${want.pages}장이어야 해요(${saved.length}장)`);
  console.log(`'내 AI' 시트 스크린샷 ${sheetShots.length}장`);
  // 시트는 크기마다 한 장, 묶음이 꺼지면 0장(want.sheet와 같아요)
  if (sheetShots.length !== SIZES.length * Number(on.sheet)) fail(`시트 스크린샷 ${want.sheet}장이어야 해요(${sheetShots.length}장)`);
  console.log(`수준 진단 스크린샷 ${diagShots.length}장`);
  if (diagShots.length !== want.diag) fail(`수준 진단 스크린샷 ${want.diag}장이어야 해요(${diagShots.length}장)`);
  const homeWant = want.home;
  console.log(`홈 진도 스크린샷 ${homeShots.length}장`);
  if (homeShots.length !== homeWant) fail(`홈 진도 스크린샷 ${homeWant}장이어야 해요(${homeShots.length}장)`);
  const updateWant = want.update;
  console.log(`내용 변경 표시 스크린샷 ${updateShots.length}장`);
  if (updateShots.length !== updateWant) fail(`내용 변경 표시 스크린샷 ${updateWant}장이어야 해요(${updateShots.length}장)`);
  const feedbackWant = want.feedback;
  console.log(`의견 시트 스크린샷 ${feedbackShotFiles.length}장`);
  if (feedbackShotFiles.length !== feedbackWant) fail(`의견 시트 스크린샷 ${feedbackWant}장이어야 해요(${feedbackShotFiles.length}장)`);
  const inlineWant = want.inline;
  console.log(`404·오류 화면 스크린샷 ${inlineShots.length}장`);
  if (inlineShots.length !== inlineWant) fail(`404·오류 화면 스크린샷 ${inlineWant}장이어야 해요(${inlineShots.length}장)`);
  const headerWant = want.header;
  console.log(`위쪽 바 스크린샷 ${headerShots.length}장`);
  if (headerShots.length !== headerWant) fail(`위쪽 바 스크린샷 ${headerWant}장이어야 해요(${headerShots.length}장)`);
  console.log(`도식 칸 설명 스크린샷 ${detailShots.length}장`);
  if (detailShots.length !== want.diagramDetail) fail(`도식 칸 설명 스크린샷 ${want.diagramDetail}장이어야 해요(${detailShots.length}장)`);
  if (failures.length > 0) {
    console.log(`\n실패 ${failures.length}개:`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log('모든 화면 검사 통과');
  }
}

await main();
