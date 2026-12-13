// 4단계: 실제 가입·이관 흐름 뒤 진도·퀴즈 읽기(CI db 잡 전용: npm run test:db, DATABASE_URL 필요, 가짜 데이터).
// 브라우저 코드(lib/learner-store.ts 이관, lib/progress-store.ts 진도 저장소)를 그대로 쓰고,
// fetch만 라우트 핸들러를 표준 Request로 부르는 어댑터로 바꿔요(쿠키 하나 = 브라우저 하나).
// 규칙: 테스트마다 고유 아이디·고유 주소, 자기가 만든 행만 확인·정리(TRUNCATE·전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import { STORAGE_KEYS, importAfterAuth, newUuid } from '../../lib/learner-store.ts';
import { createProgressStore } from '../../lib/progress-store.ts';
import { continueLessonId, countText, moduleProgress } from '../../lib/learning-progress.ts';
import { lessonCatalog } from '../../lib/lesson-catalog.ts';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as authMeRoute from '../../app/api/auth/me/route.ts';
import * as profileRoute from '../../app/api/me/profile/route.ts';
import * as progressRoute from '../../app/api/me/progress/route.ts';
import * as quizRoute from '../../app/api/me/quiz/route.ts';
import * as importRoute from '../../app/api/me/import/route.ts';

const BASE = 'http://localhost:3000';
const uid = () => `tprog${randomBytes(6).toString('hex')}`.slice(0, 20);
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::4`;
const PASSWORD = 'progress-pass-123';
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

const LESSON_IDS = [...lessonCatalog().keys()];
const M1_TOTAL = LESSON_IDS.filter((id) => id.startsWith('1-')).length;
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
const iso = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());

function memStorage(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  };
}

const ROUTES = {
  '/api/auth/me': authMeRoute,
  '/api/me/profile': profileRoute,
  '/api/me/progress': progressRoute,
  '/api/me/quiz': quizRoute,
  '/api/me/import': importRoute,
};

/** 한 브라우저: 쿠키 하나, 라우트 핸들러로 가는 fetch. 모든 응답이 no-store인지 함께 확인해요. */
function browser() {
  const addr = uaddr();
  usedAddrs.add(addr);
  const b = {
    cookie: undefined,
    async fetch(url, init = {}) {
      const mod = ROUTES[url];
      const method = init.method ?? 'GET';
      assert.ok(mod && typeof mod[method] === 'function', `${method} ${url} 라우트`);
      const headers = { origin: BASE, ...(init.headers ?? {}) };
      if (b.cookie) headers.cookie = b.cookie;
      const res = await mod[method](new Request(`${BASE}${url}`, { method, headers, body: init.body }));
      assert.equal(res.headers.get('cache-control'), 'no-store', `${method} ${url} no-store`);
      return res;
    },
    async get(url) {
      const res = await b.fetch(url);
      return { status: res.status, data: await res.json() };
    },
    async signup(loginId) {
      createdIds.add(loginId);
      const res = await signupRoute.POST(
        new Request(`${BASE}/api/auth/signup`, {
          method: 'POST',
          headers: { origin: BASE, 'content-type': 'application/json', 'x-forwarded-for': addr },
          body: JSON.stringify({ displayName: '테스트', loginId, password: PASSWORD, agreeTerms: true }),
        }),
      );
      assert.equal(res.status, 201);
      const sc = res.headers.get('set-cookie') ?? '';
      const m = sc.match(new RegExp(`^${SESSION_COOKIE}=([^;]*)`));
      assert.ok(m && m[1], '세션 쿠키');
      b.cookie = `${SESSION_COOKIE}=${m[1]}`;
      return res.json();
    },
  };
  return b;
}

const survey = () => ({ level: 'beginner', ais: [{ ai: 'chatgpt', plan: 'free' }], updatedAt: ago(1) });

test('가입 → profile GET → 설문·1-1·1-2 seen 스냅샷 import → progress·profile GET이 같은 구성·진도, 퀴즈 저장 후 progress·quiz GET', async () => {
  const b = browser();
  const loginId = uid();
  // 로그인 전 브라우저 기록: 설문 + 1-1·1-2 seen(1-2가 더 최근)
  const profile = survey();
  const seen = { '1-1': { seenAt: ago(3), doneAt: null }, '1-2': { seenAt: ago(2), doneAt: null } };
  const storage = memStorage({ [STORAGE_KEYS.profile]: profile, [STORAGE_KEYS.progress]: seen, [STORAGE_KEYS.startedAt]: ago(3) });

  // 가입 핸들러(응답 구조 그대로) → 같은 자리에서 이관 시작(profile GET → import)
  const su = await b.signup(loginId);
  assert.deepEqual(su.user, { loginId, displayName: '테스트' });
  assert.equal(typeof su.recoveryCode, 'string');
  const status = await importAfterAuth(su, { storage, fetch: b.fetch });
  assert.equal(status, 'done');
  assert.equal(storage.get(STORAGE_KEYS.importPending), null, '이관 대기 없음');
  assert.equal(Object.keys(storage.get(STORAGE_KEYS.progress) ?? {}).length, 0, '옮긴 진도는 브라우저에서 빠짐');

  // profile GET: 같은 구성
  const p = await b.get('/api/me/profile');
  assert.equal(p.status, 200);
  assert.equal(p.data.loginId, loginId);
  assert.deepEqual(p.data.profile, profile);

  // progress GET: 같은 진도
  const g = await b.get('/api/me/progress');
  assert.equal(g.status, 200);
  assert.deepEqual(Object.keys(g.data.progress).sort(), ['1-1', '1-2']);
  for (const id of ['1-1', '1-2']) {
    assert.equal(g.data.progress[id].seenAt, iso(seen[id].seenAt), id);
    assert.equal(g.data.progress[id].doneAt, null);
  }

  // 브라우저 진도 저장소(로그인 상태): 홈 '이어서 하기'와 1모듈 진도가 로그인 전과 같아요
  const store = createProgressStore({ storage, fetch: b.fetch });
  const snap = await store.load();
  assert.equal(snap.auth, 'in');
  assert.equal(snap.status, 'ready');
  assert.equal(continueLessonId(snap.progress, LESSON_IDS), '1-2');
  assert.equal(countText(moduleProgress(snap.progress, LESSON_IDS).find((c) => c.module === 1)), `2/${M1_TOTAL}`);

  // done·퀴즈 저장(세션 티켓·epoch를 붙여 계정으로)
  assert.equal(await store.markDone('1-1'), 'saved');
  const quiz = { clientId: newUuid(), lessonId: '1-1', level: 'beginner', correct: 2, total: 3, at: new Date().toISOString() };
  assert.equal(await store.addQuiz(quiz), 'saved');
  assert.equal(await store.addQuiz(quiz), 'saved', '같은 clientId 재시도는 그대로 200');

  const g2 = await b.get('/api/me/progress');
  assert.ok(g2.data.progress['1-1'].doneAt, '1-1 done');
  assert.equal(g2.data.progress['1-2'].doneAt, null);
  const q = await b.get('/api/me/quiz');
  assert.equal(q.status, 200);
  assert.equal(q.data.quiz.length, 1, '같은 clientId는 한 번만');
  assert.deepEqual(
    { ...q.data.quiz[0], at: undefined },
    { clientId: quiz.clientId, lessonId: '1-1', level: 'beginner', correct: 2, total: 3, at: undefined },
  );
  // 계정 쓰기는 브라우저에 남기지 않아요
  assert.equal(storage.get(STORAGE_KEYS.quiz), null);
});

test('로그인 상태 seen: 방문 id와 함께 계정에 기록되고, 화면 진도에도 반영', async () => {
  const b = browser();
  const loginId = uid();
  await b.signup(loginId);
  const storage = memStorage();
  const store = createProgressStore({ storage, fetch: b.fetch });
  await store.load();
  const visit = newUuid();
  assert.equal(await store.markSeen('2-1', visit), 'saved');
  assert.ok(store.getSnapshot().progress['2-1'].seenAt);
  const g = await b.get('/api/me/progress');
  assert.ok(g.data.progress['2-1'].seenAt);
  const rows = (await query(
    'SELECT visit_id FROM progress_visits v JOIN users u ON u.id = v.user_id WHERE u.login_id = $1 AND v.lesson_id = $2',
    [loginId, '2-1'],
  )).rows;
  assert.deepEqual(rows.map((r) => String(r.visit_id)), [visit]);
  assert.equal(storage.get(STORAGE_KEYS.progress), null, '브라우저에는 쓰지 않음');
});
