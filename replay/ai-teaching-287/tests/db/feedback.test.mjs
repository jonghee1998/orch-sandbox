// 의견 보내기 API(POST /api/feedback) 흐름 검사(CI db 잡 전용: npm run test:db, DATABASE_URL 필요).
// route handler를 직접 import해 표준 Request로 부른다. 본문은 모두 지어낸 문장, 주소는 문서용 대역(2001:db8::/32)이다.
// 규칙: 테스트마다 고유 아이디·고유 주소를 쓰고, 자기가 만든 행만 확인·정리한다(TRUNCATE·전체 개수 세기 금지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { query, closeDb } from '../../lib/db.ts';
import { SESSION_COOKIE, generateSessionToken, hashSessionToken } from '../../lib/auth/session.ts';
import { idKey, ipKey } from '../../lib/auth/rate-limit.ts';
import { FEEDBACK_NOADDR_KEY, feedbackIpKey, feedbackUserKey } from '../../lib/feedback.ts';
import { lessonCatalog } from '../../lib/lesson-catalog.ts';
import * as feedbackRoute from '../../app/api/feedback/route.ts';
import * as signupRoute from '../../app/api/auth/signup/route.ts';
import * as loginRoute from '../../app/api/auth/login/route.ts';
import * as meRoute from '../../app/api/auth/me/route.ts';

const BASE = 'http://localhost:3000';
const uid = (prefix = 'tfb') => `${prefix}${randomBytes(6).toString('hex')}`.slice(0, 20);
const uaddr = () => `2001:db8:${randomBytes(6).toString('hex').match(/.{4}/g).join(':')}::5`;
const tag = () => `지어낸 의견 ${randomBytes(4).toString('hex')}`;

const createdIds = new Set();
const usedAddrs = new Set();
const userIds = new Set();
const bodies = new Set();

after(async () => {
  try {
    if (bodies.size) await query('DELETE FROM feedback WHERE body = ANY($1)', [[...bodies]]);
    if (createdIds.size) {
      await query('DELETE FROM users WHERE login_id = ANY($1)', [[...createdIds]]);
      await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...createdIds].map(idKey)]);
    }
    if (usedAddrs.size) {
      const keys = [...usedAddrs].flatMap((a) => [ipKey(a), feedbackIpKey(a)]);
      await query('DELETE FROM login_attempts WHERE key = ANY($1)', [keys]);
    }
    if (userIds.size) await query('DELETE FROM login_attempts WHERE key = ANY($1)', [[...userIds].map(feedbackUserKey)]);
    await query('DELETE FROM login_attempts WHERE key = $1', [FEEDBACK_NOADDR_KEY]);
  } finally {
    await closeDb();
  }
});

function request(path, method, { body, cookie, headers = {}, addr } = {}) {
  const h = { origin: BASE, 'content-type': 'application/json', ...headers };
  if (addr) h['x-forwarded-for'] = addr;
  if (cookie) h.cookie = cookie;
  for (const k of Object.keys(h)) if (h[k] === undefined) delete h[k];
  return new Request(`${BASE}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function call(fn, req) {
  const res = await fn(req);
  const text = await res.text();
  return { res, status: res.status, text, data: text ? JSON.parse(text) : null };
}

/** 의견 하나 보내기. body 기본값은 고유한 지어낸 문장. */
async function send(addr, payload = {}, o = {}) {
  const body = payload.body ?? tag();
  bodies.add(typeof body === 'string' ? body.trim() : body);
  const full = { kind: 'confused', page: '/lessons/x', ...payload, body };
  return { body, ...(await call(feedbackRoute.POST, request('/api/feedback', 'POST', { body: full, addr, ...o }))) };
}

const sidFrom = (res) => {
  const m = (res.headers.get('set-cookie') ?? '').match(new RegExp(`^${SESSION_COOKIE}=([^;]+)`));
  return m ? `${SESSION_COOKIE}=${m[1]}` : null;
};

async function newUser(addr = uaddr()) {
  usedAddrs.add(addr);
  const loginId = uid();
  createdIds.add(loginId);
  const password = 'fake-pass-123';
  const r = await call(
    signupRoute.POST,
    request('/api/auth/signup', 'POST', { body: { displayName: '테스트', loginId, password, agreeTerms: true }, addr }),
  );
  assert.equal(r.status, 201, r.text);
  const { rows } = await query('SELECT id FROM users WHERE login_id = $1', [loginId]);
  const id = String(rows[0].id);
  userIds.add(id);
  return { loginId, password, id, cookie: sidFrom(r.res), addr };
}

const feedbackRow = async (body) =>
  (await query('SELECT user_id, kind, body, page, lesson_id, level, ai FROM feedback WHERE body = $1', [body])).rows;
const attemptCount = async (key) =>
  (await query('SELECT count(*)::int AS n FROM login_attempts WHERE key = $1', [key])).rows[0].n;

test('익명 의견: 201 { ok: true }만, no-store, user_id null, 값은 정리해서 저장', async () => {
  const addr = uaddr();
  usedAddrs.add(addr);
  const lesson = [...lessonCatalog().keys()][0];
  const r = await send(addr, {
    kind: 'wrong',
    page: '/lessons/a?level=beginner#quiz',
    lessonId: lesson,
    level: 'beginner',
    ai: ['claude', 'chatgpt', 'claude', 'robot'],
  });
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(r.data, { ok: true });
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
  assert.ok(!r.text.includes(r.body), '응답에 본문을 되돌려 주지 않음');
  const rows = await feedbackRow(r.body);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    user_id: null,
    kind: 'wrong',
    body: r.body,
    page: '/lessons/a',
    lesson_id: lesson,
    level: 'beginner',
    ai: 'chatgpt,claude',
  });
  assert.equal(await attemptCount(feedbackIpKey(addr)), 1);
});

test('모르는 레슨·수준·AI는 null로 저장', async () => {
  const addr = uaddr();
  usedAddrs.add(addr);
  const r = await send(addr, { lessonId: 'no-such-lesson', level: 'expert', ai: 'robot' });
  assert.equal(r.status, 201, r.text);
  const [row] = await feedbackRow(r.body);
  assert.equal(row.lesson_id, null);
  assert.equal(row.level, null);
  assert.equal(row.ai, null);
});

test('잘못된 값은 400이고 저장·시도 기록 없음', async () => {
  const addr = uaddr();
  usedAddrs.add(addr);
  for (const bad of [{ kind: 'spam' }, { body: '   ' }, { body: '가'.repeat(1001) }, { page: 'https://example.com/' }, { page: '//example.com/' }]) {
    const r = await send(addr, bad);
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 40));
    assert.equal(r.res.headers.get('cache-control'), 'no-store');
  }
  const ok = await send(addr, { body: '가'.repeat(1000) });
  assert.equal(ok.status, 201);
  assert.equal(await attemptCount(feedbackIpKey(addr)), 1);
});

test('로그인 의견: user_id 연결, fb:ip·fb:user 키를 남긴다', async () => {
  const u = await newUser();
  const r = await send(u.addr, {}, { cookie: u.cookie });
  assert.equal(r.status, 201, r.text);
  const [row] = await feedbackRow(r.body);
  assert.equal(String(row.user_id), u.id);
  assert.equal(await attemptCount(feedbackIpKey(u.addr)), 1);
  assert.equal(await attemptCount(feedbackUserKey(u.id)), 1);
});

test('만료 세션으로 보낸 의견은 user_id null', async () => {
  const u = await newUser();
  const token = generateSessionToken();
  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() - interval '1 minute')`,
    [hashSessionToken(token), u.id],
  );
  const r = await send(u.addr, {}, { cookie: `${SESSION_COOKIE}=${token}` });
  assert.equal(r.status, 201, r.text);
  const [row] = await feedbackRow(r.body);
  assert.equal(row.user_id, null);
  assert.equal(await attemptCount(feedbackUserKey(u.id)), 0);
});

test('다른 출처·JSON 아님은 거부하고 저장하지 않음', async () => {
  const addr = uaddr();
  usedAddrs.add(addr);
  const cross = await send(addr, {}, { headers: { origin: 'https://evil.example' } });
  assert.equal(cross.status, 403);
  const noOrigin = await send(addr, {}, { headers: { origin: undefined } });
  assert.equal(noOrigin.status, 403);
  const form = await send(addr, {}, { headers: { 'content-type': 'text/plain' } });
  assert.equal(form.status, 415);
  for (const r of [cross, noOrigin, form]) assert.equal((await feedbackRow(r.body)).length, 0);
  assert.equal(await attemptCount(feedbackIpKey(addr)), 0);
});

test('익명 11번째는 429, 그래도 같은 주소의 로그인은 막히지 않음(키 격리)', async () => {
  const u = await newUser();
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await send(u.addr)).status);
  assert.deepEqual(statuses, [...Array(10).fill(201), 429]);
  const blocked = await send(u.addr);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.res.headers.get('retry-after')) >= 1);
  assert.equal((await feedbackRow(blocked.body)).length, 0);

  const li = await call(loginRoute.POST, request('/api/auth/login', 'POST', { body: { loginId: u.loginId, password: u.password }, addr: u.addr }));
  assert.equal(li.status, 200, li.text);
});

test('로그인 시도 초과(같은 주소 429)가 의견 보내기를 막지 않음', async () => {
  const addr = uaddr();
  usedAddrs.add(addr);
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    const loginId = uid('tfbx');
    createdIds.add(loginId);
    statuses.push((await call(loginRoute.POST, request('/api/auth/login', 'POST', { body: { loginId, password: 'wrong-pass-1' }, addr }))).status);
  }
  assert.equal(statuses.at(-1), 429);
  const r = await send(addr);
  assert.equal(r.status, 201, r.text);
});

test('주소 없는 익명 요청은 공용 fb:noaddr 키를 쓴다', async () => {
  await query('DELETE FROM login_attempts WHERE key = $1', [FEEDBACK_NOADDR_KEY]);
  const r = await send(undefined);
  assert.equal(r.status, 201, r.text);
  assert.equal(await attemptCount(FEEDBACK_NOADDR_KEY), 1);
});

test('탈퇴 직후: 의견은 연결만 끊기고, id: 기록만 지워지며 fb:user: 기록은 남는다', async () => {
  const u = await newUser();
  const r = await send(u.addr, {}, { cookie: u.cookie });
  assert.equal(r.status, 201);
  assert.ok((await attemptCount(idKey(u.loginId))) >= 1, '가입 시도로 id: 기록이 있다');
  const del = await call(meRoute.DELETE, request('/api/auth/me', 'DELETE', { body: { password: u.password }, cookie: u.cookie, addr: u.addr }));
  assert.equal(del.status, 200, del.text);
  assert.equal(await attemptCount(idKey(u.loginId)), 0);
  assert.equal(await attemptCount(feedbackUserKey(u.id)), 1);
  assert.equal(await attemptCount(feedbackIpKey(u.addr)), 1);
  const [row] = await feedbackRow(r.body);
  assert.equal(row.user_id, null);
  assert.equal(row.body, r.body);
});

test('기록된 지 24시간 지난 fb: 기록은 다음 제한 검사 때 지워진다', async () => {
  const addr = uaddr();
  usedAddrs.add(addr);
  const oldUser = `900000${randomBytes(3).readUIntBE(0, 3)}`;
  userIds.add(oldUser);
  const oldKeys = [feedbackUserKey(oldUser), feedbackIpKey(addr)];
  await query(`INSERT INTO login_attempts (key, at) SELECT k, now() - interval '25 hours' FROM unnest($1::text[]) AS k`, [oldKeys]);
  await query(`INSERT INTO login_attempts (key, at) VALUES ($1, now() - interval '23 hours')`, [feedbackUserKey(oldUser)]);
  assert.equal(await attemptCount(feedbackUserKey(oldUser)), 2);

  const other = uaddr();
  usedAddrs.add(other);
  const r = await send(other);
  assert.equal(r.status, 201);
  const left = await query('SELECT key FROM login_attempts WHERE key = ANY($1)', [oldKeys]);
  assert.deepEqual(left.rows.map((x) => x.key), [feedbackUserKey(oldUser)], '24시간 지난 행만 지워지고 23시간 된 행은 남음');
});
