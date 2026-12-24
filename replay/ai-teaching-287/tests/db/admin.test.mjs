// 관리자 아이디 보호·발급 스크립트·공통 관리자 가드 검사(CI db 잡 전용: npm run test:db, DATABASE_URL 필요).
// route handler·가드·발급 함수를 직접 부른다. 아이디·이름은 모두 지어낸 값, 주소는 문서용 대역(2001:db8::/32)이다.
// 발급 결과의 비밀번호·복구 코드 평문은 변수로만 쓰고 출력하지 않는다(assert 메시지에도 넣지 않음).
// 규칙: 테스트마다 고유 아이디·고유 주소를 쓰고, 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE, generateSessionToken, hashSessionToken } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import { RESERVED_LOGIN_ID_MESSAGE } from '../../lib/auth/validate.ts';
import { requireAdminRequest, readAdminSession } from '../../lib/admin.ts';
import { issueAdminAccount, main as adminMain, AdminIssueError, ISSUE_MESSAGES } from '../../scripts/admin-account.mjs';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as loginRoute from '../../app/api/auth/login/route.ts';
import * as meRoute from '../../app/api/auth/me/route.ts';

const BASE = 'http://localhost:3000';
const uid = (prefix = 'tadm') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::7`;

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

/** 관리자 설정 목록을 바꾼다(가짜 아이디만). */
function setAdmins(...ids) {
  process.env.ADMIN_LOGIN_IDS = ids.join(',');
}

function newId(prefix) {
  const id = uid(prefix);
  createdIds.add(id);
  return id;
}

function request(path, method, { body, cookie, addr } = {}) {
  const h = { origin: BASE };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (addr) {
    usedAddrs.add(addr);
    h['x-forwarded-for'] = addr;
  }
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

const signup = (loginId, password = 'fake-pass-123', addr = uaddr()) =>
  call(signupRoute.POST, request('/api/auth/signup', 'POST', { body: { displayName: '테스트', loginId, password, agreeTerms: true }, addr }));

async function login(loginId, password, addr = uaddr()) {
  const r = await call(loginRoute.POST, request('/api/auth/login', 'POST', { body: { loginId, password }, addr }));
  return { ...r, cookie: sidFrom(r.res) };
}

/** 관리자 가드를 표준 Request로 부른다. 통과면 'pass', 아니면 상태 코드. */
async function guard(cookie) {
  const r = await requireAdminRequest(request('/api/admin/probe', 'POST', { body: {}, cookie }));
  if ('admin' in r) return 'pass';
  assert.equal(r.response.headers.get('cache-control'), 'no-store');
  return r.response.status;
}

const userRow = async (loginId) =>
  (await query('SELECT id, password_hash, recovery_hash, admin_issued_at FROM users WHERE login_id = $1', [loginId])).rows[0];
const sessionHashes = async (userId) =>
  (await query('SELECT token_hash FROM sessions WHERE user_id = $1 ORDER BY token_hash', [userId])).rows.map((r) => r.token_hash);

/** 만료된 세션 행을 직접 넣고 그 쿠키를 돌려준다. */
async function expiredSession(userId) {
  const token = generateSessionToken();
  await query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() - interval '1 minute')`, [
    hashSessionToken(token),
    userId,
  ]);
  return { cookie: `${SESSION_COOKIE}=${token}`, tokenHash: hashSessionToken(token) };
}

/** 발급 함수가 code로 거부하는지. */
async function rejectsWith(promise, code) {
  await assert.rejects(promise, (err) => err instanceof AdminIssueError && err.code === code);
}

// ---------- 공개 가입 예약 ----------
test('관리자 아이디(미발급)로 공개 가입 → 금칙어와 같은 문구로 거부, 행 없음(대소문자·공백 바꿔도)', async () => {
  const id = newId();
  setAdmins(id);
  for (const variant of [id, id.toUpperCase(), `  ${id} `, ` ${id.slice(0, 3).toUpperCase()}${id.slice(3)}\t`]) {
    const r = await signup(variant);
    assert.equal(r.status, 400);
    assert.equal(r.data.error, RESERVED_LOGIN_ID_MESSAGE);
    assert.equal(r.res.headers.get('set-cookie'), null);
  }
  assert.equal(await userRow(id), undefined, '행 없음');
  const attempts = await query('SELECT count(*)::int AS n FROM login_attempts WHERE key = $1', [idKey(id)]);
  assert.equal(attempts.rows[0].n, 0, '시도 제한 전에 거부');

  // 설정에서 빠진 아이디는 평소처럼 가입된다
  setAdmins();
  const ok = await signup(id);
  assert.equal(ok.status, 201, ok.text);
});

test('발급 스크립트로 만든 관리자가 탈퇴 → 같은 아이디 공개 재가입 거부(대소문자·공백 바꿔도), 스크립트로만 재발급', async () => {
  const id = newId();
  setAdmins(id);
  const issued = await issueAdminAccount({ loginId: id });
  assert.equal(issued.status, 'created');
  const lg = await login(id, issued.password);
  assert.equal(lg.status, 200);

  const del = await call(meRoute.DELETE, request('/api/auth/me', 'DELETE', { body: { password: issued.password }, cookie: lg.cookie, addr: uaddr() }));
  assert.equal(del.status, 200, del.text);
  assert.equal(await userRow(id), undefined, '탈퇴로 지워짐');

  for (const variant of [id, id.toUpperCase(), ` ${id}  `]) {
    const r = await signup(variant);
    assert.equal(r.status, 400);
    assert.equal(r.data.error, RESERVED_LOGIN_ID_MESSAGE);
  }
  assert.equal(await userRow(id), undefined, '공개 가입으로 다시 생기지 않음');

  const again = await issueAdminAccount({ loginId: id });
  assert.equal(again.status, 'created');
  assert.ok((await userRow(id)).admin_issued_at instanceof Date);
});

// ---------- 일반 계정과 겹친 아이디 ----------
test('공개 가입한 일반 계정 아이디를 나중에 ADMIN_LOGIN_IDS에 넣어도 404, 발급 스크립트는 거부하고 아무것도 안 바꿈', async () => {
  const id = newId();
  const su = await signup(id, 'fake-pass-123');
  assert.equal(su.status, 201, su.text);
  const oldCookie = sidFrom(su.res);

  setAdmins(id);
  assert.equal(await guard(oldCookie), 404, '기존 세션');
  const lg = await login(id, 'fake-pass-123');
  assert.equal(lg.status, 200);
  assert.equal(await guard(lg.cookie), 404, '새 로그인 세션');

  const before = await userRow(id);
  const beforeSessions = await sessionHashes(before.id);
  assert.equal(beforeSessions.length, 2);
  await rejectsWith(issueAdminAccount({ loginId: id }), 'regular_account');
  await rejectsWith(issueAdminAccount({ loginId: id, reset: true }), 'regular_account');
  const afterRow = await userRow(id);
  assert.equal(afterRow.password_hash, before.password_hash);
  assert.equal(afterRow.recovery_hash, before.recovery_hash);
  assert.equal(afterRow.admin_issued_at, null);
  assert.deepEqual(await sessionHashes(before.id), beforeSessions);

  // 명령줄 실행도 같은 안내로 거부(평문 출력 없음)
  const out = [];
  const err = [];
  const code = await adminMain([id], { out: (s) => out.push(s), err: (s) => err.push(s) });
  assert.equal(code, 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [ISSUE_MESSAGES.regularAccount]);
  assert.match(ISSUE_MESSAGES.regularAccount, /ADMIN_LOGIN_IDS에서 빼고 새 아이디를 골라/);
});

// ---------- 공통 가드 ----------
test('requireAdminRequest: 익명·형식 틀린 쿠키·없는 세션·일반 세션은 404, 발급된 관리자는 통과, 설정에서 빠지면 404', async () => {
  const adminId = newId();
  const userId = newId();
  setAdmins(adminId);
  const issued = await issueAdminAccount({ loginId: adminId });
  const su = await signup(userId);
  assert.equal(su.status, 201, su.text);
  const userCookie = sidFrom(su.res);
  const adminLogin = await login(adminId, issued.password);
  assert.equal(adminLogin.status, 200);

  assert.equal(await guard(undefined), 404, '익명');
  assert.equal(await guard(`${SESSION_COOKIE}=bad`), 404, '형식 틀림');
  assert.equal(await guard(`${SESSION_COOKIE}=${generateSessionToken()}`), 404, '없는 세션');
  assert.equal(await guard(userCookie), 404, '일반 세션');
  assert.equal(await guard(adminLogin.cookie), 'pass', '발급된 관리자');

  const r = await requireAdminRequest(request('/api/admin/probe', 'GET', { cookie: adminLogin.cookie }));
  assert.equal(r.admin.loginId, adminId);
  assert.ok(r.admin.adminIssuedAt instanceof Date);
  assert.ok(!JSON.stringify(r.admin).includes('scrypt$'), '세션 정보에 해시 없음');

  // 설정 목록에서 빠지면(다른 아이디만 남거나 비면) 404
  setAdmins(userId);
  assert.equal(await guard(adminLogin.cookie), 404);
  setAdmins();
  assert.equal(await guard(adminLogin.cookie), 404);
  delete process.env.ADMIN_LOGIN_IDS;
  assert.equal(await guard(adminLogin.cookie), 404);
  // 다시 넣으면 통과(대문자·공백 섞인 설정도 정규화)
  process.env.ADMIN_LOGIN_IDS = ` ${adminId.toUpperCase()} , `;
  assert.equal(await guard(adminLogin.cookie), 'pass');
});

test('만료된 일반·관리자 세션: requireAdminRequest 404이고 sessions 행이 그대로 남음(가드는 DB에 쓰지 않음)', async () => {
  const adminId = newId();
  const userId = newId();
  // 일반 계정은 공개 가입으로 먼저 만든다(설정에 든 아이디는 가입이 예약되므로)
  setAdmins(adminId);
  await issueAdminAccount({ loginId: adminId });
  const su = await signup(userId);
  assert.equal(su.status, 201, su.text);
  // 그 뒤 일반 계정 아이디도 설정에 넣어 '설정에만 든 일반 계정'의 만료 세션까지 확인
  setAdmins(adminId, userId);
  const admin = await userRow(adminId);
  const user = await userRow(userId);

  for (const u of [admin, user]) {
    const exp = await expiredSession(u.id);
    assert.equal(await guard(exp.cookie), 404);
    assert.equal(await readAdminSession(exp.cookie), null);
    const left = await query('SELECT 1 FROM sessions WHERE token_hash = $1', [exp.tokenHash]);
    assert.equal(left.rows.length, 1, '만료 세션 행이 남음');
  }
  // 가드는 시도 기록도 남기지 않음
  const attempts = await query('SELECT count(*)::int AS n FROM login_attempts WHERE key = $1', [idKey(adminId)]);
  assert.equal(attempts.rows[0].n, 0);
});

// ---------- 발급 스크립트 ----------
test('발급 스크립트: 신규 발급 → --reset 없이 재실행 거부 → --reset이면 비밀번호·복구 코드 새로, 세션 모두 삭제', async () => {
  const id = newId();
  setAdmins(id);

  await rejectsWith(issueAdminAccount({ loginId: newId() }), 'not_configured');
  await rejectsWith(issueAdminAccount({ loginId: 'a!' }), 'invalid');

  const first = await issueAdminAccount({ loginId: ` ${id.toUpperCase()} ` });
  assert.equal(first.status, 'created');
  assert.equal(first.loginId, id);
  const row = await userRow(id);
  assert.ok(row.admin_issued_at instanceof Date);
  assert.ok(row.password_hash.startsWith('scrypt$16384$8$5$'));
  assert.ok(!row.password_hash.includes(first.password), '평문 저장 안 함');
  assert.ok(!row.recovery_hash.includes(first.recoveryCode.replace(/-/g, '')));

  const s1 = await login(id, first.password);
  const s2 = await login(id, first.password);
  assert.equal(s1.status, 200);
  assert.equal(s2.status, 200);
  assert.equal((await sessionHashes(row.id)).length, 2);

  await rejectsWith(issueAdminAccount({ loginId: id }), 'already_issued');
  const unchanged = await userRow(id);
  assert.equal(unchanged.password_hash, row.password_hash);
  assert.equal(unchanged.recovery_hash, row.recovery_hash);
  assert.equal((await sessionHashes(row.id)).length, 2);

  const reset = await issueAdminAccount({ loginId: id, reset: true });
  assert.equal(reset.status, 'reset');
  assert.equal(reset.sessionsRemoved, 2);
  assert.ok(reset.password !== first.password, '새 비밀번호(값은 출력하지 않음)');
  const after = await userRow(id);
  assert.notEqual(after.password_hash, row.password_hash);
  assert.notEqual(after.recovery_hash, row.recovery_hash);
  assert.equal(after.admin_issued_at.getTime(), row.admin_issued_at.getTime(), '발급 시각 그대로');
  assert.deepEqual(await sessionHashes(row.id), [], '세션 모두 삭제');
  assert.equal(await guard(s1.cookie), 404, '끊긴 세션');

  assert.equal((await login(id, first.password)).status, 401, '옛 비밀번호 거부');
  assert.equal((await login(id, reset.password)).status, 200, '새 비밀번호');
});

test('발급 스크립트 명령줄: 평문은 out으로 한 번만, err에는 없음(테스트 출력에 찍지 않음)', async () => {
  const id = newId();
  setAdmins(id);
  const out = [];
  const err = [];
  const code = await adminMain([id], { out: (s) => out.push(s), err: (s) => err.push(s) });
  assert.equal(code, 0);
  assert.deepEqual(err, []);
  const pwLines = out.filter((l) => l.startsWith('비밀번호: '));
  const rcLines = out.filter((l) => l.startsWith('복구 코드: '));
  assert.equal(pwLines.length, 1);
  assert.equal(rcLines.length, 1);
  const password = pwLines[0].slice('비밀번호: '.length);
  assert.ok((await userRow(id)).admin_issued_at instanceof Date);
  assert.equal((await login(id, password)).status, 200);

  // 다시 실행(--reset 없음)은 거부, 평문 없음
  const out2 = [];
  const err2 = [];
  assert.equal(await adminMain([id], { out: (s) => out2.push(s), err: (s) => err2.push(s) }), 1);
  assert.deepEqual(out2, []);
  assert.deepEqual(err2, [ISSUE_MESSAGES.alreadyIssued]);
  assert.equal(await adminMain([], { out: () => {}, err: () => {} }), 2, '사용법');
});
