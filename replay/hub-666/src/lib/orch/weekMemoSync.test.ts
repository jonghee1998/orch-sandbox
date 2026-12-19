// 2.104.6 실시간 사용량 메모 쓰기(weekMemoSync.ts + github.ts writeWeekMemo) 재발 방지.
// 가짜 write(가짜 저장소 변수)로 규칙을 보고, 동시성·재조회 경우는 실제 writeWeekMemo를 가짜 fetch(허브 라벨 한 개)에 이어서 돌린다.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, isOwnWeekMemo, resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoSyncOutcome, type WeekMemoWrite } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { weekMemo, type WeekReading } from "./weeklyLock";

// 시각은 실행 시각 기준(고정 날짜를 쓰면 그 주가 지난 뒤 허브 메모가 "지난 메모"로 바뀌어 결과가 달라진다).
const NOW = Math.floor(Date.now() / 60_000) * 60_000;
const RESET = new Date(NOW + 5 * 24 * 3600_000).toISOString();
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
const rd = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: at(min) });
const WENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" }; // weeklyLock.test.ts ENV 와 같은 가짜 값
const flush = () => new Promise<void>((r) => setImmediate(r));

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
function track<T>(p: Promise<T>) {
  const s: { settled: boolean; value?: T } = { settled: false };
  void p.then((v) => { s.settled = true; s.value = v; });
  return s;
}

/** 매 테스트 앞뒤로 상태를 비운다. */
function it(name: string, fn: () => Promise<void>) {
  test(name, async () => {
    resetWeekMemoSyncForTest();
    try { await fn(); } finally { resetWeekMemoSyncForTest(); }
  });
}

/** 가짜 write: 결과 계획(next)을 차례로 쓴다(기본 true). 성공하면 stored(가짜 저장소)에 남긴다. */
function fakeWriter() {
  const h = {
    calls: [] as WeekReading[],
    stored: null as WeekReading | null,
    running: 0,
    maxRunning: 0,
    next: [] as (boolean | "throw" | Deferred<boolean>)[],
    write: (async (r: WeekReading) => {
      h.calls.push(r);
      h.running++;
      h.maxRunning = Math.max(h.maxRunning, h.running);
      try {
        const plan = h.next.shift() ?? true;
        if (plan === "throw") throw new Error("boom");
        const ok = typeof plan === "boolean" ? plan : await plan.promise;
        if (ok) h.stored = r;
        return ok;
      } finally {
        h.running--;
      }
    }) as WeekMemoWrite,
  };
  return h;
}

type Method = "GET" | "PATCH" | "POST";
/** 가짜 허브(라벨 orch:claude-week 하나). desc null = 라벨 없음. hang은 응답하지 않다가 signal 중단 때 실패. */
function fakeHub(desc: string | null = null) {
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const h = {
    desc,
    calls: [] as { method: Method; body?: string }[],
    writes: [] as string[], // 실제로 저장된 설명(차례대로)
    gates: { GET: [], PATCH: [], POST: [] } as Record<Method, Deferred<void>[]>,
    hang: { GET: 0, PATCH: 0, POST: 0 } as Record<Method, number>,
    getOverride: [] as { status: number; text: string }[],
    failPatch: 0,
    failPost: 0,
    lostPatch: 0,
    lostHang: 0,
    aborted: 0,
    sends: () => h.calls.filter((c) => c.method !== "GET").length,
    gets: () => h.calls.filter((c) => c.method === "GET").length,
    f: (async (_url: string | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET") as Method;
      const body = init?.body ? String(init.body) : undefined;
      h.calls.push({ method, body });
      if (h.hang[method] > 0) {
        h.hang[method]--;
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => { h.aborted++; reject(new Error("aborted")); });
        });
      }
      const g = h.gates[method].shift();
      if (g) await g.promise;
      if (method === "GET") {
        const o = h.getOverride.shift();
        if (o) return new Response(o.text, { status: o.status });
        return h.desc == null ? json(404, { message: "Not Found" }) : json(200, { name: "orch:claude-week", description: h.desc });
      }
      if (method === "PATCH") {
        if (h.failPatch > 0) { h.failPatch--; return json(500, {}); }
        if (h.desc == null) return json(404, { message: "Not Found" });
        h.desc = JSON.parse(body!).description;
        h.writes.push(h.desc!);
        // 반영됐지만 응답 유실: 502 로 돌려주거나(lostPatch) 응답 없이 기다리다 signal 중단(lostHang)
        if (h.lostPatch > 0) { h.lostPatch--; return json(502, {}); }
        if (h.lostHang > 0) {
          h.lostHang--;
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener("abort", () => { h.aborted++; reject(new Error("aborted")); });
          });
        }
        return json(200, {});
      }
      if (h.failPost > 0) { h.failPost--; return json(500, {}); }
      h.desc = JSON.parse(body!).description;
      h.writes.push(h.desc!);
      return json(201, {});
    }) as typeof fetch,
  };
  return h;
}
const realWrite = (h: ReturnType<typeof fakeHub>, env: Record<string, string | undefined> = WENV): WeekMemoWrite =>
  (r, ctx) => writeWeekMemo(r, env, h.f, { ...ctx, timeoutMs: 40 });

// ---------------------------------------------------------------- 기본 규칙(가짜 write)

it("실패 뒤 같은 값 다시 부르면 다시 씀(failed→written), 성공 뒤엔 쓰기 0회 reused", async () => {
  const w = fakeWriter();
  w.next.push(false);
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(w.calls.length, 2);
  assert.equal(await syncWeekMemo(A, w.write), "reused");
  assert.equal(await syncWeekMemo(A, w.write), "reused");
  assert.equal(w.calls.length, 2, "성공 뒤 추가 쓰기 0회");
  assert.deepEqual(w.stored, A);
});

it("같은 값 3회 실패 뒤 4번째는 쓰기 0회 failed, 더 새 checkedAt은 다시 씀", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const w = fakeWriter();
  w.next.push(false, false, false);
  const A = rd(61, -1);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(w.calls.length, 3);
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(w.calls.length, 3, "상한 뒤 쓰기 0회");
  const B = rd(61, 0);
  assert.equal(await syncWeekMemo(B, w.write), "written", "더 새 checkedAt 은 횟수 새로 시작");
  assert.equal(w.calls.length, 4);
});

it("write가 throw해도 failed, 다음 호출에서 다시 씀", async () => {
  const w = fakeWriter();
  w.next.push("throw");
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(w.calls.length, 2);
});

it("동시 두 호출(같은 값) → 쓰기 1회, 둘 다 written", async () => {
  const w = fakeWriter();
  const d = deferred<boolean>();
  w.next.push(d);
  const A = rd(61, -1);
  const both = Promise.all([syncWeekMemo(A, w.write), syncWeekMemo(A, w.write)]);
  await flush();
  d.resolve(true);
  assert.deepEqual(await both, ["written", "written"]);
  assert.equal(w.calls.length, 1);
  // 실제 writeWeekMemo(재조회 → PATCH 404 → POST)로도 한 번
  resetWeekMemoSyncForTest();
  const h = fakeHub();
  assert.deepEqual(await Promise.all([syncWeekMemo(A, realWrite(h)), syncWeekMemo(A, realWrite(h))]), ["written", "written"]);
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.desc, weekMemo(A));
});

// ---------------------------------------------------------------- 순서·낡은 값

it("순서: 낡은 A 쓰기를 지연한 채 새 B → 쓰기 순서 A→B, 마지막 기록 B, 동시 실행 없음", async () => {
  const w = fakeWriter();
  const dA = deferred<boolean>();
  w.next.push(dA);
  const A = rd(61, -2), B = rd(62, -1);
  const pA = syncWeekMemo(A, w.write);
  await flush();
  const pB = syncWeekMemo(B, w.write);
  await flush();
  assert.deepEqual(w.calls, [A], "A 가 끝나기 전에는 B 를 시작하지 않음");
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.stored, B, "마지막 기록 = 새 값");
  assert.equal(w.maxRunning, 1, "동시에 실행된 적 없음");
});

it("낡은 값 배제: B 뒤의 A는 쓰기 0회 stale, B가 3회 실패한 뒤 A가 와도 B 횟수·상태 그대로", async () => {
  const w = fakeWriter();
  const A = rd(61, -2), B = rd(62, -1);
  assert.equal(await syncWeekMemo(B, w.write), "written");
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.stored, B);
  resetWeekMemoSyncForTest();
  const w2 = fakeWriter();
  w2.next.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, w2.write), "failed");
  assert.equal(await syncWeekMemo(A, w2.write), "stale");
  assert.equal(await syncWeekMemo(B, w2.write), "failed", "B 는 여전히 상한");
  assert.equal(w2.calls.length, 3);
  assert.ok(w2.calls.every((c) => c === B));
  // 실제 writeWeekMemo: B 가 허브를 다시 읽는 중에 낡은 A 가 와도 B 의 쓰기를 멈추지 않음(낡은 값은 최신 등록을 바꾸지 않음)
  resetWeekMemoSyncForTest();
  const h = fakeHub();
  const g = deferred<void>();
  h.gates.GET.push(g);
  const pB = syncWeekMemo(B, realWrite(h));
  await flush();
  const pA = syncWeekMemo(A, realWrite(h));
  g.resolve();
  assert.equal(await pB, "written");
  assert.equal(await pA, "stale");
  assert.equal(h.desc, weekMemo(B));
  assert.equal(h.writes.length, 1);
});

it("A가 시작 전 대기 중에 B가 오면 A는 쓰기 없이 stale", async () => {
  const w = fakeWriter();
  const dX = deferred<boolean>();
  w.next.push(dX);
  const X = rd(60, -3), A = rd(61, -2), B = rd(62, -1);
  const pX = syncWeekMemo(X, w.write);
  await flush();
  const pA = syncWeekMemo(A, w.write); // 한 칸에서 대기
  await flush();
  const pB = syncWeekMemo(B, w.write);
  dX.resolve(true);
  assert.equal(await pX, "written");
  assert.equal(await pA, "stale");
  assert.equal(await pB, "written");
  assert.deepEqual(w.calls, [X, B], "A 는 write 되지 않음");
  assert.deepEqual(w.stored, B);
});

it("stale은 지연된 새 값 쓰기가 풀리기 전엔 settle하지 않음(B 성공·실패 각각)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const w = fakeWriter();
    const dB = deferred<boolean>();
    w.next.push(dB);
    const A = rd(61, -2), B = rd(62, -1);
    const pB = syncWeekMemo(B, w.write);
    await flush();
    const sA = track(syncWeekMemo(A, w.write));
    await flush();
    await flush();
    assert.equal(sA.settled, false, `B(${ok}) 가 풀리기 전엔 A 가 끝나지 않음`);
    dB.resolve(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    await flush();
    assert.equal(sA.settled, true);
    assert.equal(sA.value, "stale");
    assert.deepEqual(w.calls, [B]);
  }
});

it("awaitWeekMemoIdle: 지연 중엔 settle 안 함, 풀린 뒤 settle(성공·실패), 쓰기 없으면 바로", async () => {
  const idle0 = track(awaitWeekMemoIdle());
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(idle0.settled, true, "쓰기가 없으면 바로");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const w = fakeWriter();
    const d = deferred<boolean>();
    w.next.push(d);
    const p = syncWeekMemo(rd(61, -1), w.write);
    const idle = track(awaitWeekMemoIdle());
    await flush();
    await flush();
    assert.equal(idle.settled, false);
    d.resolve(ok);
    await p;
    await flush();
    assert.equal(idle.settled, true, `풀린 뒤(${ok}) settle`);
    assert.equal(w.calls.length, 1, "기다림은 쓰기를 새로 시작하지 않음");
  }
});

// ---------------------------------------------------------------- skip="same" / "newer"

it("skip=same (i): 쓴 적 없으면 skipped, 뒤의 낡은 A는 stale, skipped 뒤 같은 B를 skip 없이 넣으면 씀", async () => {
  const w = fakeWriter(); // 저장된 메모 60% 가정
  const A = rd(61, -2), B = rd(60, -1);
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "skipped");
  assert.equal(w.calls.length, 0);
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.equal(w.calls.length, 0);
  assert.equal(await syncWeekMemo(B, w.write), "written", "생략은 done 을 만들지 않음 → reused 아님");
  assert.deepEqual(w.calls, [B]);
});

it("skip=same (ii)(iii): A 쓰기 진행 중·성공 뒤 B(60%, same)가 오면 B도 써서 마지막 기록 B", async () => {
  const A = rd(61, -2), B = rd(60, -1);
  // (ii) 진행 중
  const w = fakeWriter();
  const dA = deferred<boolean>();
  w.next.push(dA);
  const pA = syncWeekMemo(A, w.write);
  await flush();
  const pB = syncWeekMemo(B, w.write, { skip: "same" });
  dA.resolve(true); // A 가 나중에 성공해도 B 는 부른 때의 상태(lastOk=null)로 정해 건너뛰지 않음
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.stored, B);
  // (iii) 성공 뒤
  resetWeekMemoSyncForTest();
  const w2 = fakeWriter();
  assert.equal(await syncWeekMemo(A, w2.write), "written");
  assert.equal(await syncWeekMemo(B, w2.write, { skip: "same" }), "written");
  assert.deepEqual(w2.calls, [A, B]);
  assert.deepEqual(w2.stored, B);
});

it("skip=same (iv): 복구 쓰기 실패 뒤 같은 B(same)는 다시 씀, 진행 중인 같은 B에는 합류", async () => {
  const A = rd(61, -2), B = rd(60, -1);
  const w = fakeWriter(); // 메모 60% 가정
  w.next.push(true, false);
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "written", "lastOk=false 는 성공으로 치지 않음");
  assert.deepEqual(w.calls, [A, B, B]);
  assert.deepEqual(w.stored, B);
  // 같은 B 의 앞선 쓰기가 진행 중(lastOk=null)이면 skipped 로 끝나지 않고 합류
  resetWeekMemoSyncForTest();
  const w2 = fakeWriter();
  const dB = deferred<boolean>();
  w2.next.push(true, dB);
  assert.equal(await syncWeekMemo(A, w2.write), "written");
  const pB1 = syncWeekMemo(B, w2.write);
  await flush();
  const sB2 = track(syncWeekMemo(B, w2.write, { skip: "same" }));
  await flush();
  assert.equal(sB2.settled, false, "진행 중 쓰기를 기다림");
  dB.resolve(true);
  assert.equal(await pB1, "written");
  await flush();
  assert.equal(sB2.value, "written");
  assert.deepEqual(w2.calls, [A, B]);
});

it("skip=newer: 쓴 적 없음·성공 뒤·실패 뒤 모두 쓰기 0회 skipped, 엔진 값 C 그대로", async () => {
  const A = rd(60, -2), B = rd(61, -1), C = rd(80, 1);
  // 성공 뒤(lastIssued=A)
  const w = fakeWriter();
  assert.equal(await syncWeekMemo(A, w.write), "written");
  w.stored = C; // 엔진이 더 새 값을 기록
  assert.equal(await syncWeekMemo(B, w.write, { skip: "newer" }), "skipped");
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.stored, C);
  assert.equal(await syncWeekMemo(B, w.write), "written", "skipped 는 done 이 아님(skip 없이 오면 씀)");
  // 쓴 적 없음
  resetWeekMemoSyncForTest();
  const w2 = fakeWriter();
  w2.stored = C;
  assert.equal(await syncWeekMemo(B, w2.write, { skip: "newer" }), "skipped");
  assert.equal(w2.calls.length, 0);
  // 실패 뒤(lastOk=false)
  resetWeekMemoSyncForTest();
  const w3 = fakeWriter();
  w3.next.push(false);
  assert.equal(await syncWeekMemo(A, w3.write), "failed");
  w3.stored = C;
  assert.equal(await syncWeekMemo(B, w3.write, { skip: "newer" }), "skipped");
  assert.equal(w3.calls.length, 1);
  assert.deepEqual(w3.stored, C);
});

// ---------------------------------------------------------------- 같은 checkedAt 다른 값 · 값별 횟수

it("같은 checkedAt 다른 값: 진행 중·성공 후·실패 후 × 두 순서, 나중 값 채택·합류 없음·횟수 따로", async () => {
  const P = rd(61, -1), Q = rd(62, -1); // 같은 checkedAt
  for (const [first, second] of [[P, Q], [Q, P]]) {
    // 진행 중
    resetWeekMemoSyncForTest();
    let w = fakeWriter();
    const d = deferred<boolean>();
    w.next.push(d);
    const p1 = syncWeekMemo(first, w.write);
    await flush();
    const p2 = syncWeekMemo(second, w.write);
    d.resolve(true);
    assert.equal(await p1, "written");
    assert.equal(await p2, "written", "다른 값의 진행 중 쓰기에 합류하지 않음");
    assert.deepEqual(w.calls, [first, second]);
    assert.deepEqual(w.stored, second, "나중에 등록된 값 채택");
    // 성공 후
    resetWeekMemoSyncForTest();
    w = fakeWriter();
    assert.equal(await syncWeekMemo(first, w.write), "written");
    assert.equal(await syncWeekMemo(second, w.write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.deepEqual(w.stored, second);
    // 실패 후: 횟수 따로
    resetWeekMemoSyncForTest();
    w = fakeWriter();
    w.next.push(false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(first, w.write), "failed");
    assert.equal(await syncWeekMemo(second, w.write), "written", "첫 값의 실패 횟수를 나눠 쓰지 않음");
    assert.deepEqual(w.stored, second);
    assert.equal(w.calls.length, 4);
  }
});

it("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 안 씀(역순도), 새 checkedAt이면 초기화", async () => {
  const A = rd(61, -1), B = rd(62, -1);
  for (const [x, y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const w = fakeWriter();
    w.next.push(false, false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(x, w.write), "failed");
    assert.equal(await syncWeekMemo(y, w.write), "failed"); // 다른 값 한 번 시도
    assert.equal(await syncWeekMemo(x, w.write), "failed");
    assert.equal(w.calls.length, 4, "번갈아도 같은 값 3회 상한을 넘지 않음");
    assert.equal(await syncWeekMemo({ ...x, checkedAt: at(0) }, w.write), "written", "더 새 checkedAt 은 초기화");
    assert.equal(w.calls.length, 5);
  }
});

it("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 메모와 시도 횟수", async () => {
  for (const okA of [true, false]) {
    resetWeekMemoSyncForTest();
    const w = fakeWriter();
    const dA = deferred<boolean>();
    w.next.push(dA);
    const A = rd(61, -2), B = rd(62, -1), C = rd(63, -1); // B·C 같은 checkedAt
    const pA = syncWeekMemo(A, w.write);
    await flush();
    const pB = syncWeekMemo(B, w.write);
    await flush();
    const pC = syncWeekMemo(C, w.write);
    dA.resolve(okA);
    assert.equal(await pA, okA ? "written" : "failed");
    assert.equal(await pB, "stale");
    assert.equal(await pC, "written");
    assert.deepEqual(w.calls, [A, C], "B 는 쓰지 않음");
    assert.deepEqual(w.stored, C);
    // B 의 취소는 시도 횟수에 들어가지 않음: B 를 다시 부르면 3번까지 시도
    w.next.push(false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, w.write), "failed");
    assert.equal(await syncWeekMemo(B, w.write), "failed");
    assert.equal(w.calls.filter((c) => c === B).length, 3);
    assert.equal(await syncWeekMemo(A, w.write), "stale", "낡은 A 는 다시 쓰지 않음");
  }
});

it("checkedAt이 날짜가 아니면 쓰기 0회 stale, 아주 먼 미래 시각도 순서대로 다룸", async () => {
  const w = fakeWriter();
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "not-a-date" }, w.write), "stale");
  assert.equal(w.calls.length, 0);
  const far = { pct: 61, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.000Z" }; // Date 최대값
  assert.equal(await syncWeekMemo(far, w.write), "written");
  assert.equal(await syncWeekMemo(rd(62, -1), w.write), "stale");
  assert.equal(w.calls.length, 1);
});

it("checkedAt 아주 작은 값(Date 최소값)·1ms 아래 소수 정밀도: 숫자 비교만으로 순서를 정하고 넘치지 않음", async () => {
  const w = fakeWriter();
  const min = { pct: 61, resetsAt: RESET, checkedAt: "-271821-04-20T00:00:00.000Z" }; // Date 최소값(-8.64e15ms)
  assert.equal(Date.parse(min.checkedAt), -8.64e15);
  assert.equal(await syncWeekMemo(min, w.write), "written", "아주 작은 시각도 유효한 숫자로 등록");
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, w.write), "written", "최소값보다 새 값은 씀");
  assert.equal(await syncWeekMemo(min, w.write), "stale", "최소값은 낡은 값");
  assert.equal(w.calls.length, 2);
  // 1ms 아래 자리만 다른 두 시각은 Date.parse가 같은 ms로 읽음 → 같은 확인 시각(같은 값이면 reused, 쓰기 0회)
  const base = new Date(NOW + 60_000).toISOString().replace("Z", "");
  const s1 = { pct: 62, resetsAt: RESET, checkedAt: `${base}1Z` }, s2 = { pct: 62, resetsAt: RESET, checkedAt: `${base}9Z` };
  assert.equal(Date.parse(s1.checkedAt), Date.parse(s2.checkedAt));
  assert.equal(await syncWeekMemo(s1, w.write), "written");
  assert.equal(await syncWeekMemo(s2, w.write), "reused", "1ms 아래 차이는 더 새 시각이 아님");
  assert.equal(w.calls.length, 3);
});

it("awaitWeekMemoIdle 뒤 한 박자 사이(await 0~2번)에 들어온 새 쓰기는 다시 부른 awaitWeekMemoIdle이 기다림", async () => {
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const w = fakeWriter();
    const d1 = deferred<boolean>(), d2 = deferred<boolean>();
    w.next.push(d1, d2);
    const p1 = syncWeekMemo(rd(61, -2), w.write);
    let p2: Promise<WeekMemoSyncOutcome> | null = null;
    const idle = awaitWeekMemoIdle().then(async () => {
      for (let i = 0; i < gap; i++) await Promise.resolve();
      p2 = syncWeekMemo(rd(62, -1), w.write); // 기다림이 끝난 뒤, 부른 쪽이 다음 일을 하기 전에 새 쓰기가 들어옴
    });
    await flush();
    d1.resolve(true);
    await p1;
    await idle;
    assert.ok(p2, `gap=${gap}: 새 쓰기가 들어옴`);
    const again = track(awaitWeekMemoIdle()); // 부른 쪽이 다음 일 바로 앞에서 다시 확인
    await flush();
    await flush();
    assert.equal(again.settled, false, `gap=${gap}: 새 쓰기가 끝나기 전엔 settle 안 함`);
    d2.resolve(true);
    assert.equal(await p2!, "written");
    await flush();
    assert.equal(again.settled, true, `gap=${gap}`);
    assert.equal(w.calls.length, 2);
  }
});

// ---------------------------------------------------------------- 세 호출 × 네 때 × 모든 순서(실제 writeWeekMemo)

it("세 호출 A·B·A를 네 때(예약·진행·성공·실패)·모든 순서·await 0~2번으로: 마지막 값이 남고 같은 값 중복 쓰기 없음", async () => {
  const A = rd(61, -1), B = rd(62, -1); // 같은 checkedAt, 다른 값
  const orders: WeekReading[][] = [[A, B, A], [A, A, B], [B, A, A]];
  for (const when of ["예약", "진행", "성공", "실패"] as const) {
    for (const order of orders) {
      for (const gap of [0, 1, 2]) {
        resetWeekMemoSyncForTest();
        const h = fakeHub();
        const label = `${when} ${order.map((r) => r.pct).join("→")} gap=${gap}`;
        const ps: Promise<WeekMemoSyncOutcome>[] = [];
        const pause = async () => { for (let i = 0; i < gap; i++) await Promise.resolve(); };
        let gate: Deferred<void> | null = null;
        if (when === "예약") {
          gate = deferred<void>();
          h.gates.GET.push(gate);
          ps.push(syncWeekMemo(rd(59, -2), realWrite(h))); // 먼저 도는 쓰기가 일꾼을 잡고 있음
          await flush();
        }
        if (when === "진행") { gate = deferred<void>(); h.gates.GET.push(gate); }
        if (when === "실패") h.failPatch = 1;
        const first = syncWeekMemo(order[0], realWrite(h));
        ps.push(first);
        if (when === "성공" || when === "실패") await first;
        else await flush();
        for (const r of order.slice(1)) {
          await pause();
          ps.push(syncWeekMemo(r, realWrite(h)));
        }
        gate?.resolve();
        await Promise.all(ps);
        await awaitWeekMemoIdle();
        assert.equal(h.desc, weekMemo(order[2]), `${label}: 마지막에 부른 값이 남음`);
        for (let i = 1; i < h.writes.length; i++) assert.notEqual(h.writes[i], h.writes[i - 1], `${label}: 같은 값을 연달아 다시 쓰지 않음`);
        if (when === "예약" || when === "진행") assert.equal(h.writes.length, 1, `${label}: 겹친 호출은 실제 쓰기 1회`);
        if (when === "성공" && order[0] === order[1]) assert.equal(h.writes.filter((x) => x === weekMemo(order[0])).length, 1, `${label}: 성공한 같은 값은 다시 쓰지 않음`);
      }
    }
  }
});

it("취소가 정해진 뒤 목록에서 지워지기 전 한 박자에 같은 값이 오면 합류하지 않고 새로 씀(await 0~2번)", async () => {
  const A = rd(61, -1), B = rd(62, -1); // 같은 checkedAt
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub();
    const g = deferred<void>();
    h.gates.GET.push(g);
    let again: Promise<WeekMemoSyncOutcome> | null = null;
    // A 가 PATCH 직전 proceed()=false(취소 결정)를 받은 바로 그 순간부터 await gap 번 뒤에 A 를 다시 부른다
    const hooked: WeekMemoWrite = (r, ctx) => writeWeekMemo(r, WENV, h.f, {
      ...ctx,
      timeoutMs: 40,
      proceed: () => {
        const ok = ctx.proceed!();
        if (!ok && !again) again = (async () => { for (let i = 0; i < gap; i++) await Promise.resolve(); return syncWeekMemo(A, realWrite(h)); })();
        return ok;
      },
    });
    const pA = syncWeekMemo(A, hooked);
    await flush(); // A 는 허브를 다시 읽는 중
    const pB = syncWeekMemo(B, realWrite(h)); // A 를 낡게 만듦(대기 칸)
    g.resolve();
    assert.equal(await pA, "stale", `gap=${gap}: 첫 A 는 취소`);
    assert.ok(again, `gap=${gap}: 취소 순간에 다시 부름`);
    assert.equal(await again!, "written", `gap=${gap}: 취소가 정해진 A 에 합류하지 않고 새로 씀`);
    assert.equal(await pB, "stale");
    await awaitWeekMemoIdle();
    assert.equal(h.desc, weekMemo(A), `gap=${gap}: 마지막에 부른 A 가 남음(셋 다 stale·쓰기 0회가 아님)`);
    assert.equal(h.writes.length, 1);
  }
});

it("실패로 끝난 직후 정리 전 한 박자에 같은 값이 오면 끝난 작업에 붙지 않고 횟수 안에서 다시 씀(await 0~2번)", async () => {
  const A = rd(61, -1);
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    let n = 0;
    let second: Promise<WeekMemoSyncOutcome> | null = null;
    const write: WeekMemoWrite = (r) => {
      n++;
      const p = Promise.resolve(n !== 1); // 첫 쓰기 실패
      // 첫 쓰기의 결과(false)가 정해진 바로 뒤, 일꾼이 running 을 비우기 전에 같은 값을 다시 부른다.
      // 이 .then 은 execute 의 await 보다 먼저 걸려 있어 먼저 돈다: 한 박자(await 1번) 뒤가 execute 가 결과를 정한 순간이고,
      // 거기서부터 await gap(0~2)번 — pump 가 running 을 비우는 것보다 앞서는 박자를 지나간다.
      if (n === 1) second = p.then(async () => { await Promise.resolve(); for (let i = 0; i < gap; i++) await Promise.resolve(); return syncWeekMemo(r, write); });
      return p;
    };
    assert.equal(await syncWeekMemo(A, write), "failed", `gap=${gap}`);
    assert.equal(await second!, "written", `gap=${gap}: 끝난 실패 결과를 받지 않고 다시 씀`);
    assert.equal(n, 2, `gap=${gap}: write 2회`);
  }
});

it("앞 작업이 다시 읽는 중에 같은 값이 오면 붙어서 같은 결과(쓰기 1회)", async () => {
  const h = fakeHub();
  const g = deferred<void>();
  h.gates.GET.push(g);
  const A = rd(61, -1);
  const p1 = syncWeekMemo(A, realWrite(h));
  await flush(); // A 는 허브를 다시 읽는 중(아직 바깥 쓰기 전)
  const p2 = syncWeekMemo(A, realWrite(h), { skip: "same" });
  const p3 = syncWeekMemo(A, realWrite(h));
  g.resolve();
  assert.deepEqual(await Promise.all([p1, p2, p3]), ["written", "written", "written"]);
  assert.equal(h.gets(), 1);
  assert.equal(h.writes.length, 1);
});

// ---------------------------------------------------------------- writeWeekMemo: 토큰·생성 실패·시간 초과·재조회 분류

it("writeWeekMemo: 쓰기 토큰 없으면 호출 0회 failed, 쓰기 기록 그대로", async () => {
  const h = fakeHub();
  const A = rd(61, -3);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
  const before = h.calls.length;
  assert.equal(await syncWeekMemo(rd(62, -2), realWrite(h, {})), "failed");
  assert.equal(h.calls.length, before, "토큰 없으면 바깥 호출 0회");
  // 실제 쓰기 전 실패는 쓰기 기록(A 성공)을 바꾸지 않음 → A 와 같은 값 same 은 다시 읽지도 않고 생략
  assert.equal(await syncWeekMemo(rd(61, -1), realWrite(h), { skip: "same" }), "skipped");
  assert.equal(h.calls.length, before);
  assert.equal(h.desc, weekMemo(A));
});

it("writeWeekMemo: PATCH 404 뒤 생성 POST 실패면 failed, 다음 요청에서 다시 씀", async () => {
  const h = fakeHub();
  h.failPost = 1;
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.desc, null);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
  assert.equal(h.desc, weekMemo(A));
});

it("writeWeekMemo: 허브 재조회 응답 없음 → 제한 시간 뒤 중단·failed, 대기 중이던 다음 쓰기와 POST 진행", async () => {
  const h = fakeHub();
  h.hang.GET = 1;
  const A = rd(61, -2), B = rd(62, -1);
  const pA = syncWeekMemo(A, realWrite(h));
  await flush();
  const pB = syncWeekMemo(B, realWrite(h)); // A 뒤에 줄 섬
  assert.equal(await pA, "failed");
  assert.equal(h.aborted, 1, "가짜 fetch 가 signal 로 중단됨");
  assert.equal(await pB, "written");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "GET", "PATCH", "POST"]);
  assert.equal(h.desc, weekMemo(B));
});

it("writeWeekMemo: PATCH 응답 없음 → 제한 시간 뒤 중단·failed, 다음 쓰기 진행", async () => {
  const old = weekMemo(rd(50, -30));
  const h = fakeHub(old);
  h.hang.PATCH = 1;
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "failed");
  assert.equal(h.aborted, 1);
  assert.equal(h.desc, old);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written", "다음 요청에서 다시");
  assert.equal(h.desc, weekMemo(A));
});

it("writeWeekMemo 재조회 분류: 404·빈 설명·지난 메모는 쓰기 1회, 공백만 있는 설명·잘못된 메모·description 없음·타입 틀림·JSON 예외·500은 쓰기 0회 failed", async () => {
  const A = rd(61, -1);
  const expired = weekMemo({ pct: 70, resetsAt: at(-60), checkedAt: at(-120) });
  // 초기화 시각이 이미 지난 메모는 확인 시각이 더 새로워도 엔진이 버리는 값 → 보존하지 않고 덮어쓴다
  const expiredNewer = weekMemo({ pct: 70, resetsAt: at(-60), checkedAt: at(0) });
  const writeOnce: [string, string | null][] = [["404", null], ["빈 설명", ""], ["지난 메모", expired], ["지난 메모(확인 시각 더 새것)", expiredNewer]];
  for (const [name, desc] of writeOnce) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(desc);
    assert.equal(await syncWeekMemo(A, realWrite(h)), "written", name);
    assert.equal(h.writes.length, 1, name);
    assert.equal(h.desc, weekMemo(A), name);
  }
  const unknown: [string, { status: number; text: string }][] = [
    ["잘린 메모", { status: 200, text: JSON.stringify({ name: "orch:claude-week", description: weekMemo(rd(80, 1)).slice(0, 12) }) }],
    ["잘못된 메모", { status: 200, text: JSON.stringify({ description: "hello" }) }],
    // 공백만 있는 설명은 빈 글자가 아니다(비어 있지 않은 파싱 실패 → 확인 불능)
    ["공백 세 개", { status: 200, text: JSON.stringify({ description: "   " }) }],
    ["탭", { status: 200, text: JSON.stringify({ description: "\t" }) }],
    ["줄바꿈", { status: 200, text: JSON.stringify({ description: "\n" }) }],
    ["공백 섞임", { status: 200, text: JSON.stringify({ description: " \t\n " }) }],
    ["앞뒤 공백 붙은 잘린 메모", { status: 200, text: JSON.stringify({ description: `  ${weekMemo(rd(80, 1)).slice(0, 12)}  ` }) }],
    ["description 없음", { status: 200, text: JSON.stringify({ name: "orch:claude-week" }) }],
    ["description null", { status: 200, text: JSON.stringify({ description: null }) }],
    ["description 숫자", { status: 200, text: JSON.stringify({ description: 61 }) }],
    ["JSON 예외", { status: 200, text: "{not json" }],
    ["500", { status: 500, text: "{}" }],
  ];
  for (const [name, res] of unknown) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(80, 1)));
    h.getOverride.push(res);
    assert.equal(await syncWeekMemo(A, realWrite(h)), "failed", name);
    assert.equal(h.sends(), 0, `${name}: PATCH·POST 0회`);
    assert.equal(h.desc, weekMemo(rd(80, 1)), name);
  }
});

it("재조회에서 더 새 허브 값 → skipped, done 안 됨·쓰기 기록·시도 횟수 그대로, 대기 중 엔진 갱신 뒤 같은 값 다시 요청도 보존", async () => {
  const h = fakeHub();
  const W = rd(60, -3), X = rd(62, -2), A = rd(61, -1);
  const C = weekMemo(rd(80, 1));
  assert.equal(await syncWeekMemo(W, realWrite(h)), "written"); // lastIssued = W(60%) 성공
  const g = deferred<void>();
  h.gates.GET.push(g);
  const pX = syncWeekMemo(X, realWrite(h)); // 일꾼을 잡고 있는 쓰기
  await flush();
  const pA = syncWeekMemo(A, realWrite(h)); // 대기 중
  await flush();
  h.desc = C; // 대기하는 동안 엔진이 더 새 값을 기록
  g.resolve();
  assert.equal(await pX, "skipped", "X 도 다시 읽어 보니 더 새 값 → 쓰지 않음");
  assert.equal(await pA, "skipped");
  assert.equal(h.desc, C);
  const sends = h.sends();
  for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS + 2; i++) {
    assert.equal(await syncWeekMemo(A, realWrite(h)), "skipped", "done 아님 → 다시 확인, 보존은 횟수를 쓰지 않아 failed 로 바뀌지 않음");
  }
  assert.equal(h.sends(), sends, "PATCH·POST 0회");
  assert.equal(h.desc, C);
  // 쓰기 기록(W 성공) 그대로: W 와 같은 값의 더 새 B 를 same 으로 넣으면 다시 읽지도 않고 생략
  const gets = h.gets();
  assert.equal(await syncWeekMemo(rd(60, -0.5), realWrite(h), { skip: "same" }), "skipped");
  assert.equal(h.gets(), gets);
});

it("A 재조회 지연 → B(same) 등록 → A 조회 끝: 낡은 쓰기 0회, 메모 보존", async () => {
  const M = weekMemo(rd(60, -5));
  const h = fakeHub(M);
  const g = deferred<void>();
  h.gates.GET.push(g);
  const A = rd(61, -2), B = rd(60, -1);
  const pA = syncWeekMemo(A, realWrite(h));
  await flush();
  const pB = syncWeekMemo(B, realWrite(h), { skip: "same" });
  await flush();
  g.resolve();
  assert.equal(await pA, "stale", "PATCH 직전 다시 보니 더 새 값이 등록됨");
  assert.equal(await pB, "skipped");
  assert.equal(h.sends(), 0);
  assert.equal(h.desc, M);
});

it("같은 checkedAt: A 성공 → B PATCH 500 → B 재요청은 허브의 A를 내 기록으로 보고 다시 씀(두 순서)", async () => {
  const P = rd(61, -1), Q = rd(62, -1); // 같은 checkedAt
  for (const [A, B] of [[P, Q], [Q, P]]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub();
    assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
    h.failPatch = 1;
    assert.equal(await syncWeekMemo(B, realWrite(h)), "failed", "B 의 PATCH 500");
    assert.equal(h.desc, weekMemo(A));
    assert.equal(await syncWeekMemo(B, realWrite(h)), "written", "실패한 B 가 '내가 쓴 값' 기록을 지우지 않음 → A 를 덮어 B 로");
    assert.equal(h.desc, weekMemo(B));
    assert.equal(h.calls.filter((c) => c.method === "PATCH").length, 3);
  }
});

it("같은 checkedAt: 반영됐지만 응답 유실된 쓰기도 내 기록 → 뒤 값 실패 뒤 재요청은 남은 횟수 안에서 다시 씀(두 순서·500·시간 초과)", async () => {
  const P = rd(60, -1), Q = rd(61, -1); // 같은 checkedAt, 60→61 과 61→60 두 방향
  const old = weekMemo(rd(50, -30));
  const patches = (h: ReturnType<typeof fakeHub>) => h.calls.filter((c) => c.method === "PATCH").length;
  for (const lost of ["502", "timeout"] as const) {
    for (const [A, B] of [[P, Q], [Q, P]]) {
      const tag = `${lost} ${A.pct}→${B.pct}`;
      resetWeekMemoSyncForTest();
      let h = fakeHub(old);
      if (lost === "502") h.lostPatch = 1; else h.lostHang = 1;
      assert.equal(await syncWeekMemo(A, realWrite(h)), "failed", `${tag}: A 는 허브에 반영됐지만 응답 유실`);
      assert.equal(h.desc, weekMemo(A));
      h.failPatch = 1;
      assert.equal(await syncWeekMemo(B, realWrite(h)), "failed", `${tag}: B 의 PATCH 500`);
      assert.equal(h.desc, weekMemo(A));
      assert.equal(await syncWeekMemo(B, realWrite(h)), "written", `${tag}: 허브의 A 는 이 프로세스가 보낸 값 → B 를 다시 씀`);
      assert.equal(h.desc, weekMemo(B));
      assert.equal(patches(h), 3, `${tag}: PATCH 3회(A 유실 1 + B 실패 1 + B 성공 1)`);
      assert.equal(await syncWeekMemo(B, realWrite(h)), "reused");
      // B 가 계속 실패하면 B 는 첫 시도 포함 정확히 3번까지 실제로 PATCH 하고 멈춘다(생략으로 횟수를 잃지도, 넘지도 않음)
      resetWeekMemoSyncForTest();
      h = fakeHub(old);
      if (lost === "502") h.lostPatch = 1; else h.lostHang = 1;
      assert.equal(await syncWeekMemo(A, realWrite(h)), "failed");
      h.failPatch = WEEK_MEMO_MAX_ATTEMPTS;
      for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS; i++) assert.equal(await syncWeekMemo(B, realWrite(h)), "failed", `${tag}: B 시도 ${i + 1}`);
      const n = h.calls.length;
      assert.equal(await syncWeekMemo(B, realWrite(h)), "failed", `${tag}: 4번째는 바깥 호출 0회`);
      assert.equal(h.calls.length, n);
      assert.equal(patches(h), 1 + WEEK_MEMO_MAX_ATTEMPTS, `${tag}: B 의 PATCH 는 정확히 ${WEEK_MEMO_MAX_ATTEMPTS}회`);
    }
  }
});

it("같은 checkedAt: A 성공 → B 응답 유실 → C 실패 뒤 A 재요청은 허브의 B를 내 기록으로 보고 다시 씀", async () => {
  const A = rd(60, -1), B = rd(61, -1), C = rd(62, -1); // 같은 checkedAt
  const h = fakeHub(weekMemo(rd(50, -30)));
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
  h.lostPatch = 1;
  assert.equal(await syncWeekMemo(B, realWrite(h)), "failed", "B 반영됐지만 응답 유실");
  h.failPatch = 1;
  assert.equal(await syncWeekMemo(C, realWrite(h)), "failed", "C PATCH 500");
  assert.equal(h.desc, weekMemo(B));
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written", "마지막 성공(A)·마지막 보낸 쓰기(C) 말고 그 사이 보낸 B 도 내 기록");
  assert.equal(h.desc, weekMemo(A));
});

it("같은 checkedAt: 이 프로세스가 보낸 적 없는 다른 값은 내가 보낸 다른 값이 있어도 보존", async () => {
  const A = rd(60, -1), B = rd(61, -1), D = rd(63, -1); // 같은 checkedAt
  const h = fakeHub(weekMemo(rd(50, -30)));
  h.lostPatch = 1;
  assert.equal(await syncWeekMemo(A, realWrite(h)), "failed");
  h.failPatch = 1;
  assert.equal(await syncWeekMemo(B, realWrite(h)), "failed");
  h.desc = weekMemo(D); // 같은 확인 시각에 남(엔진)이 쓴 다른 값
  const sends = h.sends();
  assert.equal(await syncWeekMemo(B, realWrite(h)), "skipped");
  assert.equal(h.sends(), sends, "PATCH·POST 0회");
  assert.equal(h.desc, weekMemo(D));
});

it("writeWeekMemo: 앞뒤 공백이 붙은 정상 메모는 글자가 달라 같음으로 치지 않고, 더 새 값이면 보존", async () => {
  const A = rd(61, -1);
  // 값·시각은 같지만 글자가 다름 → '같음'(안 씀)이 아니라 글자를 맞춰 다시 씀
  let h = fakeHub(`  ${weekMemo(A)} `);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
  assert.equal(h.writes.length, 1);
  assert.equal(h.desc, weekMemo(A));
  // 더 새 값(공백 붙음)은 엔진도 읽는 유효한 메모 → 보존
  resetWeekMemoSyncForTest();
  const C = `\t${weekMemo(rd(80, 1))}\n`;
  h = fakeHub(C);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "skipped");
  assert.equal(h.sends(), 0);
  assert.equal(h.desc, C);
});

it("A 2회 실패 뒤 세 번째 재조회 중 같은 시각 B 등록 → A 취소 직후 A 재요청은 마지막 시도를 함(await 0~2번)", async () => {
  const A = rd(61, -1), B = rd(62, -1); // 같은 checkedAt
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(50, -30)));
    h.failPatch = 2;
    assert.equal(await syncWeekMemo(A, realWrite(h)), "failed");
    assert.equal(await syncWeekMemo(A, realWrite(h)), "failed");
    const g = deferred<void>();
    h.gates.GET.push(g);
    let again: Promise<WeekMemoSyncOutcome> | null = null;
    const hooked: WeekMemoWrite = (r, ctx) => writeWeekMemo(r, WENV, h.f, {
      ...ctx,
      timeoutMs: 40,
      proceed: () => {
        const ok = ctx.proceed!();
        if (!ok && !again) again = (async () => { for (let i = 0; i < gap; i++) await Promise.resolve(); return syncWeekMemo(A, realWrite(h)); })();
        return ok;
      },
    });
    const p3 = syncWeekMemo(A, hooked); // 세 번째 시도: 재조회 중
    await flush();
    const pB = syncWeekMemo(B, realWrite(h));
    g.resolve();
    assert.equal(await p3, "stale", `gap=${gap}: 세 번째 A 는 취소`);
    assert.ok(again);
    assert.equal(await again!, "written", `gap=${gap}: 취소된 시도는 횟수에서 바로 빠져 마지막 시도가 남음`);
    assert.equal(await pB, "stale");
    assert.equal(h.desc, weekMemo(A));
    assert.equal(h.calls.filter((c) => c.method === "PATCH").length, 3, `gap=${gap}: PATCH 3회(실패 2 + 성공 1)`);
  }
});

it("deferSend를 안 부르는 write가 skipped를 돌려주면 쓰기 기록이 바뀌지 않음(뒤의 같은 값 same은 생략)", async () => {
  const calls: WeekReading[] = [];
  const write: WeekMemoWrite = async (r) => { calls.push(r); return calls.length === 1 ? "skipped" : true; };
  const A = rd(61, -2), B = rd(60, -1);
  assert.equal(await syncWeekMemo(A, write), "skipped", "다시 읽어 보니 보존 → 실제 쓰기 아님");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped", "쓴 적 없음 그대로 → same 은 생략");
  assert.equal(calls.length, 1);
  // cancelled 도 같음
  resetWeekMemoSyncForTest();
  calls.length = 0;
  const w2: WeekMemoWrite = async (r) => { calls.push(r); return calls.length === 1 ? "cancelled" : true; };
  assert.equal(await syncWeekMemo(A, w2), "stale");
  assert.equal(await syncWeekMemo(B, w2, { skip: "same" }), "skipped");
  assert.equal(calls.length, 1);
});

it("같은 확인 시각: 저장된 것이 쓸 내용과 글자까지 같으면 안 씀, 이 프로세스가 쓴 값은 덮고 남이 쓴 다른 값은 보존", async () => {
  const A = rd(61, -1), B = rd(62, -1), D = rd(63, -1);
  // 글자까지 같음
  let h = fakeHub(weekMemo(A));
  assert.equal(await syncWeekMemo(A, realWrite(h)), "skipped");
  assert.equal(h.sends(), 0);
  // 이 프로세스가 쓴 A → 같은 시각 B 는 덮음(나중 값 채택)
  resetWeekMemoSyncForTest();
  h = fakeHub();
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
  assert.equal(await syncWeekMemo(B, realWrite(h)), "written");
  assert.equal(h.desc, weekMemo(B));
  // 남이 쓴 같은 시각 다른 값 D 는 보존
  resetWeekMemoSyncForTest();
  h = fakeHub(weekMemo(D));
  assert.equal(await syncWeekMemo(B, realWrite(h)), "skipped");
  assert.equal(h.sends(), 0);
  assert.equal(h.desc, weekMemo(D));
});

it("isOwnWeekMemo: 보낸 값(성공·실패)만 내 값, 보내기 전 실패·보존·다른 시각·남의 값은 아님", async () => {
  const A = rd(61, -1), B = rd(62, -1), D = rd(63, -1);
  const h = fakeHub();
  assert.equal(isOwnWeekMemo(A), false, "아무것도 안 보냄");
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
  assert.equal(isOwnWeekMemo(A), true, "성공한 쓰기");
  assert.equal(isOwnWeekMemo({ ...A, pct: 61.04 }), true, "정규화한 메모 글자로 비교(소수 한 자리 반올림)");
  assert.equal(isOwnWeekMemo({ ...A, checkedAt: at(-2) }), false, "같은 값이어도 다른 확인 시각은 아님");
  assert.equal(isOwnWeekMemo({ ...A, resetsAt: new Date(Date.parse(RESET) + 3600_000).toISOString() }), false, "resetsAt만 달라도 아님");
  assert.equal(isOwnWeekMemo(D), false, "보낸 적 없는 값");
  h.failPatch = 1;
  assert.equal(await syncWeekMemo(B, realWrite(h)), "failed");
  assert.equal(isOwnWeekMemo(B), true, "PATCH를 보냈다가 실패한 값도 허브에 닿았을 수 있어 내 값");
  assert.equal(isOwnWeekMemo(A), true, "뒤의 실패가 앞 성공 기록을 가리지 않음");
  h.getOverride.push({ status: 500, text: "{}" });
  assert.equal(await syncWeekMemo(D, realWrite(h)), "failed");
  assert.equal(isOwnWeekMemo(D), false, "재조회 실패(보내기 전 실패)는 내 값이 아님");
  assert.equal(await syncWeekMemo(D, realWrite(h, {})), "failed");
  assert.equal(isOwnWeekMemo(D), false, "쓰기 토큰 없음(보내기 전 실패)도 아님");
  const N = rd(64, 0);
  h.desc = weekMemo(rd(70, 5));
  assert.equal(await syncWeekMemo(N, realWrite(h)), "skipped");
  assert.equal(isOwnWeekMemo(N), false, "더 새 허브 값을 보존(skipped)한 값은 보낸 적 없음");
  assert.equal(isOwnWeekMemo({ ...A, checkedAt: "bad" }), false, "시각이 날짜가 아니면 아님");
});
