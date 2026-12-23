// 관리 화면(/admin) 틀과 상단 바 '관리' 링크 — DB 없이 도는 npm test.
// - app/admin 아래 모든 page.tsx가 ADMIN_ROUTES(GET 페이지)에 있고, 각 페이지가 requireAdminPage를 데이터 로더보다 먼저 부른다
// - 로더는 쿠키 없음·설정 비어 있음이면 DB에 닿지 않고 null(데이터 읽기 함수도 안 불림)
// - AdminView가 가짜 데이터로 두 탭 틀(빈 상태 안내)을 그린다
// - adminLinkView: admin이 true일 때만 '관리'
// 세션 종류별(익명·일반·만료·설정만 된 일반·관리자) 실제 판정은 tests/db/admin-pages.test.mjs(CI db 잡).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ADMIN_ROUTES } from '../lib/admin.ts';
import { ADMIN_PAGE_LOADERS, ADMIN_TAB_FETCHERS, loadAdminFeedback, loadAdminHome, loadAdminUser } from '../lib/admin-pages.ts';
import { ADMIN_TABS, AdminView } from '../components/AdminView.ts';
import { ADMIN_LINK, adminLinkView } from '../lib/account-flow.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { DEFAULT_FEEDBACK_FILTER } from '../lib/admin-feedback-calc.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (src) => src.replace(/^\s*\/\/.*$/gm, '');

function pagesUnder(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) pagesUnder(rel, out);
    else if (e.name === 'page.tsx') out.push(rel);
  }
  return out;
}

/** app/admin/feedback/page.tsx → /admin/feedback */
const routeOf = (rel) => '/' + path.posix.dirname(rel).replace(/^app\//, '');

const PAGE_FILES = pagesUnder('app/admin');
const PAGE_ROUTES = ADMIN_ROUTES.filter((r) => r.kind === 'page');

async function withAdminIds(value, fn) {
  const saved = process.env.ADMIN_LOGIN_IDS;
  if (value === undefined) delete process.env.ADMIN_LOGIN_IDS;
  else process.env.ADMIN_LOGIN_IDS = value;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.ADMIN_LOGIN_IDS;
    else process.env.ADMIN_LOGIN_IDS = saved;
  }
}

test('app/admin 아래 모든 page.tsx가 ADMIN_ROUTES의 GET 페이지 항목이고, 항목마다 페이지 파일이 있다', () => {
  assert.ok(PAGE_FILES.length >= 2, `페이지 ${PAGE_FILES.length}개`);
  const listed = new Set(PAGE_ROUTES.map((r) => r.path));
  for (const f of PAGE_FILES) {
    const route = routeOf(f);
    const entry = ADMIN_ROUTES.find((r) => r.path === route);
    assert.ok(entry, `${f} → ${route}가 ADMIN_ROUTES에 없음`);
    assert.equal(entry.method, 'GET', route);
    assert.equal(entry.kind, 'page', route);
    assert.equal(entry.request.body, null, route);
    assert.equal(entry.expect.status, 200, route);
  }
  assert.deepEqual([...listed].sort(), PAGE_FILES.map(routeOf).sort(), 'ADMIN_ROUTES 페이지 항목 = 실제 페이지');
});

test('각 페이지: force-dynamic, requireAdminPage → 데이터 로더 → null이면 notFound 순서', () => {
  for (const f of PAGE_FILES) {
    const src = strip(read(f));
    assert.match(src, /export const dynamic = 'force-dynamic'/, f);
    const guard = src.indexOf('await requireAdminPage()');
    const loader = src.search(/await loadAdmin\w+\(/);
    const nf = src.search(/if \(!data\) notFound\(\)/);
    assert.ok(guard > 0, `${f}: requireAdminPage 호출`);
    assert.ok(loader > 0, `${f}: 페이지 전용 로더 호출`);
    assert.ok(guard < loader, `${f}: requireAdminPage가 로더보다 먼저`);
    assert.ok(loader < nf, `${f}: 로더 결과가 null이면 notFound`);
    // 페이지는 DB·세션을 직접 읽지 않고 로더만 써요
    assert.doesNotMatch(src, /lib\/db|readSession|readAdminSession|cookies\(\)/, f);
  }
  const layout = strip(read('app/admin/layout.tsx'));
  assert.match(layout, /export const dynamic = 'force-dynamic'/);
  assert.doesNotMatch(layout, /loadAdmin|query\(|readSession/, '레이아웃은 데이터를 읽지 않음');
});

test('ADMIN_PAGE_LOADERS·탭 주소가 ADMIN_ROUTES 페이지 항목과 같다', () => {
  const routes = PAGE_ROUTES.map((r) => r.path).sort();
  assert.deepEqual(Object.keys(ADMIN_PAGE_LOADERS).sort(), routes);
  // 탭은 경로 변수가 없는 페이지(목록)만. 상세(/admin/users/[id])는 가입자 탭 아래 화면이에요.
  assert.deepEqual(ADMIN_TABS.map((t) => t.href).sort(), routes.filter((r) => !r.includes('[')));
  assert.ok(routes.includes('/admin/users/[id]'), '가입자 상세가 ADMIN_ROUTES에 있음');
  assert.deepEqual(ADMIN_TABS.map((t) => t.key), ['users', 'feedback']);
});

test('lib/admin-pages.ts: 가드(findAdminSession) 뒤에만 데이터 읽기, 쓰기·readSession 없음', () => {
  const src = strip(read('lib/admin-pages.ts'));
  assert.doesNotMatch(src, /\breadSession\b/);
  assert.doesNotMatch(src, /\b(INSERT|UPDATE|DELETE)\b/);
  assert.doesNotMatch(src, /from\s+['"]next\//, 'next/*는 동적 import만');
  assert.doesNotMatch(src, /password_hash|recovery_hash/, '해시는 읽지 않음');
  const body = src.slice(src.indexOf('export async function loadForAdmin'));
  assert.ok(body.indexOf('findAdminSession(cookieHeader)') < body.indexOf('return fetch(admin)'));
  assert.match(body, /if \(!admin\) return null;/);
});

test('로더: 쿠키 없음·형식 틀림·설정 비어 있음이면 DB에 닿지 않고 null, 데이터 읽기 함수도 안 불림', async () => {
  // DATABASE_URL이 없는 npm test에서 DB에 닿으면 오류로 실패해요.
  const calls = [];
  const spy = (tab) => async () => {
    calls.push(tab);
    return { tab, viewer: { displayName: 'x', loginId: 'x' }, items: [] };
  };
  const fakeSid = `sid=${'a'.repeat(43)}`;
  await withAdminIds('fakeboss01', async () => {
    for (const cookie of [undefined, null, '', 'sid=not-a-token', 'other=1']) {
      assert.equal(await loadAdminHome(cookie, spy('users')), null);
      assert.equal(await loadAdminFeedback(cookie, undefined, spy('feedback')), null);
      assert.equal(await loadAdminUser(cookie, '1', spy('user')), null);
    }
    for (const load of Object.values(ADMIN_PAGE_LOADERS)) assert.equal(await load(undefined, { id: '1' }), null);
  });
  for (const ids of [undefined, '', ' , ']) {
    await withAdminIds(ids, async () => {
      // 모양이 맞는 쿠키여도 설정이 비면 DB에 묻지 않아요
      assert.equal(await loadAdminHome(fakeSid, spy('users')), null);
      assert.equal(await loadAdminFeedback(fakeSid, undefined, spy('feedback')), null);
      assert.equal(await loadAdminUser(fakeSid, '1', spy('user')), null);
    });
  }
  assert.deepEqual(calls, []);
});

test('기본 탭 데이터 읽기: 두 탭 모두 DB 조회 함수(가입자 tests/db/admin-progress.test.mjs, 피드백 tests/db/admin-feedback.test.mjs)', () => {
  assert.equal(typeof ADMIN_TAB_FETCHERS.users, 'function');
  assert.equal(typeof ADMIN_TAB_FETCHERS.feedback, 'function');
});

test('AdminView: 가짜 데이터로 두 탭 틀을 그린다(지금 탭 표시·빈 상태 안내·자기 이름)', () => {
  const t = UI_TEXT.admin;
  for (const tab of ['users', 'feedback']) {
    const viewer = { displayName: '가짜관리자', loginId: 'fakeboss01' };
    const data =
      tab === 'users'
        ? { tab, viewer, items: [] }
        : { tab, viewer, items: [], filter: { ...DEFAULT_FEEDBACK_FILTER }, total: 0, pageCount: 1, lessons: [], ranking: [] };
    const html = renderToStaticMarkup(createElement(AdminView, { data }));
    assert.match(html, new RegExp(`<h1>${t.title}</h1>`));
    assert.match(html, /<p class="lede">/);
    assert.match(html, /<b>가짜관리자<\/b>/);
    assert.match(html, new RegExp(`<nav class="admin-tabs" aria-label="${t.tabsLabel}">`));
    for (const x of ADMIN_TABS) assert.ok(html.includes(`href="${x.href}"`), x.href);
    const current = [...html.matchAll(/<a href="([^"]+)" aria-current="page">/g)].map((m) => m[1]);
    assert.deepEqual(current, [ADMIN_TABS.find((x) => x.key === tab).href], '지금 탭 하나만 aria-current');
    assert.match(html, new RegExp(`data-admin-tab="${tab}"`));
    assert.match(html, new RegExp(`<h2 id="admin-${tab}-h">${t[tab].heading}</h2>`));
    assert.ok(html.includes(t[tab].empty), '빈 상태 안내');
    assert.doesNotMatch(html, /fakeboss01/, '아이디는 화면에 그리지 않음');
  }
});

test('adminLinkView: admin이 true이고 로그인했을 때만 관리 링크', () => {
  const user = { loginId: 'sample01', displayName: '테스트' };
  assert.deepEqual(adminLinkView({ user, admin: true }), { href: '/admin', label: '관리' });
  assert.deepEqual(ADMIN_LINK, { href: '/admin', label: '관리' });
  for (const data of [
    { user: null },
    { user: null, admin: true },
    { user },
    { user, admin: false },
    { user, admin: 'true' },
    { user, admin: 1 },
    { admin: true },
    {},
    null,
    undefined,
    'admin',
  ]) {
    assert.equal(adminLinkView(data), null, JSON.stringify(data));
  }
});

test('상단 바 관리 링크: AccountLink(클라이언트)가 /api/auth/me 응답으로 그리고, SiteHeader는 세션·관리자 판정을 읽지 않는다', () => {
  const link = read('components/AccountLink.tsx');
  assert.match(link, /^'use client';/);
  assert.match(link, /adminLinkView\(data\)/);
  assert.match(read('components/AccountLinkView.ts'), /className: 'admin-link'/);
  const header = read('components/SiteHeader.tsx');
  assert.doesNotMatch(header, /lib\/admin|readAdminSession|isAdminSession/);
  assert.doesNotMatch(link, /lib\/admin['.]/);
});

test('/api/auth/me GET: 유효한 세션에만 admin을 붙이고, 판정은 isAdminSession', () => {
  const src = strip(read('app/api/auth/me/route.ts'));
  const get = src.slice(src.indexOf('export const GET'), src.indexOf('function checkGivenPassword'));
  // 쿠키 없음 → DB 전 200 { user: null }, 무효·만료 → { user: null } + 쿠키 삭제 (기존 계약 그대로)
  assert.match(get, /if \(!readSessionToken\(cookie\)\) return json\(200, \{ user: null \}\);/);
  assert.match(get, /if \(!session\) return json\(200, \{ user: null \}, \{ 'Set-Cookie': clearSessionCookieHeader\(\) \}\);/);
  assert.match(get, /\{ user: publicUser\(session\), admin: await isAdminViewer\(/);
  assert.match(get, /isAdminSession\(await readAdminSession\(cookie\)\)/);
});
