// 계정 API 정적 검사와 DB 없이 도는 관문 검사(npm test).
// - app/api/auth/**·lib/auth/**는 next/headers·next/server·'@/' 별칭·JSX를 쓰지 않고, 상대 import는 '.ts'로 끝난다.
// - 같은 출처가 아니면 403, JSON이 아니면 415 — DB에 닿기 전에 거부한다(DATABASE_URL 없이 확인).
// - 쿠키 없는 GET /api/auth/me는 DB 없이 200 { user: null }. 모든 응답에 Cache-Control: no-store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p.split(path.sep).join('/'));
  }
  return out;
}

const API_FILES = walk('app/api/auth');
const LIB_FILES = walk('lib/auth');
const IMPORT_SPEC = /(?:from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;

test('계정 API 경로가 모두 있다', () => {
  for (const r of ['signup', 'login', 'logout', 'recover', 'me']) {
    assert.ok(API_FILES.includes(`app/api/auth/${r}/route.ts`), `${r}/route.ts가 있어야 함`);
  }
});

test('app/api/auth/**·lib/auth/**는 next/headers·next/server·@/ 별칭을 import하지 않고 상대 import는 .ts', () => {
  const files = [...API_FILES, ...LIB_FILES];
  assert.ok(files.length >= 7, '검사 대상이 있어야 함');
  const bad = [];
  for (const f of files) {
    assert.ok(f.endsWith('.ts') && !f.endsWith('.tsx'), `JSX 파일 금지: ${f}`);
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(IMPORT_SPEC)) {
      const spec = m[1];
      if (spec === 'next/headers' || spec.startsWith('next/headers/')) bad.push(`${f}: next/headers`);
      else if (spec.startsWith('next/')) bad.push(`${f}: ${spec}`);
      else if (spec.startsWith('@/')) bad.push(`${f}: 별칭 ${spec}`);
      else if (spec.startsWith('.') && !spec.endsWith('.ts')) bad.push(`${f}: .ts 없음 ${spec}`);
    }
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    if (/cookies\s*\(\s*\)|NextResponse/.test(code)) bad.push(`${f}: cookies()/NextResponse`);
  }
  assert.deepEqual(bad, []);
});

test('판정 정규식이 next/headers import를 잡는다', () => {
  const hits = (s) => [...s.matchAll(IMPORT_SPEC)].map((m) => m[1]);
  assert.deepEqual(hits("import { cookies } from 'next/headers';"), ['next/headers']);
  assert.deepEqual(hits('const h = await import("next/headers")'), ['next/headers']);
});

// ---------- DB 없이 도는 관문 ----------
let saved;
before(() => {
  saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL; // DB에 닿으면 500이 나서 바로 드러난다
});
after(() => {
  if (saved !== undefined) process.env.DATABASE_URL = saved;
});

const BASE = 'http://localhost:3000';
const routes = async () => ({
  signup: await import('../app/api/auth/signup/route.ts'),
  login: await import('../app/api/auth/login/route.ts'),
  logout: await import('../app/api/auth/logout/route.ts'),
  recover: await import('../app/api/auth/recover/route.ts'),
  me: await import('../app/api/auth/me/route.ts'),
});
const req = (p, method, headers = {}, body = '{}') =>
  new Request(`${BASE}/api/auth/${p}`, { method, headers, body: method === 'GET' ? undefined : body });

test('다른 Origin의 POST·PATCH·DELETE는 DB 전에 403 + no-store', async () => {
  const r = await routes();
  const cases = [
    [r.signup.POST, 'signup', 'POST'],
    [r.login.POST, 'login', 'POST'],
    [r.logout.POST, 'logout', 'POST'],
    [r.recover.POST, 'recover', 'POST'],
    [r.me.PATCH, 'me', 'PATCH'],
    [r.me.DELETE, 'me', 'DELETE'],
  ];
  for (const [fn, p, method] of cases) {
    const res = await fn(req(p, method, { origin: 'https://evil.example', 'content-type': 'application/json' }));
    assert.equal(res.status, 403, `${method} ${p}`);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    // Origin도 Sec-Fetch-Site도 없으면 403
    const bare = await fn(req(p, method, { 'content-type': 'application/json' }));
    assert.equal(bare.status, 403, `${method} ${p} (출처 헤더 없음)`);
    // Sec-Fetch-Site가 same-origin이 아니면 403
    const site = await fn(req(p, method, { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }));
    assert.equal(site.status, 403, `${method} ${p} (cross-site)`);
  }
});

test('같은 출처라도 JSON이 아닌 본문은 415, 깨진 JSON은 400(모두 DB 전)', async () => {
  const r = await routes();
  for (const headers of [{ origin: BASE }, { 'sec-fetch-site': 'same-origin' }]) {
    const res = await r.signup.POST(req('signup', 'POST', { ...headers, 'content-type': 'text/plain' }, 'a=b'));
    assert.equal(res.status, 415);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const form = await r.me.DELETE(
      req('me', 'DELETE', { ...headers, 'content-type': 'application/x-www-form-urlencoded' }, 'password=x'),
    );
    assert.equal(form.status, 415);
  }
  const broken = await r.login.POST(req('login', 'POST', { origin: BASE, 'content-type': 'application/json' }, '{'));
  assert.equal(broken.status, 400);
  const arr = await r.login.POST(req('login', 'POST', { origin: BASE, 'content-type': 'application/json' }, '[]'));
  assert.equal(arr.status, 400);
});

test('잘못된 입력은 시도 제한·DB 전에 400(129자 비밀번호 포함)', async () => {
  const r = await routes();
  const post = (fn, p, body) =>
    fn(req(p, 'POST', { origin: BASE, 'content-type': 'application/json; charset=utf-8' }, JSON.stringify(body)));
  const ok = { displayName: '테스트', loginId: 'tgate1234', password: 'longenough1', agreeTerms: true };
  for (const body of [
    { ...ok, displayName: '' },
    { ...ok, loginId: 'ab' },
    { ...ok, loginId: 'admin' },
    { ...ok, password: 'short' },
    { ...ok, password: 'x'.repeat(129) },
    { ...ok, agreeTerms: false },
    { ...ok, agreeTerms: 'true' },
  ]) {
    const res = await post(r.signup.POST, 'signup', body);
    assert.equal(res.status, 400, JSON.stringify({ ...body, password: body.password.length }));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const text = await res.text();
    assert.ok(!text.includes(body.password), '응답에 비밀번호 없음');
  }
  assert.equal((await post(r.login.POST, 'login', { loginId: 'tgate1234', password: 'x'.repeat(129) })).status, 400);
  assert.equal((await post(r.login.POST, 'login', { loginId: '', password: 'longenough1' })).status, 400);
  assert.equal(
    (await post(r.recover.POST, 'recover', { loginId: 'tgate1234', recoveryCode: 'AAAA', newPassword: 'x'.repeat(129) })).status,
    400,
  );
});

test('쿠키 없는 GET me·logout은 DB 없이 200, no-store', async () => {
  const r = await routes();
  const res = await r.me.GET(req('me', 'GET'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { user: null });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const bad = await r.me.GET(req('me', 'GET', { cookie: 'sid=not-a-token' }));
  assert.deepEqual(await bad.json(), { user: null });
  const out = await r.logout.POST(req('logout', 'POST', { origin: BASE, 'content-type': 'application/json' }));
  assert.equal(out.status, 200);
  assert.match(out.headers.get('set-cookie'), /^sid=;.*Max-Age=0/);
  assert.equal(out.headers.get('cache-control'), 'no-store');
});

test('예상 못 한 오류도 500 + no-store, 로그에는 오류 이름만', async () => {
  const r = await routes();
  const logs = [];
  const orig = console.error;
  console.error = (...a) => logs.push(a.join(' '));
  try {
    // 형식이 맞는 쿠키면 DB를 찾는데, DATABASE_URL이 없어 실패한다
    const res = await r.me.GET(req('me', 'GET', { cookie: `sid=${'a'.repeat(43)}` }));
    assert.equal(res.status, 500);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  } finally {
    console.error = orig;
  }
  assert.ok(logs.length >= 1);
  for (const l of logs) assert.ok(!l.includes('a'.repeat(43)), '토큰을 로그에 남기지 않음');
});
