// 계정 보안 순수 함수 검사(npm test, DB 없음).
// DB를 쓰는 함수는 tests/db/auth.test.mjs(CI db 잡)에서 검사한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import {
  SCRYPT_POLICY,
  MAX_SECRET_LENGTH,
  SecretTooLongError,
  hashSecret,
  verifySecret,
  verifyDummy,
  getDummyHash,
  parseHash,
} from '../lib/auth/password.ts';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SEC,
  generateSessionToken,
  hashSessionToken,
  readSessionToken,
  readSession,
  destroySession,
  sessionCookieHeader,
  clearSessionCookieHeader,
} from '../lib/auth/session.ts';
import {
  RECOVERY_ALPHABET,
  generateRecoveryCode,
  normalizeRecoveryCode,
  hashRecoveryCode,
  verifyRecoveryCode,
} from '../lib/auth/recovery.ts';
import {
  validateLoginId,
  validatePassword,
  validateDisplayName,
  isReservedLoginId,
} from '../lib/auth/validate.ts';
import { RATE_LIMIT, clientAddress, attemptKeys, idKey, ipKey } from '../lib/auth/rate-limit.ts';

const PW = 'correct horse battery';
const PREFIX = 'scrypt$16384$8$5$';

// scrypt가 불렸는지 세기 위한 감시(검증이 scrypt 없이 끝나는지 확인용).
function countScrypt(fn) {
  const orig = crypto.scrypt;
  let calls = 0;
  crypto.scrypt = (...args) => {
    calls++;
    return orig(...args);
  };
  syncBuiltinESMExports(); // password.ts의 named import에도 반영
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      crypto.scrypt = orig;
      syncBuiltinESMExports();
    })
    .then((v) => ({ value: v, calls }));
}

// ---------- 해시 정책 ----------
test('SCRYPT_POLICY: N=16384·r=8·p=5·keylen 64·maxmem 64MiB', () => {
  assert.deepEqual({ ...SCRYPT_POLICY }, { N: 16384, r: 8, p: 5, keylen: 64, maxmem: 64 * 1024 * 1024 });
  assert.ok(Object.isFrozen(SCRYPT_POLICY));
  assert.equal(MAX_SECRET_LENGTH, 128);
});

test('계측: 정책 그대로 해시 1회 시간(실패 조건 아님)', async () => {
  await hashSecret('warm-up-secret'); // 첫 호출 준비 비용 제외
  const t0 = performance.now();
  await hashSecret(PW);
  const ms = performance.now() - t0;
  console.log(`[auth] scrypt N=${SCRYPT_POLICY.N} r=${SCRYPT_POLICY.r} p=${SCRYPT_POLICY.p} 해시 1회: ${ms.toFixed(1)}ms`);
  assert.ok(ms >= 0);
});

test("hashSecret: 'scrypt$16384$8$5$salt$hash' 형식, salt 16바이트 무작위, 맞는 비밀번호만 통과", async () => {
  const h1 = await hashSecret(PW);
  const h2 = await hashSecret(PW);
  assert.ok(h1.startsWith(PREFIX), h1.slice(0, 20));
  assert.notEqual(h1, h2, '같은 비밀번호라도 salt가 달라 해시가 달라야 함');
  const parsed = parseHash(h1);
  assert.equal(parsed.salt.length, 16);
  assert.equal(parsed.key.length, 64);
  assert.ok(!h1.includes(PW));
  assert.equal(await verifySecret(PW, h1), true);
  assert.equal(await verifySecret(PW + 'x', h1), false, '틀린 비밀번호 거부');
  assert.equal(await verifySecret('', h1), false);
});

test('129자 입력: 해시는 scrypt 전에 거부, 검증은 scrypt 없이 false', async () => {
  const long = 'a'.repeat(129);
  const ok128 = await hashSecret('b'.repeat(128));
  assert.ok(ok128.startsWith(PREFIX));
  const r1 = await countScrypt(() => assert.rejects(() => hashSecret(long), SecretTooLongError));
  assert.equal(r1.calls, 0);
  const r2 = await countScrypt(() => verifySecret(long, ok128));
  assert.deepEqual(r2, { value: false, calls: 0 });
});

test('정책과 다른 N·r·p·형식 오류 해시는 scrypt 없이 false(비용 폭탄 방지)', async () => {
  const good = await hashSecret(PW);
  const [, , , , salt, key] = good.split('$');
  const bad = [
    `scrypt$1048576$8$5$${salt}$${key}`,
    `scrypt$16384$64$5$${salt}$${key}`,
    `scrypt$16384$8$1$${salt}$${key}`,
    `scrypt$16384$8$5$${salt}`,
    `scrypt$16384$8$5$${salt}$${key}$x`,
    `bcrypt$16384$8$5$${salt}$${key}`,
    `scrypt$16384$8$5$${salt}$${key.slice(0, 20)}`,
    `scrypt$16384$8$5$!!!!$${key}`,
    'scrypt$fake',
    '',
    null,
  ];
  for (const h of bad) {
    const r = await countScrypt(() => verifySecret(PW, h));
    assert.deepEqual(r, { value: false, calls: 0 }, String(h).slice(0, 30));
  }
  // 대조: 정상 해시는 scrypt를 한 번 돈다
  const ok = await countScrypt(() => verifySecret(PW, good));
  assert.deepEqual(ok, { value: true, calls: 1 });
});

test('더미 검증: 같은 정책 해시를 한 번 만들어 재사용, 항상 false, 실제 검증처럼 scrypt 1회', async () => {
  const d1 = await getDummyHash();
  const d2 = await getDummyHash();
  assert.ok(d1.startsWith(PREFIX));
  assert.equal(d1, d2, '처음 만든 더미 해시를 재사용');
  const r = await countScrypt(() => verifyDummy(PW));
  assert.deepEqual(r, { value: false, calls: 1 });
  const r2 = await countScrypt(() => verifyDummy('x'.repeat(500)));
  assert.deepEqual(r2, { value: false, calls: 1 }, '너무 긴 입력도 같은 비용');
});

test('password.ts는 동기 scrypt를 쓰지 않는다', () => {
  const src = fs.readFileSync('lib/auth/password.ts', 'utf8');
  assert.ok(!/scryptSync/.test(src));
  assert.ok(/timingSafeEqual/.test(src));
});

// ---------- 세션 ----------
test('세션 토큰: 43자 base64url 무작위, DB에는 SHA-256 해시(64자 hex)', () => {
  const t = generateSessionToken();
  assert.match(t, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(t, generateSessionToken());
  const h = hashSessionToken(t);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, crypto.createHash('sha256').update(t).digest('hex'));
});

test('readSessionToken: 쿠키 헤더에서 sid만 꺼냄, 없거나 형식이 틀리면 null', () => {
  const t = generateSessionToken();
  assert.equal(readSessionToken(`a=1; ${SESSION_COOKIE}=${t}; b=2`), t);
  assert.equal(readSessionToken(`${SESSION_COOKIE}=${t}`), t);
  for (const c of [undefined, null, '', 'a=1', `${SESSION_COOKIE}=`, `${SESSION_COOKIE}=short`, `${SESSION_COOKIE}=${t}x`, `x${SESSION_COOKIE}=${t}`, `${SESSION_COOKIE}=${t.slice(0, 42)}$`])
    assert.equal(readSessionToken(c), null, String(c));
});

test('쿠키가 없거나 형식이 틀리면 readSession·destroySession은 DB 없이 끝난다(DATABASE_URL 없어도 오류 없음)', async () => {
  // 이 프로세스에는 DB가 없다. DB에 닿으면 DatabaseConfigError나 연결 오류가 난다.
  for (const c of [undefined, '', 'a=1', `${SESSION_COOKIE}=bad`]) assert.equal(await readSession(c), null);
  await destroySession(undefined);
  await destroySession('bad');
});

test('Set-Cookie: HttpOnly·SameSite=Lax·Path=/·30일, 운영이면 Secure, 삭제 쿠키는 Max-Age=0', () => {
  const t = generateSessionToken();
  const dev = sessionCookieHeader(t, { secure: false });
  assert.equal(dev, `sid=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}`);
  assert.equal(SESSION_MAX_AGE_SEC, 2592000);
  assert.ok(sessionCookieHeader(t, { secure: true }).endsWith('; Secure'));
  assert.throws(() => sessionCookieHeader('bad; Path=/evil'));
  const clear = clearSessionCookieHeader({ secure: true });
  assert.match(clear, /^sid=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; /);
  assert.ok(clear.endsWith('; Secure'));
});

// ---------- 복구 코드 ----------
test('복구 코드: 16자 4자씩 하이픈, 0·O·1·I 없음', () => {
  assert.equal(RECOVERY_ALPHABET.length, 32);
  assert.ok(!/[0O1I]/.test(RECOVERY_ALPHABET));
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const c = generateRecoveryCode();
    assert.match(c, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    seen.add(c);
  }
  assert.equal(seen.size, 200);
});

test('복구 코드 정규화: 대소문자·하이픈·공백 무시, 틀린 글자·길이는 null', () => {
  assert.equal(normalizeRecoveryCode('abcd-efgh-jkmn-pqrs'), 'ABCDEFGHJKMNPQRS');
  assert.equal(normalizeRecoveryCode(' ABCD EFGH\tJKMN-pqrs '), 'ABCDEFGHJKMNPQRS');
  assert.equal(normalizeRecoveryCode('ABCDEFGHJKMNPQRS'), 'ABCDEFGHJKMNPQRS');
  for (const s of ['ABCD-EFGH-JKMN-PQR', 'ABCD-EFGH-JKMN-PQRSS', 'ABCD-EFGH-JKMN-PQR0', 'ABCD-EFGH-JKMN-PQRI', '', null, 12])
    assert.equal(normalizeRecoveryCode(s), null, String(s));
});

test('복구 코드 해시·검증: 정규화한 값으로 비교, 형식이 틀리면 scrypt 없이 false', async () => {
  const code = generateRecoveryCode();
  const h = await hashRecoveryCode(code);
  assert.ok(h.startsWith(PREFIX));
  assert.ok(!h.includes(code.replace(/-/g, '')));
  assert.equal(await verifyRecoveryCode(code.toLowerCase().replace(/-/g, ' '), h), true);
  const other = generateRecoveryCode();
  assert.equal(await verifyRecoveryCode(other, h), other === code);
  const r = await countScrypt(() => verifyRecoveryCode('nope', h));
  assert.deepEqual(r, { value: false, calls: 0 });
});

// ---------- 입력 검사 ----------
test('아이디: 영문 소문자·숫자 4~20자, 앞뒤 공백·대문자는 정리, 금칙어 거부', () => {
  assert.deepEqual(validateLoginId('learner01'), { ok: true, value: 'learner01' });
  assert.deepEqual(validateLoginId('  Learner01 '), { ok: true, value: 'learner01' });
  assert.equal(validateLoginId('abcd').ok, true);
  assert.equal(validateLoginId('a'.repeat(20)).ok, true);
  for (const bad of ['abc', 'a'.repeat(21), 'ab_cd', 'ab cd', '한글아이디', 'abc-d', '', null, 42])
    assert.equal(validateLoginId(bad).ok, false, String(bad));
  for (const r of ['admin', 'Admin', 'admin1', 'administrator', 'root', 'system', 'support', 'null'])
    assert.equal(validateLoginId(r).ok, false, r);
  assert.ok(isReservedLoginId('admin99'));
  assert.ok(!isReservedLoginId('learner'));
});

test('비밀번호: 8~128자, 다듬지 않음, 129자 거부', () => {
  assert.equal(validatePassword('1234567').ok, false);
  assert.deepEqual(validatePassword(' 2345678'), { ok: true, value: ' 2345678' });
  assert.equal(validatePassword('p'.repeat(128)).ok, true);
  const r = validatePassword('p'.repeat(129));
  assert.equal(r.ok, false);
  assert.match(r.error, /128자/);
  assert.equal(validatePassword(undefined).ok, false);
});

test('이름: 1~20자, 공백 정리, 제어 문자 거부', () => {
  assert.deepEqual(validateDisplayName('  배우는   사람 '), { ok: true, value: '배우는 사람' });
  assert.equal(validateDisplayName('가'.repeat(20)).ok, true);
  assert.equal(validateDisplayName('가'.repeat(21)).ok, false);
  assert.equal(validateDisplayName('   ').ok, false);
  assert.equal(validateDisplayName('이름\u0000').ok, false);
  assert.equal(validateDisplayName('이름‮').ok, false);
});

test('오류 문구는 해요체이고 입력값을 담지 않는다', () => {
  const secret = 'p'.repeat(129);
  const errs = [
    validateLoginId('abc'), validateLoginId('admin'), validateLoginId(''),
    validatePassword('short'), validatePassword(secret), validatePassword(''),
    validateDisplayName(''), validateDisplayName('가'.repeat(21)),
  ].map((r) => r.error);
  for (const e of errs) {
    assert.match(e, /(요|세요)\.$/, e);
    assert.ok(!/니다/.test(e), e);
    assert.ok(!e.includes(secret) && !e.includes('short'), e);
  }
});

// ---------- 시도 제한(순수 부분) ----------
test('RATE_LIMIT: 10분에 10회, 24시간 보관, 429', () => {
  assert.deepEqual({ ...RATE_LIMIT }, { windowMinutes: 10, max: 10, retentionHours: 24, status: 429 });
});

test('clientAddress: x-forwarded-for 첫 값을 trim, 없거나 비면 null', () => {
  assert.equal(clientAddress(new Headers({ 'x-forwarded-for': ' 203.0.113.7 , 10.0.0.1' })), '203.0.113.7');
  assert.equal(clientAddress(new Headers({ 'x-forwarded-for': '2001:db8::1' })), '2001:db8::1');
  assert.equal(clientAddress(new Headers()), null);
  assert.equal(clientAddress(new Headers({ 'x-forwarded-for': '' })), null);
  assert.equal(clientAddress(new Headers({ 'x-forwarded-for': '   ' })), null);
  assert.equal(clientAddress(new Headers({ 'x-forwarded-for': ' , 10.0.0.1' })), null);
  assert.equal(clientAddress(null), null);
  assert.equal(clientAddress(new Headers({ 'x-forwarded-for': 'x'.repeat(300) })).length, 64);
});

test("attemptKeys: 주소가 없으면 아이디 키만('unknown' 같은 대체값 없음)", () => {
  assert.deepEqual(attemptKeys('learner01', '203.0.113.7'), ['id:learner01', 'ip:203.0.113.7']);
  assert.deepEqual(attemptKeys('learner01', null), ['id:learner01']);
  assert.deepEqual(attemptKeys('learner01', clientAddress(new Headers())), ['id:learner01']);
  assert.equal(idKey('a'), 'id:a');
  assert.equal(ipKey('b'), 'ip:b');
});

test('lib/auth/**는 next/headers를 쓰지 않고 상대 import에 .ts를 단다', () => {
  for (const f of fs.readdirSync('lib/auth')) {
    const src = fs.readFileSync(`lib/auth/${f}`, 'utf8');
    assert.ok(!/(?:from\s*|import\s*\(?\s*)['"]next\/headers['"]/.test(src), f);
    assert.ok(!/from\s+['"]@\//.test(src), f);
    for (const m of src.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) assert.match(m[1], /\.ts$/, `${f}: ${m[1]}`);
  }
});
