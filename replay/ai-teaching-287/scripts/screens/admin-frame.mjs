// 관리 화면 틀(가짜 데이터) 두 크기 확인: CI 화면 검사에는 DB가 없어 /admin을 실제로 열 수 없어요(관리자가 아니면 404).
// 그래서 빌드된 앱의 정적 페이지(/terms — 같은 상단 바·같은 CSS)를 열고, <main> 안을 AdminView(가짜 데이터)를
// 서버 렌더한 HTML로 바꿔 찍어요. 상단 바는 /api/auth/me를 가짜로 돌려줘 관리자 상태('관리' 링크)로 그려요.
// 사용: npm run build && npm run screens:admin   결과: SCREENS_DIR(기본 .screens)에 admin-*.png 4장.
// 검사: 가로 스크롤 없음, 상단 바 항목이 화면 안, '관리' 링크 보임(관리자 상태), 탭 두 개·지금 탭 하나, 콘솔 오류 없음.
// Step 5: 가입자 목록(가짜 가입자 표)·가입자 진도 상세도 찍어요. 표는 1280에서 표, 390에서 줄마다 카드로 접혀야 해요
// (thead 숨김, 칸이 표 밖으로 넘치지 않음).
// Step 6: 가입자 상세 아래 '비밀번호 초기화' 확인 칸(user-reset-confirm)과 임시 비밀번호 한 번 표시(user-reset-done, 지어낸 표시용 값)도 찍고,
// 버튼·임시 비밀번호 칸이 화면 안에 있는지 봐요.
// Step 7: 피드백 탭 가짜 의견 목록(feedback-list: 순위·거르기·의견 카드·처리 상태·쪽 넘기기, 본문에 '<script>' 글자와 줄바꿈)도 찍고,
// 거르기 칸·의견 카드가 화면 안에 있는지, 본문이 글자로만 보이는지(script 요소 없음) 봐요.
// 결과: admin-{users,feedback,users-list,user-detail,user-reset-confirm,user-reset-done,feedback-list}.png × 두 크기 = 14장.
// 2026-12-12: 진짜 관리 경로(admin-routes.mjs)도 열어, 로그인 안 함·가짜 세션 쿠키면 404인지 먼저 봐요. CI `npm run screens`가 이 파일까지 돌려요.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chromium } from '@playwright/test';
import { AdminResetView, AdminUserView, AdminView } from '../../components/AdminView.ts';
import { summarizeProgress } from '../../lib/admin-progress-calc.ts';
import { DEFAULT_FEEDBACK_FILTER } from '../../lib/admin-feedback-calc.ts';
import { SIZES, boxInside } from './checks.mjs';
import { ADMIN_PATHS, lockedOk } from './admin-routes.mjs';

const ROOT = process.cwd();
const OUT = resolve(ROOT, process.env.SCREENS_DIR || '.screens');
const FAKE_ME = { user: { loginId: 'sample01', displayName: '가나다라마바사아자차카타파하가나다라마바' }, admin: true };
const failures = [];
const VIEWER = { displayName: '가짜관리자', loginId: 'fakeboss01' };
// 가짜 가입자(지어낸 이름·아이디). 이름·아이디는 최대 길이(20자)도 섞어 넘침을 봐요.
const FAKE_USERS = [
  { id: '103', displayName: '가나다라마바사아자차카타파하가나다라마바', loginId: 'sample0000000000long', createdAt: '2026-12-03T05:00:00Z', level: 'beginner0', lastSeen: { lessonId: '10-3', seenAt: '2026-12-04T11:20:00Z' }, doneCount: 12 },
  { id: '102', displayName: '가짜학생', loginId: 'sample02', createdAt: '2026-12-02T05:00:00Z', level: 'intermediate', lastSeen: { lessonId: '1-2', seenAt: '2026-12-02T09:00:00Z' }, doneCount: 1 },
  { id: '101', displayName: '기록없음', loginId: 'sample01', createdAt: '2026-12-01T05:00:00Z', level: null, lastSeen: null, doneCount: 0 },
];
const FAKE_DETAIL = {
  tab: 'users',
  viewer: VIEWER,
  detail: {
    user: { id: '103', displayName: FAKE_USERS[0].displayName, loginId: FAKE_USERS[0].loginId, createdAt: FAKE_USERS[0].createdAt, level: 'beginner0' },
    progress: summarizeProgress(
      [
        { lessonId: '1-1', seenAt: '2026-12-03T06:00:00Z', doneAt: '2026-12-03T06:30:00Z' },
        { lessonId: '1-2', seenAt: '2026-12-03T07:00:00Z', doneAt: null },
        { lessonId: '10-3', seenAt: '2026-12-04T11:20:00Z', doneAt: null },
      ],
      [
        { lessonId: '1-1', correct: 1, total: 3, at: '2026-12-03T06:20:00Z', clientId: 'a' },
        { lessonId: '1-1', correct: 3, total: 3, at: '2026-12-03T06:25:00Z', clientId: 'b' },
      ],
    ),
  },
};
// 지어낸 표시용 임시 비밀번호(실제 계정 비밀번호 아님, 16자 최대 폭 글자 섞음).
const FAKE_TEMP = 'WWWWMMMMSAMPLE23';
// 가짜 의견(지어낸 본문). 긴 본문·긴 화면 경로·'<script>' 글자·줄바꿈을 섞어 넘침과 글자 표시를 봐요.
const FAKE_FEEDBACK = [
  {
    id: '205',
    kind: 'confused',
    body: '프롬프트라는 말이 처음 나올 때 무슨 뜻인지 모르겠어요.\n예시를 하나 더 보여 주면 좋겠어요. <script>alert(1)</script>',
    page: '/lessons/1-2',
    lessonId: '1-2',
    level: 'beginner0',
    ai: 'chatgpt,claude,gemini',
    signedIn: true,
    createdAt: '2026-12-04T11:20:00Z',
    handledAt: null,
  },
  {
    id: '204',
    kind: 'wrong',
    body: '가나다라마바사아자차카타파하'.repeat(14),
    page: '/lessons/10-3/a-very-long-path-segment-for-overflow-check',
    lessonId: '10-3',
    level: 'advanced',
    ai: 'claude',
    signedIn: false,
    createdAt: '2026-12-03T09:00:00Z',
    handledAt: null,
  },
  {
    id: '203',
    kind: 'idea',
    body: '홈에서 지난번 본 레슨으로 바로 가는 버튼이 있으면 좋겠어요.',
    page: '/',
    lessonId: null,
    level: null,
    ai: null,
    signedIn: false,
    createdAt: '2026-12-02T01:00:00Z',
    handledAt: '2026-12-02T05:30:00Z',
  },
];
const FEEDBACK_EMPTY = { tab: 'feedback', viewer: VIEWER, items: [], filter: { ...DEFAULT_FEEDBACK_FILTER }, total: 0, pageCount: 1, lessons: [], ranking: [] };
const FEEDBACK_LIST = {
  tab: 'feedback',
  viewer: VIEWER,
  items: FAKE_FEEDBACK,
  filter: { ...DEFAULT_FEEDBACK_FILTER, status: 'all', page: 2 },
  total: 43,
  pageCount: 3,
  lessons: ['1-2', '2-1', '10-3'],
  ranking: [
    { lessonId: '1-2', count: 7 },
    { lessonId: '10-3', count: 3 },
    { lessonId: '2-1', count: 3 },
  ],
};
const VIEWS = [
  { key: 'users', render: () => createElement(AdminView, { data: { tab: 'users', viewer: VIEWER, items: [] } }), empty: 'users', table: null },
  { key: 'feedback', render: () => createElement(AdminView, { data: FEEDBACK_EMPTY }), empty: 'feedback', table: null },
  { key: 'users-list', render: () => createElement(AdminView, { data: { tab: 'users', viewer: VIEWER, items: FAKE_USERS } }), empty: null, table: 'users' },
  { key: 'user-detail', render: () => createElement(AdminUserView, { data: FAKE_DETAIL }), empty: null, table: 'lessons' },
  {
    key: 'user-reset-confirm',
    render: () =>
      createElement(AdminUserView, { data: FAKE_DETAIL, reset: createElement(AdminResetView, { displayName: FAKE_DETAIL.detail.user.displayName, phase: 'confirm' }) }),
    empty: null,
    table: 'lessons',
    reset: 'confirm',
  },
  {
    key: 'user-reset-done',
    render: () =>
      createElement(AdminUserView, {
        data: FAKE_DETAIL,
        reset: createElement(AdminResetView, { displayName: FAKE_DETAIL.detail.user.displayName, phase: 'done', temporaryPassword: FAKE_TEMP }),
      }),
    empty: null,
    table: 'lessons',
    reset: 'done',
  },
  { key: 'feedback-list', render: () => createElement(AdminView, { data: FEEDBACK_LIST }), empty: null, table: null, feedback: true },
];
const check = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failures.push(msg);
};

const freePort = () =>
  new Promise((res, rej) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });

async function main() {
  mkdirSync(OUT, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const bin = join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
  const child = spawn(process.execPath, [bin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: process.platform !== 'win32',
  });
  const browser = await chromium.launch();
  try {
    const until = Date.now() + 60000;
    for (;;) {
      try {
        if ((await fetch(base + '/terms')).ok) break;
      } catch {
        /* 아직 */
      }
      if (Date.now() > until) throw new Error('next start가 준비되지 않았어요');
      await new Promise((r) => setTimeout(r, 300));
    }
    console.log('\n진짜 관리 경로: 관리자가 아니면 404');
    for (const { path } of ADMIN_PATHS) {
      for (const [who, headers] of [['로그인 안 함', {}], ['가짜 세션', { cookie: `sid=${'a'.repeat(64)}` }]]) {
        const res = await fetch(base + path, { headers, redirect: 'manual' });
        check(lockedOk(res.status), `${path} (${who}): 404 (${res.status})`);
      }
    }
    for (const size of SIZES) {
      for (const view of VIEWS) {
        const label = `${size.name} 관리 화면 ${view.key}(가짜 데이터)`;
        console.log(`\n${label}`);
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          isMobile: size.name === 'mobile',
          hasTouch: size.name === 'mobile',
        });
        const page = await context.newPage();
        const errors = [];
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        page.on('pageerror', (e) => errors.push(String(e?.message ?? e)));
        await page.route((u) => u.pathname === '/api/auth/me', (r) =>
          r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FAKE_ME) }),
        );
        // 로그인 상태면 상단 '내 AI'·진도가 계정에서 읽어요 — run.mjs와 같은 가짜 로그인 응답(DB 없음).
        await page.route((u) => u.pathname === '/api/me/profile', (r) =>
          r.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ profile: null, progressEpoch: 0, startedAt: null, loginId: FAKE_ME.user.loginId, sessionTicket: 'f'.repeat(64) }),
          }),
        );
        await page.route((u) => u.pathname === '/api/me/progress', (r) =>
          r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ progress: {}, progressEpoch: 0, startedAt: null }) }),
        );
        await page.goto(base + '/terms', { waitUntil: 'networkidle' });
        const html = renderToStaticMarkup(view.render());
        await page.evaluate((inner) => {
          const main = document.querySelector('main');
          main.className = 'acct-page';
          main.innerHTML = inner;
        }, html);
        await page.locator('header.mast a.admin-link').waitFor({ state: 'visible', timeout: 15000 });
        check(true, `${label}: 상단 바 '관리' 링크 보임(관리자 상태)`);
        const widths = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
        check(widths <= size.width, `${label}: 가로 스크롤 없음 (문서 ${widths}px, 화면 ${size.width}px)`);
        const boxes = await page
          .locator('header.mast .brand, header.mast a.admin-link, header.mast a.who, header.mast a.who-icon')
          .evaluateAll((els) => els.map((el) => ({ cls: String(el.className), ...el.getBoundingClientRect().toJSON() })).filter((b) => b.width > 0));
        const outside = boxes.filter((b) => !boxInside(b, size.width));
        check(outside.length === 0, `${label}: 상단 바 항목이 화면 안 (${boxes.length}개, 넘침 ${outside.map((b) => b.cls).join(', ') || '없음'})`);
        const tabs = await page.locator('nav.admin-tabs a').count();
        const current = await page.locator('nav.admin-tabs a[aria-current="page"]').count();
        const marked = await page.locator('nav.admin-tabs a[aria-current]').count();
        check(tabs === 2 && (current === 1 || (view.key.startsWith('user-') && marked === 1)), `${label}: 탭 2개, 지금 탭 1개 (${tabs}, ${current}, ${marked})`);
        if (view.empty) check((await page.locator(`[data-admin-empty="${view.empty}"]`).count()) === 1, `${label}: 빈 상태 안내`);
        if (view.table) {
          const t = await page.locator(`table.admin-table-${view.table}`).evaluate((table) => {
            const tb = table.getBoundingClientRect();
            const cells = [...table.querySelectorAll('tbody th, tbody td')].map((c) => c.getBoundingClientRect());
            const head = table.querySelector('thead').getBoundingClientRect();
            const rows = [...table.querySelectorAll('tbody tr')].map((r) => getComputedStyle(r).display);
            return {
              right: tb.right,
              overflow: cells.filter((c) => c.right > tb.right + 0.5 || c.left < tb.left - 0.5).length,
              headVisible: head.height > 2,
              rowDisplay: [...new Set(rows)],
              wide: table.scrollWidth > table.clientWidth + 1,
            };
          });
          check(t.right <= size.width && t.overflow === 0 && !t.wide, `${label}: 표 칸이 화면·표 안 (넘침 ${t.overflow})`);
          if (size.name === 'mobile') check(!t.headVisible && t.rowDisplay.join() === 'block', `${label}: 모바일에서 카드로 접힘 (줄 ${t.rowDisplay.join()})`);
          else check(t.headVisible && t.rowDisplay.join() === 'table-row', `${label}: 데스크톱에서 표 (줄 ${t.rowDisplay.join()})`);
        }
        if (view.reset) {
          const sel = view.reset === 'done' ? '[data-reset-phase="done"] .code code, [data-reset-phase="done"] button' : '[data-reset-phase="confirm"] button';
          const boxes2 = await page.locator(sel).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
          const out2 = boxes2.filter((b) => !boxInside(b, size.width));
          check(boxes2.length >= 2 && out2.length === 0, `${label}: 초기화 ${view.reset} 칸 버튼·글자가 화면 안 (${boxes2.length}개, 넘침 ${out2.length})`);
          if (view.reset === 'done') {
            const shown = await page.locator('[data-temp-password]').count();
            check(shown === 1, `${label}: 임시 비밀번호 칸 하나`);
          }
        }
        if (view.feedback) {
          const fb = await page.evaluate(() => {
            const rects = (sel) => [...document.querySelectorAll(sel)].map((el) => el.getBoundingClientRect().toJSON());
            return {
              cards: rects('.admin-fb'),
              parts: rects('.admin-fb-filter select, .admin-fb-filter button, .admin-fb-body, .admin-fb-meta dd, .admin-fb-act button, .admin-pager a, .admin-rank-list li'),
              scripts: document.querySelectorAll('main script').length,
              bodyText: document.querySelector('.admin-fb-body')?.textContent ?? '',
              preWrap: getComputedStyle(document.querySelector('.admin-fb-body')).whiteSpace,
            };
          });
          const out3 = [...fb.cards, ...fb.parts].filter((b) => !boxInside(b, size.width));
          check(fb.cards.length === 3 && out3.length === 0, `${label}: 의견 카드 3개·거르기·순위·쪽 넘기기가 화면 안 (넘침 ${out3.length})`);
          check(fb.scripts === 0 && fb.bodyText.includes('<script>alert(1)</script>'), `${label}: 본문 '<script>'는 글자로만 보임`);
          check(fb.preWrap === 'pre-wrap' && fb.bodyText.includes('\n'), `${label}: 본문 줄바꿈 유지`);
          check((await page.locator('[data-handled="false"] button').count()) === 2, `${label}: 미처리 2개에 처리 완료 버튼`);
        }
        await page.screenshot({ path: join(OUT, `${size.name}-admin-${view.key}.png`), fullPage: true });
        check(errors.length === 0, `${label}: 콘솔 오류 없음${errors.length ? ` (${errors[0]})` : ''}`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
    try {
      if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch {
      /* 이미 끝남 */
    }
  }
  if (failures.length) {
    console.log(`\n실패 ${failures.length}개`);
    process.exit(1);
  }
  console.log(`\n관리 화면 검사 통과 (admin-*.png ${SIZES.length * VIEWS.length}장)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
