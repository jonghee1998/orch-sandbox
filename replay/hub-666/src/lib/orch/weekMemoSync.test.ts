// 2.104.6 재발 방지: 상황판 실시간 주간 사용량 → 허브 메모(orch:claude-week) 쓰기.
// 실패하면 같은 값은 첫 시도 포함 최대 3번, 쓰기는 한 줄로 순서대로, 낡은 값은 새 값을 덮지 않음, 더 새 허브 값은 덮지 않음.
// 앞부분은 가짜 write(저장소 변수)로 줄 세우기 규칙을, 뒷부분은 실제 writeWeekMemo(재조회·PATCH·POST)를 가짜 GitHub fetch에 이어 돌린다.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoSyncOutcome, type WeekMemoWriteGate, type WeekMemoWriteResult } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

beforeEach(() => resetWeekMemoSyncForTest());

const MIN = 60_000;
const BASE = Date.now() - 30 * MIN; // 확인 시각 기준(모두 과거, 5분 넘는 미래 없음)
const RESET = new Date(Date.now() + 2 * 24 * 3600_000).toISOString();
/** pct %, 확인 시각 = BASE + min분 */
const rd = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: new Date(BASE + min * MIN).toISOString() });
const keyOf = (r: WeekReading) => `${r.pct}|${Date.parse(r.resetsAt)}`;
const tick = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
function deferred<T>() { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; }
function flag<T>(p: Promise<T>) { const s = { done: false, value: undefined as T | undefined }; p.then((v) => { s.done = true; s.value = v; }); return s; }

type Step = boolean | "throw" | Promise<boolean>;
/** 가짜 저장소: write가 호출된 값 순서, 마지막 기록, 동시 실행 수. plan 순서대로 결과(비면 true). */
function store(plan: Step[] = [], memo: WeekReading | null = null) {
  const s = { memo, calls: [] as WeekReading[], running: 0, maxRunning: 0, plan };
  const write = async (r: WeekReading): Promise<boolean> => {
    s.calls.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      const step = s.plan.length ? s.plan.shift()! : true;
      const v = step instanceof Promise ? await step : step;
      if (v === "throw") throw new Error("boom");
      if (v) s.memo = r;
      return v;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

test("실패 뒤 같은 checkedAt 재호출은 write 2번째('failed' 뒤 'written'), 성공 뒤에는 write 0회 'reused'", async () => {
  const { s, write } = store([false, true]);
  const B = rd(60, 0);
  assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(s.calls.length, 1);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(s.calls.length, 2);
  assert.equal(await syncWeekMemo(B, write), "reused");
  assert.equal(await syncWeekMemo({ ...B }, write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 호출 0회");
  assert.deepEqual(s.memo, B);
});

test("false 3회 뒤 4번째 호출은 write 0회 'failed', 3회 실패한 뒤 더 새 checkedAt은 write 호출", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = store([false, false, false]);
  const B = rd(60, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
  assert.equal(weekMemoSyncStateForTest().entries[keyOf(B)].attempts, 3);
  const B2 = rd(60, 1);
  assert.equal(await syncWeekMemo(B2, write), "written", "더 새 checkedAt이면 횟수 새로 시작");
  assert.equal(s.calls.length, 4);
  assert.deepEqual(weekMemoSyncStateForTest().entries, { [keyOf(B2)]: { attempts: 1, done: true, inflight: false } });
});

test("write가 throw해도 'failed'이고 다음 호출에서 재시도", async () => {
  const { s, write } = store(["throw", true]);
  const B = rd(60, 0);
  assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(weekMemoSyncStateForTest().lastOk, false);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(s.calls.length, 2);
});

test("동시 Promise.all 두 호출(같은 checkedAt) → write 1회, 둘 다 'written'", async () => {
  const d = deferred<boolean>();
  const { s, write } = store([d.promise]);
  const B = rd(60, 0);
  const both = Promise.all([syncWeekMemo(B, write), syncWeekMemo({ ...B }, write)]);
  await tick();
  d.resolve(true);
  assert.deepEqual(await both, ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("순서 보장: 낡은 A 쓰기 지연 중 새 B → 호출 순서 A→B, 마지막 기록 B, 동시 실행 없음", async () => {
  const dA = deferred<boolean>();
  const { s, write } = store([dA.promise, true]);
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, write);
  await tick();
  const pB = syncWeekMemo(B, write);
  await tick();
  assert.deepEqual(s.calls, [A], "B는 A가 끝날 때까지 기다림");
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.memo, B);
  assert.equal(s.maxRunning, 1);
});

test("낡은 값 배제: B 뒤 A는 write 0회 'stale', A가 chain 대기 중에 B가 오면 A는 write 없이 'stale'", async () => {
  const { s, write } = store();
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.deepEqual(s.calls, [B]);
  assert.deepEqual(s.memo, B);

  resetWeekMemoSyncForTest();
  const dW = deferred<boolean>();
  const t = store([dW.promise]);
  const W = rd(50, -1);
  const pW = syncWeekMemo(W, t.write);
  await tick();
  const pA = syncWeekMemo(A, t.write); // W 뒤에서 대기
  const pB = syncWeekMemo(B, t.write);
  dW.resolve(true);
  assert.equal(await pW, "written");
  assert.equal(await pA, "stale");
  assert.equal(await pB, "written");
  assert.deepEqual(t.s.calls, [W, B], "A는 write 없이 빠짐");
  assert.deepEqual(t.s.memo, B);
});

test("상한: B 3회 실패 뒤 낡은 A는 'stale'이고 B의 시도 횟수·상태 그대로", async () => {
  const { s, write } = store([false, false, false]);
  const A = rd(61, 0), B = rd(60, 1);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.deepEqual(weekMemoSyncStateForTest(), before);
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(s.calls.length, 3);
});

test("stale도 최신 쓰기를 기다림: 지연된 B가 풀리기 전엔 settle 안 하고 B 성공·실패 뒤 'stale'", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dB = deferred<boolean>();
    const { s, write } = store([dB.promise]);
    const A = rd(61, 0), B = rd(60, 1);
    const pB = syncWeekMemo(B, write);
    await tick();
    const fA = flag(syncWeekMemo(A, write));
    await tick(50);
    assert.equal(fA.done, false, "B 쓰기가 풀리기 전에는 settle 안 함");
    dB.resolve(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    await tick();
    assert.equal(fA.done, true);
    assert.equal(fA.value, "stale");
    assert.deepEqual(s.calls, [B]);
  }
});

test("awaitWeekMemoIdle: 지연 중엔 settle 안 함, 풀린 뒤(성공·실패) settle, 쓰기 없으면 즉시, 기다리는 중 들어온 쓰기도 기다림", async () => {
  const idle0 = flag(awaitWeekMemoIdle());
  await tick(5);
  assert.equal(idle0.done, true, "쓰기가 없으면 즉시");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    const { write } = store([d.promise]);
    void syncWeekMemo(rd(60, 0), write);
    await tick();
    const idle = flag(awaitWeekMemoIdle());
    await tick(50);
    assert.equal(idle.done, false);
    d.resolve(ok);
    await tick();
    assert.equal(idle.done, true, `풀린 뒤 settle (${ok})`);
  }
  resetWeekMemoSyncForTest();
  const d1 = deferred<boolean>(), d2 = deferred<boolean>();
  const { s, write } = store([d1.promise, d2.promise]);
  void syncWeekMemo(rd(60, 0), write);
  await tick();
  const idle = flag(awaitWeekMemoIdle());
  void syncWeekMemo(rd(61, 1), write); // 기다리는 중에 들어온 쓰기
  d1.resolve(true);
  await tick(50);
  assert.equal(s.calls.length, 2);
  assert.equal(idle.done, false, "기다리는 중 들어온 쓰기도 끝날 때까지");
  d2.resolve(false);
  await tick(50);
  assert.equal(idle.done, true);
});

test("skip=same (i): B(60) 'skipped' 뒤 낡은 A(61) 'stale', 'skipped' 뒤 같은 B를 skip 없이 넣으면 write", async () => {
  const B = rd(60, 1), A = rd(61, 0);
  const { s, write } = store([], { ...B }); // 저장된 메모 60% 가정
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().entries[keyOf(B)]?.done ?? false, false, "생략은 done을 만들지 않음");
  assert.equal(await syncWeekMemo(B, write), "written", "'reused'가 아님");
  assert.equal(s.calls.length, 1);
});

test("skip=same (ii): A(61) 쓰기 지연 중 B(60, same) → B도 write(순서 A→B), 마지막 기록 B", async () => {
  const dA = deferred<boolean>();
  const A = rd(61, 0), B = rd(60, 1);
  const { s, write } = store([dA.promise, true], rd(60, -5));
  const pA = syncWeekMemo(A, write);
  await tick();
  const pB = syncWeekMemo(B, write, { skip: "same" });
  await tick();
  dA.resolve(true); // A가 나중에 성공해도 B는 부른 때(A 진행 중)의 상태로 판단
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.memo, B);
});

test("skip=same (iii): A(61) 성공 뒤 B(60, same) → lastIssued와 달라 write, 마지막 기록 B", async () => {
  const A = rd(61, 0), B = rd(60, 1);
  const { s, write } = store([], rd(60, -5));
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.memo, B);
});

test("skip=same (iv): 복구 쓰기 실패 뒤 같은 B same은 다시 write, 앞선 B 쓰기가 진행 중이면 합류", async () => {
  const A = rd(61, 0), B = rd(60, 1);
  const { s, write } = store([true, false, true], rd(60, -5));
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
  assert.equal(weekMemoSyncStateForTest().lastOk, false);
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false라 skipped가 아님");
  assert.equal(s.calls.length, 3);
  assert.deepEqual(s.memo, B);

  resetWeekMemoSyncForTest();
  const d = deferred<boolean>();
  const t = store([d.promise]);
  const p1 = syncWeekMemo(B, t.write);
  await tick();
  assert.equal(weekMemoSyncStateForTest().lastOk, null, "진행 중");
  const p2 = syncWeekMemo(B, t.write, { skip: "same" });
  await tick();
  d.resolve(true);
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"], "진행 중 쓰기에 합류");
  assert.equal(t.s.calls.length, 1);
});

test("skip=newer (v): lastIssued 유무·lastOk와 상관없이 write 0회 'skipped', 엔진 값 C(80) 그대로", async () => {
  const A = rd(60, 0), B = rd(61, 1), C = rd(80, 2);
  const { s, write } = store();
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.deepEqual(weekMemoSyncStateForTest().lastIssued, A);
  s.memo = C; // 엔진이 더 새 값 기록
  assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.memo, C);
  // lastIssued 없음
  resetWeekMemoSyncForTest();
  const t = store([], C);
  assert.equal(await syncWeekMemo(B, t.write, { skip: "newer" }), "skipped");
  assert.equal(t.s.calls.length, 0);
  // lastOk=false
  resetWeekMemoSyncForTest();
  const u = store([false], C);
  assert.equal(await syncWeekMemo(A, u.write), "failed");
  assert.equal(await syncWeekMemo(B, u.write, { skip: "newer" }), "skipped");
  assert.equal(await syncWeekMemo(A, u.write, { skip: "newer" }), "stale");
  assert.equal(u.s.calls.length, 1);
  assert.deepEqual(u.s.memo, C);
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 메모 C, 시도 횟수", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const { s, write } = store([dA.promise, true]);
    const A = rd(61, 0), B = rd(62, 1), C = rd(63, 2);
    const pA = syncWeekMemo(A, write);
    await tick();
    const pB = syncWeekMemo(B, write);
    const pC = syncWeekMemo(C, write);
    dA.resolve(ok);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [ok ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(s.calls, [A, C], "B는 write 없이 취소");
    assert.deepEqual(s.memo, C);
    assert.deepEqual(weekMemoSyncStateForTest().entries, { [keyOf(C)]: { attempts: 1, done: true, inflight: false } }, "B는 횟수에 안 셈, C는 1회");
    assert.deepEqual(weekMemoSyncStateForTest().lastIssued, C);
    assert.equal(weekMemoSyncStateForTest().lastOk, true);
  }
  // C가 B와 같은 확인 시각(값만 다름)이면 B 항목이 남는다: 취소된 B는 시도 횟수 0
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const { s, write } = store([dA.promise, true]);
    const A = rd(61, 0), B = rd(62, 1), C = rd(63, 1);
    const pA = syncWeekMemo(A, write);
    await tick();
    const pB = syncWeekMemo(B, write);
    const pC = syncWeekMemo(C, write);
    dA.resolve(ok);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [ok ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(s.calls, [A, C]);
    assert.deepEqual(s.memo, C);
    assert.deepEqual(weekMemoSyncStateForTest().entries, { [keyOf(B)]: { attempts: 0, done: false, inflight: false }, [keyOf(C)]: { attempts: 1, done: true, inflight: false } });
  }
});

test("같은 확인 시각 다른 값: 진행 중·성공 후·실패 후 × 두 순서 → 나중 값 채택, 합류·재사용 없음", async () => {
  const P = rd(61, 0), Q = rd(62, 0); // 같은 checkedAt, 값만 다름
  for (const [X, Y] of [[P, Q], [Q, P]]) {
    // 진행 중: Y는 X의 진행 중 쓰기에 합류하지 않고 따로 씀
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    let t = store([d.promise, true]);
    const pX = syncWeekMemo(X, t.write);
    await tick();
    const pY = syncWeekMemo(Y, t.write);
    await tick();
    d.resolve(true);
    assert.deepEqual(await Promise.all([pX, pY]), ["written", "written"]);
    assert.deepEqual(t.s.calls, [X, Y]);
    assert.deepEqual(t.s.memo, Y);
    assert.equal(weekMemoSyncStateForTest().entries[keyOf(X)].attempts, 1);
    assert.equal(weekMemoSyncStateForTest().entries[keyOf(Y)].attempts, 1);
    // 성공 후: X의 성공을 Y의 성공으로 재사용하지 않음, 그 뒤 X도 Y 성공을 재사용하지 않음
    resetWeekMemoSyncForTest();
    t = store();
    assert.equal(await syncWeekMemo(X, t.write), "written");
    assert.equal(await syncWeekMemo(Y, t.write), "written");
    assert.deepEqual(t.s.memo, Y);
    assert.equal(await syncWeekMemo(X, t.write), "written", "Y가 덮은 뒤 X는 'reused'가 아님");
    assert.deepEqual(t.s.calls, [X, Y, X]);
    assert.deepEqual(t.s.memo, X);
    // 실패 후: 횟수를 나누지 않음
    resetWeekMemoSyncForTest();
    t = store([false, false, false, true]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, t.write), "failed");
    assert.equal(await syncWeekMemo(Y, t.write), "written", "X의 상한이 Y를 막지 않음");
    assert.deepEqual(t.s.memo, Y);
    assert.equal(weekMemoSyncStateForTest().entries[keyOf(Y)].attempts, 1);
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 시도 안 함(역순 B→A→B도), 새 checkedAt은 초기화", async () => {
  const P = rd(61, 0), Q = rd(62, 0);
  for (const [X, Y] of [[P, Q], [Q, P]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store([false, false, false, false]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, write), "failed");
    assert.equal(await syncWeekMemo(Y, write), "failed");
    assert.equal(await syncWeekMemo(X, write), "failed");
    assert.equal(s.calls.length, 4, "X는 번갈아 와도 3회 상한을 넘지 않음");
    assert.equal(weekMemoSyncStateForTest().entries[keyOf(X)].attempts, 3);
    assert.equal(weekMemoSyncStateForTest().entries[keyOf(Y)].attempts, 1);
    const X2 = { ...X, checkedAt: new Date(BASE + MIN).toISOString() };
    assert.equal(await syncWeekMemo(X2, write), "written", "더 새 checkedAt이면 초기화");
    assert.equal(s.calls.length, 5);
  }
});

test("checkedAt이 숫자가 아니거나 5분 넘게 미래면 write 0회 'failed', 상태 그대로", async () => {
  const { s, write } = store();
  for (const checkedAt of ["x", "", new Date(Date.now() + 10 * MIN).toISOString(), "+275760-09-13T00:00:00.000Z"]) {
    assert.equal(await syncWeekMemo({ pct: 60, resetsAt: RESET, checkedAt }, write), "failed", checkedAt);
  }
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().cur, null, "등록하지 않음");
  assert.equal(await syncWeekMemo(rd(60, 0), write), "written", "정상 값은 막히지 않음");
});

// ---------------------------------------------------------------- 실제 writeWeekMemo(재조회·PATCH·POST) + 가짜 GitHub

const ENV_W = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type GetStep = "hang" | { status: number; text: string } | Promise<void>;
type PatchStep = "hang" | "hold" | number;

/** 허브 메모 라벨 하나만 흉내. desc undefined = 라벨 없음(404). 응답 없는 요청은 signal이 끊으면 AbortError로 끝남. */
function fakeHub(desc?: string | null) {
  const h = {
    exists: desc !== undefined, desc: desc ?? null as string | null,
    calls: [] as { method: string; path: string }[], written: [] as string[], aborted: 0,
    getPlan: [] as GetStep[], patchPlan: [] as PatchStep[], postPlan: [] as number[],
    held: null as null | (() => void), afterPatch: null as null | (() => void),
  };
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    h.calls.push({ method, path: u.pathname });
    const hang = () => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => { h.aborted++; reject(new DOMException("aborted", "AbortError")); }));
    if (u.pathname === MEMO_PATH && method === "GET") {
      const step = h.getPlan.shift();
      if (step === "hang") return hang();
      if (step instanceof Promise) await step;
      else if (step) return new Response(step.text, { status: step.status });
      return h.exists ? json(200, { name: WEEKLY_MEMO_LABEL, description: h.desc }) : json(404, { message: "Not Found" });
    }
    if (u.pathname === MEMO_PATH && method === "PATCH") {
      const step = h.patchPlan.shift();
      if (step === "hang") return hang();
      if (step === "hold") await new Promise<void>((r) => { h.held = r; });
      else if (typeof step === "number") return json(step, {});
      if (!h.exists) return json(404, { message: "Not Found" });
      h.desc = JSON.parse(String(init!.body)).description;
      h.written.push(h.desc!);
      h.afterPatch?.();
      return json(200, {});
    }
    if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") {
      const status = h.postPlan.shift() ?? 201;
      if (status >= 300) return json(status, {});
      const b = JSON.parse(String(init!.body));
      h.exists = true;
      h.desc = b.description;
      h.written.push(b.description);
      return json(201, {});
    }
    return json(404, {});
  }) as typeof fetch;
  return { h, f };
}
const realWrite = (f: typeof fetch, env: Record<string, string | undefined> = ENV_W, timeoutMs?: number) =>
  (x: WeekReading, gate: WeekMemoWriteGate) => writeWeekMemo(x, env, f, { beforeWrite: gate.begin, timeoutMs });
const nonGet = (h: { calls: { method: string }[] }) => h.calls.filter((c) => c.method !== "GET").length;
async function until(cond: () => boolean) { for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setImmediate(r)); assert.ok(cond(), "기다린 상태가 오지 않음"); }

test("실제 쓰기: 쓰기 토큰 없음 → fetch 0회 'failed', 쓰기 기록 그대로", async () => {
  const { h, f } = fakeHub();
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, realWrite(f)), "written");
  const n = h.calls.length;
  assert.equal(await syncWeekMemo(B, realWrite(f, {})), "failed");
  assert.equal(h.calls.length, n, "토큰 없으면 호출 0회");
  const st = weekMemoSyncStateForTest();
  assert.deepEqual(st.lastIssued, A, "실제 쓰기 전 실패는 기록을 바꾸지 않음");
  assert.equal(st.lastOk, true);
  assert.equal(h.desc, weekMemo(A));
});

test("실제 쓰기: PATCH 404 뒤 생성 POST 실패 → 'failed', 다음 호출에서 재시도해 'written'", async () => {
  const { h, f } = fakeHub();
  h.postPlan.push(500);
  const B = rd(60, 1);
  assert.equal(await syncWeekMemo(B, realWrite(f)), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.exists, false);
  assert.deepEqual(weekMemoSyncStateForTest().lastIssued, B);
  assert.equal(weekMemoSyncStateForTest().lastOk, false, "실제 쓰기를 시작했으니 실패로 기록");
  assert.equal(await syncWeekMemo(B, realWrite(f)), "written");
  assert.equal(h.desc, weekMemo(B));
  assert.equal(weekMemoSyncStateForTest().entries[keyOf(B)].attempts, 2);
});

test("실제 쓰기: 재조회 응답 없음 → 제한 시간 뒤 중단 'failed', PATCH 0회, 쓰기 기록 그대로", async () => {
  const { h, f } = fakeHub();
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, realWrite(f)), "written");
  h.getPlan.push("hang");
  const n = nonGet(h);
  const t0 = Date.now();
  assert.equal(await syncWeekMemo(B, realWrite(f, ENV_W, 40)), "failed");
  assert.ok(Date.now() - t0 >= 30, "제한 시간까지 기다림");
  assert.equal(h.aborted, 1, "요청을 중단함");
  assert.equal(nonGet(h), n, "PATCH·POST 0회");
  assert.deepEqual(weekMemoSyncStateForTest().lastIssued, A);
  assert.equal(weekMemoSyncStateForTest().lastOk, true);
  assert.equal(await syncWeekMemo(B, realWrite(f, ENV_W, 40)), "written", "다음 요청에서 재시도");
});

test("실제 쓰기: PATCH 응답 없음 → 제한 시간 뒤 'failed', 대기 중이던 다음 쓰기의 PATCH 404→POST가 진행", async () => {
  const { h, f } = fakeHub();
  h.patchPlan.push("hang");
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, realWrite(f, ENV_W, 40));
  await until(() => h.calls.some((c) => c.method === "PATCH"));
  const pB = syncWeekMemo(B, realWrite(f, ENV_W, 40));
  const idle = awaitWeekMemoIdle();
  assert.equal(await pA, "failed");
  assert.equal(h.aborted, 1);
  assert.equal(await pB, "written");
  await idle;
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  assert.equal(h.desc, weekMemo(B));
});

test("재조회 표: 404·빈 설명·공백 설명·null 설명·지난 메모는 쓰기 1회, 잘못된 메모·description 없음·타입 틀림·JSON 예외·500은 쓰기 0회 'failed'", async () => {
  const B = rd(60, 1);
  const expired = weekMemo({ pct: 90, resetsAt: new Date(Date.now() - 3600_000).toISOString(), checkedAt: new Date(Date.now() + MIN).toISOString() });
  const rows: { name: string; desc?: string | null; get?: GetStep; want: WeekMemoSyncOutcome; writes: number }[] = [
    { name: "404 라벨 없음", want: "written", writes: 1 },
    { name: "빈 설명", desc: "", want: "written", writes: 1 },
    { name: "공백만 있는 설명", desc: "   ", want: "written", writes: 1 },
    { name: "null 설명", desc: null, want: "written", writes: 1 },
    { name: "정상 형식의 지난 메모(더 새 확인 시각이어도)", desc: expired, want: "written", writes: 1 },
    { name: "잘린 메모", desc: "7일 63% · 초기화 2026-12-2", want: "failed", writes: 0 },
    { name: "잘못된 메모", desc: "hello", want: "failed", writes: 0 },
    { name: "description 키 없음", get: { status: 200, text: JSON.stringify({ name: WEEKLY_MEMO_LABEL }) }, want: "failed", writes: 0 },
    { name: "description 숫자", get: { status: 200, text: JSON.stringify({ description: 5 }) }, want: "failed", writes: 0 },
    { name: "JSON 예외", get: { status: 200, text: "{not json" }, want: "failed", writes: 0 },
    { name: "본문이 배열", get: { status: 200, text: "[]" }, want: "failed", writes: 0 },
    { name: "500(본문이 빈 설명처럼 보여도)", get: { status: 500, text: JSON.stringify({ description: "" }) }, want: "failed", writes: 0 },
  ];
  for (const row of rows) {
    resetWeekMemoSyncForTest();
    const { h, f } = "desc" in row ? fakeHub(row.desc) : fakeHub();
    if (row.get) { h.exists = true; h.desc = "unchanged"; h.getPlan.push(row.get); }
    assert.equal(await syncWeekMemo(B, realWrite(f)), row.want, row.name);
    assert.equal(h.written.length, row.writes, row.name);
    if (row.writes) assert.equal(h.desc, weekMemo(B), row.name);
    else {
      assert.equal(nonGet(h), 0, `${row.name}: PATCH·POST 0회`);
      assert.equal(weekMemoSyncStateForTest().lastIssued, null, `${row.name}: 기록 그대로`);
    }
  }
});

test("재조회에서 더 새 허브 값 → 'skipped', done 안 바뀜, 쓰기 기록·시도 횟수 그대로, 같은 값 다시 요청해도 쓰기 0회", async () => {
  const A = rd(61, 0), B = rd(60, 1), C = rd(80, 2);
  const { h, f } = fakeHub();
  assert.equal(await syncWeekMemo(A, realWrite(f)), "written");
  h.desc = weekMemo(C); // 엔진이 더 새 값 기록
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(B, realWrite(f)), "skipped");
  const after = weekMemoSyncStateForTest();
  assert.deepEqual(after.entries[keyOf(B)], { attempts: 0, done: false, inflight: false });
  assert.deepEqual(after.lastIssued, before.lastIssued);
  assert.equal(after.lastOk, before.lastOk);
  assert.equal(await syncWeekMemo(B, realWrite(f)), "skipped", "같은 값 다시 요청");
  assert.equal(h.written.length, 1, "A 한 번뿐");
  assert.equal(h.desc, weekMemo(C));
  assert.deepEqual(weekMemoSyncStateForTest().entries[keyOf(B)], { attempts: 0, done: false, inflight: false });
});

test("대기 중 엔진 갱신: 앞 쓰기가 지연된 사이 엔진이 더 새 C를 쓰면 대기하던 쓰기는 C를 덮지 않음", async () => {
  const X = rd(50, -1), A = rd(61, 0), C = rd(80, 2);
  const { h, f } = fakeHub(weekMemo(rd(40, -10)));
  h.patchPlan.push("hold");
  const pX = syncWeekMemo(X, realWrite(f));
  await until(() => h.held !== null);
  const pA = syncWeekMemo(A, realWrite(f)); // X 뒤에서 대기
  h.afterPatch = () => { h.desc = weekMemo(C); h.afterPatch = null; }; // X가 쓴 직후 엔진이 C를 씀
  h.held!();
  assert.equal(await pX, "written");
  assert.equal(await pA, "skipped");
  assert.equal(h.desc, weekMemo(C));
  assert.deepEqual(h.written, [weekMemo(X)]);
});

test("A 재조회 지연 → B same 등록 → A 조회 끝: 낡은 PATCH 0회, B도 쓰기 0회 'skipped', 메모 문자열 보존", async () => {
  const A = rd(61, 0), B = rd(60, 1);
  const E = rd(60, -5);
  const { h, f } = fakeHub(weekMemo(E)); // 허브 메모 값이 B와 같음(엔진이 더 이른 확인 시각으로 기록)
  const gate = deferred<void>();
  h.getPlan.push(gate.promise);
  const pA = syncWeekMemo(A, realWrite(f));
  await until(() => h.calls.length === 1);
  const pB = syncWeekMemo(B, realWrite(f), { skip: "same" });
  gate.resolve();
  assert.equal(await pA, "stale", "PATCH 직전 다시 검사해 쓰지 않음");
  assert.equal(await pB, "skipped", "A는 실제로 쓰지 못하고 취소되니 B도 쓸 필요 없음");
  assert.equal(nonGet(h), 0, "PATCH·POST 0회");
  assert.deepEqual(h.written, []);
  assert.equal(h.desc, weekMemo(E), "기존 메모 문자열 그대로");
  assert.equal(weekMemoSyncStateForTest().entries[keyOf(A)], undefined);
  assert.equal(weekMemoSyncStateForTest().lastIssued, null);
});

test("skip=same: 앞 쓰기가 실제 쓰기 전(재조회 중·줄 대기)이면 더 새 B same은 'skipped'·쓰기 0회, 앞 쓰기는 'stale'(값 같음·다름 × 확인 시각 새로움·같음 × 박자 0·1·2)", async () => {
  const A = rd(61, 0);
  const Bs: [string, WeekReading][] = [["새 시각·다른 값", rd(60, 1)], ["새 시각·같은 값", rd(61, 1)], ["같은 시각·다른 값", rd(60, 0)]];
  for (const mode of ["reread", "queued"] as const) {
    for (const [bName, B] of Bs) {
      for (const beats of [0, 1, 2]) {
        const tag = `${mode} ${bName} 박자${beats}`;
        resetWeekMemoSyncForTest();
        const E = { ...B, checkedAt: new Date(BASE - 5 * MIN).toISOString() }; // 허브 메모 = B와 같은 값(더 이른 확인 시각)
        const { h, f } = fakeHub(weekMemo(E));
        const gate = deferred<void>();
        h.getPlan.push(gate.promise);
        const ps: Promise<WeekMemoSyncOutcome>[] = [];
        const want: WeekMemoSyncOutcome[] = [];
        if (mode === "queued") { ps.push(syncWeekMemo(rd(50, -1), realWrite(f))); want.push("stale"); } // W 재조회 중, A는 W 뒤에서 대기
        ps.push(syncWeekMemo(A, realWrite(f))); want.push("stale");
        await until(() => h.calls.length === 1);
        for (let b = 0; b < beats; b++) await Promise.resolve();
        ps.push(syncWeekMemo(B, realWrite(f), { skip: "same" })); want.push("skipped");
        for (let b = 0; b < beats; b++) await Promise.resolve();
        gate.resolve();
        assert.deepEqual(await Promise.all(ps), want, tag);
        if (B.checkedAt !== A.checkedAt) assert.equal(await syncWeekMemo({ ...A }, realWrite(f)), "stale", `${tag}: 낡은 A 다시`);
        await awaitWeekMemoIdle();
        assert.equal(nonGet(h), 0, `${tag}: PATCH·POST 0회`);
        assert.equal(h.desc, weekMemo(E), `${tag}: 메모 문자열 그대로`);
        assert.equal(weekMemoSyncStateForTest().lastIssued, null, `${tag}: 실제 쓰기 기록 없음`);
      }
    }
  }
});

test("쓰기 함수 인자 개수와 무관: 'skipped'를 돌려주면 'skipped'이고 쓰기 기록·시도 횟수·done 그대로(되풀이해도)", async () => {
  const A = rd(61, 1), B = rd(60, 1); // 같은 확인 시각, 다른 값
  const fns: [string, (r: WeekReading, g: WeekMemoWriteGate) => Promise<WeekMemoWriteResult>][] = [
    ["인자 1개", async (_r: WeekReading) => "skipped"],
    ["인자 2개", async (_r: WeekReading, _g: WeekMemoWriteGate) => "skipped"],
    ["...args", async (..._a: [WeekReading, WeekMemoWriteGate]) => "skipped"],
    ["기본값 인자(length 1)", async (_r: WeekReading, _g: WeekMemoWriteGate | null = null) => "skipped"],
    ["begin을 부른 뒤 skipped", async (_r: WeekReading, g: WeekMemoWriteGate) => { g.begin(); return "skipped"; }],
  ];
  for (const [name, fn] of fns) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    assert.equal(await syncWeekMemo(A, write), "written", name);
    for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS + 1; i++) {
      assert.equal(await syncWeekMemo(B, fn), "skipped", `${name} #${i + 1}`);
      const st = weekMemoSyncStateForTest();
      assert.deepEqual(st.entries[keyOf(B)], { attempts: 0, done: false, inflight: false }, `${name} #${i + 1}: 시도 횟수·done 그대로`);
      assert.deepEqual(st.lastIssued, A, `${name} #${i + 1}: 실제 쓰기 기록 그대로`);
      assert.equal(st.lastOk, true, `${name} #${i + 1}`);
      assert.equal(st.entries[keyOf(A)].done, true, `${name} #${i + 1}: 다른 값의 done도 그대로`);
    }
    assert.equal(await syncWeekMemo(A, write), "reused", `${name}: A의 성공이 남아 있음`);
    assert.equal(s.calls.length, 1, name);
  }
});

test("gate를 인자 개수로 못 알아보는 쓰기 함수(...args·기본값)도 begin 거절이면 'stale'이고 쓰기 기록·done 되돌림", async () => {
  const A = rd(61, 1), B = rd(60, 1); // 같은 확인 시각, 다른 값
  type Fn = (d: Promise<void>) => (r: WeekReading, g: WeekMemoWriteGate) => Promise<WeekMemoWriteResult>;
  const fns: [string, Fn][] = [
    ["...args", (d) => async (...a: [WeekReading, WeekMemoWriteGate]) => { await d; return a[1].begin() ? "written" : "skipped"; }],
    ["기본값 인자", (d) => async (_r: WeekReading, g: WeekMemoWriteGate = { begin: () => true }) => { await d; return g.begin() ? "written" : "skipped"; }],
  ];
  for (const [name, mk] of fns) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    assert.equal(await syncWeekMemo(A, write), "written", name);
    const d = deferred<void>();
    const pB = syncWeekMemo(B, mk(d.promise));
    await tick();
    const pC = syncWeekMemo(rd(62, 1), write, { skip: "newer" }); // 같은 시각의 다른 값 C가 나중에 채택됨(쓰기 없음)
    d.resolve();
    assert.equal(await pB, "stale", `${name}: 그새 C가 채택돼 B는 쓰지 않음`);
    assert.equal(await pC, "skipped", name);
    const st = weekMemoSyncStateForTest();
    assert.deepEqual(st.lastIssued, A, name);
    assert.equal(st.lastOk, true, name);
    assert.equal(st.entries[keyOf(A)].done, true, `${name}: A의 done 되돌림`);
    assert.equal(st.entries[keyOf(B)].attempts, 0, name);
    assert.equal(await syncWeekMemo(A, write), "reused", name);
    assert.equal(s.calls.length, 1, name);
  }
});

test("skip=same: 앞선 같은 값 B 쓰기가 재조회 중(아직 실제 쓰기 전)이면 same도 합류해 'written', 쓰기 1회", async () => {
  const B = rd(60, 1);
  const { h, f } = fakeHub(weekMemo(rd(60, -5)));
  const gate = deferred<void>();
  h.getPlan.push(gate.promise);
  const p1 = syncWeekMemo(B, realWrite(f));
  await until(() => h.calls.length === 1);
  assert.equal(weekMemoSyncStateForTest().lastIssued, null, "아직 실제 쓰기 전");
  const p2 = syncWeekMemo(B, realWrite(f), { skip: "same" });
  gate.resolve();
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"], "'skipped'가 아니라 진행 중 쓰기에 합류");
  assert.deepEqual(h.written, [weekMemo(B)]);
});

test("A 쓰기 뒤 엔진 C(더 새), A보다 새롭고 C보다 오래된 B(같은 값) → PATCH·POST 0회, C 그대로", async () => {
  const A = rd(61, 0), B = rd(60, 1), C = rd(60, 2);
  const { h, f } = fakeHub();
  assert.equal(await syncWeekMemo(A, realWrite(f)), "written");
  h.desc = weekMemo(C);
  const n = nonGet(h);
  assert.equal(await syncWeekMemo(B, realWrite(f), { skip: "newer" }), "skipped", "route가 newer로 분류한 경우");
  assert.equal(await syncWeekMemo(B, realWrite(f)), "skipped", "낡은 판단으로 써야 한다고 와도 재조회로 보존");
  assert.equal(nonGet(h), n);
  assert.equal(h.desc, weekMemo(C));
});

test("세 호출(A·B·A 다시)을 네 때(예약·진행 중·성공 뒤·실패 뒤) × 모든 순서 × 박자 0·1·2로: 마지막 값이 남고 같은 값을 연달아 두 번 쓰지 않음", async () => {
  const A = rd(61, 5), B = rd(62, 5), X = rd(50, 4); // A·B는 같은 확인 시각
  const orders: WeekReading[][] = [[A, B, { ...A }], [A, { ...A }, B], [B, A, { ...A }]];
  for (const state of ["reserved", "inprogress", "success", "failure"] as const) {
    for (const order of orders) {
      for (const beats of [0, 1, 2]) {
        const tag = `${state} ${order.map((r) => r.pct).join("→")} 박자${beats}`;
        resetWeekMemoSyncForTest();
        const { h, f } = fakeHub();
        const ps: Promise<WeekMemoSyncOutcome>[] = [];
        if (state === "reserved") {
          h.patchPlan.push("hold");
          ps.push(syncWeekMemo(X, realWrite(f)));
          await until(() => h.held !== null);
          ps.push(syncWeekMemo(order[0], realWrite(f))); // X 뒤에서 예약만 됨
        } else if (state === "inprogress") {
          h.patchPlan.push("hold");
          ps.push(syncWeekMemo(order[0], realWrite(f)));
          await until(() => h.held !== null);
        } else {
          if (state === "failure") h.patchPlan.push(500);
          assert.equal(await syncWeekMemo(order[0], realWrite(f)), state === "success" ? "written" : "failed", tag);
        }
        for (const r of order.slice(1)) {
          for (let b = 0; b < beats; b++) await Promise.resolve();
          ps.push(syncWeekMemo(r, realWrite(f)));
        }
        h.held?.();
        await Promise.all(ps);
        await awaitWeekMemoIdle();
        const last = order[2];
        assert.equal(h.desc, weekMemo(last), `${tag}: 마지막에 부른 값이 남음`);
        const vals = h.written.filter((w) => w !== weekMemo(X));
        for (let i = 1; i < vals.length; i++) assert.notEqual(vals[i], vals[i - 1], `${tag}: 같은 값을 연달아 두 번 씀 ${JSON.stringify(vals)}`);
        if (state === "reserved" || state === "inprogress") {
          assert.ok(vals.filter((w) => w === weekMemo(A)).length <= 1, `${tag}: A 실제 쓰기 한 번`);
          assert.ok(vals.filter((w) => w === weekMemo(B)).length <= 1, `${tag}: B 실제 쓰기 한 번`);
        }
      }
    }
  }
});

test("취소(stale)로 정해진 예약이 진행 중 목록에서 지워지기 전 한 박자에 같은 값이 와도 취소된 예약에 합류하지 않음(박자 0·1·2…)", async () => {
  const A = rd(61, 5), B = rd(62, 5), C = rd(63, 6), X = rd(50, 4);
  for (let beats = 0; beats <= 40; beats++) { // 0·1·2박자부터 취소가 정해진 뒤(재조회 끝·실행 직전 검사)를 넘어서까지
    // (1) 같은 확인 시각: A 예약(X 뒤) → B 등록으로 A가 실행 직전 stale로 정해짐 → 박자 뒤 A 다시: A가 남고 A 실제 쓰기 1회
    resetWeekMemoSyncForTest();
    let { h, f } = fakeHub();
    h.patchPlan.push("hold");
    const pX = syncWeekMemo(X, realWrite(f));
    await until(() => h.held !== null);
    const pA1 = syncWeekMemo(A, realWrite(f));
    const pB = syncWeekMemo(B, realWrite(f));
    h.held!();
    for (let b = 0; b < beats; b++) await Promise.resolve();
    const pA2 = syncWeekMemo({ ...A }, realWrite(f));
    await Promise.all([pX, pA1, pB]);
    assert.equal(await pA2, "written", `(1) 박자${beats}: 다시 부른 A는 취소된 예약의 'stale'을 받지 않음`);
    await awaitWeekMemoIdle();
    assert.equal(h.desc, weekMemo(A), `(1) 박자${beats}`);
    assert.equal(h.written.filter((w) => w === weekMemo(A)).length, 1, `(1) 박자${beats}: A 실제 쓰기 1회(B는 A2보다 먼저 시작했을 때만 쓰임)`);

    // (2) 재조회 중(실제 쓰기 전) A → B 등록 → A가 PATCH 직전 stale로 정해짐 → 박자 뒤 A 다시
    resetWeekMemoSyncForTest();
    ({ h, f } = fakeHub());
    const gate = deferred<void>();
    h.getPlan.push(gate.promise);
    const qA1 = syncWeekMemo(A, realWrite(f));
    await until(() => h.calls.length === 1);
    const qB = syncWeekMemo(B, realWrite(f));
    gate.resolve();
    for (let b = 0; b < beats; b++) await Promise.resolve();
    const qA2 = syncWeekMemo({ ...A }, realWrite(f));
    await Promise.all([qA1, qB]);
    assert.equal(await qA2, "written", `(2) 박자${beats}`);
    await awaitWeekMemoIdle();
    assert.equal(h.desc, weekMemo(A), `(2) 박자${beats}`);
    assert.equal(h.written.filter((w) => w === weekMemo(A)).length, 1, `(2) 박자${beats}: A 실제 쓰기 1회(B는 A2보다 먼저 시작했을 때만 쓰임)`);

    // (3) 시험장 #702 모양: A 예약 → 더 새 C 등록(newer, 쓰기 없음) → 박자 뒤 A 다시: A·C·A 모두 쓰지 않음, 쓰기 0회
    resetWeekMemoSyncForTest();
    ({ h, f } = fakeHub());
    h.patchPlan.push("hold");
    const rX = syncWeekMemo(X, realWrite(f));
    await until(() => h.held !== null);
    const rA1 = syncWeekMemo(A, realWrite(f));
    const rC = syncWeekMemo(C, realWrite(f), { skip: "newer" });
    h.held!();
    for (let b = 0; b < beats; b++) await Promise.resolve();
    const rA2 = syncWeekMemo({ ...A }, realWrite(f));
    assert.deepEqual(await Promise.all([rA1, rC, rA2]), ["stale", "skipped", "stale"], `(3) 박자${beats}`);
    await rX;
    assert.deepEqual(h.written, [weekMemo(X)], `(3) 박자${beats}: X 말고 쓰기 0회`);
  }
});
