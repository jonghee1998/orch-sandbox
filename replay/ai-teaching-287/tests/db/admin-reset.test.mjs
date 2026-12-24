// 관리자 비밀번호 초기화 POST /api/admin/users/[id]/reset-password (CI db 잡 전용: npm run test:db, DATABASE_URL 필요).
// 세션 종류: 익명 · 일반 · 만료(일반·관리자·설정만) · 설정만 된 일반 계정(ADMIN_LOGIN_IDS에 들었지만 발급 표시 없음) · 발급된 관리자.
// 아이디·이름은 모두 지어낸 값, 주소는 문서용 대역(2001:db8::/32).
// 임시 비밀번호·발급 비밀번호·복구 코드 평문은 변수로만 쓰고 출력하지 않는다(assert 메시지에도 넣지 않음).
// 규칙: 테스트마다 고유 아이디를 쓰고, 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE, destroyAllSessions, generateSessionToken, hashSessionToken } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import { createSessionIfPasswordUnchanged, findUserByLoginId } from '../../lib/auth/account.ts';
import { ADMIN_ROUTES } from '../../lib/admin.ts';
import { TEMP_PASSWORD_RE, resetUserPassword } from '../../lib/admin-reset.ts';
import { issueAdminAccount } from '../../scripts/admin-account.mjs';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as loginRoute from '../../app/api/auth/login/route.ts';
import * as meRoute from '../../app/api/auth/me/route.ts';
import * as recoverRoute from '../../app/api/auth/recover/route.ts';
import * as resetRoute from '../../app/api/admin/users/[id]/reset-password/route.ts';
import * as handledRoute from '../../app/api/admin/feedback/[id]/handled/route.ts';

const BASE = 'http://localhost:3000';
const RESET_PATH = '/api/admin/users/[id]/reset-password';
/** ADMIN_ROUTES의 API 항목 → 핸들러. 새 관리자 API를 더하면 여기에도 더해요(아래 테스트가 빠진 걸 잡아요). */
// 처리 완료(POST /api/admin/feedback/[id]/handled)의 의견 쪽 무변화는 tests/db/admin-feedback.test.mjs가 따로 확인해요.
const API_HANDLERS = { [`POST ${RESET_PATH}`]: resetRoute.POST, 'POST /api/admin/feedback/[id]/handled': handledRoute.POST };

const uid = (prefix = 'tars') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::a`;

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

/** 표준 Request. origin: 기본은 같은 출처, null이면 보내지 않음. */
function request(path, method, { body, cookie, origin = BASE, contentType = 'application/json' } = {}) {
  const addr = uaddr();
  usedAddrs.add(addr);
  const h = { 'x-forwarded-for': addr };
  if (origin) h.origin = origin;
  if (body !== undefined && contentType) h['content-type'] = contentType;
  if (cookie) h.cookie = cookie;
  return new Request(`${BASE}${path}`, { method, headers: h, body: body === undefined ? undefined : body });
}

async function call(fn, req, ctx) {
  const res = await fn(req, ctx);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { res, status: res.status, text, data };
}

const sidFrom = (res) => {
  const m = (res.headers.get('set-cookie') ?? '').match(new RegExp(`^${SESSION_COOKIE}=([^;]+)`));
  return m ? `${SESSION_COOKIE}=${m[1]}` : null;
};

const PASSWORD = 'fake-pass-123';

async function signupNormal(loginId) {
  const r = await call(
    signupRoute.POST,
    request('/api/auth/signup', 'POST', { body: JSON.stringify({ displayName: '테스트', loginId, password: PASSWORD, agreeTerms: true }) }),
  );
  assert.equal(r.status, 201, '가입');
  return { cookie: sidFrom(r.res), recoveryCode: r.data.recoveryCode };
}

/** 로그인. 비밀번호 평문은 assert 메시지에 넣지 않아요. */
async function login(loginId, password) {
  const r = await call(loginRoute.POST, request('/api/auth/login', 'POST', { body: JSON.stringify({ loginId, password }) }));
  return { status: r.status, cookie: sidFrom(r.res) };
}

const me = async (cookie) => (await call(meRoute.GET, request('/api/auth/me', 'GET', { cookie, origin: null }))).data;

/** 초기화 API를 ADMIN_ROUTES 항목의 요청 형식(같은 출처 + JSON + 본문 {})으로 부른다. */
function reset(id, cookie, opts = {}) {
  const path = `/api/admin/users/${encodeURIComponent(String(id))}/reset-password`;
  return call(resetRoute.POST, request(path, 'POST', { body: '{}', cookie, ...opts }), { params: Promise.resolve({ id: String(id) }) });
}

const userRow = async (loginId) =>
  (await query('SELECT id, password_hash, recovery_hash, admin_issued_at FROM users WHERE login_id = $1', [loginId])).rows[0];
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
 * 계정 셋: 일반(대상) · 설정만 된 일반 · 발급된 관리자. 일반 대상은 로그인 세션 둘(가입 + 로그인).
 * 만든 뒤 ADMIN_LOGIN_IDS = [관리자, 설정만 된 일반].
 */
async function makeAccounts() {
  const adminId = newId();
  const normalId = newId();
  const listedId = newId();
  setAdmins(adminId);
  const normal = await signupNormal(normalId);
  const second = await login(normalId, PASSWORD);
  assert.equal(second.status, 200);
  const listed = await signupNormal(listedId); // 설정에 넣기 전에 공개 가입(설정 뒤엔 예약돼 가입 안 됨)
  const issued = await issueAdminAccount({ loginId: adminId });
  const adminLogin = await login(adminId, issued.password);
  assert.equal(adminLogin.status, 200);
  setAdmins(adminId, listedId);
  const rows = { admin: await userRow(adminId), normal: await userRow(normalId), listed: await userRow(listedId) };
  assert.ok(rows.admin.admin_issued_at instanceof Date);
  assert.equal(rows.normal.admin_issued_at, null);
  assert.equal(rows.listed.admin_issued_at, null);
  return {
    ids: { adminId, normalId, listedId },
    rows,
    recoveryCode: normal.recoveryCode,
    adminPassword: issued.password,
    cookies: { admin: adminLogin.cookie, normal: normal.cookie, normal2: second.cookie, listed: listed.cookie },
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

// ---------- 관리자 초기화 성공 ----------
test('초기화: 200 no-store { temporaryPassword }만, 대상 세션 모두 무효, 옛 비밀번호 거부, 임시 비밀번호 로그인, 복구 코드 그대로 동작', async () => {
  const acc = await makeAccounts();
  const { cookies, ids, rows } = acc;
  assert.equal((await sessionRows(rows.normal.id)).length, 2);
  assert.equal((await me(cookies.normal)).user.loginId, ids.normalId);
  const adminSessionsBefore = await sessionRows(rows.admin.id);

  const r = await reset(rows.normal.id, cookies.admin);
  assert.equal(r.status, 200);
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
  assert.equal(r.res.headers.get('set-cookie'), null, '관리자 쿠키는 그대로');
  assert.deepEqual(Object.keys(r.data), ['temporaryPassword']);
  const temp = r.data.temporaryPassword;
  assert.ok(TEMP_PASSWORD_RE.test(temp), '임시 비밀번호 모양(16자)');
  assert.doesNotMatch(r.text, /hash|scrypt|recovery/i, '응답에 해시·복구 코드 없음');

  const after1 = await userRow(ids.normalId);
  assert.notEqual(after1.password_hash, rows.normal.password_hash, '비밀번호 해시 바뀜');
  assert.ok(!after1.password_hash.includes(temp), '평문 저장 안 함');
  assert.equal(after1.recovery_hash, rows.normal.recovery_hash, '복구 코드 해시 그대로');
  assert.equal(after1.admin_issued_at, null);
  assert.deepEqual(await sessionRows(rows.normal.id), [], '대상 세션 모두 삭제');
  for (const c of [cookies.normal, cookies.normal2]) assert.equal((await me(c)).user, null, '옛 세션 무효');
  assert.deepEqual(await sessionRows(rows.admin.id), adminSessionsBefore, '관리자 세션은 그대로');

  assert.equal((await login(ids.normalId, PASSWORD)).status, 401, '옛 비밀번호 거부');
  const withTemp = await login(ids.normalId, temp);
  assert.equal(withTemp.status, 200, '임시 비밀번호 로그인');
  assert.equal((await me(withTemp.cookie)).user.loginId, ids.normalId);

  // 복구 코드(가입 때 받은 것)는 그대로 쓸 수 있어요 — 본인 복구 수단 유지
  const rec = await call(
    recoverRoute.POST,
    request('/api/auth/recover', 'POST', {
      body: JSON.stringify({ loginId: ids.normalId, recoveryCode: acc.recoveryCode, newPassword: 'fake-pass-456' }),
    }),
  );
  assert.equal(rec.status, 200, '복구 코드로 복구');
  assert.equal((await login(ids.normalId, 'fake-pass-456')).status, 200);
  assert.equal((await login(ids.normalId, temp)).status, 401, '복구 뒤 임시 비밀번호는 더 안 됨');
});

test('초기화를 두 번: 두 번째 임시 비밀번호만 로그인되고, 그사이 만든 세션도 끊김', async () => {
  const acc = await makeAccounts();
  const { rows, ids, cookies } = acc;
  const first = await reset(rows.normal.id, cookies.admin);
  assert.equal(first.status, 200);
  const s = await login(ids.normalId, first.data.temporaryPassword);
  assert.equal(s.status, 200);
  const second = await reset(rows.normal.id, cookies.admin);
  assert.equal(second.status, 200);
  assert.notEqual(second.data.temporaryPassword, first.data.temporaryPassword);
  assert.equal((await me(s.cookie)).user, null);
  assert.equal((await login(ids.normalId, first.data.temporaryPassword)).status, 401);
  assert.equal((await login(ids.normalId, second.data.temporaryPassword)).status, 200);
});

// ---------- 동시 로그인 ----------
test('동시 로그인: 로그인이 해시를 읽은 뒤 초기화가 커밋되면 그 로그인은 세션을 못 만들고, 먼저 만든 세션은 함께 지워짐', async () => {
  const acc = await makeAccounts();
  const { rows, ids, cookies } = acc;

  // ① 로그인이 비밀번호 확인까지 끝낸 시점(해시를 읽음) → 초기화 커밋 → 로그인의 세션 만들기
  const read = await findUserByLoginId(ids.normalId);
  assert.equal(read.passwordHash, rows.normal.password_hash);
  const r = await reset(rows.normal.id, cookies.admin);
  assert.equal(r.status, 200);
  const late = await createSessionIfPasswordUnchanged(read.id, read.passwordHash);
  assert.equal(late, null, '해시가 달라져 세션을 못 만듦');
  assert.deepEqual(await sessionRows(rows.normal.id), []);

  // ② 로그인이 먼저 세션을 만들고 → 초기화가 커밋되면 그 세션도 지워짐
  const temp1 = r.data.temporaryPassword;
  const read2 = await findUserByLoginId(ids.normalId);
  const early = await createSessionIfPasswordUnchanged(read2.id, read2.passwordHash);
  assert.ok(early, '초기화 전 로그인은 세션을 만듦');
  const r2 = await reset(rows.normal.id, cookies.admin);
  assert.equal(r2.status, 200);
  assert.deepEqual(await sessionRows(rows.normal.id), [], '먼저 만든 세션도 지워짐');
  assert.equal((await login(ids.normalId, temp1)).status, 401);

  // ③ 진짜로 겹치게: 로그인 트랜잭션이 행을 잠근 채 기다리는 동안 초기화를 시작하면 초기화는 기다렸다가 그 세션까지 지움
  const read3 = await findUserByLoginId(ids.normalId);
  const [made, r3] = await Promise.all([
    createSessionIfPasswordUnchanged(read3.id, read3.passwordHash),
    reset(rows.normal.id, cookies.admin),
  ]);
  assert.equal(r3.status, 200);
  // 어느 쪽이 먼저 잠그든 끝에는 살아 있는 대상 세션이 없어요
  assert.deepEqual(await sessionRows(rows.normal.id), [], made ? '로그인이 먼저면 초기화가 지움' : '초기화가 먼저면 로그인이 못 만듦');
});

// ---------- 롤백 ----------
test('세션 삭제가 실패하면 password_hash·세션 모두 그대로(ROLLBACK)', async () => {
  const acc = await makeAccounts();
  const { rows } = acc;
  const before = await snapshot(acc);

  // (a) 세션 삭제 전에 실패
  await assert.rejects(
    resetUserPassword(String(rows.normal.id), {
      destroySessions: async () => {
        throw new Error('fake session delete failure');
      },
    }),
    /fake session delete failure/,
  );
  // (b) 세션을 지운 뒤 실패 — 지운 것도 되돌아와요
  await assert.rejects(
    resetUserPassword(String(rows.normal.id), {
      destroySessions: async (id, client) => {
        const n = await destroyAllSessions(id, client);
        assert.equal(n, 2);
        throw new Error('fake failure after delete');
      },
    }),
    /fake failure after delete/,
  );
  assert.deepEqual(await snapshot(acc), before, 'password_hash·sessions 그대로');
  assert.equal((await login(acc.ids.normalId, PASSWORD)).status, 200, '옛 비밀번호 그대로 로그인');
});

// ---------- 관리자가 아닌 요청 ----------
test('익명·일반·만료·설정만 된 일반 계정 세션: 같은 출처·JSON 본문이어도 404, 대상 password_hash·sessions 변화 없음(만료 세션 행 유지)', async () => {
  const acc = await makeAccounts();
  const { rows, cookies } = acc;
  const expired = {
    expiredNormal: await expiredSession(rows.normal.id),
    expiredAdmin: await expiredSession(rows.admin.id),
    expiredListed: await expiredSession(rows.listed.id),
  };
  const before = await snapshot(acc);
  const denied = {
    anonymous: undefined,
    normal: cookies.normal,
    listed: cookies.listed,
    badShape: `${SESSION_COOKIE}=bad`,
    unknown: `${SESSION_COOKIE}=${generateSessionToken()}`,
    expiredNormal: expired.expiredNormal.cookie,
    expiredAdmin: expired.expiredAdmin.cookie,
    expiredListed: expired.expiredListed.cookie,
  };
  // ADMIN_ROUTES의 모든 API 항목을 그 항목의 요청 형식대로
  const apiRoutes = ADMIN_ROUTES.filter((r) => r.kind === 'api');
  assert.ok(apiRoutes.some((r) => r.method === 'POST' && r.path === RESET_PATH));
  for (const route of apiRoutes) {
    const fn = API_HANDLERS[`${route.method} ${route.path}`];
    assert.ok(fn, `${route.method} ${route.path} 핸들러`);
    assert.equal(route.request.origin, 'same-origin');
    for (const [kind, cookie] of Object.entries(denied)) {
      // 대상은 일반 사용자와 설정만 된 사용자 둘 다
      for (const target of [rows.normal.id, rows.listed.id]) {
        const path = route.path.replace('[id]', String(target));
        const r = await call(
          fn,
          request(path, route.method, { body: route.request.body, cookie, contentType: route.request.contentType }),
          { params: Promise.resolve({ id: String(target) }) },
        );
        assert.equal(r.status, 404, `${kind}`);
        assert.equal(r.res.headers.get('cache-control'), 'no-store', kind);
        assert.equal(r.data?.temporaryPassword, undefined, kind);
        assert.equal(r.res.headers.get('set-cookie'), null, kind);
      }
    }
  }
  assert.deepEqual(await snapshot(acc), before, 'users·sessions 그대로');
  const left = await query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = ANY($1)', [
    Object.values(expired).map((e) => e.tokenHash),
  ]);
  assert.equal(left.rows[0].n, 3, '만료 세션 행 세 개 모두 남음');
});

test('다른 출처(관리자 쿠키라도) 403·Origin 없음 403·JSON 아님 415 — DB 변화 없음', async () => {
  const acc = await makeAccounts();
  const { rows, cookies } = acc;
  const before = await snapshot(acc);
  const cross = await reset(rows.normal.id, cookies.admin, { origin: 'https://evil.example' });
  assert.equal(cross.status, 403);
  assert.equal(cross.res.headers.get('cache-control'), 'no-store');
  assert.equal((await reset(rows.normal.id, cookies.admin, { origin: null })).status, 403);
  assert.equal((await reset(rows.normal.id, cookies.admin, { contentType: 'text/plain' })).status, 415);
  // 다른 출처 + 일반 쿠키도 403(출처 검사가 먼저)
  assert.equal((await reset(rows.normal.id, cookies.normal, { origin: 'https://evil.example' })).status, 403);
  assert.deepEqual(await snapshot(acc), before);
});

test('관리자 대상 거부: 발급된 관리자(자기 자신 포함)·설정에 든 아이디는 403, 없는 id·틀린 id는 404 — 변화 없음', async () => {
  const acc = await makeAccounts();
  const { rows, cookies, ids } = acc;
  // 다른 발급된 관리자도 하나 더
  const otherAdminId = newId();
  setAdmins(ids.adminId, ids.listedId, otherAdminId);
  await issueAdminAccount({ loginId: otherAdminId });
  const other = await userRow(otherAdminId);
  const before = await snapshot(acc);
  const otherBefore = JSON.stringify(other);

  for (const target of [rows.admin.id, other.id, rows.listed.id]) {
    const r = await reset(target, cookies.admin);
    assert.equal(r.status, 403);
    assert.equal(r.res.headers.get('cache-control'), 'no-store');
    assert.equal(r.data.temporaryPassword, undefined);
    assert.match(r.data.error, /발급 스크립트/);
  }
  // 설정에서 빠진 발급 관리자 계정도 admin_issued_at이 있으니 거부
  setAdmins(ids.adminId);
  assert.equal((await reset(other.id, cookies.admin)).status, 403);

  for (const target of ['999999999999', '0', 'abc', '1;DROP', '']) {
    const r = await reset(target, cookies.admin);
    assert.equal(r.status, 404, `없는 대상 ${JSON.stringify(target)}`);
  }
  setAdmins(ids.adminId, ids.listedId);
  assert.deepEqual(await snapshot(acc), before);
  assert.equal(JSON.stringify(await userRow(otherAdminId)), otherBefore);
  assert.equal((await login(ids.adminId, acc.adminPassword)).status, 200, '관리자 비밀번호 그대로');
});
