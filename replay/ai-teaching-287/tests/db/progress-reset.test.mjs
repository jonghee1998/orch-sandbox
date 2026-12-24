// POST /api/me/progress/reset — '진도 처음부터 다시'(7단계) 검사. CI db 잡 전용(npm run test:db, DATABASE_URL 필요, 가짜 데이터).
// route handler를 직접 import해 표준 Request로 부른다. 겹침 검사는 lib/learner-db.ts resetProgress의 확인용 고리(afterLock)와
// withProgressLock으로 한 연결이 프로필 행 잠금을 잡은 채 멈추게 하고, 다른 연결의 쓰기가 그 잠금에서 기다리는지 pg_stat_activity로 본다.
// 규칙: 테스트마다 고유 아이디로 사용자를 만들고 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE, createSession } from '../../lib/auth/session.ts';
import { sessionTicket } from '../../lib/auth/ticket.ts';
import { lessonCatalog } from '../../lib/lesson-catalog.ts';
import { markDone, resetProgress, withProgressLock } from '../../lib/learner-db.ts';
import * as profileRoute from '../../app/api/me/profile/route.ts';
import * as progressRoute from '../../app/api/me/progress/route.ts';
import * as quizRoute from '../../app/api/me/quiz/route.ts';
import * as importRoute from '../../app/api/me/import/route.ts';
import * as resetRoute from '../../app/api/me/progress/reset/route.ts';

const BASE = 'http://localhost:3000';
const uid = (prefix = 'trs') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
const created = new Set();

after(async () => {
  try {
    if (created.size) await query('DELETE FROM users WHERE login_id = ANY($1)', [[...created]]);
  } finally {
    await closeDb();
  }
});

const catalog = lessonCatalog();
const L1 = '1-1';
const L2 = '1-2';
const QMAX = catalog.get(L1).beginner0;
const iso = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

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
  getProgress: (u) => call(progressRoute.GET, 'progress', 'GET', { cookie: u.cookie }),
  postProgress: (u, body) => call(progressRoute.POST, 'progress', 'POST', { cookie: u.cookie, body }),
  postQuiz: (u, body) => call(quizRoute.POST, 'quiz', 'POST', { cookie: u.cookie, body }),
  postImport: (u, body) => call(importRoute.POST, 'import', 'POST', { cookie: u.cookie, body }),
  reset: (u, body = { confirm: true, ticket: u.ticket }, o = {}) =>
    call(resetRoute.POST, 'progress/reset', 'POST', { cookie: u.cookie, body, ...o }),
};
const seen = (u, lessonId, epoch = 0, visitId = randomUUID()) =>
  api.postProgress(u, { ticket: u.ticket, lessonId, seen: true, visitId, epoch });
const done = (u, lessonId, epoch = 0) => api.postProgress(u, { ticket: u.ticket, lessonId, done: true, epoch });
const quizItem = () => ({ clientId: randomUUID(), lessonId: L1, level: 'beginner0', correct: 1, total: QMAX, at: ago(1) });
const quiz = (u, epoch = 0) => api.postQuiz(u, { ticket: u.ticket, epoch, ...quizItem() });
const importBody = (u, epoch = 0) => ({
  ticket: u.ticket,
  batchId: randomUUID(),
  epoch,
  startedAt: ago(3),
  progress: [{ lessonId: L2, seenAt: ago(2), doneAt: ago(2) }],
  quiz: [quizItem()],
});

/** 사용자의 진도·퀴즈·방문 행 수와 프로필 상태 */
async function counts(userId) {
  const n = async (table) => Number((await query(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`, [userId])).rows[0].n);
  const p = (await query('SELECT progress_epoch, started_at, level FROM profiles WHERE user_id = $1', [userId])).rows[0];
  return {
    progress: await n('progress'),
    quiz: await n('quiz_results'),
    visits: await n('progress_visits'),
    epoch: p ? Number(p.progress_epoch) : null,
    startedAt: p ? iso(p.started_at) : null,
    level: p ? p.level : undefined,
  };
}

/** 진도·퀴즈·방문을 쌓는다(epoch 0) */
async function fill(u) {
  assert.equal((await seen(u, L1)).status, 200);
  assert.equal((await done(u, L1)).status, 200);
  assert.equal((await seen(u, L2)).status, 200);
  assert.equal((await quiz(u)).status, 200);
}

/** 프로필 행 잠금을 기다리는 다른 연결이 생길 때까지 기다린다(최대 5초). */
async function waitForLockWaiter() {
  for (let i = 0; i < 100; i++) {
    const { rows } = await query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
    );
    if (Number(rows[0].n) > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('잠금을 기다리는 쓰기가 생기지 않았어요');
}
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

// ---------- 관문 ----------
test('미인증 401·다른 출처 403·JSON 아님 415·다른 세션 ticket 409·confirm 없음 400 — 모두 no-store이고 아무것도 안 지움', async () => {
  const u = await makeUser();
  await fill(u);
  const before = await counts(u.id);

  assert.equal((await api.reset({ cookie: undefined, ticket: 'x' })).status, 401);
  assert.equal((await api.reset({ cookie: `${SESSION_COOKIE}=${'A'.repeat(43)}`, ticket: 'x' })).status, 401);
  assert.equal((await api.reset(u, undefined, { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await api.reset(u, JSON.stringify({ confirm: true, ticket: u.ticket }), { headers: { 'content-type': 'text/plain' } })).status, 415);
  const other = await newSession(u.id); // 같은 계정의 다른 세션
  const mismatch = await api.reset(u, { confirm: true, ticket: other.ticket });
  assert.equal(mismatch.status, 409);
  assert.deepEqual(mismatch.data, { error: 'account_mismatch' });
  const noTicket = await api.reset(u, { confirm: true });
  assert.equal(noTicket.status, 409);
  assert.equal((await api.reset(u, { ticket: u.ticket })).status, 400);
  assert.equal((await api.reset(u, { confirm: 'yes', ticket: u.ticket })).status, 400);
  assert.deepEqual(await counts(u.id), before);
});

// ---------- 성공·격리 ----------
test('성공: 그 사용자의 progress·quiz_results·progress_visits만 0개, 다른 계정 행 그대로, 프로필(level)은 그대로', async () => {
  const a = await makeUser();
  const b = await makeUser();
  await fill(a);
  await fill(b);
  await call(profileRoute.PUT, 'profile', 'PUT', {
    cookie: a.cookie,
    body: { ticket: a.ticket, profile: { level: 'beginner', ais: [{ ai: 'claude', plan: 'free' }], updatedAt: ago(1) } },
  });
  const bBefore = await counts(b.id);
  assert.ok(bBefore.progress > 0 && bBefore.quiz > 0 && bBefore.visits > 0);

  const r = await api.reset(a);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.data, { progressEpoch: 1, startedAt: null });
  const after = await counts(a.id);
  assert.deepEqual(after, { progress: 0, quiz: 0, visits: 0, epoch: 1, startedAt: null, level: 'beginner' });
  assert.deepEqual(await counts(b.id), bBefore, '다른 계정 행 그대로');
  assert.deepEqual((await api.getProgress(a)).data, { progress: {}, progressEpoch: 1, startedAt: null });
  // 두 번째 reset은 epoch 2
  assert.equal((await api.reset(a)).data.progressEpoch, 2);
});

test('중간 실패면 롤백: 삭제 뒤 오류가 나면 진도·퀴즈·방문·epoch·started_at 모두 남음', async () => {
  const u = await makeUser();
  await fill(u);
  const before = await counts(u.id);
  await assert.rejects(
    resetProgress(u.id, {
      afterDelete: async (client) => {
        // 지운 것이 이 트랜잭션 안에서는 보임을 확인한 뒤 실패
        const { rows } = await client.query('SELECT count(*)::int AS n FROM progress WHERE user_id = $1', [u.id]);
        assert.equal(Number(rows[0].n), 0);
        throw new Error('중간 실패 흉내');
      },
    }),
    /중간 실패 흉내/,
  );
  assert.deepEqual(await counts(u.id), before);
});

test('프로필 행 없는 계정: reset 성공(epoch 1) → profile GET {profile:null, progressEpoch:1} → epoch 1 progress POST 200이고 행 저장', async () => {
  const u = await makeUser();
  assert.equal((await counts(u.id)).epoch, null, '프로필 행 없음');
  const r = await api.reset(u);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.progressEpoch, 1);
  const g = await api.getProfile(u);
  assert.equal(g.status, 200);
  assert.equal(g.data.profile, null);
  assert.equal(g.data.progressEpoch, 1);
  const s = await seen(u, L1, 1);
  assert.equal(s.status, 200, s.text);
  const { rows } = await query('SELECT lesson_id, seen_at FROM progress WHERE user_id = $1', [u.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].lesson_id, L1);
  assert.ok(rows[0].seen_at);
});

test('초기화 뒤 옛 epoch의 progress·quiz·import는 409이고 기록이 살아나지 않음', async () => {
  const u = await makeUser();
  await fill(u);
  assert.equal((await api.reset(u)).status, 200);
  const rs = [await seen(u, L1, 0), await done(u, L2, 0), await quiz(u, 0), await api.postImport(u, importBody(u, 0))];
  for (const r of rs) {
    assert.equal(r.status, 409, r.text);
    assert.deepEqual(r.data, { error: 'epoch_mismatch', progressEpoch: 1 });
  }
  assert.deepEqual(await counts(u.id), { progress: 0, quiz: 0, visits: 0, epoch: 1, startedAt: null, level: null });
});

test('reset 뒤 started_at은 NULL이고, 다음 seen이 새 시작 시각을 정함', async () => {
  const u = await makeUser();
  await fill(u);
  const oldStart = (await counts(u.id)).startedAt;
  assert.ok(oldStart);
  assert.equal((await api.reset(u)).status, 200);
  assert.equal((await counts(u.id)).startedAt, null);
  assert.equal((await api.getProfile(u)).data.startedAt, null);
  const s = await seen(u, L2, 1);
  assert.equal(s.status, 200, s.text);
  const newStart = (await counts(u.id)).startedAt;
  assert.ok(newStart);
  assert.ok(Date.parse(newStart) > Date.parse(oldStart), '새 시작 시각');
  assert.equal(s.data.startedAt, newStart);
  assert.equal(s.data.previousSeenAt, null, '초기화 뒤 첫 방문은 이전 방문 없음');
});

// ---------- 겹침(연결 두 개) ----------
test('겹침: reset이 프로필 행 잠금을 잡은 채 멈춘 사이 옛 epoch progress·import를 시작 → reset 커밋 뒤 둘 다 409이고 행 없음', async () => {
  const u = await makeUser();
  await fill(u);
  const locked = deferred();
  const release = deferred();
  const resetP = resetProgress(u.id, {
    afterLock: async () => {
      locked.resolve();
      await release.promise;
    },
  });
  await locked.promise;
  const writeP = done(u, L2, 0); // 다른 연결: 잠금에서 기다림
  await waitForLockWaiter();
  const importP = api.postImport(u, importBody(u, 0));
  release.resolve();
  assert.deepEqual(await resetP, { progressEpoch: 1 });
  const w = await writeP;
  assert.equal(w.status, 409, w.text);
  assert.deepEqual(w.data, { error: 'epoch_mismatch', progressEpoch: 1 });
  const im = await importP;
  assert.equal(im.status, 409, im.text);
  const c = await counts(u.id);
  assert.equal(c.progress, 0, 'progress 행 없음');
  assert.equal(c.quiz, 0, 'quiz_results 행 없음');
  assert.equal(c.visits, 0);
  assert.equal(c.startedAt, null, '옛 import의 startedAt도 안 들어감');
});

test('겹침 반대 순서: 쓰기가 먼저 잠금을 잡으면 reset은 기다렸다가 그 쓰기가 남긴 행까지 지움', async () => {
  const u = await makeUser();
  const locked = deferred();
  const release = deferred();
  const writeP = withProgressLock(u.id, 0, async (client, now) => {
    const out = await markDone(client, u.id, L1, now);
    locked.resolve();
    await release.promise;
    return out;
  });
  await locked.promise;
  const resetP = api.reset(u); // 다른 연결: 잠금에서 기다림
  await waitForLockWaiter();
  release.resolve();
  const w = await writeP;
  assert.ok(w.progress.doneAt, '쓰기는 커밋됨');
  const r = await resetP;
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.progressEpoch, 1);
  const c = await counts(u.id);
  assert.equal(c.progress, 0, '먼저 커밋된 쓰기의 행도 지워짐');
  assert.equal(c.epoch, 1);
});
