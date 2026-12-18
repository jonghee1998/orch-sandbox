// 2.104.6 재발 방지: 상황판 실시간 주간 사용량 → 허브 메모(orch:claude-week) 쓰기.
// ① syncWeekMemo: 실패하면 다음 요청에서 다시(같은 값 최대 3번), 한 줄씩 순서대로, 낡은 값은 쓰지 않음, 생략은 성공이 아님
// ② writeWeekMemo: 쓰기 직전 허브를 다시 읽어 더 새 값 보존·확인 불능이면 쓰지 않음, 제한 시간
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoWrite, type WeekMemoWriteResult } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const BASE = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
/** checkedAt = BASE + min분 */
const R = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: new Date(BASE + min * 60_000).toISOString() });

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
function track<T>(p: Promise<T>) {
  const s: { settled: boolean; value?: T } = { settled: false };
  p.then((v) => { s.settled = true; s.value = v; });
  return s;
}

type Step = WeekMemoWriteResult | "throw" | Deferred<WeekMemoWriteResult | "throw">;
/** 가짜 write: plan을 하나씩 꺼내 결과로(없으면 true). 성공하면 가짜 저장소(stored)에 기록. 실행 중 개수도 잰다. */
function fakeWriter(stored: WeekReading | null = null) {
  const h = { calls: [] as WeekReading[], stored, running: 0, maxRunning: 0, plan: [] as Step[] };
  const write: WeekMemoWrite = async (r) => {
    h.calls.push(r);
    h.running++;
    h.maxRunning = Math.max(h.maxRunning, h.running);
    try {
      const step = h.plan.shift() ?? true;
      const res = typeof step === "object" ? await step.promise : step;
      if (res === "throw") throw new Error("boom");
      if (res === true || res === "written") h.stored = r;
      return res;
    } finally {
      h.running--;
    }
  };
  return { h, write };
}
const keyOf = (r: WeekReading) => `${r.pct}|${Date.parse(r.resetsAt)}`;

test.beforeEach(() => resetWeekMemoSyncForTest());

test("실패 뒤 같은 checkedAt 재호출 → write 2번째(failed→written), 성공 뒤 reused·write 0회", async () => {
  const { h, write } = fakeWriter();
  h.plan.push(false);
  const a = R(63, 0);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(h.calls.length, 1);
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(h.calls.length, 2);
  assert.equal(await syncWeekMemo(a, write), "reused");
  assert.equal(await syncWeekMemo({ ...a }, write), "reused");
  assert.equal(h.calls.length, 2, "성공 뒤 추가 호출 0회");
  assert.deepEqual(h.stored, a);
});

test("false 3회 뒤 4번째 호출은 write 0회·failed", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { h, write } = fakeWriter();
  h.plan.push(false, false, false);
  const a = R(63, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(h.calls.length, 3, "첫 시도 포함 3번까지는 씀");
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(h.calls.length, 3, "4번째부터 write 0회");
});

test("write throw → failed, 다음 호출에서 재시도", async () => {
  const { h, write } = fakeWriter();
  h.plan.push("throw");
  const a = R(63, 0);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(weekMemoSyncStateForTest().doneKey, null, "예외를 성공으로 치지 않음");
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(h.calls.length, 2);
});

test("더 새 checkedAt이면 시도 횟수 초기화(3회 실패 뒤 새 값은 write)", async () => {
  const { h, write } = fakeWriter();
  h.plan.push(false, false, false);
  const a = R(63, 0);
  for (let i = 0; i < 3; i++) await syncWeekMemo(a, write);
  assert.equal(await syncWeekMemo(a, write), "failed");
  const b = R(63, 1);
  h.plan.push(false, false);
  assert.equal(await syncWeekMemo(b, write), "failed");
  assert.equal(await syncWeekMemo(b, write), "failed");
  assert.equal(await syncWeekMemo(b, write), "written", "새 checkedAt은 다시 3번");
  assert.equal(h.calls.length, 6);
  assert.deepEqual(h.stored, b);
});

test("동시 두 호출(같은 checkedAt) → write 1회, 둘 다 written", async () => {
  const { h, write } = fakeWriter();
  const a = R(63, 0);
  const out = await Promise.all([syncWeekMemo(a, write), syncWeekMemo({ ...a }, write)]);
  assert.deepEqual(out, ["written", "written"]);
  assert.equal(h.calls.length, 1);
});

test("순서 보장: 낡은 A 지연 중 새 B → A→B 순서, 최종 B, 동시 실행 없음", async () => {
  const { h, write } = fakeWriter();
  const dA = deferred<WeekMemoWriteResult | "throw">();
  h.plan.push(dA);
  const a = R(61, 0), b = R(62, 1);
  const pa = syncWeekMemo(a, write);
  await flush();
  assert.equal(h.calls.length, 1, "A 쓰기 시작");
  const pb = syncWeekMemo(b, write);
  const pb2 = syncWeekMemo({ ...b }, write); // 예약됐지만 아직 시작 전인 B에 같은 호출 → 합류
  await flush();
  assert.equal(h.calls.length, 1, "A가 끝나기 전에는 B를 시작하지 않음");
  dA.resolve(true);
  assert.deepEqual(await Promise.all([pa, pb, pb2]), ["written", "written", "written"]);
  assert.deepEqual(h.calls, [a, b], "호출 순서 A→B, B는 1회");
  assert.deepEqual(h.stored, b, "마지막 기록 = 새 값");
  assert.equal(h.maxRunning, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 뒤 A는 write 0회 stale, 대기 중 A도 stale", async () => {
  const { h, write } = fakeWriter();
  const a = R(61, 0), b = R(62, 1);
  assert.equal(await syncWeekMemo(b, write), "written");
  assert.equal(await syncWeekMemo(a, write), "stale");
  assert.deepEqual(h.calls, [b]);
  assert.deepEqual(h.stored, b);

  resetWeekMemoSyncForTest();
  const w = fakeWriter();
  const dX = deferred<WeekMemoWriteResult | "throw">();
  w.h.plan.push(dX);
  const x = R(60, -10);
  const px = syncWeekMemo(x, w.write);
  await flush();
  const pa = syncWeekMemo(a, w.write); // X 뒤에서 대기(아직 write 전)
  await flush();
  const pb = syncWeekMemo(b, w.write); // 더 새 B 등록 → 대기 중 A 취소
  dX.resolve(true);
  assert.deepEqual(await Promise.all([px, pa, pb]), ["written", "stale", "written"]);
  assert.deepEqual(w.h.calls, [x, b], "A는 write 0회");
  assert.deepEqual(w.h.stored, b);
  assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(b)]: 1 }, "취소된 A는 횟수에 안 셈");
});

test("상한: B 3회 실패 뒤 낡은 A는 stale, B 상태 그대로", async () => {
  const { h, write } = fakeWriter();
  h.plan.push(false, false, false);
  const a = R(61, 0), b = R(62, 1);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(b, write), "failed");
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(a, write), "stale");
  assert.deepEqual(weekMemoSyncStateForTest(), before, "B의 시도 횟수·상태 그대로");
  assert.equal(before.attempts[keyOf(b)], 3);
  assert.equal(await syncWeekMemo(b, write), "failed", "B는 여전히 상한");
  assert.equal(h.calls.length, 3);
});

test("stale도 최신 쓰기를 기다림(B 성공·실패)", async () => {
  for (const result of [true, false] as const) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeWriter();
    const dB = deferred<WeekMemoWriteResult | "throw">();
    h.plan.push(dB);
    const a = R(61, 0), b = R(62, 1);
    const pb = syncWeekMemo(b, write);
    await flush();
    const sa = track(syncWeekMemo(a, write));
    await flush();
    assert.equal(sa.settled, false, `B(${result}) 풀리기 전에는 A가 settle하지 않음`);
    dB.resolve(result);
    assert.equal(await pb, result ? "written" : "failed");
    await flush();
    assert.equal(sa.settled, true);
    assert.equal(sa.value, "stale");
    assert.deepEqual(h.calls, [b]);
  }
});

test("awaitWeekMemoIdle: 지연 중에는 settle 안 하고 성공·실패 뒤 settle, 쓰기 없으면 즉시", async () => {
  const idle0 = track(awaitWeekMemoIdle());
  await flush(1);
  assert.equal(idle0.settled, true, "쓰기 없으면 즉시");
  for (const result of [true, false, "throw"] as const) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeWriter();
    const d = deferred<WeekMemoWriteResult | "throw">();
    h.plan.push(d);
    const p = syncWeekMemo(R(63, 0), write);
    await flush();
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false, `${result}: 쓰기 지연 중에는 settle 안 함`);
    d.resolve(result);
    await p;
    await flush();
    assert.equal(idle.settled, true, `${result}: 풀린 뒤 settle(reject 없음)`);
    assert.equal(h.calls.length, 1, "새 쓰기를 시작하지 않음");
  }
  // 기다림이 끝난 뒤 새 쓰기가 들어오면: 이미 끝난 기다림은 그대로, 다시 부르면 새 쓰기를 기다림
  resetWeekMemoSyncForTest();
  const { h, write } = fakeWriter();
  await awaitWeekMemoIdle();
  const d = deferred<WeekMemoWriteResult | "throw">();
  h.plan.push(d);
  const p = syncWeekMemo(R(63, 5), write);
  const idle2 = track(awaitWeekMemoIdle());
  await flush();
  assert.equal(idle2.settled, false, "새로 부른 기다림은 새 쓰기를 기다림");
  d.resolve(true);
  await p;
  await flush();
  assert.equal(idle2.settled, true);
});

test("skip=same (i) 새 B same 뒤 낡은 A stale, skipped 뒤 B skip 없으면 write", async () => {
  const { h, write } = fakeWriter(R(60, -10)); // 저장된 메모 60%
  const a = R(61, 0), b = R(60, 1);
  assert.equal(await syncWeekMemo(b, write, { skip: "same" }), "skipped");
  assert.equal(h.calls.length, 0);
  assert.equal(await syncWeekMemo(a, write), "stale");
  assert.equal(h.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().doneKey, null, "생략은 done을 만들지 않음");
  assert.equal(await syncWeekMemo(b, write), "written", "reused가 아니라 write");
  assert.deepEqual(h.calls, [b]);
});

test("skip=same (ii) A 진행 중 B same → B write, A→B", async () => {
  const { h, write } = fakeWriter(R(60, -10));
  const dA = deferred<WeekMemoWriteResult | "throw">();
  h.plan.push(dA);
  const a = R(61, 0), b = R(60, 1);
  const pa = syncWeekMemo(a, write);
  await flush();
  const pb = syncWeekMemo(b, write, { skip: "same" });
  await flush();
  dA.resolve(true);
  assert.equal(await pa, "written");
  assert.equal(await pb, "written");
  assert.deepEqual(h.calls, [a, b]);
  assert.deepEqual(h.stored, b, "마지막 기록 = B(60%)");
});

test("skip=same (iii) A 성공 뒤 B same → B write", async () => {
  const { h, write } = fakeWriter(R(60, -10));
  const a = R(61, 0), b = R(60, 1);
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(await syncWeekMemo(b, write, { skip: "same" }), "written");
  assert.deepEqual(h.calls, [a, b]);
  assert.deepEqual(h.stored, b);
});

test("skip=same (iv) 복구 쓰기 실패 뒤 B same 재요청 → write", async () => {
  const { h, write } = fakeWriter(R(60, -10));
  const a = R(61, 0), b = R(60, 1);
  assert.equal(await syncWeekMemo(a, write), "written");
  h.plan.push(false);
  assert.equal(await syncWeekMemo(b, write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(b, write, { skip: "same" }), "written", "lastOk=false라 skipped가 아님");
  assert.deepEqual(h.calls, [a, b, b]);
  assert.deepEqual(h.stored, b);
  assert.equal(await syncWeekMemo(b, write, { skip: "same" }), "skipped", "마지막 쓰기가 같은 값으로 성공한 뒤에는 생략");
  assert.equal(h.calls.length, 3);
});

test("skip=same 같은 값 B 진행 중이면 합류", async () => {
  const { h, write } = fakeWriter();
  const d = deferred<WeekMemoWriteResult | "throw">();
  h.plan.push(d);
  const b = R(60, 1);
  const p1 = syncWeekMemo(b, write);
  await flush();
  assert.equal(weekMemoSyncStateForTest().lastWrite?.ok, null, "앞선 쓰기 진행 중");
  const p2 = track(syncWeekMemo({ ...b }, write, { skip: "same" }));
  await flush();
  assert.equal(p2.settled, false, "skipped로 바로 끝나지 않음");
  d.resolve(true);
  assert.equal(await p1, "written");
  await flush();
  assert.equal(p2.value, "written", "합류해 같은 결과");
  assert.equal(h.calls.length, 1);
});

test("skip=newer (v) 항상 write 0회 skipped, 엔진 C 그대로", async () => {
  const { h, write } = fakeWriter();
  const a = R(60, 0);
  assert.equal(await syncWeekMemo(a, write), "written");
  const c = R(80, 5);
  h.stored = c; // 엔진이 더 새 C(80%)를 기록
  const b = R(61, 2);
  assert.equal(await syncWeekMemo(b, write, { skip: "newer" }), "skipped");
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.stored, c);
  // lastWrite 없음·실패 뒤에도 항상 0회
  resetWeekMemoSyncForTest();
  assert.equal(await syncWeekMemo(b, write, { skip: "newer" }), "skipped");
  h.plan.push(false);
  assert.equal(await syncWeekMemo(R(61, 3), write), "failed");
  assert.equal(await syncWeekMemo(R(62, 4), write, { skip: "newer" }), "skipped");
  assert.equal(h.calls.length, 2);
  assert.equal(weekMemoSyncStateForTest().doneKey, null);
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C, 시도 횟수", async () => {
  for (const result of [true, false] as const) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeWriter();
    const dA = deferred<WeekMemoWriteResult | "throw">();
    h.plan.push(dA);
    const a = R(61, 0), b = R(62, 1), c = R(63, 2);
    const pa = syncWeekMemo(a, write);
    await flush();
    const pb = syncWeekMemo(b, write);
    await flush();
    const pc = syncWeekMemo(c, write);
    dA.resolve(result);
    assert.deepEqual(await Promise.all([pa, pb, pc]), [result ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(h.calls, [a, c], "B는 write 0회");
    assert.deepEqual(h.stored, c, "최종 메모 = C");
    const st = weekMemoSyncStateForTest();
    assert.deepEqual(st.attempts, { [keyOf(c)]: 1 }, "C 시도 1회, 취소된 B는 횟수 없음");
    assert.equal(st.doneKey, keyOf(c));
  }
});

test("같은 checkedAt 다른 값: 진행 중 두 순서", async () => {
  for (const [first, second] of [[R(61, 0), R(62, 0)], [R(62, 0), R(61, 0)]]) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeWriter();
    const d = deferred<WeekMemoWriteResult | "throw">();
    h.plan.push(d);
    const p1 = syncWeekMemo(first, write);
    await flush();
    const p2 = syncWeekMemo(second, write);
    await flush();
    assert.equal(h.calls.length, 1, "진행 중 Promise에 합류하지 않고 줄 섬");
    d.resolve(true);
    assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
    assert.deepEqual(h.calls, [first, second]);
    assert.deepEqual(h.stored, second, "나중에 등록된 값 채택");
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(first)]: 1, [keyOf(second)]: 1 }, "횟수 공유 안 함");
  }
});

test("같은 checkedAt 다른 값: 성공 후 두 순서", async () => {
  for (const [first, second] of [[R(61, 0), R(62, 0)], [R(62, 0), R(61, 0)]]) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeWriter();
    assert.equal(await syncWeekMemo(first, write), "written");
    assert.equal(await syncWeekMemo(second, write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.deepEqual(h.stored, second);
    assert.equal(await syncWeekMemo(first, write), "written", "메모가 second로 바뀌었으니 first도 reused 아님");
    assert.deepEqual(h.calls, [first, second, first]);
    assert.equal(await syncWeekMemo(first, write), "reused");
  }
});

test("같은 checkedAt 다른 값: 실패 후 두 순서", async () => {
  for (const [first, second] of [[R(61, 0), R(62, 0)], [R(62, 0), R(61, 0)]]) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeWriter();
    h.plan.push(false);
    assert.equal(await syncWeekMemo(first, write), "failed");
    assert.equal(await syncWeekMemo(second, write), "written");
    assert.deepEqual(h.stored, second);
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(first)]: 1, [keyOf(second)]: 1 });
  }
  // first 성공 → second 실패(메모가 바뀌었는지 모름) → first 다시: reused가 아니라 다시 씀
  for (const [first, second] of [[R(61, 0), R(62, 0)], [R(62, 0), R(61, 0)]]) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeWriter();
    assert.equal(await syncWeekMemo(first, write), "written");
    h.plan.push(false);
    assert.equal(await syncWeekMemo(second, write), "failed");
    assert.equal(weekMemoSyncStateForTest().doneKey, null, "실패한 쓰기 뒤에는 어떤 값도 성공으로 치지 않음");
    assert.equal(await syncWeekMemo(first, write), "written");
    assert.deepEqual(h.calls, [first, second, first]);
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A 더 시도 안 함, 역순, 새 checkedAt 초기화", async () => {
  for (const [x, y] of [[R(61, 0), R(62, 0)], [R(62, 0), R(61, 0)]]) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeWriter();
    h.plan.push(false, false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(x, write), "failed");
    assert.equal(await syncWeekMemo(y, write), "failed", "y 첫 시도는 함");
    assert.equal(h.calls.length, 4);
    assert.equal(await syncWeekMemo(x, write), "failed");
    assert.equal(h.calls.length, 4, "번갈아도 x는 더 시도 안 함");
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(x)]: 3, [keyOf(y)]: 1 });
    const x2 = { ...x, checkedAt: new Date(Date.parse(x.checkedAt) + 60_000).toISOString() };
    assert.equal(await syncWeekMemo(x2, write), "written", "더 새 checkedAt에서는 횟수 초기화");
    assert.equal(h.calls.length, 5);
  }
});

test("write가 skipped(허브 더 새 값 보존) → skipped, done 안 바뀜, 기록·횟수 그대로; 같은 값 다시 요청", async () => {
  const { h, write } = fakeWriter();
  const a = R(61, 0), b = R(62, 1);
  assert.equal(await syncWeekMemo(a, write), "written");
  const before = weekMemoSyncStateForTest();
  h.plan.push("skipped");
  assert.equal(await syncWeekMemo(b, write), "skipped");
  const st = weekMemoSyncStateForTest();
  assert.equal(st.doneKey, null, "done 표시 안 함");
  assert.deepEqual(st.lastWrite, before.lastWrite, "실제 쓰기 기록 그대로(A 성공)");
  assert.deepEqual(st.attempts, { [keyOf(b)]: 0 }, "시도 횟수 그대로");
  h.plan.push("skipped", "skipped", "skipped");
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(b, write), "skipped", "같은 값 다시 요청하면 다시 확인(상한에 안 셈)");
  assert.equal(await syncWeekMemo(b, write), "written", "엔진 값이 사라지면 씀");
  assert.equal(h.calls.length, 6);
});

// ---------------------------------------------------------------- writeWeekMemo (허브 재조회·제한 시간)

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const LABEL_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const DAY = 24 * 3600_000;
const live = (pct: number, checkedMs = 0, resetMs = 2 * DAY): WeekReading => ({ pct, resetsAt: new Date(Date.now() + resetMs).toISOString(), checkedAt: new Date(Date.now() + checkedMs).toISOString() });

/** 가짜 허브: memo undefined = 라벨 없음. status[method]로 응답 코드 강제, hang에 넣은 method는 signal이 끊을 때까지 응답 없음(1번씩), hold[method]는 응답만 늦춤. */
function fakeHub(memo?: string | null) {
  const hub = {
    memo,
    calls: [] as { method: string; path: string }[],
    status: {} as Record<string, number>,
    hang: [] as string[],
    hold: {} as Record<string, Deferred<void>>,
    raw: undefined as string | undefined,
    aborted: 0,
  };
  const json = (status: number, j: unknown = {}) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const u = new URL(String(url));
    hub.calls.push({ method, path: u.pathname });
    const i = hub.hang.indexOf(method);
    if (i >= 0) {
      hub.hang.splice(i, 1);
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => { hub.aborted++; reject(new DOMException("aborted", "AbortError")); }));
    }
    let res: Response;
    if (hub.status[method]) res = json(hub.status[method]);
    else if (method === "GET") res = hub.raw !== undefined ? new Response(hub.raw, { status: 200 }) : hub.memo === undefined ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: hub.memo });
    else if (method === "PATCH") {
      if (hub.memo === undefined) res = json(404, { message: "Not Found" });
      else { hub.memo = JSON.parse(String(init!.body)).description; res = json(200); }
    } else if (method === "POST") { hub.memo = JSON.parse(String(init!.body)).description; res = json(201); }
    else res = json(404);
    const d = hub.hold[method];
    if (d) { delete hub.hold[method]; await d.promise; }
    return res;
  }) as typeof fetch;
  const writes = () => hub.calls.filter((c) => c.method !== "GET");
  return { hub, f, writes };
}

test("writeWeekMemo: 쓰기 토큰 없으면 호출 0회 failed", async () => {
  const { hub, f } = fakeHub();
  assert.equal(await writeWeekMemo(live(63), {}, f), "failed");
  assert.equal(await writeWeekMemo(live(63), { GITHUB_READ_TOKEN: "ghp_read_only" }, f), "failed");
  assert.equal(hub.calls.length, 0);
});

test("writeWeekMemo: PATCH 404 뒤 POST 실패 → failed", async () => {
  const { hub, f } = fakeHub();
  hub.status.POST = 500;
  assert.equal(await writeWeekMemo(live(63), ENV, f), "failed");
  assert.deepEqual(hub.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(hub.memo, undefined);
});

test("writeWeekMemo: 허브 읽기 404면 쓰기 1회(POST), 빈 description이면 쓰기 1회, 지난 메모면 덮어쓰기 1회", async () => {
  const r = live(63);
  const none = fakeHub();
  assert.equal(await writeWeekMemo(r, ENV, none.f), "written");
  assert.deepEqual(none.writes().map((c) => c.method), ["PATCH", "POST"], "PATCH 404 → POST 생성");
  assert.equal(none.writes().filter((c) => c.method === "POST").length, 1);
  assert.equal(none.hub.memo, weekMemo(r));
  for (const empty of ["", "  ", null]) {
    const e = fakeHub(empty);
    assert.equal(await writeWeekMemo(r, ENV, e.f), "written", JSON.stringify(empty));
    assert.equal(e.writes().length, 1);
    assert.equal(e.hub.memo, weekMemo(r));
  }
  // 정상 형식이지만 초기화 시각이 지난 메모(확인 시각이 더 늦어도 엔진이 안 쓰는 값) → 덮어씀
  const expired = fakeHub(weekMemo({ pct: 90, resetsAt: new Date(Date.now() - 3600_000).toISOString(), checkedAt: new Date(Date.now() + 60_000).toISOString() }));
  assert.equal(await writeWeekMemo(r, ENV, expired.f), "written");
  assert.equal(expired.writes().length, 1);
  assert.equal(expired.hub.memo, weekMemo(r));
  // 정상·유효하지만 더 오래된 메모 → 덮어씀
  const older = fakeHub(weekMemo(live(50, -10 * 60_000)));
  assert.equal(await writeWeekMemo(r, ENV, older.f), "written");
  assert.equal(older.hub.memo, weekMemo(r));
});

test("writeWeekMemo: 200이지만 description 없음·타입 틀림·JSON 예외·잘못된 메모 → 쓰기 0회 failed", async () => {
  const r = live(63);
  for (const raw of [JSON.stringify({ name: WEEKLY_MEMO_LABEL }), JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 5 }), JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: { x: 1 } }), "{not json", "null", "[]"]) {
    const { hub, f, writes } = fakeHub();
    hub.raw = raw;
    assert.equal(await writeWeekMemo(r, ENV, f), "failed", raw);
    assert.equal(writes().length, 0, raw);
  }
  for (const bad of ["7일 6", "7일 63% · 초기화 x · 확인 y", "아무 글"]) {
    const { hub, f, writes } = fakeHub(bad);
    assert.equal(await writeWeekMemo(r, ENV, f), "failed", bad);
    assert.equal(writes().length, 0, bad);
    assert.equal(hub.memo, bad);
  }
});

test("writeWeekMemo: 허브 읽기 500 → 쓰기 0회 failed, 더 새 허브 메모 보존 → skipped", async () => {
  const r = live(63);
  const c = weekMemo(live(80, 2 * 60_000));
  const err = fakeHub(c);
  err.hub.status.GET = 500;
  assert.equal(await writeWeekMemo(r, ENV, err.f), "failed");
  assert.equal(err.writes().length, 0);
  assert.equal(err.hub.memo, c);
  const newer = fakeHub(c);
  assert.equal(await writeWeekMemo(r, ENV, newer.f), "skipped");
  assert.equal(newer.writes().length, 0);
  assert.equal(newer.hub.memo, c, "엔진이 쓴 더 새 값 그대로");
  // 그새 더 새 값이 등록됐으면(current() false) 쓰지 않음
  const sup = fakeHub();
  assert.equal(await writeWeekMemo(r, ENV, sup.f, { current: () => false }), "skipped");
  assert.equal(sup.writes().length, 0);
});

test("제한 시간: 응답 없는 재조회는 중단되어 failed, 뒤이은 쓰기와 POST는 진행", { timeout: 5000 }, async () => {
  const { hub, f } = fakeHub();
  hub.hang.push("GET");
  const w: WeekMemoWrite = (x, ctx) => writeWeekMemo(x, ENV, f, { timeoutMs: 30, current: ctx.current });
  const a = live(61, -60_000), b = live(62);
  const pa = syncWeekMemo(a, w);
  await flush();
  const pb = syncWeekMemo(b, w);
  assert.equal(await pa, "failed");
  assert.equal(hub.aborted, 1, "signal로 중단됨");
  assert.equal(await pb, "written");
  assert.deepEqual(hub.calls.map((c) => c.method), ["GET", "GET", "PATCH", "POST"]);
  assert.equal(hub.memo, weekMemo(b));
});

test("제한 시간: PATCH 응답 없음 → failed, POST 안 함", { timeout: 5000 }, async () => {
  const { hub, f } = fakeHub(weekMemo(live(50, -10 * 60_000)));
  hub.hang.push("PATCH");
  assert.equal(await writeWeekMemo(live(63), ENV, f, { timeoutMs: 30 }), "failed");
  assert.equal(hub.aborted, 1);
  assert.deepEqual(hub.calls.map((c) => c.method), ["GET", "PATCH"]);
});

test("대기 중 엔진 갱신: B가 A 뒤에서 기다리는 동안 엔진이 더 새 C → B skipped, C 그대로", async () => {
  const { hub, f, writes } = fakeHub(weekMemo(live(50, -10 * 60_000)));
  const w: WeekMemoWrite = (x, ctx) => writeWeekMemo(x, ENV, f, { current: ctx.current });
  const hold = deferred<void>();
  hub.hold.PATCH = hold;
  const a = live(61, -2 * 60_000), b = live(62, -60_000);
  const pa = syncWeekMemo(a, w);
  await flush();
  const pb = syncWeekMemo(b, w);
  await flush();
  const c = weekMemo(live(70, 60_000));
  hub.memo = c; // A의 PATCH가 반영된 뒤, 응답 전 엔진이 더 새 C를 씀
  const before = weekMemoSyncStateForTest();
  hold.resolve();
  assert.equal(await pa, "written");
  assert.equal(await pb, "skipped");
  assert.equal(hub.memo, c, "더 새 엔진 값을 덮지 않음");
  assert.equal(writes().length, 1, "PATCH는 A의 1회뿐");
  const st = weekMemoSyncStateForTest();
  assert.equal(st.doneKey, null);
  assert.equal(st.attempts[keyOf(b)], 0);
  assert.equal(before.lastWrite?.reading, a);
  assert.equal(st.lastWrite?.reading, a);
  assert.equal(st.lastWrite?.ok, true, "실제 쓰기 기록은 A 성공 그대로");
  // 같은 값 다시 요청 → 다시 확인해 여전히 보존
  assert.equal(await syncWeekMemo(b, w), "skipped");
  assert.equal(writes().length, 1);
  assert.equal(hub.memo, c);
});

test("실제 쓰기 직전 최신 등록 재검사: A 재조회 지연 → B same 등록 → A 쓰기 0회, 메모 보존", async () => {
  const m = weekMemo(live(60, -10 * 60_000));
  const { hub, f, writes } = fakeHub(m);
  const w: WeekMemoWrite = (x, ctx) => writeWeekMemo(x, ENV, f, { current: ctx.current });
  const hold = deferred<void>();
  hub.hold.GET = hold;
  const a = live(61, -2 * 60_000), b = live(60, -60_000);
  const pa = syncWeekMemo(a, w);
  await flush();
  assert.equal(hub.calls.length, 1, "A 재조회 시작");
  const pb = syncWeekMemo(b, w, { skip: "same" });
  hold.resolve();
  assert.equal(await pa, "stale", "재조회 뒤 PATCH 직전 더 새 B가 보여 A는 안 씀");
  assert.equal(await pb, "skipped", "이 프로세스가 실제로 쓴 적 없으니 같은 값 B는 생략");
  assert.equal(writes().length, 0, "PATCH·POST 0회");
  assert.equal(hub.memo, m, "메모 문자열 그대로");
  assert.equal(weekMemoSyncStateForTest().lastWrite, null);
});
