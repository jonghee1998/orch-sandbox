// /api/me/** 관문 검사(DB 없이 도는 npm test). 실제 저장·격리·이관은 tests/db/api-me.test.mjs(CI db 잡).
// - 다른 출처 403, JSON 아님 415가 DB 전에. 쿠키 없는 요청은 DB에 닿지 않고 401. 모든 응답 no-store.
// - app/api/me/**는 next/*·'@/' 별칭을 import하지 않고 상대 import는 .ts(직접 import해 테스트할 수 있게).
// - lib/learner-store.ts(브라우저용)는 서버 전용 파일을 import하지 않음.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BASE = 'http://localhost:3000';
let saved;
before(() => {
  saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL; // DB에 닿으면 500이 나서 바로 드러난다
});
after(() => {
  if (saved !== undefined) process.env.DATABASE_URL = saved;
});

const routes = async () => ({
  profile: await import('../app/api/me/profile/route.ts'),
  progress: await import('../app/api/me/progress/route.ts'),
  quiz: await import('../app/api/me/quiz/route.ts'),
  importR: await import('../app/api/me/import/route.ts'),
  reset: await import('../app/api/me/progress/reset/route.ts'),
});
const req = (p, method, headers = {}, body = '{}') =>
  new Request(`${BASE}/api/me/${p}`, { method, headers, body: method === 'GET' ? undefined : body });

test('app/api/me/**는 next/*·@/ 별칭을 쓰지 않고 상대 import는 .ts', () => {
  const files = ['profile', 'progress', 'quiz', 'import', 'progress/reset'].map((r) => `app/api/me/${r}/route.ts`);
  for (const f of [...files, 'lib/learner-db.ts', 'lib/learner-validate.ts', 'lib/lesson-catalog.ts', 'lib/auth/ticket.ts']) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      assert.ok(!spec.startsWith('next/') && !spec.startsWith('@/'), `${f}: ${spec}`);
      if (spec.startsWith('.')) assert.ok(spec.endsWith('.ts'), `${f}: ${spec}`);
    }
  }
});

test('lib/learner-store.ts는 서버 전용 파일을 import하지 않음', () => {
  const src = fs.readFileSync('lib/learner-store.ts', 'utf8');
  const specs = [...src.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(specs, ['./learner-validate.ts']);
  const v = fs.readFileSync('lib/learner-validate.ts', 'utf8');
  assert.deepEqual([...v.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]), ['./curriculum.ts', './providers.ts']);
});

test('쓰기: 다른 출처 403·JSON 아님 415(DB 전에), 쿠키 없음 401 — 모두 no-store', async () => {
  const r = await routes();
  const writes = [
    [r.profile.PUT, 'profile', 'PUT'],
    [r.progress.POST, 'progress', 'POST'],
    [r.quiz.POST, 'quiz', 'POST'],
    [r.importR.POST, 'import', 'POST'],
    [r.reset.POST, 'progress/reset', 'POST'],
  ];
  for (const [fn, p, m] of writes) {
    const a = await fn(req(p, m, { origin: 'https://evil.example', 'content-type': 'application/json' }));
    assert.equal(a.status, 403, `${p} 403`);
    assert.equal(a.headers.get('cache-control'), 'no-store');
    const b = await fn(req(p, m, { origin: BASE, 'content-type': 'text/plain' }));
    assert.equal(b.status, 415, `${p} 415`);
    assert.equal(b.headers.get('cache-control'), 'no-store');
    const c = await fn(req(p, m, { origin: BASE, 'content-type': 'application/json' }, '{"ticket":"x"}'));
    assert.equal(c.status, 401, `${p} 401`);
    assert.equal(c.headers.get('cache-control'), 'no-store');
  }
});

test('읽기: 쿠키 없으면 DB 없이 401 + no-store', async () => {
  const r = await routes();
  for (const [fn, p] of [[r.profile.GET, 'profile'], [r.progress.GET, 'progress'], [r.quiz.GET, 'quiz']]) {
    const res = await fn(req(p, 'GET'));
    assert.equal(res.status, 401, p);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
});

test('이관은 8 KiB가 넘는 본문을 받고(64 KiB까지) 그보다 크면 413', async () => {
  const r = await routes();
  const mid = JSON.stringify({ pad: 'x'.repeat(20 * 1024) });
  const a = await r.importR.POST(req('import', 'POST', { origin: BASE, 'content-type': 'application/json' }, mid));
  assert.equal(a.status, 401, '본문 상한은 통과하고 세션 검사에서 401');
  const big = JSON.stringify({ pad: 'x'.repeat(65 * 1024) });
  const b = await r.importR.POST(req('import', 'POST', { origin: BASE, 'content-type': 'application/json' }, big));
  assert.equal(b.status, 413);
  const c = await r.progress.POST(req('progress', 'POST', { origin: BASE, 'content-type': 'application/json' }, mid));
  assert.equal(c.status, 413, '다른 /api/me 쓰기는 기본 8 KiB');
});
