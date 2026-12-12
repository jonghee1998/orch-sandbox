// /api/me/** 저장·격리·이관·동시성 검사(CI db 잡 전용: npm run test:db, DATABASE_URL 필요, 가짜 데이터).
// route handler를 직접 import해 표준 Request로 부른다(같은 출처 Origin 헤더 포함).
// 규칙: 테스트마다 고유 아이디로 사용자를 만들고 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE, createSession } from '../../lib/auth/session.ts';
import { sessionTicket } from '../../lib/auth/ticket.ts';
import { lessonCatalog } from '../../lib/lesson-catalog.ts';
import { IMPORT_MAX_BYTES, IMPORT_MAX_QUIZ } from '../../lib/learner-validate.ts';
import { kstDate, lessonNotice } from '../../lib/lesson-updates.ts';
import * as profileRoute from '../../app/api/me/profile/route.ts';
import * as progressRoute from '../../app/api/me/progress/route.ts';
import * as quizRoute from '../../app/api/me/quiz/route.ts';
import * as importRoute from '../../app/api/me/import/route.ts';

const BASE = 'http://localhost:3000';
const uid = (prefix = 'tme') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
const created = new Set();

after(async () => {
  try {
    if (created.size) await query('DELETE FROM users WHERE login_id = ANY($1)', [[...created]]);
  } finally {
    await closeDb();
  }
});

const catalog = lessonCatalog();
const LESSONS = [...catalog.keys()];
const L1 = '1-1';
const L2 = '1-2';
const L3 = '1-3';
const QMAX = catalog.get(L1).beginner0;
const iso = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 사용자 행과 세션을 직접 만든다(가입 라우트의 scrypt·시도 제한을 피함). 프로필 행은 만들지 않는다(가입과 같음). */
async function makeUser() {
  const loginId = uid();
  created.add(loginId);
  const { rows } = await query(
    `INSERT INTO users (login_id, display_name, password_hash, recovery_hash, terms_agreed_at)
     VALUES ($1, '테스트', 'scrypt$fake', 'scrypt$fake', now()) RETURNING id`,
    [loginId],
  );
  const id = String(rows[0].id);
  return { id, loginId, ...(await newSession(id)) };
}
async function newSession(userId) {
  const s = await createSession(userId);
  return { cookie: `${SESSION_COOKIE}=${s.token}`, ticket: sessionTicket(s.tokenHash) };
}

/** 라우트를 부른다. 모든 응답이 no-store인지 함께 확인한다. */
async function call(fn, path, method, { cookie, body, headers = {} } = {}) {
  const h = { origin: BASE, ...headers };
  if (body !== undefined && !('content-type' in h)) h['content-type'] = 'application/json';
  if (cookie) h.cookie = cookie;
  for (const k of Object.keys(h)) if (h[k] === undefined) delete h[k];
  const res = await fn(
    new Request(`${BASE}/api/me/${path}`, {
      method,
      headers: h,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
  assert.equal(res.headers.get('cache-control'), 'no-store', `${method} ${path} no-store`);
  const text = await res.text();
  return { status: res.status, text, data: text ? JSON.parse(text) : null };
}
const api = {
  getProfile: (u) => call(profileRoute.GET, 'profile', 'GET', { cookie: u.cookie }),
  putProfile: (u, body, o) => call(profileRoute.PUT, 'profile', 'PUT', { cookie: u.cookie, body, ...o }),
  getProgress: (u) => call(progressRoute.GET, 'progress', 'GET', { cookie: u.cookie }),
  postProgress: (u, body, o) => call(progressRoute.POST, 'progress', 'POST', { cookie: u.cookie, body, ...o }),
  getQuiz: (u) => call(quizRoute.GET, 'quiz', 'GET', { cookie: u.cookie }),
  postQuiz: (u, body, o) => call(quizRoute.POST, 'quiz', 'POST', { cookie: u.cookie, body, ...o }),
  postImport: (u, body, o) => call(importRoute.POST, 'import', 'POST', { cookie: u.cookie, body, ...o }),
};
const seen = (u, lessonId, visitId = randomUUID(), epoch = 0) =>
  api.postProgress(u, { ticket: u.ticket, lessonId, seen: true, visitId, epoch });
const done = (u, lessonId, epoch = 0) => api.postProgress(u, { ticket: u.ticket, lessonId, done: true, epoch });
const quizBody = (u, over = {}) => ({
  ticket: u.ticket,
  epoch: 0,
  clientId: randomUUID(),
  lessonId: L1,
  level: 'beginner0',
  correct: 1,
  total: QMAX,
  at: ago(1),
  ...over,
});
const profileOf = (level, updatedAt, ais = [{ ai: 'claude', plan: 'free' }]) => ({ level, ais, updatedAt });

/** 사용자의 저장 상태 전체(비교용) */
async function dbState(userId) {
  const one = async (sql) => (await query(sql, [userId])).rows;
  return {
    profile: (await one('SELECT level, ais, updated_at, progress_epoch, started_at FROM profiles WHERE user_id = $1')).map((r) => ({
      ...r,
      updated_at: iso(r.updated_at),
      started_at: iso(r.started_at),
    })),
    progress: (await one('SELECT lesson_id, seen_at, done_at FROM progress WHERE user_id = $1 ORDER BY lesson_id')).map((r) => ({
      lesson_id: r.lesson_id,
      seen_at: iso(r.seen_at),
      done_at: iso(r.done_at),
    })),
    quiz: (await one('SELECT client_id, lesson_id, correct, total FROM quiz_results WHERE user_id = $1 ORDER BY client_id')),
    visits: (await one('SELECT lesson_id, visit_id FROM progress_visits WHERE user_id = $1 ORDER BY lesson_id, visit_id')),
    receipts: (await one('SELECT batch_id FROM import_receipts WHERE user_id = $1 ORDER BY batch_id')),
  };
}
const EMPTY_STATE = { profile: [], progress: [], quiz: [], visits: [], receipts: [] };

// ---------- 인증·격리·관문 ----------
test('미인증은 모든 /api/me 요청이 401', async () => {
  const fake = { cookie: `${SESSION_COOKIE}=${'A'.repeat(43)}`, ticket: 'x' };
  for (const u of [{ cookie: undefined, ticket: 'x' }, fake]) {
    assert.equal((await api.getProfile(u)).status, 401);
    assert.equal((await api.getProgress(u)).status, 401);
    assert.equal((await api.getQuiz(u)).status, 401);
    assert.equal((await api.putProfile(u, { ticket: 'x', profile: profileOf('beginner', ago(1)) })).status, 401);
    assert.equal((await seen(u, L1)).status, 401);
    assert.equal((await api.postQuiz(u, quizBody(u))).status, 401);
    assert.equal((await api.postImport(u, { ticket: 'x', batchId: randomUUID(), epoch: 0, progress: [], quiz: [] })).status, 401);
  }
});

test('프로필 행 없는 계정: GET은 {profile:null, progressEpoch:0, startedAt:null}, 첫 쓰기의 빈 행은 브라우저 프로필을 이기지 않음', async () => {
  const u = await makeUser();
  const g = await api.getProfile(u);
  assert.equal(g.status, 200);
  assert.deepEqual(g.data, { profile: null, progressEpoch: 0, startedAt: null, loginId: u.loginId, sessionTicket: u.ticket });
  assert.deepEqual((await api.getProgress(u)).data, { progress: {}, progressEpoch: 0, startedAt: null });
  assert.deepEqual((await api.getQuiz(u)).data, { quiz: [], progressEpoch: 0 });

  // 첫 쓰기(진도)가 빈 행을 만든다: level NULL, updated_at 1970
  assert.equal((await seen(u, L1)).status, 200);
  const row = (await query('SELECT level, updated_at FROM profiles WHERE user_id = $1', [u.id])).rows[0];
  assert.equal(row.level, null);
  assert.equal(iso(row.updated_at), '1970-01-01T00:00:00.000Z');
  assert.equal((await api.getProfile(u)).data.profile, null);

  // 아주 오래된 브라우저 프로필도 빈 행을 이긴다
  const p = profileOf('beginner', '2001-01-01T00:00:00.000Z');
  const put = await api.putProfile(u, { ticket: u.ticket, profile: p });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.data.applied, true);
  assert.deepEqual(put.data.profile, p);
});

test('level이 NULL인 행의 progress_epoch를 1로 바꾸면 GET은 {profile:null, progressEpoch:1}', async () => {
  const u = await makeUser();
  await query(`INSERT INTO profiles (user_id, level, updated_at) VALUES ($1, NULL, 'epoch')`, [u.id]);
  await query('UPDATE profiles SET progress_epoch = 1 WHERE user_id = $1', [u.id]);
  const g = await api.getProfile(u);
  assert.equal(g.data.profile, null);
  assert.equal(g.data.progressEpoch, 1);
});

test('두 계정 격리: A 세션으로 B 데이터를 읽거나 쓸 수 없음(본문의 user id는 무시)', async () => {
  const a = await makeUser();
  const b = await makeUser();
  assert.equal((await seen(b, L2)).status, 200);
  assert.equal((await api.postQuiz(b, quizBody(b))).status, 200);
  assert.equal((await api.putProfile(b, { ticket: b.ticket, profile: profileOf('advanced', ago(1)) })).status, 200);
  const bBefore = await dbState(b.id);

  // A로 읽으면 A 것만
  assert.deepEqual((await api.getProgress(a)).data.progress, {});
  assert.deepEqual((await api.getQuiz(a)).data.quiz, []);
  assert.equal((await api.getProfile(a)).data.profile, null);
  assert.equal((await api.getProfile(a)).data.loginId, a.loginId);

  // A 쿠키 + B 티켓 → 409, A 쿠키 + 본문 userId=B → A에만 씀
  const mixed = { ...a, ticket: b.ticket };
  assert.equal((await seen(mixed, L1)).status, 409);
  const r = await api.postProgress(a, { ticket: a.ticket, lessonId: L1, seen: true, visitId: randomUUID(), epoch: 0, userId: b.id, user_id: b.id });
  assert.equal(r.status, 200);
  assert.deepEqual(await dbState(b.id), bBefore, 'B는 그대로');
  assert.deepEqual(Object.keys((await api.getProgress(a)).data.progress), [L1]);
});

test('다른 출처 쓰기 403, JSON 아님 415 — 아무것도 안 써짐', async () => {
  const u = await makeUser();
  for (const headers of [{ origin: 'https://evil.example' }, { origin: undefined }]) {
    assert.equal((await api.putProfile(u, { ticket: u.ticket, profile: profileOf('beginner', ago(1)) }, { headers })).status, 403);
    assert.equal((await api.postProgress(u, { ticket: u.ticket, lessonId: L1, seen: true, visitId: randomUUID(), epoch: 0 }, { headers })).status, 403);
    assert.equal((await api.postQuiz(u, quizBody(u), { headers })).status, 403);
    assert.equal((await api.postImport(u, { ticket: u.ticket, batchId: randomUUID(), epoch: 0, progress: [], quiz: [] }, { headers })).status, 403);
  }
  const text = { headers: { 'content-type': 'text/plain' } };
  assert.equal((await api.putProfile(u, JSON.stringify({ ticket: u.ticket }), text)).status, 415);
  assert.equal((await api.postProgress(u, 'lessonId=1-1', text)).status, 415);
  assert.equal((await api.postQuiz(u, 'x', text)).status, 415);
  assert.equal((await api.postImport(u, 'x', text)).status, 415);
  assert.deepEqual(await dbState(u.id), EMPTY_STATE);
});

test('잘못된 level·ais·없는 lessonId·점수 범위 밖은 400', async () => {
  const u = await makeUser();
  const bad = [
    await api.putProfile(u, { ticket: u.ticket, profile: profileOf('expert', ago(1)) }),
    await api.putProfile(u, { ticket: u.ticket, profile: profileOf('beginner', ago(1), [{ ai: 'chatgpt', plan: 'nope' }]) }),
    await api.putProfile(u, { ticket: u.ticket, profile: profileOf('beginner', ago(1), []) }),
    await seen(u, '9-99'),
    await done(u, 'x'),
    await api.postQuiz(u, quizBody(u, { lessonId: '9-99' })),
    await api.postQuiz(u, quizBody(u, { correct: QMAX + 1 })),
    await api.postQuiz(u, quizBody(u, { total: QMAX + 1, correct: 0 })),
    await api.postQuiz(u, quizBody(u, { correct: -1 })),
    await api.postImport(u, { ticket: u.ticket, batchId: randomUUID(), epoch: 0, progress: [{ lessonId: '9-99', seenAt: ago(1) }], quiz: [] }),
    await api.postImport(u, { ticket: u.ticket, batchId: randomUUID(), epoch: 0, profile: profileOf('nope', ago(1)), progress: [], quiz: [] }),
  ];
  for (const r of bad) assert.equal(r.status, 400, r.text);
  const st = await dbState(u.id);
  assert.deepEqual([st.progress, st.quiz, st.receipts], [[], [], []]);
});

test('ticket 없음·다른 세션 ticket인 PUT·POST는 409 account_mismatch이고 아무것도 안 써짐', async () => {
  const u = await makeUser();
  const other = await newSession(u.id); // 같은 계정의 다른 세션
  const stranger = await makeUser();
  for (const ticket of [undefined, '', other.ticket, stranger.ticket, u.ticket.toUpperCase()]) {
    const v = { ...u, ticket };
    const rs = [
      await api.putProfile(u, { ticket, profile: profileOf('beginner', ago(1)) }),
      await api.postProgress(u, { ticket, lessonId: L1, seen: true, visitId: randomUUID(), epoch: 0 }),
      await api.postProgress(u, { ticket, lessonId: L1, done: true, epoch: 0 }),
      await api.postQuiz(u, quizBody(v)),
      await api.postImport(u, {
        ticket,
        batchId: randomUUID(),
        epoch: 0,
        profile: profileOf('beginner', ago(1)),
        startedAt: ago(3),
        progress: [{ lessonId: L1, seenAt: ago(2), doneAt: ago(2) }],
        quiz: [quizBody(v)],
      }),
    ];
    for (const r of rs) {
      assert.equal(r.status, 409, r.text);
      assert.deepEqual(r.data, { error: 'account_mismatch' });
    }
  }
  assert.deepEqual(await dbState(u.id), EMPTY_STATE, '프로필 빈 행도 만들지 않음');
  // 다른 세션은 자기 티켓으로 쓸 수 있음
  assert.equal((await seen({ ...u, ...other }, L1)).status, 200);
});

// ---------- 이관 ----------
function quizItems(n, over = {}) {
  return Array.from({ length: n }, () => ({
    clientId: randomUUID(),
    lessonId: L1,
    level: 'beginner0',
    correct: 0,
    total: QMAX,
    at: ago(2),
    ...over,
  }));
}

test('이관: 8 KiB가 넘는 정상 묶음 200, IMPORT_MAX_BYTES·항목 수 초과는 거부', async () => {
  const u = await makeUser();
  const body = { ticket: u.ticket, batchId: randomUUID(), epoch: 0, progress: [], quiz: quizItems(100) };
  assert.ok(Buffer.byteLength(JSON.stringify(body)) > 8 * 1024);
  const ok = await api.postImport(u, body);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.data.quizAdded, 100);

  const tooMany = await api.postImport(u, { ...body, batchId: randomUUID(), quiz: quizItems(IMPORT_MAX_QUIZ + 1) });
  assert.equal(tooMany.status, 413);
  const huge = { ...body, batchId: randomUUID(), quiz: [], pad: 'x'.repeat(IMPORT_MAX_BYTES) };
  assert.equal((await api.postImport(u, huge)).status, 413);
  const st = await dbState(u.id);
  assert.equal(st.quiz.length, 100);
  assert.equal(st.receipts.length, 1);
});

test('이관: 같은 묶음 두 번 → 중복 없음·같은 결과', async () => {
  const u = await makeUser();
  const body = {
    ticket: u.ticket,
    batchId: randomUUID(),
    epoch: 0,
    profile: profileOf('beginner', ago(1)),
    startedAt: ago(5),
    progress: [{ lessonId: L1, seenAt: ago(3), doneAt: ago(3) }, { lessonId: L2, seenAt: ago(2), doneAt: null }],
    quiz: quizItems(3),
  };
  const r1 = await api.postImport(u, body);
  const s1 = await dbState(u.id);
  const r2 = await api.postImport(u, body);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.deepEqual(r2.data, r1.data);
  assert.deepEqual(await dbState(u.id), s1);
  assert.equal(s1.quiz.length, 3);
  assert.equal(s1.progress.length, 2);
});

test('이관: 미래 시각 묶음 커밋 → (응답 유실) → PUT·seen 갱신 → 같은 묶음 재전송에도 프로필·seen_at·done_at·started_at 그대로', async () => {
  const u = await makeUser();
  const future = new Date(Date.now() + 365 * 86400000).toISOString();
  const body = {
    ticket: u.ticket,
    batchId: randomUUID(),
    epoch: 0,
    profile: profileOf('advanced', future),
    startedAt: future,
    progress: [{ lessonId: L1, seenAt: future, doneAt: future }],
    quiz: [],
  };
  const first = await api.postImport(u, body);
  assert.equal(first.status, 200, first.text);
  const afterImport = await dbState(u.id);
  assert.ok(Date.parse(afterImport.profile[0].updated_at) <= Date.now(), '미래 시각은 서버 now로 잘림');
  assert.ok(Date.parse(afterImport.progress[0].seen_at) <= Date.now());

  await wait(20);
  const put = await api.putProfile(u, { ticket: u.ticket, profile: profileOf('beginner', new Date().toISOString()) });
  assert.equal(put.data.applied, true);
  await wait(20);
  assert.equal((await seen(u, L1)).status, 200);
  const before = await dbState(u.id);
  assert.equal(before.profile[0].level, 'beginner');

  const again = await api.postImport(u, body);
  assert.equal(again.status, 200);
  assert.deepEqual(again.data, first.data, '첫 처리 결과 그대로');
  const now = await dbState(u.id);
  assert.deepEqual(now.profile, before.profile);
  assert.deepEqual(now.progress, before.progress);
});

test('이관: 세 묶음 중 둘째 응답 유실 후 둘째부터 재시도해도 중복 없음', async () => {
  const u = await makeUser();
  const mk = (lessonId) => ({ ticket: u.ticket, batchId: randomUUID(), epoch: 0, progress: [{ lessonId, seenAt: ago(2), doneAt: null }], quiz: quizItems(4) });
  const [b1, b2, b3] = [mk(L1), mk(L2), mk(L3)];
  assert.equal((await api.postImport(u, b1)).status, 200);
  assert.equal((await api.postImport(u, b2)).status, 200); // 커밋됐지만 응답을 못 받았다고 가정
  assert.equal((await api.postImport(u, b2)).status, 200);
  assert.equal((await api.postImport(u, b3)).status, 200);
  const st = await dbState(u.id);
  assert.equal(st.quiz.length, 12);
  assert.equal(new Set(st.quiz.map((q) => q.client_id)).size, 12);
  assert.equal(st.progress.length, 3);
  assert.equal(st.receipts.length, 3);
});

test('이관: startedAt이 서버 값보다 이르면 이른 값으로, 늦으면 서버 값 유지', async () => {
  const u = await makeUser();
  assert.equal((await seen(u, L1)).status, 200);
  const server = (await api.getProfile(u)).data.startedAt;
  const later = await api.postImport(u, { ticket: u.ticket, batchId: randomUUID(), epoch: 0, startedAt: new Date(Date.parse(server) + 1000).toISOString(), progress: [], quiz: [] });
  assert.equal(later.status, 200);
  assert.equal((await api.getProfile(u)).data.startedAt, server);
  const early = ago(30);
  assert.equal((await api.postImport(u, { ticket: u.ticket, batchId: randomUUID(), epoch: 0, startedAt: early, progress: [], quiz: [] })).status, 200);
  assert.equal((await api.getProfile(u)).data.startedAt, early);
});

// ---------- 동시성·방문 ----------
test('프로필 PUT: 오래된·같은 updatedAt은 서버 값 유지', async () => {
  const u = await makeUser();
  const t = ago(1);
  assert.equal((await api.putProfile(u, { ticket: u.ticket, profile: profileOf('intermediate', t) })).data.applied, true);
  const same = await api.putProfile(u, { ticket: u.ticket, profile: profileOf('advanced', t) });
  assert.equal(same.data.applied, false);
  assert.equal(same.data.profile.level, 'intermediate', '동률은 서버 유지');
  const old = await api.putProfile(u, { ticket: u.ticket, profile: profileOf('beginner', ago(2)) });
  assert.equal(old.data.applied, false);
  assert.equal(old.data.profile.level, 'intermediate');
  // started_at은 건드리지 않음
  assert.equal(old.data.startedAt, null);
});

test('동시 progress POST 두 개에도 seen_at·done_at이 뒤로 가지 않음', async () => {
  const u = await makeUser();
  assert.equal((await done(u, L1)).status, 200);
  assert.equal((await seen(u, L1)).status, 200);
  const before = (await dbState(u.id)).progress[0];
  const rs = await Promise.all([seen(u, L1), done(u, L1), seen(u, L1), done(u, L1)]);
  for (const r of rs) assert.equal(r.status, 200, r.text);
  const after1 = (await dbState(u.id)).progress[0];
  assert.equal(after1.done_at, before.done_at, '먼저 끝낸 값 유지');
  assert.ok(Date.parse(after1.seen_at) >= Date.parse(before.seen_at));
});

test('방문: 같은 visitId 재시도는 첫 previousSeenAt 그대로, a 커밋 → b → a 재전송에서도 a는 첫 값·b는 a의 seen 시각', async () => {
  const u = await makeUser();
  const first = await seen(u, L1);
  const firstSeen = first.data.progress.seenAt;
  assert.equal(first.data.previousSeenAt, null);
  await wait(10);
  const a = randomUUID();
  const a1 = await seen(u, L1, a);
  assert.equal(a1.data.previousSeenAt, firstSeen);
  const a1Retry = await seen(u, L1, a);
  assert.equal(a1Retry.data.previousSeenAt, a1.data.previousSeenAt, '같은 visitId 재시도');
  const aSeen = a1Retry.data.progress.seenAt;
  await wait(10);
  const b = await seen(u, L1, randomUUID());
  assert.equal(b.data.previousSeenAt, aSeen, 'b는 a의 seen 시각');
  const a2 = await seen(u, L1, a);
  assert.equal(a2.data.previousSeenAt, a1.data.previousSeenAt, 'b가 끼어도 a는 첫 값 그대로');
});

test('방문 판정값 회귀(6단계 내용 변경 표시): 같은 visitId 두 번(첫 응답 유실)·새 visitId·A → B → A 재전송', async () => {
  const u = await makeUser();
  // 처음 보는 레슨: 같은 visitId로 두 번 보내도(첫 응답 유실 가정) 두 응답 모두 첫 방문 기준(null)
  const v0 = randomUUID();
  const f1 = await seen(u, L1, v0);
  await wait(10);
  const f2 = await seen(u, L1, v0);
  assert.equal(f1.status, 200, f1.text);
  assert.equal(f1.data.previousSeenAt, null);
  assert.equal(f2.data.previousSeenAt, f1.data.previousSeenAt, '재전송도 첫 방문 기준(null) 유지');
  const lastSeen = f2.data.progress.seenAt;
  // 새 visitId: 직전 seen 시각으로 바뀜
  await wait(10);
  const a = randomUUID();
  const a1 = await seen(u, L1, a);
  assert.equal(a1.data.previousSeenAt, lastSeen, '새 visitId면 바뀜');
  await wait(10);
  const a1Lost = await seen(u, L1, a);
  assert.equal(a1Lost.data.previousSeenAt, a1.data.previousSeenAt, '같은 visitId 두 번 → 이전 값 유지');
  // A → B → A
  await wait(10);
  const b = await seen(u, L1, randomUUID());
  assert.notEqual(b.data.previousSeenAt, a1.data.previousSeenAt);
  const a2 = await seen(u, L1, a);
  assert.equal(a2.data.previousSeenAt, a1.data.previousSeenAt, 'B가 끼어도 A는 첫 값');
  // 같은 판정값이면 표시 판정도 같아요(레슨 화면은 첫 값을 ref에 고정).
  const tomorrow = kstDate(new Date(Date.parse(a1.data.previousSeenAt) + 86400000).toISOString());
  const updates = [{ date: tomorrow, level: 'major', note: '가짜 중요 변경', summary: ['가짜 요약'] }];
  assert.deepEqual(lessonNotice(updates, a2.data.previousSeenAt, true), lessonNotice(updates, a1.data.previousSeenAt, true));
  assert.equal(lessonNotice(updates, a1.data.previousSeenAt, true).kind, 'review');
  assert.deepEqual(lessonNotice(updates, f2.data.previousSeenAt, true), { kind: 'none' }, '처음 본 레슨은 표시 없음');
});

test('방문: 레슨당 progress_visits 20개 유지(가장 오래된 것부터 지움)', async () => {
  const u = await makeUser();
  const ids = Array.from({ length: 22 }, () => randomUUID());
  for (const id of ids) assert.equal((await seen(u, L1, id)).status, 200);
  assert.equal((await seen(u, L2)).status, 200);
  const rows = (await query('SELECT visit_id FROM progress_visits WHERE user_id = $1 AND lesson_id = $2', [u.id, L1])).rows.map((r) => r.visit_id);
  assert.equal(rows.length, 20);
  assert.deepEqual(new Set(rows), new Set(ids.slice(2)));
  const other = (await query('SELECT count(*)::int AS n FROM progress_visits WHERE user_id = $1 AND lesson_id = $2', [u.id, L2])).rows[0].n;
  assert.equal(other, 1);
});

test('started_at: 첫 seen이 정하고 이후 다른 레슨 재방문에 바뀌지 않음', async () => {
  const u = await makeUser();
  assert.equal((await done(u, L3)).status, 200);
  assert.equal((await api.getProfile(u)).data.startedAt, null, 'done만으로는 정하지 않음');
  const r = await seen(u, L1);
  const started = r.data.startedAt;
  assert.equal(started, r.data.progress.seenAt);
  await wait(10);
  await seen(u, L2);
  await seen(u, L1);
  assert.equal((await api.getProfile(u)).data.startedAt, started);
  assert.equal((await api.getProgress(u)).data.startedAt, started);
});

test('옛 epoch의 progress·quiz·import는 409이고 아무것도 안 써짐', async () => {
  const u = await makeUser();
  await query(`INSERT INTO profiles (user_id, level, updated_at) VALUES ($1, NULL, 'epoch')`, [u.id]);
  await query('UPDATE profiles SET progress_epoch = 1 WHERE user_id = $1', [u.id]);
  const before = await dbState(u.id);
  const rs = [
    await seen(u, L1, randomUUID(), 0),
    await done(u, L1, 0),
    await api.postQuiz(u, quizBody(u, { epoch: 0 })),
    await api.postImport(u, { ticket: u.ticket, batchId: randomUUID(), epoch: 0, startedAt: ago(1), progress: [{ lessonId: L1, seenAt: ago(1) }], quiz: quizItems(1) }),
  ];
  for (const r of rs) {
    assert.equal(r.status, 409, r.text);
    assert.deepEqual(r.data, { error: 'epoch_mismatch', progressEpoch: 1 });
  }
  assert.deepEqual(await dbState(u.id), before);
  // 맞는 epoch로는 씀
  assert.equal((await seen(u, L1, randomUUID(), 1)).status, 200);
  assert.equal((await api.postQuiz(u, quizBody(u, { epoch: 1 }))).status, 200);
});

test('퀴즈 POST: 같은 clientId 재시도는 200이고 한 번만 저장', async () => {
  const u = await makeUser();
  const body = quizBody(u);
  const r1 = await api.postQuiz(u, body);
  const r2 = await api.postQuiz(u, body);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r1.data.added, true);
  assert.equal(r2.data.added, false);
  const q = (await api.getQuiz(u)).data.quiz;
  assert.equal(q.length, 1);
  assert.equal(q[0].clientId, body.clientId);
});

test('마이그레이션 002: 새 표·열·제약이 있다', async () => {
  const cols = (await query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name IN ('profiles','quiz_results','progress','progress_visits','import_receipts')`,
  )).rows.map((r) => `${r.table_name}.${r.column_name}`);
  for (const c of ['profiles.progress_epoch', 'profiles.started_at', 'quiz_results.client_id', 'progress_visits.prev_seen_at', 'import_receipts.result']) {
    assert.ok(cols.includes(c), c);
  }
  assert.ok(!cols.some((c) => c.startsWith('progress.') && !['progress.user_id', 'progress.lesson_id', 'progress.seen_at', 'progress.done_at'].includes(c)), 'progress에는 열을 더하지 않음');
  const con = await query(`SELECT 1 FROM pg_constraint WHERE conname = 'quiz_results_user_client_key'`);
  assert.equal(con.rows.length, 1);
  assert.ok(LESSONS.length > 0);
});
