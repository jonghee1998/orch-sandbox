// 내 정보 '진도 처음부터 다시'(7단계)와 '내 AI 구성' 칸 — DB 없이 도는 npm test.
// - 확인 취소면 아무 요청도 없음, 성공하면 브라우저 진도·퀴즈·startedAt·방문·import-pending 비움(프로필은 남김)
// - 대기 중 쓰기는 reset 전에 버리고, reset이 409(account_mismatch)·401이면 대기 쓰기를 버리고 브라우저 기록은 남김
// - MeProgressView·MeAiConfigView가 가짜 응답(초기화 뒤 빈 진도, AI 두 개)을 그대로 그림
// 실제 삭제·잠금·겹침은 tests/db/progress-reset.test.mjs(CI db 잡).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { STORAGE_KEYS, meProfileState } from '../lib/learner-store.ts';
import { createProgressStore, meProgressState } from '../lib/progress-store.ts';
import { confirmAndResetProgress } from '../lib/learner-actions.ts';
import { MeProgressView, resetMessage } from '../components/MeProgressView.ts';
import { MeAiConfigView, meAiRows, shouldRefreshAi } from '../components/MeAiConfigView.ts';
import { createSettingsStore } from '../lib/learner-settings-store.ts';
import { ME_TEXT } from '../lib/me-account.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PROVIDERS = JSON.parse(src('content/providers.json'));
const LESSON_IDS = fs
  .readdirSync(path.join(ROOT, 'content/lessons'))
  .flatMap((d) => fs.readdirSync(path.join(ROOT, 'content/lessons', d)))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.slice(0, -5));
const MODULES = JSON.parse(src('content/curriculum.json')).map((m) => ({ id: m.id, title: m.title }));

const T = (d, h = 0) => new Date(Date.UTC(2026, 0, d, h)).toISOString();
const TICKET_A = 'a'.repeat(64);
const TICKET_B = 'b'.repeat(64);
const OWNER_A = { loginId: 'tester1', sessionTicket: TICKET_A };

function memStorage(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  };
}
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function fakeFetch(route) {
  const calls = [];
  const fn = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method, body });
    const out = await route(init.method, url, body);
    if (out === 'network') throw new TypeError('Failed to fetch');
    return jsonRes(out[0], out[1]);
  };
  fn.calls = calls;
  return fn;
}
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}
const meIn = [200, { user: { loginId: 'tester1', displayName: '테스트' } }];
const profileOf = (epoch = 0) => [200, { profile: null, progressEpoch: epoch, startedAt: null, loginId: 'tester1', sessionTicket: TICKET_A }];

const PROFILE = { level: 'beginner', ais: [{ ai: 'claude', plan: 'free' }], updatedAt: T(1) };
/** 로그인 전에 쌓였다가 남은 브라우저 기록(진도·퀴즈·startedAt·방문·이관 대기)과 프로필 */
const browserData = () =>
  memStorage({
    [STORAGE_KEYS.profile]: PROFILE,
    [STORAGE_KEYS.progress]: { '1-1': { seenAt: T(1), doneAt: T(1, 1) } },
    [STORAGE_KEYS.quiz]: [{ clientId: 'q1', lessonId: '1-1', level: 'beginner', correct: 1, total: 3, at: T(1) }],
    [STORAGE_KEYS.startedAt]: T(1),
    [STORAGE_KEYS.visits]: { '1-1': { v1: null } },
    [STORAGE_KEYS.importPending]: { owner: { loginId: 'tester1', ticket: null }, epoch: 0, batches: [] },
  });
const LEARNER_KEYS = [STORAGE_KEYS.progress, STORAGE_KEYS.quiz, STORAGE_KEYS.startedAt, STORAGE_KEYS.visits, STORAGE_KEYS.importPending];

/** 로그인 상태 서버: reset은 resetOut(기본 200 epoch 1), 그 뒤 progress GET은 새 epoch의 빈 진도 */
function loggedInServer({ resetOut, progressPost } = {}) {
  let epoch = 0;
  return fakeFetch(async (m, url, body) => {
    if (url === '/api/auth/me') return meIn;
    if (url === '/api/me/profile') return profileOf(epoch);
    if (url === '/api/me/progress' && m === 'GET')
      return [200, { progress: epoch === 0 ? { '1-1': { seenAt: T(1), doneAt: T(1, 1) } } : {}, progressEpoch: epoch, startedAt: epoch === 0 ? T(1) : null }];
    if (url === '/api/me/progress' && m === 'POST') {
      if (progressPost) return progressPost(body);
      return [200, { lessonId: body.lessonId, progress: { seenAt: T(2), doneAt: null }, previousSeenAt: null, startedAt: T(1) }];
    }
    if (url === '/api/me/progress/reset') {
      const out = resetOut ? await resetOut(body) : [200, { progressEpoch: 1, startedAt: null }];
      if (out !== 'network' && out[0] === 200) epoch = out[1].progressEpoch;
      return out;
    }
    return [500, {}];
  });
}

// 브라우저 전역 fetch가 불리면 실패하게(가짜 fetch만 써야 함)
let savedFetch;
before(() => {
  savedFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('실제 fetch를 부르면 안 돼요');
  };
});
after(() => {
  globalThis.fetch = savedFetch;
});

// ---------- 흐름 ----------
test('확인을 취소하면 아무 요청도 보내지 않고 브라우저 기록도 그대로', async () => {
  const storage = browserData();
  const before = new Map(storage.map);
  const f = loggedInServer();
  const store = createProgressStore({ storage, fetch: f });
  assert.equal(await confirmAndResetProgress(() => false, store, OWNER_A), 'cancelled');
  assert.equal(await confirmAndResetProgress(async () => false, store, OWNER_A), 'cancelled');
  assert.equal(
    await confirmAndResetProgress(() => {
      throw new Error('대화상자 오류');
    }, store, OWNER_A),
    'cancelled',
  );
  assert.equal(f.calls.length, 0, '요청 없음');
  assert.deepEqual(storage.map, before);
});

test('성공: 세션 티켓과 confirm:true로 reset → 브라우저 진도·퀴즈·startedAt·방문·import-pending 비움(프로필은 남김) → 새 epoch로 다시 읽음', async () => {
  const storage = browserData();
  const f = loggedInServer();
  const store = createProgressStore({ storage, fetch: f });
  const s0 = await store.load();
  assert.equal(s0.auth, 'in');
  assert.deepEqual(Object.keys(s0.progress), ['1-1']);

  assert.equal(await confirmAndResetProgress(() => true, store, OWNER_A), 'reset');
  const reset = f.calls.filter((c) => c.url === '/api/me/progress/reset');
  assert.equal(reset.length, 1);
  assert.equal(reset[0].method, 'POST');
  assert.deepEqual(reset[0].body, { confirm: true, ticket: TICKET_A });
  for (const k of LEARNER_KEYS) assert.equal(storage.getItem(k), null, `${k} 지움`);
  assert.deepEqual(storage.get(STORAGE_KEYS.profile), PROFILE, '프로필은 그대로');

  const s1 = await store.load();
  assert.equal(s1.status, 'ready');
  assert.deepEqual(s1.progress, {}, '초기화 뒤 빈 진도(앞 진도와 합치지 않음)');
  assert.equal(s1.startedAt, null);
  // 다음 쓰기는 새 epoch로
  await store.markDone('1-2');
  const post = f.calls.filter((c) => c.url === '/api/me/progress' && c.method === 'POST').at(-1);
  assert.equal(post.body.epoch, 1);
});

test('reset 전에 줄 선 쓰기는 보내지 않고 버림(대기 중 쓰기 중지)', async () => {
  const storage = memStorage();
  const gate = deferred();
  let posts = 0;
  const f = loggedInServer({
    progressPost: async (body) => {
      posts++;
      if (posts === 1) await gate.promise; // 첫 쓰기는 응답이 늦게 와요
      return [200, { lessonId: body.lessonId, progress: { seenAt: T(2), doneAt: null }, previousSeenAt: null, startedAt: T(1) }];
    },
  });
  const store = createProgressStore({ storage, fetch: f });
  await store.load();
  const first = store.markSeen('1-1', '00000000-0000-4000-8000-000000000001');
  await new Promise((r) => setTimeout(r, 0));
  const queued = store.markDone('1-2'); // 첫 쓰기 뒤에 줄 섬
  await new Promise((r) => setTimeout(r, 0));
  const resetP = confirmAndResetProgress(() => true, store, OWNER_A);
  gate.resolve();
  assert.equal(await queued, 'dropped', '대기 쓰기는 버려짐');
  await first;
  assert.equal(await resetP, 'reset');
  const progressPosts = f.calls.filter((c) => c.url === '/api/me/progress' && c.method === 'POST');
  assert.equal(progressPosts.length, 1, '줄 서 있던 done은 보내지 않음');
  assert.equal(progressPosts[0].body.seen, true);
});

test('reset이 409 account_mismatch면 대기 중 쓰기를 버리고 브라우저 기록은 남김 · 401은 로그인 풀림 · 5xx는 실패', async () => {
  const storage = browserData();
  const before = new Map(storage.map);
  const gate = deferred();
  const f = loggedInServer({
    resetOut: async () => {
      await gate.promise;
      return [409, { error: 'account_mismatch' }];
    },
  });
  const store = createProgressStore({ storage, fetch: f });
  await store.load();
  const resetP = confirmAndResetProgress(() => true, store, OWNER_A);
  await new Promise((r) => setTimeout(r, 0));
  const queued = store.markDone('1-2'); // reset 응답을 기다리는 사이 줄 섬
  await new Promise((r) => setTimeout(r, 0));
  gate.resolve();
  assert.equal(await resetP, 'account-changed');
  assert.equal(await queued, 'dropped');
  assert.equal(f.calls.filter((c) => c.url === '/api/me/progress' && c.method === 'POST').length, 0, '대기 쓰기를 보내지 않음');
  assert.deepEqual(storage.map, before, '실패면 브라우저 기록 그대로');

  for (const [out, want] of [
    [[401, { error: '로그인이 필요해요.' }], 'logged-out'],
    [[500, { error: 'x' }], 'failed'],
    ['network', 'failed'],
  ]) {
    const st = browserData();
    const snap = new Map(st.map);
    const s = createProgressStore({ storage: st, fetch: loggedInServer({ resetOut: () => out }) });
    await s.load();
    assert.equal(await confirmAndResetProgress(() => true, s, OWNER_A), want);
    assert.deepEqual(st.map, snap, `${want}: 브라우저 기록 그대로`);
  }
});

test('보인 계정에 묶음: A로 진도를 읽은 뒤 다른 탭에서 B로 바뀌면 reset은 A의 티켓으로 가서 409 — B 진도는 그대로', async () => {
  // 서버: 쿠키 주인이 바뀔 수 있고, reset은 본문 ticket이 지금 쿠키의 티켓과 다르면 409 account_mismatch(아무것도 안 지움)
  let current = { loginId: 'tester1', ticket: TICKET_A };
  let bProgressDeleted = false;
  const f = fakeFetch(async (m, url, body) => {
    if (url === '/api/auth/me') return meIn;
    if (url === '/api/me/profile')
      return [200, { profile: null, progressEpoch: 0, startedAt: null, loginId: current.loginId, sessionTicket: current.ticket }];
    if (url === '/api/me/progress' && m === 'GET') return [200, { progress: { '1-1': { seenAt: T(1), doneAt: null } }, progressEpoch: 0, startedAt: T(1) }];
    if (url === '/api/me/progress/reset') {
      if (body.ticket !== current.ticket) return [409, { error: 'account_mismatch' }];
      if (current.ticket === TICKET_B) bProgressDeleted = true;
      return [200, { progressEpoch: 1, startedAt: null }];
    }
    return [500, {}];
  });
  const shown = await meProgressState(f);
  assert.equal(shown.status, 'ready');
  assert.deepEqual(shown.owner, OWNER_A, '화면에 보인 진도의 주인은 A');
  current = { loginId: 'tester2', ticket: TICKET_B }; // 다른 탭에서 B로 로그인
  const storage = browserData();
  const before = new Map(storage.map);
  const store = createProgressStore({ storage, fetch: f }); // 이 저장소는 아직 세션을 안 읽음(지연 load)
  assert.equal(await confirmAndResetProgress(() => true, store, shown.owner), 'account-changed');
  const reset = f.calls.filter((c) => c.url === '/api/me/progress/reset');
  assert.equal(reset.length, 1);
  assert.equal(reset[0].body.ticket, TICKET_A, '확인하는 순간 B의 티켓을 새로 얻지 않음');
  assert.equal(bProgressDeleted, false, 'B의 진도를 지우지 않음');
  assert.deepEqual(storage.map, before, '브라우저 기록도 그대로');
});

test('주인을 모르면(읽기 전·실패) 요청 없이 실패 · 진도를 읽는 사이 계정이 바뀌면 error(다시 불러오기)', async () => {
  const f = loggedInServer();
  const store = createProgressStore({ storage: memStorage(), fetch: f });
  assert.equal(await confirmAndResetProgress(() => true, store, null), 'failed');
  assert.equal(f.calls.length, 0);
  let n = 0;
  const g = fakeFetch((m, url) => {
    if (url === '/api/me/profile')
      return [200, { profile: null, progressEpoch: 0, startedAt: null, loginId: n++ === 0 ? 'tester1' : 'tester2', sessionTicket: n === 1 ? TICKET_A : TICKET_B }];
    return [200, { progress: {}, progressEpoch: 0, startedAt: null }];
  });
  assert.deepEqual(await meProgressState(g), { status: 'error' });
  assert.deepEqual(g.calls.map((c) => `${c.method} ${c.url}`), ['GET /api/me/profile', 'GET /api/me/progress', 'GET /api/me/profile']);
});

test('결과 문구: 성공·실패·계정 바뀜·로그인 풀림(해요체), 취소는 문구 없음', () => {
  assert.deepEqual(resetMessage('reset'), { kind: 'ok', text: ME_TEXT.resetDone });
  assert.equal(resetMessage('failed').kind, 'err');
  assert.equal(resetMessage('account-changed').text, ME_TEXT.resetAccountChanged);
  assert.equal(resetMessage('logged-out').text, ME_TEXT.sessionGone);
  assert.equal(resetMessage('cancelled'), null);
});

// ---------- 컴포넌트 ----------
test('진도 칸: 초기화 뒤 가짜 응답(빈 진도)을 그대로 — 모든 장 0/전체, 완료 문구와 다시 버튼', async () => {
  const f = fakeFetch((m, url) =>
    url === '/api/me/profile' ? profileOf(1) : [200, { progress: {}, progressEpoch: 1, startedAt: null }],
  );
  const state = await meProgressState(f);
  assert.deepEqual(state, { status: 'ready', progress: {}, owner: OWNER_A });
  const html = renderToStaticMarkup(
    createElement(MeProgressView, {
      state,
      modules: MODULES,
      lessonIds: LESSON_IDS,
      reset: { phase: 'idle', message: resetMessage('reset'), onOpen() {} },
    }),
  );
  assert.match(html, /아직 연 레슨이 없어요/);
  const counts = [...html.matchAll(/data-module-progress="\d+"[^>]*>(\d+)\/(\d+)</g)];
  const withLessons = new Set(LESSON_IDS.map((id) => Number(id.split('-')[0])));
  assert.equal(counts.length, withLessons.size, '레슨이 있는 장마다 한 줄');
  for (const c of counts) assert.equal(c[1], '0', '모든 장 0개');
  assert.match(html, new RegExp(ME_TEXT.resetDone));
  assert.match(html, new RegExp(`>${ME_TEXT.resetOpen}</button>`));
  assert.match(html, /role="status"/);
});

test('진도 칸: 확인 상자(제목·되돌릴 수 없음·확인·취소), 지우는 중엔 두 버튼 잠금, 읽기 실패면 다시 버튼 없음', () => {
  const ready = { status: 'ready', progress: { '1-1': { seenAt: T(1), doneAt: null } } };
  const confirm = renderToStaticMarkup(
    createElement(MeProgressView, { state: ready, modules: MODULES, lessonIds: LESSON_IDS, reset: { phase: 'confirm' } }),
  );
  assert.match(confirm, /data-reset-phase="confirm"/);
  assert.match(confirm, new RegExp(ME_TEXT.resetTitle.replace('?', '\\?')));
  assert.match(confirm, /되돌릴 수 없어요/);
  assert.match(confirm, new RegExp(`>${ME_TEXT.resetConfirm}</button>`));
  assert.match(confirm, new RegExp(`>${ME_TEXT.cancel}</button>`));
  const busy = renderToStaticMarkup(
    createElement(MeProgressView, {
      state: ready,
      modules: MODULES,
      lessonIds: LESSON_IDS,
      reset: { phase: 'busy', message: null },
    }),
  );
  assert.equal((busy.match(/disabled=""/g) ?? []).length, 2);
  assert.match(busy, new RegExp(ME_TEXT.resetting));
  const err = renderToStaticMarkup(
    createElement(MeProgressView, { state: { status: 'error' }, modules: MODULES, lessonIds: LESSON_IDS, reset: { phase: 'idle' } }),
  );
  assert.doesNotMatch(err, new RegExp(ME_TEXT.resetOpen));
});

test('내 AI 구성 칸: 가짜 profile 응답(AI 두 개)을 그대로 — 수준·AI 이름·요금제', async () => {
  const profile = { level: 'intermediate', ais: [{ ai: 'chatgpt', plan: 'plus' }, { ai: 'claude', plan: 'free' }], updatedAt: T(3) };
  const f = fakeFetch(() => [200, { profile, progressEpoch: 1, startedAt: null, loginId: 'tester1', sessionTicket: TICKET_A }]);
  const state = await meProfileState(f);
  assert.deepEqual(state, { status: 'ready', profile });
  assert.deepEqual(f.calls.map((c) => [c.method, c.url]), [['GET', '/api/me/profile']]);
  const html = renderToStaticMarkup(createElement(MeAiConfigView, { state, providers: PROVIDERS }));
  assert.match(html, /data-ai-status="ready"/);
  assert.match(html, /data-me-level="intermediate"[^>]*>보통</);
  assert.equal((html.match(/data-me-ai=/g) ?? []).length, 2);
  assert.match(html, /data-me-ai="chatgpt"><b>ChatGPT<\/b><span> · Plus<\/span>/);
  assert.match(html, /data-me-ai="claude"><b>Claude<\/b><span> · 무료<\/span>/);
  assert.doesNotMatch(html, /곧 저장돼요/);
});

test('내 AI 구성 칸: 프로필 없음은 고르기 안내, 확인 중 요금제 표시, 401·5xx 상태', async () => {
  const none = renderToStaticMarkup(createElement(MeAiConfigView, { state: { status: 'ready', profile: null }, providers: PROVIDERS }));
  assert.match(none, /아직 고른 AI가 없어요/);
  const rows = meAiRows({ level: 'beginner0', ais: [{ ai: 'chatgpt', plan: 'go' }, { ai: 'none' }], updatedAt: T(1) }, PROVIDERS);
  assert.deepEqual(rows[0], { ai: 'chatgpt', name: 'ChatGPT', plan: 'Go', planPending: true });
  assert.equal(rows[1].name, ME_TEXT.aiNone);
  for (const [out, want] of [
    [[401, { error: 'x' }], 'logged-out'],
    [[500, { error: 'x' }], 'error'],
    ['network', 'error'],
  ]) {
    const s = await meProfileState(fakeFetch(() => out));
    assert.equal(s.status, want);
    const html = renderToStaticMarkup(createElement(MeAiConfigView, { state: s, providers: PROVIDERS, onRetry() {} }));
    assert.doesNotMatch(html, /data-me-ai=/);
    if (want === 'error') assert.match(html, /다시 불러오기/);
  }
});

test('내 AI 구성 칸: 상단 시트에서 저장하면 다시 읽음(shouldRefreshAi) — 공유 설정 저장소 알림', async () => {
  const saved = { level: 'intermediate', ais: [{ ai: 'chatgpt', plan: 'plus' }, { ai: 'claude', plan: 'free' }], updatedAt: T(4) };
  let serverProfile = PROFILE;
  const f = fakeFetch((m, url, body) => {
    if (url === '/api/auth/me') return meIn;
    if (url === '/api/me/profile' && m === 'GET')
      return [200, { profile: serverProfile, progressEpoch: 0, startedAt: null, loginId: 'tester1', sessionTicket: TICKET_A }];
    if (url === '/api/me/profile' && m === 'PUT') {
      serverProfile = body.profile;
      return [200, { profile: body.profile }];
    }
    return [500, {}];
  });
  const store = createSettingsStore({ storage: memStorage(), fetch: f });
  await store.load();
  let last = store.getSnapshot();
  let refreshes = 0;
  store.subscribe(() => {
    const next = store.getSnapshot();
    if (shouldRefreshAi(last, next)) refreshes++;
    last = next;
  });
  assert.equal(await store.save(saved), 'server');
  assert.equal(refreshes, 1, '저장 알림 한 번에 다시 읽기 한 번');
  const state = await meProfileState(f);
  assert.deepEqual(state, { status: 'ready', profile: saved }, '다시 읽으면 새 AI 구성');
  const html = renderToStaticMarkup(createElement(MeAiConfigView, { state, providers: PROVIDERS }));
  assert.match(html, /data-me-ai="chatgpt"/);
  assert.equal(shouldRefreshAi({ status: 'loading', saved }, { status: 'loading', saved: PROFILE }), false, '읽는 중엔 기다림');
  assert.equal(shouldRefreshAi({ status: 'ready', saved }, { status: 'ready', saved }), false, '같은 값이면 안 읽음');
  assert.match(src('components/MeAiConfig.tsx'), /sharedSettingsStore\(\)/);
  assert.match(src('components/MeAiConfig.tsx'), /shouldRefreshAi\(last, next\)/);
});

test('/me 화면 연결: 두 칸은 클라이언트 컴포넌트, 진도 칸이 확인 흐름(confirmAndResetProgress)을 씀, 탈퇴 API와 별개', () => {
  assert.match(src('components/MeAiConfig.tsx'), /^'use client';/);
  assert.match(src('components/MeAiConfig.tsx'), /meProfileState\(\)/);
  const mp = src('components/MeProgress.tsx');
  assert.match(mp, /confirmAndResetProgress\(\(\) => true, sharedProgressStore\(\), owner\)/);
  assert.match(mp, /read\(\);/);
  assert.doesNotMatch(mp, /\/api\/auth\/me/);
  const route = src('app/api/me/progress/reset/route.ts');
  assert.match(route, /guardMutation\(req\)/);
  assert.match(route, /ticketMismatch\(/);
  assert.match(route, /confirm !== true/);
});
