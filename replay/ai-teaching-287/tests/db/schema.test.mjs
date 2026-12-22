// DB 스키마·연결 계층 검사(CI db 잡 전용: npm run test:db, DATABASE_URL 필요).
// 규칙: 테스트마다 고유 아이디(접두어+무작위)를 쓰고, 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { query, transaction, closeDb } from '../../lib/db.ts';

const uid = (prefix = 'tsch') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);

// 자기가 만든 사용자만 지우고(나머지 표는 cascade) 풀을 닫는다 — 순서를 지키려고 훅 하나로 둔다.
const created = new Set();
after(async () => {
  try {
    if (created.size) await query('DELETE FROM users WHERE login_id = ANY($1)', [[...created]]);
  } finally {
    await closeDb();
  }
});

async function makeUser(loginId = uid()) {
  created.add(loginId);
  const { rows } = await query(
    `INSERT INTO users (login_id, display_name, password_hash, recovery_hash, terms_agreed_at)
     VALUES ($1, $2, $3, $4, now()) RETURNING id`,
    [loginId, '테스트', 'scrypt$fake', 'scrypt$fake'],
  );
  return { id: rows[0].id, loginId };
}

test('표 7개가 모두 있다', async () => {
  const want = ['users', 'sessions', 'profiles', 'progress', 'quiz_results', 'feedback', 'login_attempts'];
  const { rows } = await query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ANY($1)`,
    [want],
  );
  assert.deepEqual(rows.map((r) => r.table_name).sort(), [...want].sort());
});

test('인덱스: login_attempts(key, at)·login_attempts(at)·sessions(expires_at)', async () => {
  const { rows } = await query(
    `SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename IN ('login_attempts','sessions')`,
  );
  const defs = rows.map((r) => r.indexdef);
  assert.ok(defs.some((d) => /ON \S*login_attempts .*\(key, at\)/.test(d)), 'login_attempts(key, at)');
  assert.ok(defs.some((d) => /ON \S*login_attempts .*\(at\)/.test(d)), 'login_attempts(at)');
  assert.ok(defs.some((d) => /ON \S*sessions .*\(expires_at\)/.test(d)), 'sessions(expires_at)');
});

test('002_admin_issued: users.admin_issued_at(timestamptz, 널 허용) 열이 있고, 다시 적용해도 기존 행이 그대로', async () => {
  const { rows } = await query(
    `SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'admin_issued_at'`,
  );
  assert.equal(rows.length, 1, 'admin_issued_at 열');
  assert.equal(rows[0].data_type, 'timestamp with time zone');
  assert.equal(rows[0].is_nullable, 'YES');
  assert.equal(rows[0].column_default, null, '기본값 없음 — 발급 스크립트만 채움');

  // 기존 행: 새 열은 NULL(관리자 아님)이고, 같은 SQL을 다시 적용해도 행·값이 그대로
  const { id, loginId } = await makeUser();
  const before = (await query('SELECT login_id, display_name, password_hash, recovery_hash, admin_issued_at FROM users WHERE id = $1', [id])).rows[0];
  assert.equal(before.admin_issued_at, null);
  const sql = fs.readFileSync(new URL('../../db/migrations/002_admin_issued.sql', import.meta.url), 'utf8');
  await query(sql);
  const after = (await query('SELECT login_id, display_name, password_hash, recovery_hash, admin_issued_at FROM users WHERE id = $1', [id])).rows[0];
  assert.deepEqual(after, before);
  assert.equal(after.login_id, loginId);
});

test('users.login_id는 유니크', async () => {
  const { loginId } = await makeUser();
  await assert.rejects(
    () => query(
      `INSERT INTO users (login_id, display_name, password_hash, recovery_hash, terms_agreed_at)
       VALUES ($1, 'x', 'h', 'h', now())`,
      [loginId],
    ),
    (err) => err.code === '23505',
  );
});

test('사용자를 지우면 sessions·profiles·progress·quiz_results가 같이 지워지고 feedback.user_id는 NULL', async () => {
  const { id } = await makeUser();
  const token = `t-${randomBytes(16).toString('hex')}`;
  await query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '30 days')`, [token, id]);
  await query(`INSERT INTO profiles (user_id, level, ais) VALUES ($1, 'beginner', $2::jsonb)`, [id, JSON.stringify([{ ai: 'claude', plan: 'free' }])]);
  await query(`INSERT INTO progress (user_id, lesson_id, seen_at) VALUES ($1, 'm1-l1', now())`, [id]);
  await query(`INSERT INTO quiz_results (user_id, lesson_id, level, correct, total) VALUES ($1, 'm1-l1', 'beginner', 2, 3)`, [id]);
  const fb = await query(
    `INSERT INTO feedback (user_id, kind, body, page) VALUES ($1, 'idea', '테스트 의견', '/') RETURNING id`,
    [id],
  );
  const fbId = fb.rows[0].id;

  // progress 기본키 (user_id, lesson_id)
  await assert.rejects(
    () => query(`INSERT INTO progress (user_id, lesson_id) VALUES ($1, 'm1-l1')`, [id]),
    (err) => err.code === '23505',
  );

  await query('DELETE FROM users WHERE id = $1', [id]);
  for (const t of ['sessions', 'profiles', 'progress', 'quiz_results']) {
    const { rows } = await query(`SELECT count(*)::int AS n FROM ${t} WHERE user_id = $1`, [id]);
    assert.equal(rows[0].n, 0, `${t} cascade`);
  }
  const left = await query('SELECT user_id FROM feedback WHERE id = $1', [fbId]);
  assert.equal(left.rows.length, 1, '의견은 남음');
  assert.equal(left.rows[0].user_id, null, 'feedback.user_id set null');
  await query('DELETE FROM feedback WHERE id = $1', [fbId]);
});

test('없는 사용자를 가리키는 세션은 거부(외래키)', async () => {
  await assert.rejects(
    () => query(
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, -1, now())`,
      [`t-${randomBytes(16).toString('hex')}`],
    ),
    (err) => err.code === '23503',
  );
});

test('transaction: 성공하면 COMMIT, 콜백 결과를 돌려줌', async () => {
  const loginId = uid('ttxok');
  created.add(loginId);
  const out = await transaction(async (client) => {
    await client.query(
      `INSERT INTO users (login_id, display_name, password_hash, recovery_hash, terms_agreed_at) VALUES ($1, 'x', 'h', 'h', now())`,
      [loginId],
    );
    return 'done';
  });
  assert.equal(out, 'done');
  const { rows } = await query('SELECT 1 FROM users WHERE login_id = $1', [loginId]);
  assert.equal(rows.length, 1);
});

test('transaction: 콜백이 던지면 ROLLBACK하고 같은 오류를 다시 던짐', async () => {
  const loginId = uid('ttxrb');
  created.add(loginId);
  const boom = new Error('boom');
  await assert.rejects(
    () => transaction(async (client) => {
      await client.query(
        `INSERT INTO users (login_id, display_name, password_hash, recovery_hash, terms_agreed_at) VALUES ($1, 'x', 'h', 'h', now())`,
        [loginId],
      );
      throw boom;
    }),
    (err) => err === boom,
  );
  const { rows } = await query('SELECT 1 FROM users WHERE login_id = $1', [loginId]);
  assert.equal(rows.length, 0, '롤백되어 행이 없어야 함');
});

test('transaction: 콜백에 같은 client가 전달됨(트랜잭션 안 advisory lock 유지)', async () => {
  const key = uid('tlock');
  await transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const a = await client.query('SELECT txid_current() AS t');
    const b = await client.query('SELECT txid_current() AS t');
    assert.equal(a.rows[0].t, b.rows[0].t, '같은 트랜잭션');
    // 다른 연결에서는 같은 키의 잠금을 못 잡는다
    const other = await query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok', [key]);
    assert.equal(other.rows[0].ok, false);
  });
  // 커밋 뒤에는 잠금이 풀림
  const released = await query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok', [key]);
  assert.equal(released.rows[0].ok, true);
});
