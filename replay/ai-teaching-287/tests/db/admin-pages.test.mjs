// /admin 페이지 로더와 GET /api/auth/me의 admin 값(CI db 잡 전용: npm run test:db, DATABASE_URL 필요).
// 세션 종류: 익명(쿠키 없음) · 일반 · 만료(일반·관리자) · 설정만 된 일반 계정(ADMIN_LOGIN_IDS에 들었지만 발급 표시 없음) · 발급된 관리자.
// 아이디·이름은 모두 지어낸 값, 주소는 문서용 대역(2001:db8::/32). 발급 비밀번호 평문은 변수로만 쓰고 출력하지 않는다.
// 규칙: 테스트마다 고유 아이디를 쓰고, 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE, generateSessionToken, hashSessionToken } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import { ADMIN_ROUTES } from '../../lib/admin.ts';
import { ADMIN_PAGE_LOADERS, loadAdminFeedback, loadAdminHome } from '../../lib/admin-pages.ts';
import { issueAdminAccount } from '../../scripts/admin-account.mjs';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as loginRoute from '../../app/api/auth/login/route.ts';
import * as meRoute from '../../app/api/auth/me/route.ts';

const BASE = 'http://localhost:3000';
const uid = (prefix = 'tadp') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::9`;

const createdIds = new Set();
const usedAddrs = new Set();
const savedAdminIds = process.env.ADMIN_LOGIN_IDS;

after(async () => {
  try {
    if (createdIds.size) {
      await query('DELETE FROM users WHERE login_id = ANY($1)', [[...createdIds]]);
      await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...createdIds].map(idKey)]);
    }
    if (usedAddrs.size) await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...usedAddrs].map(ipKey)]);
  } finally {
    if (savedAdminIds === undefined) delete process.env.ADMIN_LOGIN_IDS;
    else process.env.ADMIN_LOGIN_IDS = savedAdminIds;
    await closeDb();
  }
});

beforeEach(() => {
  delete process.env.ADMIN_LOGIN_IDS;
});

const setAdmins = (...ids) => {
  process.env.ADMIN_LOGIN_IDS = ids.join(',');
};

function newId() {
  const id = uid();
  createdIds.add(id);
  return id;
}

function request(path, method, { body, cookie } = {}) {
  const addr = uaddr();
  usedAddrs.add(addr);
  const h = { origin: BASE, 'x-forwarded-for': addr };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (cookie) h.cookie = cookie;
  return new Request(`${BASE}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function call(fn, req) {
  const res = await fn(req);
  const text = await res.text();
  return { res, status: res.status, text, data: text ? JSON.parse(text) : null };
}

const sidFrom = (res) => {
  const m = (res.headers.get('set-cookie') ?? '').match(new RegExp(`^${SESSION_COOKIE}=([^;]+)`));
  return m ? `${SESSION_COOKIE}=${m[1]}` : null;
};

async function signupNormal(loginId) {
  const r = await call(
    signupRoute.POST,
    request('/api/auth/signup', 'POST', { body: { displayName: '테스트', loginId, password: 'fake-pass-123', agreeTerms: true } }),
  );
  assert.equal(r.status, 201, r.text);
  return sidFrom(r.res);
}

async function login(loginId, password) {
  const r = await call(loginRoute.POST, request('/api/auth/login', 'POST', { body: { loginId, password } }));
  assert.equal(r.status, 200);
  return sidFrom(r.res);
}

const me = (cookie) => call(meRoute.GET, request('/api/auth/me', 'GET', { cookie }));

const userRow = async (loginId) =>
  (await query('SELECT id, display_name, password_hash, recovery_hash, admin_issued_at FROM users WHERE login_id = $1', [loginId])).rows[0];
const sessionRows = async (userId) =>
  (await query('SELECT token_hash, expires_at FROM sessions WHERE user_id = $1 ORDER BY token_hash', [userId])).rows.map(
    (r) => `${r.token_hash}@${new Date(r.expires_at).toISOString()}`,
  );

/** 만료된 세션 행을 직접 넣는다. 로그인(createSession)은 만료 행을 지우므로 로그인을 모두 끝낸 뒤에 불러요. */
async function expiredSession(userId) {
  const token = generateSessionToken();
  await query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() - interval '1 minute')`, [
    hashSessionToken(token),
    userId,
  ]);
  return { cookie: `${SESSION_COOKIE}=${token}`, tokenHash: hashSessionToken(token) };
}

/**
 * 세션 종류 다섯 가지를 만든다: 일반 · 설정만 된 일반 · 발급된 관리자(+ 각자의 만료 세션).
 * 만든 뒤 ADMIN_LOGIN_IDS = [관리자, 설정만 된 일반].
 */
async function makeAccounts() {
  const adminId = newId();
  const normalId = newId();
  const listedId = newId();
  setAdmins(adminId);
  const normalCookie = await signupNormal(normalId);
  const listedCookie = await signupNormal(listedId); // 설정에 넣기 전에 공개 가입(설정 뒤엔 예약돼 가입 안 됨)
  const issued = await issueAdminAccount({ loginId: adminId });
  const adminCookie = await login(adminId, issued.password);
  setAdmins(adminId, listedId);
  const rows = { admin: await userRow(adminId), normal: await userRow(normalId), listed: await userRow(listedId) };
  assert.ok(rows.admin.admin_issued_at instanceof Date);
  assert.equal(rows.normal.admin_issued_at, null);
  assert.equal(rows.listed.admin_issued_at, null);
  const expiredNormal = await expiredSession(rows.normal.id);
  const expiredAdmin = await expiredSession(rows.admin.id);
  const expiredListed = await expiredSession(rows.listed.id);
  return {
    ids: { adminId, normalId, listedId },
    rows,
    cookies: {
      admin: adminCookie,
      normal: normalCookie,
      listed: listedCookie,
      expiredNormal: expiredNormal.cookie,
      expiredAdmin: expiredAdmin.cookie,
      expiredListed: expiredListed.cookie,
    },
    expiredHashes: [expiredNormal.tokenHash, expiredAdmin.tokenHash, expiredListed.tokenHash],
  };
}

async function snapshot(acc) {
  const out = {};
  for (const [k, id] of Object.entries(acc.ids)) {
    const u = await userRow(id);
    out[k] = { user: JSON.stringify(u), sessions: await sessionRows(u.id) };
  }
  return out;
}

// ---------- GET /api/auth/me ----------
test('GET /api/auth/me: 쿠키 없음 → DB에 닿지 않고 200 { user: null }(admin 없음)', async () => {
  // 풀을 닫고 DATABASE_URL을 지운 채 부른다 — DB에 닿으면 설정 오류로 500이 된다.
  const savedUrl = process.env.DATABASE_URL;
  await closeDb();
  delete process.env.DATABASE_URL;
  try {
    setAdmins('fakeboss01');
    for (const cookie of [undefined, 'sid=not-a-token', 'other=1']) {
      const r = await me(cookie);
      assert.equal(r.status, 200);
      assert.deepEqual(r.data, { user: null });
      assert.equal(r.res.headers.get('set-cookie'), null);
    }
  } finally {
    process.env.DATABASE_URL = savedUrl;
  }
});

test('GET /api/auth/me: 만료 세션 → 200 { user: null } + 쿠키 삭제(관리자·일반 모두), 일반·설정만 → admin false, 발급된 관리자 → admin true', async () => {
  const acc = await makeAccounts();
  const { cookies, ids } = acc;

  const a = await me(cookies.admin);
  assert.equal(a.status, 200);
  assert.deepEqual(a.data, { user: { loginId: ids.adminId, displayName: acc.rows.admin.display_name }, admin: true });

  const n = await me(cookies.normal);
  assert.deepEqual(n.data, { user: { loginId: ids.normalId, displayName: '테스트' }, admin: false });

  const l = await me(cookies.listed);
  assert.deepEqual(l.data, { user: { loginId: ids.listedId, displayName: '테스트' }, admin: false }, '설정만 된 일반 계정은 관리자 아님');

  for (const k of ['expiredNormal', 'expiredAdmin', 'expiredListed']) {
    const r = await me(cookies[k]);
    assert.equal(r.status, 200, k);
    assert.deepEqual(r.data, { user: null }, k);
    assert.match(r.res.headers.get('set-cookie') ?? '', new RegExp(`^${SESSION_COOKIE}=;.*Max-Age=0`), k);
  }

  // 응답에 해시·토큰이 없음
  for (const r of [a, n, l]) assert.doesNotMatch(r.text, /hash|scrypt|token/i);

  // 설정에서 빠지면 발급된 관리자도 admin false
  setAdmins(ids.listedId);
  assert.equal((await me(cookies.admin)).data.admin, false);
  setAdmins();
  assert.equal((await me(cookies.admin)).data.admin, false);
});

// ---------- /admin 페이지 로더 ----------
test('/admin 로더: 익명·일반·만료·설정만 된 일반 계정이면 null, 데이터 읽기 없음, DB 쓰기 없음(만료 세션 행 유지)', async () => {
  const acc = await makeAccounts();
  const { cookies } = acc;
  const before = await snapshot(acc);
  const calls = [];
  const spy = (tab) => async (admin) => {
    calls.push(tab);
    return { tab, viewer: { displayName: admin.displayName, loginId: admin.loginId }, items: [] };
  };

  const denied = {
    anonymous: undefined,
    normal: cookies.normal,
    listed: cookies.listed,
    expiredNormal: cookies.expiredNormal,
    expiredAdmin: cookies.expiredAdmin,
    expiredListed: cookies.expiredListed,
  };
  for (const [kind, cookie] of Object.entries(denied)) {
    assert.equal(await loadAdminHome(cookie, spy('users')), null, kind);
    assert.equal(await loadAdminFeedback(cookie, undefined, spy('feedback')), null, kind);
    // ADMIN_ROUTES의 모든 페이지 항목의 로더도
    for (const r of ADMIN_ROUTES.filter((x) => x.kind === 'page')) {
      const load = ADMIN_PAGE_LOADERS[r.path];
      assert.ok(load, `${r.path} 로더`);
      assert.equal(await load(cookie, { id: String(acc.rows.normal.id) }), null, `${kind} ${r.path}`);
    }
  }
  assert.deepEqual(calls, [], '가드에 걸리면 데이터 읽기 함수가 불리지 않음');

  const afterRows = await snapshot(acc);
  assert.deepEqual(afterRows, before, 'users·sessions 그대로');
  const left = await query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = ANY($1)', [acc.expiredHashes]);
  assert.equal(left.rows[0].n, 3, '만료 세션 행 세 개 모두 남음');
});

test('/admin 로더: 발급된 관리자 쿠키로는 탭 데이터를 돌려주고(해시 없음), 설정에서 빠지면 null', async () => {
  const acc = await makeAccounts();
  const { cookies, ids } = acc;
  const before = await snapshot(acc);

  const home = await loadAdminHome(cookies.admin);
  assert.equal(home.tab, 'users');
  assert.deepEqual(home.viewer, { displayName: acc.rows.admin.display_name, loginId: ids.adminId });
  // 가입자 목록(Step 5): 이 테스트가 만든 계정이 들어 있어요(다른 테스트 행도 있을 수 있어 포함만 확인)
  const listed = new Set(home.items.map((u) => u.loginId));
  for (const id of Object.values(ids)) assert.ok(listed.has(id), id);
  const fb = await loadAdminFeedback(cookies.admin);
  // 피드백 탭(Step 7): 기본 필터(미처리 1쪽)로 의견 목록·레슨 선택지·순위를 돌려줘요(내용은 tests/db/admin-feedback.test.mjs)
  assert.equal(fb.tab, 'feedback');
  assert.deepEqual(fb.viewer, { displayName: acc.rows.admin.display_name, loginId: ids.adminId });
  assert.deepEqual(fb.filter, { kind: null, lesson: null, status: 'open', page: 1 });
  assert.ok(Array.isArray(fb.items) && Array.isArray(fb.lessons) && Array.isArray(fb.ranking));
  assert.ok(fb.items.every((i) => i.handledAt === null), '기본은 미처리만');
  // 경로 변수는 ADMIN_ROUTES params 설명대로 가짜 대상 사용자 id로 채워요
  const params = { id: String(acc.rows.normal.id) };
  for (const r of ADMIN_ROUTES.filter((x) => x.kind === 'page')) {
    const data = await ADMIN_PAGE_LOADERS[r.path](cookies.admin, params);
    assert.ok(data, r.path);
    assert.doesNotMatch(JSON.stringify(data), /hash|scrypt/i, r.path);
  }
  assert.deepEqual(await snapshot(acc), before, '읽기만 함');

  setAdmins(ids.listedId);
  assert.equal(await loadAdminHome(cookies.admin), null, '설정에서 빠지면 관리자 아님');
  setAdmins();
  assert.equal(await loadAdminFeedback(cookies.admin), null, '설정이 비면 아무도 관리자 아님');
});
