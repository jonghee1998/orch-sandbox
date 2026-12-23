// 3단계: 상단 '내 AI' 시트와 수준 바꾸기.
// - 적용 순서 순수 함수(주소의 유효한 ?level·?ai > 저장값 > 기본값, 필드별)와 주소 정리·시트 편집·포커스 가두기 계산
// - 저장소(createSettingsStore): 가짜 저장소·가짜 fetch로 읽기·저장(로그인 전 브라우저, 로그인 뒤 세션 티켓 PUT)
// - 화면 파일 소스 검사: 시트 열기·Esc·포커스 복귀·저장 뒤 주소 정리, 모바일 '바꾸기' 노출
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  addDraftAi,
  addableAis,
  draftFrom,
  draftToProfile,
  hasSettingsQuery,
  removeDraftAi,
  resolveLearnerSettings,
  setDraftLevel,
  setDraftPlan,
  trapFocusIndex,
  withoutSettingsQuery,
} from '../lib/learner-settings.ts';
import { createSettingsStore, INITIAL_SETTINGS } from '../lib/learner-settings-store.ts';
import { STORAGE_KEYS } from '../lib/learner-store.ts';
import { withQuery } from '../lib/lesson-page.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PROVIDERS = JSON.parse(src('content/providers.json'));

const T = (d) => new Date(Date.UTC(2026, 0, d)).toISOString();
const saved = (level = 'intermediate', ais = [{ ai: 'claude', plan: 'pro' }]) => ({ level, ais, updatedAt: T(2) });

// ---------- 적용 순서 ----------
test('적용 순서: 쿼리가 둘 다 유효하면 쿼리가 저장값보다 먼저', () => {
  const r = resolveLearnerSettings({ level: 'advanced', ai: 'chatgpt:free' }, saved(), PROVIDERS);
  assert.equal(r.level, 'advanced');
  assert.deepEqual(r.profile, { ais: [{ ai: 'chatgpt', plan: 'free' }] });
  assert.deepEqual(r.from, { level: 'query', ai: 'query' });
});

test('적용 순서: 쿼리가 없으면 저장값', () => {
  const r = resolveLearnerSettings({ level: null, ai: null }, saved(), PROVIDERS);
  assert.equal(r.level, 'intermediate');
  assert.deepEqual(r.profile, { ais: [{ ai: 'claude', plan: 'pro' }] });
  assert.deepEqual(r.from, { level: 'saved', ai: 'saved' });
  // 쿼리 객체에 키가 없어도 같아요
  assert.deepEqual(resolveLearnerSettings({}, saved(), PROVIDERS).from, { level: 'saved', ai: 'saved' });
});

test('적용 순서: 무효한 쿼리는 무시하고 저장값(필드별)', () => {
  for (const q of [
    { level: 'expert', ai: 'chatgpt:ultra' },
    { level: '', ai: '' },
    { level: 'BEGINNER', ai: 'none,claude:free' },
    { level: 'beginner0 ', ai: 'chatgpt:free:x' },
  ]) {
    const r = resolveLearnerSettings(q, saved(), PROVIDERS);
    assert.deepEqual(r.from, { level: 'saved', ai: 'saved' }, JSON.stringify(q));
    assert.equal(r.level, 'intermediate');
  }
  // 한 필드만 유효하면 그 필드만 쿼리
  const mixed = resolveLearnerSettings({ level: 'beginner', ai: 'nope' }, saved(), PROVIDERS);
  assert.equal(mixed.level, 'beginner');
  assert.deepEqual(mixed.profile, { ais: [{ ai: 'claude', plan: 'pro' }] });
  assert.deepEqual(mixed.from, { level: 'query', ai: 'saved' });
  const mixed2 = resolveLearnerSettings({ level: 'zzz', ai: 'none' }, saved(), PROVIDERS);
  assert.equal(mixed2.level, 'intermediate');
  assert.deepEqual(mixed2.profile, { ais: [{ ai: 'none' }] });
  assert.deepEqual(mixed2.from, { level: 'saved', ai: 'query' });
});

test('적용 순서: 저장값이 없으면 기본값(beginner0·AI 미선택), 쿼리는 그대로 먼저', () => {
  const none = resolveLearnerSettings({ level: null, ai: null }, null, PROVIDERS);
  assert.equal(none.level, 'beginner0');
  assert.equal(none.profile, null);
  assert.deepEqual(none.from, { level: 'default', ai: 'default' });
  const invalid = resolveLearnerSettings({ level: 'x', ai: 'y' }, null, PROVIDERS);
  assert.deepEqual(invalid.from, { level: 'default', ai: 'default' });
  const q = resolveLearnerSettings({ level: 'beginner', ai: 'gemini:free' }, null, PROVIDERS);
  assert.deepEqual(q.from, { level: 'query', ai: 'query' });
});

test('적용 순서: 저장값의 AI 구성이 지금 요금제 목록에 맞지 않으면 그 필드만 기본값', () => {
  const r = resolveLearnerSettings({}, saved('advanced', [{ ai: 'chatgpt', plan: 'gone-plan' }]), PROVIDERS);
  assert.equal(r.level, 'advanced');
  assert.equal(r.profile, null);
  assert.deepEqual(r.from, { level: 'saved', ai: 'default' });
});

// ---------- 주소 정리(저장 뒤 router.replace) ----------
test('withoutSettingsQuery: level·ai만 지우고 다른 쿼리는 남김 → 다음 레슨 링크에 옛 쿼리 없음', () => {
  assert.equal(withoutSettingsQuery('?level=advanced&ai=claude%3Apro'), '');
  assert.equal(withoutSettingsQuery('?level=advanced&x=1&ai=none'), '?x=1');
  assert.equal(withoutSettingsQuery(''), '');
  assert.equal(withoutSettingsQuery(null), '');
  assert.ok(hasSettingsQuery('?level=zzz'));
  assert.ok(hasSettingsQuery('?ai='));
  assert.ok(!hasSettingsQuery('?x=1'));
  // KeepQueryLink는 지금 주소의 level·ai만 붙여요: 정리한 주소에서는 아무것도 붙지 않아요.
  const cleaned = withoutSettingsQuery('?level=advanced&ai=claude:pro');
  assert.equal(withQuery('/learn/1-4', cleaned), '/learn/1-4');
  assert.equal(withQuery('/learn/1-4', '?level=advanced&ai=claude:pro'), '/learn/1-4?level=advanced&ai=claude%3Apro');
});

// ---------- 시트 편집 ----------
test('시트 편집: 지금 값으로 채우고, AI 더하기·빼기·요금제·수준을 바꿔 저장할 프로필을 만듦', () => {
  let d = draftFrom({ level: 'beginner', profile: { ais: [{ ai: 'chatgpt', plan: 'free' }, { ai: 'claude', plan: 'pro' }] } });
  assert.deepEqual(d, { level: 'beginner', ais: ['chatgpt', 'claude'], plans: { chatgpt: 'free', claude: 'pro' } });
  assert.deepEqual(addableAis(d), ['gemini', 'none']);
  d = addDraftAi(d, 'gemini');
  assert.deepEqual(d.ais, ['chatgpt', 'claude', 'gemini']);
  assert.deepEqual(draftToProfile(d, PROVIDERS), { ok: false, problem: 'no-plan' });
  d = setDraftPlan(d, 'gemini', 'free');
  d = removeDraftAi(d, 'chatgpt');
  assert.equal(d.plans.chatgpt, undefined, '뺀 AI의 요금제도 잊어요');
  d = setDraftLevel(d, 'advanced');
  const r = draftToProfile(d, PROVIDERS, T(5));
  assert.deepEqual(r, {
    ok: true,
    profile: { level: 'advanced', ais: [{ ai: 'claude', plan: 'pro' }, { ai: 'gemini', plan: 'free' }], updatedAt: T(5) },
  });
});

test("시트 편집: '안 써봄'은 단독(더하면 다른 AI가 빠지고, 다른 AI를 더하면 안 써봄이 빠짐)", () => {
  let d = draftFrom({ level: 'beginner0', profile: { ais: [{ ai: 'claude', plan: 'free' }] } });
  d = addDraftAi(d, 'none');
  assert.deepEqual(d.ais, ['none']);
  assert.deepEqual(draftToProfile(d, PROVIDERS, T(1)), { ok: true, profile: { level: 'beginner0', ais: [{ ai: 'none' }], updatedAt: T(1) } });
  d = addDraftAi(d, 'gemini');
  assert.deepEqual(d.ais, ['gemini']);
  d = removeDraftAi(d, 'gemini');
  assert.deepEqual(draftToProfile(d, PROVIDERS), { ok: false, problem: 'no-ai' });
  // 기본값(AI 미선택)에서 시작하면 빈 칸
  assert.deepEqual(draftFrom({ level: 'beginner0', profile: null }), { level: 'beginner0', ais: [], plans: {} });
});

// ---------- 포커스 가두기 ----------
test('포커스 가두기: 끝에서 Tab → 처음, 처음에서 Shift+Tab → 끝, 가운데는 브라우저 기본', () => {
  assert.equal(trapFocusIndex(5, 4, false), 0);
  assert.equal(trapFocusIndex(5, 0, true), 4);
  assert.equal(trapFocusIndex(5, 2, false), null);
  assert.equal(trapFocusIndex(5, 2, true), null);
  assert.equal(trapFocusIndex(5, -1, false), 0, '포커스가 밖(제목 등)에 있으면 Tab은 처음');
  assert.equal(trapFocusIndex(5, -1, true), 4);
  assert.equal(trapFocusIndex(1, 0, false), 0);
  assert.equal(trapFocusIndex(0, -1, false), null);
});

// ---------- 저장소 ----------
function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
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
    calls.push({ url, method: init.method ?? 'GET', body });
    const [status, out] = await route(init.method ?? 'GET', url, body);
    return jsonRes(status, out);
  };
  fn.calls = calls;
  return fn;
}
const TICKET = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const loggedIn = (profile = null, ticket = TICKET) => (method, url, body) => {
  if (url === '/api/auth/me') return [200, { user: { loginId: 'tester1', displayName: '테스트' } }];
  if (url === '/api/me/profile' && method === 'GET') return [200, { profile, progressEpoch: 0, startedAt: null, loginId: 'tester1', sessionTicket: ticket }];
  if (url === '/api/me/profile' && method === 'PUT') {
    if (body.ticket !== ticket) return [409, { error: 'account_mismatch' }];
    return [200, { profile: body.profile, applied: true }];
  }
  return [404, {}];
};
const loggedOut = (method, url) => {
  if (url === '/api/auth/me') return [200, { user: null }];
  if (url === '/api/me/profile') return [401, { error: '로그인이 필요해요.' }];
  return [404, {}];
};

test('저장소: 처음 값은 브라우저 ait:profile, 서버 스냅샷은 늘 빈 값', () => {
  const s = memStorage({ [STORAGE_KEYS.profile]: JSON.stringify(saved('beginner')) });
  const store = createSettingsStore({ storage: s, fetch: fakeFetch(loggedOut) });
  assert.equal(store.getSnapshot().saved?.level, 'beginner');
  assert.equal(store.getSnapshot().status, 'idle');
  assert.deepEqual(store.getServerSnapshot(), INITIAL_SETTINGS);
  // 저장이 막힌 브라우저(null)도 화면은 동작
  const blocked = createSettingsStore({ storage: null, fetch: fakeFetch(loggedOut) });
  assert.equal(blocked.getSnapshot().saved, null);
});

test('저장소: 로그인 전이면 /api/auth/me만 부르고(/api/me 401 없음) 브라우저 저장값', async () => {
  const s = memStorage({ [STORAGE_KEYS.profile]: JSON.stringify(saved('advanced')) });
  const f = fakeFetch(loggedOut);
  const store = createSettingsStore({ storage: s, fetch: f });
  let notified = 0;
  store.subscribe(() => notified++);
  const [a, b] = await Promise.all([store.load(), store.load()]);
  assert.equal(a, b);
  assert.deepEqual(f.calls.map((c) => c.url), ['/api/auth/me'], '두 번 불러도 요청은 한 번');
  assert.equal(a.status, 'ready');
  assert.equal(a.loggedIn, false);
  assert.equal(a.saved?.level, 'advanced');
  assert.ok(notified >= 1);
});

test('저장소: 로그인했으면 계정 profile이 저장값(비었으면 브라우저 값)', async () => {
  const s = memStorage({ [STORAGE_KEYS.profile]: JSON.stringify(saved('beginner')) });
  const store = createSettingsStore({ storage: s, fetch: fakeFetch(loggedIn(saved('advanced', [{ ai: 'gemini', plan: 'free' }]))) });
  const snap = await store.load();
  assert.equal(snap.loggedIn, true);
  assert.equal(snap.saved?.level, 'advanced');
  const empty = createSettingsStore({ storage: s, fetch: fakeFetch(loggedIn(null)) });
  assert.equal((await empty.load()).saved?.level, 'beginner');
  // 연결 실패면 브라우저 값으로
  const down = createSettingsStore({ storage: s, fetch: async () => { throw new Error('offline'); } });
  const d = await down.load();
  assert.equal(d.status, 'ready');
  assert.equal(d.loggedIn, null);
  assert.equal(d.saved?.level, 'beginner');
});

test('저장소 저장: 로그인 전이면 브라우저(ait:profile)에 쓰고 바로 저장값이 바뀜', async () => {
  const s = memStorage();
  const f = fakeFetch(loggedOut);
  const store = createSettingsStore({ storage: s, fetch: f });
  const p = saved('beginner', [{ ai: 'none' }]);
  assert.equal(await store.save(p), 'browser');
  assert.deepEqual(s.get(STORAGE_KEYS.profile), p);
  assert.deepEqual(store.getSnapshot().saved, p);
  assert.equal(f.calls.filter((c) => c.method === 'PUT').length, 0);
});

test('저장소 저장: 로그인 상태면 세션 티켓을 붙여 PUT /api/me/profile, 브라우저에는 쓰지 않음', async () => {
  const s = memStorage();
  const f = fakeFetch(loggedIn());
  const store = createSettingsStore({ storage: s, fetch: f });
  await store.load();
  const p = saved('advanced', [{ ai: 'claude', plan: 'pro' }]);
  assert.equal(await store.save(p), 'server');
  const put = f.calls.find((c) => c.method === 'PUT');
  assert.equal(put.url, '/api/me/profile');
  assert.equal(put.body.ticket, TICKET);
  assert.deepEqual(put.body.profile, p);
  assert.equal(s.getItem(STORAGE_KEYS.profile), null);
  assert.deepEqual(store.getSnapshot().saved, p);
  assert.equal(store.getSnapshot().loggedIn, true);
});

test('저장소 저장: 409 account_mismatch면 버리고(브라우저에도 안 씀) 다시 읽음', async () => {
  const s = memStorage();
  let ticketNow = TICKET;
  const f = fakeFetch((method, url, body) => {
    if (url === '/api/me/profile' && method === 'GET') {
      const t = ticketNow;
      ticketNow = OTHER; // GET 다음에 다른 계정으로 바뀜
      return [200, { profile: null, progressEpoch: 0, startedAt: null, loginId: 'tester1', sessionTicket: t }];
    }
    if (url === '/api/me/profile' && method === 'PUT') return body.ticket === ticketNow ? [200, { profile: body.profile }] : [409, { error: 'account_mismatch' }];
    if (url === '/api/auth/me') return [200, { user: { loginId: 'tester2', displayName: '둘' } }];
    return [404, {}];
  });
  const store = createSettingsStore({ storage: s, fetch: f });
  const before = store.getSnapshot().saved;
  assert.equal(await store.save(saved('advanced')), 'dropped');
  assert.equal(s.getItem(STORAGE_KEYS.profile), null);
  assert.equal(store.getSnapshot().saved, before);
});

test('저장소 저장: 서버 오류면 failed, 저장값 그대로', async () => {
  const s = memStorage();
  const f = fakeFetch((method, url) => {
    if (url === '/api/me/profile' && method === 'GET') return [200, { profile: null, progressEpoch: 0, startedAt: null, loginId: 'tester1', sessionTicket: TICKET }];
    return [500, { error: 'x' }];
  });
  const store = createSettingsStore({ storage: s, fetch: f });
  assert.equal(await store.save(saved()), 'failed');
  assert.equal(store.getSnapshot().saved, null);
  assert.equal(s.getItem(STORAGE_KEYS.profile), null);
});

test('저장소: 저장 전에 시작한 느린 읽기가 성공한 저장을 옛 값으로 되돌리지 않음', async () => {
  const s = memStorage();
  const account = saved('beginner', [{ ai: 'claude', plan: 'free' }]);
  let releaseFirst;
  const firstGetHeld = new Promise((r) => (releaseFirst = r));
  let gets = 0;
  const base = loggedIn(account);
  const f = fakeFetch(async (method, url, body) => {
    if (url === '/api/me/profile' && method === 'GET' && gets++ === 0) {
      await firstGetHeld; // 첫 읽기(load)의 GET만 붙잡아 둬요
      return [200, { profile: account, progressEpoch: 0, startedAt: null, loginId: 'tester1', sessionTicket: TICKET }];
    }
    return base(method, url, body);
  });
  const store = createSettingsStore({ storage: s, fetch: f });
  const loading = store.load();
  // load가 /api/auth/me를 지나 GET에서 멈출 때까지 기다려요
  while (gets === 0) await new Promise((r) => setTimeout(r, 0));
  const next = saved('advanced', [{ ai: 'claude', plan: 'pro' }]);
  assert.equal(await store.save(next), 'server');
  assert.deepEqual(store.getSnapshot().saved, next);
  releaseFirst();
  await loading;
  assert.deepEqual(store.getSnapshot().saved, next, '늦게 온 옛 GET 결과는 버림');
  assert.equal(store.getSnapshot().status, 'ready');
  // 저장 뒤 새로 읽으면 다시 서버 값을 따라요
  const again = await store.load();
  assert.equal(again.status, 'ready');
});

// ---------- 화면 파일 소스 검사 ----------
const SHEET = src('components/AiSheet.tsx');
const CONTROL = src('components/AiSheetHost.tsx');
const CSS = src('app/globals.css');

test('시트: 대화상자 역할·제목 연결, 열면 제목으로 포커스, Esc로 닫고 Tab은 시트 안에서 돔', () => {
  assert.match(SHEET, /role="dialog"/);
  assert.match(SHEET, /aria-modal="true"/);
  assert.match(SHEET, /aria-labelledby="aisheet-title"/);
  assert.match(SHEET, /titleRef\.current\?\.focus\(\)/);
  assert.match(SHEET, /e\.key === 'Escape'[\s\S]*?onClose\(\)/);
  assert.match(SHEET, /trapFocusIndex\(list\.length, at, e\.shiftKey\)/);
  assert.match(SHEET, /className="aisheet-scrim"[^>]*onClick=\{onClose\}/);
  // 저장은 store.save(로그인 상태면 세션 티켓 PUT)로, 성공('server'·'browser')일 때만 닫힘
  assert.match(SHEET, /const result = await save\(r\.profile\)/);
  assert.match(SHEET, /if \(result === 'server' \|\| result === 'browser'\) onSaved\(result\)/);
});

test('시트: 저장값 읽기가 끝나기 전에는 편집 칸을 만들지 않고(저장 버튼 꺼짐), 끝나면 그 값으로 채움', () => {
  assert.match(SHEET, /useState<SheetDraft \| null>\(\(\) => \(ready \? draftFrom\(settings\) : null\)\)/);
  assert.match(SHEET, /if \(ready && draft === null\) setDraft\(draftFrom\(settings\)\)/);
  assert.match(SHEET, /if \(saving \|\| !draft\) return;/);
  assert.match(SHEET, /disabled=\{draft === null\}/);
  assert.match(SHEET, /\{t\.loading\}/);
  assert.match(CONTROL, /ready=\{settings\.snapshot\.status === 'ready'\}/);
});

test('내 AI 시트 호스트: 진입점 버튼이 같은 저장소로 열고, body에 그리며, 저장 뒤 주소의 level·ai를 router.replace로 지움', () => {
  assert.match(CONTROL, /useSyncExternalStore\(store\.subscribe, store\.getSnapshot/);
  assert.match(CONTROL, /snap\.open\s*\?\s*createPortal\(/);
  assert.match(CONTROL, /save=\{settings\.store\.save\}/);
  assert.match(CONTROL, /if \(hasSettingsQuery\(search\)\) \{\s*router\.replace\(`\$\{pathname\}\$\{withoutSettingsQuery\(search\)\}/);
});

test('시트 자리: 데스크톱 오른쪽 440px, 모바일 아래에서 올라옴', () => {
  assert.match(CSS, /\.aisheet \{[^}]*right: 0;[^}]*width: 440px;/);
  assert.match(CSS, /@media \(max-width: 1023px\) \{\s*\.aisheet \{[^}]*top: auto;[^}]*border-radius: 16px 16px 0 0;/);
});
