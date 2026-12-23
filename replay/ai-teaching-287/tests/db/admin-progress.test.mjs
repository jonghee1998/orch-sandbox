// 관리 화면 가입자 목록·진도 상세(run #91 Step 5) — CI db 잡 전용(npm run test:db, DATABASE_URL 필요).
// - 집계: 기록 없는 가입자, 마지막 본 레슨(동률 포함), 완료 수, 재응시 시 최근 시도 기준 정답률, 멈춘 레슨
// - 응답·렌더 결과에 password_hash·recovery_hash가 없음
// - 로더: 익명·일반·만료·설정만 된 일반 계정 쿠키로 null + 조회 없음 + DB 쓰기 없음, 관리자 쿠키로 데이터
// 아이디·이름은 모두 지어낸 값, 주소는 문서용 대역(2001:db8::/32). 발급 비밀번호 평문은 변수로만 쓰고 출력하지 않는다.
// 규칙: 테스트마다 고유 아이디를 쓰고, 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE, generateSessionToken, hashSessionToken } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import { ADMIN_ROUTES } from '../../lib/admin.ts';
import { ADMIN_PAGE_LOADERS, loadAdminHome, loadAdminUser } from '../../lib/admin-pages.ts';
import { getAdminUserDetail, listAdminUsers } from '../../lib/admin-progress.ts';
import { lastSeenLesson } from '../../lib/admin-progress-calc.ts';
import { AdminUserView, AdminView } from '../../components/AdminView.ts';
import { issueAdminAccount } from '../../scripts/admin-account.mjs';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as loginRoute from '../../app/api/auth/login/route.ts';

const BASE = 'http://localhost:3000';
const uid = (prefix = 'tapg') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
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

const setAdmins = (...ids) => {
  process.env.ADMIN_LOGIN_IDS = ids.join(',');
};

function newId() {
  const id = uid();
  createdIds.add(id);
  return id;
}

function request(path, body) {
  const addr = uaddr();
  usedAddrs.add(addr);
  return new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { origin: BASE, 'x-forwarded-for': addr, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const sidFrom = (res) => {
  const m = (res.headers.get('set-cookie') ?? '').match(new RegExp(`^${SESSION_COOKIE}=([^;]+)`));
  return m ? `${SESSION_COOKIE}=${m[1]}` : null;
};

async function signupNormal(loginId, displayName = '테스트') {
  const res = await signupRoute.POST(
    request('/api/auth/signup', { displayName, loginId, password: 'fake-pass-123', agreeTerms: true }),
  );
  assert.equal(res.status, 201, await res.clone().text());
  return sidFrom(res);
}

async function login(loginId, password) {
  const res = await loginRoute.POST(request('/api/auth/login', { loginId, password }));
  assert.equal(res.status, 200);
  return sidFrom(res);
}

const userRow = async (loginId) =>
  (await query('SELECT id, password_hash, recovery_hash, admin_issued_at FROM users WHERE login_id = $1', [loginId])).rows[0];

async function expiredSession(userId) {
  const token = generateSessionToken();
  await query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() - interval '1 minute')`, [
    hashSessionToken(token),
    userId,
  ]);
  return { cookie: `${SESSION_COOKIE}=${token}`, tokenHash: hashSessionToken(token) };
}

// ---------- 가짜 학습 기록 넣기(테스트가 만든 사용자에게만) ----------
const at = (iso) => new Date(iso).toISOString();
async function seen(userId, lessonId, seenAt, doneAt = null) {
  await query('INSERT INTO progress (user_id, lesson_id, seen_at, done_at) VALUES ($1, $2, $3, $4)', [userId, lessonId, seenAt, doneAt]);
}
async function quiz(userId, lessonId, correct, total, when) {
  await query('INSERT INTO quiz_results (user_id, client_id, lesson_id, level, correct, total, at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
    userId,
    randomUUID(),
    lessonId,
    'beginner',
    correct,
    total,
    when,
  ]);
}
async function setLevel(userId, level) {
  await query(
    `INSERT INTO profiles (user_id, level) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET level = EXCLUDED.level`,
    [userId, level],
  );
}

const T1 = at('2026-11-01T01:00:00Z');
const T2 = at('2026-11-02T01:00:00Z');
const T3 = at('2026-11-03T01:00:00Z');
const T4 = at('2026-11-04T01:00:00Z');

/** 가입자 셋: 기록 없음(empty) · 동률(tie) · 많이 함(busy). 가입일은 empty < tie < busy 순으로 맞춰요. */
async function makeLearners() {
  const ids = { empty: newId(), tie: newId(), busy: newId() };
  for (const id of Object.values(ids)) await signupNormal(id, '가짜학생');
  const rows = {};
  for (const [k, id] of Object.entries(ids)) rows[k] = await userRow(id);
  // 가입일을 정해 순서를 확인해요(자기 행만)
  await query(`UPDATE users SET created_at = $2 WHERE id = $1`, [rows.empty.id, at('2026-10-01T00:00:00Z')]);
  await query(`UPDATE users SET created_at = $2 WHERE id = $1`, [rows.tie.id, at('2026-10-02T00:00:00Z')]);
  await query(`UPDATE users SET created_at = $2 WHERE id = $1`, [rows.busy.id, at('2026-10-03T00:00:00Z')]);

  // tie: 같은 seen_at 세 레슨 → lesson_id 문자열 순으로 '1-10'
  for (const l of ['2-1', '1-2', '1-10']) await seen(rows.tie.id, l, T3);
  await seen(rows.tie.id, '1-1', T1);

  // busy: 1-1 끝냄(가장 오래), 1-2 본 지 오래됐는데 안 끝냄(멈춘 레슨), 1-3 끝냄, 1-4 가장 최근에 봄
  await setLevel(rows.busy.id, 'intermediate');
  await seen(rows.busy.id, '1-1', T1, T2);
  await seen(rows.busy.id, '1-2', T2, null);
  await seen(rows.busy.id, '1-3', T3, T3);
  await seen(rows.busy.id, '1-4', T4, null);
  // 재응시: 1-1은 1/3 → 3/3(최근), 1-3은 0/2 한 번
  await quiz(rows.busy.id, '1-1', 1, 3, T1);
  await quiz(rows.busy.id, '1-1', 3, 3, T3);
  await quiz(rows.busy.id, '1-3', 0, 2, T3);
  return { ids, rows };
}

/** 관리 세션 종류: 일반 · 설정만 된 일반 · 발급된 관리자(+ 만료). 만든 뒤 ADMIN_LOGIN_IDS = [관리자, 설정만 된 일반]. */
async function makeAccounts() {
  const adminId = newId();
  const normalId = newId();
  const listedId = newId();
  setAdmins(adminId);
  const normalCookie = await signupNormal(normalId);
  const listedCookie = await signupNormal(listedId);
  const issued = await issueAdminAccount({ loginId: adminId });
  const adminCookie = await login(adminId, issued.password);
  setAdmins(adminId, listedId);
  const rows = { admin: await userRow(adminId), normal: await userRow(normalId), listed: await userRow(listedId) };
  const expired = [await expiredSession(rows.normal.id), await expiredSession(rows.admin.id), await expiredSession(rows.listed.id)];
  return {
    ids: { adminId, normalId, listedId },
    rows,
    cookies: {
      admin: adminCookie,
      normal: normalCookie,
      listed: listedCookie,
      expiredNormal: expired[0].cookie,
      expiredAdmin: expired[1].cookie,
      expiredListed: expired[2].cookie,
    },
    expiredHashes: expired.map((e) => e.tokenHash),
  };
}

/** 이 테스트가 만든 사용자들의 users·sessions·progress·quiz_results·profiles 행(그대로인지 비교용). */
async function snapshot(userIds) {
  const ids = userIds.map(String);
  const q = async (sql) => JSON.stringify((await query(sql, [ids])).rows);
  return {
    // 해시 열은 실패 출력에 나오지 않게 그대로 고르지 않고 요약값(md5)으로만 비교해요.
    users: await q(
      `SELECT id, login_id, display_name, created_at, terms_agreed_at, admin_issued_at, md5(password_hash || recovery_hash) AS h
         FROM users WHERE id = ANY($1::bigint[]) ORDER BY id`,
    ),
    sessions: await q('SELECT * FROM sessions WHERE user_id = ANY($1::bigint[]) ORDER BY token_hash'),
    progress: await q('SELECT * FROM progress WHERE user_id = ANY($1::bigint[]) ORDER BY user_id, lesson_id'),
    quiz: await q('SELECT * FROM quiz_results WHERE user_id = ANY($1::bigint[]) ORDER BY user_id, client_id'),
    profiles: await q('SELECT * FROM profiles WHERE user_id = ANY($1::bigint[]) ORDER BY user_id'),
  };
}

const noHash = (text, rows, label) => {
  assert.doesNotMatch(text, /password_hash|recovery_hash|passwordHash|recoveryHash|scrypt/i, label);
  for (const r of rows) {
    assert.ok(!text.includes(r.password_hash), `${label}: 비밀번호 해시 값 없음`);
    assert.ok(!text.includes(r.recovery_hash), `${label}: 복구 코드 해시 값 없음`);
  }
};

// ---------- 집계 ----------
test('가입자 목록: 기록 없는 가입자 - 와 0, 마지막 본 레슨(동률은 lesson_id 순), 완료 수, 수준, 가입일 최신순', async () => {
  const { ids, rows } = await makeLearners();
  const all = await listAdminUsers();
  const mine = all.filter((u) => Object.values(ids).includes(u.loginId));
  assert.deepEqual(mine.map((u) => u.loginId), [ids.busy, ids.tie, ids.empty], '가입일 최신순');
  // 전체 목록도 가입일 내림차순
  for (let i = 1; i < all.length; i++) assert.ok(Date.parse(all[i - 1].createdAt) >= Date.parse(all[i].createdAt), '전체 최신순');

  const by = Object.fromEntries(mine.map((u) => [u.loginId, u]));
  assert.deepEqual(by[ids.empty], {
    id: String(rows.empty.id),
    displayName: '가짜학생',
    loginId: ids.empty,
    createdAt: at('2026-10-01T00:00:00Z'),
    level: null,
    lastSeen: null,
    doneCount: 0,
  });
  assert.deepEqual(by[ids.tie].lastSeen, { lessonId: '1-10', seenAt: T3 }, '동률이면 lesson_id 순');
  assert.equal(by[ids.tie].doneCount, 0);
  assert.deepEqual(by[ids.busy].lastSeen, { lessonId: '1-4', seenAt: T4 });
  assert.equal(by[ids.busy].doneCount, 2);
  assert.equal(by[ids.busy].level, 'intermediate');

  // 목록(SQL)과 상세(순수 함수)의 마지막 본 레슨 규칙이 같음
  for (const k of ['empty', 'tie', 'busy']) {
    const progress = (await query('SELECT lesson_id, seen_at, done_at FROM progress WHERE user_id = $1', [rows[k].id])).rows.map((r) => ({
      lessonId: r.lesson_id,
      seenAt: r.seen_at ? new Date(r.seen_at).toISOString() : null,
      doneAt: r.done_at ? new Date(r.done_at).toISOString() : null,
    }));
    assert.deepEqual(by[ids[k]].lastSeen, lastSeenLesson(progress), k);
  }
  noHash(JSON.stringify(all), Object.values(rows), '목록');
});

test('진도 상세: 재응시는 최근 시도 기준 정답률(시도 횟수 포함), 전체는 레슨별 최근 시도 합, 멈춘 레슨, 기록 없음', async () => {
  const { rows } = await makeLearners();
  const busy = await getAdminUserDetail(String(rows.busy.id));
  assert.equal(busy.user.level, 'intermediate');
  const l = Object.fromEntries(busy.progress.lessons.map((x) => [x.lessonId, x]));
  assert.deepEqual(busy.progress.lessons.map((x) => x.lessonId), ['1-1', '1-2', '1-3', '1-4']);
  assert.deepEqual(l['1-1'], { lessonId: '1-1', seenAt: T1, doneAt: T2, quiz: { correct: 3, total: 3, at: T3, attempts: 2 } });
  assert.deepEqual(l['1-3'].quiz, { correct: 0, total: 2, at: T3, attempts: 1 });
  assert.equal(l['1-2'].quiz, null);
  assert.deepEqual(busy.progress.quiz, { correct: 3, total: 5, attempts: 3 }, '최근 시도 합(3+0)/(3+2)');
  assert.deepEqual(busy.progress.stalled, { lessonId: '1-2', seenAt: T2 }, '본 지 가장 오래됐는데 안 끝낸 레슨');
  assert.deepEqual(busy.progress.lastSeen, { lessonId: '1-4', seenAt: T4 });
  assert.equal(busy.progress.doneCount, 2);
  assert.equal(busy.progress.seenCount, 4);

  // 재응시 한 번 더(최근 시도가 낮은 점수) → 정답률이 최근 시도로 바뀜
  await quiz(rows.busy.id, '1-1', 0, 3, T4);
  const again = await getAdminUserDetail(String(rows.busy.id));
  assert.deepEqual(again.progress.lessons[0].quiz, { correct: 0, total: 3, at: T4, attempts: 3 });
  assert.deepEqual(again.progress.quiz, { correct: 0, total: 5, attempts: 4 });

  const tie = await getAdminUserDetail(String(rows.tie.id));
  assert.deepEqual(tie.progress.stalled, { lessonId: '1-1', seenAt: T1 });
  assert.deepEqual(tie.progress.lastSeen, { lessonId: '1-10', seenAt: T3 });

  const empty = await getAdminUserDetail(String(rows.empty.id));
  assert.deepEqual(empty.progress, {
    lessons: [],
    lastSeen: null,
    doneCount: 0,
    seenCount: 0,
    quiz: { correct: 0, total: 0, attempts: 0 },
    stalled: null,
  });
  assert.equal(empty.user.level, null);

  // 없는 사용자·틀린 id는 null
  for (const bad of ['0', '-1', 'abc', '1e3', '', '9'.repeat(30), '999999999999999999']) {
    assert.equal(await getAdminUserDetail(bad), null, bad);
  }
  noHash(JSON.stringify([busy, tie, empty]), Object.values(rows), '상세');
});

// ---------- 로더(가드) ----------
test('가입자 목록·상세 로더: 익명·일반·만료·설정만 된 일반 계정이면 null, 조회 없음, DB 쓰기 없음(만료 세션 행 유지)', async () => {
  // 가입(세션 만들기)은 만료 세션 행을 정리하므로, 학습자를 먼저 만들고 만료 세션은 맨 마지막(makeAccounts 안)에 넣어요.
  const { rows: learners } = await makeLearners();
  const acc = await makeAccounts();
  const target = String(learners.busy.id);
  const expiredBefore = await query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = ANY($1)', [acc.expiredHashes]);
  assert.equal(expiredBefore.rows[0].n, 3, '시작할 때 만료 세션 행 세 개');
  const allIds = [...Object.values(acc.rows), ...Object.values(learners)].map((r) => r.id);
  const before = await snapshot(allIds);
  const calls = [];
  const spyHome = async (admin) => {
    calls.push('home');
    return { tab: 'users', viewer: { displayName: admin.displayName, loginId: admin.loginId }, items: [] };
  };
  const spyUser = async () => {
    calls.push('user');
    return null;
  };
  const denied = {
    anonymous: undefined,
    normal: acc.cookies.normal,
    listed: acc.cookies.listed,
    expiredNormal: acc.cookies.expiredNormal,
    expiredAdmin: acc.cookies.expiredAdmin,
    expiredListed: acc.cookies.expiredListed,
  };
  for (const [kind, cookie] of Object.entries(denied)) {
    assert.equal(await loadAdminHome(cookie, spyHome), null, kind);
    assert.equal(await loadAdminUser(cookie, target, spyUser), null, kind);
    for (const r of ADMIN_ROUTES.filter((x) => x.kind === 'page')) {
      assert.equal(await ADMIN_PAGE_LOADERS[r.path](cookie, { id: target }), null, `${kind} ${r.path}`);
    }
  }
  assert.deepEqual(calls, [], '가드에 걸리면 조회 함수가 불리지 않음');
  assert.deepEqual(await snapshot(allIds), before, 'DB 쓰기 없음');
  const left = await query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = ANY($1)', [acc.expiredHashes]);
  assert.equal(left.rows[0].n, 3, '만료 세션 행 세 개 모두 남음');
});

test('가입자 목록·상세 로더: 관리자 쿠키로 데이터 반환(해시 없음, 읽기만), 렌더 결과에도 해시 없음, 없는 사용자는 null', async () => {
  const { ids, rows: learners } = await makeLearners();
  const acc = await makeAccounts();
  const allRows = [...Object.values(acc.rows), ...Object.values(learners)];
  const before = await snapshot(allRows.map((r) => r.id));

  const home = await loadAdminHome(acc.cookies.admin);
  assert.equal(home.tab, 'users');
  const listed = home.items.filter((u) => Object.values(ids).includes(u.loginId));
  assert.equal(listed.length, 3);
  const user = await loadAdminUser(acc.cookies.admin, String(learners.busy.id));
  assert.equal(user.tab, 'users');
  assert.equal(user.detail.user.loginId, ids.busy);
  assert.equal(user.detail.progress.stalled.lessonId, '1-2');
  assert.equal(await loadAdminUser(acc.cookies.admin, '999999999999999999'), null, '없는 사용자 → null(404)');
  assert.equal(await loadAdminUser(acc.cookies.admin, 'abc'), null, '틀린 id → null(404)');

  // ADMIN_ROUTES의 새 페이지 항목이 로더 표에 있고, 관리자면 데이터
  const route = ADMIN_ROUTES.find((r) => r.path === '/admin/users/[id]');
  assert.ok(route, 'ADMIN_ROUTES에 가입자 상세');
  const viaTable = await ADMIN_PAGE_LOADERS[route.path](acc.cookies.admin, { id: String(learners.busy.id) });
  assert.deepEqual(viaTable, user);

  noHash(JSON.stringify([home, user]), allRows, '로더 응답');
  const html =
    renderToStaticMarkup(createElement(AdminView, { data: home })) + renderToStaticMarkup(createElement(AdminUserView, { data: user }));
  noHash(html, allRows, '렌더 결과');
  assert.ok(html.includes(ids.busy) && html.includes('레슨 1.2'));

  assert.deepEqual(await snapshot(allRows.map((r) => r.id)), before, '읽기만 함');
});
