// 2.104.6 허브 사용량 메모(orch:claude-week) 다시 쓰기 — 재발 방지.
// 앞쪽은 가짜 write 로 순서·횟수 규칙을, 뒤쪽은 실제 writeWeekMemo(재조회 → PATCH → POST)를 이어 붙이고 바깥 요청만 흉내 내어 본다.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoSyncOutcome } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, parseWeekMemo, weekMemo, type WeekReading } from "./weeklyLock";

const T0 = Date.now();
const RESET = new Date(T0 + 3 * 24 * 3600_000).toISOString();
/** pct 와 확인 시각(T0 기준 초). */
const at = (pct: number, sec: number): WeekReading => ({ pct, resetsAt: RESET, checkedAt: new Date(T0 - 60_000 + sec * 1000).toISOString() });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
/** 밀린 마이크로태스크와 타이머 0을 모두 돌린다. */
const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };
const ticks = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
function watch<T>(p: Promise<T>) {
  const w: { settled: boolean; value?: T } = { settled: false };
  void p.then((v) => { w.settled = true; w.value = v; });
  return w;
}

/** 가짜 저장소: 기본은 바로 성공. plan 에 넣은 응답(지연 포함)을 차례로 쓴다. */
function fakeStore() {
  const s = {
    memo: null as WeekReading | null,
    order: [] as WeekReading[],
    active: 0,
    maxActive: 0,
    plan: [] as (boolean | Promise<boolean> | (() => never))[],
    write: async (r: WeekReading): Promise<boolean> => {
      s.order.push(r);
      s.maxActive = Math.max(s.maxActive, ++s.active);
      try {
        const step = s.plan.shift() ?? true;
        const ok = await (typeof step === "function" ? step() : step);
        if (ok) s.memo = r;
        return ok;
      } finally { s.active--; }
    },
  };
  return s;
}

beforeEach(() => resetWeekMemoSyncForTest());

// ---------------------------------------------------------------- 가짜 write

test("실패 뒤 같은 값이 다시 오면 다시 쓰고, 성공 뒤에는 쓰지 않고 reused", async () => {
  const s = fakeStore();
  s.plan = [false];
  const a = at(61, 1);
  assert.equal(await syncWeekMemo(a, s.write), "failed");
  assert.equal(await syncWeekMemo(a, s.write), "written");
  assert.equal(s.order.length, 2);
  assert.equal(await syncWeekMemo(a, s.write), "reused");
  assert.equal(await syncWeekMemo({ ...a }, s.write), "reused");
  assert.equal(s.order.length, 2, "성공 뒤 추가 쓰기 0회");
});

test("세 번 실패하면 네 번째는 쓰지 않고 failed, 더 새 확인 시각이면 횟수를 새로 센다", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const s = fakeStore();
  s.plan = [false, false, false, false, false, false];
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(at(61, 1), s.write), "failed");
  assert.equal(s.order.length, 3);
  assert.equal(await syncWeekMemo(at(61, 1), s.write), "failed");
  assert.equal(s.order.length, 3, "네 번째 호출은 쓰기 0회");
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(at(61, 2), s.write), "failed");
  assert.equal(s.order.length, 6, "새 확인 시각은 다시 3회");
});

test("write가 throw해도 failed이고 다음 호출에서 다시 쓴다", async () => {
  const s = fakeStore();
  s.plan = [() => { throw new Error("boom"); }];
  assert.equal(await syncWeekMemo(at(61, 1), s.write), "failed");
  assert.equal(await syncWeekMemo(at(61, 1), s.write), "written");
  // async 가 아닌 함수가 바로 throw 해도 같다
  assert.equal(await syncWeekMemo(at(62, 2), () => { throw new Error("sync boom"); }), "failed");
  assert.equal(await syncWeekMemo(at(62, 2), s.write), "written");
});

test("동시 호출 두 번은 쓰기 1회, 둘 다 written", async () => {
  const s = fakeStore();
  assert.deepEqual(await Promise.all([syncWeekMemo(at(61, 1), s.write), syncWeekMemo(at(61, 1), s.write)]), ["written", "written"]);
  assert.equal(s.order.length, 1);
});

test("낡은 값 쓰기가 늦게 끝나도 새 값이 마지막에 남고 쓰기는 한 번에 하나", async () => {
  const s = fakeStore();
  const gate = deferred<boolean>();
  s.plan = [gate.promise];
  const [a, b] = [at(61, 1), at(63, 2)];
  const pa = syncWeekMemo(a, s.write);
  await flush();
  const pb = syncWeekMemo(b, s.write);
  await flush();
  assert.deepEqual(s.order, [a], "A 가 끝나기 전에 B 를 시작하지 않음");
  gate.resolve(true);
  assert.deepEqual(await Promise.all([pa, pb]), ["written", "written"]);
  assert.deepEqual(s.order, [a, b]);
  assert.deepEqual(s.memo, b);
  assert.equal(s.maxActive, 1);
  assert.equal(await syncWeekMemo(b, s.write), "reused", "A 의 결과가 아니라 B 의 결과로 기록");
});

test("같은 박자에 연달아 들어온 값은 가장 새 값만 쓴다", async () => {
  const s = fakeStore();
  const [a, b] = [at(61, 1), at(63, 2)];
  assert.deepEqual(await Promise.all([syncWeekMemo(a, s.write), syncWeekMemo(b, s.write)]), ["stale", "written"]);
  assert.deepEqual(s.order, [b]);
});

test("새 값 뒤의 낡은 값은 쓰지 않고 stale이며 새 값의 시도 횟수를 바꾸지 않는다", async () => {
  const s = fakeStore();
  const [a, b] = [at(61, 1), at(63, 2)];
  assert.equal(await syncWeekMemo(b, s.write), "written");
  assert.equal(await syncWeekMemo(a, s.write), "stale");
  assert.deepEqual(s.order, [b]);
  assert.deepEqual(s.memo, b);
  assert.equal(await syncWeekMemo(b, s.write), "reused", "낡은 값이 성공 기록을 지우지 않음");

  resetWeekMemoSyncForTest();
  const f = fakeStore();
  f.plan = [false, false, false];
  for (let i = 0; i < 3; i++) await syncWeekMemo(b, f.write);
  assert.equal(await syncWeekMemo(a, f.write), "stale");
  assert.equal(await syncWeekMemo(b, f.write), "failed", "상한 그대로");
  assert.equal(f.order.length, 3);
});

test("시작 전 대기 중인 낡은 값은 새 값이 오면 쓰지 않고 stale", async () => {
  const s = fakeStore();
  const gate = deferred<boolean>();
  s.plan = [gate.promise];
  const [z, a, b] = [at(50, 1), at(61, 2), at(63, 3)];
  const pz = syncWeekMemo(z, s.write);
  await flush();
  const pa = syncWeekMemo(a, s.write);
  await flush();
  const pb = syncWeekMemo(b, s.write);
  gate.resolve(true);
  assert.deepEqual(await Promise.all([pz, pa, pb]), ["written", "stale", "written"]);
  assert.deepEqual(s.order, [z, b]);
});

test("A 진행 중 B 대기, C 등록이면 B는 취소되고 A 성공·실패와 상관없이 C가 남는다", async () => {
  for (const okA of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const gate = deferred<boolean>();
    s.plan = [gate.promise, false, false, true]; // A, C 실패, C 실패, C 성공
    const [a, b, c] = [at(61, 1), at(62, 2), at(63, 3)];
    const pa = syncWeekMemo(a, s.write);
    await flush();
    const pb = syncWeekMemo(b, s.write);
    const pc = syncWeekMemo(c, s.write);
    await flush();
    gate.resolve(okA);
    assert.deepEqual(await Promise.all([pa, pb, pc]), [okA ? "written" : "failed", "stale", "failed"]);
    assert.deepEqual(s.memo, okA ? a : null);
    assert.equal(await syncWeekMemo(c, s.write), "failed");
    assert.equal(await syncWeekMemo(c, s.write), "written", "A·B 는 C 의 3회를 쓰지 않음");
    assert.deepEqual(s.order, [a, c, c, c]);
    assert.deepEqual(s.memo, c);
    assert.equal(s.maxActive, 1);

    // 셋째도 실패하면 상한: C 는 정확히 3회
    resetWeekMemoSyncForTest();
    const f = fakeStore();
    const g2 = deferred<boolean>();
    f.plan = [g2.promise, false, false, false];
    const all = [syncWeekMemo(a, f.write)];
    await flush();
    all.push(syncWeekMemo(b, f.write), syncWeekMemo(c, f.write));
    g2.resolve(okA);
    await Promise.all(all);
    for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(c, f.write), "failed");
    assert.deepEqual(f.order, [a, c, c, c]);
  }
});

test("낡은 값 호출은 진행 중인 새 값 쓰기가 성공·실패로 끝난 뒤에 stale로 끝난다", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const gate = deferred<boolean>();
    s.plan = [gate.promise];
    const pb = syncWeekMemo(at(63, 2), s.write);
    await flush();
    const pa = syncWeekMemo(at(61, 1), s.write);
    const w = watch(pa);
    await flush();
    assert.equal(w.settled, false, "새 값 쓰기가 끝나기 전에는 끝나지 않음");
    gate.resolve(ok);
    assert.equal(await pa, "stale");
    assert.equal(await pb, ok ? "written" : "failed");
    assert.equal(s.order.length, 1);
  }
});

test("대기 중 밀려난 낡은 값도 자기를 밀어낸 쓰기가 끝난 뒤에 stale로 끝난다", async () => {
  const s = fakeStore();
  const [g1, g2] = [deferred<boolean>(), deferred<boolean>()];
  s.plan = [g1.promise, g2.promise];
  const pz = syncWeekMemo(at(50, 1), s.write);
  await flush();
  const w = watch(syncWeekMemo(at(61, 2), s.write));
  const pb = syncWeekMemo(at(63, 3), s.write);
  g1.resolve(true);
  await pz;
  await flush();
  assert.equal(s.order.length, 2);
  assert.equal(w.settled, false);
  g2.resolve(true);
  await pb;
  await flush();
  assert.equal(w.value, "stale");
});

test("awaitWeekMemoIdle은 진행·대기 중인 쓰기가 성공·실패로 끝난 뒤에 끝나고 없으면 바로 끝난다", async () => {
  await awaitWeekMemoIdle();
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const [g1, g2] = [deferred<boolean>(), deferred<boolean>()];
    s.plan = [g1.promise, g2.promise];
    const first = syncWeekMemo(at(61, 1), s.write);
    const w0 = watch(awaitWeekMemoIdle()); // 아직 시작 전인 예약도 기다린다
    await flush();
    assert.equal(w0.settled, false);
    const second = syncWeekMemo(at(63, 2), s.write);
    const w = watch(awaitWeekMemoIdle());
    g1.resolve(ok);
    await first;
    await flush();
    assert.equal(w0.settled, true);
    assert.equal(w.settled, false, "대기 중이던 쓰기까지 기다림");
    g2.resolve(ok);
    await second;
    await flush();
    assert.equal(w.settled, true);
    assert.equal(s.order.length, 2, "기다림은 쓰기를 새로 시작하지 않음");
  }
});

test("awaitWeekMemoIdle은 부른 뒤에 들어온 쓰기를 기다리지 않고 다시 부르면 기다린다", async () => {
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const [g1, g2] = [deferred<boolean>(), deferred<boolean>()];
    s.plan = [g1.promise, g2.promise];
    const first = syncWeekMemo(at(61, 1), s.write);
    await flush();
    const w = watch(awaitWeekMemoIdle());
    g1.resolve(true);
    await first;
    await ticks(gap);
    const second = syncWeekMemo(at(63, 2), s.write); // 기다림이 끝난 때와 다음 일 사이에 들어온 쓰기
    await flush();
    assert.equal(w.settled, true, "이미 부른 기다림은 늘어나지 않음");
    const again = watch(awaitWeekMemoIdle());
    await flush();
    assert.equal(again.settled, false, "다시 부르면 새 쓰기를 기다림");
    g2.resolve(true);
    await second;
    await flush();
    assert.equal(again.settled, true);
  }
});

test("skip=same은 쓰지 않고 skipped이며 done을 만들지 않고 낡은 값을 막는다", async () => {
  const s = fakeStore();
  s.memo = at(60, 0);
  const [a, b] = [at(61, 1), at(60, 2)];
  assert.equal(await syncWeekMemo(b, s.write, { skip: "same" }), "skipped");
  assert.equal(await syncWeekMemo(a, s.write), "stale");
  assert.equal(s.order.length, 0);
  assert.equal(await syncWeekMemo(b, s.write), "written", "생략은 reused 를 만들지 않음");
  assert.deepEqual(s.order, [b]);
  assert.equal(await syncWeekMemo(at(60, 3), s.write, { skip: "same" }), "skipped", "마지막 쓰기가 같은 값으로 성공 → 생략 허용");
  assert.equal(s.order.length, 1);
});

test("낡은 값 쓰기가 진행 중이거나 성공한 뒤 온 skip=same 새 값은 쓴다", async () => {
  const [a, b] = [at(61, 1), at(60, 2)];
  for (const okA of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const gate = deferred<boolean>();
    s.plan = [gate.promise];
    const pa = syncWeekMemo(a, s.write);
    await flush();
    const pb = syncWeekMemo(b, s.write, { skip: "same" });
    gate.resolve(okA);
    assert.deepEqual(await Promise.all([pa, pb]), [okA ? "written" : "failed", "written"]);
    assert.deepEqual(s.order, [a, b]);
    assert.deepEqual(s.memo, b);
  }
  // 같은 사용량이라도 앞 쓰기가 진행 중이면 결과를 모르므로 건너뛰지 않는다(부른 때의 상태로 정함)
  resetWeekMemoSyncForTest();
  const same = fakeStore();
  const g = deferred<boolean>();
  same.plan = [g.promise];
  const p1 = syncWeekMemo(at(60, 1), same.write);
  await flush();
  const p2 = syncWeekMemo(b, same.write, { skip: "same" });
  g.resolve(true);
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.equal(same.order.length, 2);

  resetWeekMemoSyncForTest();
  const s = fakeStore();
  assert.equal(await syncWeekMemo(a, s.write), "written");
  assert.equal(await syncWeekMemo(b, s.write, { skip: "same" }), "written");
  assert.deepEqual(s.memo, b);
});

test("복구 쓰기가 실패하면 skip=same이어도 다시 쓴다", async () => {
  const s = fakeStore();
  s.memo = at(60, 0);
  s.plan = [true, false];
  const [a, b] = [at(61, 1), at(60, 2)];
  assert.equal(await syncWeekMemo(a, s.write), "written");
  assert.equal(await syncWeekMemo(b, s.write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(b, s.write, { skip: "same" }), "written");
  assert.deepEqual(s.order, [a, b, b]);
  assert.deepEqual(s.memo, b);
});

test("skip=newer는 앞 쓰기 기록과 상관없이 쓰지 않고 엔진 값을 남긴다", async () => {
  const c = at(80, 9);
  for (const before of ["none", "ok", "failed"] as const) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    s.plan = [before === "ok"];
    if (before !== "none") await syncWeekMemo(at(60, 1), s.write);
    const n = s.order.length;
    s.memo = c; // 엔진이 기록
    for (let i = 0; i < 2; i++) assert.equal(await syncWeekMemo(at(61, 2), s.write, { skip: "newer" }), "skipped", before);
    assert.equal(s.order.length, n);
    assert.deepEqual(s.memo, c);
    assert.equal(await syncWeekMemo(at(60, 1), s.write), "stale", "생략해도 최신 확인 시각은 등록");
  }
  // 대기 중인 낡은 쓰기도 멈춘다
  resetWeekMemoSyncForTest();
  const s = fakeStore();
  const pa = syncWeekMemo(at(60, 1), s.write);
  const pb = syncWeekMemo(at(61, 2), s.write, { skip: "newer" });
  assert.deepEqual(await Promise.all([pa, pb]), ["stale", "skipped"]);
  assert.equal(s.order.length, 0);
});

test("같은 확인 시각에 다른 값은 진행 중·성공 후·실패 후 두 순서 모두 나중 값을 쓴다", async () => {
  const [x, y] = [at(61, 1), at(60, 1)];
  for (const [first, second] of [[x, y], [y, x]]) {
    for (const phase of ["running-ok", "running-failed", "ok", "failed"] as const) {
      resetWeekMemoSyncForTest();
      const s = fakeStore();
      const okFirst = phase.endsWith("ok");
      const gate = deferred<boolean>();
      s.plan = [gate.promise];
      const p1 = syncWeekMemo(first, s.write);
      await flush();
      if (!phase.startsWith("running")) { gate.resolve(okFirst); await p1; }
      const p2 = syncWeekMemo(second, s.write);
      await flush();
      gate.resolve(okFirst);
      assert.deepEqual(await Promise.all([p1, p2]), [okFirst ? "written" : "failed", "written"], phase);
      assert.deepEqual(s.order, [first, second], "합류·재사용하지 않고 따로 씀");
      assert.deepEqual(s.memo, second);
      assert.equal(await syncWeekMemo(second, s.write), "reused");
      assert.equal(await syncWeekMemo(first, s.write), "written", "먼저 값이 다시 등록되면 앞 성공을 재사용하지 않음");
      assert.deepEqual(s.memo, first);
    }
  }
  // 초기화 시각만 달라도 다른 값
  resetWeekMemoSyncForTest();
  const s = fakeStore();
  await syncWeekMemo(x, s.write);
  assert.equal(await syncWeekMemo({ ...x, resetsAt: new Date(T0 + 4 * 24 * 3600_000).toISOString() }, s.write), "written");
});

test("같은 확인 시각에서 값별 시도 횟수를 따로 세고 더 새 확인 시각에서만 초기화한다", async () => {
  for (const [p, q] of [[61, 60], [60, 61]]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    s.plan = Array(20).fill(false);
    for (let i = 0; i < 3; i++) await syncWeekMemo(at(p, 1), s.write);
    assert.equal(await syncWeekMemo(at(q, 1), s.write), "failed");
    assert.equal(s.order.length, 4, "다른 값은 자기 횟수로 시도");
    assert.equal(await syncWeekMemo(at(p, 1), s.write), "failed");
    assert.equal(s.order.length, 4, "상한에 닿은 값은 다른 값을 거쳐도 더 시도하지 않음");
    for (let i = 0; i < 3; i++) await syncWeekMemo(at(q, 1), s.write);
    assert.equal(s.order.length, 6, "다른 값도 총 3회까지");
    assert.equal(await syncWeekMemo(at(p, 2), s.write), "failed");
    assert.equal(s.order.length, 7, "더 새 확인 시각은 횟수 초기화");
  }
});

test("상한에 닿은 값은 대기 중인 다른 값을 밀어내지 않는다", async () => {
  const s = fakeStore();
  s.plan = [false, false, false];
  const [a, b] = [at(61, 1), at(60, 1)];
  for (let i = 0; i < 3; i++) await syncWeekMemo(a, s.write);
  assert.deepEqual(await Promise.all([syncWeekMemo(b, s.write), syncWeekMemo(a, s.write)]), ["written", "failed"]);
  assert.deepEqual(s.memo, b);
});

test("확인 시각을 읽을 수 없는 값은 쓰지 않고 failed", async () => {
  const s = fakeStore();
  assert.equal(await syncWeekMemo({ ...at(61, 1), checkedAt: "not-a-date" }, s.write), "failed");
  assert.equal(s.order.length, 0);
  assert.equal(await syncWeekMemo(at(61, 1), s.write), "written", "최신 값 등록을 망가뜨리지 않음");
});

// ---------------------------------------------------------------- 실제 writeWeekMemo (바깥 요청만 가짜)

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const LABEL_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type Method = "GET" | "PATCH" | "POST";
const HANG = "hang" as const;

/** 허브 라벨 하나만 있는 GitHub. on 이 응답을 주면 그 응답, HANG 이면 signal 이 멈출 때까지 응답하지 않는다. */
function fakeHub(desc: string | null | undefined) {
  const hub = {
    desc, // undefined = 라벨 없음
    calls: [] as Method[],
    patched: [] as string[], // 보낸 PATCH 의 설명(실패한 것 포함)
    puts: [] as string[], // 실제로 반영된 설명
    active: 0,
    maxActive: 0,
    aborted: 0,
    on: null as null | ((method: Method, n: number) => Promise<Response | typeof HANG | void> | Response | typeof HANG | void),
    writes: () => hub.calls.filter((m) => m !== "GET").length,
    fetch: (async (url: string | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET") as Method;
      const path = new URL(String(url)).pathname;
      assert.equal(path, method === "POST" ? `/repos/${HUB_REPO}/labels` : LABEL_PATH);
      hub.calls.push(method);
      if (method === "PATCH") hub.patched.push((JSON.parse(String(init!.body)) as { description: string }).description);
      const n = hub.calls.filter((m) => m === method).length;
      if (method !== "GET") hub.maxActive = Math.max(hub.maxActive, ++hub.active);
      try {
        const custom = await hub.on?.(method, n);
        if (custom === HANG) {
          return await new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => { hub.aborted++; reject(init.signal!.reason); }));
        }
        if (custom) return custom;
        if (method === "GET") return hub.desc === undefined ? json(404, {}) : json(200, { name: WEEKLY_MEMO_LABEL, description: hub.desc });
        if (method === "PATCH" && hub.desc === undefined) return json(404, {});
        hub.desc = (JSON.parse(String(init!.body)) as { description: string }).description;
        hub.puts.push(hub.desc);
        return json(method === "POST" ? 201 : 200, {});
      } finally { if (method !== "GET") hub.active--; }
    }) as typeof fetch,
    sync: (r: WeekReading, skip?: "same" | "newer", timeoutMs?: number): Promise<WeekMemoSyncOutcome> =>
      syncWeekMemo(r, (x, gate) => writeWeekMemo(x, ENV, hub.fetch, { gate, timeoutMs }), { skip }),
  };
  return hub;
}
const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });

test("쓰기 토큰이 없으면 GitHub 호출 없이 failed", async () => {
  const h = fakeHub(undefined);
  assert.equal(await writeWeekMemo(at(61, 1), {}, h.fetch), "failed");
  assert.equal(await syncWeekMemo(at(61, 1), (x, gate) => writeWeekMemo(x, { GITHUB_READ_TOKEN: "ghp_read_only" }, h.fetch, { gate })), "failed");
  assert.equal(h.calls.length, 0);
});

test("PATCH 404 뒤 생성 POST가 실패하면 failed이고 다음 호출에서 다시 쓴다", async () => {
  const h = fakeHub(undefined);
  h.on = (m, n) => (m === "POST" && n === 1 ? json(500, {}) : undefined);
  assert.equal(await h.sync(at(61, 1)), "failed");
  assert.deepEqual(h.calls, ["GET", "PATCH", "POST"]);
  assert.equal(await h.sync(at(61, 1)), "written");
  assert.equal(h.desc, weekMemo(at(61, 1)));
});

test("재조회·PATCH·POST가 응답하지 않으면 제한 시간 뒤 중단되어 failed이고 다음 쓰기가 진행된다", async () => {
  for (const method of ["GET", "PATCH", "POST"] as const) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(undefined);
    h.on = (m, n) => (m === method && n === 1 ? HANG : undefined);
    const pa = h.sync(at(61, 1), undefined, 40);
    await flush();
    const pb = h.sync(at(63, 2), undefined, 40); // 응답 없는 쓰기 뒤에 대기
    const idle = awaitWeekMemoIdle();
    assert.equal(await pa, "failed", method);
    assert.equal(h.aborted, 1, `${method}: signal 로 중단됨`);
    assert.equal(await pb, "written", method);
    await idle;
    assert.equal(h.desc, weekMemo(at(63, 2)));
  }
});

test("응답 본문이 끝나지 않아도 제한 시간 뒤 failed", async () => {
  const h = fakeHub(weekMemo(at(50, 0)));
  h.on = (m) => (m === "GET" ? new Response(new ReadableStream({ start() { /* 끝나지 않는 본문 */ } }), { status: 200 }) : undefined);
  assert.equal(await h.sync(at(61, 1), undefined, 40), "failed");
  assert.equal(h.writes(), 0);
});

test("쓰기 직전 더 새 값을 보존하면 skipped이고 기록과 시도 횟수가 그대로다", async () => {
  const h = fakeHub(weekMemo(at(50, 0)));
  const [a, b] = [at(61, 1), at(60, 2)];
  assert.equal(await h.sync(a), "written");
  const c = weekMemo(at(80, 9));
  h.desc = c;
  for (let i = 0; i < 5; i++) assert.equal(await h.sync(b), "skipped", "상한 3회에 세지 않음");
  assert.equal(h.desc, c);
  assert.equal(h.writes(), 1, "A 쓰기 하나뿐");
  // 기록은 여전히 A: 값이 같은 새 A' 는 same 으로 건너뛰고, 값이 다른 B 는 건너뛰지 않는다
  h.desc = weekMemo(at(50, 0));
  h.on = (m) => (m === "PATCH" ? json(500, {}) : undefined);
  for (let i = 0; i < 4; i++) assert.equal(await h.sync(b, "same"), "failed");
  assert.equal(h.writes(), 4, "보존한 뒤에도 B 의 3회가 온전히 남아 있음");
  resetWeekMemoSyncForTest();
  const k = fakeHub(weekMemo(at(50, 0)));
  await k.sync(a);
  k.desc = c;
  assert.equal(await k.sync(b), "skipped");
  assert.equal(await k.sync(at(61, 3), "same"), "skipped");
  assert.deepEqual(k.calls, ["GET", "PATCH", "GET"], "마지막 실제 쓰기 기록이 A 성공 그대로라 재조회도 하지 않음");
});

test("대기 중 엔진이 갱신하면 skipped이고 같은 값을 다시 요청해도 덮지 않는다", async () => {
  const h = fakeHub(weekMemo(at(50, 0)));
  const gate = deferred<void>();
  const [a, b, c] = [at(61, 1), at(63, 2), weekMemo(at(80, 9))];
  h.on = async (m, n) => {
    if (m === "PATCH" && n === 1) await gate.promise;
    if (m === "GET" && n === 2) h.desc = c; // B 가 허브를 다시 읽기 직전에 엔진이 기록
  };
  const pa = h.sync(a);
  await flush();
  const pb = h.sync(b);
  gate.resolve();
  assert.equal(await pa, "written");
  assert.equal(await pb, "skipped");
  assert.equal(await h.sync(b), "skipped");
  assert.equal(h.desc, c);
  assert.deepEqual(h.puts, [weekMemo(a)]);
});

test("A 재조회 중 더 새 B가 same으로 등록되면 A는 쓰지 않고 메모가 그대로 남는다", async () => {
  const memo = weekMemo(at(60, 0));
  const h = fakeHub(memo);
  const gate = deferred<void>();
  h.on = async (m) => { if (m === "GET") await gate.promise; };
  const pa = h.sync(at(61, 1));
  await flush();
  assert.deepEqual(h.calls, ["GET"]);
  const pb = h.sync(at(60, 2), "same");
  await flush();
  gate.resolve();
  assert.deepEqual(await Promise.all([pa, pb]), ["stale", "skipped"]);
  assert.equal(h.writes(), 0);
  assert.equal(h.desc, memo);
});

test("PATCH 404 뒤 더 새 값이 등록되면 낡은 값으로 라벨을 만들지 않는다", async () => {
  const h = fakeHub(undefined);
  const gate = deferred<void>();
  h.on = async (m, n) => { if (m === "PATCH" && n === 1) await gate.promise; };
  const pa = h.sync(at(61, 1));
  await flush();
  const pb = h.sync(at(63, 2));
  gate.resolve();
  assert.deepEqual(await Promise.all([pa, pb]), ["stale", "written"]);
  assert.deepEqual(h.puts, [weekMemo(at(63, 2))]);
});

test("앞 작업이 예약·재조회·쓰기 중일 때 같은 값은 skip=same이어도 합류한다", async () => {
  for (const phase of ["queued", "GET", "PATCH"] as const) {
    for (const skip of [undefined, "same"] as const) {
      for (const ok of [true, false]) {
        resetWeekMemoSyncForTest();
        const h = fakeHub(weekMemo(at(50, 0)));
        const gate = deferred<void>();
        h.on = async (m) => {
          if (m === phase) await gate.promise;
          if (m === "PATCH" && !ok) return json(500, {});
        };
        const p1 = h.sync(at(61, 1));
        if (phase !== "queued") await flush();
        const p2 = h.sync(at(61, 1), skip);
        await ticks(1);
        gate.resolve();
        const want = ok ? "written" : "failed";
        assert.deepEqual(await Promise.all([p1, p2]), [want, want], `${phase} ${skip}`);
        assert.deepEqual(h.calls, ["GET", "PATCH"], "재조회·쓰기 1회");
      }
    }
  }
});

test("취소가 정해진 작업에는 합류하지 않고 새로 쓴다", async () => {
  // A 의 재확인이 B 때문에 막힌 뒤, A 의 write 가 아직 돌려주지 않은 사이에 같은 A 가 다시 온다
  const [a, b] = [at(61, 1), at(60, 1)];
  const leaving = deferred<void>();
  const reread = deferred<void>();
  let n = 0;
  const puts: WeekReading[] = [];
  const write = async (r: WeekReading, gate: { hold(): void; send(): boolean }) => {
    gate.hold();
    const first = ++n === 1;
    if (first) await reread.promise;
    if (!gate.send()) { await leaving.promise; return "skipped" as const; }
    puts.push(r);
    return "written" as const;
  };
  const p1 = syncWeekMemo(a, write);
  await flush();
  const p2 = syncWeekMemo(b, write);
  reread.resolve();
  await flush();
  const p3 = syncWeekMemo(a, write);
  leaving.resolve();
  assert.deepEqual(await Promise.all([p1, p2, p3]), ["stale", "stale", "written"]);
  assert.deepEqual(puts, [a]);
});

test("취소로 끝났지만 아직 지워지지 않은 한 박자에 같은 값이 다시 와도 합류하지 않고 마지막 값이 남는다", async () => {
  // 실제 writeWeekMemo: A 재조회 중 B 등록 → 재조회 응답 → n 박자 뒤 A 다시. 취소가 정해지고 정리되기까지의 모든 박자를 지나간다
  const [a, b] = [at(61, 1), at(60, 1)];
  const outcomes = new Set<WeekMemoSyncOutcome>();
  for (const gap of [0, 1, 2]) for (let n = 0; n <= 40; n++) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(at(50, 0)));
    const gate = deferred<void>();
    h.on = async (m, i) => { if (m === "GET" && i === 1) await gate.promise; };
    const p1 = h.sync(a);
    await flush();
    const p2 = h.sync(b);
    await ticks(gap);
    gate.resolve();
    await ticks(n);
    const p3 = h.sync(a);
    const label = `${gap}/${n}`;
    const got = await Promise.all([p1, p2, p3]);
    outcomes.add(got[0]);
    assert.equal(got[2], "written", `${label}: 마지막 호출이 stale 로 끝나지 않음`);
    assert.equal(h.desc, weekMemo(a), label);
    assert.equal(h.puts.filter((d) => d === weekMemo(a)).length, 1, `${label}: A 의 실제 쓰기는 한 번`);
    assert.equal(h.maxActive, 1, label);
  }
  assert.deepEqual([...outcomes].sort(), ["stale", "written"], "취소가 정해지기 전과 뒤를 모두 지나감");
});

test("세 번째 PATCH를 보낸 뒤 취소된 값이 정리 전에 다시 와도 네 번째 PATCH를 보내지 않는다", async () => {
  for (const [a, b] of [[at(61, 1), at(60, 1)], [at(60, 1), at(61, 1)]]) {
    const outcomes = new Set<WeekMemoSyncOutcome>();
    for (let n = 0; n <= 40; n++) {
      resetWeekMemoSyncForTest();
      const h = fakeHub(undefined);
      const gate = deferred<void>();
      h.on = async (m, i) => {
        if (m === "PATCH" && i <= 2) return json(500, {});
        if (m === "PATCH" && i === 3) await gate.promise; // 그 뒤 404
      };
      for (let i = 0; i < 2; i++) assert.equal(await h.sync(a), "failed");
      const p1 = h.sync(a);
      await flush();
      const p2 = h.sync(b);
      gate.resolve();
      await ticks(n);
      const p3 = h.sync(a);
      const got = await Promise.all([p1, p2, p3]);
      outcomes.add(got[2]);
      const label = `A ${a.pct}% ${n}박자: ${got.join(",")}`;
      assert.equal(h.patched.filter((d) => d === weekMemo(a)).length, 3, `${label} — A 의 PATCH 는 3회까지`);
      // A 가 살아나 생성까지 갔거나(written), 상한에 닿아 대기하던 B 가 쓰였거나 둘 중 하나
      if (got[2] === "written") assert.equal(h.desc, weekMemo(a), label);
      else {
        assert.deepEqual(got, ["stale", "written", "failed"], label);
        assert.equal(h.desc, weekMemo(b), label);
      }
    }
    assert.deepEqual([...outcomes].sort(), ["failed", "written"], "취소가 정해지기 전과 뒤를 모두 지나감");
  }
});

test("건너뛴 호출은 진행 중인 앞 쓰기가 성공·실패로 끝난 뒤에 skipped로 끝난다", async () => {
  for (const [skip, held] of [["newer", "PATCH"], ["newer", "GET"], ["same", "GET"]] as const) {
    for (const ok of [true, false]) {
      resetWeekMemoSyncForTest();
      const h = fakeHub(weekMemo(at(60, 0)));
      const gate = deferred<void>();
      h.on = async (m) => {
        if (m !== held) return;
        await gate.promise;
        if (!ok) return json(500, {});
      };
      const label = `${skip} ${held} ${ok}`;
      const pa = h.sync(at(61, 1));
      await flush();
      const pb = h.sync(at(60, 2), skip);
      const w = watch(pb);
      await flush();
      assert.equal(w.settled, false, `${label}: 앞 쓰기가 끝나기 전에는 끝나지 않음`);
      gate.resolve();
      assert.equal(await pb, "skipped", label);
      assert.equal(await pa, !ok ? "failed" : held === "GET" ? "stale" : "written", label);
      assert.deepEqual(h.calls, held === "GET" ? ["GET"] : ["GET", "PATCH"], `${label}: 건너뛴 값은 바깥 요청 0회`);
    }
  }
});

test("실제 PATCH가 실패하면 쓰기 기록에 남아 앞 성공과 같은 값도 skip=same으로 건너뛰지 않는다", async () => {
  const h = fakeHub(weekMemo(at(50, 0)));
  assert.equal(await h.sync(at(61, 1)), "written");
  h.on = (m, n) => (m === "PATCH" && n === 2 ? json(500, {}) : undefined);
  assert.equal(await h.sync(at(60, 2)), "failed");
  const c = at(61, 3);
  assert.equal(await h.sync(c, "same"), "written", "B 가 반영됐는지 모르므로 A 와 같은 값이라도 다시 씀");
  assert.equal(h.desc, weekMemo(c));
  assert.equal(await h.sync(at(61, 4), "same"), "skipped", "성공으로 끝난 뒤에는 다시 건너뜀");
});

test("아주 큰 값·아주 작은 값도 읽을 수 있는 메모로 쓰고 확인 시각의 양 끝을 올바르게 비교한다", async () => {
  // 사용량: 넘침(×10 이 Infinity)·밑넘침·소수 정밀도
  for (const [pct, want] of [[Number.MAX_VALUE, 100], [1e308, 100], [1000, 100], [Number.MIN_VALUE, 0], [0, 0], [0.04, 0], [0.1 + 0.2, 0.3], [99.95, 100]]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(at(50, 0)));
    assert.equal(await h.sync(at(pct, 1)), "written", String(pct));
    assert.equal(parseWeekMemo(h.desc)?.pct, want, String(pct));
    assert.equal(await h.sync(at(pct, 1)), "reused");
  }
  // 확인 시각: 날짜로 나타낼 수 있는 처음·마지막, 그 밖은 읽을 수 없는 값
  resetWeekMemoSyncForTest();
  const s = fakeStore();
  const [min, max] = [-8.64e15, 8.64e15].map((t) => ({ ...at(61, 1), checkedAt: new Date(t).toISOString() }));
  assert.equal(await syncWeekMemo({ ...at(61, 1), checkedAt: "+275760-09-13T00:00:00.001Z" }, s.write), "failed");
  assert.equal(await syncWeekMemo(min, s.write), "written");
  assert.equal(await syncWeekMemo(max, s.write), "written");
  assert.equal(await syncWeekMemo(min, s.write), "stale");
  assert.deepEqual(s.order, [min, max]);
  // 허브 메모의 확인 시각이 터무니없이 먼 미래면 엔진처럼 무시하고 덮어쓴다
  resetWeekMemoSyncForTest();
  const h = fakeHub(weekMemo(max));
  assert.equal(await h.sync(at(61, 1)), "written");
});

test("실제 쓰기 전 실패는 쓰기 기록을 바꾸지 않고 시도 횟수만 센다", async () => {
  const h = fakeHub(weekMemo(at(50, 0)));
  const [a, b] = [at(61, 1), at(60, 1)];
  assert.equal(await h.sync(a), "written");
  h.on = (m, n) => (m === "GET" ? (n === 3 ? HANG : json(500, {})) : undefined);
  for (let i = 0; i < 4; i++) assert.equal(await h.sync(b, undefined, 30), "failed");
  assert.equal(h.calls.filter((m) => m === "GET").length, 4, "A 1회 + B 3회(상한)");
  assert.equal(h.writes(), 1);
  assert.equal(await h.sync(a), "reused", "허브에는 여전히 A 가 있음");
  assert.equal(await syncWeekMemo(at(61, 2), (x, gate) => writeWeekMemo(x, {}, h.fetch, { gate })), "failed");
  assert.equal(await h.sync(at(61, 3), "same"), "skipped", "토큰 없음도 기록을 바꾸지 않음");
  assert.equal(h.calls.length, 5);
});

test("200이어도 description이 없거나 타입이 틀리거나 JSON이 깨지면 쓰기 0회 failed", async () => {
  const bodies = ["{}", '{"name":"x"}', '{"description":5}', '{"description":{}}', '{"description":[]}', '{"description":false}', "null", "[]", '"x"', "<html>", "", '{"description":"7일'];
  for (const body of bodies) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(at(50, 0)));
    h.on = (m) => (m === "GET" ? new Response(body, { status: 200 }) : undefined);
    assert.equal(await h.sync(at(61, 1)), "failed", body);
    assert.equal(h.writes(), 0, body);
  }
  for (const status of [204, 401, 403, 500, 503]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(at(50, 0)));
    h.on = (m) => (m === "GET" ? new Response(null, { status }) : undefined);
    assert.equal(await h.sync(at(61, 1)), "failed", String(status));
    assert.equal(h.writes(), 0, String(status));
  }
});

test("허브 메모가 404·빈 설명·지난 메모면 쓰기 1회 written", async () => {
  const past = weekMemo({ pct: 99, resetsAt: new Date(T0 - 3600_000).toISOString(), checkedAt: new Date(T0 - 2 * 3600_000).toISOString() });
  // 확인 시각은 더 늦지만 초기화 시각이 이미 지난 메모: 엔진도 무시하므로 덮어쓴다
  const pastLater = weekMemo({ pct: 99, resetsAt: new Date(T0 - 1000).toISOString(), checkedAt: at(0, 50).checkedAt });
  for (const [name, desc] of [["404", undefined], ["빈 글자", ""], ["null", null], ["지난 메모", past], ["지난 메모·늦은 확인", pastLater]] as const) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(desc);
    assert.equal(await h.sync(at(61, 1)), "written", name);
    assert.deepEqual(h.puts, [weekMemo(at(61, 1))], name);
  }
});

test("비어 있지 않은 잘못된 메모면 쓰기 0회 failed", async () => {
  const good = weekMemo(at(60, 0));
  for (const desc of [" ", "\n\t ", "메모", good.slice(0, -10), good.slice(0, 12), good.replace("60%", "160%"), good.replace(/확인 .*/, "확인 x")]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(desc);
    assert.equal(await h.sync(at(61, 1)), "failed", JSON.stringify(desc));
    assert.equal(h.writes(), 0);
    assert.equal(h.desc, desc);
  }
});

test("허브 메모와 확인 시각이 같을 때 글자까지 같으면 쓰지 않고 값이 다르면 쓴다", async () => {
  const a = at(61, 5);
  const h = fakeHub(weekMemo(a));
  assert.equal(await h.sync(a), "skipped");
  assert.equal(await h.sync(a), "skipped", "생략은 reused 를 만들지 않음");
  assert.equal(h.writes(), 0);
  assert.equal(await h.sync(at(60, 5)), "written", "같은 확인 시각의 다른 값은 나중에 등록된 값");
  assert.equal(h.desc, weekMemo(at(60, 5)));
  resetWeekMemoSyncForTest();
  const k = fakeHub(weekMemo(at(61, 4)));
  assert.equal(await k.sync(a), "written", "값만 같고 확인 시각이 오래됐으면 새로 씀");
  assert.equal(k.desc, weekMemo(a));
});

test("A·B·A 세 호출을 모든 시점·박자로 돌려도 마지막 값이 남고 같은 값을 잇달아 두 번 쓰지 않는다", async () => {
  const [a, b] = [at(61, 1), at(60, 1)];
  // 다음 호출이 들어오는 때. queued: 등록 직후(중간 await 없음) · started: 등록하고 gap 박자 뒤 · reading·sending: 그 값의 재조회·PATCH 가
  // 허브에 닿아 붙잡힌 동안 · ok·failed: 그 호출이 성공·실패로 끝난 뒤
  const phases = ["queued", "started", "reading", "sending", "ok", "failed"] as const;
  type Phase = (typeof phases)[number];
  const orders = [[a, b, a], [a, a, b], [b, a, a]];
  // 같은 값을 잇달아 부르면 만들 수 없는 때: 이미 성공했으면 다시 읽거나 쓰지 않고, 재조회를 지난 쓰기는 되돌아가지 않는다
  const impossible = (p1: Phase, p2: Phase) =>
    (p1 === "ok" && (p2 === "reading" || p2 === "sending" || p2 === "failed")) || (p2 === "reading" && (p1 === "sending" || p1 === "started"));
  let runs = 0;
  for (const order of orders) for (const p1 of phases) for (const p2 of phases) for (const gap of [0, 1, 2]) {
    if (order[0] === order[1] && impossible(p1, p2)) continue;
    const label = `${order.map((r) => r.pct).join("→")} ${p1}/${p2}/${gap}`;
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(at(50, 0)));
    const log: string[] = []; // 허브에 닿은 요청 "<값>:<메서드>"
    const holds = new Map<string, { entered: ReturnType<typeof deferred<void>>; gate: ReturnType<typeof deferred<void>> }>();
    let sender = 0; // 지금 요청을 보내는 값(on 은 요청과 같은 박자에 불린다)
    let failing: number | null = null;
    h.on = async (m) => {
      const who = sender, key = `${who}:${m}`;
      log.push(key);
      const held = holds.get(key);
      if (held) { held.entered.resolve(); await held.gate.promise; }
      if (m === "PATCH" && failing === who) { failing = null; return json(500, {}); }
    };
    const call = (r: WeekReading) => syncWeekMemo(r, (x, gate) => {
      const tagged = ((url, init) => { sender = x.pct; return h.fetch(url, init); }) as typeof fetch;
      return writeWeekMemo(x, ENV, tagged, { gate });
    });
    const outs: Promise<WeekMemoSyncOutcome>[] = [];
    /** r 을 부르고 phase 가 정한 때까지 간다. 앞 호출을 붙잡고 있었다면 r 을 등록한 뒤에 놓아준다(queued·started 는 계속 붙잡아 둔다). */
    const step = async (r: WeekReading, phase: Phase) => {
      const key = phase === "reading" ? `${r.pct}:GET` : phase === "sending" ? `${r.pct}:PATCH` : null;
      if (key && !holds.has(key)) holds.set(key, { entered: deferred<void>(), gate: deferred<void>() });
      if (phase === "failed") failing = r.pct;
      const p = call(r);
      outs.push(p);
      if (phase === "queued") return;
      if (phase !== "started") for (const [k, v] of holds) if (k !== key) v.gate.resolve();
      if (key) await holds.get(key)!.entered.promise;
      if (phase === "ok") assert.ok(["written", "reused"].includes(await p), `${label}: 성공한 뒤`);
      if (phase === "failed") assert.equal(await p, "failed", `${label}: 실패한 뒤`);
      await ticks(gap);
      if (key) assert.equal(log.at(-1), key, `${label}: ${phase} 상태에서 다음 호출이 들어감`);
    };
    // step 은 첫 await 까지 한 박자에 돌므로 queued 는 await 하지 않아야 다음 호출이 바로 이어진다
    const s1 = step(order[0], p1);
    if (p1 !== "queued") await s1;
    else assert.equal(log.length, 0, `${label}: 첫 호출은 시작 전`);
    const before = log.length;
    const s2 = step(order[1], p2);
    if (p2 !== "queued") await s2;
    else assert.equal(log.length, before, `${label}: 둘째 호출은 시작 전`);
    outs.push(call(order[2]));
    await ticks(gap);
    for (const v of holds.values()) v.gate.resolve();
    const got = await Promise.all(outs);
    // 다른 값 쓰기가 실패해 허브에 마지막 값이 그대로면 다시 읽고 건너뛴다(skipped). 어느 쪽이든 허브에는 마지막 값이 있어야 한다
    assert.ok(["written", "reused", "skipped"].includes(got[2]), `${label}: ${got[2]}`);
    assert.equal(h.desc, weekMemo(order[2]), label);
    for (let i = 1; i < h.puts.length; i++) assert.notEqual(h.puts[i], h.puts[i - 1], `${label}: 같은 값을 잇달아 씀`);
    assert.ok(h.maxActive <= 1, label);
    runs++;
  }
  assert.equal(runs, (3 * 6 * 6 - 5) * 3);
});
