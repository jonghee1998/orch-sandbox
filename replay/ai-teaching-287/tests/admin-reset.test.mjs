// 관리자 비밀번호 초기화 — DB 없이 도는 npm test.
// - ADMIN_ROUTES에 POST /api/admin/users/[id]/reset-password 항목(메서드·경로 변수·요청 형식·기대 결과)
// - app/api/admin 아래 모든 route.ts = ADMIN_ROUTES API 항목, 핸들러 순서 guardMutation → requireAdminRequest → 초기화
// - 임시 비밀번호 모양(헷갈리지 않는 32글자 16자), 비밀번호 규칙 통과
// - 핸들러: 다른 출처 403, JSON 아님 415, 관리자 아님(설정 비어 있음) 404 — 모두 DB에 닿지 않고 no-store
// - 확인 칸·결과 표시 가짜 데이터 렌더(AdminResetView), 응답 → 화면 상태(adminResetResult)
// 세션 종류별 실제 판정·롤백·동시 로그인은 tests/db/admin-reset.test.mjs(CI db 잡).
// 이 파일의 임시 비밀번호는 지어낸 표시용 값이에요(실제 계정 비밀번호 아님).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ADMIN_ROUTES, adminRouteProblems } from '../lib/admin.ts';
import { RECOVERY_ALPHABET } from '../lib/auth/recovery.ts';
import { validatePassword } from '../lib/auth/validate.ts';
import { RESET_MESSAGES, TEMP_PASSWORD_LENGTH, TEMP_PASSWORD_RE, generateTemporaryPassword, resetUserPassword } from '../lib/admin-reset.ts';
import { AdminResetView, AdminUserView, adminResetResult } from '../components/AdminView.ts';
import { summarizeProgress } from '../lib/admin-progress-calc.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import * as resetRoute from '../app/api/admin/users/[id]/reset-password/route.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (src) => src.replace(/^\s*\/\/.*$/gm, '');
const RESET_PATH = '/api/admin/users/[id]/reset-password';
const FAKE_TEMP = 'SAMPLEPWABCDEFGH'; // 지어낸 표시용 값
const t = UI_TEXT.admin.user.reset;

function routesUnder(dir, out = []) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) routesUnder(rel, out);
    else if (e.name === 'route.ts') out.push(rel);
  }
  return out;
}

async function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

function req(headers, body = '{}') {
  return new Request('http://localhost:3000/api/admin/users/7/reset-password', { method: 'POST', headers, body });
}
const ctx = (id = '7') => ({ params: Promise.resolve({ id }) });

test('ADMIN_ROUTES: POST /api/admin/users/[id]/reset-password 항목(경로 변수·요청 형식·기대 결과)', () => {
  const r = ADMIN_ROUTES.find((x) => x.method === 'POST' && x.path === RESET_PATH);
  assert.ok(r, 'ADMIN_ROUTES에 초기화 POST 항목');
  assert.deepEqual(adminRouteProblems(r), []);
  assert.equal(r.kind, 'api');
  assert.deepEqual(Object.keys(r.params), ['id']);
  assert.match(r.params.id, /가짜 대상 사용자 id/);
  assert.match(r.params.id, /가짜 일반 사용자/);
  assert.deepEqual({ ...r.request }, { origin: 'same-origin', contentType: 'application/json', body: '{}' });
  assert.equal(r.expect.status, 200);
  assert.match(r.expect.change, /세션/);
  assert.match(r.expect.change, /기존 비밀번호 로그인 불가/);
  assert.match(r.expect.change, /기록하지 않/);
});

test('app/api/admin 아래 모든 route.ts가 ADMIN_ROUTES API 항목이고, guardMutation → requireAdminRequest → 초기화 순서', () => {
  const files = routesUnder('app/api/admin');
  assert.ok(files.length >= 1);
  const apiPaths = ADMIN_ROUTES.filter((r) => r.kind === 'api').map((r) => r.path).sort();
  assert.deepEqual(files.map((f) => '/' + path.posix.dirname(f).replace(/^app\//, '')).sort(), apiPaths);

  const src = strip(read('app/api/admin/users/[id]/reset-password/route.ts'));
  assert.match(src, /export const dynamic = 'force-dynamic'/);
  const g = src.indexOf('await guardMutation(');
  const a = src.indexOf('await requireAdminRequest(');
  const w = src.indexOf('await resetUserPassword(');
  assert.ok(g > 0 && g < a && a < w, '출처·형식 → 관리자 가드 → 초기화');
  assert.doesNotMatch(src, /console\./, '로그 없음');
  assert.doesNotMatch(src, /readSession\b/);
});

test('lib/admin-reset.ts: 해시는 트랜잭션 밖, 한 트랜잭션에서 FOR UPDATE → UPDATE password_hash → 세션 삭제, 복구 코드·평문 저장 없음', () => {
  const src = strip(read('lib/admin-reset.ts'));
  const fn = src.slice(src.indexOf('export async function resetUserPassword'));
  const hash = fn.indexOf('await hashSecret(');
  const tx = fn.indexOf('await transaction(');
  assert.ok(hash > 0 && hash < tx, 'hashSecret이 트랜잭션보다 먼저');
  const body = fn.slice(tx);
  const lock = body.indexOf('FOR UPDATE');
  const upd = body.indexOf('UPDATE users SET password_hash');
  const del = body.indexOf('destroy(');
  assert.ok(lock > 0 && lock < upd && upd < del, '잠금 → 갱신 → 세션 삭제');
  assert.doesNotMatch(src, /recovery_hash/, '복구 코드는 건드리지 않음');
  assert.doesNotMatch(src, /console\./, '로그 없음');
  assert.match(src, /\[targetId, passwordHash\]/, 'DB에는 해시만');
});

test('임시 비밀번호: 헷갈리지 않는 32글자로 16자, 비밀번호 규칙 통과, 매번 다름', () => {
  assert.equal(TEMP_PASSWORD_LENGTH, 16);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const pw = generateTemporaryPassword();
    assert.ok(TEMP_PASSWORD_RE.test(pw));
    assert.equal(pw.length, 16);
    for (const ch of pw) assert.ok(RECOVERY_ALPHABET.includes(ch));
    assert.doesNotMatch(pw, /[01OI]/);
    assert.equal(validatePassword(pw).ok, true);
    seen.add(pw);
  }
  assert.equal(seen.size, 200);
});

test('resetUserPassword: 틀린 id 모양은 DB에 닿지 않고 not_found', async () => {
  await withEnv({ DATABASE_URL: undefined }, async () => {
    for (const id of ['', '0', 'abc', '1;DROP', '-1', '1'.repeat(30), undefined]) {
      assert.deepEqual(await resetUserPassword(id), { ok: false, reason: 'not_found' });
    }
  });
});

test('핸들러: 다른 출처 403·Origin 없음 403·JSON 아님 415·관리자 아님 404 — DB 없이, no-store, 평문 없음', async () => {
  await withEnv({ DATABASE_URL: undefined, ADMIN_LOGIN_IDS: undefined }, async () => {
    const cases = [
      [{ origin: 'https://evil.example', 'content-type': 'application/json' }, 403],
      [{ 'content-type': 'application/json' }, 403],
      [{ origin: 'http://localhost:3000', 'content-type': 'text/plain' }, 415],
      [{ origin: 'http://localhost:3000', 'content-type': 'application/json' }, 404],
      [{ origin: 'http://localhost:3000', 'content-type': 'application/json', cookie: 'sid=' + 'a'.repeat(43) }, 404],
    ];
    for (const [headers, status] of cases) {
      const res = await resetRoute.POST(req(headers), ctx());
      assert.equal(res.status, status, JSON.stringify(headers));
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await res.json();
      assert.equal(body.temporaryPassword, undefined);
    }
    // 본문이 JSON 객체가 아니면 400
    const bad = await resetRoute.POST(req({ origin: 'http://localhost:3000', 'content-type': 'application/json' }, '[]'), ctx());
    assert.equal(bad.status, 400);
  });
});

test('adminResetResult: 200 → 임시 비밀번호, 403 → 서버 문구, 404 → 찾을 수 없음, 4xx → 그대로라는 안내, 연결 실패·5xx → 결과 모름 안내', () => {
  assert.deepEqual(adminResetResult(200, { temporaryPassword: FAKE_TEMP }), { kind: 'done', temporaryPassword: FAKE_TEMP });
  assert.deepEqual(adminResetResult(403, { error: RESET_MESSAGES.adminTarget }), { kind: 'err', text: RESET_MESSAGES.adminTarget });
  assert.deepEqual(adminResetResult(404, { error: '찾을 수 없어요.' }), { kind: 'err', text: t.errNotFound });
  // 서버가 쓰기 전에 거절한 4xx만 '비밀번호는 그대로'라고 말해요.
  for (const s of [400, 403, 413, 415, 429]) assert.deepEqual(adminResetResult(s, null), { kind: 'err', text: t.errFailed });
  // 커밋됐는지 알 수 없는 경우(응답 유실·서버 오류·임시 비밀번호 없는 200)는 '그대로'라고 약속하지 않아요.
  for (const [s, b] of [[0, null], [500, null], [502, null], [200, {}]]) {
    const r = adminResetResult(s, b);
    assert.deepEqual(r, { kind: 'err', text: t.errUnknown });
    assert.doesNotMatch(r.text, /그대로예요/);
  }
  assert.match(t.errUnknown, /이미 됐을 수도/);
  assert.match(t.errUnknown, /한 번 더 초기화/);
});

const render = (props) => renderToStaticMarkup(createElement(AdminResetView, { displayName: '가짜학생', ...props }));

test('렌더: 닫힘 → 버튼만, 확인 칸 → 제목·세 가지 안내·확인/취소, 보내는 중 → 버튼 잠김', () => {
  const idle = render({ phase: 'idle' });
  assert.match(idle, /data-admin-reset="idle"/);
  assert.match(idle, new RegExp(`>${t.open}</button>`));
  assert.doesNotMatch(idle, /data-temp-password/);

  const confirm = render({ phase: 'confirm' });
  assert.match(confirm, /class="acct-reset-box"/);
  assert.ok(confirm.includes(t.confirmTitle('가짜학생')));
  for (const n of t.confirmNotes) assert.ok(confirm.includes(n), n);
  assert.ok(confirm.includes(t.confirm) && confirm.includes(t.cancel));
  assert.doesNotMatch(confirm, /disabled/);

  const busy = render({ phase: 'busy' });
  assert.ok(busy.includes(t.busy));
  assert.equal((busy.match(/disabled=""/g) ?? []).length, 2);
  assert.match(busy, /aria-busy="true"/);

  const err = render({ phase: 'confirm', message: { kind: 'err', text: RESET_MESSAGES.adminTarget } });
  assert.match(err, /role="alert"/);
  assert.ok(err.includes(RESET_MESSAGES.adminTarget));
});

test('렌더: 결과 → 임시 비밀번호 한 번 표시·다시 볼 수 없음·/me에서 바꾸기 안내·복사·닫기, 닫은 뒤엔 평문 없음', () => {
  const done = render({ phase: 'done', temporaryPassword: FAKE_TEMP });
  assert.match(done, /data-reset-phase="done"/);
  assert.equal((done.match(new RegExp(FAKE_TEMP, 'g')) ?? []).length, 1, '평문은 한 곳에만');
  assert.match(done, /translate="no"/);
  assert.ok(done.includes(t.once));
  assert.match(t.once, /다시 볼 수 없어요/);
  assert.ok(done.includes(t.handOver));
  assert.match(t.handOver, /\/me/);
  assert.ok(done.includes(t.copy) && done.includes(t.close));
  assert.ok(render({ phase: 'done', temporaryPassword: FAKE_TEMP, copy: 'copied' }).includes(t.copied));
  assert.ok(render({ phase: 'done', temporaryPassword: FAKE_TEMP, copy: 'failed' }).includes(t.copyFail));

  const closed = render({ phase: 'idle', message: { kind: 'ok', text: t.closed } });
  assert.doesNotMatch(closed, new RegExp(FAKE_TEMP));
  assert.ok(closed.includes(t.closed));
  // done인데 평문이 없으면 결과 칸을 그리지 않아요
  assert.doesNotMatch(render({ phase: 'done', temporaryPassword: null }), /data-temp-password/);
});

test('가입자 상세: reset 칸을 진도 아래에 넣고, 페이지는 AdminResetPassword를 넘긴다', () => {
  const data = {
    tab: 'users',
    viewer: { displayName: '가짜관리자', loginId: 'fakeboss01' },
    detail: { user: { id: '7', displayName: '가짜학생', loginId: 'sample07', createdAt: '2026-12-01T00:00:00Z', level: null }, progress: summarizeProgress([], []) },
  };
  const html = renderToStaticMarkup(createElement(AdminUserView, { data, reset: createElement(AdminResetView, { displayName: '가짜학생', phase: 'idle' }) }));
  assert.ok(html.indexOf('admin-lessons-h') < html.indexOf('data-admin-reset'), '레슨별 기록 아래');
  assert.doesNotMatch(renderToStaticMarkup(createElement(AdminUserView, { data })), /data-admin-reset/);

  const page = strip(read('app/admin/users/[id]/page.tsx'));
  assert.match(page, /reset=\{<AdminResetPassword userId=\{data\.detail\.user\.id\}/);
  const client = read('components/AdminResetPassword.tsx');
  assert.match(client, /^'use client';/);
  assert.match(client, /\/api\/admin\/users\/\$\{encodeURIComponent\(userId\)\}\/reset-password/);
  assert.doesNotMatch(strip(client), /localStorage|sessionStorage|console\./, '평문 저장·로그 없음');
  assert.match(client, /setTemporaryPassword\(null\)/, '닫으면 평문을 버림');
});

test('문구: 비밀번호 초기화 문구는 해요체', () => {
  const all = Object.values(t).flatMap((v) => (typeof v === 'function' ? [v('가짜학생')] : Array.isArray(v) ? v : [v]));
  for (const s of all) assert.doesNotMatch(s, /(합니다|습니다|십시오)/, s);
});
