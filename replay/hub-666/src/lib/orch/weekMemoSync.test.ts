// 2.104.6 재발 방지: 상황판 실시간 사용량 → 허브 메모 쓰기 조율(weekMemoSync.ts)과 쓰기 한 번(github.ts writeWeekMemo).
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoWrite, type WeekMemoWriteResult } from "./weekMemoSync";
import { WEEK_MEMO_TIMEOUT_MS, writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

beforeEach(() => resetWeekMemoSyncForTest());

const DAY = 24 * 3600_000;
const BASE = Date.now() - 60 * 60_000;
const RESET = new Date(BASE + 3 * DAY).toISOString();
/** pct 와 확인 시각(분)으로 만든 실시간 값. */
const val = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: new Date(BASE + min * 60_000).toISOString() });

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T = void>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
/** 이벤트 루프를 넉넉히 돌린다 — 막혀 있지 않은 일은 모두 끝난다. */
const turns = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const settled = (p: Promise<unknown>) => { const s = { done: false }; void p.then(() => { s.done = true; }, () => { s.done = true; }); return s; };

/** 가짜 저장소: 쓰기 순서·마지막 기록·동시 실행 수를 남긴다. plan 은 호출마다 하나씩 쓰는 결과(없으면 성공). */
type Store = {
  memo: WeekReading | null; calls: WeekReading[]; running: number; maxRunning: number;
  plan: (boolean | WeekMemoWriteResult | "throw" | Promise<boolean>)[]; write: WeekMemoWrite;
};
function store(initial: WeekReading | null = null): Store {
  const s: Store = {
    memo: initial, calls: [], running: 0, maxRunning: 0, plan: [],
    write: async (r) => {
      s.calls.push(r);
      s.maxRunning = Math.max(s.maxRunning, ++s.running);
      try {
        const step = s.plan.length ? await s.plan.shift()! : true;
        if (step === "throw") throw new Error("boom");
        if (step === true || step === "written") s.memo = r;
        return step;
      } finally { s.running--; }
    },
  };
  return s;
}

// ---------------------------------------------------------------- 재시도·상한·동시 요청

test("2.104.6 실패 뒤 같은 값이 다시 오면 다시 쓰고, 성공 뒤에는 쓰지 않고 reused", async () => {
  const s = store();
  s.plan = [false];
  const a = val(63, 0);
  assert.equal(await syncWeekMemo(a, s.write), "failed");
  assert.equal(await syncWeekMemo(a, s.write), "written");
  assert.equal(s.calls.length, 2);
  assert.equal(await syncWeekMemo(a, s.write), "reused");
  assert.equal(await syncWeekMemo({ ...a }, s.write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 쓰기 0회");
});

test("2.104.6 같은 값은 첫 시도 포함 3번까지, 더 새 확인 시각이면 다시 3번", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const s = store();
  s.plan = Array(6).fill(false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(val(63, 0), s.write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(val(63, 0), s.write), "failed");
  assert.equal(await syncWeekMemo(val(63, 0), s.write, { skip: "same" }), "failed", "실패한 쓰기 뒤의 same 도 상한 안에서만");
  assert.equal(s.calls.length, 3, "4번째부터 쓰기 0회");
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(val(63, 1), s.write), "failed");
  assert.equal(s.calls.length, 6, "새 확인 시각은 다시 3번");
});

test("2.104.6 write 가 throw(동기·비동기)하거나 모르는 값을 줘도 failed 이고 다음 요청에서 다시 쓴다", async () => {
  const s = store();
  s.plan = ["throw"];
  assert.equal(await syncWeekMemo(val(63, 0), s.write), "failed");
  assert.equal(await syncWeekMemo(val(63, 0), (() => { throw new Error("sync"); }) as unknown as WeekMemoWrite), "failed");
  assert.equal(await syncWeekMemo(val(63, 0), s.write), "written");
  assert.equal(await syncWeekMemo(val(64, 1), (async () => undefined) as unknown as WeekMemoWrite), "failed", "모르는 결과를 성공으로 치지 않음");
});

test("2.104.6 확인 시각을 읽을 수 없는 값은 쓰지 않고 failed, 이후 정상 값에 영향 없음", async () => {
  const s = store();
  assert.equal(await syncWeekMemo({ pct: 1, resetsAt: RESET, checkedAt: "?" }, s.write), "failed");
  assert.equal(await syncWeekMemo(val(63, 0), s.write), "written");
  assert.equal(s.calls.length, 1);
});

test("2.104.6 같은 값 동시 요청은 쓰기 1회, 둘 다 written(진행 중 same 도 합류)", async () => {
  const s = store();
  assert.deepEqual(await Promise.all([syncWeekMemo(val(63, 0), s.write), syncWeekMemo(val(63, 0), s.write)]), ["written", "written"]);
  assert.equal(s.calls.length, 1);
  const hold = deferred<boolean>();
  s.plan = [hold.promise];
  const first = syncWeekMemo(val(64, 1), s.write);
  await turns();
  const same = syncWeekMemo(val(64, 1), s.write, { skip: "same" });
  const st = settled(same);
  await turns();
  assert.equal(st.done, false, "앞선 쓰기가 진행 중이면 skipped 로 먼저 끝나지 않음");
  hold.resolve(true);
  assert.deepEqual(await Promise.all([first, same]), ["written", "written"]);
  assert.equal(s.calls.length, 2);
});

// ---------------------------------------------------------------- 순서·낡은 값

test("2.104.6 낡은 값 쓰기가 늦어져도 새 값이 뒤에 쓰여 마지막 기록이 새 값, 동시 실행 없음", async () => {
  const s = store();
  const hold = deferred<boolean>();
  s.plan = [hold.promise];
  const [A, B] = [val(61, 0), val(62, 1)];
  const a = syncWeekMemo(A, s.write);
  await turns();
  const b = syncWeekMemo(B, s.write);
  await turns();
  assert.deepEqual(s.calls, [A], "A 가 끝나기 전에는 B 를 쓰지 않음");
  hold.resolve(true);
  assert.deepEqual(await Promise.all([a, b]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.memo, B);
  assert.equal(s.maxRunning, 1);
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.memo, B);
});

test("2.104.6 아직 시작 못 한 낡은 예약은 더 새 값이 오면 쓰지 않고 stale", async () => {
  const s = store();
  const [A, B] = [val(61, 0), val(62, 1)];
  const a = syncWeekMemo(A, s.write), b = syncWeekMemo(B, s.write);
  assert.deepEqual(await Promise.all([a, b]), ["stale", "written"]);
  assert.deepEqual(s.calls, [B]);
});

test("2.104.6 새 값이 3회 실패한 뒤 낡은 값이 와도 stale, 새 값의 횟수·상태는 그대로", async () => {
  const s = store();
  s.plan = [false, false, false];
  const [A, B] = [val(61, 0), val(62, 1)];
  assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.deepEqual(s.calls, [B, B, B]);
});

test("2.104.6 stale·skipped·awaitWeekMemoIdle 은 진행 중인 새 값 쓰기가 성공·실패로 끝난 뒤에만 돌아온다", async () => {
  await awaitWeekMemoIdle(); // 쓰기가 없으면 바로
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = store();
    const hold = deferred<boolean>();
    s.plan = [hold.promise];
    const b = syncWeekMemo(val(62, 1), s.write);
    await turns();
    const old = syncWeekMemo(val(61, 0), s.write);
    const idle = awaitWeekMemoIdle();
    const newer = syncWeekMemo(val(62, 1), s.write, { skip: "newer" });
    const flags = [settled(old), settled(idle), settled(newer)];
    await turns();
    assert.deepEqual(flags.map((f) => f.done), [false, false, false], `ok=${ok}: 풀리기 전`);
    hold.resolve(ok);
    assert.equal(await old, "stale");
    assert.equal(await idle, undefined);
    assert.equal(await newer, "skipped");
    assert.equal(await b, ok ? "written" : "failed");
    assert.equal(s.calls.length, 1);
  }
});

test("2.104.6 awaitWeekMemoIdle 은 기다리는 동안 새로 들어온 쓰기까지 기다린다", async () => {
  const s = store();
  const [h1, h2] = [deferred<boolean>(), deferred<boolean>()];
  s.plan = [h1.promise, h2.promise];
  const a = syncWeekMemo(val(61, 0), s.write);
  await turns();
  const idle = settled(awaitWeekMemoIdle());
  const b = syncWeekMemo(val(62, 1), s.write);
  h1.resolve(true);
  await a;
  await turns();
  assert.equal(s.calls.length, 2);
  assert.equal(idle.done, false, "B 가 아직 진행 중");
  h2.resolve(false);
  await b;
  await turns();
  assert.equal(idle.done, true);
});

test("2.104.6 A 진행 → B 대기 → C 등록: B 는 취소, A 성공·실패와 상관없이 마지막 기록은 C 이고 횟수는 C 만 셈", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = store();
    const hold = deferred<boolean>();
    s.plan = [hold.promise, false, false];
    const [A, B, C] = [val(61, 0), val(62, 1), val(63, 2)];
    const a = syncWeekMemo(A, s.write);
    await turns();
    const b = syncWeekMemo(B, s.write);
    const c = syncWeekMemo(C, s.write);
    hold.resolve(ok);
    assert.deepEqual(await Promise.all([a, b, c]), [ok ? "written" : "failed", "stale", "failed"]);
    assert.deepEqual(s.calls, [A, C]);
    assert.deepEqual(s.memo, ok ? A : null);
    assert.equal(await syncWeekMemo(C, s.write), "failed", "C 2번째");
    assert.equal(await syncWeekMemo(C, s.write), "written", "C 3번째 — A·B 의 횟수가 섞이지 않음");
    assert.deepEqual(s.memo, C);
    assert.deepEqual(s.calls, [A, C, C, C]);
  }
});

test("2.104.6 B 취소 뒤 same 판단은 A 의 실제 결과로 한다(예약 때 값으로 되돌리지 않음)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = store(val(61, -10));
    const hold = deferred<boolean>();
    s.plan = [hold.promise];
    const A = val(61, 0), B = val(62, 1), C = val(61, 2);
    const a = syncWeekMemo(A, s.write);
    await turns();
    const b = syncWeekMemo(B, s.write);
    const c = syncWeekMemo(C, s.write, { skip: "same" });
    hold.resolve(ok);
    // A 성공이면 메모는 이미 61% → C 는 쓸 필요 없음. 실패면 메모를 믿을 수 없으니 C 를 쓴다.
    assert.deepEqual(await Promise.all([a, b, c]), [ok ? "written" : "failed", "stale", ok ? "skipped" : "written"]);
    assert.deepEqual(s.calls, ok ? [A] : [A, C]);
    assert.equal(s.memo?.pct, 61);
  }
});

// ---------------------------------------------------------------- skip=same / newer

test("2.104.6 skip=same: 생략해도 최신 등록은 되고(낡은 값 stale), 생략은 성공으로 치지 않는다", async () => {
  const s = store(val(60, -5));
  const [A, B] = [val(61, 0), val(60, 1)];
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "skipped");
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(B, s.write), "written", "reused 가 아니라 실제로 씀");
  assert.deepEqual(s.calls, [B]);
});

test("2.104.6 skip=same: 낡은 값 A 쓰기가 진행 중이거나 성공한 뒤면 B 를 다시 써 마지막 기록이 B", async () => {
  const [A, B] = [val(61, 0), val(60, 1)];
  const s = store(val(60, -5));
  const hold = deferred<boolean>();
  s.plan = [hold.promise];
  const a = syncWeekMemo(A, s.write);
  await turns();
  const b = syncWeekMemo(B, s.write, { skip: "same" });
  hold.resolve(true);
  assert.deepEqual(await Promise.all([a, b]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.memo, B);

  resetWeekMemoSyncForTest();
  const t = store(val(60, -5));
  assert.equal(await syncWeekMemo(A, t.write), "written");
  assert.equal(await syncWeekMemo(B, t.write, { skip: "same" }), "written");
  assert.deepEqual(t.memo, B);
  assert.equal(await syncWeekMemo(val(60, 2), t.write, { skip: "same" }), "skipped", "마지막 쓰기가 같은 값으로 성공했으면 생략");
  assert.equal(t.calls.length, 2);
});

test("2.104.6 skip=same: 복구 쓰기가 실패했으면 같은 요청이 다시 올 때 다시 쓴다", async () => {
  const s = store(val(60, -5));
  const [A, B] = [val(61, 0), val(60, 1)];
  assert.equal(await syncWeekMemo(A, s.write), "written");
  s.plan = [false];
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "failed");
  assert.deepEqual(s.memo, A);
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "written");
  assert.deepEqual(s.memo, B);
  assert.deepEqual(s.calls, [A, B, B]);
});

test("2.104.6 skip=newer: 앞선 쓰기 유무·성공·실패와 상관없이 쓰기 0회, 엔진 값 그대로", async () => {
  const C = val(80, 30);
  for (const before of ["none", "ok", "fail"] as const) {
    resetWeekMemoSyncForTest();
    const s = store();
    if (before !== "none") {
      s.plan = [before === "ok"];
      await syncWeekMemo(val(60, 0), s.write);
    }
    s.memo = C;
    const n = s.calls.length;
    assert.equal(await syncWeekMemo(val(61, 1), s.write, { skip: "newer" }), "skipped", before);
    assert.equal(s.calls.length, n);
    assert.deepEqual(s.memo, C);
    assert.equal(await syncWeekMemo(val(60, 0), s.write), "stale", "newer 도 최신 시각으로 등록");
  }
});

// ---------------------------------------------------------------- write 가 skipped 를 돌려줌(쓰기 직전에 더 새 허브 값 발견)

test("2.104.6 write 가 skipped 면 done·쓰기 기록·횟수 모두 그대로 — 같은 값 재요청도 다시 확인만 한다", async () => {
  const s = store();
  const A = val(61, 0), B = val(62, 1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  s.plan = ["skipped", "skipped", "skipped", "skipped", false, false, false];
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(B, s.write), "skipped", "reused 도 failed 도 아님");
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, s.write), "failed", "skipped 4번 뒤에도 3번 시도 가능");
  assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.equal(s.calls.length, 1 + 4 + 3);

  resetWeekMemoSyncForTest();
  const t = store();
  assert.equal(await syncWeekMemo(A, t.write), "written");
  t.plan = ["skipped"];
  assert.equal(await syncWeekMemo(B, t.write), "skipped");
  assert.equal(await syncWeekMemo(val(61, 2), t.write, { skip: "same" }), "skipped", "마지막 실제 쓰기는 여전히 A(61%) 성공");
  assert.equal(t.calls.length, 2);
});

// ---------------------------------------------------------------- 같은 확인 시각, 다른 값

test("2.104.6 같은 시각 다른 값(진행 중): 합류하지 않고 나중 값을 채택 — 두 순서", async () => {
  for (const [x, y] of [[61, 62], [62, 61]]) {
    resetWeekMemoSyncForTest();
    const s = store();
    const hold = deferred<boolean>();
    s.plan = [hold.promise];
    const first = syncWeekMemo(val(x, 0), s.write);
    await turns();
    const second = syncWeekMemo(val(y, 0), s.write);
    hold.resolve(true);
    assert.deepEqual(await Promise.all([first, second]), ["written", "written"]);
    assert.deepEqual(s.calls.map((c) => c.pct), [x, y]);
    assert.equal(s.memo?.pct, y);
  }
});

test("2.104.6 같은 시각 다른 값(성공 후): reused 로 재사용하지 않고 나중 값을 쓴다 — 두 순서, 초기화 시각만 달라도", async () => {
  const other = new Date(Date.parse(RESET) + 3600_000).toISOString();
  for (const [x, y] of [[val(61, 0), val(62, 0)], [val(62, 0), val(61, 0)], [val(61, 0), val(61, 0, other)]]) {
    resetWeekMemoSyncForTest();
    const s = store();
    assert.equal(await syncWeekMemo(x, s.write), "written");
    assert.equal(await syncWeekMemo(y, s.write), "written");
    assert.deepEqual(s.memo, y);
    assert.equal(await syncWeekMemo(y, s.write), "reused");
    assert.equal(await syncWeekMemo(x, s.write), "written", "되돌아온 값도 지금 메모와 다르면 씀");
    assert.deepEqual(s.memo, x);
  }
});

test("2.104.6 같은 시각 다른 값(실패 후): 횟수를 나눠 세고 번갈아 와도 값마다 3번까지 — 두 순서", async () => {
  for (const [x, y] of [[61, 62], [62, 61]]) {
    resetWeekMemoSyncForTest();
    const s = store();
    s.plan = Array(20).fill(false);
    const [A, B] = [val(x, 0), val(y, 0)];
    for (let i = 0; i < 3; i++) await syncWeekMemo(A, s.write);
    assert.equal(await syncWeekMemo(B, s.write), "failed");
    assert.equal(s.calls.length, 4, "B 는 A 의 상한에 막히지 않음");
    assert.equal(await syncWeekMemo(A, s.write), "failed");
    assert.equal(s.calls.length, 4, "A 는 더 시도하지 않음");
    for (let i = 0; i < 4; i++) { await syncWeekMemo(B, s.write); await syncWeekMemo(A, s.write); }
    assert.equal(s.calls.filter((c) => c.pct === x).length, 3);
    assert.equal(s.calls.filter((c) => c.pct === y).length, 3);
    await syncWeekMemo(val(x, 1), s.write);
    assert.equal(s.calls.length, 7, "더 새 확인 시각에서는 횟수 초기화");
  }
});

test("2.104.6 A 진행 중 → 같은 시각 B → 다시 A: 이미 쓴 A 를 또 쓰지 않고 B 는 취소", async () => {
  const s = store();
  const hold = deferred<boolean>();
  s.plan = [hold.promise];
  const a1 = syncWeekMemo(val(61, 0), s.write);
  await turns();
  const b = syncWeekMemo(val(62, 0), s.write), a2 = syncWeekMemo(val(61, 0), s.write);
  hold.resolve(true);
  assert.deepEqual(await Promise.all([a1, b, a2]), ["written", "stale", "reused"]);
  assert.equal(s.calls.length, 1);
  assert.equal(s.memo?.pct, 61);
});

// ---------------------------------------------------------------- writeWeekMemo: 쓰기 직전 재조회·제한 시간

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type Reply = () => Response | Promise<Response>;
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
const label = (description: unknown): Reply => () => json(200, { name: WEEKLY_MEMO_LABEL, description });
/** 메모 라벨 API 만 흉내 내는 fetch. writes = 실제 쓰기 호출. */
function hub(get: Reply, patch: Reply = () => json(200, {}), post: Reply = () => json(201, {})) {
  const calls: { method: string; description?: string; signal?: AbortSignal | null }[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    assert.equal(new URL(String(url)).pathname, method === "POST" ? `/repos/${HUB_REPO}/labels` : PATH);
    calls.push({ method, description: init?.body ? JSON.parse(String(init.body)).description : undefined, signal: init?.signal });
    return (method === "GET" ? get : method === "PATCH" ? patch : post)();
  }) as typeof fetch;
  return { f, calls, methods: () => calls.map((c) => c.method), writes: () => calls.filter((c) => c.method !== "GET").length };
}
const never: Reply = () => new Promise<Response>(() => undefined);
const LIVE = val(63, 0);
const missing: Reply = () => json(404, { message: "Not Found" });

test("2.104.6 writeWeekMemo: 허브 메모 상태별로 쓸지 정한다(더 새 값 보존·낡은 값과 지난 메모는 덮음)", async () => {
  const rows: [string, Reply, WeekMemoWriteResult, number][] = [
    ["더 새 메모(다른 값)", label(weekMemo(val(80, 5))), "skipped", 0],
    ["더 새 메모(같은 값)", label(weekMemo(val(63, 5))), "skipped", 0],
    ["더 낡은 메모", label(weekMemo(val(40, -5))), "written", 1],
    ["같은 시각 다른 값", label(weekMemo(val(40, 0))), "written", 1],
    ["빈 설명", label(""), "written", 1],
    ["공백 설명", label("  "), "written", 1],
    ["설명 null(GitHub 이 빈 설명을 주는 모양)", label(null), "written", 1],
    ["초기화 시각이 지난 메모", label(weekMemo(val(90, 5, new Date(BASE - DAY).toISOString()))), "written", 1],
    ["8일 넘게 먼 초기화 시각", label(weekMemo(val(90, 5, new Date(Date.now() + 9 * DAY).toISOString()))), "written", 1],
    ["확인 시각이 5분 넘게 미래", label(weekMemo(val(90, 120))), "written", 1],
  ];
  for (const [name, get, want, writes] of rows) {
    const h = hub(get);
    assert.equal(await writeWeekMemo(LIVE, ENV, h.f), want, name);
    assert.equal(h.writes(), writes, name);
    if (writes) assert.equal(h.calls.at(-1)!.description, weekMemo(LIVE), name);
  }
});

test("2.104.6 writeWeekMemo: 허브 메모를 확인할 수 없으면 쓰기 0회·failed", async () => {
  const rows: [string, Reply][] = [
    ["500", () => json(500, {})],
    ["403", () => json(403, {})],
    ["네트워크 오류", () => { throw new TypeError("fetch failed"); }],
    ["시간 초과", never],
    ["본문이 안 끝남", () => new Response(new ReadableStream({ start() { /* 끝나지 않음 */ } }), { status: 200 })],
    ["JSON 아님", () => new Response("<html>", { status: 200 })],
    ["본문 null", () => json(200, null)],
    ["description 키 없음", () => json(200, { name: WEEKLY_MEMO_LABEL })],
    ["description 숫자", label(63)],
    ["description 객체", label({ pct: 63 })],
    ["잘린 메모", label(weekMemo(val(80, 5)).slice(0, -24))],
    ["모르는 글", label("사용량 80%")],
  ];
  for (const [name, get] of rows) {
    const h = hub(get);
    assert.equal(await writeWeekMemo(LIVE, ENV, h.f, { timeoutMs: 20 }), "failed", name);
    assert.deepEqual(h.methods(), ["GET"], name);
  }
});

test("2.104.6 writeWeekMemo: 토큰 없음은 호출 0회, 라벨 없음(404)은 만들고, 만들기까지 실패하면 failed", async () => {
  const none = hub(missing);
  assert.equal(await writeWeekMemo(LIVE, { GITHUB_READ_TOKEN: "ghp_read_only" }, none.f), "failed");
  assert.equal(none.calls.length, 0);
  const made = hub(missing, missing);
  assert.equal(await writeWeekMemo(LIVE, ENV, made.f), "written");
  assert.deepEqual(made.methods(), ["GET", "PATCH", "POST"]);
  assert.equal(made.calls[2].description, weekMemo(LIVE));
  const bad = hub(missing, missing, () => json(500, {}));
  assert.equal(await writeWeekMemo(LIVE, ENV, bad.f), "failed");
  assert.deepEqual(bad.methods(), ["GET", "PATCH", "POST"]);
  const patch500 = hub(missing, () => json(500, {}));
  assert.equal(await writeWeekMemo(LIVE, ENV, patch500.f), "failed");
  assert.deepEqual(patch500.methods(), ["GET", "PATCH"]);
});

test("2.104.6 writeWeekMemo: 조회·PATCH·POST 어디서 응답이 없어도 제한 시간 뒤 중단하고 failed", async () => {
  assert.equal(WEEK_MEMO_TIMEOUT_MS, 8_000);
  for (const [h, want] of [
    [hub(never), ["GET"]],
    [hub(missing, never), ["GET", "PATCH"]],
    [hub(missing, missing, never), ["GET", "PATCH", "POST"]],
  ] as const) {
    assert.equal(await writeWeekMemo(LIVE, ENV, h.f, { timeoutMs: 20 }), "failed");
    assert.deepEqual(h.methods(), want);
    assert.deepEqual(h.calls.map((c) => c.signal?.aborted), want.map((_, i) => i === want.length - 1), "응답 없는 요청만 중단");
  }
});

test("2.104.6 응답 없는 쓰기는 제한 시간 뒤 failed, 기다리던 다음 쓰기는 이어서 진행", async () => {
  const stuck = hub(missing, never), next = hub(missing);
  const a = syncWeekMemo(val(61, 0), (r, isLatest) => writeWeekMemo(r, ENV, stuck.f, { isLatest, timeoutMs: 20 }));
  while (!stuck.writes()) await turns(1);
  const b = syncWeekMemo(val(62, 1), (r, isLatest) => writeWeekMemo(r, ENV, next.f, { isLatest, timeoutMs: 20 }));
  assert.deepEqual(await Promise.all([a, b]), ["failed", "written"]);
  assert.equal(next.writes(), 1);
  await awaitWeekMemoIdle();
});

test("2.104.6 A 재조회가 늦는 동안 더 새 B 가 same 으로 등록되면 A 는 쓰지 않는다(메모 보존)", async () => {
  const hold = deferred<Response>();
  const h = hub(() => hold.promise);
  const write: WeekMemoWrite = (r, isLatest) => writeWeekMemo(r, ENV, h.f, { isLatest });
  const a = syncWeekMemo(val(61, 0), write);
  while (!h.calls.length) await turns(1);
  const b = syncWeekMemo(val(60, 1), write, { skip: "same" });
  hold.resolve(await label(weekMemo(val(60, -5)))());
  assert.deepEqual(await Promise.all([a, b]), ["stale", "skipped"]);
  assert.deepEqual(h.methods(), ["GET"], "낡은 쓰기 0회, B 도 메모가 그대로라 쓸 필요 없음");
});

test("2.104.6 PATCH 404 를 기다리는 동안 더 새 값이 등록되면 낡은 값으로 라벨을 만들지 않는다", async () => {
  const hold = deferred<Response>();
  let patches = 0;
  const h = hub(missing, () => (patches++ ? json(404, {}) : hold.promise));
  const write: WeekMemoWrite = (r, isLatest) => writeWeekMemo(r, ENV, h.f, { isLatest });
  const a = syncWeekMemo(val(61, 0), write);
  while (!h.writes()) await turns(1);
  const b = syncWeekMemo(val(62, 1), write);
  hold.resolve(json(404, {}));
  assert.deepEqual(await Promise.all([a, b]), ["stale", "written"]);
  assert.deepEqual(h.calls.filter((c) => c.method === "POST").map((c) => c.description), [weekMemo(val(62, 1))]);
});
