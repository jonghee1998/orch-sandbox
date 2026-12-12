// 관리자 판정·가드·경로 목록 순수 검사(DB 없이 도는 npm test).
// DB에 닿으면 DATABASE_URL이 없어 실패하므로, '쿠키 없음·설정 비어 있음은 DB에 닿지 않는다'도 함께 확인돼요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ADMIN_DENIED_EXPECT,
  ADMIN_GET_REQUEST,
  ADMIN_POST_REQUEST,
  ADMIN_ROUTES,
  adminLoginIds,
  adminRouteProblems,
  isAdminLoginId,
  isAdminSession,
  requireAdminRequest,
} from '../lib/admin.ts';
import { parseArgs, ISSUE_MESSAGES } from '../scripts/admin-account.mjs';

/** ADMIN_LOGIN_IDS를 잠깐 바꿔 fn을 돌리고 원래대로 돌린다. undefined면 지운 상태. */
async function withAdminIds(value, fn) {
  const saved = process.env.ADMIN_LOGIN_IDS;
  if (value === undefined) delete process.env.ADMIN_LOGIN_IDS;
  else process.env.ADMIN_LOGIN_IDS = value;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.ADMIN_LOGIN_IDS;
    else process.env.ADMIN_LOGIN_IDS = saved;
  }
}

test('adminLoginIds: 없음·빈 값·공백만이면 빈 집합', async () => {
  assert.equal(adminLoginIds('').size, 0);
  assert.equal(adminLoginIds('   ').size, 0);
  assert.equal(adminLoginIds(' , ,, ').size, 0);
  await withAdminIds(undefined, () => assert.equal(adminLoginIds().size, 0));
  await withAdminIds('', () => assert.equal(adminLoginIds().size, 0));
});

test('adminLoginIds: 앞뒤 공백·대문자는 정규화, 잘못된 형식은 버림', () => {
  const ids = adminLoginIds(' Fakeboss01 ,fakeboss02,  , ab, bad-id, has space, toolongtoolongtoolong1, 한글아이디, fakeboss02 ');
  assert.deepEqual([...ids].sort(), ['fakeboss01', 'fakeboss02']);
});

test('isAdminLoginId: 설정 목록 포함 여부(정규화 후), 설정이 없으면 항상 false', async () => {
  await withAdminIds('fakeboss01', () => {
    assert.equal(isAdminLoginId('fakeboss01'), true);
    assert.equal(isAdminLoginId('  FAKEBOSS01 '), true);
    assert.equal(isAdminLoginId('fakeboss02'), false);
    assert.equal(isAdminLoginId(''), false);
    assert.equal(isAdminLoginId(null), false);
    assert.equal(isAdminLoginId(42), false);
  });
  await withAdminIds(undefined, () => assert.equal(isAdminLoginId('fakeboss01'), false));
  await withAdminIds('', () => assert.equal(isAdminLoginId('fakeboss01'), false));
});

test('isAdminSession: 설정 목록 + admin_issued_at 둘 다 있어야 true', async () => {
  const base = { userId: '1', loginId: 'fakeboss01', displayName: '관리자', tokenHash: 'x', expiresAt: new Date() };
  await withAdminIds('fakeboss01', () => {
    assert.equal(isAdminSession({ ...base, adminIssuedAt: new Date() }), true);
    assert.equal(isAdminSession({ ...base, adminIssuedAt: null }), false, '발급 표시 없는 일반 계정');
    assert.equal(isAdminSession({ ...base, loginId: 'fakeuser01', adminIssuedAt: new Date() }), false, '설정에 없음');
    assert.equal(isAdminSession({ ...base, adminIssuedAt: new Date('nope') }), false);
    assert.equal(isAdminSession(null), false);
    assert.equal(isAdminSession(undefined), false);
  });
  await withAdminIds(undefined, () => assert.equal(isAdminSession({ ...base, adminIssuedAt: new Date() }), false));
});

test('requireAdminRequest: 쿠키 없음·형식 틀린 쿠키·설정 비어 있음은 DB에 닿지 않고 404(no-store)', async () => {
  const saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL; // DB에 닿으면 DatabaseConfigError로 실패한다
  try {
    const cases = [
      ['fakeboss01', undefined],
      ['fakeboss01', 'sid=short'],
      ['fakeboss01', 'other=1'],
      [undefined, `sid=${'A'.repeat(43)}`],
      ['', `sid=${'A'.repeat(43)}`],
    ];
    for (const [ids, cookie] of cases) {
      await withAdminIds(ids, async () => {
        const headers = cookie ? { cookie } : {};
        const r = await requireAdminRequest(new Request('http://localhost:3000/api/admin/x', { headers }));
        assert.ok('response' in r);
        assert.equal(r.response.status, 404);
        assert.equal(r.response.headers.get('cache-control'), 'no-store');
        const body = await r.response.json();
        assert.deepEqual(Object.keys(body), ['error']);
      });
    }
  } finally {
    if (saved !== undefined) process.env.DATABASE_URL = saved;
  }
});

test('ADMIN_ROUTES: 모든 항목에 method·path·요청 형식·기대 결과가 있고 POST는 Origin·JSON 형식', () => {
  assert.ok(Array.isArray(ADMIN_ROUTES));
  for (const r of ADMIN_ROUTES) {
    assert.deepEqual(adminRouteProblems(r), [], `${r.method} ${r.path}`);
    assert.ok(r.method && r.path && r.request && r.expect);
    if (r.method === 'POST') {
      assert.equal(r.request.origin, 'same-origin');
      assert.equal(r.request.contentType, 'application/json');
      assert.equal(r.request.body, '{}');
    }
  }
  const keys = ADMIN_ROUTES.map((r) => `${r.method} ${r.path}`);
  assert.equal(new Set(keys).size, keys.length, '같은 메서드·경로 중복 없음');
});

test('ADMIN_ROUTES 모양 검사기: 올바른 예와 빠진 예를 구분한다', () => {
  const okPost = {
    method: 'POST',
    path: '/api/admin/users/[id]/reset-password',
    kind: 'api',
    params: { id: '가짜 대상 사용자 id' },
    request: ADMIN_POST_REQUEST,
    expect: { status: 200, change: '임시 비밀번호 한 번 표시, 대상 세션 모두 삭제' },
  };
  const okGet = { method: 'GET', path: '/admin', kind: 'page', params: {}, request: ADMIN_GET_REQUEST, expect: { status: 200, change: '없음(읽기만)' } };
  assert.deepEqual(adminRouteProblems(okPost), []);
  assert.deepEqual(adminRouteProblems(okGet), []);

  const bad = (patch) => adminRouteProblems({ ...okPost, ...patch });
  assert.ok(bad({ request: ADMIN_GET_REQUEST }).some((p) => /Origin/.test(p)), 'POST에 Origin 없음');
  assert.ok(bad({ request: { ...ADMIN_POST_REQUEST, contentType: null } }).some((p) => /json/.test(p)));
  assert.ok(bad({ request: { ...ADMIN_POST_REQUEST, body: null } }).some((p) => /본문/.test(p)));
  assert.ok(bad({ params: {} }).some((p) => /id/.test(p)), '경로 변수 설명 없음');
  assert.ok(bad({ expect: undefined }).length > 0);
  assert.ok(bad({ expect: { status: 200, change: '' } }).length > 0);
  assert.ok(bad({ method: 'DELETE' }).length > 0);
  assert.ok(bad({ path: '/api/feedback' }).length > 0);
  assert.ok(adminRouteProblems({ ...okGet, method: 'POST' }).length > 0, '페이지는 GET만');
  assert.equal(ADMIN_DENIED_EXPECT.status, 404);
});

test('가입 라우트: 관리자 아이디 예약을 INSERT·시도 제한 전에, 금칙어와 같은 문구로', () => {
  const src = fs.readFileSync('app/api/auth/signup/route.ts', 'utf8');
  const at = src.indexOf('isAdminLoginId(id.value)');
  assert.ok(at > 0);
  assert.ok(at < src.indexOf('enforceRateLimit(req'), '시도 제한 전');
  assert.ok(at < src.indexOf('INSERT INTO users'), 'INSERT 전');
  assert.match(src.slice(at, at + 120), /RESERVED_LOGIN_ID_MESSAGE/);
});

test('lib/admin.ts: 읽기 전용 — readSession·INSERT·UPDATE·DELETE를 쓰지 않고, next/*는 동적 import만', () => {
  const src = fs.readFileSync('lib/admin.ts', 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(src, /\breadSession\b/);
  assert.doesNotMatch(src, /\b(INSERT|UPDATE|DELETE)\b/);
  assert.doesNotMatch(src, /from\s+['"]next\//);
  assert.match(src, /expires_at > now\(\)/);
});

test('발급 스크립트 인자: 아이디 하나와 --reset만', () => {
  assert.deepEqual(parseArgs(['fakeboss01']), { loginId: 'fakeboss01', reset: false });
  assert.deepEqual(parseArgs(['--reset', 'fakeboss01']), { loginId: 'fakeboss01', reset: true });
  assert.equal(parseArgs([]), null);
  assert.equal(parseArgs(['a', 'b']), null);
  assert.equal(parseArgs(['--promote', 'fakeboss01']), null, '승격 옵션 없음');
  assert.match(ISSUE_MESSAGES.regularAccount, /일반 계정이 쓰고 있어요/);
});
