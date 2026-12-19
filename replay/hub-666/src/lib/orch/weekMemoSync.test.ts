// 2.104.6 재발 방지: 실시간 주간 사용량 허브 메모 쓰기(weekMemoSync.ts + github.ts writeWeekMemo).
// 앞쪽은 가짜 write 로 줄 세우기·재시도·생략 규칙을, 뒤쪽은 실제 writeWeekMemo(다시 읽기·begin·시간 초과)를
// 가짜 허브(fetch 만 흉내)에 이어서 돌린다. 토큰은 기존 가짜 값만 쓴다.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoKeyForTest, weekMemoSyncSnapshotForTest, type WeekMemoSyncOutcome } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { weekMemo, type WeekReading } from "./weeklyLock";

const MIN = 60_000;
const DAY = 24 * 3600_000;
const NOW = Date.now();
const RESET = new Date(NOW + 3 * DAY).toISOString();
/** 실시간 값: pct, 확인 시각 = 지금 + min 분(음수 = 과거). */
const rd = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: new Date(NOW + min * MIN).toISOString() });

type Deferred<T> = { p: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const p = new Promise<T>((r) => { resolve = r; });
  return { p, resolve };
}
const ticks = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const flush = () => new Promise<void>((r) => setImmediate(r));
function track<T>(p: Promise<T>) {
  const o: { settled: boolean; value?: T } = { settled: false };
  void p.then((v) => { o.settled = true; o.value = v; });
  return o;
}

/** 가짜 저장소 + write. script: 호출마다 결과(true/false/"throw"/지연 Deferred). 없으면 true. */
type Step = boolean | "throw" | Deferred<boolean>;
function store(script: Step[] = []) {
  const s = { last: null as WeekReading | null, calls: [] as WeekReading[], active: 0, maxActive: 0, script };
  const write = async (r: WeekReading): Promise<boolean> => {
    s.calls.push(r);
    s.active++;
    s.maxActive = Math.max(s.maxActive, s.active);
    try {
      const step = s.script.shift() ?? true;
      if (step === "throw") throw new Error("boom");
      const ok = typeof step === "boolean" ? step : await step.p;
      if (ok) s.last = r;
      return ok;
    } finally {
      s.active--;
    }
  };
  return { s, write };
}

test.beforeEach(() => resetWeekMemoSyncForTest());
test.after(() => resetWeekMemoSyncForTest());

// ---------------------------------------------------------------- 가짜 write: 재시도·상한·동시

test("실패 뒤 같은 checkedAt 재호출 → write 2번째('failed' 뒤 'written'), 성공 뒤 write 0회 'reused'", async () => {
  const { s, write } = store([false, true]);
  const A = rd(63, -5);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.calls.length, 2);
  assert.equal(await syncWeekMemo(A, write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 호출 0회");
});

test("false 3회 뒤 4번째 호출은 write 0회 'failed'", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = store([false, false, false, true]);
  const A = rd(63, -5);
  for (let i = 1; i <= 3; i++) {
    assert.equal(await syncWeekMemo(A, write), "failed");
    assert.equal(s.calls.length, i, `${i}번째 시도는 write`);
  }
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
});

test("write가 throw해도 'failed'이고 다음 호출에서 재시도", async () => {
  const { s, write } = store(["throw", true]);
  const A = rd(63, -5);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.last, A);
});

test("더 새 checkedAt이면 시도 횟수 새로 시작(3회 실패 뒤 새 값은 write)", async () => {
  const { s, write } = store([false, false, false, true]);
  for (let i = 0; i < 3; i++) await syncWeekMemo(rd(63, -5), write);
  assert.equal(await syncWeekMemo(rd(63, -5), write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(rd(63, -4), write), "written", "같은 값이라도 더 새 checkedAt 은 새로 센다");
  assert.equal(s.calls.length, 4);
});

test("동시 Promise.all 두 호출(같은 checkedAt) → write 1회, 둘 다 'written'", async () => {
  const { s, write } = store();
  const A = rd(63, -5);
  assert.deepEqual(await Promise.all([syncWeekMemo(A, write), syncWeekMemo(A, write)]), ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("잘못된 checkedAt은 등록하지 않고 write 0회 'failed'", async () => {
  const { s, write } = store();
  assert.equal(await syncWeekMemo({ pct: 60, resetsAt: RESET, checkedAt: "not-a-date" }, write), "failed");
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncSnapshotForTest().cur, null, "최신 값으로 등록하지 않음");
});

// ---------------------------------------------------------------- 순서·낡은 값

test("순서 보장: 낡은 A 쓰기 지연 중 새 B → A→B 순서, 최종 B, 동시 실행 없음", async () => {
  const dA = deferred<boolean>();
  const { s, write } = store([dA, true]);
  const A = rd(61, -10), B = rd(60, -5);
  const pA = syncWeekMemo(A, write);
  await flush();
  assert.equal(s.calls.length, 1, "A 쓰기 시작");
  const pB = syncWeekMemo(B, write);
  await flush();
  assert.equal(s.calls.length, 1, "B 는 A 가 끝날 때까지 기다림");
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B], "write 순서 A→B");
  assert.deepEqual(s.last, B, "마지막 기록 = B");
  assert.equal(s.maxActive, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 처리 뒤 A는 write 0회 'stale', 대기 중 A는 B가 오면 write 없이 'stale'", async () => {
  const { s, write } = store();
  const A = rd(61, -10), B = rd(60, -5);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.last, B);

  resetWeekMemoSyncForTest();
  const dX = deferred<boolean>();
  const g = store([dX, true]);
  const X = rd(50, -20);
  const pX = syncWeekMemo(X, g.write);
  await flush();
  const pA = syncWeekMemo(A, g.write); // X 뒤에서 기다리는 중
  const pB = syncWeekMemo(B, g.write); // 더 새 값이 오면 A 예약은 취소
  dX.resolve(true);
  assert.deepEqual(await Promise.all([pX, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(g.s.calls, [X, B], "A 는 write 0회");
  assert.deepEqual(g.s.last, B);
});

test("상한: B 3회 실패 뒤 낡은 A는 'stale'이고 B 횟수·상태 그대로", async () => {
  const { s, write } = store([false, false, false]);
  const A = rd(61, -10), B = rd(60, -5);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "stale");
  const snap = weekMemoSyncSnapshotForTest();
  assert.equal(snap.cur?.checkedAt, B.checkedAt, "최신은 여전히 B");
  assert.deepEqual(snap.attempts, { [weekMemoKeyForTest(B)]: 3 }, "B 시도 횟수 그대로, A 는 세지 않음");
  assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(s.calls.length, 3, "A·4번째 B 모두 write 0회");
});

test("stale도 최신 쓰기를 기다림: B 지연 중 낡은 A는 B가 풀린 뒤(성공·실패 각각) 'stale'", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dB = deferred<boolean>();
    const { s, write } = store([dB]);
    const A = rd(61, -10), B = rd(60, -5);
    const pB = syncWeekMemo(B, write);
    await flush();
    const a = track(syncWeekMemo(A, write));
    await flush();
    assert.equal(a.settled, false, `B 쓰기가 풀리기 전엔 A 가 끝나지 않음(ok=${ok})`);
    dB.resolve(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    await flush();
    assert.equal(a.settled, true);
    assert.equal(a.value, "stale");
    assert.equal(s.calls.length, 1, "A 는 write 0회");
  }
});

test("awaitWeekMemoIdle: 지연된 쓰기가 끝날 때(성공·실패 각각)까지 settle 안 함, 쓰기 없으면 즉시, 기다리는 중·끝난 직후 들어온 쓰기", async () => {
  const idle0 = track(awaitWeekMemoIdle());
  await flush();
  assert.equal(idle0.settled, true, "쓰기가 없으면 바로 끝남");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>(), dC = deferred<boolean>();
    const { s, write } = store([dA, dC]);
    void syncWeekMemo(rd(61, -10), write);
    await flush();
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false, "쓰기가 지연되는 동안 끝나지 않음");
    void syncWeekMemo(rd(60, -5), write); // 기다리는 중에 들어온 쓰기
    dA.resolve(ok);
    await flush();
    assert.equal(idle.settled, false, "기다리는 중 들어온 쓰기도 기다림");
    dC.resolve(ok);
    await flush();
    assert.equal(idle.settled, true, `풀린 뒤 끝남(ok=${ok})`);
    assert.equal(s.calls.length, 2);
  }
  // 기다림이 끝난 직후 await 0·1·2번 사이에 들어온 새 쓰기도 일꾼이 다시 돌아 순서대로 쓴다.
  for (const n of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    await syncWeekMemo(rd(61, -10), write);
    await awaitWeekMemoIdle();
    await ticks(n);
    const p = syncWeekMemo(rd(60, -5 + n), write);
    await awaitWeekMemoIdle();
    assert.equal(await p, "written", `await ${n}번 뒤 새 쓰기`);
    assert.equal(s.calls.length, 2);
  }
});

// ---------------------------------------------------------------- skip

test("skip=same (i): 새 B 생략 뒤 낡은 A 'stale', 생략 뒤 skip 없는 B는 write(생략은 done 아님)", async () => {
  const { s, write } = store();
  const A = rd(61, -10), B = rd(60, -5); // 저장된 메모 60% 가정
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(B, write), "written", "'reused' 가 아님");
  assert.equal(s.calls.length, 1);
});

test("skip=same (ii): A 쓰기 진행 중 B(same) → A→B 순서로 쓰고 최종 B 'written'", async () => {
  const dA = deferred<boolean>();
  const { s, write } = store([dA, true]);
  const A = rd(61, -10), B = rd(60, -5);
  const pA = syncWeekMemo(A, write);
  await flush();
  const pB = syncWeekMemo(B, write, { skip: "same" });
  dA.resolve(true); // A 가 나중에 성공해도 B 는 부른 때(A 진행 중) 기준으로 쓴다
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.last, B);
});

test("skip=same (iii): A 성공 뒤 B(same) → lastIssued와 달라 B write, 최종 B", async () => {
  const { s, write } = store();
  const A = rd(61, -10), B = rd(60, -5);
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.last, B);
});

test("skip=same (iv): B 복구 쓰기 실패 뒤 같은 B(same)는 다시 write, 진행 중 같은 값 same은 합류", async () => {
  const { s, write } = store([true, false, true]);
  const A = rd(61, -10), B = rd(60, -5);
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false 면 생략하지 않음");
  assert.equal(s.calls.length, 3);
  assert.deepEqual(s.last, B);

  resetWeekMemoSyncForTest();
  const dB = deferred<boolean>();
  const g = store([dB]);
  const p1 = syncWeekMemo(B, g.write);
  await flush();
  const p2 = syncWeekMemo(B, g.write, { skip: "same" }); // lastOk=null(진행 중) → 생략 없이 합류
  dB.resolve(true);
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.equal(g.s.calls.length, 1);
});

test("skip=newer (v): lastIssued 유무·lastOk와 상관없이 write 0회 'skipped', 엔진 값 C 그대로", async () => {
  const { s, write } = store();
  const A = rd(60, -10), B = rd(61, -5), C = rd(80, -1);
  assert.equal(await syncWeekMemo(A, write), "written");
  s.last = C; // 엔진이 더 새 값 C 를 기록
  assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.last, C);
  // lastIssued 없음
  resetWeekMemoSyncForTest();
  const g = store();
  assert.equal(await syncWeekMemo(B, g.write, { skip: "newer" }), "skipped");
  assert.equal(g.s.calls.length, 0);
  // lastOk=false
  resetWeekMemoSyncForTest();
  const h = store([false]);
  assert.equal(await syncWeekMemo(A, h.write), "failed");
  assert.equal(await syncWeekMemo(B, h.write, { skip: "newer" }), "skipped");
  assert.equal(h.s.calls.length, 1);
});

// ---------------------------------------------------------------- 취소·같은 확인 시각

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C, C 시도 1회", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const { s, write } = store([dA, true]);
    const A = rd(61, -10), B = rd(62, -5), C = rd(63, -1);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write);
    const pC = syncWeekMemo(C, write);
    dA.resolve(ok);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [ok ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(s.calls, [A, C], "B 는 write 0회");
    assert.deepEqual(s.last, C);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [weekMemoKeyForTest(C)]: 1 }, "C 시도 1회, 취소된 B 는 세지 않음");
  }
});

test("같은 checkedAt 다른 값: 나중 값 채택, 진행 중·성공 후·실패 후 × 두 순서, 합류·횟수 공유 없음", async () => {
  const P = rd(61, -5), Q = rd(62, -5); // 같은 확인 시각, 다른 값
  for (const [X, Y] of [[P, Q], [Q, P]]) {
    // 진행 중
    resetWeekMemoSyncForTest();
    const dX = deferred<boolean>();
    let g = store([dX, true]);
    const pX = syncWeekMemo(X, g.write);
    await flush();
    const pY = syncWeekMemo(Y, g.write); // 진행 중인 X 에 합류하지 않음
    dX.resolve(true);
    assert.deepEqual(await Promise.all([pX, pY]), ["written", "written"]);
    assert.deepEqual(g.s.calls, [X, Y]);
    assert.deepEqual(g.s.last, Y, "나중에 등록된 값이 남음");
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [weekMemoKeyForTest(X)]: 1, [weekMemoKeyForTest(Y)]: 1 });
    // 성공 후
    resetWeekMemoSyncForTest();
    g = store();
    assert.equal(await syncWeekMemo(X, g.write), "written");
    assert.equal(await syncWeekMemo(Y, g.write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.deepEqual(g.s.last, Y);
    assert.equal(await syncWeekMemo(X, g.write), "written", "그새 Y 를 썼으니 X 의 앞 성공을 재사용하지 않음");
    assert.deepEqual(g.s.last, X, "마지막에 부른 값이 남음");
    // 실패 후
    resetWeekMemoSyncForTest();
    g = store([false, true]);
    assert.equal(await syncWeekMemo(X, g.write), "failed");
    assert.equal(await syncWeekMemo(Y, g.write), "written");
    assert.deepEqual(g.s.last, Y);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [weekMemoKeyForTest(X)]: 1, [weekMemoKeyForTest(Y)]: 1 }, "횟수 공유 없음");
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 안 씀(역순도), 새 checkedAt은 초기화", async () => {
  const P = rd(61, -5), Q = rd(62, -5);
  for (const [X, Y] of [[P, Q], [Q, P]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store([false, false, false, true]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, write), "failed");
    assert.equal(await syncWeekMemo(Y, write), "written");
    assert.equal(await syncWeekMemo(X, write), "failed", "다른 값을 거쳐 와도 X 는 더 시도하지 않음");
    assert.equal(s.calls.length, 4);
    const X2 = { ...X, checkedAt: rd(0, -4).checkedAt };
    assert.equal(await syncWeekMemo(X2, write), "written", "더 새 checkedAt 은 횟수 초기화");
    assert.equal(s.calls.length, 5);
  }
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 허브

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
type Gate = () => Promise<void> | void;
type GetMode = "ok" | "500" | "hang" | "badjson" | "nodesc" | "numdesc";
type WriteMode = "ok" | "500" | "hang";
/** 허브 orch:claude-week 라벨 하나만 흉내. memo: undefined = 라벨 없음(404), null = 설명 null. */
function fakeHub(memo: string | null | undefined) {
  const h = {
    memo,
    get: "ok" as GetMode,
    patch: [] as WriteMode[], // 호출마다 하나씩 꺼냄, 없으면 ok
    post: [] as WriteMode[],
    gates: { GET: [] as Gate[], PATCH: [] as Gate[], POST: [] as Gate[] },
    calls: [] as { method: string; path: string }[],
    landed: [] as number[], // 실제로 바뀐 메모 pct 순서
    aborted: 0,
  };
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = (init?.method ?? "GET") as "GET" | "PATCH" | "POST";
    h.calls.push({ method, path: u.pathname });
    const signal = init?.signal ?? undefined;
    const hang = () => new Promise<Response>((_, rej) => {
      signal?.addEventListener("abort", () => { h.aborted++; rej(new DOMException("aborted", "AbortError")); });
    });
    const gate = h.gates[method]?.shift();
    if (gate) await gate();
    const store = (d: string) => { h.memo = d; h.landed.push(Number(/^7일 ([\d.]+)%/.exec(d)?.[1])); };
    if (method === "GET") {
      if (h.get === "500") return json(500, {});
      if (h.get === "hang") return hang();
      if (h.get === "badjson") return new Response("{not json", { status: 200 });
      if (h.memo === undefined) return json(404, { message: "Not Found" });
      if (h.get === "nodesc") return json(200, { name: "orch:claude-week" });
      if (h.get === "numdesc") return json(200, { name: "orch:claude-week", description: 63 });
      return json(200, { name: "orch:claude-week", description: h.memo });
    }
    const mode = (method === "PATCH" ? h.patch : h.post).shift() ?? "ok";
    if (mode === "500") return json(500, {});
    if (mode === "hang") return hang();
    const body = JSON.parse(String(init?.body)) as { description: string };
    if (method === "PATCH") {
      if (h.memo === undefined) return json(404, { message: "Not Found" });
      store(body.description);
      return json(200, {});
    }
    store(body.description);
    return json(201, {});
  }) as typeof fetch;
  return { h, f };
}
const writes = (h: { calls: { method: string }[] }) => h.calls.filter((c) => c.method !== "GET").length;
const writer = (f: typeof fetch, env: Record<string, string> = ENV, timeoutMs?: number) =>
  (x: WeekReading, ctx: { begin: () => boolean }) => writeWeekMemo(x, env, f, { begin: ctx.begin, timeoutMs });
const go = (r: WeekReading, f: typeof fetch, opts: { skip?: "same" | "newer"; env?: Record<string, string>; timeoutMs?: number } = {}): Promise<WeekMemoSyncOutcome> =>
  syncWeekMemo(r, writer(f, opts.env, opts.timeoutMs), { skip: opts.skip, guarded: true });

test("writeWeekMemo: 쓰기 토큰 없음 → 바깥 호출 0회 'failed', 쓰기 기록 그대로", async () => {
  const { h, f } = fakeHub(weekMemo(rd(50, -30)));
  assert.equal(await go(rd(60, -10), f), "written");
  const before = weekMemoSyncSnapshotForTest().lastWrite;
  const n = h.calls.length;
  assert.equal(await go(rd(61, -5), f, { env: {} }), "failed");
  assert.equal(h.calls.length, n, "호출 0회");
  assert.deepEqual(weekMemoSyncSnapshotForTest().lastWrite, before);
  assert.equal(await writeWeekMemo(rd(61, -5), {}, f), "failed");
  assert.equal(h.calls.length, n);
});

test("writeWeekMemo: 재조회 404 → PATCH 404 → POST 생성 1회 'written'", async () => {
  const { h, f } = fakeHub(undefined);
  const A = rd(60, -5);
  assert.equal(await go(A, f), "written");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.memo, weekMemo(A));
  assert.deepEqual(h.landed, [60]);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → 'failed', 다음 요청에서 재시도", async () => {
  const { h, f } = fakeHub(undefined);
  h.post = ["500"];
  const A = rd(60, -5);
  assert.equal(await go(A, f), "failed");
  assert.equal(h.memo, undefined);
  assert.equal(weekMemoSyncSnapshotForTest().lastWrite?.ok, false, "PATCH 를 보냈으니 실제 쓰기 실패로 기록");
  assert.equal(await go(A, f), "written");
  assert.equal(h.memo, weekMemo(A));
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST", "GET", "PATCH", "POST"]);
});

test("writeWeekMemo: 재조회 200인데 description 없음·타입 틀림·JSON 예외·잘못된 메모 → 쓰기 0회 'failed'", async () => {
  const old = weekMemo(rd(50, -30));
  const cases: [string, GetMode, string][] = [["description 없음", "nodesc", old], ["타입 틀림", "numdesc", old], ["JSON 예외", "badjson", old], ["잘린 메모", "ok", "7일 6"], ["잘못된 메모", "ok", "아무 글"]];
  for (const [name, mode, memo] of cases) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(memo);
    h.get = mode;
    assert.equal(await go(rd(60, -5), f), "failed", name);
    assert.equal(writes(h), 0, `${name}: 쓰기 0회`);
    assert.equal(h.memo, memo, `${name}: 메모 그대로`);
    assert.equal(weekMemoSyncSnapshotForTest().lastWrite, null, `${name}: 쓰기 기록 없음`);
  }
});

test("writeWeekMemo: 404·빈 설명·공백 설명·null 설명·지난 메모·만료 메모·같은 시각 다른 값은 쓰기 1회", async () => {
  const r = rd(60, -5);
  const expired = weekMemo({ pct: 90, resetsAt: new Date(NOW - 3600_000).toISOString(), checkedAt: new Date(NOW - MIN).toISOString() }); // 확인 시각은 더 새도 초기화가 지남
  const cases: [string, string | null | undefined][] = [
    ["404", undefined], ["빈 설명", ""], ["공백 설명", "   "], ["null 설명", null],
    ["지난 메모", weekMemo(rd(70, -30))], ["만료 메모", expired], ["같은 시각 다른 값", weekMemo({ ...r, pct: 61 })],
  ];
  for (const [name, memo] of cases) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(memo);
    assert.equal(await go(r, f), "written", name);
    assert.deepEqual(h.landed, [60], `${name}: 쓰기 1회`);
    assert.equal(h.memo, weekMemo(r));
  }
});

test("writeWeekMemo: 재조회 500·시간 초과 → 쓰기 0회 'failed', 쓰기 기록 그대로", async () => {
  for (const mode of ["500", "hang"] as const) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(weekMemo(rd(50, -30)));
    assert.equal(await go(rd(55, -20), f), "written");
    const before = weekMemoSyncSnapshotForTest().lastWrite;
    const memo = h.memo;
    h.get = mode;
    assert.equal(await go(rd(60, -5), f, { timeoutMs: 20 }), "failed", mode);
    assert.equal(writes(h), 1, `${mode}: 앞의 쓰기 1회뿐`);
    assert.equal(h.memo, memo);
    assert.deepEqual(weekMemoSyncSnapshotForTest().lastWrite, before, `${mode}: 실제 쓰기 전 실패는 쓰기 기록을 바꾸지 않음`);
    if (mode === "hang") assert.equal(h.aborted, 1, "제한 시간 뒤 signal 로 중단");
  }
});

test("writeWeekMemo: 재조회가 같은 값·같은 확인 시각이면 'unchanged'로 쓰지 않고 성공(done)으로 치지 않음", async () => {
  const r = rd(60.04, -5); // 메모는 0.1 단위라 60 과 같은 값
  const { h, f } = fakeHub(weekMemo({ ...r, pct: 60 })); // 확인 시각까지 같은 메모
  assert.equal(await writeWeekMemo(r, ENV, f), "unchanged");
  assert.equal(writes(h), 0);
  h.calls.length = 0;
  assert.equal(await go(r, f), "skipped");
  assert.equal(writes(h), 0);
  const snap = weekMemoSyncSnapshotForTest();
  assert.equal(snap.lastWrite, null, "쓰기 기록 없음");
  assert.deepEqual(snap.attempts, { [weekMemoKeyForTest(r)]: 0 }, "시도 횟수에 안 셈");
  const gets = h.calls.length;
  assert.equal(await go(r, f), "skipped", "'reused' 가 아님");
  assert.equal(h.calls.length, gets + 1, "다시 확인함");
});

test("writeWeekMemo: 재조회가 같은 값이지만 더 오래된 확인 시각이면 확인 시각을 새로 써서 'written'", async () => {
  // 다른 저장소에 더 새 다른 값이 있을 수 있으니(엔진은 가장 새 확인 시각을 고른다) 오래된 같은 값은 확인 시각을 갱신해야 한다.
  for (const pct of [60, 60.04, 40]) {
    resetWeekMemoSyncForTest();
    const old = weekMemo(rd(pct, -60));
    const { h, f } = fakeHub(old);
    const r = rd(pct, -5);
    assert.equal(await go(r, f), "written", `${pct}`);
    assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH"], `${pct}: 쓰기 1회`);
    assert.equal(h.memo, weekMemo(r), `${pct}: 새 확인 시각으로`);
    assert.equal(await go(r, f), "reused", `${pct}: 성공 뒤 같은 값은 재사용`);
  }
});

test("guarded 쓰기가 실제 쓰기 전에 실패(재조회 500·시간 초과·토큰 없음·begin 전 throw)하면 시도 횟수를 되돌려 3번 넘게 다시 시도", async () => {
  const kinds = ["500", "hang", "token", "throw"] as const;
  for (const kind of kinds) {
    resetWeekMemoSyncForTest();
    const old = weekMemo(rd(50, -30));
    const { h, f } = fakeHub(old);
    const r = rd(60, -5);
    const failing = (x: WeekReading, ctx: { begin: () => boolean }) => {
      if (kind === "throw") return Promise.reject(new Error("before begin"));
      if (kind === "token") return writeWeekMemo(x, {}, f, { begin: ctx.begin });
      return writeWeekMemo(x, ENV, f, { begin: ctx.begin, timeoutMs: 20 });
    };
    if (kind === "500" || kind === "hang") h.get = kind;
    for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS + 2; i++) {
      assert.equal(await syncWeekMemo(r, failing, { guarded: true }), "failed", `${kind} ${i + 1}번째`);
      assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [weekMemoKeyForTest(r)]: 0 }, `${kind}: 실제 쓰기 전 실패는 시도 횟수에 안 셈`);
    }
    assert.equal(writes(h), 0, `${kind}: PATCH·POST 0회`);
    assert.equal(weekMemoSyncSnapshotForTest().lastWrite, null, `${kind}: 쓰기 기록 그대로`);
    // 겹침: 실패할 재조회가 진행 중일 때 같은 값이 오면 합류(바깥 호출 1번)
    if (kind === "500") {
      const n = h.calls.length;
      const both = await Promise.all([syncWeekMemo(r, failing, { guarded: true }), syncWeekMemo(r, failing, { guarded: true })]);
      assert.deepEqual(both, ["failed", "failed"]);
      assert.equal(h.calls.length, n + 1, "진행 중 재조회에 합류");
    }
    h.get = "ok"; // 허브 회복 → 같은 checkedAt 으로 다시 써짐
    assert.equal(await go(r, f), "written", `${kind}: 회복 뒤 다시 씀`);
    assert.equal(h.memo, weekMemo(r));
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [weekMemoKeyForTest(r)]: 1 });
  }
});

test("guarded 쓰기가 PATCH를 보낸 뒤 실패하면 시도 횟수에 세어 4번째는 write 0회 'failed'", async () => {
  const { h, f } = fakeHub(undefined);
  h.post = ["500", "500", "500"]; // PATCH 404 → POST 500
  const r = rd(60, -5);
  for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS; i++) assert.equal(await go(r, f), "failed", `${i + 1}번째`);
  const n = h.calls.length;
  assert.equal(await go(r, f), "failed", "4번째");
  assert.equal(h.calls.length, n, "4번째는 바깥 호출 0회");
  assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [weekMemoKeyForTest(r)]: 3 });
});

test("쓰기 직전 재조회에서 더 새 허브 값 → 'skipped', done 아님·쓰기 기록·시도 횟수 그대로, 같은 값 다시 요청도 보존", async () => {
  const C = weekMemo(rd(80, -1)); // 엔진이 쓴 더 새 값
  const { h, f } = fakeHub(C);
  const B = rd(60, -5);
  for (let i = 0; i < 4; i++) assert.equal(await go(B, f), "skipped", `${i + 1}번째`);
  assert.equal(writes(h), 0);
  assert.equal(h.memo, C);
  const snap = weekMemoSyncSnapshotForTest();
  assert.equal(snap.lastWrite, null);
  assert.deepEqual(snap.attempts, { [weekMemoKeyForTest(B)]: 0 }, "상한에 닿지 않음");
  h.memo = weekMemo(rd(70, -30)); // 더 새 값이 사라지면(예: 낡은 메모) 그때는 쓴다 — 생략이 done 을 만들지 않음
  assert.equal(await go(B, f), "written");
  assert.equal(h.memo, weekMemo(B));
});

test("대기 중 엔진 갱신: 기다리던 B는 재조회에서 더 새 엔진 값 C를 보고 쓰지 않음", async () => {
  const { h, f } = fakeHub(weekMemo(rd(50, -30)));
  const release = deferred<void>();
  h.gates.PATCH.push(() => release.p); // A 의 PATCH 지연
  const C = weekMemo(rd(80, -1));
  h.gates.GET.push(() => undefined, () => { h.memo = C; }); // A 의 재조회는 그대로, B 의 재조회 직전에 엔진이 C 기록
  const A = rd(61, -10), B = rd(60, -5);
  const pA = go(A, f);
  await flush();
  const pB = go(B, f);
  release.resolve();
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "skipped"]);
  assert.equal(h.memo, C, "엔진 값 그대로");
  assert.equal(h.calls.filter((c) => c.method === "PATCH").length, 1, "B 는 PATCH 0회");
});

test("기다리던 예약은 더 새 값이 등록되면(생략 포함) 바로 취소: 다시 읽기도 하지 않음", async () => {
  for (const skip of ["newer", "same", undefined] as const) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(weekMemo(rd(50, -30)));
    const release = deferred<void>();
    h.gates.PATCH.push(() => release.p);
    const X = rd(40, -20), A = rd(61, -10), B = rd(50, -5);
    const pX = go(X, f);
    await flush(); // X 가 PATCH 중
    const pA = go(A, f); // X 뒤에서 기다림
    const pB = go(B, f, { skip });
    release.resolve();
    const [, a] = await Promise.all([pX, pA, pB]);
    assert.equal(a, "stale", `skip=${skip}`);
    assert.equal(h.calls.filter((c) => c.method === "GET").length, skip === "newer" ? 1 : 2, `skip=${skip}: A 는 다시 읽지도 않음(B 만 다시 읽고 씀, same 은 X 가 진행 중이라 생략 안 함)`);
    assert.ok(!h.landed.includes(61), `skip=${skip}: A 는 쓰지 않음`);
  }
});

test("취소가 정해졌지만 아직 안 지워진 한 박자: A·B·A 사이 await 0·1·2 — 취소된 예약에 합류 안 함, 더 새 C면 셋 다 stale·쓰기 0회", async () => {
  const A = rd(61, -10), B = rd(62, -10), C = rd(63, -5), X = rd(40, -20);
  for (const n of [0, 1, 2]) {
    for (const withC of [false, true]) {
      const label = `await×${n} C=${withC}`;
      resetWeekMemoSyncForTest();
      const { h, f } = fakeHub(weekMemo(rd(50, -30)));
      const release = deferred<void>();
      h.gates.PATCH.push(() => release.p);
      const pX = go(X, f);
      await flush(); // X 가 PATCH 중 → 뒤의 호출은 모두 칸에서 기다림
      const pA1 = go(A, f); await ticks(n);
      const pB = go(B, f); await ticks(n); // A1 예약 취소
      const pA2 = go(A, f); await ticks(n); // B 예약 취소, 취소된 A1 에 합류하지 않고 새 예약
      const pC = withC ? go(C, f, { skip: "newer" }) : null; // 더 새 값 등록(생략) → A2 도 취소
      release.resolve();
      const [, a1, b, a2] = await Promise.all([pX, pA1, pB, pA2, pC]);
      assert.equal(a1, "stale", label);
      assert.equal(b, "stale", label);
      assert.equal(a2, withC ? "stale" : "written", `${label}: 두 번째 A 는 취소된 첫 A 를 따라 stale 이 되지 않음`);
      assert.deepEqual(h.landed, withC ? [40] : [40, 61], `${label}: 쓰기 ${withC ? "0회" : "A 1회"}`);
      assert.equal(h.calls.filter((c) => c.method === "GET").length, withC ? 1 : 2, `${label}: 취소된 예약은 다시 읽지도 않음`);
    }
  }
  // 진행 중(재조회 중)인 A 가 begin 에서 거절된 직후 한 박자에 같은 A 가 다시 와도 A 는 정확히 한 번 쓴다.
  for (const n of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(weekMemo(rd(50, -30)));
    const release = deferred<void>();
    h.gates.GET.push(() => release.p);
    // begin 이 거절(취소 확정)된 바로 그 뒤 await n번 사이 — runJob 이 아직 목록에서 지우기 전 — 에 같은 A 를 다시 부른다.
    let pA2: Promise<WeekMemoSyncOutcome> | null = null;
    const refusedThenRecall = deferred<void>();
    const w1 = (x: WeekReading, ctx: { begin: () => boolean }) => writeWeekMemo(x, ENV, f, {
      begin: () => {
        const ok = ctx.begin();
        if (!ok && !pA2) void (async () => { await ticks(n); pA2 = go(A, f); refusedThenRecall.resolve(); })();
        return ok;
      },
    });
    const pA1 = syncWeekMemo(A, w1, { guarded: true });
    await flush(); // A1 재조회 중
    const pB = go(B, f); // 같은 시각 다른 값 → A1 은 begin 에서 거절될 예정, B 는 칸에서 대기
    release.resolve();
    await refusedThenRecall.p;
    const [a1, b, a2] = await Promise.all([pA1, pB, pA2!]);
    assert.equal(a1, "stale", `await×${n}: 거절된 A1`);
    assert.equal(b, "stale", `await×${n}`);
    assert.equal(a2, "written", `await×${n}`);
    assert.equal(h.memo, weekMemo(A), `await×${n}: 마지막에 부른 A 가 남음`);
    assert.equal(h.landed.filter((p) => p === 61).length, 1, `await×${n}: A 실제 쓰기 1회`);
    assert.ok(!h.landed.includes(62), `await×${n}: B 는 쓰지 않음`);
  }
});

test("A 재조회 지연 → B same 등록 → A 조회 끝: A는 PATCH 0회, 최종 메모 보존", async () => {
  const memo = weekMemo(rd(60, -30));
  const { h, f } = fakeHub(memo);
  const release = deferred<void>();
  h.gates.GET.push(() => release.p);
  const A = rd(61, -10), B = rd(60, -5);
  const pA = go(A, f);
  await flush();
  assert.equal(h.calls.length, 1, "A 재조회 중");
  const pB = go(B, f, { skip: "same" });
  release.resolve();
  assert.deepEqual(await Promise.all([pA, pB]), ["stale", "skipped"]);
  assert.equal(writes(h), 0, "A 는 PATCH 0회");
  assert.equal(h.memo, memo);
  assert.equal(weekMemoSyncSnapshotForTest().lastWrite, null, "다시 읽기만 한 A 는 쓰기 기록이 아님");
});

test("시간 초과: 응답 없는 PATCH가 제한 시간 뒤 중단되어 'failed', 기다리던 다음 쓰기의 PATCH 404→POST 진행", async () => {
  const { h, f } = fakeHub(undefined);
  h.patch = ["hang"];
  const A = rd(61, -10), B = rd(60, -5);
  const pA = go(A, f, { timeoutMs: 20 });
  await flush();
  const pB = go(B, f, { timeoutMs: 20 });
  assert.deepEqual(await Promise.all([pA, pB]), ["failed", "written"]);
  assert.equal(h.aborted, 1);
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  assert.equal(h.memo, weekMemo(B));
});

test("모든 순서: 앞 호출 예약·진행 중·성공·실패 × A·B·A 순서 × await 0·1·2 → 마지막 값이 남고 같은 값 연속 쓰기 없음", async () => {
  const A = rd(61, -5), B = rd(62, -5), X = rd(40, -6);
  const orders: ("A" | "B")[][] = [["A", "B", "A"], ["A", "A", "B"], ["B", "A", "A"]];
  for (const state of ["queued", "running", "succeeded", "failed"] as const) {
    for (const order of orders) {
      for (const n of [0, 1, 2]) {
        const label = `${state} ${order.join("")} await×${n}`;
        resetWeekMemoSyncForTest();
        const { h, f } = fakeHub(weekMemo(rd(50, -30)));
        const release = deferred<void>();
        const waitFor = async (m: string, k: number) => { for (let i = 0; i < 50 && h.calls.filter((c) => c.method === m).length < k; i++) await flush(); };
        const first: Promise<WeekMemoSyncOutcome>[] = [];
        if (state === "queued") {
          h.gates.PATCH.push(() => release.p);
          first.push(go(X, f));
          await waitFor("PATCH", 1); // X 가 PATCH 중, A 는 그 뒤에 예약
          first.push(go(A, f));
        } else if (state === "running") {
          h.gates.PATCH.push(() => release.p);
          first.push(go(A, f));
          await waitFor("PATCH", 1); // A 가 실제 쓰기 중
        } else {
          if (state === "failed") h.patch = ["500"];
          assert.equal(await go(A, f), state === "succeeded" ? "written" : "failed", label);
        }
        const start = h.landed.length;
        const ps: Promise<WeekMemoSyncOutcome>[] = [];
        for (const k of order) {
          ps.push(go(k === "A" ? A : B, f));
          await ticks(n);
        }
        release.resolve();
        await Promise.all([...first, ...ps]);
        await awaitWeekMemoIdle();
        const last = order[order.length - 1] === "A" ? A : B;
        assert.equal(h.memo, weekMemo(last), `${label}: 마지막에 부른 값이 남음`);
        const seq = h.landed.slice(start).filter((p) => p !== 40); // X(40%)는 앞선 다른 값
        for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], `${label}: 같은 값을 연달아 두 번 쓰지 않음 ${JSON.stringify(seq)}`);
        assert.ok(seq.filter((p) => p === 61).length <= 2 && seq.filter((p) => p === 62).length <= 1, `${label}: ${JSON.stringify(seq)}`);
      }
    }
  }
});
