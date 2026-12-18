import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ENTRY_GATE_ATTR,
  ENTRY_PASS_KEY,
  GATE_EXACT,
  GATE_PREFIXES,
  clearEntryPass,
  entryGateScript,
  gateDecision,
  isGatedPath,
  isMemberResult,
  readEntryPass,
  readMe,
  shouldGate,
  writeEntryPass,
} from '../lib/entry-gate.ts';
import { clearAfterSignOut } from '../lib/learner-actions.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  };
}
const throwing = {
  getItem() {
    throw new Error('막힘');
  },
  setItem() {
    throw new Error('막힘');
  },
  removeItem() {
    throw new Error('막힘');
  },
};

const GATED = ['/', '/learn/x', '/learn/1-3', '/glossary', '/progress', '/me', '/start', '/about'];
const NEVER = ['/login', '/signup', '/recover', '/terms', '/privacy', '/admin', '/admin/feedback', '/api/auth/me', '/api/x', '/learn', '/nope', '/learnx', ''];

test('shouldGate: 대상 경로에서 비로그인·기억 없음일 때만 true', () => {
  for (const p of GATED) {
    assert.equal(shouldGate(p, { loggedIn: false, passed: false }), true, p);
    assert.equal(shouldGate(p, { loggedIn: false, passed: true }), false, `${p} 기억 있음`);
    assert.equal(shouldGate(p, { loggedIn: true, passed: false }), false, `${p} 로그인`);
    assert.equal(shouldGate(p, { loggedIn: true, passed: true }), false, `${p} 둘 다`);
  }
  for (const p of NEVER) {
    assert.equal(shouldGate(p, { loggedIn: false, passed: false }), false, p);
    assert.equal(isGatedPath(p), false, p);
  }
});

test('read/write/clearEntryPass: guest·member만 기억, 접근 실패·모르는 값은 null', () => {
  const s = memStorage();
  assert.equal(readEntryPass(s), null);
  assert.equal(writeEntryPass(s, 'guest'), true);
  assert.equal(s.m.get(ENTRY_PASS_KEY), 'guest');
  assert.equal(readEntryPass(s), 'guest');
  writeEntryPass(s, 'member');
  assert.equal(readEntryPass(s), 'member');
  clearEntryPass(s);
  assert.equal(readEntryPass(s), null);
  assert.equal(readEntryPass(memStorage({ [ENTRY_PASS_KEY]: 'admin' })), null, '모르는 값');
  assert.equal(readEntryPass(memStorage({ [ENTRY_PASS_KEY]: '' })), null);
  assert.equal(readEntryPass(throwing), null, '접근 시 throw');
  assert.equal(writeEntryPass(throwing, 'guest'), false);
  assert.doesNotThrow(() => clearEntryPass(throwing));
  assert.equal(readEntryPass(null), null);
  assert.equal(writeEntryPass(null, 'guest'), false);
  // node에는 sessionStorage가 없어요 — 기본값도 null로 읽혀요.
  assert.equal(readEntryPass(), null);
});

const res = (status, body) => ({ type: 'response', status, json: true, body });
const ctx = { pathname: '/', passed: false };

test('gateDecision: 200 {user:null}만 gate, 나머지는 fail-open pass', () => {
  assert.equal(gateDecision(res(200, { user: null }), ctx), 'gate');
  assert.equal(gateDecision(res(200, { user: null }), { pathname: '/learn/x', passed: false }), 'gate');
  assert.equal(gateDecision(res(200, { user: null }), { pathname: '/login', passed: false }), 'pass', '대상 아님');
  assert.equal(gateDecision(res(200, { user: null }), { pathname: '/', passed: true }), 'pass', '기억 있음');
  const member = res(200, { user: { loginId: 'fakeuser', displayName: '가짜' } });
  assert.equal(gateDecision(member, ctx), 'pass');
  assert.equal(isMemberResult(member), true);
  for (const [name, r] of [
    ['네트워크 오류', { type: 'network' }],
    ['시간 초과', { type: 'timeout' }],
    ['500', res(500, { error: 'x' })],
    ['503', res(503, { user: null })],
    ['401', res(401, { user: null })],
    ['404', res(404, null)],
    ['깨진 JSON', { type: 'response', status: 200, json: false }],
    ['user 없음', res(200, {})],
    ['본문 null', res(200, null)],
  ]) {
    assert.equal(gateDecision(r, ctx), 'pass', name);
    assert.equal(isMemberResult(r), false, name);
  }
});

const fakeResponse = (status, text) => ({ status, json: async () => JSON.parse(text) });

test('readMe: 응답·오류·깨진 JSON·시간 초과를 결과로 바꿔요(던지지 않음)', async () => {
  let seen;
  const r1 = await readMe(async (url, init) => {
    seen = { url, init };
    return fakeResponse(200, '{"user":null}');
  });
  assert.deepEqual(r1, { type: 'response', status: 200, json: true, body: { user: null } });
  assert.equal(seen.url, '/api/auth/me');
  assert.equal(seen.init.cache, 'no-store');
  assert.equal(seen.init.credentials, 'same-origin');
  assert.deepEqual(await readMe(async () => { throw new TypeError('끊김'); }), { type: 'network' });
  assert.deepEqual(await readMe(async () => fakeResponse(500, '<html>')), { type: 'response', status: 500, json: false });
  const slow = await readMe(() => new Promise(() => {}), 20);
  assert.deepEqual(slow, { type: 'timeout' });
  assert.equal(gateDecision(slow, ctx), 'pass');
});

test('clearAfterSignOut: 200이면 첫 진입 기억을 지우고, 아니면 남겨요', () => {
  for (const bad of [401, 403, 500]) {
    const session = memStorage({ [ENTRY_PASS_KEY]: 'member' });
    assert.equal(clearAfterSignOut(bad, memStorage(), session), false);
    assert.equal(readEntryPass(session), 'member', String(bad));
  }
  const session = memStorage({ [ENTRY_PASS_KEY]: 'guest' });
  assert.equal(clearAfterSignOut(200, memStorage(), session), true);
  assert.equal(readEntryPass(session), null);
  assert.equal(clearAfterSignOut(200, memStorage(), throwing), true, 'sessionStorage가 막혀도 진행');
});

/** entryGateScript()를 가짜 document·location·sessionStorage로 실행하고 붙은 속성을 돌려줘요. */
function runScript(pathname, session) {
  const attrs = {};
  const document = { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } };
  const window = {};
  Object.defineProperty(window, 'sessionStorage', {
    get() {
      if (session === 'throw-get') throw new Error('SecurityError');
      return session;
    },
  });
  new Function('document', 'location', 'window', entryGateScript())(document, { pathname }, window);
  return attrs[ENTRY_GATE_ATTR] ?? null;
}

test('entryGateScript: shouldGate와 같은 경로에서만 pending, 예외는 삼킴', () => {
  const script = entryGateScript();
  assert.ok(script.includes(JSON.stringify(ENTRY_PASS_KEY)));
  assert.ok(script.includes(JSON.stringify(GATE_EXACT)));
  assert.ok(script.includes(JSON.stringify(GATE_PREFIXES)));
  assert.ok(!script.includes('</'), '</script>로 끊기지 않음');
  for (const p of [...GATED, ...NEVER]) {
    const want = shouldGate(p, { loggedIn: false, passed: false });
    assert.equal(runScript(p, memStorage()), want ? 'pending' : null, p);
    assert.equal(runScript(p, memStorage({ [ENTRY_PASS_KEY]: 'guest' })), null, `${p} guest`);
    assert.equal(runScript(p, memStorage({ [ENTRY_PASS_KEY]: 'member' })), null, `${p} member`);
    assert.equal(runScript(p, throwing), null, `${p} getItem throw`);
    assert.equal(runScript(p, 'throw-get'), null, `${p} sessionStorage 접근 throw`);
  }
  assert.equal(runScript('/', memStorage({ [ENTRY_PASS_KEY]: 'other' })), 'pending', '모르는 값 = 기억 없음');
});

test('layout·EntryGate·로그인 화면 연결', () => {
  const layout = readFileSync('app/layout.tsx', 'utf8');
  assert.match(layout, /<html[^>]*suppressHydrationWarning/);
  assert.match(layout, /dangerouslySetInnerHTML=\{\{ __html: entryGateScript\(\) \}\}/);
  assert.match(layout, /<EntryGate \/>/);
  const gate = readFileSync('components/EntryGate.tsx', 'utf8');
  // 대상 아님·기억 있음·판정 뒤(pass·gate 이동 직전·시간 초과)·cleanup 네 자리에서 속성을 지워요.
  assert.equal([...gate.matchAll(/release\(\);/g)].length, 4);
  assert.match(gate, /release\(\);\s*if \(decision === 'gate'\) router\.replace/);
  assert.match(gate, /return \(\) => \{\s*alive = false;\s*release\(\);/);
  const login = readFileSync('app/login/page.tsx', 'utf8');
  assert.match(login, /<SaveUnavailable guestNext=\{next\} \/>/);
  assert.match(login, /<LoginForm next=\{next\} \/>[\s\S]*?<GuestEntry next=\{next\} quiet \/>/);
  assert.match(login, /className="entry-mark"/);
  assert.match(login, /className="or-rule"/);
  assert.equal(UI_TEXT.account.loginTitle, 'AI를 제대로 쓰는 법');
  assert.ok(UI_TEXT.account.loginOr);
  assert.ok(UI_TEXT.account.guestEntry && UI_TEXT.account.guestEntryNote);
});
