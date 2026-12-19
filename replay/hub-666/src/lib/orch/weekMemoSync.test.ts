// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량을 허브 메모에 확실히 남긴다(weekMemoSync.ts + github.ts writeWeekMemo).
// 가짜 write 로 규칙(재시도·상한·순서·낡은 값·생략)을 보고, 가짜 GitHub(바깥 요청만 흉내)에 실제 writeWeekMemo(재조회·PATCH·POST·제한 시간)를
// 이어 붙여 겹침·순서를 본다. 날짜는 모두 지금 기준 상대값, 토큰은 가짜 값만 쓴다.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoWriteCtx } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";
import { PATCH_NOTES } from "../patchnotes";

const DAY = 24 * 3600_000;
const BASE = Date.now();
const RESET = new Date(BASE + 2 * DAY).toISOString();
/** checkedOffsetMs: 지금 기준 확인 시각(음수 = 과거). */
const rd = (pct: number, checkedOffsetMs: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: new Date(BASE + checkedOffsetMs).toISOString() });

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const ticks = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const flush = () => new Promise<void>((r) => setImmediate(r));
function track<T>(p: Promise<T>) {
  const t = { settled: false, p };
  void p.then(() => { t.settled = true; });
  return t;
}

/** 가짜 쓰기: plan 앞에서부터 true/false/"throw"/지연(Deferred<boolean>)을 하나씩 꺼낸다(없으면 true). last = 마지막으로 기록된 값. */
function store() {
  const s = { last: null as WeekReading | null, calls: [] as WeekReading[], running: 0, maxRunning: 0, plan: [] as (boolean | "throw" | Deferred<boolean>)[] };
  const write = async (r: WeekReading): Promise<boolean> => {
    s.calls.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      const p = s.plan.length ? s.plan.shift()! : true;
      if (p === "throw") throw new Error("boom");
      const ok = typeof p === "boolean" ? p : await p.promise;
      if (ok) s.last = r;
      return ok;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

// ---------------------------------------------------------------- 가짜 GitHub(허브 메모 라벨만)
type Override = { method: "GET" | "PATCH" | "POST"; status?: number; raw?: string; hang?: boolean; gate?: Promise<void> };
const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;

function fakeHub(desc?: string) {
  const g = {
    desc,
    calls: [] as { method: string; path: string }[],
    writes: [] as string[], // 실제로 기록된 설명(PATCH·POST 성공)
    aborted: 0,
    overrides: [] as Override[], // 한 번 쓰고 빠지는 응답 바꾸기(메서드별 첫 것)
    f: null as unknown as typeof fetch,
  };
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  g.f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    g.calls.push({ method, path: u.pathname });
    const i = g.overrides.findIndex((o) => o.method === method);
    const o = i >= 0 ? g.overrides.splice(i, 1)[0] : null;
    if (o?.hang) {
      // 응답 없음: signal 이 중단되면 그때 reject(중단을 증명)
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => { g.aborted++; reject(new Error("aborted")); }, { once: true });
      });
    }
    if (o?.gate) await o.gate;
    if (o?.status) return json(o.status, {});
    if (o?.raw !== undefined) return new Response(o.raw, { status: 200, headers: { "content-type": "application/json" } });
    if (method === "GET" && u.pathname === MEMO_PATH) return g.desc === undefined ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: g.desc });
    if (method === "PATCH" && u.pathname === MEMO_PATH) {
      if (g.desc === undefined) return json(404, { message: "Not Found" });
      g.desc = JSON.parse(String(init!.body)).description;
      g.writes.push(g.desc!);
      return json(200, {});
    }
    if (method === "POST" && u.pathname === `/repos/${HUB_REPO}/labels`) {
      g.desc = JSON.parse(String(init!.body)).description;
      g.writes.push(g.desc!);
      return json(201, {});
    }
    return json(404, {});
  }) as typeof fetch;
  return g;
}
const realWrite = (g: ReturnType<typeof fakeHub>, timeoutMs = 2000, env: Record<string, string> = ENV) =>
  (x: WeekReading, ctx: WeekMemoWriteCtx) => writeWeekMemo(x, env, g.f, { begin: ctx.begin, timeoutMs });
const count = (g: ReturnType<typeof fakeHub>, method: string) => g.calls.filter((c) => c.method === method).length;

test.beforeEach(() => resetWeekMemoSyncForTest());
test.after(() => resetWeekMemoSyncForTest());

// ---------------------------------------------------------------- 가짜 write 로 보는 규칙
test("실패 뒤 같은 checkedAt 재호출은 다시 쓰고, 성공 뒤에는 write 0회 reused", async () => {
  const { s, write } = store();
  s.plan = [false];
  const A = rd(61, -60_000);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.calls.length, 2);
  assert.equal(await syncWeekMemo(A, write), "reused");
  assert.equal(s.calls.length, 2);
});

test("false 3회 뒤 4번째 호출은 write 0회 failed", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = store();
  s.plan = [false, false, false];
  const A = rd(61, -60_000);
  for (let i = 1; i <= 3; i++) {
    assert.equal(await syncWeekMemo(A, write), "failed");
    assert.equal(s.calls.length, i, `${i}번째는 write 호출`);
  }
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
});

test("write 가 throw 해도 failed 이고 다음 호출에서 재시도", async () => {
  const { s, write } = store();
  s.plan = ["throw"];
  const A = rd(61, -60_000);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.calls.length, 2);
});

test("더 새 checkedAt 이면 시도 횟수 새로 시작", async () => {
  const { s, write } = store();
  s.plan = [false, false, false];
  const A = rd(61, -60_000);
  for (let i = 0; i < 3; i++) await syncWeekMemo(A, write);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(rd(61, -50_000), write), "written", "새 checkedAt 은 다시 3회");
  assert.equal(s.calls.length, 4);
});

test("같은 checkedAt 동시 두 호출 → write 1회, 둘 다 written", async () => {
  const { s, write } = store();
  const A = rd(61, -60_000);
  assert.deepEqual(await Promise.all([syncWeekMemo(A, write), syncWeekMemo(A, write)]), ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("순서 보장: 낡은 A 쓰기 지연 중 새 B → 호출 순서 A→B, 마지막 기록 B, 동시 실행 없음", async () => {
  const { s, write } = store();
  const dA = deferred<boolean>();
  s.plan = [dA];
  const A = rd(61, -120_000), B = rd(62, -60_000);
  const pA = syncWeekMemo(A, write);
  await flush();
  const pB = syncWeekMemo(B, write);
  await flush();
  assert.deepEqual(s.calls, [A], "A 가 끝나기 전에는 B 를 시작하지 않음");
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.last, B);
  assert.equal(s.maxRunning, 1);
});

test("낡은 값 배제: B 처리 뒤 A 는 write 0회 stale", async () => {
  const { s, write } = store();
  const A = rd(61, -120_000), B = rd(62, -60_000);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.deepEqual(s.calls, [B]);
  assert.deepEqual(s.last, B);
  // B 가 줄에서 기다리는 동안 낡은 A 가 와도 B 를 취소시키지 않는다
  resetWeekMemoSyncForTest();
  const t2 = store();
  const dX = deferred<boolean>();
  t2.s.plan = [dX];
  const X = rd(59, -180_000);
  const pX = syncWeekMemo(X, t2.write);
  await flush();
  const pB = syncWeekMemo(B, t2.write);
  const pA = syncWeekMemo(A, t2.write);
  dX.resolve(true);
  assert.deepEqual(await Promise.all([pX, pB, pA]), ["written", "written", "stale"]);
  assert.deepEqual(t2.s.calls, [X, B]);
});

test("A 가 대기 중(write 전)일 때 B 가 오면 A 는 write 없이 stale", async () => {
  const { s, write } = store();
  const dX = deferred<boolean>();
  s.plan = [dX];
  const X = rd(60, -180_000), A = rd(61, -120_000), B = rd(62, -60_000);
  const pX = syncWeekMemo(X, write);
  await flush();
  const pA = syncWeekMemo(A, write); // X 뒤에서 대기
  await flush();
  const pB = syncWeekMemo(B, write);
  dX.resolve(true);
  assert.deepEqual(await Promise.all([pX, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(s.calls, [X, B], "A 는 write 0회");
});

test("상한: B 3회 실패 뒤 낡은 A 는 stale 이고 B 의 시도 횟수는 그대로", async () => {
  const { s, write } = store();
  s.plan = [false, false, false];
  const A = rd(61, -120_000), B = rd(62, -60_000);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(await syncWeekMemo(B, write), "failed", "B 는 여전히 상한");
  assert.equal(s.calls.length, 3);
});

test("stale 도 최신 쓰기를 기다림: B 성공·실패 각각 B 가 풀린 뒤에 settle", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    const dB = deferred<boolean>();
    s.plan = [dB];
    const A = rd(61, -120_000), B = rd(62, -60_000);
    const pB = syncWeekMemo(B, write);
    await flush();
    const a = track(syncWeekMemo(A, write));
    await flush();
    assert.equal(a.settled, false, `B(${ok}) 가 풀리기 전에는 settle 안 함`);
    dB.resolve(ok);
    assert.equal(await a.p, "stale");
    assert.equal(await pB, ok ? "written" : "failed");
    assert.deepEqual(s.calls, [B]);
  }
});

test("stale 은 더 새 쓰기가 끝날 때까지 기다리고, 기다림 뒤 들어온 새 쓰기와 상관없이 stale", async () => {
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    const dB = deferred<boolean>(), dD = deferred<boolean>();
    s.plan = [dB, dD];
    const A = rd(61, -120_000), B = rd(62, -60_000), D = rd(63, -30_000);
    const pB = syncWeekMemo(B, write);
    await flush();
    const pA = syncWeekMemo(A, write);
    dB.resolve(true);
    await ticks(gap);
    const pD = syncWeekMemo(D, write);
    assert.equal(await pA, "stale", `gap ${gap}`);
    dD.resolve(true);
    assert.deepEqual(await Promise.all([pB, pD]), ["written", "written"]);
    assert.ok(!s.calls.includes(A), "A 는 쓰지 않음");
    assert.deepEqual(s.last, D);
  }
});

test("awaitWeekMemoIdle: 지연 중엔 settle 안 하고 성공·실패 뒤 settle, 쓰기 없으면 즉시", async () => {
  const none = track(awaitWeekMemoIdle());
  await ticks(3);
  assert.equal(none.settled, true, "쓰기가 없으면 곧바로 settle");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    const dB = deferred<boolean>();
    s.plan = [dB];
    const pB = syncWeekMemo(rd(62, -60_000), write);
    await flush();
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false);
    dB.resolve(ok);
    await idle.p;
    assert.equal(idle.settled, true);
    assert.equal(await pB, ok ? "written" : "failed");
  }
});

test("awaitWeekMemoIdle 은 부른 때의 쓰기까지만 기다리고 뒤에 들어온 쓰기는 기다리지 않는다", async () => {
  const { s, write } = store();
  const dB = deferred<boolean>(), dC = deferred<boolean>();
  s.plan = [dB, dC];
  const pB = syncWeekMemo(rd(62, -60_000), write);
  await flush();
  const idle = track(awaitWeekMemoIdle());
  const pC = syncWeekMemo(rd(63, -30_000), write); // 부른 뒤에 들어온 쓰기
  dB.resolve(true);
  await idle.p;
  await flush();
  assert.equal(s.running, 1, "C 는 아직 진행 중인데 idle 은 끝남");
  dC.resolve(true);
  assert.deepEqual(await Promise.all([pB, pC]), ["written", "written"]);
});

test("일꾼은 다음 박자에 시작해 같은 박자에 들어온 값 중 가장 새 값만 쓴다", async () => {
  const { s, write } = store();
  const A = rd(61, -180_000), B = rd(62, -120_000), C = rd(63, -60_000);
  const out = await Promise.all([syncWeekMemo(A, write), syncWeekMemo(B, write), syncWeekMemo(C, write)]);
  assert.deepEqual(out, ["stale", "stale", "written"]);
  assert.deepEqual(s.calls, [C]);
});

test("skip=same (i) 새 B 생략 뒤 낡은 A 는 stale, 생략은 done 을 만들지 않음", async () => {
  const { s, write } = store();
  const A = rd(61, -120_000), B = rd(60, -60_000); // 저장된 메모 60% 가정
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(B, write), "written", "생략 뒤 같은 B(skip 없음)는 reused 가 아니라 write");
  assert.deepEqual(s.calls, [B]);
});

test("skip=same (ii) A 쓰기 진행 중 B(same) → B 도 쓰여 마지막 기록 B", async () => {
  const { s, write } = store();
  const dA = deferred<boolean>();
  s.plan = [dA];
  const A = rd(61, -120_000), B = rd(60, -60_000);
  const pA = syncWeekMemo(A, write);
  await flush();
  const pB = syncWeekMemo(B, write, { skip: "same" });
  dA.resolve(true); // A 가 나중에 성공해도 B 는 건너뛰지 않음(부른 때 판단)
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.last, B);
});

test("skip=same (iii) A 성공 뒤 B(same) 도 쓰여 최종 B", async () => {
  const { s, write } = store();
  const A = rd(61, -120_000), B = rd(60, -60_000);
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.last, B);
});

test("skip=same (iv) 복구 쓰기 실패 뒤 same 재호출은 다시 쓰고, 진행 중 same 은 합류", async () => {
  {
    const { s, write } = store();
    s.plan = [true, false];
    const A = rd(61, -120_000), B = rd(60, -60_000); // 메모 60% 가정
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false → 생략하지 않고 다시 씀");
    assert.deepEqual(s.calls, [A, B, B]);
    assert.deepEqual(s.last, B);
  }
  resetWeekMemoSyncForTest();
  {
    const { s, write } = store();
    const dB = deferred<boolean>();
    s.plan = [true, dB];
    const A = rd(61, -120_000), B = rd(60, -60_000);
    await syncWeekMemo(A, write);
    const p1 = syncWeekMemo(B, write);
    await flush();
    const p2 = syncWeekMemo(B, write, { skip: "same" }); // B 쓰기 진행 중(lastOk=null) → 생략 아니라 합류
    await flush();
    dB.resolve(true);
    assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
    assert.deepEqual(s.calls, [A, B], "합류: 추가 write 없음");
  }
});

test("skip=newer (v) lastIssued 가 있어도 write 0회 skipped, 엔진 값 C 그대로", async () => {
  const C = rd(80, -10_000);
  {
    const { s, write } = store();
    const A = rd(60, -120_000), B = rd(61, -60_000);
    assert.equal(await syncWeekMemo(A, write), "written");
    s.last = C; // 엔진이 더 새 값 C 를 기록
    assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
    assert.deepEqual(s.calls, [A]);
    assert.deepEqual(s.last, C);
  }
  resetWeekMemoSyncForTest();
  {
    const { s, write } = store(); // lastIssued 없음
    s.last = C;
    assert.equal(await syncWeekMemo(rd(61, -60_000), write, { skip: "newer" }), "skipped");
    assert.equal(s.calls.length, 0);
  }
  resetWeekMemoSyncForTest();
  {
    const { s, write } = store(); // lastOk=false
    s.plan = [false];
    await syncWeekMemo(rd(60, -120_000), write);
    s.last = C;
    assert.equal(await syncWeekMemo(rd(61, -60_000), write, { skip: "newer" }), "skipped");
    assert.equal(s.calls.length, 1);
    assert.deepEqual(s.last, C);
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패 → B → A 재요청은 쓰지 않음(역순도), 더 새 checkedAt 은 초기화", async () => {
  for (const [x, y] of [[61, 62], [62, 61]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    s.plan = [false, false, false, true];
    const X = rd(x, -60_000), Y = rd(y, -60_000); // 같은 checkedAt
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, write), "failed");
    assert.equal(await syncWeekMemo(Y, write), "written");
    assert.equal(await syncWeekMemo(X, write), "failed", "X 는 이 checkedAt 에서 더 시도하지 않음");
    assert.equal(s.calls.length, 4);
    assert.equal(await syncWeekMemo(rd(x, -50_000), write), "written", "더 새 checkedAt 은 초기화");
    assert.equal(s.calls.length, 5);
  }
});

test("같은 확인 시각 다른 값: 진행 중·성공 후·실패 후 × 두 순서 모두 나중 값 채택, 합류·재사용 없음", async () => {
  for (const [x, y] of [[61, 62], [62, 61]]) {
    const X = rd(x, -60_000), Y = rd(y, -60_000);
    // 진행 중
    resetWeekMemoSyncForTest();
    {
      const { s, write } = store();
      const dX = deferred<boolean>();
      s.plan = [dX];
      const pX = syncWeekMemo(X, write);
      await flush();
      const pY = syncWeekMemo(Y, write);
      dX.resolve(true);
      assert.deepEqual(await Promise.all([pX, pY]), ["written", "written"], "Y 는 X 에 합류하지 않고 따로 씀");
      assert.deepEqual(s.calls, [X, Y]);
      assert.deepEqual(s.last, Y);
    }
    // 성공 후
    resetWeekMemoSyncForTest();
    {
      const { s, write } = store();
      assert.equal(await syncWeekMemo(X, write), "written");
      assert.equal(await syncWeekMemo(Y, write), "written", "X 성공을 Y 로 재사용하지 않음");
      assert.deepEqual(s.last, Y);
      assert.equal(await syncWeekMemo(X, write), "written", "Y 를 쓴 뒤 다시 X 면 X 성공을 재사용하지 않음");
      assert.deepEqual(s.last, X);
    }
    // 실패 후(시도 횟수 공유 안 함)
    resetWeekMemoSyncForTest();
    {
      const { s, write } = store();
      s.plan = [false, false, false];
      for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, write), "failed");
      assert.equal(await syncWeekMemo(Y, write), "written", "X 의 3회 실패가 Y 의 횟수가 아님");
      assert.deepEqual(s.last, Y);
      assert.equal(s.calls.length, 4);
    }
  }
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C, C 시도 횟수 1부터", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    const dA = deferred<boolean>();
    s.plan = [dA, false, false, true];
    const A = rd(61, -180_000), B = rd(62, -120_000), C = rd(63, -60_000);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write);
    await flush();
    const pC = syncWeekMemo(C, write);
    dA.resolve(ok);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [ok ? "written" : "failed", "stale", "failed"]);
    assert.equal(await syncWeekMemo(C, write), "failed");
    assert.equal(await syncWeekMemo(C, write), "written", "C 의 세 번째 시도까지 허용 = B 취소가 세지 않음");
    assert.deepEqual(s.calls, [A, C, C, C], "B 는 write 0회");
    assert.deepEqual(s.last, C);
    assert.equal(await syncWeekMemo(A, write), "stale");
  }
});

// ---------------------------------------------------------------- 실제 writeWeekMemo(재조회·PATCH·POST·제한 시간) + 가짜 GitHub
test("writeWeekMemo: 쓰기 토큰 없음 → fetch 0회 failed", async () => {
  const g = fakeHub();
  assert.equal(await writeWeekMemo(rd(61, -60_000), {}, g.f), "failed");
  assert.equal(g.calls.length, 0);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed", async () => {
  const g = fakeHub();
  g.overrides.push({ method: "POST", status: 500 });
  assert.equal(await writeWeekMemo(rd(61, -60_000), ENV, g.f), "failed");
  assert.deepEqual(g.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(g.desc, undefined);
});

test("응답 없는 fetch 는 제한 시간 뒤 중단돼 failed, 대기 중이던 다음 쓰기와 POST 는 진행", async () => {
  // 재조회(GET)가 응답 없음
  {
    const g = fakeHub();
    g.overrides.push({ method: "GET", hang: true });
    const A = rd(61, -120_000), B = rd(62, -60_000);
    const t0 = Date.now();
    const pA = syncWeekMemo(A, realWrite(g, 30));
    await flush();
    const pB = syncWeekMemo(B, realWrite(g, 30)); // A 뒤에서 대기
    assert.equal(await pA, "failed");
    assert.equal(await pB, "written");
    assert.ok(Date.now() - t0 < 2000, "제한 시간 뒤 곧 끝남");
    assert.equal(g.aborted, 1, "signal 로 중단됨");
    assert.equal(count(g, "POST"), 1, "다음 쓰기는 PATCH 404 → POST 로 진행");
    assert.equal(g.desc, weekMemo(B));
    assert.ok(!g.writes.includes(weekMemo(A)));
  }
  resetWeekMemoSyncForTest();
  // PATCH 가 응답 없음
  {
    const g = fakeHub(weekMemo(rd(50, -600_000)));
    g.overrides.push({ method: "PATCH", hang: true });
    const A = rd(61, -120_000), B = rd(62, -60_000);
    assert.equal(await syncWeekMemo(A, realWrite(g, 30)), "failed");
    assert.equal(g.aborted, 1);
    assert.equal(await syncWeekMemo(B, realWrite(g, 30)), "written");
    assert.equal(g.desc, weekMemo(B));
  }
});

test("writeWeekMemo 재조회: 잘못된 메모·공백만·키 없음·타입 틀림·JSON 예외 → 쓰기 0 failed", async () => {
  const A = rd(61, -60_000);
  const bodies: [string, Override][] = [
    ["description 키 없음", { method: "GET", raw: JSON.stringify({ name: WEEKLY_MEMO_LABEL }) }],
    ["숫자", { method: "GET", raw: JSON.stringify({ description: 5 }) }],
    ["객체", { method: "GET", raw: JSON.stringify({ description: {} }) }],
    ["JSON 예외", { method: "GET", raw: "{\"description\": \"7일" }],
    ["본문이 배열", { method: "GET", raw: "[]" }],
  ];
  for (const [name, o] of bodies) {
    const g = fakeHub(weekMemo(rd(50, -600_000)));
    g.overrides.push(o);
    assert.equal(await writeWeekMemo(A, ENV, g.f), "failed", name);
    assert.equal(count(g, "PATCH") + count(g, "POST"), 0, name);
  }
  for (const bad of ["garbage", "   ", weekMemo(rd(50, -600_000)).slice(0, 20), "7일 61% · 초기화 bad · 확인 bad"]) {
    const g = fakeHub(bad);
    assert.equal(await writeWeekMemo(A, ENV, g.f), "failed", JSON.stringify(bad));
    assert.equal(count(g, "PATCH") + count(g, "POST"), 0);
    assert.equal(g.desc, bad, "그대로");
  }
});

test("writeWeekMemo 재조회: 404·빈 설명·null·지난 메모는 쓰기 1회", async () => {
  const A = rd(61, -60_000);
  const cases: [string, ReturnType<typeof fakeHub>][] = [
    ["404", fakeHub()],
    ["빈 설명", fakeHub("")],
    ["null 설명", (() => { const g = fakeHub(""); g.overrides.push({ method: "GET", raw: JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: null }) }); return g; })()],
    // 정상 형식이지만 초기화 시각이 지난 메모(확인 시각은 더 새도 무효)
    ["지난 메모", fakeHub(weekMemo({ pct: 90, resetsAt: new Date(BASE - 3600_000).toISOString(), checkedAt: new Date(BASE - 1000).toISOString() }))],
  ];
  for (const [name, g] of cases) {
    assert.equal(await writeWeekMemo(A, ENV, g.f), "written", name);
    assert.equal(g.writes.length, 1, name);
    assert.equal(g.desc, weekMemo(A), name);
  }
});

test("재조회 내용이 쓸 내용과 글자까지 같으면 안 쓰고, 값만 같고 시각이 다르면 시각을 새로 쓴다", async () => {
  const A = rd(61, -60_000);
  const g = fakeHub(weekMemo(A));
  assert.equal(await writeWeekMemo(A, ENV, g.f), "skipped", "같음(같은 시각·같은 값)");
  assert.equal(g.writes.length, 0);
  const A2 = rd(61, -30_000);
  assert.equal(await writeWeekMemo(A2, ENV, g.f), "written", "값만 같고 시각이 더 새로움");
  assert.equal(g.desc, weekMemo(A2));
  const A3 = rd(62, -30_000); // 같은 시각·다른 값은 '더 새것' 아님 → 씀
  assert.equal(await writeWeekMemo(A3, ENV, g.f), "written");
  assert.equal(g.desc, weekMemo(A3));
});

test("쓰기 직전 재조회에서 더 새 허브 값을 보면 skipped, done·쓰기 기록·시도 횟수 그대로", async () => {
  const g = fakeHub();
  const A = rd(60, -120_000), B = rd(61, -60_000), C = rd(80, -10_000);
  assert.equal(await syncWeekMemo(A, realWrite(g)), "written"); // lastIssued = A
  g.desc = weekMemo(C); // 엔진이 더 새 C
  for (let i = 0; i < 5; i++) assert.equal(await syncWeekMemo(B, realWrite(g)), "skipped", `${i + 1}번째도 skipped(reused·failed 아님)`);
  assert.equal(count(g, "GET"), 6, "매번 다시 읽음 = done 표시 안 됨");
  assert.equal(count(g, "PATCH") + count(g, "POST"), 2, "A 쓰기(PATCH 404 → POST)뿐");
  assert.equal(g.desc, weekMemo(C));
  const before = g.calls.length;
  assert.equal(await syncWeekMemo(rd(60, -5_000), realWrite(g), { skip: "same" }), "skipped", "쓰기 기록은 여전히 A(성공) → A 와 같은 값 same 은 생략");
  assert.equal(g.calls.length, before);
});

test("대기 중 엔진 갱신 → 재조회로 보존(skipped), 같은 값 다시 요청해도 쓰기 0", async () => {
  const g = fakeHub();
  const { s, write } = store();
  const dX = deferred<boolean>();
  s.plan = [dX];
  const X = rd(59, -180_000), B = rd(61, -60_000), C = rd(80, -10_000);
  const pX = syncWeekMemo(X, write);
  await flush();
  const pB = syncWeekMemo(B, realWrite(g)); // X 뒤에서 대기
  await flush();
  g.desc = weekMemo(C); // 기다리는 동안 엔진이 더 새 C
  dX.resolve(true);
  assert.equal(await pX, "written");
  assert.equal(await pB, "skipped");
  assert.equal(await syncWeekMemo(B, realWrite(g)), "skipped");
  assert.equal(count(g, "PATCH") + count(g, "POST"), 0);
  assert.equal(g.desc, weekMemo(C));
});

test("A 재조회 지연 중 더 새 B 가 same 으로 등록되면 A 는 PATCH 하지 않는다", async () => {
  const M = rd(60, -300_000);
  const g = fakeHub(weekMemo(M));
  const gate = deferred<void>();
  g.overrides.push({ method: "GET", gate: gate.promise });
  const A = rd(61, -120_000), B = rd(60, -60_000);
  const pA = syncWeekMemo(A, realWrite(g));
  await flush(); // A 가 재조회 중
  const pB = syncWeekMemo(B, realWrite(g), { skip: "same" });
  gate.resolve();
  assert.equal(await pA, "stale");
  assert.equal(await pB, "written");
  assert.ok(!g.writes.includes(weekMemo(A)), "낡은 A 쓰기 0회");
  assert.deepEqual(g.writes, [weekMemo(B)]);
  assert.equal(g.desc, weekMemo(B));
});

test("A 쓴 뒤 엔진 C(더 새 60%), A 보다 새롭고 C 보다 옛 B(60%) → PATCH·POST 0회, C 그대로", async () => {
  const g = fakeHub();
  const A = rd(61, -120_000), B = rd(60, -60_000), C = rd(60, -10_000);
  assert.equal(await syncWeekMemo(A, realWrite(g)), "written");
  g.desc = weekMemo(C);
  const writes = count(g, "PATCH") + count(g, "POST");
  assert.equal(await syncWeekMemo(B, realWrite(g)), "skipped");
  assert.equal(count(g, "PATCH") + count(g, "POST"), writes);
  assert.equal(g.desc, weekMemo(C));
});

test("실제 쓰기 전 실패(재조회 실패·토큰 없음)는 쓰기 기록을 바꾸지 않는다", async () => {
  const g = fakeHub();
  const A = rd(61, -120_000);
  assert.equal(await syncWeekMemo(A, realWrite(g)), "written");
  g.overrides.push({ method: "GET", status: 500 });
  assert.equal(await syncWeekMemo(rd(62, -90_000), realWrite(g)), "failed", "재조회 실패");
  let before = g.calls.length;
  assert.equal(await syncWeekMemo(rd(61, -60_000), realWrite(g), { skip: "same" }), "skipped", "기록은 여전히 A 성공");
  assert.equal(g.calls.length, before);
  assert.equal(await syncWeekMemo(rd(63, -30_000), realWrite(g, 2000, {})), "failed", "토큰 없음");
  before = g.calls.length;
  assert.equal(await syncWeekMemo(rd(61, -10_000), realWrite(g), { skip: "same" }), "skipped");
  assert.equal(g.calls.length, before);
  assert.equal(g.desc, weekMemo(A));
});

test("앞 작업이 재조회 중일 때 같은 값이 오면 붙어서 같은 결과, 쓰기 1회", async () => {
  const g = fakeHub();
  const gate = deferred<void>();
  g.overrides.push({ method: "GET", gate: gate.promise });
  const A = rd(61, -60_000);
  const p1 = syncWeekMemo(A, realWrite(g));
  await flush();
  const p2 = syncWeekMemo(A, realWrite(g));
  gate.resolve();
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.equal(count(g, "GET"), 1);
  assert.equal(g.writes.length, 1);
});

test("세 호출(A·B·A 다시)을 네 때(예약·진행·성공 뒤·실패 뒤)와 모든 순서·박자 0~2로 돌려도 마지막 값이 남고 같은 값 연속 쓰기 없음", async () => {
  const phases = ["queued", "running", "afterOk", "afterFail"] as const;
  const orders = [["A", "B", "A"], ["A", "A", "B"], ["B", "A", "A"]] as const;
  for (const phase of phases) {
    for (const order of orders) {
      for (const gap of [0, 1, 2]) {
        const label = `${phase} ${order.join("")} gap${gap}`;
        resetWeekMemoSyncForTest();
        const g = fakeHub();
        const vals = { A: rd(61, -60_000), B: rd(62, -60_000) }; // 같은 확인 시각(동시 조회 결과가 다를 수 있음)
        const gate = deferred<void>();
        if (phase === "running") g.overrides.push({ method: "GET", gate: gate.promise });
        if (phase === "afterFail") g.overrides.push({ method: "POST", status: 500 });
        const ps: Promise<unknown>[] = [syncWeekMemo(vals[order[0]], realWrite(g))];
        if (phase === "running") await flush();
        if (phase === "afterOk" || phase === "afterFail") await ps[0];
        for (const name of order.slice(1)) {
          await ticks(gap);
          ps.push(syncWeekMemo(vals[name], realWrite(g)));
        }
        gate.resolve();
        await Promise.all(ps);
        await awaitWeekMemoIdle();
        assert.equal(g.desc, weekMemo(vals[order[order.length - 1]]), `${label}: 마지막에 부른 값이 남음`);
        for (let i = 1; i < g.writes.length; i++) assert.notEqual(g.writes[i], g.writes[i - 1], `${label}: 같은 내용 연속 쓰기 없음`);
        assert.ok(g.writes.filter((w) => w === weekMemo(vals.B)).length <= 1, `${label}: B 쓰기 최대 1`);
      }
    }
  }
});

test("취소로 끝났지만 목록에서 아직 안 지워진 한 박자에 같은 값이 와도 취소된 예약에 합류하지 않는다(박자 0·1·2)", async () => {
  for (const gap of [0, 1, 2]) {
    // (1) 칸에서 밀려난 예약: X 실행 중 A·B·A(같은 시각) → 마지막 A 만 씀
    for (const withNewer of [false, true]) {
      resetWeekMemoSyncForTest();
      const { s, write } = store();
      const dX = deferred<boolean>();
      s.plan = [dX];
      const X = rd(59, -180_000), A = rd(61, -60_000), B = rd(62, -60_000), C = rd(63, -30_000);
      const pX = syncWeekMemo(X, write);
      await flush();
      const p1 = syncWeekMemo(A, write);
      await ticks(gap);
      const p2 = syncWeekMemo(B, write);
      await ticks(gap);
      const p3 = syncWeekMemo(A, write);
      const pC = withNewer ? syncWeekMemo(C, write) : null;
      dX.resolve(true);
      const out = await Promise.all([pX, p1, p2, p3]);
      if (withNewer) {
        assert.deepEqual(out, ["written", "stale", "stale", "stale"], `gap ${gap}: A·B·A 셋 다 stale`);
        assert.equal(await pC, "written");
        assert.deepEqual(s.calls, [X, C], "A·B 쓰기 0회");
      } else {
        assert.deepEqual(out, ["written", "stale", "stale", "written"], `gap ${gap}: 다시 온 A 는 새 예약으로 씀`);
        assert.deepEqual(s.calls, [X, A]);
      }
    }
    // (2) begin() 에서 취소된 쓰기: A 재조회 중 B 등록 → 재조회가 끝난 뒤 박자 gap 만에 A 다시
    resetWeekMemoSyncForTest();
    const g = fakeHub();
    const gate = deferred<void>();
    g.overrides.push({ method: "GET", gate: gate.promise });
    const A = rd(61, -60_000), B = rd(62, -60_000);
    const p1 = syncWeekMemo(A, realWrite(g));
    await flush();
    const p2 = syncWeekMemo(B, realWrite(g));
    gate.resolve();
    await ticks(gap);
    const p3 = syncWeekMemo(A, realWrite(g));
    const [, o2, o3] = await Promise.all([p1, p2, p3]);
    assert.equal(o3, "written", `gap ${gap}: 다시 온 A 는 취소된 쓰기의 stale 을 받지 않음`);
    assert.equal(o2, "stale");
    assert.equal(g.desc, weekMemo(A));
    assert.deepEqual(g.writes, [weekMemo(A)], "A 실제 쓰기 1회, B 0회");
  }
});

test("확인 시각 경계: 날짜로 못 읽는 값·아주 먼 미래(최대 날짜)는 등록하지 않고, 소수 정밀도 차이는 같은 메모로 한 번만 쓴다", async () => {
  const { s, write } = store();
  for (const checkedAt of ["", "not-a-date", "+275760-09-13T00:00:00.000Z", new Date(Date.now() + 10 * 60_000).toISOString()]) {
    assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt }, write), "stale", JSON.stringify(checkedAt));
  }
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(rd(61, -60_000), write), "written", "이상한 시각이 최신 시각을 차지하지 않음");
  // 0.1 + 0.2 처럼 소수 오차만 다른 값: 메모 글자는 같으므로 실제 쓰기는 한 번
  resetWeekMemoSyncForTest();
  const g = fakeHub();
  const a = rd(0.1 + 0.2, -60_000), b = rd(0.3, -60_000);
  assert.equal(await syncWeekMemo(a, realWrite(g)), "written");
  assert.equal(await syncWeekMemo(b, realWrite(g)), "skipped", "글자까지 같은 메모 → 다시 쓰지 않음");
  assert.equal(g.writes.length, 1);
});

test("패치노트 첫 항목은 2.104.5 보다 큰 2.104.6 이고 주간 잠금 메모 재시도를 설명한다", () => {
  const [major, minor, patch] = PATCH_NOTES[0].version.split(".").map(Number);
  assert.equal(PATCH_NOTES[0].version, "2.104.6");
  assert.ok(major === 2 && minor === 104 && patch > 5);
  assert.equal(PATCH_NOTES[1].version, "2.104.5");
  const text = PATCH_NOTES[0].title + PATCH_NOTES[0].items.join(" ");
  assert.match(text, /주간 잠금/);
  assert.match(text, /다시 써요/);
  assert.match(text, /3번/);
  assert.match(text, /덮어쓰지 않아요/);
});

test("쓰기 직전 재조회가 시간 초과(응답 없음)면 failed, 더 새 허브 값 C 는 PATCH·POST 0회로 그대로", async () => {
  const C = weekMemo(rd(80, -10_000)); // 실시간 값보다 확인 시각이 늦은 엔진 값
  const g = fakeHub(C);
  g.overrides.push({ method: "GET", hang: true });
  const t0 = Date.now();
  assert.equal(await syncWeekMemo(rd(60, -60_000), realWrite(g, 30)), "failed");
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(g.aborted, 1, "signal 로 중단됨");
  assert.equal(count(g, "PATCH") + count(g, "POST"), 0);
  assert.equal(g.desc, C);
});
