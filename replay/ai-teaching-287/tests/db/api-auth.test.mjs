// 계정 API 흐름 검사(CI db 잡 전용: npm run test:db, DATABASE_URL 필요).
// route handler를 직접 import해 표준 Request로 부른다(같은 출처 Origin 헤더 포함).
// 규칙: 테스트마다 고유 아이디(접두어+무작위)와 고유 x-forwarded-for를 쓰고(429 테스트만 한 아이디·한 주소로 반복),
// 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { query, closeDb, transaction } from '../../lib/db.ts';
import { hashSecret } from '../../lib/auth/password.ts';
import { SESSION_COOKIE, hashSessionToken } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as loginRoute from '../../app/api/auth/login/route.ts';
import * as logoutRoute from '../../app/api/auth/logout/route.ts';
import * as recoverRoute from '../../app/api/auth/recover/route.ts';
import * as meRoute from '../../app/api/auth/me/route.ts';

const BASE = 'http://localhost:3000';
const uid = (prefix = 'tapi') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
// 문서용 IPv6 대역(2001:db8::/32) 안의 무작위 주소 — 테스트마다 고유
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::2`;

const createdIds = new Set();
const usedAddrs = new Set();
const feedbackIds = new Set();

after(async () => {
  try {
    if (feedbackIds.size) await query('DELETE FROM feedback WHERE id = ANY($1::bigint[])', [[...feedbackIds]]);
    if (createdIds.size) {
      await query('DELETE FROM users WHERE login_id = ANY($1)', [[...createdIds]]);
      await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...createdIds].map(idKey)]);
    }
    if (usedAddrs.size) await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...usedAddrs].map(ipKey)]);
  } finally {
    await closeDb();
  }
});

/** 한 테스트가 쓰는 '접속 환경': 고유 주소 하나. */
function client(addr = uaddr()) {
  usedAddrs.add(addr);
  const send = async (fn, path, method, { body, cookie, headers = {} } = {}) => {
    const h = { origin: BASE, 'x-forwarded-for': addr, ...headers };
    if (body !== undefined && !('content-type' in h)) h['content-type'] = 'application/json';
    if (cookie) h.cookie = cookie;
    // 값이 undefined인 헤더는 뺀다(예: origin: undefined → Origin 없이 보냄)
    for (const k of Object.keys(h)) if (h[k] === undefined) delete h[k];
    const res = await fn(
      new Request(`${BASE}/api/auth/${path}`, {
        method,
        headers: h,
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
    const text = await res.text();
    return { res, status: res.status, text, data: text ? JSON.parse(text) : null, cookie: sidFrom(res) };
  };
  return {
    addr,
    signup: (body, o) => send(signupRoute.POST, 'signup', 'POST', { body, ...o }),
    login: (body, o) => send(loginRoute.POST, 'login', 'POST', { body, ...o }),
    logout: (cookie, o) => send(logoutRoute.POST, 'logout', 'POST', { body: {}, cookie, ...o }),
    recover: (body, o) => send(recoverRoute.POST, 'recover', 'POST', { body, ...o }),
    me: (cookie) => send(meRoute.GET, 'me', 'GET', { cookie }),
    patch: (cookie, body, o) => send(meRoute.PATCH, 'me', 'PATCH', { body, cookie, ...o }),
    del: (cookie, body, o) => send(meRoute.DELETE, 'me', 'DELETE', { body, cookie, ...o }),
  };
}

/** Set-Cookie의 sid 값을 'sid=…' cookie 헤더로 바꾼다(삭제 쿠키면 null). */
function sidFrom(res) {
  const sc = res.headers.get('set-cookie');
  if (!sc) return undefined;
  const m = sc.match(new RegExp(`^${SESSION_COOKIE}=([^;]*)`));
  return m && m[1] ? `${SESSION_COOKIE}=${m[1]}` : null;
}
const tokenOf = (cookie) => cookie.slice(SESSION_COOKIE.length + 1);

async function newUser(c = client(), password = 'first-pass-123') {
  const loginId = uid();
  createdIds.add(loginId);
  const r = await c.signup({ displayName: '테스트', loginId, password, agreeTerms: true });
  assert.equal(r.status, 201, r.text);
  return { c, loginId, password, cookie: r.cookie, recoveryCode: r.data.recoveryCode };
}

const userRow = async (loginId) =>
  (await query('SELECT id, display_name, password_hash, recovery_hash FROM users WHERE login_id = $1', [loginId])).rows[0];
const sessionCount = async (userId) =>
  (await query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [userId])).rows[0].n;

function assertNoSecrets(r, ...secrets) {
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
  for (const s of secrets) if (s) assert.ok(!r.text.includes(s), '응답 본문에 비밀값 없음');
  assert.ok(!/scrypt\$/.test(r.text), '응답에 해시 없음');
}

// ---------- 전체 흐름 ----------
test('가입→로그인→me→이름 변경→비밀번호 변경→로그아웃→복구→탈퇴', async () => {
  const c = client();
  const loginId = uid();
  createdIds.add(loginId);

  const su = await c.signup({ displayName: '  처음 이름 ', loginId: loginId.toUpperCase(), password: 'first-pass-123', agreeTerms: true });
  assert.equal(su.status, 201, su.text);
  assert.deepEqual(su.data.user, { loginId, displayName: '처음 이름' });
  assert.match(su.data.recoveryCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.match(su.res.headers.get('set-cookie'), /HttpOnly; SameSite=Lax; Max-Age=2592000/);
  assertNoSecrets(su, 'first-pass-123', tokenOf(su.cookie));
  const row = await userRow(loginId);
  assert.ok(row.password_hash.startsWith('scrypt$16384$8$5$'));
  assert.ok(!row.recovery_hash.includes(su.data.recoveryCode.replace(/-/g, '')));
  // DB에는 토큰 해시만
  const s = await query('SELECT token_hash FROM sessions WHERE user_id = $1', [row.id]);
  assert.deepEqual(s.rows.map((x) => x.token_hash), [hashSessionToken(tokenOf(su.cookie))]);

  const dup = await c.signup({ displayName: '다른 사람', loginId, password: 'other-pass-123', agreeTerms: true });
  assert.equal(dup.status, 409);

  const li = await c.login({ loginId, password: 'first-pass-123' });
  assert.equal(li.status, 200, li.text);
  assert.deepEqual(li.data, { user: { loginId, displayName: '처음 이름' } });
  assertNoSecrets(li, 'first-pass-123', tokenOf(li.cookie));
  const cookie = li.cookie;

  const me = await c.me(cookie);
  assert.equal(me.status, 200);
  assert.deepEqual(me.data, { user: { loginId, displayName: '처음 이름' }, admin: false });
  assertNoSecrets(me, tokenOf(cookie));

  const rename = await c.patch(cookie, { displayName: '새 이름' });
  assert.equal(rename.status, 200, rename.text);
  assert.equal((await c.me(cookie)).data.user.displayName, '새 이름');

  const pw = await c.patch(cookie, { currentPassword: 'first-pass-123', newPassword: 'second-pass-456' });
  assert.equal(pw.status, 200, pw.text);
  assertNoSecrets(pw, 'first-pass-123', 'second-pass-456');
  assert.equal((await c.login({ loginId, password: 'first-pass-123' })).status, 401);
  assert.equal((await c.login({ loginId, password: 'second-pass-456' })).status, 200);

  const lo = await c.logout(cookie);
  assert.equal(lo.status, 200);
  assert.equal(lo.cookie, null, '쿠키 삭제');
  assert.deepEqual((await c.me(cookie)).data, { user: null });

  const rc = await c.recover({ loginId, recoveryCode: su.data.recoveryCode.toLowerCase(), newPassword: 'third-pass-789' });
  assert.equal(rc.status, 200, rc.text);
  assertNoSecrets(rc, 'third-pass-789', su.data.recoveryCode, tokenOf(rc.cookie));
  assert.notEqual(rc.data.recoveryCode, su.data.recoveryCode);
  assert.deepEqual((await c.me(rc.cookie)).data.user, { loginId, displayName: '새 이름' });

  const wrong = await c.del(rc.cookie, { password: 'second-pass-456' });
  assert.equal(wrong.status, 401);
  const del = await c.del(rc.cookie, { password: 'third-pass-789' });
  assert.equal(del.status, 200, del.text);
  assert.equal(del.cookie, null);
  assert.equal(await userRow(loginId), undefined);
  assert.deepEqual((await c.me(rc.cookie)).data, { user: null });
});

// ---------- 잘못된 입력 ----------
test('잘못된 입력은 400, 129자 비밀번호는 가입·로그인·변경·복구·탈퇴 모두 거부', async () => {
  const u = await newUser();
  const { c, loginId } = u;
  const long = 'x'.repeat(129);
  const other = uid();
  createdIds.add(other);
  for (const body of [
    { displayName: '', loginId: other, password: 'good-pass-1', agreeTerms: true },
    { displayName: '이름', loginId: 'ab', password: 'good-pass-1', agreeTerms: true },
    { displayName: '이름', loginId: 'admin', password: 'good-pass-1', agreeTerms: true },
    { displayName: '이름', loginId: 'bad_id!', password: 'good-pass-1', agreeTerms: true },
    { displayName: '이름', loginId: other, password: 'short', agreeTerms: true },
    { displayName: '이름', loginId: other, password: long, agreeTerms: true },
    { displayName: '이름', loginId: other, password: 'good-pass-1' },
    { displayName: '이름'.repeat(11), loginId: other, password: 'good-pass-1', agreeTerms: true },
  ]) {
    const r = await c.signup(body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    assert.ok(typeof r.data.error === 'string' && r.data.error.endsWith('요.'), '해요체 오류 문구');
  }
  assert.equal(await userRow(other), undefined);
  assert.equal((await c.login({ loginId, password: long })).status, 400);
  assert.equal((await c.login({ loginId })).status, 400);
  assert.equal((await c.patch(u.cookie, { currentPassword: u.password, newPassword: long })).status, 400);
  assert.equal((await c.patch(u.cookie, { currentPassword: long, newPassword: 'good-pass-1' })).status, 400);
  assert.equal((await c.patch(u.cookie, {})).status, 400);
  assert.equal((await c.patch(u.cookie, { displayName: '   ' })).status, 400);
  assert.equal((await c.recover({ loginId, recoveryCode: u.recoveryCode, newPassword: long })).status, 400);
  assert.equal((await c.del(u.cookie, { password: long })).status, 400);
  assert.equal((await c.del(u.cookie, {})).status, 400);
  // 아무것도 바뀌지 않음
  assert.equal((await c.login({ loginId, password: u.password })).status, 200);
});

test('없는 아이디와 틀린 비밀번호는 같은 문구(아이디 존재를 숨김)', async () => {
  const u = await newUser();
  const ghost = uid('tghost');
  createdIds.add(ghost);
  const a = await u.c.login({ loginId: u.loginId, password: 'wrong-pass-000' });
  const b = await u.c.login({ loginId: ghost, password: 'wrong-pass-000' });
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.data.error, b.data.error);
  const ra = await u.c.recover({ loginId: u.loginId, recoveryCode: 'AAAA-BBBB-CCCC-DDDD', newPassword: 'new-pass-123' });
  const rb = await u.c.recover({ loginId: ghost, recoveryCode: 'AAAA-BBBB-CCCC-DDDD', newPassword: 'new-pass-123' });
  const rc = await u.c.recover({ loginId: u.loginId, recoveryCode: 'not a code', newPassword: 'new-pass-123' });
  assert.deepEqual([ra.status, rb.status, rc.status], [401, 401, 401]);
  assert.equal(ra.data.error, rb.data.error);
  assert.equal(ra.data.error, rc.data.error);
});

test('로그인 실패 응답은 틀린 비밀번호·없는 아이디·형식 밖 아이디 모두 상태·본문·쿠키가 같다(docs/LOGIN_REVIEW.md ②)', async () => {
  const u = await newUser();
  const ghost = uid('tghost');
  createdIds.add(ghost);
  const odd = 'zz'; // LOGIN_ID_RE 밖(DB를 묻지 않고 더미 검증)
  createdIds.add(odd);
  const rs = [
    await client().login({ loginId: u.loginId, password: 'wrong-pass-000' }),
    await client().login({ loginId: ghost, password: 'wrong-pass-000' }),
    await client().login({ loginId: odd, password: 'wrong-pass-000' }),
  ];
  for (const r of rs) {
    assert.equal(r.status, 401);
    assert.equal(r.text, rs[0].text, '본문이 글자 그대로 같음');
    assert.equal(r.cookie, undefined, '세션 쿠키 없음');
    assert.equal(r.res.headers.get('cache-control'), 'no-store');
  }
});

// ---------- 남의 세션 ----------
test('남의 세션·가짜 세션은 거부되고 자기 계정만 바뀐다', async () => {
  const a = await newUser();
  const b = await newUser();
  // b의 쿠키로 이름을 바꾸면 b만 바뀐다
  assert.equal((await b.c.patch(b.cookie, { displayName: '비' })).status, 200);
  assert.equal((await userRow(a.loginId)).display_name, '테스트');
  // b의 세션으로 a의 비밀번호를 대도 비밀번호 변경·탈퇴는 거부
  const aHash = (await userRow(a.loginId)).password_hash;
  const bHash = (await userRow(b.loginId)).password_hash;
  const wrongPw = await b.c.patch(b.cookie, { currentPassword: 'not-b-password', newPassword: 'hijack-pass-1' });
  assert.equal(wrongPw.status, 401);
  const hijack = await b.c.del(b.cookie, { password: 'not-b-password' });
  assert.equal(hijack.status, 401);
  assert.equal((await userRow(a.loginId)).password_hash, aHash);
  assert.equal((await userRow(b.loginId)).password_hash, bHash);
  assert.ok(await userRow(a.loginId));
  assert.ok(await userRow(b.loginId));
  // 가짜 토큰(형식은 맞음)
  const fake = `${SESSION_COOKIE}=${randomBytes(32).toString('base64url')}`;
  assert.deepEqual((await a.c.me(fake)).data, { user: null });
  assert.equal((await a.c.patch(fake, { displayName: '가짜' })).status, 401);
  assert.equal((await a.c.del(fake, { password: a.password })).status, 401);
  assert.equal((await userRow(a.loginId)).display_name, '테스트');
});

// ---------- 복구 ----------
test('복구: 이전 코드 거부·새 코드로 다시 복구·복구 전 세션 무효·새 세션 유효', async () => {
  const u = await newUser();
  const { c, loginId } = u;
  const second = await c.login({ loginId, password: u.password });
  const before = [u.cookie, second.cookie];

  const r1 = await c.recover({ loginId, recoveryCode: u.recoveryCode, newPassword: 'recovered-pass-1' });
  assert.equal(r1.status, 200, r1.text);
  for (const ck of before) assert.deepEqual((await c.me(ck)).data, { user: null }, '복구 전 세션은 무효');
  assert.equal((await c.me(r1.cookie)).data.user.loginId, loginId, '복구 응답의 새 세션은 유효');
  const { id } = await userRow(loginId);
  assert.equal(await sessionCount(id), 1);

  const old = await c.recover({ loginId, recoveryCode: u.recoveryCode, newPassword: 'again-pass-2' });
  assert.equal(old.status, 401, '이전 복구 코드는 거부');
  assert.equal((await c.login({ loginId, password: 'again-pass-2' })).status, 401);
  assert.equal((await c.login({ loginId, password: 'recovered-pass-1' })).status, 200);

  const r2 = await c.recover({ loginId, recoveryCode: r1.data.recoveryCode, newPassword: 'recovered-pass-3' });
  assert.equal(r2.status, 200, '새 코드로 다시 복구 가능');
  assert.equal((await c.login({ loginId, password: 'recovered-pass-3' })).status, 200);
  assert.deepEqual((await c.me(r1.cookie)).data, { user: null });
});

test('같은 복구 코드로 동시 복구 2건 중 정확히 1건만 성공하고 비밀번호는 성공한 쪽 것', async () => {
  const u = await newUser();
  const { loginId } = u;
  const pwA = 'race-pass-aaa';
  const pwB = 'race-pass-bbb';
  const [a, b] = await Promise.all([
    client().recover({ loginId, recoveryCode: u.recoveryCode, newPassword: pwA }),
    client().recover({ loginId, recoveryCode: u.recoveryCode, newPassword: pwB }),
  ]);
  const ok = [a, b].filter((r) => r.status === 200);
  assert.equal(ok.length, 1, `상태: ${a.status}, ${b.status}`);
  const fail = a.status === 200 ? b : a;
  assert.equal(fail.status, 401);
  assert.equal(fail.cookie, undefined, '실패한 쪽은 세션 없음');
  const winner = a.status === 200 ? pwA : pwB;
  const loser = a.status === 200 ? pwB : pwA;
  const c = client();
  assert.equal((await c.login({ loginId, password: loser })).status, 401);
  assert.equal((await c.login({ loginId, password: winner })).status, 200);
  assert.equal((await c.me(ok[0].cookie)).data.user.loginId, loginId);
  const again = await c.recover({ loginId, recoveryCode: ok[0].data.recoveryCode, newPassword: 'after-race-1' });
  assert.equal(again.status, 200, '성공한 쪽의 새 코드는 쓸 수 있음');
});

// ---------- 비밀번호 변경 ----------
test('비밀번호 변경: 다른 세션은 거부, 지금 세션은 유지, 이전 비밀번호 로그인 거부', async () => {
  const u = await newUser();
  const { c, loginId } = u;
  const other = await client().login({ loginId, password: u.password });
  assert.equal((await c.me(other.cookie)).data.user.loginId, loginId);

  const wrong = await c.patch(u.cookie, { currentPassword: 'wrong-current-1', newPassword: 'changed-pass-1' });
  assert.equal(wrong.status, 401);
  assert.equal((await c.me(other.cookie)).data.user.loginId, loginId, '실패하면 다른 세션도 그대로');

  const ok = await c.patch(u.cookie, { currentPassword: u.password, newPassword: 'changed-pass-1', displayName: '바뀐 이름' });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(ok.data.user, { loginId, displayName: '바뀐 이름' });
  assert.deepEqual((await c.me(other.cookie)).data, { user: null }, '다른 세션은 로그아웃');
  assert.equal((await c.patch(other.cookie, { displayName: 'x' })).status, 401);
  assert.equal((await c.me(u.cookie)).data.user.loginId, loginId, '지금 세션은 유지');
  assert.equal(await sessionCount((await userRow(loginId)).id), 1);
  assert.equal((await c.login({ loginId, password: u.password })).status, 401, '이전 비밀번호 거부');
  assert.equal((await c.login({ loginId, password: 'changed-pass-1' })).status, 200);
});

test('진행 중인 비밀번호 변경과 겹친 이전 비밀번호 로그인은 세션을 얻지 못함', async () => {
  const u = await newUser();
  const { c, loginId } = u;
  const { id } = await userRow(loginId);
  const newHash = await hashSecret('overlap-pass-1');
  let login;
  // 복구·비밀번호 변경 트랜잭션을 흉내 낸다: 해시 갱신 + 세션 모두 삭제까지 하고 커밋 전에 멈춘다.
  await transaction(async (tx) => {
    await tx.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, newHash]);
    await tx.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    // 로그인은 커밋 전 해시(이전 비밀번호)를 읽고 검증에 성공한 뒤, 세션을 만들려다 행 잠금에서 기다린다.
    login = c.login({ loginId, password: u.password });
    const settled = login.then(() => 'done');
    const waiting = (async () => {
      for (let i = 0; i < 200; i++) {
        const { rows } = await query('SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted');
        if (rows[0].n > 0) return 'waiting';
        await new Promise((r) => setTimeout(r, 25));
      }
      return 'timeout';
    })();
    await Promise.race([settled, waiting]);
  });
  const r = await login;
  assert.equal(r.status, 401, r.text);
  assert.equal(r.cookie, undefined, '세션 쿠키 없음');
  assert.equal(await sessionCount(id), 0, '폐기 뒤 새 세션이 생기지 않음');
  assert.equal((await c.login({ loginId, password: 'overlap-pass-1' })).status, 200);
});

// ---------- 탈퇴 ----------
test('탈퇴: users·sessions·progress 행과 id 시도 기록이 사라지고 feedback은 user_id null로 남음', async () => {
  const u = await newUser();
  const { c, loginId } = u;
  const { id } = await userRow(loginId);
  await c.login({ loginId, password: u.password });
  await query("INSERT INTO progress (user_id, lesson_id, seen_at) VALUES ($1, 'm1-l1', now())", [id]);
  await query("INSERT INTO profiles (user_id, level) VALUES ($1, 'new')", [id]);
  await query("INSERT INTO quiz_results (user_id, lesson_id, correct, total) VALUES ($1, 'm1-l1', 2, 3)", [id]);
  const fb = await query(
    "INSERT INTO feedback (user_id, kind, body, page) VALUES ($1, 'idea', '테스트 의견', '/') RETURNING id",
    [id],
  );
  const fbId = String(fb.rows[0].id);
  feedbackIds.add(fbId);
  assert.ok((await sessionCount(id)) >= 2);
  const idAttempts = async () =>
    (await query('SELECT count(*)::int AS n FROM login_attempts WHERE key = $1', [idKey(loginId)])).rows[0].n;
  assert.ok((await idAttempts()) >= 2);

  const del = await c.del(u.cookie, { password: u.password });
  assert.equal(del.status, 200, del.text);
  assert.match(del.res.headers.get('set-cookie'), /^sid=;.*Max-Age=0/);
  assert.equal(await userRow(loginId), undefined);
  assert.equal(await sessionCount(id), 0);
  for (const t of ['progress', 'profiles', 'quiz_results']) {
    const n = (await query(`SELECT count(*)::int AS n FROM ${t} WHERE user_id = $1`, [id])).rows[0].n;
    assert.equal(n, 0, t);
  }
  assert.equal(await idAttempts(), 0, "'id:<아이디>' 시도 기록 삭제");
  const left = await query('SELECT user_id FROM feedback WHERE id = $1', [fbId]);
  assert.equal(left.rows.length, 1);
  assert.equal(left.rows[0].user_id, null);
  const re = await c.signup({ displayName: '다시', loginId, password: 'again-pass-123', agreeTerms: true });
  assert.equal(re.status, 201, '같은 아이디로 다시 가입 가능');
});

// ---------- 출처·캐시 ----------
test('다른 Origin·출처 헤더 없음은 403이고 사용자·세션이 바뀌지 않음, JSON 아닌 본문은 415', async () => {
  const u = await newUser();
  const { c, loginId } = u;
  const { id } = await userRow(loginId);
  const snapshot = async () => ({
    user: await userRow(loginId),
    sessions: (await query('SELECT token_hash FROM sessions WHERE user_id = $1 ORDER BY token_hash', [id])).rows,
    attempts: (await query('SELECT count(*)::int AS n FROM login_attempts WHERE key = $1', [idKey(loginId)])).rows[0].n,
  });
  const before = await snapshot();
  const variants = [
    { headers: { origin: 'https://evil.example' } },
    { headers: { origin: 'http://localhost:3001' } },
    { headers: { origin: undefined } }, // Origin·Sec-Fetch-Site 둘 다 없음
    { headers: { origin: undefined, 'sec-fetch-site': 'cross-site' } },
  ];
  for (const o of variants) {
    const res = [
      await c.patch(u.cookie, { displayName: '해킹' }, o),
      await c.patch(u.cookie, { currentPassword: u.password, newPassword: 'evil-pass-123' }, o),
      await c.del(u.cookie, { password: u.password }, o),
      await c.logout(u.cookie, o),
      await c.login({ loginId, password: u.password }, o),
      await c.recover({ loginId, recoveryCode: u.recoveryCode, newPassword: 'evil-pass-123' }, o),
      await c.signup({ displayName: '남', loginId: uid(), password: 'evil-pass-123', agreeTerms: true }, o),
    ];
    for (const r of res) {
      assert.equal(r.status, 403, `${JSON.stringify(o)} ${r.text}`);
      assert.equal(r.res.headers.get('cache-control'), 'no-store');
      assert.equal(r.cookie, undefined);
    }
  }
  const notJson = [
    await c.patch(u.cookie, 'displayName=x', { headers: { 'content-type': 'text/plain' } }),
    await c.del(u.cookie, 'password=x', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }),
    await c.login(`loginId=${loginId}`, { headers: { 'content-type': 'multipart/form-data; boundary=x' } }),
    await c.patch(u.cookie, '{"displayName":"x"}', { headers: { 'content-type': undefined } }),
  ];
  for (const r of notJson) {
    assert.equal(r.status, 415, r.text);
    assert.equal(r.res.headers.get('cache-control'), 'no-store');
  }
  assert.deepEqual(await snapshot(), before, '사용자·세션·시도 기록이 그대로');

  // Origin이 없어도 Sec-Fetch-Site: same-origin이면 통과
  const sfs = await c.patch(u.cookie, { displayName: '같은 출처' }, { headers: { origin: undefined, 'sec-fetch-site': 'same-origin' } });
  assert.equal(sfs.status, 200, sfs.text);
  assert.equal((await userRow(loginId)).display_name, '같은 출처');
});

test('me·signup·recover·login 응답은 오류 포함 모두 Cache-Control: no-store', async () => {
  const u = await newUser();
  const { c, loginId } = u;
  const all = [
    await c.me(),
    await c.me(u.cookie),
    await c.me(`${SESSION_COOKIE}=${randomBytes(32).toString('base64url')}`),
    await c.signup({ displayName: '중복', loginId, password: 'dup-pass-123', agreeTerms: true }),
    await c.signup({ displayName: '', loginId: 'x', password: '', agreeTerms: false }),
    await c.recover({ loginId, recoveryCode: 'AAAA-AAAA-AAAA-AAAA', newPassword: 'whatever-123' }),
    await c.recover({}),
    await c.login({ loginId, password: 'wrong-pass-1' }),
    await c.patch(undefined, { displayName: '로그인 안 함' }),
    await c.del(undefined, { password: 'x' }),
  ];
  assert.deepEqual(all.map((r) => r.status), [200, 200, 200, 409, 400, 401, 400, 401, 401, 401]);
  for (const r of all) assert.equal(r.res.headers.get('cache-control'), 'no-store');
});

// ---------- 시도 제한 ----------
test('같은 아이디로 10분에 10회를 넘으면 429(주소가 달라도), Retry-After 포함', async () => {
  const u = await newUser(); // 가입 1회가 아이디 키에 기록됨
  const { loginId } = u;
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await client().login({ loginId, password: 'wrong-pass-1' })).status);
  assert.deepEqual(statuses, [...Array(9).fill(401), 429, 429]);
  const blocked = await client().login({ loginId, password: u.password });
  assert.equal(blocked.status, 429, '맞는 비밀번호도 막힘');
  assert.equal(blocked.cookie, undefined);
  assert.ok(Number(blocked.res.headers.get('retry-after')) >= 1);
  assert.equal(blocked.res.headers.get('cache-control'), 'no-store');
  assert.ok(blocked.data.error.endsWith('요.'));
  // 복구·비밀번호 변경·탈퇴도 같은 아이디 키로 막힌다(로그인한 사용자의 아이디)
  assert.equal((await client().recover({ loginId, recoveryCode: u.recoveryCode, newPassword: 'new-pass-123' })).status, 429);
  assert.equal((await u.c.patch(u.cookie, { currentPassword: u.password, newPassword: 'new-pass-123' })).status, 429);
  assert.equal((await u.c.del(u.cookie, { password: u.password })).status, 429);
  assert.ok(await userRow(loginId), '막힌 탈퇴는 계정을 지우지 않음');
  // 이름 변경(scrypt 없음)은 제한 대상이 아님
  assert.equal((await u.c.patch(u.cookie, { displayName: '이름만' })).status, 200);
});

test('같은 주소로 10분에 10회를 넘으면 429(아이디가 달라도)', async () => {
  const c = client();
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    const loginId = uid('tip');
    createdIds.add(loginId);
    statuses.push((await c.login({ loginId, password: 'wrong-pass-1' })).status);
  }
  assert.deepEqual(statuses, [...Array(10).fill(401), 429]);
  const loginId = uid('tip');
  createdIds.add(loginId);
  const su = await c.signup({ displayName: '막힘', loginId, password: 'blocked-pass-1', agreeTerms: true });
  assert.equal(su.status, 429);
  assert.equal(await userRow(loginId), undefined);
  const other = await client().signup({ displayName: '다른 곳', loginId, password: 'blocked-pass-1', agreeTerms: true });
  assert.equal(other.status, 201, '다른 주소는 영향 없음');
});
