// 내 설정·진도 저장 계층(lib/learner-store.ts) 검사 — 브라우저·DB 없이(가짜 저장소·가짜 fetch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  IMPORT_MAX_BYTES,
  STORAGE_KEYS,
  VISITS_PER_LESSON,
  batchBodyBytes,
  beginImport,
  clearLearnerBrowserData,
  createBrowserStore,
  createServerStore,
  importAfterAuth,
  mergeOnLogin,
  newUuid,
  readImportPending,
  runImport,
  splitIntoBatches,
} from '../lib/learner-store.ts';

// ---------- 가짜 저장소·fetch ----------
function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  };
}
const throwingStorage = {
  getItem() { throw new Error('denied'); },
  setItem() { throw new Error('denied'); },
  removeItem() { throw new Error('denied'); },
};

const TICKET = 'a'.repeat(64);
function jsonRes(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
/** route(method, url, body) → [status, body] | throw. 호출 기록을 남긴다. */
function fakeFetch(route) {
  const calls = [];
  const fn = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method, body });
    const [status, out] = await route(init.method, url, body, calls.length);
    return jsonRes(status, out);
  };
  fn.calls = calls;
  return fn;
}
const profileGet = (loginId = 'tester1', epoch = 0) => [200, { profile: null, progressEpoch: epoch, startedAt: null, loginId, sessionTicket: TICKET }];

let n = 0;
const seqId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

const T = (d) => new Date(Date.UTC(2026, 0, d)).toISOString();
const profile = (level, updatedAt) => ({ level, ais: [{ ai: 'claude', plan: 'free' }], updatedAt });
const quiz = (clientId, lessonId = '1-1', at = T(2)) => ({ clientId, lessonId, level: 'beginner0', correct: 1, total: 2, at });
const empty = () => ({ profile: null, progress: {}, startedAt: null, quiz: [] });

// ---------- mergeOnLogin ----------
test('mergeOnLogin: 프로필은 updatedAt이 늦은 쪽, 같으면 서버', () => {
  const local = { ...empty(), profile: profile('advanced', T(5)) };
  const server = { ...empty(), profile: profile('beginner', T(3)) };
  assert.equal(mergeOnLogin(local, server).profile.level, 'advanced');
  assert.equal(mergeOnLogin({ ...local, profile: profile('advanced', T(3)) }, server).profile.level, 'beginner', '동률은 서버');
  assert.equal(mergeOnLogin({ ...local, profile: profile('advanced', T(1)) }, server).profile.level, 'beginner');
  assert.equal(mergeOnLogin(local, empty()).profile.level, 'advanced', '한쪽만 있으면 그 값');
  assert.equal(mergeOnLogin(empty(), server).profile.level, 'beginner');
  assert.equal(mergeOnLogin(empty(), empty()).profile, null);
});

test('mergeOnLogin: 진도 합집합, seenAt은 늦은 값, doneAt은 먼저 끝낸 값(한쪽만 있어도 보존)', () => {
  const local = {
    ...empty(),
    progress: {
      '1-1': { seenAt: T(5), doneAt: null },
      '1-2': { seenAt: T(2), doneAt: T(4) },
      '1-3': { seenAt: T(1), doneAt: T(1) },
    },
  };
  const server = {
    ...empty(),
    progress: {
      '1-1': { seenAt: T(3), doneAt: T(3) },
      '1-2': { seenAt: T(6), doneAt: T(5) },
      '2-1': { seenAt: T(7), doneAt: null },
    },
  };
  const m = mergeOnLogin(local, server).progress;
  assert.deepEqual(m['1-1'], { seenAt: T(5), doneAt: T(3) }, '끝냄은 되돌리지 않음');
  assert.deepEqual(m['1-2'], { seenAt: T(6), doneAt: T(4) });
  assert.deepEqual(m['1-3'], { seenAt: T(1), doneAt: T(1) });
  assert.deepEqual(m['2-1'], { seenAt: T(7), doneAt: null });
  assert.equal(Object.keys(m).length, 4);
});

test('mergeOnLogin: 시각 동률이면 같은 값, startedAt은 더 이른 값(한쪽만 있으면 그 값)', () => {
  const same = { '1-1': { seenAt: T(3), doneAt: T(3) } };
  assert.deepEqual(mergeOnLogin({ ...empty(), progress: same }, { ...empty(), progress: same }).progress, same);
  assert.equal(mergeOnLogin({ ...empty(), startedAt: T(2) }, { ...empty(), startedAt: T(4) }).startedAt, T(2));
  assert.equal(mergeOnLogin({ ...empty(), startedAt: T(5) }, { ...empty(), startedAt: T(4) }).startedAt, T(4));
  assert.equal(mergeOnLogin({ ...empty(), startedAt: T(5) }, empty()).startedAt, T(5));
  assert.equal(mergeOnLogin(empty(), { ...empty(), startedAt: T(4) }).startedAt, T(4));
});

test('mergeOnLogin: 퀴즈는 clientId 기준 합집합(중복 없음)', () => {
  const a = seqId();
  const b = seqId();
  const c = seqId();
  const m = mergeOnLogin({ ...empty(), quiz: [quiz(a), quiz(b)] }, { ...empty(), quiz: [quiz(b), quiz(c)] });
  assert.deepEqual(m.quiz.map((q) => q.clientId).sort(), [a, b, c].sort());
});

// ---------- 브라우저 방문 계약 ----------
test('방문 계약: 탭 A(a) → 탭 B(b) → A 재시도(a)에서 A는 첫 값 그대로, B는 A의 seenAt', () => {
  const s = memStorage();
  const tabA = createBrowserStore(s);
  const tabB = createBrowserStore(s);
  const a1 = tabA.markSeen('1-1', 'a', T(1));
  assert.equal(a1.previousSeenAt, null);
  const b = tabB.markSeen('1-1', 'b', T(2));
  assert.equal(b.previousSeenAt, T(1), 'B는 A의 seenAt을 받음');
  const a2 = tabA.markSeen('1-1', 'a', T(3));
  assert.equal(a2.previousSeenAt, a1.previousSeenAt, 'A 재시도는 첫 값 그대로');
  assert.equal(tabA.readProgress()['1-1'].seenAt, T(3), 'seenAt은 늦은 값으로');
  assert.deepEqual(Object.keys(tabA.readVisits()['1-1']), ['a', 'b'], '재시도는 방문 기록을 바꾸지 않음');
  // 오래된 시각의 재시도는 seenAt을 뒤로 돌리지 않음
  tabB.markSeen('1-1', 'b', T(1));
  assert.equal(tabA.readProgress()['1-1'].seenAt, T(3));
});

test('방문 계약: 레슨당 21번째 방문에서 가장 오래된 것만 지워짐(다른 레슨은 그대로)', () => {
  const s = memStorage();
  const st = createBrowserStore(s);
  st.markSeen('1-2', 'other', T(1));
  for (let i = 1; i <= VISITS_PER_LESSON; i++) st.markSeen('1-1', `v${i}`, T(i));
  assert.equal(Object.keys(st.readVisits()['1-1']).length, 20);
  st.markSeen('1-1', 'v21', T(21));
  const keys = Object.keys(st.readVisits()['1-1']);
  assert.equal(keys.length, 20);
  assert.ok(!keys.includes('v1'), '가장 오래된 v1만 지워짐');
  assert.deepEqual(keys, Array.from({ length: 20 }, (_, i) => `v${i + 2}`));
  assert.deepEqual(Object.keys(st.readVisits()['1-2']), ['other']);
});

test('방문 계약: startedAt은 처음 seen 때 정하고 다른 레슨을 며칠 뒤 다시 봐도 그대로', () => {
  const st = createBrowserStore(memStorage());
  assert.equal(st.readStartedAt(), null);
  st.markSeen('1-1', 'a', T(1));
  assert.equal(st.readStartedAt(), T(1));
  st.markSeen('1-2', 'b', T(5));
  st.markSeen('1-1', 'c', T(9));
  st.markDone('1-1', T(9));
  assert.equal(st.readStartedAt(), T(1));
});

test('브라우저 저장: doneAt은 먼저 끝낸 값, 퀴즈는 clientId 한 번만', () => {
  const st = createBrowserStore(memStorage());
  st.markDone('1-1', T(4));
  st.markDone('1-1', T(6));
  assert.equal(st.readProgress()['1-1'].doneAt, T(4));
  const id = seqId();
  st.addQuiz(quiz(id));
  st.addQuiz(quiz(id));
  assert.equal(st.readQuiz().length, 1);
});

test('localStorage 예외·없음에도 throw 없음(빈 값으로 동작)', async () => {
  for (const storage of [throwingStorage, null]) {
    const st = createBrowserStore(storage);
    assert.deepEqual(st.read(), empty());
    assert.deepEqual(st.markSeen('1-1', 'a', T(1)), { previousSeenAt: null });
    assert.doesNotThrow(() => st.markDone('1-1', T(1)));
    assert.equal(st.addQuiz(quiz(seqId())), false);
    assert.equal(st.writeProfile(profile('beginner', T(1))), false);
    assert.doesNotThrow(() => clearLearnerBrowserData(storage));
    assert.equal(beginImport('tester1', { storage }), null);
    assert.equal(readImportPending(storage), null);
    const status = await runImport({ storage, fetch: fakeFetch(() => profileGet()) });
    assert.equal(status, 'done');
  }
  // 깨진 JSON도 빈 값
  const broken = memStorage({ [STORAGE_KEYS.progress]: '{not json', [STORAGE_KEYS.quiz]: '[1,2' });
  assert.deepEqual(createBrowserStore(broken).read(), empty());
});

test('clearLearnerBrowserData: 진도·퀴즈·startedAt·방문·import-pending만 지움(프로필은 남김)', () => {
  const s = memStorage();
  const st = createBrowserStore(s);
  st.writeProfile(profile('beginner', T(1)));
  st.markSeen('1-1', 'a', T(1));
  st.addQuiz(quiz(seqId()));
  beginImport('tester1', { storage: s });
  clearLearnerBrowserData(s);
  assert.deepEqual([...s.map.keys()], [STORAGE_KEYS.profile]);
});

// ---------- 묶음 나누기 ----------
function bigData(nProgress, nQuiz) {
  const progress = {};
  for (let i = 0; i < nProgress; i++) progress[`9-${i}`] = { seenAt: T(1), doneAt: i % 2 ? T(2) : null };
  const qs = [];
  for (let i = 0; i < nQuiz; i++) qs.push(quiz(seqId(), `9-${i}`));
  return { profile: profile('beginner', T(1)), progress, startedAt: T(1), quiz: qs };
}

test('묶음 나누기: 각 묶음이 바이트·항목 수 상한 안, 프로필·startedAt은 첫 묶음만, 빠짐·중복 없음', () => {
  const data = bigData(450, 520);
  const batches = splitIntoBatches(data);
  assert.ok(batches.length >= 3);
  const encoder = new TextEncoder();
  for (const [i, b] of batches.entries()) {
    assert.ok(b.progress.length <= 200 && b.quiz.length <= 200, '항목 수 상한');
    const realBody = JSON.stringify({ ...b, ticket: 'f'.repeat(64), epoch: 2147483647 });
    assert.ok(encoder.encode(realBody).byteLength <= IMPORT_MAX_BYTES, '바이트 상한');
    assert.equal(batchBodyBytes(b), encoder.encode(realBody).byteLength);
    assert.equal('profile' in b, i === 0);
    assert.equal('startedAt' in b, i === 0);
  }
  assert.equal(new Set(batches.map((b) => b.batchId)).size, batches.length);
  assert.equal(batches.flatMap((b) => b.progress).length, 450);
  assert.equal(new Set(batches.flatMap((b) => b.quiz).map((q) => q.clientId)).size, 520);
});

test('묶음 나누기: 작은 바이트 상한도 지킴, 옮길 것이 없으면 빈 배열', () => {
  const data = bigData(30, 30);
  const batches = splitIntoBatches(data, { maxBytes: 2000 });
  assert.ok(batches.length > 2);
  for (const b of batches) assert.ok(batchBodyBytes(b) <= 2000);
  assert.equal(batches.flatMap((b) => b.progress).length + batches.flatMap((b) => b.quiz).length, 60);
  assert.deepEqual(splitIntoBatches(empty()), []);
  const onlyProfile = splitIntoBatches({ ...empty(), profile: profile('beginner', T(1)) });
  assert.equal(onlyProfile.length, 1);
  assert.ok(onlyProfile[0].profile);
});

// ---------- 이관 ----------
function seeded() {
  const s = memStorage();
  const st = createBrowserStore(s);
  st.writeProfile(profile('intermediate', T(2)));
  st.markSeen('1-1', 'a', T(1));
  st.markDone('1-1', T(1));
  st.markSeen('1-2', 'b', T(2));
  st.addQuiz(quiz(seqId()));
  return { s, st };
}

test('이관: 스냅샷 owner.loginId가 첫 await(fetch) 전에 저장됨', async () => {
  const { s } = seeded();
  let seenAtFirstFetch;
  const f = fakeFetch((method, url) => {
    if (seenAtFirstFetch === undefined) seenAtFirstFetch = s.get(STORAGE_KEYS.importPending);
    if (url === '/api/me/profile') return profileGet();
    return [200, { ok: true }];
  });
  const p = importAfterAuth({ user: { loginId: 'tester1', displayName: '테스트' } }, { storage: s, fetch: f });
  // 동기 구간이 끝난 직후(아직 await 전) 스냅샷이 있어야 함
  const snap = s.get(STORAGE_KEYS.importPending);
  assert.equal(snap.owner.loginId, 'tester1');
  assert.equal(snap.owner.ticket, null);
  assert.equal(snap.epoch, null);
  assert.equal(await p, 'done');
  assert.equal(seenAtFirstFetch.owner.loginId, 'tester1');
});

test('이관 성공: 묶음 값과 같은 항목만 지우고, 그사이 다른 탭이 바꾼 항목은 남김', async () => {
  const { s } = seeded();
  const other = createBrowserStore(s);
  const f = fakeFetch((method, url, body) => {
    if (url === '/api/me/profile') return profileGet('tester1', 3);
    // 묶음을 보내는 사이에 다른 탭이 1-2를 다시 보고, 새 퀴즈를 남김
    other.markSeen('1-2', 'c', T(8));
    other.addQuiz(quiz('00000000-0000-4000-8000-999999999999'));
    assert.equal(body.ticket, TICKET);
    assert.equal(body.epoch, 3);
    return [200, { batchId: body.batchId }];
  });
  beginImport('tester1', { storage: s });
  assert.equal(await runImport({ storage: s, fetch: f }), 'done');
  const left = createBrowserStore(s).read();
  assert.equal(left.profile, null, '보낸 프로필은 지움');
  assert.deepEqual(Object.keys(left.progress), ['1-2'], '다른 탭이 바꾼 1-2는 남음');
  assert.equal(left.progress['1-2'].seenAt, T(8));
  assert.deepEqual(left.quiz.map((q) => q.clientId), ['00000000-0000-4000-8000-999999999999']);
  assert.equal(left.startedAt, null);
  assert.equal(s.get(STORAGE_KEYS.importPending), null, '끝나면 pending 없음');
});

test('이관 실패·응답 유실: 브라우저 값 유지, 다음에 같은 batchId·같은 내용·같은 epoch로 재시도', async () => {
  const { s, st } = seeded();
  for (let i = 1; i <= 8; i++) st.markSeen(`3-${i}`, `v${i}`, T(i));
  // 세 묶음 이상이 되도록 작은 상한으로 직접 스냅샷을 만든다
  const data = createBrowserStore(s).read();
  const batches = splitIntoBatches(data, { maxBytes: 600 });
  assert.ok(batches.length >= 3, `묶음 ${batches.length}개`);
  s.setItem(STORAGE_KEYS.importPending, JSON.stringify({ owner: { loginId: 'tester1', ticket: null }, epoch: null, batches }));
  const before = JSON.stringify(createBrowserStore(s).read());

  // 1차: 첫 묶음 성공, 둘째 묶음 응답 유실(네트워크 오류)
  const sent1 = [];
  const f1 = fakeFetch((method, url, body) => {
    if (url === '/api/me/profile') return profileGet('tester1', 2);
    sent1.push(body);
    if (sent1.length === 2) throw new Error('응답 유실');
    return [200, {}];
  });
  assert.equal(await runImport({ storage: s, fetch: f1 }), 'retry-later');
  const pend = readImportPending(s);
  assert.deepEqual(pend.batches.map((b) => b.batchId), batches.slice(1).map((b) => b.batchId));
  assert.equal(pend.epoch, 2);
  assert.equal(pend.owner.ticket, TICKET);
  assert.notEqual(JSON.stringify(createBrowserStore(s).read()), before, '첫 묶음 항목은 지워짐');
  const afterFirst = createBrowserStore(s).read();
  for (const b of batches.slice(1)) for (const p of b.progress) assert.ok(afterFirst.progress[p.lessonId], '유실 묶음 값은 남음');

  // 2차: 서버 epoch가 바뀐 척해도(=GET 값) 스냅샷의 epoch는 바뀌지 않음, 같은 batchId·같은 내용 재전송
  const sent2 = [];
  const f2 = fakeFetch((method, url, body) => {
    if (url === '/api/me/profile') return profileGet('tester1', 2);
    sent2.push(body);
    return [500, { error: 'x' }];
  });
  assert.equal(await runImport({ storage: s, fetch: f2 }), 'retry-later');
  assert.deepEqual(sent2[0], sent1[1], '같은 batchId·같은 내용·같은 epoch·같은 ticket');
  assert.equal(readImportPending(s).batches.length, batches.length - 1, '실패하면 지우지 않음');

  // 3차: 모두 성공
  const sent3 = [];
  const f3 = fakeFetch((method, url, body) => {
    if (url === '/api/me/profile') return profileGet('tester1', 2);
    sent3.push(body);
    return [200, {}];
  });
  assert.equal(await runImport({ storage: s, fetch: f3 }), 'done');
  assert.deepEqual(sent3.map((b) => b.batchId), batches.slice(1).map((b) => b.batchId));
  assert.ok(sent3.every((b) => b.epoch === 2));
  assert.equal(readImportPending(s), null);
  const left = createBrowserStore(s).read();
  assert.deepEqual(left.progress, {});
  assert.deepEqual(left.quiz, []);
});

test('이관: 새로 생긴 브라우저 기록은 다음 이관의 새 묶음(대기 묶음은 그대로)', () => {
  const { s, st } = seeded();
  const first = beginImport('tester1', { storage: s });
  const ids = first.batches.map((b) => b.batchId);
  st.markSeen('2-1', 'z', T(9));
  const again = beginImport('tester1', { storage: s });
  assert.deepEqual(again.batches.slice(0, ids.length).map((b) => b.batchId), ids);
  const added = again.batches.slice(ids.length);
  assert.equal(added.length, 1);
  assert.deepEqual(added[0].progress.map((p) => p.lessonId), ['2-1']);
  assert.equal(added[0].quiz.length, 0);
});

test('이관 409 epoch 불일치: pending과 해당 진도·퀴즈 항목을 버림', async () => {
  const { s } = seeded();
  beginImport('tester1', { storage: s });
  const f = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet() : [409, { error: 'epoch_mismatch', progressEpoch: 1 }]));
  assert.equal(await runImport({ storage: s, fetch: f }), 'epoch-reset');
  assert.equal(readImportPending(s), null);
  const left = createBrowserStore(s).read();
  assert.deepEqual(left.progress, {});
  assert.deepEqual(left.quiz, []);
});

test('이관 409 account_mismatch: 아무것도 지우지 않고 멈춤, 로그아웃(401)이면 그대로 남김', async () => {
  const { s } = seeded();
  beginImport('tester1', { storage: s });
  const snap = s.getItem(STORAGE_KEYS.importPending);
  const data = JSON.stringify(createBrowserStore(s).read());
  const f = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet() : [409, { error: 'account_mismatch' }]));
  assert.equal(await runImport({ storage: s, fetch: f }), 'account-mismatch');
  assert.equal(JSON.stringify(createBrowserStore(s).read()), data);
  assert.equal(readImportPending(s).batches.length, JSON.parse(snap).batches.length);
  const afterMismatch = s.getItem(STORAGE_KEYS.importPending);

  const f3 = fakeFetch(() => [401, { error: 'x' }]);
  assert.equal(await runImport({ storage: s, fetch: f3 }), 'logged-out');
  assert.equal(JSON.stringify(createBrowserStore(s).read()), data);
  assert.equal(s.getItem(STORAGE_KEYS.importPending), afterMismatch);
});

test('이관 소유자 다름: import를 보내지 않고 남은 미이관 기록과 pending을 지움', async () => {
  const { s } = seeded();
  beginImport('tester1', { storage: s });
  const f2 = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet('someone2') : [200, {}]));
  assert.equal(await runImport({ storage: s, fetch: f2 }), 'owner-mismatch');
  assert.equal(f2.calls.length, 1, '다른 계정이면 import를 보내지 않음');
  assert.equal(readImportPending(s), null);
  assert.deepEqual(createBrowserStore(s).read(), empty(), '스냅샷에 든 프로필까지 지움');
});

// ---------- 서버 저장 ----------
test('서버 저장: 모든 쓰기에 ticket·epoch를 붙이고, account_mismatch면 대기 중 쓰기를 버리고 다시 읽음', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const f = fakeFetch(async (method, url, body, nth) => {
    if (url === '/api/me/profile' && method === 'GET') return profileGet('tester1', 4);
    if (nth === 2) {
      await gate;
      return [409, { error: 'account_mismatch' }];
    }
    return [200, { ok: true }];
  });
  const server = createServerStore({ fetch: f });
  await server.load();
  assert.equal(server.session.sessionTicket, TICKET);
  const w1 = server.markSeen('1-1', newUuid());
  const w2 = server.addQuiz(quiz(seqId()));
  const w3 = server.putProfile(profile('beginner', T(1)));
  release();
  const [r1, r2, r3] = await Promise.all([w1, w2, w3]);
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'account');
  assert.deepEqual([r2.reason, r3.reason], ['dropped', 'dropped']);
  const posts = f.calls.filter((c) => c.method !== 'GET');
  assert.equal(posts.length, 1, '대기 중 쓰기는 보내지 않음');
  assert.equal(posts[0].body.ticket, TICKET);
  assert.equal(posts[0].body.epoch, 4);
  assert.equal(posts[0].body.seen, true);
  assert.equal(f.calls.filter((c) => c.method === 'GET').length, 2, '상태를 다시 읽음');
});

test('서버 저장: 쓰기가 줄 선 사이 load()가 다른 계정 세션을 받으면 대기 중 쓰기는 새 계정으로 보내지 않음', async () => {
  const TICKET_B = 'b'.repeat(64);
  let release;
  const gate = new Promise((r) => (release = r));
  let who = 'A';
  const f = fakeFetch(async (method, url, body) => {
    if (method === 'GET') {
      return who === 'A' ? profileGet('tester1', 0) : [200, { profile: null, progressEpoch: 0, startedAt: null, loginId: 'tester2', sessionTicket: TICKET_B }];
    }
    if (body.seen) await gate;
    return [200, { ok: true }];
  });
  const server = createServerStore({ fetch: f });
  await server.load();
  const w1 = server.markSeen('1-1', newUuid()); // 늦게 끝나는 첫 쓰기
  const w2 = server.markDone('1-1'); // 줄 선 둘째 쓰기(계정 A)
  const w3 = server.putProfile(profile('beginner', T(1))); // 줄 선 셋째 쓰기(계정 A)
  who = 'B';
  await server.load(); // 공유 쿠키가 B로 바뀜
  assert.equal(server.session.loginId, 'tester2');
  release();
  const [r1, r2, r3] = await Promise.all([w1, w2, w3]);
  assert.equal(r1.ok, true);
  assert.deepEqual([r2.reason, r3.reason], ['dropped', 'dropped']);
  const writes = f.calls.filter((c) => c.method !== 'GET');
  assert.equal(writes.length, 1);
  assert.ok(writes.every((c) => c.body.ticket === TICKET), 'B의 ticket으로 A의 쓰기를 보내지 않음');
  // 새로 줄 선 쓰기는 B의 ticket으로 가요
  await server.markDone('1-2');
  assert.equal(f.calls.at(-1).body.ticket, TICKET_B);
});

test('서버 저장: epoch 불일치 뒤 옛 epoch로 줄 선 진도·퀴즈 쓰기는 새 epoch로 바꿔 보내지 않고 버림', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const f = fakeFetch(async (method, url, body, nth) => {
    if (method === 'GET') return profileGet('tester1', 0);
    if (nth === 2) {
      await gate;
      return [409, { error: 'epoch_mismatch', progressEpoch: 1 }];
    }
    return [200, { ok: true }];
  });
  const server = createServerStore({ fetch: f });
  await server.load();
  const w1 = server.markDone('1-1');
  const w2 = server.addQuiz(quiz(seqId()));
  const w3 = server.markSeen('1-2', newUuid());
  const w4 = server.putProfile(profile('beginner', T(1)));
  release();
  const [r1, r2, r3, r4] = await Promise.all([w1, w2, w3, w4]);
  assert.equal(r1.reason, 'epoch');
  assert.deepEqual([r2.reason, r3.reason], ['dropped', 'dropped']);
  assert.equal(r4.ok, true, '프로필 쓰기는 epoch와 상관없음');
  const sent = f.calls.filter((c) => c.method !== 'GET' && c.url !== '/api/me/profile').map((c) => c.body.epoch);
  assert.deepEqual(sent, [0], '옛 쓰기가 epoch 1로 나가지 않음');
  // 새 epoch를 안 뒤 줄 선 쓰기는 epoch 1로 가요
  await server.markDone('1-3');
  assert.equal(f.calls.at(-1).body.epoch, 1);
});

test('서버 저장: 401이면 세션을 비우고, epoch 불일치면 새 epoch를 기억', async () => {
  let mode = 'epoch';
  const f = fakeFetch((method, url) => {
    if (method === 'GET') return mode === 'gone' ? [401, { error: 'x' }] : profileGet('tester1', 0);
    if (mode === 'epoch') return [409, { error: 'epoch_mismatch', progressEpoch: 5 }];
    return [401, { error: 'x' }];
  });
  const server = createServerStore({ fetch: f });
  await server.load();
  const r = await server.markDone('1-1');
  assert.equal(r.reason, 'epoch');
  assert.equal(server.session.progressEpoch, 5);
  mode = 'gone';
  const r2 = await server.markDone('1-1');
  assert.equal(r2.reason, 'account');
  assert.equal(server.session, null);
});
