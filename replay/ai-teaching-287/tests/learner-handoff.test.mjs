// 2단계: 첫 설문 저장, 로그인·가입·복구 직후 이관(소유자 고정·재시도·지우기 규칙), 로그아웃·탈퇴 뒤 정리.
// 브라우저·DB 없이(가짜 저장소·가짜 fetch) lib/learner-store.ts·lib/learner-actions.ts를 확인하고,
// 화면 파일(LoginForm·SignupForm·RecoverForm·MeActions·StartSurvey)이 그 함수를 정한 자리에서 부르는지 소스로 확인해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  STORAGE_KEYS,
  beginImport,
  createBrowserStore,
  createServerStore,
  readImportPending,
  resumePendingImport,
  waitAtMost,
} from '../lib/learner-store.ts';
import { clearAfterSignOut, finishAuth, saveSurveyProfile, surveyLearnerProfile } from '../lib/learner-actions.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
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
const TA = 'a'.repeat(64);
const TA2 = 'c'.repeat(64);
const TB = 'b'.repeat(64);
const profileGet = (loginId, ticket, epoch = 0) => [200, { profile: null, progressEpoch: epoch, startedAt: null, loginId, sessionTicket: ticket }];
const T = (d) => new Date(Date.UTC(2026, 0, d)).toISOString();
const prof = (level = 'beginner', at = T(2)) => ({ level, ais: [{ ai: 'claude', plan: 'free' }], updatedAt: at });
const quiz = (clientId) => ({ clientId, lessonId: '1-1', level: 'beginner0', correct: 1, total: 2, at: T(2) });
const user = (loginId) => ({ user: { loginId, displayName: '테스트' } });
const beginImportFor = (s, loginId) => beginImport(loginId, { storage: s });
const imports = (f) =>f.calls.filter((c) => c.url === '/api/me/import');

function seeded() {
  const s = memStorage();
  const st = createBrowserStore(s);
  st.writeProfile(prof());
  st.markSeen('1-1', 'v1', T(1));
  st.markDone('1-1', T(1));
  st.addQuiz(quiz('00000000-0000-4000-8000-000000000001'));
  return { s, st };
}
const snapshotOf = (s) => ({ profile: s.getItem(STORAGE_KEYS.profile), progress: s.getItem(STORAGE_KEYS.progress), quiz: s.getItem(STORAGE_KEYS.quiz), startedAt: s.getItem(STORAGE_KEYS.startedAt), pending: s.getItem(STORAGE_KEYS.importPending) });

// ---------- 세 경로의 이관 시작 ----------
for (const [path_, body] of [
  ['로그인(200)', user('tester1')],
  ['가입(201)', { ...user('tester1'), recoveryCode: 'FAKE-CODE-0000' }],
  ['복구(200)', { ...user('tester1'), recoveryCode: 'FAKE-CODE-0000' }],
]) {
  test(`${path_}: 응답 user.loginId로 첫 await 전에 owner 고정 → profile loginId가 같으면 ticket·epoch를 채워 보냄`, async () => {
    const { s } = seeded();
    let atFirstFetch;
    const f = fakeFetch((method, url, b) => {
      if (atFirstFetch === undefined) atFirstFetch = s.get(STORAGE_KEYS.importPending);
      if (url === '/api/me/profile') return profileGet('tester1', TA, 4);
      return [200, { batchId: b.batchId }];
    });
    const p = finishAuth(body, { storage: s, fetch: f });
    const snap = s.get(STORAGE_KEYS.importPending);
    assert.deepEqual(snap.owner, { loginId: 'tester1', ticket: null }, '동기 구간에서 owner 고정');
    assert.equal(snap.epoch, null);
    assert.equal(await p, 'done');
    assert.deepEqual(atFirstFetch.owner, { loginId: 'tester1', ticket: null });
    assert.equal(f.calls[0].url, '/api/me/profile', '먼저 profile GET');
    const sent = imports(f);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body.ticket, TA);
    assert.equal(sent[0].body.epoch, 4);
    assert.equal(readImportPending(s), null);
    assert.equal(createBrowserStore(s).readProfile(), null, '옮긴 기록은 지움');
  });
}

test('profile GET의 loginId가 응답 user.loginId와 다르면 import를 보내지 않고 남은 기록과 pending을 지움', async () => {
  const { s } = seeded();
  const f = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet('tester2', TB) : [200, {}]));
  assert.equal(await finishAuth(user('tester1'), { storage: s, fetch: f }), 'owner-mismatch');
  assert.equal(imports(f).length, 0);
  assert.equal(readImportPending(s), null);
  assert.deepEqual(createBrowserStore(s).read(), { profile: null, progress: {}, startedAt: null, quiz: [] });
});

test('응답에 user.loginId가 없으면 아무것도 만들지 않음', async () => {
  const { s } = seeded();
  const f = fakeFetch(() => [200, {}]);
  assert.equal(await finishAuth({ ok: true }, { storage: s, fetch: f }), 'logged-out');
  assert.equal(f.calls.length, 0);
  assert.equal(readImportPending(s), null);
});

test('이관 실패·지연은 로그인 실패가 아님: 정해진 시간이 지나면 풀려서 이동, pending은 남음', async () => {
  const { s } = seeded();
  const f = fakeFetch(() => new Promise(() => {})); // 응답이 오지 않음
  const t0 = Date.now();
  assert.equal(await finishAuth(user('tester1'), { storage: s, fetch: f, waitMs: 30 }), 'timeout');
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(readImportPending(s).owner.loginId, 'tester1');
  assert.ok(createBrowserStore(s).readProfile(), '브라우저 기록 그대로');

  // 네트워크 오류도 그대로 이동(retry-later), 값은 남음
  const s2 = seeded().s;
  const f2 = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet('tester1', TA) : Promise.reject(new Error('끊김'))));
  assert.equal(await finishAuth(user('tester1'), { storage: s2, fetch: f2 }), 'retry-later');
  assert.equal(readImportPending(s2).owner.ticket, TA);
  assert.ok(createBrowserStore(s2).readProfile());
});

test('waitAtMost: 먼저 끝나면 그 값, 거부되면 timeout으로 풀림', async () => {
  assert.equal(await waitAtMost(Promise.resolve('done'), 1000), 'done');
  assert.equal(await waitAtMost(Promise.reject(new Error('x')), 1000), 'timeout');
});

// ---------- 재시도 판정(다음 페이지 로드) ----------
test('재시도: 같은 loginId면 새 sessionTicket으로 ticket만 갈아 끼우고 epoch·batchId·내용은 그대로', async () => {
  const { s } = seeded();
  // 첫 시도: ticket TA·epoch 2를 채운 뒤 응답 유실
  const f1 = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet('tester1', TA, 2) : Promise.reject(new Error('유실'))));
  assert.equal(await finishAuth(user('tester1'), { storage: s, fetch: f1 }), 'retry-later');
  const before = readImportPending(s);
  assert.equal(before.owner.ticket, TA);
  assert.equal(before.epoch, 2);
  const firstSent = imports(f1)[0].body;

  // 다음 페이지 로드: 같은 계정의 새 세션(TA2), 서버 epoch는 5로 보임 → ticket만 바뀜
  const f2 = fakeFetch((method, url, b) => (url === '/api/me/profile' ? profileGet('tester1', TA2, 5) : [500, { error: 'x' }]));
  assert.equal(await resumePendingImport({ storage: s, fetch: f2 }), 'retry-later');
  const after = readImportPending(s);
  assert.equal(after.owner.ticket, TA2);
  assert.equal(after.owner.loginId, 'tester1');
  assert.equal(after.epoch, 2, 'epoch는 그대로');
  assert.deepEqual(after.batches, before.batches, 'batchId·내용 그대로');
  const resent = imports(f2)[0].body;
  assert.deepEqual({ ...resent, ticket: TA }, firstSent, '같은 batchId·같은 내용·같은 epoch, ticket만 새 값');
  assert.equal(resent.ticket, TA2);
});

test('재시도: epoch가 비어 있으면 그때 채움', async () => {
  const s = memStorage();
  s.setItem(STORAGE_KEYS.importPending, JSON.stringify({ owner: { loginId: 'tester1', ticket: null }, epoch: null, batches: [{ batchId: '00000000-0000-4000-8000-0000000000aa', progress: [], quiz: [quiz('00000000-0000-4000-8000-0000000000ab')] }] }));
  const f = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet('tester1', TA, 7) : [200, {}]));
  assert.equal(await resumePendingImport({ storage: s, fetch: f }), 'done');
  assert.equal(imports(f)[0].body.epoch, 7);
});

test('재시도: 다른 계정이 로그인해 있으면 남은 미이관 기록과 pending을 지우고 import를 보내지 않음', async () => {
  const { s } = seeded();
  const f1 = fakeFetch(() => Promise.reject(new Error('끊김')));
  await finishAuth(user('tester1'), { storage: s, fetch: f1 });
  assert.ok(readImportPending(s));
  const f2 = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet('tester2', TB) : [200, {}]));
  assert.equal(await resumePendingImport({ storage: s, fetch: f2 }), 'owner-mismatch');
  assert.equal(imports(f2).length, 0);
  assert.equal(readImportPending(s), null);
  assert.deepEqual(createBrowserStore(s).read(), { profile: null, progress: {}, startedAt: null, quiz: [] });
});

test('재시도: 대기 스냅샷이 없으면 아무 요청도 보내지 않음', async () => {
  const s = memStorage();
  const f = fakeFetch(() => [200, {}]);
  assert.equal(await resumePendingImport({ storage: s, fetch: f }), 'done');
  assert.equal(f.calls.length, 0);
});

// ---------- 두 계정 ----------
test('A 로그인 뒤 profile GET 실패 → B 로그인: A 스냅샷과 브라우저 기록이 지워지고 B로 import 요청이 가지 않음', async () => {
  const { s } = seeded();
  const fA = fakeFetch(() => Promise.reject(new Error('끊김')));
  assert.equal(await finishAuth(user('tester1'), { storage: s, fetch: fA }), 'logged-out');
  assert.deepEqual(readImportPending(s).owner, { loginId: 'tester1', ticket: null }, 'A 스냅샷은 남음');

  const fB = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet('tester2', TB) : [200, {}]));
  const p = finishAuth(user('tester2'), { storage: s, fetch: fB });
  // 동기 구간에서 이미 지워짐
  assert.equal(readImportPending(s), null);
  assert.deepEqual(createBrowserStore(s).read(), { profile: null, progress: {}, startedAt: null, quiz: [] });
  assert.equal(await p, 'done');
  assert.equal(imports(fB).length, 0, 'B로 import 요청 없음');
});

test('지연된 200: 응답이 왔을 때 pending owner가 바뀌었으면 아무것도 지우지 않음', async () => {
  const { s } = seeded();
  let swapped;
  const f = fakeFetch((method, url) => {
    if (url === '/api/me/profile') return profileGet('tester1', TA);
    // 응답이 늦는 사이 다른 탭이 B로 로그인하고 새 기록·새 스냅샷을 만듦
    const st = createBrowserStore(s);
    st.markSeen('2-1', 'vb', T(9));
    s.setItem(STORAGE_KEYS.importPending, JSON.stringify({ owner: { loginId: 'tester2', ticket: null }, epoch: null, batches: [{ batchId: '00000000-0000-4000-8000-0000000000bb', progress: [{ lessonId: '2-1', seenAt: T(9), doneAt: null }], quiz: [] }] }));
    swapped = snapshotOf(s);
    return [200, {}];
  });
  assert.equal(await finishAuth(user('tester1'), { storage: s, fetch: f }), 'owner-changed');
  assert.deepEqual(snapshotOf(s), swapped, '브라우저 기록·B 스냅샷 그대로');
});

test('지연된 200: 같은 계정이라도 다른 세션 ticket으로 바뀌었으면 지우지 않음', async () => {
  const { s } = seeded();
  let swapped;
  const f = fakeFetch((method, url) => {
    if (url === '/api/me/profile') return profileGet('tester1', TA);
    const p = readImportPending(s);
    p.owner.ticket = TA2;
    s.setItem(STORAGE_KEYS.importPending, JSON.stringify(p));
    swapped = snapshotOf(s);
    return [200, {}];
  });
  assert.equal(await finishAuth(user('tester1'), { storage: s, fetch: f }), 'owner-changed');
  assert.deepEqual(snapshotOf(s), swapped);
});

test('지연된 profile GET: 응답 전에 다른 탭이 B로 새 pending을 만들었으면 A 응답으로 B 기록을 지우지 않음', async () => {
  const { s } = seeded();
  beginImportFor(s, 'tester1');
  let release;
  const gate = new Promise((r) => (release = r));
  const server = { load: async () => { await gate; return { loginId: 'tester1', sessionTicket: TA, progressEpoch: 0, profile: null, startedAt: null }; } };
  const f = fakeFetch(() => [200, {}]);
  const p = resumePendingImport({ storage: s, fetch: f, server });
  // A의 GET이 늦는 사이: 다른 탭이 로그아웃(정리) → B 로그인 → B 기록·B 스냅샷
  clearAfterSignOut(200, s);
  createBrowserStore(s).markSeen('2-1', 'vb', T(9));
  beginImportFor(s, 'tester2');
  const swapped = snapshotOf(s);
  release();
  assert.equal(await p, 'owner-changed');
  assert.deepEqual(snapshotOf(s), swapped, 'B 진도·B 스냅샷 그대로');
  assert.equal(imports(f).length, 0);
});

test('설문 저장: profile GET이 늦어도 결과가 나올 때까지 기다리면 브라우저에 남음', async () => {
  const s = memStorage();
  const f = fakeFetch(() => new Promise((r) => setTimeout(() => r([401, { error: 'x' }]), 50)));
  assert.equal(await saveSurveyProfile(survey(), { storage: s, fetch: f }), 'browser');
  assert.deepEqual(createBrowserStore(s).readProfile(), survey());
});

test('409 account_mismatch: 아무것도 지우지 않음', async () => {
  const { s } = seeded();
  const f = fakeFetch((method, url) => (url === '/api/me/profile' ? profileGet('tester1', TA) : [409, { error: 'account_mismatch' }]));
  const p = finishAuth(user('tester1'), { storage: s, fetch: f });
  const pendingBefore = readImportPending(s);
  assert.equal(await p, 'account-mismatch');
  const after = readImportPending(s);
  assert.deepEqual(after.batches, pendingBefore.batches);
  assert.ok(createBrowserStore(s).readProfile());
  assert.equal(Object.keys(createBrowserStore(s).readProgress()).length, 1);
});

// ---------- 설문 저장과 일반 쓰기 ----------
const survey = () => surveyLearnerProfile('beginner', [{ ai: 'chatgpt', plan: 'free' }], T(3));

test('설문 저장: 로그인 전(401)이면 브라우저에, 요청은 profile GET 하나', async () => {
  const s = memStorage();
  const f = fakeFetch(() => [401, { error: '로그인이 필요해요.' }]);
  assert.equal(await saveSurveyProfile(survey(), { storage: s, fetch: f }), 'browser');
  assert.deepEqual(createBrowserStore(s).readProfile(), survey());
  assert.equal(f.calls.length, 1);
});

test('설문 저장: 로그인 상태면 세션 티켓을 붙여 PUT하고 브라우저에는 쓰지 않음', async () => {
  const s = memStorage();
  const f = fakeFetch((method, url, b) => (method === 'GET' ? profileGet('tester1', TA) : [200, { profile: b.profile, applied: true }]));
  assert.equal(await saveSurveyProfile(survey(), { storage: s, fetch: f }), 'server');
  const put = f.calls.find((c) => c.method === 'PUT');
  assert.equal(put.url, '/api/me/profile');
  assert.equal(put.body.ticket, TA);
  assert.deepEqual(put.body.profile, survey());
  assert.equal(createBrowserStore(s).readProfile(), null);
});

test('설문 저장: 409 account_mismatch면 버리고 브라우저로 옮기지 않음(상태는 다시 읽음)', async () => {
  const s = memStorage();
  const f = fakeFetch((method, url, b, nth) => {
    if (method === 'GET') return nth === 1 ? profileGet('tester1', TA) : profileGet('tester2', TB);
    return [409, { error: 'account_mismatch' }];
  });
  assert.equal(await saveSurveyProfile(survey(), { storage: s, fetch: f }), 'dropped');
  assert.equal(createBrowserStore(s).readProfile(), null, '브라우저로 옮기지 않음');
  assert.equal(f.calls.filter((c) => c.method === 'GET').length, 2, '다시 읽음');
  assert.equal(f.calls.filter((c) => c.method !== 'GET').length, 1);
});

test('일반 쓰기 409 account_mismatch: 대기 중 쓰기는 버리고 다른 ticket으로도, 브라우저로도 보내지 않음', async () => {
  const s = memStorage();
  let release;
  const gate = new Promise((r) => (release = r));
  const f = fakeFetch(async (method, url, b, nth) => {
    if (method === 'GET') return nth === 1 ? profileGet('tester1', TA) : profileGet('tester2', TB);
    await gate;
    return [409, { error: 'account_mismatch' }];
  });
  const server = createServerStore({ fetch: f });
  await server.load();
  const w1 = server.putProfile(survey());
  const w2 = server.markSeen('1-1', '00000000-0000-4000-8000-0000000000c1');
  const w3 = server.addQuiz(quiz('00000000-0000-4000-8000-0000000000c2'));
  release();
  assert.equal((await w1).reason, 'account');
  assert.equal((await w2).reason, 'dropped');
  assert.equal((await w3).reason, 'dropped');
  const writes = f.calls.filter((c) => c.method !== 'GET');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.ticket, TA);
  assert.equal(server.session.loginId, 'tester2', '상태를 다시 읽음');
  assert.deepEqual(createBrowserStore(s).read(), { profile: null, progress: {}, startedAt: null, quiz: [] });
});

// ---------- 로그아웃·탈퇴 ----------
test('로그아웃·탈퇴: 200 뒤에만 지움(실패 응답이면 남김), 프로필은 남김', () => {
  for (const bad of [401, 403, 500]) {
    const { s } = seeded();
    const before = snapshotOf(s);
    assert.equal(clearAfterSignOut(bad, s), false);
    assert.deepEqual(snapshotOf(s), before);
  }
  const { s } = seeded();
  s.setItem(STORAGE_KEYS.importPending, JSON.stringify({ owner: { loginId: 'tester1', ticket: null }, epoch: null, batches: [] }));
  assert.equal(clearAfterSignOut(200, s), true);
  for (const k of [STORAGE_KEYS.progress, STORAGE_KEYS.quiz, STORAGE_KEYS.startedAt, STORAGE_KEYS.visits, STORAGE_KEYS.importPending]) {
    assert.equal(s.getItem(k), null, k);
  }
});

// ---------- 화면 파일이 정한 자리에서 부르는지 ----------
/** `marker` 뒤 블록에서 finishAuth(res.body)가 첫 await보다 먼저 나오는지 */
function callsBeforeAwait(file, marker, call) {
  const text = src(file);
  const at = text.indexOf(marker);
  assert.ok(at >= 0, `${file}: ${marker}`);
  const rest = text.slice(at + marker.length);
  const c = rest.indexOf(call);
  assert.ok(c >= 0, `${file}: ${call}`);
  // `await finishAuth(...)`는 finishAuth를 먼저 부른 뒤 기다리므로 '다른 await'로 세지 않아요.
  const firstAwait = rest.search(/\bawait\b(?!\s+finishAuth\()/);
  assert.ok(firstAwait === -1 || c < firstAwait, `${file}: ${call}가 첫 await보다 먼저`);
  return rest;
}

test('LoginForm: 200 직후 첫 await 전에 finishAuth(res.body), 기다린 뒤 safeNext로 이동', () => {
  const rest = callsBeforeAwait('app/login/LoginForm.tsx', 'if (res.status === 200) {', 'finishAuth(res.body)');
  const block = rest.slice(0, rest.indexOf('return;'));
  assert.match(block, /await finishAuth\(res\.body\);\s*window\.location\.assign\(safeNext\(next\)\);/);
});

for (const [file, status] of [
  ['app/signup/SignupForm.tsx', 201],
  ['app/recover/RecoverForm.tsx', 200],
]) {
  test(`${path.basename(file)}: ${status} 직후 finishAuth(res.body)를 뒤에서 시작, 복구 코드 단계 유지, 확인 뒤 이동`, () => {
    const rest = callsBeforeAwait(file, `if (res.status === ${status}) {`, 'importing.current = finishAuth(res.body);');
    const block = rest.slice(0, rest.indexOf('return;'));
    const nextArg = file.includes('signup') ? 'afterSignupTarget\\(next\\)' : 'next';
    assert.match(block, new RegExp(`onSuccess\\(f, res\\.body\\?\\.recoveryCode, ${nextArg}\\)`), '복구 코드 단계로 감');
    const text = src(file);
    assert.match(text, /const target = redirectTarget\(flow\);/);
    assert.match(text, /importing\.current\.then\(\(\) => window\.location\.assign\(target\)\)/, "'확인했어요' 뒤 target으로 이동");
    assert.match(text, /RecoveryCodePanel/);
  });
}

test('MeActions: 로그아웃·탈퇴 200일 때만, 이동 직전에 clearAfterSignOut', () => {
  const text = src('app/me/MeActions.tsx');
  const pat = /if \(res\.status === 200\) \{\s*clearAfterSignOut\(res\.status\);\s*window\.location\.assign\('\/'\);/g;
  assert.equal([...text.matchAll(pat)].length, 2, '로그아웃·탈퇴 두 곳');
  assert.equal([...text.matchAll(/clearAfterSignOut\(/g)].length, 2, '다른 자리에서는 부르지 않음');
});

test('StartSurvey: 완료 링크는 1-1 주소를 유지하고 누르면 saveSurveyProfile 뒤 이동', () => {
  const text = src('app/start/StartSurvey.tsx');
  assert.match(text, /saveSurveyProfile\(surveyLearnerProfile\(level, profile\.ais\)\)/);
  assert.match(text, /void saved\.then\(\(\) => window\.location\.assign\(href\)\)/, '저장 결과가 정해진 뒤 이동');
  assert.doesNotMatch(text, /waitAtMost/, '시간 제한으로 저장 전에 이동하지 않음');
  assert.match(text, /href=\{href\} onClick=\{start\}/);
});

test('layout: 페이지를 열 때 남은 이관을 다시 시도하는 ImportResume을 넣음', () => {
  assert.match(src('app/layout.tsx'), /<ImportResume \/>/);
  assert.match(src('components/ImportResume.tsx'), /resumePendingImport\(\)/);
});
