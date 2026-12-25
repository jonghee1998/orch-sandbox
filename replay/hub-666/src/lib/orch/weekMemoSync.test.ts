// 2.104.6 실시간 사용량 메모 쓰기 — 재시도·순서·낡은 값 배제(weekMemoSync.ts)와 쓰기 직전 재조회(github.ts writeWeekMemo).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoWrite, type WeekMemoWriteResult } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { weekMemo, type WeekReading } from "./weeklyLock";

beforeEach(() => resetWeekMemoSyncForTest());

const T0 = Date.now() - 60_000;
const RESET = new Date(T0 + 3 * 24 * 3600_000).toISOString();
/** pct 값을 T0 + sec 초에 확인한 기록 */
const R = (pct: number, sec: number): WeekReading => ({ pct, resetsAt: RESET, checkedAt: new Date(T0 + sec * 1000).toISOString() });
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
type Step = boolean | WeekMemoWriteResult | Error | Promise<boolean>;

/** 가짜 저장소: 쓰기마다 steps 를 하나씩 쓴다(없으면 성공). */
function store(...steps: Step[]) {
  const s = { memo: null as WeekReading | null, log: [] as number[], running: 0, maxRunning: 0, steps };
  const write: WeekMemoWrite = async (r) => {
    s.log.push(r.pct);
    s.maxRunning = Math.max(s.maxRunning, ++s.running);
    try {
      const step = await (s.steps.shift() ?? true);
      if (step instanceof Error) throw step;
      if (step === true || step === "written") s.memo = r;
      return step;
    } finally { s.running--; }
  };
  return { s, write };
}
/** 끝났는지 볼 수 있는 Promise */
function watch<T>(p: Promise<T>) {
  const w = { done: false, p };
  void p.then(() => { w.done = true; });
  return w;
}

test("2.104.6 실패(false·throw) 뒤 같은 값을 다시 쓰고, 성공 뒤에는 쓰지 않는다(reused)", async () => {
  for (const bad of [false, "failed" as const, new Error("boom")]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store(bad);
    assert.equal(await syncWeekMemo(R(60, 0), write), "failed");
    assert.equal(await syncWeekMemo(R(60, 0), write), "written");
    assert.equal(await syncWeekMemo(R(60, 0), write), "reused");
    assert.equal(s.log.length, 2);
  }
});

test("2.104.6 같은 값은 3번까지만, 더 새 checkedAt 이면 다시 3번 · 확인 시각을 모르는 값은 쓰지 않음", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = store(...Array<boolean>(6).fill(false));
  for (const sec of [0, 1]) {
    for (let i = 0; i < 5; i++) assert.equal(await syncWeekMemo(R(60, sec), write), "failed");
    assert.equal(s.log.length, 3 * (sec + 1));
  }
  assert.equal(await syncWeekMemo({ ...R(60, 2), checkedAt: "?" }, write), "failed");
  assert.equal(s.log.length, 6);
});

test("2.104.6 동시 요청(같은 checkedAt·같은 값) → 쓰기 1회, 둘 다 written", async () => {
  const { s, write } = store();
  assert.deepEqual(await Promise.all([syncWeekMemo(R(60, 0), write), syncWeekMemo(R(60, 0), write)]), ["written", "written"]);
  assert.equal(s.log.length, 1);
});

test("2.104.6 순서: 낡은 값 쓰기가 늦어도 새 값이 뒤에 쓰이고, 동시에 실행되지 않으며, 새 값 뒤의 낡은 값은 stale", async () => {
  const hold = deferred<boolean>();
  const { s, write } = store(hold.promise);
  const a = syncWeekMemo(R(61, 0), write);
  await settle();
  const b = syncWeekMemo(R(60, 1), write);
  await settle();
  assert.deepEqual(s.log, [61]);
  hold.resolve(true);
  assert.deepEqual(await Promise.all([a, b]), ["written", "written"]);
  assert.deepEqual(s.log, [61, 60]);
  assert.equal(s.maxRunning, 1);
  assert.equal(await syncWeekMemo(R(61, 0), write), "stale");
  assert.deepEqual([s.log.length, s.memo], [2, R(60, 1)]);
});

test("2.104.6 상한에 닿은 새 값 뒤에 낡은 값이 와도 새 값의 횟수·상태는 그대로", async () => {
  const { s, write } = store(false, false, false);
  for (let i = 0; i < 2; i++) await syncWeekMemo(R(60, 1), write);
  assert.equal(await syncWeekMemo(R(61, 0), write), "stale");
  assert.equal(await syncWeekMemo(R(60, 1), write), "failed");
  assert.equal(s.log.length, 3, "낡은 값이 횟수를 쓰지도 되돌리지도 않음");
  assert.equal(await syncWeekMemo(R(61, 0), write), "stale");
  assert.equal(await syncWeekMemo(R(60, 1), write), "failed");
  assert.equal(s.log.length, 3);
});

test("2.104.6 A 진행 → B 대기 → C 등록: B 는 쓰지 않고, 이후 판단은 A 의 실제 결과를 쓴다", async () => {
  for (const aOk of [true, false]) {
    resetWeekMemoSyncForTest();
    const hold = deferred<boolean>();
    const { s, write } = store(hold.promise, false, false, false);
    const a = syncWeekMemo(R(61, 0), write);
    await settle();
    const b = syncWeekMemo(R(62, 1), write);
    // C 는 A 와 같은 값이고 메모도 같다고 봤다: A 가 성공했으면 생략, 실패했으면 써야 한다.
    const c = syncWeekMemo(R(61, 2), write, { skip: "same" });
    hold.resolve(aOk);
    assert.deepEqual(await Promise.all([a, b, c]), [aOk ? "written" : "failed", "stale", aOk ? "skipped" : "failed"]);
    assert.deepEqual(s.log, aOk ? [61] : [61, 61], "B(62)는 쓰지 않음");
    assert.deepEqual(s.memo, aOk ? R(61, 0) : null);
    // 취소된 B 는 C 의 횟수를 쓰지 않았다: 어느 쪽이든 C 는 모두 합쳐 3번 쓴다(A 1번 + C 3번)
    for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(R(61, 2), write), "failed");
    assert.deepEqual(s.log, [61, 61, 61, 61]);
  }
});

test("2.104.6 낡은 값 호출과 awaitWeekMemoIdle 은 새 값 쓰기가 성공·실패로 끝난 뒤에 끝난다", async () => {
  await awaitWeekMemoIdle(); // 쓰기가 없으면 바로
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const hold = deferred<boolean>(), hold2 = deferred<boolean>();
    const { write } = store(hold.promise, hold2.promise);
    const b = syncWeekMemo(R(60, 1), write);
    const a = watch(syncWeekMemo(R(61, 0), write));
    const idle = watch(awaitWeekMemoIdle());
    await settle();
    assert.deepEqual([a.done, idle.done], [false, false]);
    const c = syncWeekMemo(R(62, 2), write); // 기다리는 사이 줄 선 쓰기
    hold.resolve(ok);
    assert.equal(await a.p, "stale");
    assert.equal(await b, ok ? "written" : "failed");
    await settle();
    assert.equal(idle.done, false, "뒤에 줄 선 쓰기까지 기다림");
    hold2.resolve(ok);
    await idle.p;
    await c;
  }
});

test("2.104.6 skip=same: 쓴 적 없으면 생략(done 아님), 이 프로세스가 다른 값을 썼거나 복구 쓰기가 실패했으면 쓴다", async () => {
  { // 생략 → 낡은 값은 stale → 같은 값을 skip 없이 넣으면 쓴다
    const { s, write } = store();
    assert.equal(await syncWeekMemo(R(60, 1), write, { skip: "same" }), "skipped");
    assert.equal(await syncWeekMemo(R(61, 0), write), "stale");
    assert.equal(s.log.length, 0);
    assert.equal(await syncWeekMemo(R(60, 1), write), "written");
    assert.equal(await syncWeekMemo(R(60, 2), write, { skip: "same" }), "skipped", "마지막 쓰기가 같은 값으로 성공");
    assert.equal(s.log.length, 1);
  }
  for (const delayed of [true, false]) { // 낡은 A 가 진행 중이거나 성공한 뒤
    resetWeekMemoSyncForTest();
    const hold = deferred<boolean>();
    const { s, write } = store(hold.promise);
    const a = syncWeekMemo(R(61, 0), write);
    await settle();
    if (!delayed) { hold.resolve(true); await a; }
    const b = syncWeekMemo(R(60, 1), write, { skip: "same" });
    hold.resolve(true);
    assert.equal(await b, "written");
    assert.deepEqual([s.log, s.memo], [[61, 60], R(60, 1)]);
  }
  { // 복구 쓰기 실패 뒤 재시도
    resetWeekMemoSyncForTest();
    const { s, write } = store(true, false);
    await syncWeekMemo(R(61, 0), write);
    assert.equal(await syncWeekMemo(R(60, 1), write, { skip: "same" }), "failed");
    assert.equal(await syncWeekMemo(R(60, 1), write, { skip: "same" }), "written");
    assert.deepEqual([s.log, s.memo], [[61, 60, 60], R(60, 1)]);
  }
  for (const first of ["same", undefined] as const) { // 진행 중인 같은 값에는 합류
    resetWeekMemoSyncForTest();
    const hold = deferred<boolean>();
    const { s, write } = store(true, hold.promise);
    await syncWeekMemo(R(61, 0), write);
    const b1 = syncWeekMemo(R(60, 1), write, { skip: first });
    await settle();
    const b2 = watch(syncWeekMemo(R(60, 1), write, { skip: "same" }));
    await settle();
    assert.equal(b2.done, false);
    hold.resolve(true);
    assert.deepEqual([await b1, await b2.p, s.log], ["written", "written", [61, 60]]);
  }
  { // 생략 예정이던 대기에 '써야 한다' 요청이 합류하면 쓴다
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    assert.deepEqual(await Promise.all([syncWeekMemo(R(60, 1), write, { skip: "same" }), syncWeekMemo(R(60, 1), write)]), ["written", "written"]);
    assert.equal(s.log.length, 1);
  }
});

test("2.104.6 skip=newer: 이 프로세스가 쓴 적이 있든 없든, 성공했든 실패했든 쓰지 않는다", async () => {
  for (const before of [null, true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store(before ?? true);
    if (before !== null) await syncWeekMemo(R(60, 0), write);
    const n = s.log.length;
    s.memo = R(80, 5); // 엔진이 쓴 더 새 값
    assert.equal(await syncWeekMemo(R(61, 1), write, { skip: "newer" }), "skipped");
    assert.equal(s.log.length, n);
    assert.deepEqual(s.memo, R(80, 5));
  }
});

test("2.104.6 같은 확인 시각에 다른 값: 나중 값을 채택하고 합류·재사용하지 않는다(진행 중·성공 후·실패 후 × 두 순서)", async () => {
  for (const [x, y] of [[60, 61], [61, 60]]) for (const state of ["진행 중", "성공 후", "실패 후"]) {
    resetWeekMemoSyncForTest();
    const hold = deferred<boolean>();
    const { s, write } = store(hold.promise);
    const first = syncWeekMemo(R(x, 0), write);
    await settle();
    if (state !== "진행 중") { hold.resolve(state === "성공 후"); await first; }
    const second = syncWeekMemo(R(y, 0), write);
    hold.resolve(true);
    assert.equal(await second, "written", `${x}→${y} ${state}`);
    assert.deepEqual([s.log, s.memo, s.maxRunning], [[x, y], R(y, 0), 1]);
  }
});

test("2.104.6 같은 확인 시각에 값이 번갈아 와도 값마다 3번까지, 더 새 확인 시각이면 초기화", async () => {
  for (const [x, y] of [[60, 61], [61, 60]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store(...Array<boolean>(5).fill(false));
    for (let i = 0; i < 3; i++) await syncWeekMemo(R(x, 0), write);
    assert.equal(await syncWeekMemo(R(y, 0), write), "failed");
    assert.equal(await syncWeekMemo(R(x, 0), write), "failed");
    assert.deepEqual(s.log, [x, x, x, y], "x 는 더 시도하지 않음");
    assert.equal(await syncWeekMemo(R(y, 0), write), "failed");
    assert.equal(await syncWeekMemo(R(x, 1), write), "written");
  }
});

// ---------------------------------------------------------------- writeWeekMemo: 쓰기 직전 재조회

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
type HubOpt = { get?: () => Response | Promise<Response>; patch?: () => Response | Promise<Response>; post?: () => Response };
/** 허브 메모 라벨 하나만 있는 가짜 GitHub. desc null = 라벨 없음. */
function hub(desc: string | null, opt: HubOpt = {}) {
  const h = { desc, writes: [] as string[], calls: 0, aborted: 0, opt };
  const f = (async (_url: string | URL, init?: RequestInit) => {
    h.calls++;
    init?.signal?.addEventListener("abort", () => { h.aborted++; });
    const method = init?.method ?? "GET";
    if (method === "GET") return (await h.opt.get?.()) ?? (h.desc === null ? new Response("{}", { status: 404 }) : Response.json({ description: h.desc }));
    h.writes.push(method);
    const custom = method === "PATCH" ? await h.opt.patch?.() : h.opt.post?.();
    if (custom) return custom;
    if (method === "PATCH" && h.desc === null) return new Response("{}", { status: 404 });
    h.desc = JSON.parse(String(init!.body)).description;
    return Response.json({});
  }) as typeof fetch;
  const write: WeekMemoWrite = (r, isLatest) => writeWeekMemo(r, ENV, f, { isLatest, timeoutMs: 30 });
  return { h, f, write };
}
const never = () => new Promise<Response>(() => undefined);

test("2.104.6 재조회 결과표: 없음·빈 설명·지난 메모는 쓰고, 더 새 메모는 보존, 확인 불능은 쓰지 않고 failed", async () => {
  const B = R(60, 10);
  const past = new Date(T0 - 1000).toISOString();
  const json = (v: unknown): HubOpt => ({ get: () => Response.json(v as object) });
  const rows: [string, string | null, HubOpt, WeekMemoWriteResult, string[]][] = [
    ["라벨 없음(404)", null, {}, "written", ["PATCH", "POST"]],
    ["빈 설명", " ", {}, "written", ["PATCH"]],
    ["설명 null(GitHub 의 빈 설명)", "", json({ description: null }), "written", ["PATCH"]],
    ["더 오래된 메모", weekMemo(R(61, 9)), {}, "written", ["PATCH"]],
    ["초기화가 지난 메모", weekMemo({ ...R(90, 20), resetsAt: past }), {}, "written", ["PATCH"]],
    ["더 새 메모", weekMemo(R(80, 11)), {}, "skipped", []],
    ["더 새 메모(같은 값)", weekMemo(R(60, 11)), {}, "skipped", []],
    ["잘린 메모", weekMemo(R(80, 11)).slice(0, 40), {}, "failed", []],
    ["모르는 글", "사용량", {}, "failed", []],
    ["description 없음", "x", json({ name: "orch:claude-week" }), "failed", []],
    ["description 숫자", "x", json({ description: 63 }), "failed", []],
    ["본문 null", "x", json(null), "failed", []],
    ["JSON 아님", "x", { get: () => new Response("<html>") }, "failed", []],
    ["조회 500", "x", { get: () => new Response("{}", { status: 500 }) }, "failed", []],
    ["조회 403", "x", { get: () => new Response("{}", { status: 403 }) }, "failed", []],
    ["조회 시간 초과", "x", { get: never }, "failed", []],
    ["PATCH 500", "", { patch: () => new Response("{}", { status: 500 }) }, "failed", ["PATCH"]],
    ["PATCH 404 뒤 생성 실패", null, { post: () => new Response("{}", { status: 422 }) }, "failed", ["PATCH", "POST"]],
    ["PATCH 시간 초과", "", { patch: never }, "failed", ["PATCH"]],
  ];
  for (const [name, desc, opt, want, writes] of rows) {
    const { h, f } = hub(desc, opt);
    assert.equal(await writeWeekMemo(B, ENV, f, { timeoutMs: 30 }), want, name);
    assert.deepEqual(h.writes, writes, name);
    assert.equal(h.desc, want === "written" ? weekMemo(B) : desc, name);
    assert.equal(h.aborted, name.includes("시간 초과") ? 1 : 0, name);
  }
  const { h, f } = hub(null);
  assert.equal(await writeWeekMemo(B, {}, f), "failed", "쓰기 토큰 없음");
  assert.equal(h.calls, 0);
});

test("2.104.6 응답 없는 쓰기는 제한 시간 뒤 failed 로 끝나고 기다리던 다음 쓰기가 이어진다", async () => {
  const { h, write } = hub(null, { get: never });
  const a = syncWeekMemo(R(61, 0), write);
  await settle();
  const b = syncWeekMemo(R(60, 1), (r, isLatest) => { h.opt = {}; return write(r, isLatest); });
  assert.deepEqual([await a, await b, h.desc], ["failed", "written", weekMemo(R(60, 1))]);
});

test("2.104.6 A 쓰기 뒤 엔진이 같은 값 C(더 새)를 쓰면, A 보다 새롭고 C 보다 오래된 B 는 쓰지 않는다", async () => {
  const { h, write } = hub(null);
  assert.equal(await syncWeekMemo(R(61, 0), write), "written");
  const C = h.desc = weekMemo(R(60, 5));
  h.writes = [];
  for (const skip of ["same", undefined, "newer"] as const) assert.equal(await syncWeekMemo(R(60, 1), write, { skip }), "skipped");
  assert.deepEqual([h.writes, h.desc], [[], C]);
});

test("2.104.6 대기 중 엔진이 갱신하면 보존하고 skipped — done·쓰기 기록·시도 횟수는 그대로", async () => {
  const hold = deferred<boolean>();
  const { h, write } = hub(null);
  const a = syncWeekMemo(R(61, 0), () => hold.promise);
  await settle();
  const b = syncWeekMemo(R(60, 1), write);
  await settle();
  const C = h.desc = weekMemo(R(80, 5));
  hold.resolve(false);
  assert.deepEqual([await a, await b], ["failed", "skipped"]);
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(R(60, 1), write), "skipped", "같은 값을 다시 요청");
  assert.deepEqual([h.writes, h.desc], [[], C]);
  // 생략은 횟수에 세지 않았다: 메모가 비면 실패 2번 뒤 세 번째 시도로 쓴다
  h.desc = "";
  let fails = 2;
  h.opt = { patch: () => (fails-- > 0 ? new Response("{}", { status: 500 }) : (undefined as unknown as Response)) };
  const again = [];
  for (let i = 0; i < 3; i++) again.push(await syncWeekMemo(R(60, 1), write));
  assert.deepEqual(again, ["failed", "failed", "written"]);
});

test("2.104.6 A 재조회가 늦는 사이 더 새 B 가 same 으로 등록되면 A 는 쓰지 않고 메모를 그대로 둔다", async () => {
  const gate = deferred();
  const memo = weekMemo(R(60, -5));
  const { h, write } = hub(memo, { get: async () => { await gate.promise; return Response.json({ description: memo }); } });
  const a = syncWeekMemo(R(61, 0), write);
  await settle();
  const b = syncWeekMemo(R(60, 1), write, { skip: "same" });
  gate.resolve();
  assert.deepEqual([await a, await b], ["stale", "skipped"]);
  assert.deepEqual([h.writes, h.desc], [[], memo]);
});

test("2.104.6 재조회 중 밀려난 값이 끝나기 전에 다시 최신으로 등록되면 결국 그 값을 쓴다", async () => {
  const { h, write } = hub("");
  let b: Promise<string> | null = null, a2: Promise<string> | null = null;
  const a = syncWeekMemo(R(61, 0), async (r, isLatest) => {
    if (!b) b = syncWeekMemo(R(60, 0), write);
    const out = await write(r, isLatest);
    if (!a2) a2 = syncWeekMemo(R(61, 0), write);
    return out;
  });
  assert.equal(await a, "written");
  assert.deepEqual([await b, await a2, h.desc, h.writes], ["stale", "written", weekMemo(R(61, 0)), ["PATCH"]]);
});
