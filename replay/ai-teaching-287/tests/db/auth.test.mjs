// 세션·시도 제한 DB 검사(CI db 잡 전용: npm run test:db, DATABASE_URL 필요).
// 규칙: 테스트마다 고유 아이디(접두어+무작위)와 고유 x-forwarded-for 값을 쓰고,
// 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { query, transaction, closeDb } from '../../lib/db.ts';
import {
  SESSION_COOKIE,
  createSession,
  readSession,
  destroySession,
  destroyAllSessions,
  destroyOtherSessions,
  hashSessionToken,
} from '../../lib/auth/session.ts';
import {
  RATE_LIMIT,
  attemptKeys,
  checkAndRecord,
  clearIdAttempts,
  clientAddress,
  idKey,
  ipKey,
} from '../../lib/auth/rate-limit.ts';

const uid = (prefix = 'tauth') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
// 문서용 IPv6 대역(2001:db8::/32) 안의 무작위 주소 — 테스트마다 고유
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::1`;

const createdUsers = new Set();
const usedKeys = new Set();
const keyOf = (k) => (usedKeys.add(k), k);
const keysOf = (ks) => ks.map(keyOf);

after(async () => {
  try {
    if (createdUsers.size) await query('DELETE FROM users WHERE login_id = ANY($1)', [[...createdUsers]]);
    if (usedKeys.size) await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...usedKeys]]);
  } finally {
    await closeDb();
  }
});

async function makeUser(loginId = uid()) {
  createdUsers.add(loginId);
  const { rows } = await query(
    `INSERT INTO users (login_id, display_name, password_hash, recovery_hash, terms_agreed_at)
     VALUES ($1, '테스트', 'scrypt$fake', 'scrypt$fake', now()) RETURNING id`,
    [loginId],
  );
  return { id: String(rows[0].id), loginId };
}

const cookie = (token) => `theme=light; ${SESSION_COOKIE}=${token}`;
const rowCountFor = async (key) =>
  (await query('SELECT count(*)::int AS n FROM login_attempts WHERE key = $1', [key])).rows[0].n;

// ---------- 세션 ----------
test('createSession → readSession: DB에는 토큰 해시만, 30일 만료, destroySession이면 null', async () => {
  const u = await makeUser();
  const s = await createSession(u.id);
  assert.equal(s.tokenHash, hashSessionToken(s.token));
  const days = (s.expiresAt.getTime() - Date.now()) / 86400000;
  assert.ok(days > 29.9 && days <= 30.01, String(days));

  const { rows } = await query('SELECT token_hash FROM sessions WHERE user_id = $1', [u.id]);
  assert.deepEqual(rows.map((r) => r.token_hash), [s.tokenHash]);
  assert.notEqual(rows[0].token_hash, s.token, '원문 토큰은 저장하지 않음');

  const info = await readSession(cookie(s.token));
  assert.equal(info.userId, u.id);
  assert.equal(info.loginId, u.loginId);
  assert.equal(info.displayName, '테스트');
  assert.equal(info.tokenHash, s.tokenHash);

  await destroySession(s.token);
  assert.equal(await readSession(cookie(s.token)), null);
});

test('만료된 세션: readSession은 null이고 그 행을 지운다', async () => {
  const u = await makeUser();
  const s = await createSession(u.id);
  await query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE token_hash = $1`, [s.tokenHash]);
  assert.equal(await readSession(cookie(s.token)), null);
  const { rows } = await query('SELECT 1 FROM sessions WHERE token_hash = $1', [s.tokenHash]);
  assert.equal(rows.length, 0);
});

test('createSession은 만료 지난 세션(다른 사용자 것도)을 지운다', async () => {
  const a = await makeUser();
  const b = await makeUser();
  const old = `t-expired-${randomBytes(16).toString('hex')}`;
  const live = `t-live-${randomBytes(16).toString('hex')}`;
  await query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() - interval '1 day')`, [old, b.id]);
  await query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')`, [live, b.id]);
  await createSession(a.id);
  const { rows } = await query('SELECT token_hash FROM sessions WHERE token_hash = ANY($1)', [[old, live]]);
  assert.deepEqual(rows.map((r) => r.token_hash), [live]);
});

test('destroyOtherSessions·destroyAllSessions: 트랜잭션 client로도 동작', async () => {
  const u = await makeUser();
  const other = await makeUser();
  const s1 = await createSession(u.id);
  const s2 = await createSession(u.id);
  const s3 = await createSession(u.id);
  const keep = await createSession(other.id);

  const n = await transaction((c) => destroyOtherSessions(u.id, s2.tokenHash, c));
  assert.equal(n, 2);
  assert.equal(await readSession(cookie(s1.token)), null);
  assert.equal(await readSession(cookie(s3.token)), null);
  assert.equal((await readSession(cookie(s2.token))).userId, u.id);

  // 트랜잭션이 되돌려지면 지운 것도 되돌려진다(같은 client를 썼다는 증거)
  await assert.rejects(() =>
    transaction(async (c) => {
      await destroyAllSessions(u.id, c);
      throw new Error('rollback');
    }),
  );
  assert.ok(await readSession(cookie(s2.token)));

  assert.equal(await destroyAllSessions(u.id), 1);
  assert.equal(await readSession(cookie(s2.token)), null);
  assert.ok(await readSession(cookie(keep.token)), '다른 사용자 세션은 그대로');
});

test('createSession은 트랜잭션 client 안에서도 쓸 수 있다', async () => {
  const u = await makeUser();
  const s = await transaction((c) => createSession(u.id, c));
  assert.equal((await readSession(cookie(s.token))).userId, u.id);
});

// ---------- 시도 제한 ----------
test('같은 아이디 키: 10번까지 통과, 11번째는 429(기록 없이)', async () => {
  const keys = keysOf(attemptKeys(uid(), uaddr()));
  for (let i = 0; i < RATE_LIMIT.max; i++) assert.deepEqual(await checkAndRecord(keys), { allowed: true }, `#${i + 1}`);
  const r = await checkAndRecord(keys);
  assert.equal(r.allowed, false);
  assert.equal(r.status, 429);
  assert.ok(r.retryAfterSec > 0 && r.retryAfterSec <= 600, String(r.retryAfterSec));
  for (const k of keys) assert.equal(await rowCountFor(k), 10, k);
});

test('x-forwarded-for가 없으면 주소 키 없이 아이디 키만으로 판정', async () => {
  const id = uid();
  const address = clientAddress(new Headers());
  assert.equal(address, null);
  const keys = keysOf(attemptKeys(id, address));
  assert.deepEqual(keys, [idKey(id)]);
  for (let i = 0; i < 10; i++) assert.equal((await checkAndRecord(keys)).allowed, true);
  assert.equal((await checkAndRecord(keys)).allowed, false);
  assert.equal(await rowCountFor(idKey(id)), 10);
});

test('같은 주소로 아이디를 바꿔 가며 시도해도 주소 키가 10회에서 막는다', async () => {
  const address = uaddr();
  for (let i = 0; i < 10; i++) assert.equal((await checkAndRecord(keysOf(attemptKeys(uid(), address)))).allowed, true);
  const freshId = uid();
  const r = await checkAndRecord(keysOf(attemptKeys(freshId, address)));
  assert.equal(r.allowed, false);
  assert.equal(await rowCountFor(idKey(freshId)), 0, '거부된 시도는 아무 키에도 기록하지 않음');
  assert.equal(await rowCountFor(ipKey(address)), 10);
});

test('병렬: 같은 아이디 키로 15개를 동시에 보내면 정확히 10개만 허용, 기록도 10행', async () => {
  const key = keyOf(idKey(uid()));
  const results = await Promise.all(Array.from({ length: 15 }, () => checkAndRecord([key])));
  assert.equal(results.filter((r) => r.allowed).length, 10);
  assert.equal(results.filter((r) => !r.allowed && r.status === 429).length, 5);
  assert.equal(await rowCountFor(key), 10);
});

test('병렬: 같은 주소 키(아이디는 모두 다름)로 15개를 동시에 보내면 정확히 10개만 허용, 주소 키 기록 10행', async () => {
  const address = uaddr();
  const ids = Array.from({ length: 15 }, () => uid());
  const results = await Promise.all(ids.map((id) => checkAndRecord(keysOf(attemptKeys(id, address)))));
  assert.equal(results.filter((r) => r.allowed).length, 10);
  assert.equal(await rowCountFor(ipKey(address)), 10);
  const { rows } = await query('SELECT count(*)::int AS n FROM login_attempts WHERE key = ANY($1)', [ids.map(idKey)]);
  assert.equal(rows[0].n, 10, '허용된 요청만 아이디 키도 기록');
});

test('10분 지난 기록은 세지 않는다', async () => {
  const key = keyOf(idKey(uid()));
  await query(
    `INSERT INTO login_attempts (key, at) SELECT $1, now() - interval '11 minutes' FROM generate_series(1, 10)`,
    [key],
  );
  assert.equal((await checkAndRecord([key])).allowed, true);
});

test('24시간 지난 login_attempts는 새 기록 때 지워진다', async () => {
  const oldKey = keyOf(idKey(uid()));
  const keepKey = keyOf(idKey(uid()));
  await query(`INSERT INTO login_attempts (key, at) VALUES ($1, now() - interval '25 hours')`, [oldKey]);
  await query(`INSERT INTO login_attempts (key, at) VALUES ($1, now() - interval '23 hours')`, [keepKey]);
  assert.equal(await rowCountFor(oldKey), 1);
  await checkAndRecord([keyOf(idKey(uid()))]);
  assert.equal(await rowCountFor(oldKey), 0);
  assert.equal(await rowCountFor(keepKey), 1, '24시간이 안 된 기록은 남음');
});

test('clearIdAttempts: 그 아이디 키 기록만 지운다(client 인자도 가능)', async () => {
  const id = uid();
  const address = uaddr();
  const keys = keysOf(attemptKeys(id, address));
  for (let i = 0; i < 3; i++) await checkAndRecord(keys);
  assert.equal(await transaction((c) => clearIdAttempts(id, c)), 3);
  assert.equal(await rowCountFor(idKey(id)), 0);
  assert.equal(await rowCountFor(ipKey(address)), 3, '주소 키는 남음');
  await checkAndRecord(keys);
  assert.equal(await clearIdAttempts(id), 1);
});
