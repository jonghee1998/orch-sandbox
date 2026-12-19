// 2.104.6 재발 방지: 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
//   T: syncWeekMemo 줄 세우기 규칙(가짜 write) · W: 실제 writeWeekMemo(재조회·제한 시간) + 가짜 GitHub fetch · P: 패치노트
// 토큰은 기존 가짜 값만 쓴다. 날짜는 2026-12 고정 값.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoSyncOutcome } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";
import { PATCH_NOTES } from "../patchnotes";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
const iso = (min: number) => new Date(NOW + min * 60_000).toISOString();
const rd = (pct: number, min: number): WeekReading => ({ pct, resetsAt: RESET, checkedAt: iso(min) });
const flush = () => new Promise<void>((r) => setImmediate(r));
const ticks = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

type Gate<T> = { promise: Promise<T>; open: (v: T) => void };
function gate<T>(): Gate<T> {
  let open!: (v: T) => void;
  const promise = new Promise<T>((r) => { open = r; });
  return { promise, open };
}

/** 가짜 write: plan 순서대로 true/false/"throw"/지연(Gate) 결과를 낸다. stored = 가짜 저장소(마지막 기록). */
function recorder() {
  const st = { calls: [] as WeekReading[], stored: null as WeekReading | null, active: 0, maxActive: 0, plan: [] as (boolean | "throw" | Gate<boolean>)[] };
  const write = async (r: WeekReading): Promise<boolean> => {
    st.calls.push(r);
    st.active++;
    st.maxActive = Math.max(st.maxActive, st.active);
    try {
      const step = st.plan.length ? st.plan.shift()! : true;
      if (step === "throw") throw new Error("boom");
      const ok = typeof step === "object" ? await step.promise : step;
      if (ok) st.stored = r;
      return ok;
    } finally {
      st.active--;
    }
  };
  return { st, write };
}

const settledFlag = <T>(p: Promise<T>) => {
  const s = { done: false, value: undefined as T | undefined };
  p.then((v) => { s.done = true; s.value = v; });
  return s;
};

test.beforeEach(() => resetWeekMemoSyncForTest());
test.after(() => resetWeekMemoSyncForTest());

// ---------------------------------------------------------------- T: 줄 세우기 규칙 (가짜 write)

test("T1 실패 뒤 같은 checkedAt으로 다시 부르면 다시 쓰고, 성공 뒤에는 write 0회 reused", async () => {
  const { st, write } = recorder();
  st.plan = [false];
  const a = rd(61, -10);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(st.calls.length, 2, "실패 뒤 두 번째 write");
  assert.equal(await syncWeekMemo(a, write), "reused");
  assert.equal(st.calls.length, 2, "성공 뒤 추가 write 0회");
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
});

test("T2 false 3회 뒤 4번째 호출은 write 0회 failed", async () => {
  const { st, write } = recorder();
  st.plan = [false, false, false];
  const a = rd(61, -10);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(st.calls.length, 3);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(st.calls.length, 3, "상한 뒤 write 0회");
});

test("T3 write가 throw해도 failed이고 다음 호출에서 재시도", async () => {
  const { st, write } = recorder();
  st.plan = ["throw"];
  const a = rd(61, -10);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(st.calls.length, 2);
});

test("T4 더 새 checkedAt이면 시도 횟수를 새로 시작", async () => {
  const { st, write } = recorder();
  st.plan = [false, false, false];
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(rd(61, -10), write), "failed");
  assert.equal(st.calls.length, 3);
  assert.equal(await syncWeekMemo(rd(61, -5), write), "written", "새 checkedAt 은 다시 3회");
  assert.equal(st.calls.length, 4);
});

test("T5 동시 두 호출(같은 checkedAt)은 write 1회, 둘 다 written", async () => {
  const { st, write } = recorder();
  const a = rd(61, -10);
  assert.deepEqual(await Promise.all([syncWeekMemo(a, write), syncWeekMemo(a, write)]), ["written", "written"]);
  assert.equal(st.calls.length, 1);
});

test("T6 순서 보장: 낡은 A 쓰기 지연 중 새 B → 호출 순서 A→B, 최종 B, 동시 실행 없음", async () => {
  const { st, write } = recorder();
  const gA = gate<boolean>();
  st.plan = [gA, true];
  const A = rd(61, -10), B = rd(62, -5);
  const pA = syncWeekMemo(A, write);
  await flush();
  assert.equal(st.calls.length, 1, "A 의 write 가 시작됨");
  const pB = syncWeekMemo(B, write);
  await flush();
  assert.equal(st.calls.length, 1, "B 는 A 가 끝날 때까지 기다림");
  gA.open(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(st.calls, [A, B]);
  assert.deepEqual(st.stored, B, "마지막 기록 = 새 값");
  assert.equal(st.maxActive, 1, "동시에 실행된 적 없음");
});

test("T7 낡은 값 배제: B 처리 뒤 A는 write 0회 stale, A 대기 중 B가 오면 A는 stale", async () => {
  {
    const { st, write } = recorder();
    const A = rd(61, -10), B = rd(62, -5);
    assert.equal(await syncWeekMemo(B, write), "written");
    assert.equal(await syncWeekMemo(A, write), "stale");
    assert.equal(st.calls.length, 1);
    assert.deepEqual(st.stored, B);
  }
  resetWeekMemoSyncForTest();
  {
    const { st, write } = recorder();
    const gZ = gate<boolean>();
    st.plan = [gZ, true];
    const Z = rd(50, -20), A = rd(61, -10), B = rd(62, -5);
    const pZ = syncWeekMemo(Z, write);
    await flush();
    const pA = settledFlag(syncWeekMemo(A, write)); // Z 뒤에 줄 섬(아직 write 전)
    await flush();
    const pB = syncWeekMemo(B, write);
    await flush();
    assert.equal(pA.done, true, "A 는 취소되어 바로 끝남");
    assert.equal(pA.value, "stale");
    gZ.open(true);
    assert.equal(await pZ, "written");
    assert.equal(await pB, "written");
    assert.deepEqual(st.calls, [Z, B], "A 는 write 0회");
    assert.deepEqual(st.stored, B);
  }
});

test("T8 상한: B 3회 실패 뒤 낡은 A는 stale이고 B의 횟수·상태 그대로", async () => {
  const { st, write } = recorder();
  st.plan = [false, false, false];
  const A = rd(61, -10), B = rd(62, -5);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.deepEqual(weekMemoSyncStateForTest(), before, "B 의 시도 횟수·상태가 바뀌지 않음");
  assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(st.calls.length, 3);
});

test("T9 stale도 최신 쓰기를 기다린다(B 성공·실패 각각)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { st, write } = recorder();
    const gB = gate<boolean>();
    st.plan = [gB];
    const pB = syncWeekMemo(rd(62, -5), write);
    await flush();
    const pA = settledFlag(syncWeekMemo(rd(61, -10), write));
    await flush();
    await flush();
    assert.equal(pA.done, false, `B(${ok}) 가 풀리기 전에는 settle 안 함`);
    gB.open(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    await flush();
    assert.equal(pA.done, true);
    assert.equal(pA.value, "stale");
    assert.equal(st.calls.length, 1);
  }
});

test("T10 awaitWeekMemoIdle: 지연 중에는 settle 안 하고, 풀린 뒤(성공·실패) settle, 쓰기 없으면 즉시, 부른 뒤 들어온 일은 안 기다림", async () => {
  const empty = settledFlag(awaitWeekMemoIdle());
  await flush();
  assert.equal(empty.done, true, "쓰기 없으면 즉시");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { st, write } = recorder();
    const g = gate<boolean>();
    st.plan = [g];
    const p = syncWeekMemo(rd(61, -10), write);
    await flush();
    const idle = settledFlag(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.done, false, "쓰기 지연 중");
    g.open(ok);
    await p;
    await flush();
    assert.equal(idle.done, true, `풀린 뒤(${ok}) settle`);
  }
  resetWeekMemoSyncForTest();
  const { st, write } = recorder();
  const g1 = gate<boolean>(), g2 = gate<boolean>();
  st.plan = [g1, g2];
  const p1 = syncWeekMemo(rd(61, -10), write);
  await flush();
  const idle = settledFlag(awaitWeekMemoIdle());
  const p2 = settledFlag(syncWeekMemo(rd(62, -5), write)); // 부른 뒤에 들어온 일
  g1.open(true);
  await p1;
  await flush();
  assert.equal(idle.done, true, "부른 때의 일(p1)만 기다림");
  assert.equal(p2.done, false, "뒤에 들어온 일은 아직 진행 중");
  g2.open(true);
  await flush();
  assert.equal(p2.value, "written");
});

test("T11 skip=same: B(same) 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const { st, write } = recorder();
  const A = rd(61, -10), B = rd(60, -5); // 저장된 메모 60% 가정
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(st.calls.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(st.calls.length, 0);
  assert.equal(await syncWeekMemo(B, write), "written", "생략은 reused 를 만들지 않음");
  assert.equal(st.calls.length, 1);
});

test("T12 skip=same: A 쓰기가 진행 중이거나 성공한 뒤의 B(same)는 B도 쓴다", async () => {
  const A = rd(61, -10), B = rd(60, -5);
  {
    const { st, write } = recorder();
    const gA = gate<boolean>();
    st.plan = [gA, true];
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write, { skip: "same" });
    await flush();
    gA.open(true); // A 가 나중에 성공해도 B 는 부른 때 상태로 판단
    assert.equal(await pA, "written");
    assert.equal(await pB, "written");
    assert.deepEqual(st.calls, [A, B]);
    assert.deepEqual(st.stored, B);
  }
  resetWeekMemoSyncForTest();
  {
    const { st, write } = recorder();
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written");
    assert.deepEqual(st.calls, [A, B]);
    assert.deepEqual(st.stored, B);
  }
});

test("T13 skip=same: 복구 쓰기 실패 뒤 같은 B(same)는 다시 쓰고, 진행 중인 같은 값에는 합류", async () => {
  const A = rd(61, -10), B = rd(60, -5);
  {
    const { st, write } = recorder();
    st.plan = [true, false, true];
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
    assert.equal(weekMemoSyncStateForTest().lastOk, false);
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false 는 생략하지 않음");
    assert.equal(st.calls.length, 3);
    assert.deepEqual(st.stored, B);
  }
  resetWeekMemoSyncForTest();
  {
    const { st, write } = recorder();
    const gB = gate<boolean>();
    st.plan = [true, gB];
    assert.equal(await syncWeekMemo(A, write), "written");
    const p1 = syncWeekMemo(B, write);
    await flush();
    assert.equal(weekMemoSyncStateForTest().lastOk, null, "B 진행 중");
    const p2 = settledFlag(syncWeekMemo(B, write, { skip: "same" }));
    await flush();
    assert.equal(p2.done, false, "진행 중 같은 값은 생략으로 먼저 끝나지 않음");
    gB.open(true);
    assert.equal(await p1, "written");
    await flush();
    assert.equal(p2.value, "written", "합류해 같은 결과");
    assert.equal(st.calls.length, 2);
  }
});

test("T14 skip=newer: lastIssued 유무와 상관없이 write 0회 skipped, 엔진 값 C 그대로", async () => {
  const A = rd(60, -10), B = rd(61, -5), C = rd(80, -2);
  {
    const { st, write } = recorder();
    assert.equal(await syncWeekMemo(A, write), "written");
    st.stored = C; // 엔진이 더 새 값을 기록
    assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
    assert.equal(st.calls.length, 1);
    assert.deepEqual(st.stored, C);
  }
  resetWeekMemoSyncForTest();
  {
    const { st, write } = recorder();
    st.stored = C;
    assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped", "lastIssued 없음");
    assert.equal(st.calls.length, 0);
  }
  resetWeekMemoSyncForTest();
  {
    const { st, write } = recorder();
    st.plan = [false];
    assert.equal(await syncWeekMemo(A, write), "failed");
    st.stored = C;
    assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped", "lastOk=false 라도");
    assert.equal(st.calls.length, 1);
    assert.deepEqual(st.stored, C);
  }
});

test("T15 같은 checkedAt 다른 값: 진행 중·성공 후·실패 후 × 두 순서", async () => {
  const X = rd(61, -5), Y = rd(62, -5);
  for (const [first, second] of [[X, Y], [Y, X]]) {
    // 진행 중: 나중 값은 진행 중 Promise 에 합류하지 않고 따로 씀 → 최종 = 나중 값
    resetWeekMemoSyncForTest();
    {
      const { st, write } = recorder();
      const g = gate<boolean>();
      st.plan = [g, true];
      const p1 = syncWeekMemo(first, write);
      await flush();
      const p2 = syncWeekMemo(second, write);
      await flush();
      assert.equal(st.calls.length, 1);
      g.open(true);
      assert.equal(await p1, "written");
      assert.equal(await p2, "written");
      assert.deepEqual(st.calls, [first, second]);
      assert.deepEqual(st.stored, second);
    }
    // 성공 후: 다른 값을 reused 로 치지 않음
    resetWeekMemoSyncForTest();
    {
      const { st, write } = recorder();
      assert.equal(await syncWeekMemo(first, write), "written");
      assert.equal(await syncWeekMemo(second, write), "written");
      assert.deepEqual(st.stored, second);
      assert.equal(await syncWeekMemo(first, write), "written", "다시 앞 값 → 최신 등록 값이므로 다시 씀");
      assert.deepEqual(st.stored, first);
      assert.equal(st.calls.length, 3);
    }
    // 실패 후: 시도 횟수는 값마다 따로
    resetWeekMemoSyncForTest();
    {
      const { st, write } = recorder();
      st.plan = [false, true];
      assert.equal(await syncWeekMemo(first, write), "failed");
      assert.equal(await syncWeekMemo(second, write), "written");
      assert.deepEqual(st.stored, second);
      const s = weekMemoSyncStateForTest();
      assert.deepEqual(Object.values(s.attempts).sort(), [1, 1], "값마다 1회씩");
    }
  }
});

test("T16 같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 안 쓰고(역순도), 새 checkedAt은 초기화", async () => {
  const X = rd(61, -5), Y = rd(62, -5);
  for (const [a, b] of [[X, Y], [Y, X]]) {
    resetWeekMemoSyncForTest();
    const { st, write } = recorder();
    st.plan = [false, false, false, true];
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(a, write), "failed");
    assert.equal(await syncWeekMemo(b, write), "written");
    assert.equal(await syncWeekMemo(a, write), "failed", "번갈아 넣어도 3회 상한을 넘지 않음");
    assert.equal(st.calls.length, 4);
    assert.equal(await syncWeekMemo({ ...a, checkedAt: iso(-1) }, write), "written", "더 새 checkedAt 은 초기화");
    assert.equal(st.calls.length, 5);
  }
});

test("T17 한 박자에 연달아 들어온 값은 가장 새 값만 쓴다(일꾼은 다음 박자에 시작)", async () => {
  const { st, write } = recorder();
  const A = rd(61, -10), B = rd(62, -5);
  const pA = syncWeekMemo(A, write);
  const pB = syncWeekMemo(B, write);
  assert.equal(await pA, "stale");
  assert.equal(await pB, "written");
  assert.deepEqual(st.calls, [B]);
});

test("T18 잘못된 checkedAt은 상태를 바꾸지 않고 failed", async () => {
  const { st, write } = recorder();
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "bad" }, write), "failed");
  assert.equal(st.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().cur, null);
  assert.equal(await syncWeekMemo(rd(61, -10), write), "written");
});

// ---------------------------------------------------------------- W: 실제 writeWeekMemo + 가짜 GitHub

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
type Hook = (init: RequestInit | undefined, n: number) => Promise<Response | undefined> | Response | undefined;

/** 허브 메모 라벨 하나만 흉내 내는 가짜 GitHub. on[method] 가 응답을 주면 그것을, undefined 면 기본 동작. */
function fakeHub(memo: string | null = null) {
  const h = { memo, writes: [] as string[], calls: [] as { method: string; path: string }[], on: {} as Partial<Record<string, Hook>>, aborted: 0 };
  const count: Record<string, number> = {};
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    h.calls.push({ method, path: u.pathname });
    count[method] = (count[method] ?? 0) + 1;
    const o = await h.on[method]?.(init, count[method]);
    if (o) return o;
    if (method === "GET" && u.pathname === MEMO_PATH) return h.memo == null ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.memo });
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (method === "PATCH" && u.pathname === MEMO_PATH) {
      if (h.memo == null) return json(404, { message: "Not Found" });
      h.memo = body.description;
      h.writes.push(body.description);
      return json(200, {});
    }
    if (method === "POST" && u.pathname === `/repos/${HUB_REPO}/labels` && body.name === WEEKLY_MEMO_LABEL) {
      h.memo = body.description;
      h.writes.push(body.description);
      return json(201, {});
    }
    return json(404, {});
  }) as typeof fetch;
  /** signal 을 보고 멈추는, 응답이 없는 fetch(중단을 증명). */
  const hang = (init: RequestInit | undefined) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () => { h.aborted++; reject(new DOMException("aborted", "AbortError")); });
  });
  return { h, f, hang };
}
const writer = (f: typeof fetch, env: Record<string, string | undefined> = ENV, timeoutMs?: number) =>
  (x: WeekReading, ctx: Parameters<Parameters<typeof syncWeekMemo>[1]>[1]) => writeWeekMemo(x, env, f, { ctx, timeoutMs });
const methods = (h: { calls: { method: string }[] }) => h.calls.map((c) => c.method);
async function until(cond: () => boolean) {
  for (let i = 0; i < 200 && !cond(); i++) await flush();
  assert.ok(cond(), "기다린 조건이 오지 않음");
}

test("W1 재조회: 404·빈 description·지난 메모는 쓰고, 잘못된 메모는 쓰지 않음", async () => {
  const A = rd(61, -10);
  { // 404 = 메모 없음 → PATCH 404 → POST 생성
    const { h, f } = fakeHub(null);
    assert.equal(await writeWeekMemo(A, ENV, f), "written");
    assert.deepEqual(h.calls, [{ method: "GET", path: MEMO_PATH }, { method: "PATCH", path: MEMO_PATH }, { method: "POST", path: `/repos/${HUB_REPO}/labels` }]);
    assert.deepEqual(h.writes, [weekMemo(A)]);
  }
  { // 빈 description(길이 0) = 메모 없음 → 쓰기 1회
    const { h, f } = fakeHub("");
    assert.equal(await writeWeekMemo(A, ENV, f), "written");
    assert.deepEqual(methods(h), ["GET", "PATCH"]);
    assert.deepEqual(h.writes, [weekMemo(A)]);
  }
  { // description null(GitHub 의 설명 없는 라벨) = 메모 없음
    const { h, f } = fakeHub("x");
    h.on.GET = () => json(200, { name: WEEKLY_MEMO_LABEL, description: null });
    assert.equal(await writeWeekMemo(A, ENV, f), "written");
    assert.equal(h.writes.length, 1);
  }
  { // 정상 형식이지만 지난 메모(초기화·확인 시각 모두 지남) → 덮어쓰기 1회
    const old = weekMemo({ pct: 90, resetsAt: iso(-3 * 24 * 60), checkedAt: iso(-4 * 24 * 60) });
    const { h, f } = fakeHub(old);
    assert.equal(await writeWeekMemo(A, ENV, f), "written");
    assert.deepEqual(h.writes, [weekMemo(A)]);
  }
  for (const bad of ["7일 6", "7일 63% · 초기화 x · 확인 y", "아무 글"]) { // 비어 있지 않은 잘린·잘못된 메모 → 확인 불가
    const { h, f } = fakeHub(bad);
    assert.equal(await writeWeekMemo(A, ENV, f), "failed", bad);
    assert.deepEqual(methods(h), ["GET"], "쓰기 0회");
    assert.equal(h.memo, bad);
  }
});

test("W2 재조회 200이지만 description 없음·타입 틀림·JSON 예외·공백만이면 쓰기 0회 failed", async () => {
  const A = rd(61, -10);
  const cases: [string, () => Response][] = [
    ["description 키 없음", () => json(200, { name: WEEKLY_MEMO_LABEL })],
    ["타입 틀림(숫자)", () => json(200, { name: WEEKLY_MEMO_LABEL, description: 5 })],
    ["본문이 객체 아님", () => json(200, "text")],
    ["JSON 예외", () => new Response("{not json", { status: 200, headers: { "content-type": "application/json" } })],
    ["공백만", () => json(200, { name: WEEKLY_MEMO_LABEL, description: "   " })],
    ["500", () => json(500, {})],
  ];
  for (const [name, res] of cases) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(weekMemo(rd(80, -2)));
    h.on.GET = res;
    assert.equal(await syncWeekMemo(A, writer(f)), "failed", name);
    assert.deepEqual(methods(h), ["GET"], `${name}: 쓰기 0회`);
    assert.equal(h.memo, weekMemo(rd(80, -2)));
  }
});

test("W3 쓰기 토큰 없음: fetch 0회 failed, 쓰기 기록 그대로", async () => {
  const { h, f } = fakeHub(null);
  const A = rd(61, -10), B = rd(62, -5);
  assert.equal(await syncWeekMemo(A, writer(f)), "written");
  const n = h.calls.length;
  assert.equal(await syncWeekMemo(B, writer(f, {})), "failed");
  assert.equal(h.calls.length, n, "토큰 없으면 호출 0회");
  const s = weekMemoSyncStateForTest();
  assert.deepEqual(s.lastIssued, A, "실제 쓰기 전 실패는 쓰기 기록을 바꾸지 않음");
  assert.equal(s.lastOk, true);
  assert.deepEqual(Object.values(s.attempts), [1], "시도 횟수는 셈");
});

test("W4 PATCH 404 뒤 생성 POST 실패 → failed, 다음 호출에서 다시 써서 written", async () => {
  const { h, f } = fakeHub(null);
  h.on.POST = (_i, n) => (n === 1 ? json(500, {}) : undefined);
  const A = rd(61, -10);
  assert.equal(await syncWeekMemo(A, writer(f)), "failed");
  assert.deepEqual(methods(h), ["GET", "PATCH", "POST"]);
  assert.equal(h.memo, null);
  assert.deepEqual(weekMemoSyncStateForTest().lastIssued, A, "PATCH 를 보냈으므로 실제 쓰기 기록");
  assert.equal(weekMemoSyncStateForTest().lastOk, false);
  assert.equal(await syncWeekMemo(A, writer(f)), "written");
  assert.equal(h.memo, weekMemo(A));
});

test("W5 시간 초과: 응답 없는 재조회·PATCH는 제한 시간 뒤 중단되어 failed, 대기 중이던 다음 쓰기와 POST는 진행", async () => {
  { // 첫 허브 읽기(재조회) 시간 초과 → 더 새 허브 값을 덮지 않음
    const C = weekMemo(rd(80, -2));
    const { h, f, hang } = fakeHub(C);
    h.on.GET = (init) => hang(init);
    const t0 = Date.now();
    assert.equal(await syncWeekMemo(rd(61, -10), writer(f, ENV, 30)), "failed");
    assert.ok(Date.now() - t0 < 5_000, "제한 시간 안에 끝남");
    assert.equal(h.aborted, 1, "signal 로 중단됨");
    assert.deepEqual(methods(h), ["GET"]);
    assert.equal(h.memo, C);
  }
  resetWeekMemoSyncForTest();
  { // PATCH 시간 초과 → failed, 줄 서 있던 B 는 GET→PATCH 404→POST 로 진행
    const { h, f, hang } = fakeHub(null);
    h.on.PATCH = (init, n) => (n === 1 ? hang(init) : undefined);
    const A = rd(61, -10), B = rd(62, -5);
    const pA = syncWeekMemo(A, writer(f, ENV, 30));
    await until(() => methods(h).includes("PATCH"));
    const pB = syncWeekMemo(B, writer(f, ENV, 30));
    assert.equal(await pA, "failed");
    assert.equal(h.aborted, 1);
    assert.equal(await pB, "written");
    assert.deepEqual(methods(h), ["GET", "PATCH", "GET", "PATCH", "POST"]);
    assert.equal(h.memo, weekMemo(B));
  }
});

test("W6 재조회에서 더 새 허브 값 보존 → skipped, done·쓰기 기록·시도 횟수 그대로", async () => {
  const { h, f } = fakeHub(null);
  const Z = rd(50, -30), A = rd(61, -10), C = rd(80, -2);
  assert.equal(await syncWeekMemo(Z, writer(f)), "written");
  h.memo = weekMemo(C); // 엔진이 더 새 값을 기록
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(A, writer(f)), "skipped");
  const after = weekMemoSyncStateForTest();
  assert.deepEqual(after.lastIssued, Z);
  assert.equal(after.lastOk, true);
  assert.deepEqual(after.attempts, {}, "시도 횟수 그대로(0)");
  assert.deepEqual(before.lastIssued, after.lastIssued);
  assert.equal(await syncWeekMemo(A, writer(f)), "skipped", "done 이 아니므로 reused 아님 — 다시 확인해도 보존");
  assert.deepEqual(h.writes, [weekMemo(Z)]);
  assert.equal(h.memo, weekMemo(C));
  // [경계] 같은 시각·같은 값(글자까지 같음) = '같음' → 쓰지 않음
  h.memo = weekMemo(rd(70, -1));
  assert.equal(await syncWeekMemo(rd(70, -1), writer(f)), "skipped");
  assert.deepEqual(h.writes, [weekMemo(Z)]);
});

test("W7 대기 중 엔진 갱신: 줄 선 쓰기가 실행 때 더 새 엔진 값을 보면 쓰지 않고, 같은 값을 다시 요청해도 보존", async () => {
  const X = weekMemo(rd(40, -30));
  const { h, f } = fakeHub(X);
  const gPatch = gate<void>();
  h.on.PATCH = async (_i, n) => { if (n === 1) await gPatch.promise; return undefined; };
  const C = weekMemo(rd(80, -2));
  h.on.GET = (_i, n) => { if (n === 2) h.memo = C; return undefined; }; // B 가 줄 서 있는 동안 엔진이 C 를 씀
  const A = rd(61, -10), B = rd(62, -5);
  const pA = syncWeekMemo(A, writer(f));
  await until(() => methods(h).includes("PATCH"));
  const pB = syncWeekMemo(B, writer(f));
  gPatch.open();
  assert.equal(await pA, "written");
  assert.equal(await pB, "skipped");
  assert.equal(h.memo, C);
  assert.equal(await syncWeekMemo(B, writer(f)), "skipped");
  assert.deepEqual(h.writes, [weekMemo(A)]);
  assert.equal(h.memo, C);
});

test("W8 A 재조회 지연 → B same 등록 → A 조회 끝: 낡은 쓰기 0회, 최종 메모 보존", async () => {
  const M = weekMemo(rd(60, -30)); // 엔진이 쓴 60%
  const { h, f } = fakeHub(M);
  const gGet = gate<void>();
  h.on.GET = async (_i, n) => { if (n === 1) await gGet.promise; return undefined; };
  const pA = syncWeekMemo(rd(61, -10), writer(f));
  await until(() => methods(h).includes("GET"));
  const pB = settledFlag(syncWeekMemo(rd(60, -5), writer(f), { skip: "same" }));
  await flush();
  assert.equal(pB.done, false, "skipped 도 진행 중인 일을 기다림");
  gGet.open();
  assert.equal(await pA, "stale", "PATCH 직전 최신 등록 검사");
  await flush();
  assert.equal(pB.value, "skipped");
  assert.deepEqual(methods(h), ["GET"], "PATCH·POST 0회");
  assert.equal(h.memo, M);
});

test("W9 A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C, 시도 횟수", async () => {
  for (const aOk of [true, false]) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(weekMemo(rd(40, -30)));
    const gPatch = gate<void>();
    h.on.PATCH = async (_i, n) => { if (n === 1) { await gPatch.promise; if (!aOk) return json(500, {}); } return undefined; };
    const A = rd(61, -10), B = rd(62, -5), C = rd(63, -1);
    const pA = syncWeekMemo(A, writer(f));
    await until(() => methods(h).includes("PATCH"));
    const pB = syncWeekMemo(B, writer(f));
    await flush();
    const pC = syncWeekMemo(C, writer(f));
    assert.equal(await pB, "stale", "B 는 취소");
    gPatch.open();
    assert.equal(await pA, aOk ? "written" : "failed");
    assert.equal(await pC, "written");
    assert.equal(h.memo, weekMemo(C));
    assert.deepEqual(h.writes, aOk ? [weekMemo(A), weekMemo(C)] : [weekMemo(C)]);
    const s = weekMemoSyncStateForTest();
    assert.deepEqual(Object.values(s.attempts), [1], "C 의 시도 1회만(B 는 세지 않음)");
    assert.deepEqual(s.lastIssued, C);
    assert.equal(s.lastOk, true);
    assert.equal(await syncWeekMemo(B, writer(f)), "stale");
    assert.equal(await syncWeekMemo(A, writer(f)), "stale");
    assert.equal(await syncWeekMemo(C, writer(f)), "reused");
  }
});

test("W10 같은 값이 앞 작업 재조회 중에 오면 붙어서 같은 결과(쓰기 1회)", async () => {
  const { h, f } = fakeHub(null);
  const gGet = gate<void>();
  h.on.GET = async (_i, n) => { if (n === 1) await gGet.promise; return undefined; };
  const A = rd(61, -10);
  const p1 = syncWeekMemo(A, writer(f));
  await until(() => methods(h).includes("GET"));
  const p2 = syncWeekMemo(A, writer(f));
  gGet.open();
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.deepEqual(methods(h), ["GET", "PATCH", "POST"]);
  assert.deepEqual(h.writes, [weekMemo(A)]);
});

test("W11 모든 순서: 앞 호출 네 때 × (A,B,A) 순서 × 박자 0·1·2 → 마지막 부른 값이 남고 같은 값을 연달아 두 번 쓰지 않음", async () => {
  const A = rd(61, -5), B = rd(62, -5); // 같은 checkedAt: 나중에 부른 값 채택
  const perms: ("A" | "B" | "A2")[][] = [["A", "B", "A2"], ["A", "A2", "B"], ["B", "A", "A2"], ["B", "A2", "A"], ["A2", "A", "B"], ["A2", "B", "A"]];
  let runs = 0;
  for (const prior of ["queued", "running", "succeeded", "failed"] as const) {
    for (const order of perms) {
      for (const gap of [0, 1, 2]) {
        resetWeekMemoSyncForTest();
        const { h, f } = fakeHub(weekMemo(rd(40, -30)));
        const gPatch = gate<void>();
        if (prior === "running") h.on.PATCH = async (_i, n) => { if (n === 1) await gPatch.promise; return undefined; };
        if (prior === "failed") h.on.PATCH = (_i, n) => (n === 1 ? json(500, {}) : undefined);
        const ps: Promise<WeekMemoSyncOutcome>[] = [];
        const pP = syncWeekMemo(A, writer(f));
        if (prior === "running") await until(() => methods(h).includes("PATCH"));
        if (prior === "succeeded") assert.equal(await pP, "written");
        if (prior === "failed") assert.equal(await pP, "failed");
        for (const name of order) {
          ps.push(syncWeekMemo(name === "B" ? B : A, writer(f)));
          await ticks(gap);
        }
        gPatch.open();
        await Promise.all([pP, ...ps]);
        await awaitWeekMemoIdle();
        const last = order[order.length - 1] === "B" ? B : A;
        const tag = `${prior} ${order.join(",")} gap ${gap}`;
        assert.equal(h.memo, weekMemo(last), `${tag}: 마지막에 부른 값이 남음`);
        for (let i = 1; i < h.writes.length; i++) assert.notEqual(h.writes[i], h.writes[i - 1], `${tag}: 같은 값을 연달아 두 번 쓰지 않음 ${JSON.stringify(h.writes)}`);
        assert.ok(h.writes.length <= 3, tag);
        runs++;
      }
    }
  }
  assert.equal(runs, 4 * 6 * 3);
});

test("W12 취소가 정해진 예약에는 합류하지 않음: 취소 뒤 한 박자(await 0·1·2) 사이 A·B·A", async () => {
  for (const gap of [0, 1, 2]) {
    // (가) 칸에서 취소된 예약: Z 쓰기 중 A·B·A 가 줄 서고 더 새 C 가 오면 A·B·A 셋 다 stale, A·B 쓰기 0회
    resetWeekMemoSyncForTest();
    {
      const { h, f } = fakeHub(weekMemo(rd(40, -30)));
      const gPatch = gate<void>();
      h.on.PATCH = async (_i, n) => { if (n === 1) await gPatch.promise; return undefined; };
      const Z = rd(50, -20), A = rd(61, -10), B = rd(62, -10), C = rd(63, -1);
      const pZ = syncWeekMemo(Z, writer(f));
      await until(() => methods(h).includes("PATCH"));
      const pA1 = syncWeekMemo(A, writer(f));
      await ticks(gap);
      const pB = syncWeekMemo(B, writer(f));
      await ticks(gap);
      const pA2 = syncWeekMemo(A, writer(f));
      await ticks(gap);
      const pC = syncWeekMemo(C, writer(f));
      gPatch.open();
      assert.deepEqual(await Promise.all([pA1, pB, pA2]), ["stale", "stale", "stale"], `gap ${gap}`);
      assert.equal(await pZ, "written");
      assert.equal(await pC, "written");
      assert.deepEqual(h.writes, [weekMemo(Z), weekMemo(C)], `gap ${gap}: A·B 쓰기 0회`);
    }
    // (나) 실행 중(재조회 중)에 취소됐지만 아직 running 에서 안 지워진 A 에 다시 온 A 는 합류하지 않고 새로 줄 섬
    resetWeekMemoSyncForTest();
    {
      const { h, f } = fakeHub(weekMemo(rd(40, -30)));
      const gGet = gate<void>();
      h.on.GET = async (_i, n) => { if (n === 1) await gGet.promise; return undefined; };
      const A = rd(61, -10), B = rd(62, -10);
      const pA1 = syncWeekMemo(A, writer(f));
      await until(() => methods(h).includes("GET"));
      const pB = syncWeekMemo(B, writer(f)); // 같은 시각 다른 값 → A1 취소 표시(아직 running)
      await ticks(gap);
      const pA2 = syncWeekMemo(A, writer(f));
      await ticks(gap);
      gGet.open();
      assert.equal(await pA1, "stale", `gap ${gap}: 취소된 A1 은 PATCH 직전에 멈춤`);
      assert.equal(await pB, "stale");
      assert.equal(await pA2, "written", `gap ${gap}: 취소된 A1 에 합류하지 않고 따로 씀`);
      assert.deepEqual(h.writes, [weekMemo(A)], "A 실제 쓰기 1회");
    }
  }
});

test("T19 아주 큰·작은 값: Infinity·NaN·범위 밖 날짜는 failed, MAX_VALUE·0·-0·소수 정밀도", async () => {
  const { st, write } = recorder();
  for (const bad of [
    { pct: Infinity, resetsAt: RESET, checkedAt: iso(-10) },
    { pct: -Infinity, resetsAt: RESET, checkedAt: iso(-10) },
    { pct: NaN, resetsAt: RESET, checkedAt: iso(-10) },
    { pct: 61, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.001Z" }, // Date 범위(8.64e15ms) 밖
    { pct: 61, resetsAt: "bad", checkedAt: iso(-10) },
  ]) {
    assert.equal(await syncWeekMemo(bad, write), "failed", JSON.stringify(bad));
  }
  assert.equal(st.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().cur, null, "무효 값은 등록하지 않음");
  // 0 과 -0 은 같은 값
  assert.equal(await syncWeekMemo(rd(0, -10), write), "written");
  assert.equal(await syncWeekMemo({ ...rd(0, -10), pct: -0 }, write), "reused");
  resetWeekMemoSyncForTest();
  // Number.MAX_VALUE 는 유한값 → 메모는 100% 로 잘려 써지고, 같은 시각 100 은 글자까지 같아 다시 쓰지 않음
  const { h, f } = fakeHub(null);
  assert.equal(await syncWeekMemo({ ...rd(0, -10), pct: Number.MAX_VALUE }, writer(f)), "written");
  assert.match(h.memo!, /^7일 100% /);
  assert.equal(await syncWeekMemo(rd(100, -10), writer(f)), "skipped");
  // 소수 정밀도: 0.1+0.2 와 0.3 은 다른 값으로 등록되지만 메모 글자가 같아 PATCH 는 1번
  assert.equal(await syncWeekMemo(rd(0.1 + 0.2, -5), writer(f)), "written");
  assert.equal(await syncWeekMemo(rd(0.3, -5), writer(f)), "skipped");
  assert.equal(h.writes.length, 2);
});

// ---------------------------------------------------------------- P: 패치노트

test("P1 패치노트 첫 항목 2.104.6이 주간 잠금 메모 다시 쓰기를 설명", () => {
  const n = PATCH_NOTES[0];
  assert.equal(n.version, "2.104.6");
  assert.equal(n.date, "2026-12-18");
  assert.match(n.title, /주간 잠금/);
  const all = n.items.join(" ");
  assert.match(all, /최대 3번/);
  assert.match(all, /서버마다/);
  assert.match(all, /한 줄씩/);
  assert.match(all, /덮어쓰지 않/);
  assert.match(all, /weekMemoSync\.test/);
});
