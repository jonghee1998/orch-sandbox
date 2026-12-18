// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량을 허브 메모에 확실히 남긴다(weekMemoSync.ts + github.ts writeWeekMemo).
// 가짜 write·가짜 허브(fetch)만 쓴다. 토큰은 기존 테스트와 같은 가짜 값.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoWrite } from "./weekMemoSync";
import { WEEK_MEMO_TIMEOUT_MS, readWeeklyLock, setWeekMemoTimeoutForTest, writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const DAY = 24 * 3600_000;
const BASE = Date.now();
const at = (min: number) => new Date(BASE + min * 60_000).toISOString();
const RESET = new Date(BASE + 3 * DAY).toISOString();
const rd = (pct: number, min: number): WeekReading => ({ pct, resetsAt: RESET, checkedAt: at(min) });
const keyOf = (r: WeekReading) => `${r.pct}|${Date.parse(r.resetsAt)}`;
const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const flush = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
function track<T>(p: Promise<T>) {
  const s: { settled: boolean; value?: T; p: Promise<T> } = { settled: false, p };
  p.then((v) => { s.settled = true; s.value = v; }, () => { s.settled = true; });
  return s;
}

/** 가짜 write: plan[i]가 i번째 호출 결과(boolean, "throw", 지연 Deferred). 없으면 true. 성공하면 stored = 그 값. */
function fake(plan: (boolean | "throw" | Deferred<boolean>)[] = [], stored: WeekReading | null = null) {
  const s = {
    calls: [] as WeekReading[],
    stored,
    running: 0,
    maxRunning: 0,
    write: (async (r: WeekReading) => {
      const i = s.calls.length;
      s.calls.push(r);
      s.running++;
      s.maxRunning = Math.max(s.maxRunning, s.running);
      try {
        const p = plan[i] ?? true;
        if (p === "throw") throw new Error("boom");
        const ok = typeof p === "boolean" ? p : await p.promise;
        if (ok) s.stored = r;
        return ok;
      } finally {
        s.running--;
      }
    }) as WeekMemoWrite,
  };
  return s;
}

beforeEach(() => resetWeekMemoSyncForTest());

test("실패 뒤 같은 checkedAt 재호출은 다시 쓰고, 성공 뒤에는 reused", async () => {
  const w = fake([false, true]);
  const A = rd(61, 0);
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(w.calls.length, 2, "실패 뒤 다시 씀");
  assert.equal(await syncWeekMemo(A, w.write), "reused");
  assert.equal(await syncWeekMemo(A, w.write), "reused");
  assert.equal(w.calls.length, 2, "성공 뒤 추가 쓰기 0회");
  assert.equal(weekMemoSyncStateForTest().done, true);
});

test("같은 값 3회 실패 뒤 4번째는 write 0회 failed", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const w = fake([false, false, false, true]);
  const A = rd(61, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(w.calls.length, 3, "4번째는 쓰지 않음");
  assert.equal(weekMemoSyncStateForTest().attempts[keyOf(A)], 3);
});

test("write가 throw해도 failed이고 다음 호출에서 재시도", async () => {
  const w = fake(["throw", true]);
  const A = rd(61, 0);
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(weekMemoSyncStateForTest().done, false, "throw는 성공이 아님");
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(w.calls.length, 2);
});

test("더 새 checkedAt이면 시도 횟수 새로 시작", async () => {
  const w = fake([false, false, false, true]);
  const A = rd(61, 0);
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(w.calls.length, 3);
  const A2 = rd(61, 1); // 같은 값, 더 새 확인 시각
  assert.equal(await syncWeekMemo(A2, w.write), "written");
  assert.equal(w.calls.length, 4);
  assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(A2)]: 1 });
});

test("동시 두 호출(같은 checkedAt)은 write 1회, 둘 다 written", async () => {
  const d = deferred<boolean>();
  const w = fake([d]);
  const A = rd(61, 0);
  const both = Promise.all([syncWeekMemo(A, w.write), syncWeekMemo({ ...A }, w.write)]);
  await flush();
  d.resolve(true);
  assert.deepEqual(await both, ["written", "written"]);
  assert.equal(w.calls.length, 1);
});

test("순서 보장: 낡은 A 지연 중 새 B → A→B 순서, 최종 B, 동시 실행 없음", async () => {
  const dA = deferred<boolean>();
  const w = fake([dA, true]);
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, w.write);
  await flush();
  assert.equal(w.calls.length, 1);
  const pB = syncWeekMemo(B, w.write);
  await flush();
  assert.equal(w.calls.length, 1, "B는 A가 끝날 때까지 기다림");
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(w.calls, [A, B], "호출 순서 A→B");
  assert.deepEqual(w.stored, B, "마지막 기록 = B");
  assert.equal(w.maxRunning, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 뒤 A는 stale, chain 대기 중 A도 stale, B 시도 횟수 그대로", async () => {
  // B 처리 뒤 A
  let w = fake();
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(B, w.write), "written");
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.stored, B);
  // A가 줄에서 기다리는 중(write 전)에 B가 들어옴
  resetWeekMemoSyncForTest();
  const dZ = deferred<boolean>();
  w = fake([dZ, true]);
  const Z = rd(59, -1);
  const pZ = syncWeekMemo(Z, w.write);
  await flush();
  const pA = syncWeekMemo(A, w.write);
  await flush();
  const pB = syncWeekMemo(B, w.write);
  dZ.resolve(true);
  assert.deepEqual(await Promise.all([pZ, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(w.calls, [Z, B], "A는 write 없음");
  assert.deepEqual(w.stored, B);
  // 상한: B가 3회 실패한 뒤 낡은 A
  resetWeekMemoSyncForTest();
  w = fake([false, false, false, true]);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, w.write), "failed");
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.deepEqual(weekMemoSyncStateForTest(), before, "B의 시도 횟수·상태 그대로");
  assert.equal(await syncWeekMemo(B, w.write), "failed");
  assert.equal(w.calls.length, 3);
});

test("stale도 지연된 새 쓰기를 기다림(성공·실패)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dB = deferred<boolean>();
    const w = fake([dB]);
    const A = rd(61, 0), B = rd(60, 1);
    const pB = syncWeekMemo(B, w.write);
    await flush();
    const a = track(syncWeekMemo(A, w.write));
    await flush();
    assert.equal(a.settled, false, `B(${ok}) 쓰기가 풀리기 전에는 settle 안 함`);
    dB.resolve(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    assert.equal(await a.p, "stale");
    assert.equal(w.calls.length, 1);
  }
});

test("awaitWeekMemoIdle: 지연 중엔 settle 안 하고 풀린 뒤 settle, 쓰기 없으면 즉시", async () => {
  const empty = track(awaitWeekMemoIdle());
  await flush(1);
  assert.equal(empty.settled, true, "쓰기 없으면 즉시");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    const w = fake([d]);
    const p = syncWeekMemo(rd(61, 0), w.write);
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false, `쓰기(${ok}) 지연 중`);
    d.resolve(ok);
    await p;
    await idle.p;
    assert.equal(idle.settled, true);
    assert.equal(w.calls.length, 1, "새 쓰기를 시작하지 않음");
  }
});

test("skip=same (i) 새 B 생략 뒤 낡은 A stale, 생략은 done을 만들지 않음", async () => {
  const w = fake([], rd(60, -5)); // 저장된 메모 60%
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "skipped");
  assert.equal(w.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().done, false);
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.equal(w.calls.length, 0);
  assert.equal(await syncWeekMemo(B, w.write), "written", "생략은 done이 아니라 reused가 아님");
  assert.equal(w.calls.length, 1);
});

test("skip=same (ii) A 쓰기 지연 중 B same → A→B, 최종 B", async () => {
  const dA = deferred<boolean>();
  const w = fake([dA, true], rd(60, -5));
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, w.write);
  await flush();
  const pB = syncWeekMemo(B, w.write, { skip: "same" });
  await flush();
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.stored, B);
});

test("skip=same (iii) A 성공 뒤 B same도 씀", async () => {
  const w = fake([], rd(60, -5));
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "written");
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.stored, B);
});

test("skip=same (iv) 복구 쓰기 실패 뒤 다시 씀, 진행 중이면 합류", async () => {
  const w = fake([true, false, true], rd(60, -5));
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "failed");
  assert.deepEqual(w.stored, A);
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "written", "lastOk=false면 생략하지 않음");
  assert.equal(w.calls.length, 3);
  assert.deepEqual(w.stored, B);
  // B의 앞선 쓰기가 진행 중이면 같은 값 same도 생략하지 않고 합류
  resetWeekMemoSyncForTest();
  const dB = deferred<boolean>();
  const w2 = fake([true, dB], rd(60, -5));
  assert.equal(await syncWeekMemo(A, w2.write), "written");
  const pB1 = syncWeekMemo(B, w2.write, { skip: "same" });
  await flush();
  const pB2 = syncWeekMemo({ ...B }, w2.write, { skip: "same" });
  await flush();
  dB.resolve(true);
  assert.deepEqual(await Promise.all([pB1, pB2]), ["written", "written"]);
  assert.equal(w2.calls.length, 2, "B 쓰기 1회(합류)");
});

test("skip=newer (v) 항상 write 0회, 엔진 값 C 보존", async () => {
  const w = fake();
  const A = rd(60, 0), B = rd(61, 1), C = rd(80, 3);
  assert.equal(await syncWeekMemo(A, w.write), "written");
  w.stored = C; // 엔진이 더 새 값을 기록
  assert.equal(await syncWeekMemo(B, w.write, { skip: "newer" }), "skipped");
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.stored, C);
  // lastIssued 없음 / 마지막 쓰기 실패여도 같다
  resetWeekMemoSyncForTest();
  const w2 = fake([false]);
  assert.equal(await syncWeekMemo(B, w2.write, { skip: "newer" }), "skipped");
  assert.equal(w2.calls.length, 0);
  assert.equal(await syncWeekMemo(rd(61, 2), w2.write), "failed");
  assert.equal(await syncWeekMemo(rd(62, 3), w2.write, { skip: "newer" }), "skipped");
  assert.equal(w2.calls.length, 1);
});

test("A 진행→B 대기→C 등록: A 성공·실패 각각 B 취소, 최종 C, 횟수", async () => {
  for (const okA of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const w = fake([dA, true, true]);
    const A = rd(61, 0), B = rd(62, 1), C = rd(63, 2);
    const pA = syncWeekMemo(A, w.write);
    await flush();
    const pB = syncWeekMemo(B, w.write);
    await flush();
    const pC = syncWeekMemo(C, w.write);
    await flush();
    dA.resolve(okA);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [okA ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(w.calls, [A, C], "B는 쓰지 않음");
    assert.deepEqual(w.stored, C);
    const s = weekMemoSyncStateForTest();
    assert.deepEqual(s.attempts, { [keyOf(C)]: 1 }, "C 시도 1회");
    assert.equal(s.done, true);
    assert.deepEqual(s.lastIssued, { ...C, ok: true });
  }
});

test("같은 확인 시각 다른 값: 진행 중·성공 후·실패 후 × 두 순서", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    // 진행 중: Y는 X에 합류하지 않고 X 뒤에 따로 씀
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    let w = fake([d, true]);
    const pX = syncWeekMemo(X, w.write);
    await flush();
    const pY = syncWeekMemo(Y, w.write);
    await flush();
    assert.equal(w.calls.length, 1);
    d.resolve(true);
    assert.deepEqual(await Promise.all([pX, pY]), ["written", "written"]);
    assert.deepEqual(w.calls, [X, Y]);
    assert.deepEqual(w.stored, Y, "나중에 등록된 값 채택");
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(X)]: 1, [keyOf(Y)]: 1 }, "횟수 따로");
    // 성공 후: 다른 값을 성공으로 재사용하지 않음
    resetWeekMemoSyncForTest();
    w = fake();
    assert.equal(await syncWeekMemo(X, w.write), "written");
    assert.equal(await syncWeekMemo(Y, w.write), "written");
    assert.deepEqual(w.stored, Y);
    // 실패 후: Y는 자기 횟수로 씀
    resetWeekMemoSyncForTest();
    w = fake([false, true]);
    assert.equal(await syncWeekMemo(X, w.write), "failed");
    assert.equal(await syncWeekMemo(Y, w.write), "written");
    assert.deepEqual(w.stored, Y);
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(X)]: 1, [keyOf(Y)]: 1 });
    // 대기 중인 X는 나중 값 Y가 등록되면 쓰지 않음
    resetWeekMemoSyncForTest();
    const dZ = deferred<boolean>();
    w = fake([dZ, true]);
    const Z = rd(59, -1);
    const pZ = syncWeekMemo(Z, w.write);
    await flush();
    const pX2 = syncWeekMemo(X, w.write);
    const pY2 = syncWeekMemo(Y, w.write);
    dZ.resolve(true);
    assert.deepEqual(await Promise.all([pZ, pX2, pY2]), ["written", "stale", "written"]);
    assert.deepEqual(w.calls, [Z, Y]);
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 안 씀(역순도), 새 checkedAt은 초기화", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const w = fake([false, false, false, true]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, w.write), "failed");
    assert.equal(await syncWeekMemo(Y, w.write), "written");
    assert.equal(await syncWeekMemo(X, w.write), "failed", "X는 이미 3회");
    assert.equal(w.calls.length, 4);
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(X)]: 3, [keyOf(Y)]: 1 });
  }
  // 번갈아도 값마다 3회를 넘지 않음
  resetWeekMemoSyncForTest();
  const w = fake(Array(20).fill(false));
  for (let i = 0; i < 6; i++) { await syncWeekMemo(A, w.write); await syncWeekMemo(B, w.write); }
  assert.equal(w.calls.length, 6);
  // 더 새 checkedAt은 모두 초기화
  assert.equal(await syncWeekMemo(rd(61, 1), w.write), "failed");
  assert.equal(w.calls.length, 7);
  assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(A)]: 1 });
});

// ---------------------------------------------------------------- writeWeekMemo(쓰기 직전 허브 재조회·제한 시간)

type Plan = number | "hang" | { raw: string } | Deferred<void>;
/** 가짜 허브: 메모 라벨 하나. desc가 undefined면 라벨 없음(404). get/patch/post 계획을 앞에서부터 하나씩 쓰고, 없으면 정상 동작. */
function fakeHub(desc?: string) {
  const s = {
    exists: desc !== undefined,
    desc: desc ?? "",
    calls: [] as { method: string; path: string }[],
    aborted: 0,
    get: [] as Plan[],
    patch: [] as Plan[],
    post: [] as Plan[],
    writes: () => s.calls.filter((c) => c.method !== "GET").length,
    f: (async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      const method = init?.method ?? "GET";
      s.calls.push({ method, path: u.pathname });
      const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
      const hang = () => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => { s.aborted++; reject(new Error("aborted")); }));
      const labelPath = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
      const step = async (list: Plan[]): Promise<Response | null> => {
        const p = list.shift();
        if (p === undefined) return null;
        if (p === "hang") return hang();
        // 오류 응답도 본문은 정상 라벨처럼(빈 설명) — 상태 코드를 무시하면 '메모 없음'으로 써 버리게 되어 테스트가 잡는다.
        if (typeof p === "number") return json(p, { name: WEEKLY_MEMO_LABEL, description: "" });
        if ("raw" in p) return new Response(p.raw, { status: 200 });
        await p.promise; // 지연 뒤 정상 동작
        return null;
      };
      if (u.pathname === labelPath && method === "GET") return (await step(s.get)) ?? (s.exists ? json(200, { name: WEEKLY_MEMO_LABEL, description: s.desc }) : json(404, { message: "Not Found" }));
      if (u.pathname === labelPath && method === "PATCH") {
        const r = await step(s.patch);
        if (r) return r;
        if (!s.exists) return json(404, { message: "Not Found" });
        s.desc = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
      if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") {
        const r = await step(s.post);
        if (r) return r;
        s.exists = true;
        s.desc = JSON.parse(String(init!.body)).description;
        return json(201, {});
      }
      return json(404, {});
    }) as typeof fetch,
  };
  return s;
}
const realWrite = (h: ReturnType<typeof fakeHub>, env: Record<string, string> = ENV, timeoutMs = 50): WeekMemoWrite =>
  (x, ctx) => writeWeekMemo(x, env, h.f, { timeoutMs, beforeWrite: ctx.beforeWrite, isOwn: ctx.isOwn });

test("writeWeekMemo: 쓰기 토큰 없으면 호출 0회 failed", async () => {
  const h = fakeHub();
  assert.equal(await writeWeekMemo(rd(61, 0), {}, h.f), "failed");
  assert.equal(await syncWeekMemo(rd(61, 0), realWrite(h, {})), "failed");
  assert.equal(h.calls.length, 0);
});

test("writeWeekMemo: 허브 읽기 404면 생성, 빈 설명·null이면 PATCH, 지난 메모는 덮어씀", async () => {
  const r = rd(61, 0);
  // 404 → PATCH 404 → POST 생성
  let h = fakeHub();
  assert.equal(await syncWeekMemo(r, realWrite(h)), "written");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.desc, weekMemo(r));
  // 빈 설명 → PATCH 1회
  h = fakeHub("");
  assert.equal(await writeWeekMemo(r, ENV, h.f), "written");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH"]);
  assert.equal(h.desc, weekMemo(r));
  // description: null(GitHub가 설명 없는 라벨에 주는 값) → 빈 설명과 같음
  h = fakeHub("");
  h.get.push({ raw: JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: null }) });
  assert.equal(await writeWeekMemo(r, ENV, h.f), "written");
  assert.equal(h.writes(), 1);
  // 정상 형식이지만 지난(초기화 시각이 지남) 메모 → 덮어씀
  const old = weekMemo({ pct: 90, resetsAt: new Date(BASE - 3600_000).toISOString(), checkedAt: new Date(BASE - 2 * DAY).toISOString() });
  h = fakeHub(old);
  assert.equal(await writeWeekMemo(r, ENV, h.f), "written");
  assert.equal(h.writes(), 1);
  assert.equal(h.desc, weekMemo(r));
  // 초기화 시각이 지난 메모는 확인 시각이 더 늦어도 지난 주 값이라 덮어씀
  const expiredLater = weekMemo({ pct: 90, resetsAt: new Date(BASE - 3600_000).toISOString(), checkedAt: at(1) });
  h = fakeHub(expiredLater);
  assert.equal(await writeWeekMemo(r, ENV, h.f), "written");
  assert.equal(h.desc, weekMemo(r));
  // 더 오래된 유효 메모 → 덮어씀
  h = fakeHub(weekMemo(rd(50, -10)));
  assert.equal(await writeWeekMemo(r, ENV, h.f), "written");
  assert.equal(h.desc, weekMemo(r));
});

test("writeWeekMemo: 200이지만 description 없음·타입 틀림·JSON 예외·잘못된 메모면 쓰기 0회 failed", async () => {
  const r = rd(61, 0);
  const bodies = [
    JSON.stringify({ name: WEEKLY_MEMO_LABEL }),
    JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 5 }),
    JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: ["x"] }),
    JSON.stringify(null),
    "{not json",
  ];
  for (const raw of bodies) {
    const h = fakeHub("");
    h.get.push({ raw });
    assert.equal(await writeWeekMemo(r, ENV, h.f), "failed", raw);
    assert.equal(h.writes(), 0, raw);
  }
  for (const bad of ["7일 6", "엉뚱한 설명", weekMemo(rd(61, -1)).slice(0, 20)]) {
    const h = fakeHub(bad);
    assert.equal(await writeWeekMemo(r, ENV, h.f), "failed", bad);
    assert.equal(h.writes(), 0, bad);
    assert.equal(h.desc, bad);
  }
  // syncWeekMemo도 failed
  const h = fakeHub("");
  h.get.push({ raw: "{not json" });
  assert.equal(await syncWeekMemo(r, realWrite(h)), "failed");
  assert.equal(weekMemoSyncStateForTest().done, false);
});

test("writeWeekMemo: 허브 읽기 500이면 쓰기 0회 failed", async () => {
  const C = weekMemo(rd(80, 3));
  const h = fakeHub(C);
  h.get.push(500, 403);
  assert.equal(await syncWeekMemo(rd(61, 0), realWrite(h)), "failed");
  assert.equal(await syncWeekMemo(rd(61, 0), realWrite(h)), "failed");
  assert.equal(h.writes(), 0);
  assert.equal(h.desc, C, "엔진 메모 보존");
  // 다시 읽히면 더 새 메모라 보존(skipped)
  assert.equal(await syncWeekMemo(rd(61, 0), realWrite(h)), "skipped");
  assert.equal(h.writes(), 0);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패면 failed, 다음에 다시 씀", async () => {
  const h = fakeHub();
  h.post.push(500);
  const r = rd(61, 0);
  assert.equal(await syncWeekMemo(r, realWrite(h)), "failed");
  assert.equal(h.exists, false);
  assert.equal(await syncWeekMemo(r, realWrite(h)), "written");
  assert.equal(h.desc, weekMemo(r));
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST", "GET", "PATCH", "POST"]);
});

test("writeWeekMemo: 응답 없는 fetch는 제한 시간 뒤 failed, 다음 쓰기와 POST는 진행", async () => {
  // PATCH가 응답 없음 → A failed, 기다리던 B는 PATCH 404 → POST로 생성
  const h = fakeHub();
  h.patch.push("hang");
  const A = rd(61, 0), B = rd(62, 1);
  const pA = syncWeekMemo(A, realWrite(h, ENV, 30));
  for (let i = 0; i < 50 && !h.calls.some((c) => c.method === "PATCH"); i++) await flush(1);
  assert.ok(h.calls.some((c) => c.method === "PATCH"), "A의 PATCH가 시작됨");
  const pB = syncWeekMemo(B, realWrite(h, ENV, 30));
  assert.equal(await pA, "failed");
  assert.equal(h.aborted, 1, "응답 없는 PATCH 요청을 실제로 중단");
  assert.equal(await pB, "written");
  assert.equal(h.desc, weekMemo(B));
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  // POST가 응답 없음 → failed, 다음 요청에서 다시 생성
  resetWeekMemoSyncForTest();
  const h2 = fakeHub();
  h2.post.push("hang");
  assert.equal(await syncWeekMemo(A, realWrite(h2, ENV, 30)), "failed");
  assert.equal(await syncWeekMemo(A, realWrite(h2, ENV, 30)), "written");
  assert.equal(h2.desc, weekMemo(A));
  // 재조회(GET)가 응답 없음 → 쓰기 0회 failed
  resetWeekMemoSyncForTest();
  const h3 = fakeHub();
  h3.get.push("hang");
  assert.equal(await syncWeekMemo(A, realWrite(h3, ENV, 30)), "failed");
  assert.equal(h3.writes(), 0);
});

test("쓰기 직전 재조회에서 더 새 허브 값이면 skipped, done·쓰기 기록·시도 횟수 그대로, 같은 값 다시 요청도 보존", async () => {
  const h = fakeHub(weekMemo(rd(50, -10)));
  const A = rd(61, 0), B = rd(62, 1);
  const C = weekMemo(rd(80, 3)); // 엔진이 쓴 더 새 값
  const dA = deferred<void>();
  const inner = realWrite(h);
  const write: WeekMemoWrite = async (x, ctx) => {
    if (x !== A) return inner(x, ctx);
    await dA.promise;
    h.desc = weekMemo(A); // A 쓰기 성공
    h.desc = C; // 그 직후, B가 줄에서 기다리는 동안 엔진이 더 새 값으로 갱신
    return true;
  };
  const pA = syncWeekMemo(A, write);
  await flush();
  const pB = syncWeekMemo(B, write);
  await flush();
  const before = weekMemoSyncStateForTest();
  dA.resolve();
  assert.equal(await pA, "written");
  assert.equal(await pB, "skipped");
  const s = weekMemoSyncStateForTest();
  assert.equal(s.done, false, "done 안 바뀜");
  assert.deepEqual(s.lastIssued, { ...A, ok: true }, "마지막 실제 쓰기 = A 그대로");
  assert.equal(s.attempts[keyOf(B)], before.attempts[keyOf(B)] - 1, "B의 예약 1회는 시도로 치지 않음");
  assert.equal(s.attempts[keyOf(B)], 0);
  assert.equal(h.writes(), 0, "B는 PATCH·POST 0회");
  assert.equal(h.desc, C);
  // 같은 값 다시 요청해도 보존
  assert.equal(await syncWeekMemo(B, write), "skipped");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(h.writes(), 0);
  assert.equal(h.desc, C);
  assert.equal(weekMemoSyncStateForTest().attempts[keyOf(B)], 0);
});

test("A 재조회 지연 → B same 등록 → A 조회 끝: 낡은 쓰기 0회, 메모 보존", async () => {
  const M = weekMemo(rd(60, -5)); // 허브 메모 60%(오래됨)
  const h = fakeHub(M);
  const gate = deferred<void>();
  h.get.push(gate);
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, realWrite(h));
  for (let i = 0; i < 50 && !h.calls.length; i++) await flush(1);
  assert.equal(h.calls.length, 1, "A의 재조회가 시작됨");
  const pB = syncWeekMemo(B, realWrite(h), { skip: "same" });
  await flush();
  gate.resolve();
  assert.equal(await pA, "stale", "PATCH 직전 검사로 A는 쓰지 않음");
  assert.equal(await pB, "skipped", "A가 실제로 쓰지 않았으니 같은 값 B는 생략");
  assert.equal(h.writes(), 0);
  assert.equal(h.desc, M);
  assert.equal(weekMemoSyncStateForTest().lastIssued, null);
});

// ---------------------------------------------------------------- 수정 1회차(Codex 지적 1·2)

test("대기 중 생략 예정 B(same)에 쓰기 필요한 B가 합류하면 생략을 취소하고 한 번 씀(두 순서)", async () => {
  // Z(60%)는 B와 같은 값의 더 오래된 쓰기 — Z가 성공하면 B(same) 혼자서는 생략되는 상황(Codex 재현: ['stale','skipped','skipped'], write 0회).
  const Z = rd(60, -1), A = rd(61, 0), B = rd(60, 1);
  // Z 쓰기 지연 → A 대기 → 더 새 B(same)와 B(없음)이 순서를 바꿔 들어옴. 어느 순서든 B를 정확히 1번 기록.
  for (const order of [["same", "none"], ["none", "same"]] as const) {
    resetWeekMemoSyncForTest();
    const dZ = deferred<boolean>();
    const w = fake([dZ, true, true], rd(60, -5));
    const pZ = syncWeekMemo(Z, w.write);
    await flush();
    const pA = syncWeekMemo(A, w.write);
    const opt = (o: "same" | "none") => (o === "same" ? { skip: "same" as const } : {});
    const p1 = syncWeekMemo(B, w.write, opt(order[0]));
    const p2 = syncWeekMemo(B, w.write, opt(order[1]));
    dZ.resolve(true);
    assert.deepEqual(await Promise.all([pZ, pA, p1, p2]), ["written", "stale", "written", "written"], order.join("→"));
    assert.deepEqual(w.calls, [Z, B], `${order.join("→")}: A는 쓰지 않고 B를 1번`);
    assert.deepEqual(w.stored, B);
    assert.equal(weekMemoSyncStateForTest().attempts[keyOf(B)], 1);
    assert.equal(weekMemoSyncStateForTest().done, true);
  }
  // A가 이미 쓰는 중(진행 중)이어도 두 순서 모두 B 1번
  for (const order of [["same", "none"], ["none", "same"]] as const) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const w = fake([dA, true], rd(60, -5));
    const pA = syncWeekMemo(A, w.write);
    await flush();
    const opt = (o: "same" | "none") => (o === "same" ? { skip: "same" as const } : {});
    const p1 = syncWeekMemo(B, w.write, opt(order[0]));
    const p2 = syncWeekMemo(B, w.write, opt(order[1]));
    dA.resolve(true);
    assert.deepEqual(await Promise.all([pA, p1, p2]), ["written", "written", "written"]);
    assert.deepEqual(w.calls, [A, B]);
    assert.deepEqual(w.stored, B);
  }
  // 생략이 이미 결정·끝난 뒤의 B(없음)는 끝난 생략에 합류하지 않고 새로 씀
  resetWeekMemoSyncForTest();
  const dZ = deferred<boolean>();
  const w = fake([dZ, true], rd(60, -5));
  const pZ = syncWeekMemo(Z, w.write);
  await flush();
  const pA = syncWeekMemo(A, w.write);
  const pB = syncWeekMemo(B, w.write, { skip: "same" });
  dZ.resolve(true);
  assert.equal(await pA, "stale");
  assert.equal(await pB, "skipped", "A를 쓰지 않았으니 같은 값 B는 생략");
  assert.equal(await syncWeekMemo(B, w.write), "written", "생략 뒤 쓰기 필요한 B는 새로 씀");
  assert.equal(await syncWeekMemo(B, w.write), "reused");
  assert.deepEqual(w.calls, [Z, B]);
});

test("쓰기 직전 재조회: 같은 확인 시각의 다른 외부 메모는 보존, 이 프로세스가 쓴 값이면 나중 값으로 덮음", async () => {
  const live = rd(60, 0);
  const otherReset = new Date(BASE + 4 * DAY).toISOString();
  // 외부(엔진·다른 서버) 메모: 실시간과 같은 checkedAt, 값만 다름(80%·40%·초기화 시각만 다름) → 보존
  for (const ext of [rd(80, 0), rd(40, 0), { pct: 60, resetsAt: otherReset, checkedAt: at(0) }]) {
    resetWeekMemoSyncForTest();
    const E = weekMemo(ext);
    const h = fakeHub(E);
    assert.equal(await syncWeekMemo(live, realWrite(h)), "skipped", E);
    assert.equal(h.writes(), 0, `${E}: PATCH·POST 0회`);
    assert.equal(h.desc, E);
    // 되풀이 요청도 보존, 시도 횟수·done 그대로
    assert.equal(await syncWeekMemo(live, realWrite(h)), "skipped");
    assert.equal(await syncWeekMemo(live, realWrite(h), { skip: "same" }), "skipped");
    assert.equal(h.writes(), 0);
    assert.equal(weekMemoSyncStateForTest().attempts[keyOf(live)], 0);
    assert.equal(weekMemoSyncStateForTest().done, false);
    // isOwn 없이 writeWeekMemo만 불러도 보존
    assert.equal(await writeWeekMemo(live, ENV, h.f), "skipped");
    assert.equal(h.desc, E);
  }
  // 같은 프로세스가 같은 checkedAt에서 먼저 쓴 값 → 나중에 등록된 값으로 덮음(두 순서)
  const A = rd(61, 0), B = rd(60, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(50, -10)));
    assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
    assert.equal(h.desc, weekMemo(X));
    assert.equal(await syncWeekMemo(Y, realWrite(h)), "written", "허브의 X는 이 프로세스가 쓴 값");
    assert.equal(h.desc, weekMemo(Y));
    assert.equal(h.writes(), 2);
    // 다시 X로 바뀌어도(같은 checkedAt, 나중 등록) 자기 값 Y를 덮음
    assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
    assert.equal(h.desc, weekMemo(X));
  }
  // 이 프로세스가 같은 checkedAt에 X를 썼더라도, 허브에 있는 값이 X가 아닌 외부 값이면 보존
  resetWeekMemoSyncForTest();
  const h = fakeHub(weekMemo(rd(50, -10)));
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
  const E = weekMemo(rd(80, 0));
  h.desc = E; // 엔진이 같은 checkedAt에 다른 값을 씀
  assert.equal(await syncWeekMemo(B, realWrite(h)), "skipped");
  assert.equal(h.desc, E);
});

// ---------------------------------------------------------------- 수정 1회차 경우 표 보완(readWeeklyLock·제한 시간·isOwn·합류 되풀이)

const SBX = "jonghee1998/orch-sandbox";
const CAP = "orch:claude-cap";
/** 라벨 GET만 흉내: routes[`${repo}|${name}`]가 응답 또는 "hang". 없으면 404. */
function labelFetch(routes: Record<string, Response | "hang"> = {}) {
  const calls: string[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const m = /^\/repos\/([^/]+\/[^/]+)\/labels\/(.+)$/.exec(u.pathname);
    const k = m ? `${m[1]}|${decodeURIComponent(m[2])}` : u.pathname;
    calls.push(`${init?.method ?? "GET"} ${k}`);
    const r = routes[k];
    if (r === "hang") return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    return r ?? new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}
const res = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
function race<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<"timeout">((r) => { timer = setTimeout(() => r("timeout"), ms); })]).finally(() => clearTimeout(timer));
}

test("readWeeklyLock: 200이지만 description 없음·null·빈 값·배열·JSON 예외·잘린 본문, 404·500이면 그 라벨만 빈 값", async () => {
  const M = weekMemo(rd(61, 0));
  const repos = ["o/no-key", "o/null", "o/empty", "o/array", "o/badjson", "o/cut", "o/cutmemo", "o/e404", "o/e500", "o/ok"];
  const routes: Record<string, Response> = {
    [`${HUB_REPO}|${CAP}`]: res(200, { description: " 70 " }),
    [`o/no-key|${WEEKLY_MEMO_LABEL}`]: res(200, { name: "x" }),
    [`o/null|${WEEKLY_MEMO_LABEL}`]: res(200, { description: null }),
    [`o/empty|${WEEKLY_MEMO_LABEL}`]: res(200, { description: "" }),
    [`o/array|${WEEKLY_MEMO_LABEL}`]: res(200, { description: [M] }), // String([M]) === M — 문자열이 아니면 믿지 않음
    [`o/badjson|${WEEKLY_MEMO_LABEL}`]: res(200, "not json"),
    [`o/cut|${WEEKLY_MEMO_LABEL}`]: res(200, JSON.stringify({ description: M }).slice(0, 20)), // 잘린 JSON 본문
    [`o/cutmemo|${WEEKLY_MEMO_LABEL}`]: res(200, { description: M.slice(0, M.indexOf(" · 확인") + 4) }), // 잘린 메모 문자열(확인 시각 앞에서 끊김)
    [`o/e404|${WEEKLY_MEMO_LABEL}`]: res(404, { description: M }),
    [`o/e500|${WEEKLY_MEMO_LABEL}`]: res(500, { description: M }), // 오류 응답 본문은 믿지 않음
    [`o/ok|${WEEKLY_MEMO_LABEL}`]: res(200, { description: M }),
  };
  const { f, calls } = labelFetch(routes);
  const out = await readWeeklyLock(repos, ENV, f, { timeoutMs: 500 });
  assert.equal(out.capRaw, "70");
  assert.deepEqual(out.readings.map(weekMemo), [M], "정상 라벨 하나만 읽힘");
  assert.equal(calls.length, 1 + 2 + repos.length, "잠금 % + 허브·시험장 + 저장소마다 한 번");
});

test("readWeeklyLock: 읽기 토큰 없으면 호출 0회 빈 값, 저장소 목록이 비어도 허브·시험장은 읽음(중복 1번)", async () => {
  const a = labelFetch();
  assert.deepEqual(await readWeeklyLock(["o/x"], {}, a.f), { capRaw: "", readings: [] });
  assert.equal(a.calls.length, 0);
  const b = labelFetch();
  assert.deepEqual(await readWeeklyLock([], ENV, b.f, { timeoutMs: 500 }), { capRaw: "", readings: [] });
  assert.equal(b.calls.length, 3, "잠금 % + 허브 메모 + 시험장 메모");
  const c = labelFetch();
  await readWeeklyLock([HUB_REPO, SBX, HUB_REPO], ENV, c.f, { timeoutMs: 500 });
  assert.equal(c.calls.length, 3, "목록에 허브·시험장이 겹쳐도 한 번씩");
});

test("setWeekMemoTimeoutForTest: opts.timeoutMs가 없으면 기본 제한 시간, opts가 우선, null이면 8초로 되돌림", async () => {
  assert.equal(WEEK_MEMO_TIMEOUT_MS, 8_000);
  const hangAll = () => labelFetch({ [`${HUB_REPO}|${CAP}`]: "hang", [`${HUB_REPO}|${WEEKLY_MEMO_LABEL}`]: "hang", [`${SBX}|${WEEKLY_MEMO_LABEL}`]: "hang" });
  try {
    setWeekMemoTimeoutForTest(30);
    // 기본 제한 시간(30ms)으로 읽기·쓰기 모두 끝남
    assert.deepEqual(await race(readWeeklyLock([], ENV, hangAll().f), 1_000), { capRaw: "", readings: [] });
    assert.equal(await race(writeWeekMemo(rd(61, 0), ENV, hangAll().f), 1_000), "failed");
    // opts.timeoutMs가 기본값보다 우선
    setWeekMemoTimeoutForTest(5_000);
    assert.deepEqual(await race(readWeeklyLock([], ENV, hangAll().f, { timeoutMs: 30 }), 1_000), { capRaw: "", readings: [] });
    assert.equal(await race(writeWeekMemo(rd(61, 0), ENV, hangAll().f, { timeoutMs: 30 }), 1_000), "failed");
    // 경계: 기본값이 길면 그 안에는 끝나지 않음, null이면 8초(150ms 안에는 안 끝남)
    assert.equal(await race(readWeeklyLock([], ENV, hangAll().f), 150), "timeout");
    setWeekMemoTimeoutForTest(30);
    setWeekMemoTimeoutForTest(null); // 바로 앞 값(30ms)이 아니라 8초로
    assert.equal(await race(writeWeekMemo(rd(61, 0), ENV, hangAll().f), 150), "timeout");
  } finally {
    setWeekMemoTimeoutForTest(null);
  }
});

test("대기 중 생략 예정 B(same)에 B(same)·B(없음)이 되풀이 합류해도 B는 한 번만 씀", async () => {
  const Z = rd(60, -1), A = rd(61, 0), B = rd(60, 1);
  for (const order of [["same", "none", "same"], ["none", "none", "same"], ["same", "same", "none"]] as const) {
    resetWeekMemoSyncForTest();
    const dZ = deferred<boolean>();
    const w = fake([dZ, true, true], rd(60, -5));
    const pZ = syncWeekMemo(Z, w.write);
    await flush();
    const pA = syncWeekMemo(A, w.write);
    const ps = order.map((o) => syncWeekMemo(B, w.write, o === "same" ? { skip: "same" } : {}));
    dZ.resolve(true);
    assert.deepEqual(await Promise.all([pZ, pA, ...ps]), ["written", "stale", "written", "written", "written"], order.join("→"));
    assert.deepEqual(w.calls, [Z, B], `${order.join("→")}: B 1번`);
    assert.equal(weekMemoSyncStateForTest().attempts[keyOf(B)], 1);
  }
  // 합류가 모두 skip=same이면 생략 그대로(취소는 써야 하는 요청만)
  resetWeekMemoSyncForTest();
  const dZ = deferred<boolean>();
  const w = fake([dZ, true], rd(60, -5));
  const pZ = syncWeekMemo(Z, w.write);
  await flush();
  const pA = syncWeekMemo(A, w.write);
  const p1 = syncWeekMemo(B, w.write, { skip: "same" });
  const p2 = syncWeekMemo(B, w.write, { skip: "same" });
  dZ.resolve(true);
  assert.deepEqual(await Promise.all([pZ, pA, p1, p2]), ["written", "stale", "skipped", "skipped"]);
  assert.deepEqual(w.calls, [Z]);
});

test("isOwn: beforeWrite 없이 true를 돌려준 쓰기도 자기 값, reset 뒤에는 앞서 쓴 같은 시각 값도 외부 메모로 보존", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  // (가) beforeWrite를 부르지 않는 write가 true → 그 값도 이 프로세스가 쓴 값으로 기록
  const h = fakeHub(weekMemo(rd(50, -10)));
  const noCtx: WeekMemoWrite = async (x) => { h.desc = weekMemo(x); return true; };
  assert.equal(await syncWeekMemo(A, noCtx), "written");
  assert.equal(await syncWeekMemo(B, realWrite(h)), "written", "허브의 A는 자기 값 → 나중 B로 덮음");
  assert.equal(h.desc, weekMemo(B));
  // (나) reset 뒤에는 자기 기록이 없음 → 같은 시각의 B는 외부 메모, A 요청은 보존
  resetWeekMemoSyncForTest();
  assert.equal(await syncWeekMemo(A, realWrite(h)), "skipped");
  assert.equal(h.desc, weekMemo(B));
  assert.equal(h.writes(), 1);
});

// ---------------------------------------------------------------- 수정 2회차: 자기 메모 예외는 마지막으로 성공한 실제 쓰기 한 건뿐

const R2 = new Date(BASE + 4 * DAY).toISOString();
const rv = (pct: number, resetsAt: string, min: number): WeekReading => ({ pct, resetsAt, checkedAt: at(min) });
/** 엔진이 허브 메모를 직접 씀(라벨이 없으면 만든다). */
const engineWrites = (h: ReturnType<typeof fakeHub>, m: WeekReading) => { h.exists = true; h.desc = weekMemo(m); };

test("자기 메모 예외: 실패한 쓰기(403·500·생성 POST 실패·시간 초과·throw·false) 값과 같은 엔진 메모는 보존", async () => {
  const OLD = weekMemo(rd(50, -10));
  type Case = { name: string; fail: WeekReading; live: WeekReading; setup: (h: ReturnType<typeof fakeHub>) => void; hubDesc?: string };
  const failPatch = (p: Plan) => (h: ReturnType<typeof fakeHub>) => { h.patch.push(p); };
  const cases: Case[] = [
    { name: "403", fail: rd(80, 0), live: rd(60, 0), setup: failPatch(403), hubDesc: OLD },
    { name: "500", fail: rd(80, 0), live: rd(60, 0), setup: failPatch(500), hubDesc: OLD },
    { name: "500 반대 값", fail: rd(60, 0), live: rd(80, 0), setup: failPatch(500), hubDesc: OLD },
    { name: "생성 POST 500", fail: rd(80, 0), live: rd(60, 0), setup: (h) => { h.post.push(500); }, hubDesc: undefined },
    { name: "PATCH 시간 초과", fail: rd(80, 0), live: rd(60, 0), setup: failPatch("hang"), hubDesc: OLD },
    { name: "초기화 시각만 다름 500", fail: rv(60, R2, 0), live: rd(60, 0), setup: failPatch(500), hubDesc: OLD },
  ];
  for (const c of cases) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(c.hubDesc);
    c.setup(h);
    assert.equal(await syncWeekMemo(c.fail, realWrite(h)), "failed", c.name);
    const count = (m: string) => h.calls.filter((x) => x.method === m).length;
    const before = { patch: count("PATCH"), post: count("POST") };
    const failAttempts = weekMemoSyncStateForTest().attempts[keyOf(c.fail)];
    engineWrites(h, c.fail); // 엔진이 같은 확인 시각에 바로 그 값을 기록
    const E = h.desc;
    assert.equal(await syncWeekMemo(c.live, realWrite(h)), "skipped", `${c.name}: 실패한 값은 자기 메모가 아님`);
    assert.equal(count("PATCH"), before.patch, `${c.name}: 추가 PATCH 0회`);
    assert.equal(count("POST"), before.post, `${c.name}: 추가 POST 0회`);
    assert.equal(h.desc, E, `${c.name}: 엔진 원문 보존`);
    const st = weekMemoSyncStateForTest();
    assert.equal(st.attempts[keyOf(c.live)], 0, `${c.name}: 실시간 값 시도 횟수 0`);
    assert.equal(st.attempts[keyOf(c.fail)], failAttempts, `${c.name}: 실패한 값 시도 횟수 그대로`);
    assert.equal(st.done, false);
  }
  // beforeWrite를 부르지 않는 write가 throw·false로 실패한 값도 자기 메모가 아님
  for (const bad of ["throw", false] as const) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(OLD);
    const failing: WeekMemoWrite = async () => { if (bad === "throw") throw new Error("boom"); return false; };
    assert.equal(await syncWeekMemo(rd(80, 0), failing), "failed");
    engineWrites(h, rd(80, 0));
    const E = h.desc;
    assert.equal(await syncWeekMemo(rd(60, 0), realWrite(h)), "skipped", String(bad));
    assert.equal(h.writes(), 0);
    assert.equal(h.desc, E);
  }
});

test("자기 메모 예외: 성공 뒤 다른 값으로 교체된 과거 값과 같은 엔진 메모는 보존(두 순서·초기화 시각만 다름)", async () => {
  const cases: [WeekReading, WeekReading, WeekReading][] = [
    [rd(80, 0), rd(70, 0), rd(60, 0)],
    [rd(70, 0), rd(80, 0), rd(60, 0)],
    [rv(60, R2, 0), rd(70, 0), rd(60, 0)],
    [rd(70, 0), rv(60, R2, 0), rd(60, 0)],
  ];
  for (const [X, Y, live] of cases) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(50, -10)));
    assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
    assert.equal(await syncWeekMemo(Y, realWrite(h)), "written");
    assert.equal(h.desc, weekMemo(Y));
    const writes = h.writes();
    engineWrites(h, X); // 엔진이 과거 값 X로 되돌림
    const E = h.desc;
    assert.equal(await syncWeekMemo(live, realWrite(h)), "skipped", `${E}는 교체된 과거 기록`);
    assert.equal(h.writes(), writes, "추가 PATCH·POST 0회");
    assert.equal(h.desc, E);
    assert.equal(weekMemoSyncStateForTest().attempts[keyOf(live)], 0);
    assert.equal(weekMemoSyncStateForTest().lastIssued?.pct, Y.pct, "마지막 실제 쓰기 기록 그대로");
  }
});

test("자기 메모 예외: 마지막 성공 쓰기 값만 덮고, 그 뒤 실패한 쓰기는 기록을 바꾸지 않음", async () => {
  // X 성공 → Y PATCH 500 실패(허브는 여전히 X) → 같은 시각 Z: 허브의 X는 마지막 성공 쓰기라 Z로 덮음
  const X = rd(80, 0), Y = rd(70, 0), Z = rd(60, 0);
  const h = fakeHub(weekMemo(rd(50, -10)));
  assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
  h.patch.push(500);
  assert.equal(await syncWeekMemo(Y, realWrite(h)), "failed");
  assert.equal(h.desc, weekMemo(X));
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "written", "마지막 성공 값 X는 자기 메모");
  assert.equal(h.desc, weekMemo(Z));
  // 마지막 성공 쓰기의 확인 시각이 다르면(이전 시각) 같은 pct·초기화 시각이어도 자기 메모가 아님
  resetWeekMemoSyncForTest();
  const h2 = fakeHub(weekMemo(rd(50, -10)));
  assert.equal(await syncWeekMemo(rd(70, -1), realWrite(h2)), "written");
  engineWrites(h2, rd(70, 0));
  const E = h2.desc;
  assert.equal(await syncWeekMemo(rd(60, 0), realWrite(h2)), "skipped");
  assert.equal(h2.desc, E);
  assert.equal(h2.writes(), 1);
});

// ---------------------------------------------------------------- 수정 2회차 경우 표 보완: lastGood(마지막 성공 쓰기 한 건)의 경계·되풀이·순서·겹침

test("lastGood 되풀이: 같은 시각 X→Y→X 성공마다 자기 값이 바뀌어 나중 값으로 덮음(두 순서)", async () => {
  for (const [X, Y] of [[rd(80, 0), rd(70, 0)], [rd(70, 0), rd(80, 0)]] as const) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(50, -10)));
    assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
    assert.equal(await syncWeekMemo(Y, realWrite(h)), "written", "허브의 X는 마지막 성공 쓰기");
    assert.equal(h.desc, weekMemo(Y));
    assert.equal(await syncWeekMemo(X, realWrite(h)), "written", "허브의 Y는 마지막 성공 쓰기");
    assert.equal(h.desc, weekMemo(X));
    assert.equal(h.writes(), 3);
    // 이제 Y는 교체된 과거 값: 엔진이 Y로 되돌리면 보존
    engineWrites(h, Y);
    assert.equal(await syncWeekMemo(rd(60, 0), realWrite(h)), "skipped");
    assert.equal(h.desc, weekMemo(Y));
    assert.equal(h.writes(), 3);
  }
});

test("lastGood 되풀이: 외부 메모 보존 뒤 같은 실시간 값을 skip 없음·same으로 되풀이 요청해도 매번 보존, 자기 값 기록 안 생김", async () => {
  const E = weekMemo(rd(80, 0));
  const h = fakeHub(E);
  const L = rd(60, 0);
  const plans: { skip?: "same" }[] = [{}, { skip: "same" }, {}, { skip: "same" }];
  for (const opts of plans) {
    assert.equal(await syncWeekMemo(L, realWrite(h), opts), "skipped", opts.skip ?? "없음");
  }
  assert.equal(h.writes(), 0);
  assert.equal(h.desc, E);
  const st = weekMemoSyncStateForTest();
  assert.equal(st.attempts[keyOf(L)], 0);
  assert.equal(st.done, false);
  assert.equal(st.lastIssued, null);
  // 생략만 되풀이했으니 자기 값이 없다: 엔진이 L로 바꾼 뒤 같은 시각 Z도 보존
  engineWrites(h, L);
  assert.equal(await syncWeekMemo(rd(40, 0), realWrite(h)), "skipped");
  assert.equal(h.desc, weekMemo(L));
  assert.equal(h.writes(), 0);
});

test("lastGood 되풀이·상한: 같은 값 실패 뒤 재시도가 성공해야만 자기 값, 3회 모두 실패하면 끝까지 아님", async () => {
  const X = rd(80, 0), Z = rd(60, 0);
  // 실패 → 재시도 성공: 자기 값이 되어 같은 시각 Z로 덮음
  let h = fakeHub(weekMemo(rd(50, -10)));
  h.patch.push(500);
  assert.equal(await syncWeekMemo(X, realWrite(h)), "failed");
  assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "written");
  assert.equal(h.desc, weekMemo(Z));
  // 상한까지 실패: 4번째는 쓰기 없이 failed, 엔진이 X를 쓰면 Z는 보존
  resetWeekMemoSyncForTest();
  h = fakeHub(weekMemo(rd(50, -10)));
  h.patch.push(500, 500, 500);
  for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS; i++) assert.equal(await syncWeekMemo(X, realWrite(h)), "failed");
  const patches = h.writes();
  assert.equal(await syncWeekMemo(X, realWrite(h)), "failed");
  assert.equal(h.writes(), patches, "상한 뒤 쓰기 0회");
  engineWrites(h, X);
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "skipped");
  assert.equal(h.desc, weekMemo(X));
  assert.equal(h.writes(), patches);
});

test("lastGood 빈 값·경계: 처음(성공 기록 없음)과 reset 뒤에는 같은 시각 다른 메모를 모두 보존", async () => {
  // 처음: 아무 쓰기도 없을 때 같은 시각 엔진 메모
  let h = fakeHub(weekMemo(rd(80, 0)));
  assert.equal(await syncWeekMemo(rd(60, 0), realWrite(h)), "skipped");
  assert.equal(h.writes(), 0);
  // reset 뒤: 앞서 성공한 X와 같은 허브 메모도 외부 값
  resetWeekMemoSyncForTest();
  h = fakeHub(weekMemo(rd(50, -10)));
  assert.equal(await syncWeekMemo(rd(80, 0), realWrite(h)), "written");
  resetWeekMemoSyncForTest();
  assert.equal(await syncWeekMemo(rd(60, 0), realWrite(h)), "skipped");
  assert.equal(h.desc, weekMemo(rd(80, 0)));
  assert.equal(h.writes(), 1);
});

test("lastGood 경계: 허브가 이미 실시간과 확인 시각·값이 같으면 skipped, 그 생략은 자기 값 기록을 바꾸지 않음", async () => {
  const X = rd(80, 0), L = rd(70, 0), Z = rd(60, 0);
  const h = fakeHub(weekMemo(rd(50, -10)));
  assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
  engineWrites(h, L); // 엔진이 같은 시각에 L을 씀
  assert.equal(await syncWeekMemo(L, realWrite(h)), "skipped", "이미 맞음");
  assert.equal(h.writes(), 1);
  assert.equal(weekMemoSyncStateForTest().lastIssued?.pct, X.pct);
  // 마지막 성공은 여전히 X: 허브의 L은 외부 값이라 Z는 보존
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "skipped");
  assert.equal(h.desc, weekMemo(L));
  assert.equal(h.writes(), 1);
});

test("lastGood 순서: 엔진 X 먼저→이 프로세스 X 생략이면 보존, 이 프로세스 X 먼저→엔진 같은 X면 덮음", async () => {
  const X = rd(80, 0), Z = rd(60, 0);
  // 엔진 → 우리: 우리 X는 생략(이미 맞음)이라 자기 값 아님 → Z 보존
  let h = fakeHub(weekMemo(rd(50, -10)));
  engineWrites(h, X);
  assert.equal(await syncWeekMemo(X, realWrite(h)), "skipped");
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "skipped");
  assert.equal(h.desc, weekMemo(X));
  assert.equal(h.writes(), 0);
  // 우리 → 엔진(글자까지 같은 X): 메모로는 구별할 수 없어 자기 값으로 보고 Z로 덮음(코드 주석의 한계)
  resetWeekMemoSyncForTest();
  h = fakeHub(weekMemo(rd(50, -10)));
  assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
  engineWrites(h, X);
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "written");
  assert.equal(h.desc, weekMemo(Z));
});

test("lastGood 실패: 서버엔 반영됐지만 응답이 시간 초과된 쓰기와 beforeWrite에서 취소된 쓰기는 자기 값이 아님", async () => {
  // 시간 초과: PATCH 응답이 늦게 와서(서버에는 X 반영) failed → 같은 시각 Z는 보존(fail-closed)
  const X = rd(80, 0), Z = rd(60, 0);
  let h = fakeHub(weekMemo(rd(50, -10)));
  const late = deferred<void>();
  h.patch.push(late);
  assert.equal(await syncWeekMemo(X, realWrite(h, ENV, 30)), "failed");
  late.resolve();
  await flush();
  assert.equal(h.desc, weekMemo(X), "서버에는 반영됨");
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "skipped");
  assert.equal(h.desc, weekMemo(X));
  // 취소: A 재조회 중 같은 시각 B가 채택되면 A는 beforeWrite에서 취소 → 엔진이 A를 쓰면 B는 보존
  resetWeekMemoSyncForTest();
  h = fakeHub(weekMemo(rd(50, -10)));
  const A = rd(80, 0), B = rd(70, 0);
  const slowGetA = deferred<void>(), slowGetB = deferred<void>();
  h.get.push(slowGetA, slowGetB);
  const pA = syncWeekMemo(A, realWrite(h, ENV, 1000));
  await flush();
  const pB = syncWeekMemo(B, realWrite(h, ENV, 1000));
  slowGetA.resolve();
  assert.equal(await pA, "stale");
  engineWrites(h, A); // 취소 뒤, B의 재조회 전에 엔진이 A를 씀
  slowGetB.resolve();
  assert.equal(await pB, "skipped", "취소된 A는 자기 값이 아님");
  assert.equal(h.desc, weekMemo(A));
  assert.equal(h.writes(), 0);
});

test("lastGood 겹침: 같은 X 동시 두 호출은 쓰기 1회로 자기 값, 진행 중 등록된 같은 시각 Y는 X 성공 뒤 허브의 X를 덮음", async () => {
  const X = rd(80, 0), Y = rd(70, 0);
  const h = fakeHub(weekMemo(rd(50, -10)));
  const slow = deferred<void>();
  h.patch.push(slow);
  const p1 = syncWeekMemo(X, realWrite(h, ENV, 1000));
  const p2 = syncWeekMemo(X, realWrite(h, ENV, 1000));
  await flush();
  const pY = syncWeekMemo(Y, realWrite(h, ENV, 1000));
  slow.resolve();
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.equal(await pY, "written", "허브의 X는 마지막 성공 쓰기");
  assert.equal(h.desc, weekMemo(Y));
  assert.equal(h.writes(), 2);
});

test("lastGood 없음: beforeWrite·isOwn을 쓰지 않는 write가 written이면 자기 값, skipped면 아님", async () => {
  const X = rd(80, 0), Z = rd(60, 0);
  let h = fakeHub(weekMemo(rd(50, -10)));
  const plain = (res: "written" | "skipped"): WeekMemoWrite => async (r) => { engineWrites(h, r); return res; };
  assert.equal(await syncWeekMemo(X, plain("written")), "written");
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "written", "written은 자기 값");
  assert.equal(h.desc, weekMemo(Z));
  resetWeekMemoSyncForTest();
  h = fakeHub(weekMemo(rd(50, -10)));
  assert.equal(await syncWeekMemo(X, plain("skipped")), "skipped");
  assert.equal(await syncWeekMemo(Z, realWrite(h)), "skipped", "skipped는 자기 값 아님");
  assert.equal(h.desc, weekMemo(X));
});
