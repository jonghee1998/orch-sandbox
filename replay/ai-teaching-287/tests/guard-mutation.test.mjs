// lib/auth/http.ts guardMutation 본문 상한 검사(DB 없이).
// 기본 상한 8 KiB 그대로, Content-Length가 크면 읽지 않고 413, 헤더 없는 스트림은 상한을 넘는 순간 멈추고 취소.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BODY_BYTES, guardMutation } from '../lib/auth/http.ts';
import { sessionTicket, ticketMatches } from '../lib/auth/ticket.ts';

const BASE = 'http://localhost:3000';
const H = { origin: BASE, 'content-type': 'application/json' };

/** 청크를 하나씩 내주며 당긴 횟수와 취소 여부를 기록하는 스트림 */
function countingStream(chunks) {
  const stats = { pulled: 0, cancelled: false };
  let i = 0;
  const stream = new ReadableStream(
    {
      pull(controller) {
        stats.pulled++;
        if (i < chunks.length) controller.enqueue(chunks[i++]);
        else controller.close();
      },
      cancel() {
        stats.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, stats };
}
const enc = new TextEncoder();
const streamReq = (stream, headers = H) =>
  new Request(`${BASE}/api/me/import`, { method: 'POST', headers, body: stream, duplex: 'half' });

test('기본 상한은 8 KiB 그대로', async () => {
  assert.equal(MAX_BODY_BYTES, 8192);
  const fits = JSON.stringify({ a: 'x'.repeat(MAX_BODY_BYTES - 10) });
  const ok = await guardMutation(new Request(`${BASE}/x`, { method: 'POST', headers: H, body: fits }));
  assert.ok('body' in ok);
  const big = JSON.stringify({ a: 'x'.repeat(MAX_BODY_BYTES) });
  const r = await guardMutation(new Request(`${BASE}/x`, { method: 'POST', headers: H, body: big }));
  assert.equal(r.response.status, 413);
  assert.equal(r.response.headers.get('cache-control'), 'no-store');
  // maxBytes를 주면 그 상한
  const r2 = await guardMutation(new Request(`${BASE}/x`, { method: 'POST', headers: H, body: big }), { maxBytes: 64 * 1024 });
  assert.ok('body' in r2);
});

test('Content-Length가 상한보다 크면 본문을 읽지 않고 413', async () => {
  const { stream, stats } = countingStream([enc.encode('{}')]);
  const req = streamReq(stream, { ...H, 'content-length': String(MAX_BODY_BYTES + 1) });
  const r = await guardMutation(req);
  assert.equal(r.response.status, 413);
  assert.equal(stats.pulled, 0, '한 번도 당기지 않음');
  assert.equal(req.bodyUsed, false);
});

test('Content-Length 없는 스트림이 상한을 넘으면 413, 넘긴 청크 뒤로 더 당기지 않고 취소', async () => {
  const chunk = enc.encode('x'.repeat(1000));
  const chunks = Array.from({ length: 50 }, () => chunk); // 50 KB
  const { stream, stats } = countingStream(chunks);
  const r = await guardMutation(streamReq(stream), { maxBytes: 4500 });
  assert.equal(r.response.status, 413);
  // 1000바이트 청크 5개째(5000 > 4500)에서 멈춤
  assert.equal(stats.pulled, 5);
  assert.equal(stats.cancelled, true);
});

test('상한 안 스트림(여러 청크·멀티바이트 경계)은 정상 파싱', async () => {
  const text = JSON.stringify({ name: '테스트 이름', list: [1, 2, 3] });
  const bytes = enc.encode(text);
  // 한글 글자 가운데에서 청크를 자른다
  const cut = bytes.indexOf(0xed) + 1;
  const { stream, stats } = countingStream([bytes.slice(0, cut), bytes.slice(cut)]);
  const r = await guardMutation(streamReq(stream));
  assert.deepEqual(r.body, { name: '테스트 이름', list: [1, 2, 3] });
  assert.equal(stats.cancelled, false);
});

test('검사 순서: 다른 출처 403·JSON 아님 415가 본문 읽기보다 먼저', async () => {
  const s1 = countingStream([enc.encode('x'.repeat(100000))]);
  const r1 = await guardMutation(streamReq(s1.stream, { ...H, origin: 'https://evil.example' }));
  assert.equal(r1.response.status, 403);
  assert.equal(s1.stats.pulled, 0);
  const s2 = countingStream([enc.encode('x'.repeat(100000))]);
  const r2 = await guardMutation(streamReq(s2.stream, { origin: BASE, 'content-type': 'text/plain' }));
  assert.equal(r2.response.status, 415);
  assert.equal(s2.stats.pulled, 0);
  // 상한 안이지만 JSON이 아니면 400, 배열도 400
  const r3 = await guardMutation(new Request(`${BASE}/x`, { method: 'POST', headers: H, body: '{bad' }));
  assert.equal(r3.response.status, 400);
  const r4 = await guardMutation(new Request(`${BASE}/x`, { method: 'POST', headers: H, body: '[1]' }));
  assert.equal(r4.response.status, 400);
});

test('세션 티켓: token_hash마다 다르고, 같은 값만 맞음', () => {
  const a = sessionTicket('a'.repeat(64));
  const b = sessionTicket('b'.repeat(64));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);
  assert.notEqual(a, 'a'.repeat(64), 'token_hash 그대로가 아님');
  assert.equal(ticketMatches(a, 'a'.repeat(64)), true);
  assert.equal(ticketMatches(b, 'a'.repeat(64)), false);
  assert.equal(ticketMatches(undefined, 'a'.repeat(64)), false);
  assert.equal(ticketMatches('', 'a'.repeat(64)), false);
});
