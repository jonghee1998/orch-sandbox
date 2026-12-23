// 관리 화면 피드백 모아보기·처리 완료(CI db 잡 전용: npm run test:db, DATABASE_URL 필요).
// - 003_feedback_handled.sql: feedback.handled_at 열·created_at 인덱스, 다시 적용해도 기존 행 보존
// - 목록: 최신순(created_at 내림차순, 같으면 id 내림차순), 종류·레슨·처리 여부 필터 조합, 쪽 나눔
// - '이해 안 돼요' 순위: 최근 30일·미처리만, 많은 순(같으면 lesson_id 순), lesson_id 없는 의견 제외
// - POST /api/admin/feedback/[id]/handled: 관리자 200 + handled_at(재요청에도 첫 시각 유지, 다른 행·열 불변),
//   익명·일반·만료·설정만 된 일반 계정은 같은 출처·JSON 본문이어도 404이고 쓰기 없음, 다른 출처 403
// - 피드백 페이지 로더: 관리자가 아니면 null이고 의견 조회 없음, 관리자면 데이터
// 세션 종류: 익명 · 일반 · 만료(일반·관리자·설정만) · 설정만 된 일반 계정(ADMIN_LOGIN_IDS에 들었지만 발급 표시 없음) · 발급된 관리자.
// 아이디·이름·본문은 모두 지어낸 값, 주소는 문서용 대역(2001:db8::/32). 발급 비밀번호 평문은 변수로만 쓰고 출력하지 않는다.
// 규칙: 테스트마다 고유 레슨 id(접두어+무작위)를 쓰고, 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE, generateSessionToken, hashSessionToken } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import { ADMIN_ROUTES } from '../../lib/admin.ts';
import { ADMIN_PAGE_LOADERS, loadAdminFeedback } from '../../lib/admin-pages.ts';
import { DEFAULT_FEEDBACK_FILTER } from '../../lib/admin-feedback-calc.ts';
import { confusedRanking, feedbackLessonOptions, listAdminFeedback, markFeedbackHandled } from '../../lib/admin-feedback.ts';
import { issueAdminAccount } from '../../scripts/admin-account.mjs';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as loginRoute from '../../app/api/auth/login/route.ts';
import * as handledRoute from '../../app/api/admin/feedback/[id]/handled/route.ts';

const BASE = 'http://localhost:3000';
const HANDLED_PATH = '/api/admin/feedback/[id]/handled';
const uid = (prefix = 'tafb') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::b`;
/** 이 테스트만 쓰는 가짜 레슨 id(실제 레슨과 겹치지 않음). */
const ulesson = () => `zz${randomBytes(5).toString('hex')}`;

const createdIds = new Set();
const usedAddrs = new Set();
const feedbackIds = new Set();
const savedAdminIds = process.env.ADMIN_LOGIN_IDS;

after(async () => {
  try {
    if (feedbackIds.size) await query('DELETE FROM feedback WHERE id = ANY($1::bigint[])', [[...feedbackIds]]);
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

/**
 * 의견 행을 직접 넣는다. ago: 몇 분 전에 만든 것으로 할지(기본 0). at을 주면 그 시각 그대로.
 * handledAgo: 몇 분 전에 처리했는지(null이면 미처리).
 */
async function addFeedback({ kind = 'confused', body, lessonId = null, ago = 0, at = null, handledAgo = null, page = '/', level = null, ai = null } = {}) {
  const { rows } = await query(
    `INSERT INTO feedback (kind, body, page, lesson_id, level, ai, created_at, handled_at)
     VALUES ($1, $2, $3, $4, $5, $6,
             COALESCE($7::timestamptz, now() - make_interval(mins => $8::int)),
             CASE WHEN $9::int IS NULL THEN NULL ELSE now() - make_interval(mins => $9::int) END)
     RETURNING id`,
    [kind, body ?? `지어낸 의견 ${randomBytes(4).toString('hex')}`, page, lessonId, level, ai, at, ago, handledAgo],
  );
  const id = String(rows[0].id);
  feedbackIds.add(id);
  return id;
}

const fbRows = async (ids) =>
  (
    await query(
      `SELECT id, user_id, kind, body, page, lesson_id, level, ai, created_at, handled_at FROM feedback WHERE id = ANY($1::bigint[]) ORDER BY id`,
      [ids],
    )
  ).rows.map((r) => JSON.stringify(r));
const handledAtOf = async (id) => (await query('SELECT handled_at FROM feedback WHERE id = $1', [id])).rows[0].handled_at;

function request(path, method, { body, cookie, origin = BASE, contentType = 'application/json' } = {}) {
  const addr = uaddr();
  usedAddrs.add(addr);
  const h = { 'x-forwarded-for': addr };
  if (origin) h.origin = origin;
  if (body !== undefined && body !== null && contentType) h['content-type'] = contentType;
  if (cookie) h.cookie = cookie;
  return new Request(`${BASE}${path}`, { method, headers: h, body: body ?? undefined });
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

async function signupNormal(loginId) {
  const r = await call(
    signupRoute.POST,
    request('/api/auth/signup', 'POST', { body: JSON.stringify({ displayName: '테스트', loginId, password: 'fake-pass-123', agreeTerms: true }) }),
  );
  assert.equal(r.status, 201, '가입');
  return sidFrom(r.res);
}

async function login(loginId, password) {
  const r = await call(loginRoute.POST, request('/api/auth/login', 'POST', { body: JSON.stringify({ loginId, password }) }));
  assert.equal(r.status, 200, '로그인');
  return sidFrom(r.res);
}

const userRow = async (loginId) => (await query('SELECT id, admin_issued_at FROM users WHERE login_id = $1', [loginId])).rows[0];

/** 만료된 세션 행을 직접 넣는다. 로그인(createSession)은 만료 행을 지우므로 로그인을 모두 끝낸 뒤에 불러요. */
async function expiredSession(userId) {
  const token = generateSessionToken();
  await query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() - interval '1 minute')`, [
    hashSessionToken(token),
    userId,
  ]);
  return { cookie: `${SESSION_COOKIE}=${token}`, tokenHash: hashSessionToken(token) };
}

/** 일반 · 설정만 된 일반 · 발급된 관리자(+ 각자의 만료 세션). 만든 뒤 ADMIN_LOGIN_IDS = [관리자, 설정만 된 일반]. */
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
  const expired = [await expiredSession(rows.normal.id), await expiredSession(rows.admin.id), await expiredSession(rows.listed.id)];
  return {
    ids: { adminId, normalId, listedId },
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

const deniedCookies = (acc) => ({
  anonymous: undefined,
  normal: acc.cookies.normal,
  listed: acc.cookies.listed,
  badShape: `${SESSION_COOKIE}=bad`,
  unknown: `${SESSION_COOKIE}=${generateSessionToken()}`,
  expiredNormal: acc.cookies.expiredNormal,
  expiredAdmin: acc.cookies.expiredAdmin,
  expiredListed: acc.cookies.expiredListed,
});

/** 처리 완료 API를 ADMIN_ROUTES 항목의 요청 형식(같은 출처 + JSON + 본문 {})으로 부른다. */
function markHandled(id, cookie, opts = {}) {
  const route = ADMIN_ROUTES.find((r) => r.method === 'POST' && r.path === HANDLED_PATH);
  const path = route.path.replace('[id]', encodeURIComponent(String(id)));
  return call(
    handledRoute.POST,
    request(path, route.method, { body: route.request.body, contentType: route.request.contentType, cookie, ...opts }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

const all = (over) => ({ ...DEFAULT_FEEDBACK_FILTER, status: 'all', ...over });

// ---------- 스키마 ----------
test('003_feedback_handled: feedback.handled_at(timestamptz, 널 허용, 기본값 없음)·created_at 인덱스, 다시 적용해도 기존 행 그대로', async () => {
  const { rows } = await query(
    `SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'feedback' AND column_name = 'handled_at'`,
  );
  assert.equal(rows.length, 1, 'handled_at 열');
  assert.equal(rows[0].data_type, 'timestamp with time zone');
  assert.equal(rows[0].is_nullable, 'YES');
  assert.equal(rows[0].column_default, null);
  const idx = await query(`SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'feedback'`);
  assert.ok(idx.rows.some((r) => /\(created_at DESC, id DESC\)/.test(r.indexdef)), 'feedback(created_at DESC, id DESC)');

  const lesson = ulesson();
  const open = await addFeedback({ lessonId: lesson, body: '지어낸 기존 의견', level: 'beginner', ai: 'claude' });
  const handled = await addFeedback({ lessonId: lesson, handledAgo: 5 });
  const before = await fbRows([open, handled]);
  assert.equal(await handledAtOf(open), null, '기존 행은 미처리(NULL)');
  const sql = fs.readFileSync(new URL('../../db/migrations/003_feedback_handled.sql', import.meta.url), 'utf8');
  await query(sql);
  assert.deepEqual(await fbRows([open, handled]), before, '다시 적용해도 행·값 그대로');
});

// ---------- 목록·필터·쪽 ----------
test('목록: 최신순(같은 시각이면 id 내림차순), 종류·레슨·처리 여부 필터 조합, 쪽 나눔', async () => {
  const a = ulesson();
  const b = ulesson();
  const same = new Date(Date.now() - 10 * 60000).toISOString();
  const x1 = await addFeedback({ kind: 'confused', lessonId: a, ago: 60 });
  const x2 = await addFeedback({ kind: 'confused', lessonId: a, at: same });
  const x3 = await addFeedback({ kind: 'confused', lessonId: a, at: same }); // x2와 같은 시각, id가 더 큼
  const x4 = await addFeedback({ kind: 'bug', lessonId: a, ago: 1, handledAgo: 0 });
  const x5 = await addFeedback({ kind: 'confused', lessonId: a, ago: 30, handledAgo: 2 });
  const y1 = await addFeedback({ kind: 'confused', lessonId: b, ago: 5 });

  const ids = async (f, size) => (await listAdminFeedback(f, size)).items.map((i) => i.id);
  // 레슨 a 전체: 최신순, 같은 시각은 id 큰 쪽 먼저
  assert.deepEqual(await ids(all({ lesson: a })), [x4, x3, x2, x5, x1]);
  // 처리 여부
  assert.deepEqual(await ids(all({ lesson: a, status: 'open' })), [x3, x2, x1]);
  assert.deepEqual(await ids(all({ lesson: a, status: 'handled' })), [x4, x5]);
  // 종류 + 레슨 + 처리 여부 조합
  assert.deepEqual(await ids(all({ lesson: a, kind: 'confused', status: 'open' })), [x3, x2, x1]);
  assert.deepEqual(await ids(all({ lesson: a, kind: 'confused', status: 'handled' })), [x5]);
  assert.deepEqual(await ids(all({ lesson: a, kind: 'bug', status: 'open' })), []);
  assert.deepEqual(await ids(all({ lesson: a, kind: 'bug' })), [x4]);
  assert.deepEqual(await ids(all({ lesson: b, kind: 'confused', status: 'open' })), [y1]);
  assert.deepEqual(await ids(all({ lesson: b, kind: 'idea' })), []);
  // 종류만(레슨 없음) 걸어도 다른 종류는 안 나옴
  const bugs = await listAdminFeedback(all({ kind: 'bug' }), 1000);
  assert.ok(bugs.items.every((i) => i.kind === 'bug'));
  assert.ok(bugs.items.some((i) => i.id === x4));
  assert.ok(!bugs.items.some((i) => [x1, x2, x3, x5, y1].includes(i.id)));
  // 미처리만(기본값)에는 처리된 의견이 없음
  const open = await listAdminFeedback({ ...DEFAULT_FEEDBACK_FILTER }, 1000);
  assert.ok(open.items.every((i) => i.handledAt === null));

  // 쪽 나눔: 2개씩 → 3쪽, 넘는 쪽 번호는 마지막 쪽으로
  const p1 = await listAdminFeedback(all({ lesson: a, page: 1 }), 2);
  assert.equal(p1.total, 5);
  assert.equal(p1.pageCount, 3);
  assert.deepEqual(p1.items.map((i) => i.id), [x4, x3]);
  assert.deepEqual((await listAdminFeedback(all({ lesson: a, page: 2 }), 2)).items.map((i) => i.id), [x2, x5]);
  const p9 = await listAdminFeedback(all({ lesson: a, page: 9 }), 2);
  assert.equal(p9.filter.page, 3);
  assert.deepEqual(p9.items.map((i) => i.id), [x1]);

  // 항목 모양: 해시·사용자 id 없음, 처리 시각
  const one = (await listAdminFeedback(all({ lesson: a, kind: 'bug' }))).items[0];
  assert.deepEqual(Object.keys(one).sort(), ['ai', 'body', 'createdAt', 'handledAt', 'id', 'kind', 'lessonId', 'level', 'page', 'signedIn']);
  assert.equal(typeof one.handledAt, 'string');
  assert.equal(one.signedIn, false);

  // 레슨 선택지에 두 레슨이 들어 있음
  const lessons = await feedbackLessonOptions();
  assert.ok(lessons.includes(a) && lessons.includes(b));
});

// ---------- 순위 ----------
test("'이해 안 돼요' 순위: 최근 30일·미처리만, 많은 순(같으면 lesson_id 순), 31일 전·처리된 의견·다른 종류·레슨 없는 의견 제외", async () => {
  const p = `zz${randomBytes(4).toString('hex')}`;
  const A = `${p}-a`;
  const B = `${p}-b`;
  const C = `${p}-c`;
  const D = `${p}-d`;
  const E = `${p}-e`;
  // A: 미처리 confused 3개(29일 전 포함) + 처리된 것 2개 + 31일 전 2개 + 다른 종류 2개 → 3
  for (const ago of [1, 60, 29 * 24 * 60]) await addFeedback({ lessonId: A, ago });
  for (let i = 0; i < 2; i++) await addFeedback({ lessonId: A, ago: 10, handledAgo: 5 });
  for (let i = 0; i < 2; i++) await addFeedback({ lessonId: A, ago: 31 * 24 * 60 });
  for (const kind of ['wrong', 'idea']) await addFeedback({ kind, lessonId: A, ago: 3 });
  // B: 3개(A와 동률 → lesson_id 순으로 A 다음)
  for (let i = 0; i < 3; i++) await addFeedback({ lessonId: B, ago: 2 + i });
  // C: 4개 → 1등
  for (let i = 0; i < 4; i++) await addFeedback({ lessonId: C, ago: 7 });
  // D: 31일 전·처리됨뿐 → 순위에 없음
  await addFeedback({ lessonId: D, ago: 31 * 24 * 60 });
  await addFeedback({ lessonId: D, ago: 1, handledAgo: 0 });
  // E: 다른 종류뿐 → 없음
  await addFeedback({ kind: 'bug', lessonId: E, ago: 1 });
  // 레슨 없는 confused → 제외
  for (let i = 0; i < 5; i++) await addFeedback({ lessonId: null, ago: 1 });

  const ranking = await confusedRanking(100000);
  assert.ok(ranking.every((r) => typeof r.lessonId === 'string' && r.lessonId.length > 0), 'lesson_id 없는 줄 없음');
  const mine = ranking.filter((r) => r.lessonId.startsWith(`${p}-`));
  assert.deepEqual(mine, [
    { lessonId: C, count: 4 },
    { lessonId: A, count: 3 },
    { lessonId: B, count: 3 },
  ]);
  // 전체 순서도 많은 순(같으면 lesson_id 문자열 순)
  for (let i = 1; i < ranking.length; i++) {
    const [x, y] = [ranking[i - 1], ranking[i]];
    assert.ok(x.count > y.count || (x.count === y.count && x.lessonId < y.lessonId), `${i}번째 순서`);
  }
});

// ---------- 처리 완료 ----------
test('처리 완료(관리자): 200 { id, handledAt }, 재요청에도 첫 시각 유지, 그 행의 다른 열·다른 행 불변', async () => {
  const acc = await makeAccounts();
  const lesson = ulesson();
  const target = await addFeedback({ lessonId: lesson, body: '지어낸 대상 의견', level: 'beginner', ai: 'chatgpt,claude', page: '/lessons/x' });
  const other1 = await addFeedback({ lessonId: lesson });
  const other2 = await addFeedback({ lessonId: lesson, kind: 'idea', handledAgo: 60 });
  const others = await fbRows([other1, other2]);
  const [targetBefore] = (await fbRows([target])).map((r) => JSON.parse(r));

  const r1 = await markHandled(target, acc.cookies.admin);
  assert.equal(r1.status, 200);
  assert.equal(r1.res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(r1.data).sort(), ['handledAt', 'id']);
  assert.equal(r1.data.id, target);
  const first = await handledAtOf(target);
  assert.ok(first instanceof Date);
  assert.equal(r1.data.handledAt, first.toISOString());

  await new Promise((res) => setTimeout(res, 20));
  const r2 = await markHandled(target, acc.cookies.admin);
  assert.equal(r2.status, 200);
  assert.equal(r2.data.handledAt, first.toISOString(), '두 번째 요청도 첫 시각');
  assert.equal((await handledAtOf(target)).toISOString(), first.toISOString(), 'DB도 첫 시각 그대로');
  // 함수를 직접 불러도 같음
  assert.equal((await markFeedbackHandled(target)).handledAt, first.toISOString());

  const [targetAfter] = (await fbRows([target])).map((r) => JSON.parse(r));
  assert.deepEqual({ ...targetAfter, handled_at: null }, { ...targetBefore, handled_at: null }, '다른 열 그대로');
  assert.deepEqual(await fbRows([other1, other2]), others, '다른 행 그대로');

  // 없는 의견·틀린 id는 404, 변화 없음
  for (const bad of ['999999999999999', '0', 'abc', '1;DROP', '']) {
    const r = await markHandled(bad, acc.cookies.admin);
    assert.equal(r.status, 404, JSON.stringify(bad));
  }
  assert.deepEqual(await fbRows([other1, other2]), others);
});

test('처리 완료: 같은 출처·JSON 본문을 갖춘 요청이어도 익명·일반·만료·설정만 된 일반 계정은 404이고 handled_at 등 쓰기 없음(만료 세션 행 유지)', async () => {
  const acc = await makeAccounts();
  const lesson = ulesson();
  const targets = [await addFeedback({ lessonId: lesson }), await addFeedback({ lessonId: lesson, kind: 'bug' })];
  const before = await fbRows(targets);

  const apiRoutes = ADMIN_ROUTES.filter((r) => r.kind === 'api');
  const route = apiRoutes.find((r) => r.method === 'POST' && r.path === HANDLED_PATH);
  assert.ok(route, 'ADMIN_ROUTES에 처리 완료 항목');
  assert.equal(route.request.origin, 'same-origin');
  assert.equal(route.request.contentType, 'application/json');
  assert.equal(route.request.body, '{}');
  for (const [kind, cookie] of Object.entries(deniedCookies(acc))) {
    for (const id of targets) {
      const r = await markHandled(id, cookie);
      assert.equal(r.status, 404, kind);
      assert.equal(r.res.headers.get('cache-control'), 'no-store', kind);
      assert.equal(r.data?.handledAt, undefined, kind);
      assert.equal(r.res.headers.get('set-cookie'), null, kind);
    }
  }
  assert.deepEqual(await fbRows(targets), before, 'handled_at 등 그대로');
  for (const id of targets) assert.equal(await handledAtOf(id), null);
  const left = await query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = ANY($1)', [acc.expiredHashes]);
  assert.equal(left.rows[0].n, 3, '만료 세션 행 세 개 모두 남음');
});

test('처리 완료: 다른 출처(관리자 쿠키라도)·Origin 없음 403, JSON 아님 415 — 쓰기 없음', async () => {
  const acc = await makeAccounts();
  const target = await addFeedback({ lessonId: ulesson() });
  const before = await fbRows([target]);
  const cross = await markHandled(target, acc.cookies.admin, { origin: 'https://evil.example' });
  assert.equal(cross.status, 403);
  assert.equal(cross.res.headers.get('cache-control'), 'no-store');
  assert.equal((await markHandled(target, acc.cookies.admin, { origin: null })).status, 403);
  assert.equal((await markHandled(target, acc.cookies.admin, { contentType: 'text/plain' })).status, 415);
  assert.equal((await markHandled(target, acc.cookies.normal, { origin: 'https://evil.example' })).status, 403);
  assert.deepEqual(await fbRows([target]), before);
  assert.equal(await handledAtOf(target), null);
});

// ---------- 페이지 로더 ----------
test('피드백 페이지 로더: 익명·일반·만료·설정만 된 일반 계정이면 null이고 의견 조회 없음, 관리자면 필터 데이터(본문 포함, 해시 없음)', async () => {
  const acc = await makeAccounts();
  const lesson = ulesson();
  const body = `지어낸 본문 <script>x</script> ${randomBytes(3).toString('hex')}`;
  const f1 = await addFeedback({ lessonId: lesson, body });
  const f2 = await addFeedback({ lessonId: lesson, kind: 'idea', handledAgo: 1, ago: 5 });
  const before = await fbRows([f1, f2]);

  const calls = [];
  const spy = async (admin, filter) => {
    calls.push(filter);
    return { tab: 'feedback', viewer: { displayName: admin.displayName, loginId: admin.loginId }, items: [], filter, total: 0, pageCount: 1, lessons: [], ranking: [] };
  };
  const load = ADMIN_PAGE_LOADERS['/admin/feedback'];
  assert.ok(load);
  for (const [kind, cookie] of Object.entries(deniedCookies(acc))) {
    assert.equal(await loadAdminFeedback(cookie, all({ lesson }), spy), null, kind);
    const data = await load(cookie, {}, { lesson, status: 'all' });
    assert.equal(data, null, kind);
  }
  assert.deepEqual(calls, [], '가드에 걸리면 의견 조회 함수가 불리지 않음');
  assert.deepEqual(await fbRows([f1, f2]), before, '쓰기 없음');
  const left = await query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = ANY($1)', [acc.expiredHashes]);
  assert.equal(left.rows[0].n, 3, '만료 세션 행 유지');

  // 관리자: 주소 쿼리를 필터로 읽어 데이터를 돌려줌
  const data = await load(acc.cookies.admin, {}, { lesson, status: 'all' });
  assert.equal(data.tab, 'feedback');
  assert.deepEqual(data.viewer, { displayName: data.viewer.displayName, loginId: acc.ids.adminId });
  assert.deepEqual(data.filter, all({ lesson, page: 1 }));
  assert.deepEqual(data.items.map((i) => i.id), [f1, f2]);
  assert.equal(data.items[0].body, body, '본문은 저장된 글자 그대로');
  assert.equal(data.total, 2);
  assert.ok(data.lessons.includes(lesson));
  assert.ok(Array.isArray(data.ranking));
  assert.doesNotMatch(JSON.stringify(data), /hash|scrypt/i);
  // 기본(쿼리 없음)은 미처리만
  const open = await load(acc.cookies.admin, {}, { lesson });
  assert.deepEqual(open.items.map((i) => i.id), [f1]);
  // spy로도 관리자면 불림
  assert.ok(await loadAdminFeedback(acc.cookies.admin, all({ lesson }), spy));
  assert.equal(calls.length, 1);
  assert.deepEqual(await fbRows([f1, f2]), before, '읽기만 함');

  setAdmins(acc.ids.listedId);
  assert.equal(await load(acc.cookies.admin, {}, {}), null, '설정에서 빠지면 관리자 아님');
});
