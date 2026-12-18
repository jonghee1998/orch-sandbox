// 2.104.6 재발 방지: 상황판 실시간 주간 사용량 → 허브 메모 쓰기(weekMemoSync.ts + github.ts writeWeekMemo).
// 앞쪽은 가짜 write 로 줄 세우기 규칙을, 뒤쪽('실제 쓰기:')은 실제 writeWeekMemo(다시 읽기·PATCH·POST)를 가짜 허브 fetch 에 이어 돈다.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, runWhenWeekMemoQuiet, syncWeekMemo, type WeekMemoSyncOutcome, type WeekMemoWrite } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const T = Date.now();
const DAY = 24 * 3600_000;
const RESET = new Date(T + 2 * DAY).toISOString();
/** pct, 지금부터 min 분(음수 = 과거) 확인 시각. */
const rd = (pct: number, min: number): WeekReading => ({ pct, resetsAt: RESET, checkedAt: new Date(T + min * 60_000).toISOString() });
const flush = () => new Promise<void>((r) => setImmediate(r));
function deferred<V>() {
  let resolve!: (v: V) => void;
  const promise = new Promise<V>((r) => { resolve = r; });
  return { promise, resolve };
}
function watch<V>(p: Promise<V>) {
  const w = { settled: false, value: undefined as V | undefined };
  p.then((v) => { w.settled = true; w.value = v; });
  return w;
}

// ---------------------------------------------------------------- 가짜 write (가짜 저장소 변수)

type Plan = boolean | "throw" | "skipped" | Promise<boolean | "throw" | "skipped">;
function store(plan: Plan[] = []) {
  const s = { log: [] as WeekReading[], last: null as WeekReading | null, running: 0, maxRunning: 0, plan };
  const write: WeekMemoWrite = async (r) => {
    s.log.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      const step = s.plan.length ? s.plan.shift()! : true;
      const v = await step;
      if (v === "throw") throw new Error("boom");
      if (v === true) s.last = r;
      return v;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

test.beforeEach(() => resetWeekMemoSyncForTest());
test.afterEach(() => resetWeekMemoSyncForTest());

test("실패 뒤 같은 checkedAt 재호출은 다시 쓰고, 성공 뒤에는 쓰기 없이 reused", async () => {
  const { s, write } = store([false, true]);
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.log.length, 2, "실패 뒤 2번째 write");
  assert.equal(await syncWeekMemo(A, write), "reused");
  assert.equal(s.log.length, 2, "성공 뒤 추가 호출 0회");
  assert.deepEqual(s.last, A);
});

test("같은 값 3회 실패 뒤 4번째 호출은 write 0회 failed", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = store([false, false, false, true]);
  const A = rd(61, -1);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.log.length, 3);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.log.length, 3, "4번째는 write 0회");
});

test("write가 throw하면 failed이고 다음 호출에서 다시 쓴다", async () => {
  const { s, write } = store(["throw", true]);
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.log.length, 2);
});

test("더 새 checkedAt이면 시도 횟수를 새로 센다", async () => {
  const { s, write } = store([false, false, false, true]);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(rd(61, -2), write), "failed");
  assert.equal(await syncWeekMemo(rd(61, -2), write), "failed");
  assert.equal(s.log.length, 3);
  assert.equal(await syncWeekMemo(rd(61, -1), write), "written", "새 checkedAt 은 다시 3회");
  assert.equal(s.log.length, 4);
});

test("같은 checkedAt 동시 두 호출은 write 1회, 둘 다 written", async () => {
  const { s, write } = store([true]);
  const A = rd(61, -1);
  assert.deepEqual(await Promise.all([syncWeekMemo(A, write), syncWeekMemo({ ...A }, write)]), ["written", "written"]);
  assert.equal(s.log.length, 1);
});

test("순서 보장: 낡은 A 쓰기 지연 중 새 B → A→B 순서, 마지막 기록 B, 동시 실행 없음", async () => {
  const dA = deferred<boolean>();
  const { s, write } = store([dA.promise, true]);
  const A = rd(61, -2), B = rd(60, -1);
  const pA = syncWeekMemo(A, write);
  await flush();
  const pB = syncWeekMemo(B, write);
  await flush();
  assert.equal(s.log.length, 1, "B 는 A 가 끝날 때까지 기다림");
  dA.resolve(true);
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(s.log.map((r) => r.pct), [61, 60], "호출 순서 A→B");
  assert.deepEqual(s.last, B, "마지막 기록 B");
  assert.equal(s.maxRunning, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 뒤의 A, chain 대기 중인 A 모두 write 없이 stale", async () => {
  {
    const { s, write } = store([true]);
    const A = rd(61, -2), B = rd(60, -1);
    assert.equal(await syncWeekMemo(B, write), "written");
    assert.equal(await syncWeekMemo(A, write), "stale");
    assert.equal(s.log.length, 1, "A write 0회");
    assert.deepEqual(s.last, B, "마지막 기록 그대로 B");
  }
  resetWeekMemoSyncForTest();
  {
    const dX = deferred<boolean>();
    const { s, write } = store([dX.promise, true, true]);
    const X = rd(50, -3), A = rd(61, -2), B = rd(60, -1);
    const pX = syncWeekMemo(X, write);
    await flush();
    const pA = syncWeekMemo(A, write); // 대기(아직 write 전)
    const pB = syncWeekMemo(B, write);
    dX.resolve(true);
    assert.deepEqual(await Promise.all([pX, pA, pB]), ["written", "stale", "written"]);
    assert.deepEqual(s.log.map((r) => r.pct), [50, 60], "A 는 write 없이 취소");
    assert.deepEqual(s.last, B);
  }
});

test("B 3회 실패 뒤 낡은 A는 stale이고 B의 시도 횟수·상태는 그대로", async () => {
  const { s, write } = store([false, false, false, true]);
  const A = rd(61, -2), B = rd(60, -1);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.log.length, 3, "A write 0회");
  assert.equal(await syncWeekMemo(B, write), "failed", "B 는 여전히 상한");
  assert.equal(s.log.length, 3);
});

test("stale도 지연된 새 값 쓰기가 끝난 뒤(성공·실패)에야 settle", async () => {
  for (const outcome of [true, false]) {
    resetWeekMemoSyncForTest();
    const dB = deferred<boolean>();
    const { s, write } = store([dB.promise]);
    const A = rd(61, -2), B = rd(60, -1);
    const pB = syncWeekMemo(B, write);
    await flush();
    const wA = watch(syncWeekMemo(A, write));
    await flush();
    await flush();
    assert.equal(wA.settled, false, `B(${outcome}) 가 풀리기 전에는 settle 안 함`);
    dB.resolve(outcome);
    assert.equal(await pB, outcome ? "written" : "failed");
    await flush();
    assert.equal(wA.settled, true);
    assert.equal(wA.value, "stale");
    assert.equal(s.log.length, 1, "A write 0회");
  }
});

test("awaitWeekMemoIdle: 지연 중엔 기다리고 끝나면(성공·실패) settle, 쓰기 없으면 즉시", async () => {
  const idle0 = watch(awaitWeekMemoIdle());
  await flush();
  assert.equal(idle0.settled, true, "쓰기가 없으면 즉시");
  for (const outcome of [true, false, "throw" as const]) {
    resetWeekMemoSyncForTest();
    const d = deferred<boolean | "throw">();
    const { write } = store([d.promise]);
    const p = syncWeekMemo(rd(61, -1), write);
    await flush();
    const idle = watch(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false, `${outcome}: 쓰기 지연 중`);
    d.resolve(outcome);
    await p;
    await flush();
    assert.equal(idle.settled, true, `${outcome}: 끝난 뒤 settle(reject 없음)`);
  }
});

test("skip=same (i): 메모 없이 생략하면 skipped, 뒤의 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const { s, write } = store([true]);
  s.last = rd(60, -10); // 허브 메모 60% 가정
  const A = rd(61, -2), B = rd(60, -1);
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.log.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.log.length, 0, "낡은 A write 0회");
  assert.equal(await syncWeekMemo(B, write), "written", "생략은 done 이 아님 → reused 가 아니라 write");
  assert.equal(s.log.length, 1);
});

test("skip=same (ii)(iii): A 쓰기 진행 중·성공 뒤의 B(same)는 다시 써서 마지막 기록 B", async () => {
  {
    const dA = deferred<boolean>();
    const { s, write } = store([dA.promise, true]);
    s.last = rd(60, -10);
    const A = rd(61, -2), B = rd(60, -1);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write, { skip: "same" });
    dA.resolve(true);
    assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
    assert.deepEqual(s.log.map((r) => r.pct), [61, 60], "호출 순서 A→B");
    assert.deepEqual(s.last, B);
  }
  resetWeekMemoSyncForTest();
  {
    const { s, write } = store([true, true]);
    s.last = rd(60, -10);
    const A = rd(61, -2), B = rd(60, -1);
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastIssued(A) 와 값이 달라 B 를 씀");
    assert.deepEqual(s.last, B);
  }
});

test("skip=same (iv): 복구 쓰기 실패 뒤 같은 B(same)는 다시 쓰고, 진행 중이면 합류", async () => {
  {
    const { s, write } = store([true, false, true]);
    s.last = rd(60, -10);
    const A = rd(61, -2), B = rd(60, -1);
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false → 생략 아님");
    assert.equal(s.log.length, 3);
    assert.deepEqual(s.last, B);
  }
  resetWeekMemoSyncForTest();
  {
    const dB = deferred<boolean>();
    const { s, write } = store([true, dB.promise]);
    const A = rd(61, -2), B = rd(60, -1);
    assert.equal(await syncWeekMemo(A, write), "written");
    const pB1 = syncWeekMemo(B, write, { skip: "same" });
    await flush();
    const pB2 = syncWeekMemo(B, write, { skip: "same" }); // B 진행 중(lastOk=null) → 합류
    dB.resolve(true);
    assert.deepEqual(await Promise.all([pB1, pB2]), ["written", "written"]);
    assert.equal(s.log.length, 2, "B 쓰기 1회");
  }
});

test("skip=newer (v): lastIssued 유무·결과와 상관없이 write 0회 skipped, 엔진 값 C 그대로", async () => {
  for (const first of [null, true, false] as const) {
    resetWeekMemoSyncForTest();
    const { s, write } = store(first === null ? [] : [first]);
    const A = rd(60, -3), B = rd(61, -2), C = rd(80, -1);
    if (first !== null) await syncWeekMemo(A, write);
    const before = s.log.length;
    s.last = C; // 엔진이 더 새 값 C(80%)를 기록
    assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
    assert.equal(s.log.length, before, `${first}: write 0회`);
    assert.deepEqual(s.last, C, "엔진 값 C 그대로");
  }
});

test("같은 checkedAt 다른 값: 진행 중·성공 후·실패 후 × 두 순서, 합류·재사용 없이 나중 값", async () => {
  const A = rd(61, -1), B = rd(62, -1);
  for (const [x, y] of [[A, B], [B, A]]) {
    // 진행 중
    resetWeekMemoSyncForTest();
    {
      const d = deferred<boolean>();
      const { s, write } = store([d.promise, true]);
      const px = syncWeekMemo(x, write);
      await flush();
      const py = syncWeekMemo(y, write);
      d.resolve(true);
      assert.deepEqual(await Promise.all([px, py]), ["written", "written"], "진행 중 x 에 합류하지 않고 y 도 씀");
      assert.deepEqual(s.log.map((r) => r.pct), [x.pct, y.pct]);
      assert.deepEqual(s.last, y, "나중 값");
    }
    // 성공 후
    resetWeekMemoSyncForTest();
    {
      const { s, write } = store([true, true]);
      assert.equal(await syncWeekMemo(x, write), "written");
      assert.equal(await syncWeekMemo(y, write), "written", "다른 값을 성공으로 재사용하지 않음");
      assert.deepEqual(s.last, y);
      assert.equal(s.log.length, 2);
    }
    // 실패 후 — 횟수는 값마다 따로
    resetWeekMemoSyncForTest();
    {
      const { s, write } = store([false, false, false, true]);
      for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(x, write), "failed");
      assert.equal(await syncWeekMemo(y, write), "written", "x 의 실패 횟수를 공유하지 않음");
      assert.deepEqual(s.last, y);
      assert.equal(s.log.length, 4);
    }
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 안 씀(역순도), 새 checkedAt은 초기화", async () => {
  const A = rd(61, -2), B = rd(62, -2);
  for (const [x, y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store([false, false, false, false, true]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(x, write), "failed");
    assert.equal(await syncWeekMemo(y, write), "failed");
    assert.equal(s.log.length, 4, "y 는 시도함");
    assert.equal(await syncWeekMemo(x, write), "failed");
    assert.equal(s.log.length, 4, "x 는 다른 값을 거쳐도 더 시도하지 않음(번갈아 3회 상한 못 넘음)");
    assert.equal(await syncWeekMemo({ ...x, checkedAt: rd(0, -1).checkedAt }, write), "written", "새 checkedAt 은 초기화");
    assert.equal(s.log.length, 5);
  }
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C·C 시도 횟수 3회", async () => {
  for (const aOk of [true, false]) {
    for (const gap of [false, true]) { // gap: A 가 풀린 직후, B 가 시작하기 전 사이에 C 등록
      resetWeekMemoSyncForTest();
      const dA = deferred<boolean>();
      const { s, write } = store([dA.promise, false, false, true]);
      const A = rd(61, -3), B = rd(62, -2), C = rd(63, -1);
      const pA = syncWeekMemo(A, write);
      await flush();
      const pB = syncWeekMemo(B, write);
      let pC: Promise<WeekMemoSyncOutcome>;
      if (gap) { dA.resolve(aOk); pC = syncWeekMemo(C, write); } else { pC = syncWeekMemo(C, write); dA.resolve(aOk); }
      assert.deepEqual(await Promise.all([pA, pB, pC]), [aOk ? "written" : "failed", "stale", "failed"], `A ${aOk} gap ${gap}`);
      assert.equal(await syncWeekMemo(B, write), "stale", "취소된 B 는 다시 와도 낡음");
      assert.equal(await syncWeekMemo(C, write), "failed");
      assert.equal(await syncWeekMemo(C, write), "written", "A·B 가 C 의 횟수를 쓰지 않아 3번째 시도 가능");
      assert.deepEqual(s.log.map((r) => r.pct), [61, 63, 63, 63], "B write 0회");
      assert.deepEqual(s.last, C, "최종 C");
      assert.equal(await syncWeekMemo(C, write), "reused");
    }
  }
});

const ticks = async (k: number) => { for (let i = 0; i < k; i++) await Promise.resolve(); };

test("같은 checkedAt A·B 뒤 취소된 A 예약에 합류하지 않음: 다시 온 A는 새로 써서 written", async () => {
  const A = rd(61, -1), B = rd(62, -1);
  for (const [x, y] of [[A, B], [B, A]]) {
    for (let k = 0; k <= 8; k++) {
      resetWeekMemoSyncForTest();
      const { s, write } = store();
      const p1 = syncWeekMemo(x, write);
      const p2 = syncWeekMemo(y, write);
      await ticks(k);
      const p3 = syncWeekMemo(x, write);
      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
      const name = `${x.pct}-${y.pct}-${x.pct} k=${k} → ${r1},${r2},${r3}`;
      assert.equal(r3, "written", name);
      assert.deepEqual(s.last, x, `${name}: 마지막에 부른 값이 기록`);
      assert.ok(s.log.filter((r) => r.pct === x.pct).length <= 1, `${name}: 같은 값 실제 쓰기 1회 이하`);
    }
  }
});

test("쓰기 직전 다시 읽어 더 새 값 보존(skipped): done·쓰기 기록·시도 횟수 그대로", async () => {
  {
    const { s, write } = store([false, false, "skipped", "skipped", false, true]);
    const A = rd(61, -1);
    assert.equal(await syncWeekMemo(A, write), "failed");
    assert.equal(await syncWeekMemo(A, write), "failed");
    assert.equal(await syncWeekMemo(A, write), "skipped");
    assert.equal(await syncWeekMemo(A, write), "skipped", "done 이 없어 다시 확인");
    assert.equal(await syncWeekMemo(A, write), "failed", "skipped 는 시도 횟수에 안 셈 → 3번째 실제 시도");
    assert.equal(await syncWeekMemo(A, write), "failed");
    assert.equal(s.log.length, 5);
  }
  resetWeekMemoSyncForTest();
  {
    const { s, write } = store([true, "skipped"]);
    const A = rd(60, -3), B = rd(61, -2), C = rd(60, -1);
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write), "skipped");
    assert.equal(await syncWeekMemo(C, write, { skip: "same" }), "skipped", "마지막 실제 쓰기 기록은 여전히 A(성공) → C(같은 값) 생략");
    assert.equal(s.log.length, 2);
  }
});

// ---------------------------------------------------------------- 실제 쓰기: writeWeekMemo + 가짜 허브 fetch

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type Reply = Response | "hang" | Promise<void> | undefined;

/** 허브 orch:claude-week 라벨 하나만 흉내. on(method, n) 이 Response 면 그대로, "hang" 이면 signal 이 올 때까지 응답 없음,
 *  Promise 면 그게 풀린 뒤 보통 처리. n = 그 method 의 몇 번째 호출(1부터). */
function fakeHub(memo?: string) {
  const h = {
    memo,
    calls: [] as { method: string; path: string; body?: string }[],
    written: [] as string[],
    aborted: 0,
    on: null as null | ((method: string, n: number) => Reply),
    f: undefined as unknown as typeof fetch,
  };
  const count: Record<string, number> = {};
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  h.f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    h.calls.push({ method, path: u.pathname, body: init?.body ? String(init.body) : undefined });
    count[method] = (count[method] ?? 0) + 1;
    const r = h.on?.(method, count[method]);
    if (r instanceof Response) return r;
    if (r === "hang") {
      return new Promise<Response>((_, reject) => {
        const sig = init?.signal;
        sig?.addEventListener("abort", () => { h.aborted++; reject(new DOMException("aborted", "AbortError")); });
      });
    }
    if (r) await r;
    if (u.pathname === MEMO_PATH && method === "GET") return h.memo == null ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.memo });
    if (u.pathname === MEMO_PATH && method === "PATCH") {
      if (h.memo == null) return json(404, { message: "Not Found" });
      h.memo = JSON.parse(String(init!.body)).description;
      h.written.push(h.memo!);
      return json(200, {});
    }
    if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") {
      h.memo = JSON.parse(String(init!.body)).description;
      h.written.push(h.memo!);
      return json(201, {});
    }
    return json(404, {});
  }) as typeof fetch;
  return h;
}
const real = (h: ReturnType<typeof fakeHub>, env: Record<string, string> = ENV, timeoutMs?: number): WeekMemoWrite =>
  (x, ctx) => writeWeekMemo(x, env, h.f, { isCurrent: ctx.isCurrent, timeoutMs });
const writesOf = (h: ReturnType<typeof fakeHub>) => h.calls.filter((c) => c.method !== "GET").length;

test("실제 쓰기: 쓰기 토큰 없으면 GitHub 호출 0회 failed", async () => {
  const h = fakeHub();
  assert.equal(await writeWeekMemo(rd(61, -1), {}, h.f), "failed");
  assert.equal(await syncWeekMemo(rd(61, -1), real(h, {})), "failed");
  assert.equal(h.calls.length, 0);
});

test("실제 쓰기: PATCH 404 뒤 생성 POST 실패는 failed, 다음 호출이 다시 만든다", async () => {
  const h = fakeHub();
  h.on = (m, n) => (m === "POST" && n === 1 ? new Response("{}", { status: 500 }) : undefined);
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, real(h)), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.memo, undefined);
  assert.equal(await syncWeekMemo(A, real(h)), "written");
  assert.equal(h.memo, weekMemo(A));
});

test("실제 쓰기: 다시 읽기 404·빈 설명·null 설명·공백 설명·지난 메모는 쓰기 1회, 같은 메모면 0회", async () => {
  const A = rd(61, -2);
  const expiredNewer = weekMemo({ pct: 90, resetsAt: new Date(T - 60_000).toISOString(), checkedAt: new Date(T - 30_000).toISOString() });
  const expiredOld = weekMemo({ pct: 90, resetsAt: new Date(T - 2 * DAY).toISOString(), checkedAt: new Date(T - 3 * DAY).toISOString() });
  const cases: [string, string | null | undefined][] = [["404", undefined], ["빈 설명", ""], ["null 설명", null], ["공백 설명", "   "], ["지난 메모(확인 시각 더 새로움)", expiredNewer], ["지난 메모", expiredOld]];
  for (const [name, memo] of cases) {
    resetWeekMemoSyncForTest();
    const h = fakeHub();
    if (memo !== undefined) h.on = (m) => (m === "GET" ? new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: memo }), { status: 200 }) : undefined);
    if (memo !== undefined) h.memo = String(memo);
    assert.equal(await syncWeekMemo(A, real(h)), "written", name);
    assert.equal(h.written.length, 1, `${name}: 쓰기 1회`);
    assert.equal(h.memo, weekMemo(A));
  }
  resetWeekMemoSyncForTest();
  const h = fakeHub(weekMemo(A));
  assert.equal(await syncWeekMemo(A, real(h)), "skipped", "실제 쓰기가 없으면 written 이 아님");
  assert.equal(writesOf(h), 0, "이미 같은 메모면 PATCH·POST 0회");
});

test("실제 쓰기: 다시 읽은 메모가 이미 같으면 skipped(성공 기록 아님), 메모가 비워진 뒤 같은 값은 다시 써서 복구", async () => {
  const A = rd(61, -2);
  const h = fakeHub(weekMemo(A));
  assert.equal(await writeWeekMemo(A, ENV, h.f), "skipped", "writeWeekMemo 자체도 실제 쓰기 없으면 skipped");
  assert.equal(await syncWeekMemo(A, real(h)), "skipped");
  assert.equal(await syncWeekMemo(A, real(h), { skip: "same" }), "skipped", "쓴 기록이 없어 same 생략(허브 메모를 건드리지 않음)");
  assert.equal(writesOf(h), 0);
  h.memo = ""; // 누가 허브 메모를 비움
  assert.equal(await syncWeekMemo(A, real(h)), "written", "reused 가 아니라 다시 읽고 실제로 써서 복구");
  assert.equal(writesOf(h), 1);
  assert.equal(h.memo, weekMemo(A));
  assert.equal(await syncWeekMemo(A, real(h)), "reused", "실제 쓰기 성공 뒤에만 reused");
  assert.equal(writesOf(h), 1);

  // 같은 메모 skipped 는 시도 횟수에 안 셈: 2번 실패 뒤 skipped 가 여러 번 나와도 3번째 실제 시도가 남는다
  resetWeekMemoSyncForTest();
  const old = weekMemo(rd(10, -10));
  const g = fakeHub(old);
  g.on = (m, n) => (m === "PATCH" && n <= 2 ? new Response("{}", { status: 500 }) : undefined);
  assert.equal(await syncWeekMemo(A, real(g)), "failed");
  assert.equal(await syncWeekMemo(A, real(g)), "failed");
  g.memo = weekMemo(A); // 다른 쪽이 같은 값을 씀
  assert.equal(await syncWeekMemo(A, real(g)), "skipped");
  assert.equal(await syncWeekMemo(A, real(g)), "skipped");
  g.memo = old; // 다시 낡은 값으로
  assert.equal(await syncWeekMemo(A, real(g)), "written", "3번째 실제 시도");
  assert.equal(g.memo, weekMemo(A));
  assert.equal(g.calls.filter((c) => c.method === "PATCH").length, 3);
});

test("실제 쓰기: 다시 읽기 500·description 없음·타입 틀림·JSON 예외·잘린 메모는 쓰기 0회 failed", async () => {
  const C = weekMemo(rd(80, -1));
  const replies: [string, () => Response][] = [
    ["500", () => new Response("{}", { status: 500 })],
    ["description 없음", () => new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL }), { status: 200 })],
    ["타입 틀림(숫자)", () => new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 5 }), { status: 200 })],
    ["타입 틀림(배열 본문)", () => new Response(JSON.stringify([C]), { status: 200 })],
    ["JSON 예외", () => new Response("{not json", { status: 200 })],
    ["잘린 메모", () => new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: C.slice(0, 20) }), { status: 200 })],
    ["잘못된 메모", () => new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: "7일 abc% · 초기화 x · 확인 y" }), { status: 200 })],
  ];
  for (const [name, reply] of replies) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(C);
    h.on = (m) => (m === "GET" ? reply() : undefined);
    assert.equal(await syncWeekMemo(rd(61, -2), real(h)), "failed", name);
    assert.equal(writesOf(h), 0, `${name}: 쓰기 0회`);
    assert.equal(h.memo, C, `${name}: 허브 값 그대로`);
  }
});

test("실제 쓰기: 다시 읽은 허브 메모가 더 새로우면 skipped·쓰기 0회, 같은 확인 시각 다른 값은 덮어씀", async () => {
  const C = weekMemo(rd(80, -1));
  const h = fakeHub(C);
  assert.equal(await syncWeekMemo(rd(61, -2), real(h)), "skipped");
  assert.equal(writesOf(h), 0);
  assert.equal(h.memo, C);
  resetWeekMemoSyncForTest();
  const same = fakeHub(weekMemo(rd(62, -2)));
  assert.equal(await syncWeekMemo(rd(61, -2), real(same)), "written", "같은 확인 시각은 더 새 값이 아님 → 나중 값으로");
  assert.equal(same.memo, weekMemo(rd(61, -2)));
});

test("실제 쓰기: 응답 없는 GET·PATCH·POST는 제한 시간 뒤 중단돼 failed, 대기 중이던 다음 쓰기와 POST는 진행", async () => {
  {
    const h = fakeHub();
    h.on = (m, n) => (m === "GET" && n === 1 ? "hang" : undefined);
    const A = rd(61, -2), B = rd(62, -1);
    const pA = syncWeekMemo(A, real(h, ENV, 30));
    await flush();
    const pB = syncWeekMemo(B, real(h, ENV, 30)); // A 가 응답 없는 동안 대기
    assert.deepEqual(await Promise.all([pA, pB]), ["failed", "written"]);
    assert.equal(h.aborted, 1, "가짜 fetch 가 signal 로 중단됨");
    assert.deepEqual(h.calls.map((c) => c.method), ["GET", "GET", "PATCH", "POST"], "다음 쓰기와 POST 진행");
    assert.equal(h.memo, weekMemo(B));
  }
  for (const hangOn of ["PATCH", "POST"]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(hangOn === "PATCH" ? weekMemo(rd(10, -10)) : undefined);
    h.on = (m, n) => (m === hangOn && n === 1 ? "hang" : undefined);
    const A = rd(61, -1);
    assert.equal(await syncWeekMemo(A, real(h, ENV, 30)), "failed", hangOn);
    assert.equal(h.aborted, 1, `${hangOn} 중단`);
    assert.equal(await syncWeekMemo(A, real(h, ENV, 30)), "written", `${hangOn}: 다음 요청이 다시 씀`);
    assert.equal(h.memo, weekMemo(A));
  }
  // 첫 허브 읽기 시간 초과: 엔진의 더 새 값을 덮지 않음
  resetWeekMemoSyncForTest();
  const C = weekMemo(rd(80, -1));
  const h = fakeHub(C);
  h.on = (m) => (m === "GET" ? "hang" : undefined);
  assert.equal(await syncWeekMemo(rd(61, -2), real(h, ENV, 30)), "failed");
  assert.equal(writesOf(h), 0);
  assert.equal(h.memo, C);
});

test("실제 쓰기: A 뒤 엔진 C(더 새·같은 값), 그다음 A보다 새롭고 C보다 오래된 B → PATCH·POST 0회", async () => {
  for (const skip of [undefined, "newer" as const]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub();
    const A = rd(61, -3), B = rd(60, -2), C = rd(60, -1);
    assert.equal(await syncWeekMemo(A, real(h)), "written");
    const before = writesOf(h);
    h.memo = weekMemo(C); // 엔진이 더 새 C 를 씀
    assert.equal(await syncWeekMemo(B, real(h), { skip }), "skipped", String(skip));
    assert.equal(writesOf(h), before, "PATCH·POST 0회");
    assert.equal(h.memo, weekMemo(C), "C 문자열 그대로");
  }
});

test("실제 쓰기: A 다시 읽기 지연 → B same 등록 → A 조회 끝: 낡은 A 쓰기 0회", async () => {
  const M = weekMemo(rd(60, -10));
  const h = fakeHub(M);
  const gate = deferred<void>();
  h.on = (m, n) => (m === "GET" && n === 1 ? gate.promise : undefined);
  const A = rd(61, -2), B = rd(60, -1);
  const pA = syncWeekMemo(A, real(h));
  await flush();
  const pB = syncWeekMemo(B, real(h), { skip: "same" });
  gate.resolve();
  assert.deepEqual(await Promise.all([pA, pB]), ["stale", "written"]);
  assert.ok(!h.written.some((w) => w.startsWith("7일 61%")), "낡은 A 쓰기 0회");
  assert.equal(h.memo, weekMemo(B), "최종 메모는 60%");
});

test("실제 쓰기: 대기 중 엔진 갱신 → 다음 쓰기 skipped, 같은 값 다시 요청도 쓰기 0회", async () => {
  const h = fakeHub(weekMemo(rd(10, -10)));
  const gate = deferred<void>();
  h.on = (m, n) => (m === "GET" && n === 1 ? gate.promise : undefined);
  const X = rd(50, -3), A = rd(61, -2), C = rd(80, -1);
  const pX = syncWeekMemo(X, real(h));
  await flush();
  const pA = syncWeekMemo(A, real(h)); // X 뒤에 대기
  h.memo = weekMemo(C); // 대기 중 엔진이 더 새 C 를 씀
  gate.resolve();
  assert.deepEqual(await Promise.all([pX, pA]), ["stale", "skipped"]);
  assert.equal(await syncWeekMemo(A, real(h)), "skipped", "같은 값 다시 요청");
  assert.equal(writesOf(h), 0);
  assert.equal(h.memo, weekMemo(C));
});

test("실제 쓰기: A·B·A 모든 순서 × 예약 전·진행 중·성공 뒤·실패 뒤 → 마지막에 부른 값이 남고 값마다 실제 쓰기 1회 이하", async () => {
  const A = rd(61, -1), B = rd(62, -1);
  const orders: [string, WeekReading][][] = [
    [["A", A], ["B", B], ["A", A]],
    [["A", A], ["A", A], ["B", B]],
    [["B", B], ["A", A], ["A", A]],
  ];
  for (const state of ["queued", "running", "succeeded", "failed"] as const) {
    for (const order of orders) {
      resetWeekMemoSyncForTest();
      const name = `${state} ${order.map((o) => o[0]).join("")}`;
      const h = fakeHub(weekMemo(rd(10, -10)));
      const gate = deferred<void>();
      const first = order[0][1];
      let p1: Promise<WeekMemoSyncOutcome>;
      if (state === "queued") {
        h.on = (m, n) => (m === "GET" && n === 1 ? gate.promise : undefined); // 앞선 쓰기 X 가 다시 읽기에서 멈춤
        void syncWeekMemo(rd(50, -2), real(h));
        await flush();
        p1 = syncWeekMemo(first, real(h)); // 예약됐지만 시작 전
      } else if (state === "running") {
        h.on = (m, n) => (m === "PATCH" && n === 1 ? gate.promise : undefined);
        p1 = syncWeekMemo(first, real(h));
        await flush();
        await flush();
        assert.equal(h.calls.at(-1)?.method, "PATCH", `${name}: 첫 호출 PATCH 진행 중`);
      } else if (state === "failed") {
        h.on = (m, n) => (m === "PATCH" && n === 1 ? new Response("{}", { status: 500 }) : undefined);
        p1 = syncWeekMemo(first, real(h));
        assert.equal(await p1, "failed", name);
      } else {
        p1 = syncWeekMemo(first, real(h));
        assert.equal(await p1, "written", name);
      }
      const p2 = syncWeekMemo(order[1][1], real(h));
      const p3 = syncWeekMemo(order[2][1], real(h));
      gate.resolve();
      await Promise.all([p1, p2, p3]);
      await awaitWeekMemoIdle();
      assert.equal(h.memo, weekMemo(order[2][1]), `${name}: 마지막에 부른 값이 남음`);
      for (const v of [A, B]) assert.ok(h.written.filter((w) => w === weekMemo(v)).length <= 1, `${name}: ${v.pct}% 실제 쓰기 1회 이하 (${h.written.length})`);
    }
  }
});

test("실제 쓰기: 같은 값 동시 두 호출 → 다시 읽기 1회·PATCH 1회·POST 1회", async () => {
  const h = fakeHub();
  const A = rd(61, -1);
  assert.deepEqual(await Promise.all([syncWeekMemo(A, real(h)), syncWeekMemo({ ...A }, real(h))]), ["written", "written"]);
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.memo, weekMemo(A));
});

test("실제 쓰기: 같은 checkedAt A·B·A / B·A·B를 마이크로태스크 간격 0~8로 → 취소된 예약에 합류하지 않고 마지막 값이 기록", async () => {
  const A = rd(61, -1), B = rd(62, -1), X = rd(50, -2);
  for (const mode of ["free", "reread", "queued"] as const) {
    for (const [x, y] of [[A, B], [B, A]]) {
      for (let t1 = -1; t1 <= 8; t1++) { // -1 = await 없이 바로(같은 동기 구간)
        for (let t2 = -1; t2 <= 8; t2++) {
          if (mode !== "free" && t1 > -1) continue; // 게이트가 있는 경우는 둘째 간격만 바꾼다
          resetWeekMemoSyncForTest();
          const h = fakeHub(weekMemo(rd(10, -10)));
          const gate = deferred<void>();
          if (mode !== "free") h.on = (m, n) => (m === "GET" && n === 1 ? gate.promise : undefined);
          if (mode === "queued") { void syncWeekMemo(X, real(h)); await flush(); } // X 가 다시 읽기에서 멈춤 → x 는 예약 대기
          const p1 = syncWeekMemo(x, real(h));
          if (mode === "reread") await flush(); // x 가 다시 읽기에서 멈춤(진행 중)
          if (t1 >= 0) await ticks(t1);
          const p2 = syncWeekMemo(y, real(h));
          gate.resolve();
          if (t2 >= 0) await ticks(t2);
          const p3 = syncWeekMemo(x, real(h));
          const rs = await Promise.all([p1, p2, p3]);
          await awaitWeekMemoIdle();
          const name = `${mode} ${x.pct}-${y.pct}-${x.pct} t1=${t1} t2=${t2} → ${rs.join(",")}`;
          assert.equal(h.memo, weekMemo(x), `${name}: 마지막에 부른 값이 남음`);
          assert.ok(rs[2] === "written" || rs[2] === "reused", `${name}: 마지막 호출이 취소되지 않음`);
          assert.ok(h.written.every((w, i) => i === 0 || w !== h.written[i - 1]), `${name}: 같은 값 연달아 두 번 쓰기 없음 (${h.written.length})`);
          assert.ok(!h.written.includes(weekMemo(X)), `${name}: 낡은 X 쓰기 0회`);
        }
      }
    }
  }
});

// ---------------------------------------------------------------- 상한 직전 취소: 취소 확정과 선점 횟수 반환이 한 번에(Codex 수정 2회차)

/** 실제 writeWeekMemo 에 isCurrent 엿보기: isCurrent 가 false 를 준 바로 그 순간 onCancel 을 부른다. */
const realSpy = (h: ReturnType<typeof fakeHub>, onCancel: () => void): WeekMemoWrite =>
  (x, ctx) => writeWeekMemo(x, ENV, h.f, { isCurrent: () => { const c = ctx.isCurrent(); if (!c) onCancel(); return c; } });
const countOf = (h: ReturnType<typeof fakeHub>, method: string) => h.calls.filter((c) => c.method === method).length;
const fail500 = () => new Response("{}", { status: 500 });
async function until(cond: () => boolean) {
  for (let i = 0; i < 200 && !cond(); i++) await flush();
  assert.ok(cond(), "기다린 상태에 닿지 못함");
}

test("실제 쓰기: 상한 직전 취소(재조회 200·404, PATCH 뒤 POST 직전) 직후 같은 값 재등록 → 남은 세 번째 쓰기를 해서 written", async () => {
  const A = rd(61, -1), B = rd(62, -1); // 같은 checkedAt, 다른 값
  for (const where of ["reread200", "reread404", "post"] as const) {
    for (const [x, y] of [[A, B], [B, A]]) {
      for (const gap of [0, 1, 3, 8]) {
        for (const lastFails of [false, true]) {
          resetWeekMemoSyncForTest();
          const name = `${where} ${x.pct}-${y.pct}-${x.pct} gap=${gap} lastFails=${lastFails}`;
          const h = fakeHub(where === "reread200" ? weekMemo(rd(10, -10)) : undefined);
          const gate = deferred<void>();
          h.on = (m, n) => {
            if (where === "post") {
              if (m === "POST" && n <= 2) return fail500(); // 두 번: PATCH 404 → POST 500
              if (m === "PATCH" && n === 3) return gate.promise; // 세 번째: PATCH 응답(404) 대기 중 y 등록 → POST 직전 취소
              if (m === "POST" && n === 3 && lastFails) return fail500(); // 마지막 실제 시도의 POST
              return undefined;
            }
            if (m === "PATCH" && n <= 2) return fail500(); // 두 번 실패
            if (m === "GET" && n === 3) return gate.promise; // 세 번째: 다시 읽기 대기 중 y 등록 → PATCH 직전 취소
            if (m === "PATCH" && n === 3 && lastFails) return fail500(); // 마지막 실제 시도
            return undefined;
          };
          let p3: Promise<WeekMemoSyncOutcome> | undefined;
          const w = realSpy(h, () => {
            if (p3) return;
            p3 = gap === 0 ? syncWeekMemo(x, w) : ticks(gap).then(() => syncWeekMemo(x, w)); // 취소 확정 바로 그 순간(또는 몇 틱 뒤) 같은 값 재등록
          });
          assert.equal(await syncWeekMemo(x, w), "failed", `${name}: 1번째 실제 실패`);
          assert.equal(await syncWeekMemo(x, w), "failed", `${name}: 2번째 실제 실패`);
          const before = { PATCH: countOf(h, "PATCH"), POST: countOf(h, "POST") };
          const p1 = syncWeekMemo(x, w); // 세 번째 시도(선점)
          await until(() => h.calls.length === (where === "post" ? 8 : 5)); // 게이트에 닿음
          const p2 = syncWeekMemo(y, w);
          gate.resolve();
          const r1 = await p1;
          const r2 = await p2;
          await until(() => !!p3);
          const r3 = await p3!;
          await awaitWeekMemoIdle();
          assert.ok(r1 === "stale" || r1 === "skipped", `${name}: 취소된 세 번째 예약은 쓰지 않음 (${r1})`);
          assert.equal(r2, "stale", `${name}: 가운데 값은 최신이 아님`);
          const addPatch = countOf(h, "PATCH") - before.PATCH, addPost = countOf(h, "POST") - before.POST;
          if (where === "reread200") assert.deepEqual([addPatch, addPost], [1, 0], `${name}: 추가 PATCH 1·POST 0`);
          if (where === "reread404") assert.deepEqual([addPatch, addPost], [1, lastFails ? 0 : 1], `${name}: 추가 PATCH 1(404 → POST 1, 마지막 실패면 500 → POST 0)`);
          if (where === "post") assert.deepEqual([addPatch, addPost], [2, 1], `${name}: 취소된 시도의 PATCH(404) + 마지막 시도 PATCH 1·POST 1, 취소된 시도의 POST 0`);
          assert.ok(!h.written.includes(weekMemo(y)), `${name}: 가운데 값 쓰기 0회`);
          if (!lastFails) {
            assert.equal(r3, "written", `${name}: 마지막 요청이 남은 세 번째 쓰기를 함`);
            assert.equal(h.memo, weekMemo(x), `${name}: 최종 메모 = 마지막에 부른 값`);
            assert.equal(await syncWeekMemo(x, w), "reused", `${name}: 그 뒤엔 재사용`);
          } else {
            assert.equal(r3, "failed", `${name}: 마지막 실제 시도도 실패`);
            const n = h.calls.length;
            assert.equal(await syncWeekMemo(x, w), "failed", `${name}: 실제 시도 3회 → 상한`);
            assert.equal(h.calls.length, n, `${name}: 상한 뒤 추가 호출 0회(횟수 이중 반환 없음)`);
          }
        }
      }
    }
  }
});

test("실제 쓰기: 상한 직전 실행 전 stale 취소 직후 같은 값 재등록 → written, 실제 시도 3회 뒤엔 failed", async () => {
  const A = rd(61, -1), B = rd(62, -1), X = rd(63, -1); // 모두 같은 checkedAt
  // (a) 실행 직전 stale 취소: 앞선 X 가 다시 읽기에서 멈춘 동안 A 세 번째 예약 → B 등록 → X·A 예약 취소 → A 재등록
  for (const [x, y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(10, -10)));
    const gate = deferred<void>();
    h.on = (m, n) => (m === "PATCH" && n <= 2 ? fail500() : m === "GET" && n === 3 ? gate.promise : undefined);
    assert.equal(await syncWeekMemo(x, real(h)), "failed");
    assert.equal(await syncWeekMemo(x, real(h)), "failed");
    const pX = syncWeekMemo(X, real(h));
    await until(() => h.calls.length === 5);
    const p1 = syncWeekMemo(x, real(h)); // 예약(선점)
    const p2 = syncWeekMemo(y, real(h));
    gate.resolve();
    const r1 = await p1;
    const p3 = syncWeekMemo(x, real(h)); // 취소 확정 직후
    assert.deepEqual([await pX, r1, await p2], ["stale", "stale", "stale"]);
    assert.equal(await p3, "written", `${x.pct}: 남은 세 번째 쓰기`);
    assert.equal(h.memo, weekMemo(x));
    assert.equal(countOf(h, "PATCH"), 3, "실제 PATCH 는 x 의 3회뿐");
  }
  // (b) 연속 취소: 남은 시도 1회에서 취소·재등록을 두 번 거듭해도 반환은 매번 한 번 — 실제 시도 합계 3회
  for (const lastFails of [false, true]) {
    for (const [x, y] of [[A, B], [B, A]]) {
      resetWeekMemoSyncForTest();
      const name = `연속 취소 ${x.pct}-${y.pct} lastFails=${lastFails}`;
      const h = fakeHub(weekMemo(rd(10, -10)));
      const g3 = deferred<void>(), g4 = deferred<void>();
      h.on = (m, n) => {
        if (m === "PATCH" && (n <= 2 || (n === 3 && lastFails))) return fail500();
        if (m === "GET" && n === 3) return g3.promise;
        if (m === "GET" && n === 4) return g4.promise;
        return undefined;
      };
      const later: Promise<WeekMemoSyncOutcome>[] = [];
      const w = realSpy(h, () => { later.push(syncWeekMemo(x, w)); }); // 취소 확정 순간마다 같은 값 재등록
      assert.equal(await syncWeekMemo(x, w), "failed");
      assert.equal(await syncWeekMemo(x, w), "failed");
      const p1 = syncWeekMemo(x, w);
      await until(() => h.calls.length === 5);
      void syncWeekMemo(y, w);
      g3.resolve(); // 1번째 취소 → 재등록(later[0])
      await until(() => countOf(h, "GET") === 4); // later[0] 이 다시 읽기에서 멈춤
      void syncWeekMemo(y, w);
      g4.resolve(); // 2번째 취소 → 재등록(later[1])
      await p1;
      await until(() => later.length === 2);
      const rs = await Promise.all(later);
      await awaitWeekMemoIdle();
      assert.equal(rs[1], lastFails ? "failed" : "written", `${name}: 마지막 재등록이 세 번째 실제 시도 (${rs.join(",")})`);
      assert.equal(countOf(h, "PATCH"), 3, `${name}: 실제 PATCH 합계 3회`);
      if (lastFails) {
        const n = h.calls.length;
        assert.equal(await syncWeekMemo(x, w), "failed", `${name}: 상한`);
        assert.equal(h.calls.length, n, `${name}: 추가 호출 0회`);
      } else {
        assert.equal(h.memo, weekMemo(x), `${name}: 최종 메모`);
      }
    }
  }
});

// ---------------------------------------------------------------- runWhenWeekMemoQuiet (마지막 확인과 fn 호출이 같은 동기 구간)

test("runWhenWeekMemoQuiet: 쓰기가 없으면 fn을 바로 실행하고 값을 돌려줌", async () => {
  assert.equal(await runWhenWeekMemoQuiet(async () => 42), 42);
});

test("runWhenWeekMemoQuiet: 앞선 쓰기가 실패해도 fn을 실행", async () => {
  const d = deferred<boolean>();
  const { write } = store([d.promise]);
  const p = syncWeekMemo(rd(50, 0), write);
  let ran = false;
  const q = runWhenWeekMemoQuiet(async () => { ran = true; });
  await flush();
  assert.equal(ran, false, "쓰기 진행 중에는 fn 대기");
  d.resolve(false);
  await q;
  assert.equal(await p, "failed");
  assert.equal(ran, true);
});

test("runWhenWeekMemoQuiet: fn이 throw하면 reject", async () => {
  await assert.rejects(runWhenWeekMemoQuiet(async () => { throw new Error("cap"); }), /cap/);
});

test("runWhenWeekMemoQuiet: 기다리는 동안 B 실패 뒤 C가 또 등록돼도 둘 다 끝난 뒤 fn", async () => {
  const a = deferred<boolean>(), b = deferred<boolean>(), c = deferred<boolean>();
  const { write } = store([a.promise, b.promise, c.promise]);
  const pa = syncWeekMemo(rd(50, 0), write);
  await flush(); // A 의 쓰기 시작
  let ran = false;
  const q = runWhenWeekMemoQuiet(async () => { ran = true; });
  const pb = syncWeekMemo(rd(51, 1), write);
  a.resolve(true);
  await flush();
  const pc = syncWeekMemo(rd(52, 2), write);
  b.resolve(false);
  await flush();
  assert.equal(ran, false);
  c.resolve(true);
  await q;
  assert.deepEqual(await Promise.all([pa, pb, pc]), ["written", "failed", "written"]);
  assert.equal(ran, true);
});

test("runWhenWeekMemoQuiet: A 끝난 직후 마이크로태스크 간격 0~24에 B를 등록해도 fn 실행 시점에 끝나지 않은 쓰기 없음", async () => {
  for (let k = 0; k <= 24; k++) {
    resetWeekMemoSyncForTest();
    const a = deferred<boolean>(), b = deferred<boolean>();
    const { write } = store([a.promise, b.promise]);
    let bRegistered = false, bDone = false, pendingAtFn: boolean | null = null;
    const pa = syncWeekMemo(rd(50, 0), write);
    const q = runWhenWeekMemoQuiet(async () => { pendingAtFn = bRegistered && !bDone; });
    pa.then(async () => {
      for (let i = 0; i < k; i++) await Promise.resolve();
      bRegistered = true;
      syncWeekMemo(rd(51, 1), write).then(() => { bDone = true; });
    });
    a.resolve(true);
    await flush();
    b.resolve(true);
    await q;
    await flush();
    assert.equal(pendingAtFn, false, `k=${k}: fn 이 B 쓰기 진행 중에 실행됨`);
  }
});
