// 2단계: 가입·로그인 직후 이관과 두 탭 겹침(CI db 잡 전용: npm run test:db, DATABASE_URL 필요, 가짜 데이터).
// 계정 라우트(가입·로그인)와 학습 기록 라우트(profile·progress·quiz·import)를 표준 Request로 차례로 부른다.
// 규칙: 테스트마다 고유 아이디·고유 주소, 자기가 만든 행만 확인·정리(TRUNCATE·전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import { lessonCatalog } from '../../lib/lesson-catalog.ts';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as loginRoute from '../../app/api/auth/login/route.ts';
import * as profileRoute from '../../app/api/me/profile/route.ts';
import * as progressRoute from '../../app/api/me/progress/route.ts';
import * as quizRoute from '../../app/api/me/quiz/route.ts';
import * as importRoute from '../../app/api/me/import/route.ts';

const BASE = 'http://localhost:3000';
const uid = () => `thand${randomBytes(6).toString('hex')}`.slice(0, 20);
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::3`;
const PASSWORD = 'handoff-pass-123';
const createdIds = new Set();
const usedAddrs = new Set();

after(async () => {
  try {
    if (createdIds.size) {
      await query('DELETE FROM users WHERE login_id = ANY($1)', [[...createdIds]]);
      await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...createdIds].map(idKey)]);
    }
    if (usedAddrs.size) await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...usedAddrs].map(ipKey)]);
  } finally {
    await closeDb();
  }
});

const catalog = lessonCatalog();
const L1 = '1-1';
const QMAX = catalog.get(L1).beginner0;
const iso = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

function sidFrom(res) {
  const sc = res.headers.get('set-cookie');
  if (!sc) return undefined;
  const m = sc.match(new RegExp(`^${SESSION_COOKIE}=([^;]*)`));
  return m && m[1] ? `${SESSION_COOKIE}=${m[1]}` : null;
}

/** 라우트를 부른다. 모든 응답이 no-store인지 함께 확인한다. */
async function call(fn, url, method, { cookie, body, addr } = {}) {
  const h = { origin: BASE };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (cookie) h.cookie = cookie;
  if (addr) h['x-forwarded-for'] = addr;
  const res = await fn(new Request(`${BASE}${url}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }));
  assert.equal(res.headers.get('cache-control'), 'no-store', `${method} ${url} no-store`);
  const text = await res.text();
  return { status: res.status, text, data: text ? JSON.parse(text) : null, cookie: sidFrom(res) };
}

/** 한 브라우저(쿠키 하나를 모든 탭이 공유) */
function browser() {
  const addr = uaddr();
  usedAddrs.add(addr);
  const b = {
    cookie: undefined,
    async signup(loginId) {
      createdIds.add(loginId);
      const r = await call(signupRoute.POST, '/api/auth/signup', 'POST', {
        addr,
        body: { displayName: '테스트', loginId, password: PASSWORD, agreeTerms: true },
      });
      assert.equal(r.status, 201, r.text);
      b.cookie = r.cookie;
      return r;
    },
    async login(loginId) {
      const r = await call(loginRoute.POST, '/api/auth/login', 'POST', { addr, body: { loginId, password: PASSWORD } });
      assert.equal(r.status, 200, r.text);
      b.cookie = r.cookie;
      return r;
    },
    getProfile: () => call(profileRoute.GET, '/api/me/profile', 'GET', { cookie: b.cookie }),
    putProfile: (body) => call(profileRoute.PUT, '/api/me/profile', 'PUT', { cookie: b.cookie, body }),
    postProgress: (body) => call(progressRoute.POST, '/api/me/progress', 'POST', { cookie: b.cookie, body }),
    postQuiz: (body) => call(quizRoute.POST, '/api/me/quiz', 'POST', { cookie: b.cookie, body }),
    postImport: (body) => call(importRoute.POST, '/api/me/import', 'POST', { cookie: b.cookie, body }),
  };
  return b;
}

async function userId(loginId) {
  return String((await query('SELECT id FROM users WHERE login_id = $1', [loginId])).rows[0].id);
}

/** 사용자의 저장 상태 전체(비교용) */
async function dbState(id) {
  const one = async (sql) => (await query(sql, [id])).rows;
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
    quiz: await one('SELECT client_id, lesson_id, correct, total FROM quiz_results WHERE user_id = $1 ORDER BY client_id'),
    visits: await one('SELECT lesson_id, visit_id FROM progress_visits WHERE user_id = $1 ORDER BY lesson_id, visit_id'),
    receipts: await one('SELECT batch_id FROM import_receipts WHERE user_id = $1 ORDER BY batch_id'),
  };
}

const surveyProfile = (at = ago(1)) => ({ level: 'beginner', ais: [{ ai: 'chatgpt', plan: 'free' }], updatedAt: at });

test('가입 핸들러 → profile GET → import: 브라우저에 남긴 설문 값이 계정 profile에 들어감', async () => {
  const b = browser();
  const loginId = uid();
  const su = await b.signup(loginId);
  assert.deepEqual(su.data.user, { loginId, displayName: '테스트' }, '가입 응답 구조 그대로');
  assert.equal(typeof su.data.recoveryCode, 'string');

  const g = await b.getProfile();
  assert.equal(g.status, 200);
  assert.equal(g.data.loginId, su.data.user.loginId, '응답 user.loginId와 profile loginId가 같음');
  assert.equal(g.data.profile, null);

  const survey = surveyProfile();
  const batch = {
    ticket: g.data.sessionTicket,
    epoch: g.data.progressEpoch,
    batchId: randomUUID(),
    profile: survey,
    startedAt: ago(2),
    progress: [{ lessonId: L1, seenAt: ago(2), doneAt: null }],
    quiz: [],
  };
  const imp = await b.postImport(batch);
  assert.equal(imp.status, 200, imp.text);

  const after_ = await b.getProfile();
  assert.deepEqual(after_.data.profile, survey, '설문 값이 계정 profile에');
  assert.equal(after_.data.startedAt, iso(batch.startedAt));
  const st = await dbState(await userId(loginId));
  assert.deepEqual(st.progress.map((p) => p.lesson_id), [L1]);
  assert.equal(st.receipts.length, 1);
});

test('문제 수를 줄이기 전 1-1 퀴즈(2/3)를 진도·설정과 함께 이관하면 셋 다 그대로 저장되고 조회됨', async () => {
  const b = browser();
  const loginId = uid();
  await b.signup(loginId);
  const g = await b.getProfile();
  assert.equal(g.status, 200);
  const { readFileSync } = await import('node:fs');
  const lesson = JSON.parse(readFileSync(new URL('../../content/lessons/1/1-1.json', import.meta.url), 'utf8'));
  assert.ok(lesson.quiz.length < 3, '지금 1-1은 3문제보다 적음(형식 3, 모든 수준 공통)');

  const survey = surveyProfile();
  const old = { clientId: randomUUID(), lessonId: L1, level: 'beginner', correct: 2, total: 3, at: ago(2) };
  const imp = await b.postImport({
    ticket: g.data.sessionTicket,
    epoch: g.data.progressEpoch,
    batchId: randomUUID(),
    profile: survey,
    startedAt: ago(3),
    progress: [{ lessonId: L1, seenAt: ago(3), doneAt: ago(2) }],
    quiz: [old],
  });
  assert.equal(imp.status, 200, imp.text);

  const after_ = await b.getProfile();
  assert.deepEqual(after_.data.profile, survey, '설정(설문 값)이 계정 profile에');
  const st = await dbState(await userId(loginId));
  assert.deepEqual(st.progress.map((p) => p.lesson_id), [L1], '진도 저장');
  assert.ok(st.progress[0].done_at, '완료 표시 저장');
  assert.equal(st.quiz.length, 1, '예전 퀴즈 결과 저장');
  assert.equal(st.quiz[0].client_id, old.clientId);
  assert.equal(st.quiz[0].lesson_id, L1);
  assert.equal(Number(st.quiz[0].correct), 2, '점수 그대로');
  assert.equal(Number(st.quiz[0].total), 3, '분모도 예전 그대로');
});

test('두 탭 겹침: A의 ticket을 받은 뒤 B로 로그인(쿠키 B) → A ticket의 import·PUT·progress·quiz 모두 409, A·B 계정 변화 없음', async () => {
  const shared = browser();
  const aId = uid();
  const bId = uid();
  await shared.signup(aId);
  await shared.signup(bId);

  // 탭 1: A로 로그인 → A의 profile GET으로 ticket을 받음
  await shared.login(aId);
  const ga = await shared.getProfile();
  assert.equal(ga.data.loginId, aId);
  const ticketA = ga.data.sessionTicket;

  // 탭 2: 같은 브라우저에서 B로 로그인 → 공유 쿠키가 B로 바뀜
  await shared.login(bId);
  const gb = await shared.getProfile();
  assert.equal(gb.data.loginId, bId);
  assert.notEqual(gb.data.sessionTicket, ticketA);
  assert.equal(ga.data.progressEpoch, gb.data.progressEpoch, '두 계정 epoch 같음');
  const epoch = gb.data.progressEpoch;

  const aUser = await userId(aId);
  const bUser = await userId(bId);
  const aBefore = await dbState(aUser);
  const bBefore = await dbState(bUser);

  // 탭 1의 지연된 이관(A ticket)
  const imp = await shared.postImport({
    ticket: ticketA,
    epoch,
    batchId: randomUUID(),
    profile: surveyProfile(),
    startedAt: ago(3),
    progress: [{ lessonId: L1, seenAt: ago(3), doneAt: ago(3) }],
    quiz: [{ clientId: randomUUID(), lessonId: L1, level: 'beginner0', correct: 1, total: QMAX, at: ago(3) }],
  });
  assert.equal(imp.status, 409, imp.text);
  assert.deepEqual(imp.data, { error: 'account_mismatch' });

  // 탭 1의 지연된 일반 쓰기(A ticket)
  const put = await shared.putProfile({ ticket: ticketA, profile: surveyProfile() });
  assert.equal(put.status, 409, put.text);
  assert.equal(put.data.error, 'account_mismatch');
  const seen = await shared.postProgress({ ticket: ticketA, lessonId: L1, seen: true, visitId: randomUUID(), epoch });
  assert.equal(seen.status, 409, seen.text);
  assert.equal(seen.data.error, 'account_mismatch');
  const done = await shared.postProgress({ ticket: ticketA, lessonId: L1, done: true, epoch });
  assert.equal(done.status, 409, done.text);
  const qz = await shared.postQuiz({ ticket: ticketA, epoch, clientId: randomUUID(), lessonId: L1, level: 'beginner0', correct: 1, total: QMAX, at: ago(1) });
  assert.equal(qz.status, 409, qz.text);
  assert.equal(qz.data.error, 'account_mismatch');

  assert.deepEqual(await dbState(aUser), aBefore, 'A 계정 변화 없음');
  assert.deepEqual(await dbState(bUser), bBefore, 'B 계정 변화 없음');

  // B의 새 ticket으로는 B에 써짐(대조)
  const ok = await shared.putProfile({ ticket: gb.data.sessionTicket, profile: surveyProfile() });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(await dbState(aUser), aBefore, 'A는 계속 그대로');
});
