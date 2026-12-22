// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
//   - 실패하면 같은 값은 첫 시도 포함 최대 3번(서버마다 따로), 더 새 확인 시각이면 다시 3번
//   - 쓰기는 일꾼 하나가 한 번에 하나씩: 낡은 값의 쓰기가 새 값보다 늦게 끝나 덮지 않게
//   - 엔진이 쓴 더 새 메모는 덮지 않음(호출자 판단 skip=newer + 쓰기 직전 다시 읽기)
// 앞 절반은 가짜 write로 줄 세우기 규칙을, 뒤 절반은 실제 writeWeekMemo(가짜 GitHub)로 다시 읽기·제한 시간을 본다.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoWriteCtx } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
const iso = (min: number) => new Date(NOW + min * 60_000).toISOString();
const rd = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: iso(min) });

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T = void>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const flush = () => new Promise<void>((r) => setImmediate(r));
const ticks = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
function track<T>(p: Promise<T>) {
  const t = { settled: false, value: undefined as T | undefined };
  void p.then((v) => { t.settled = true; t.value = v; });
  return t;
}

/** 가짜 메모 저장소 + write. plan[i]가 i번째 호출 결과(없으면 true): boolean · "throw" · Deferred<boolean>. */
function store(plan: (boolean | "throw" | Deferred<boolean>)[] = []) {
  const s = { log: [] as string[], last: null as string | null, active: 0, maxActive: 0 };
  const write = async (r: WeekReading): Promise<boolean> => {
    const step = plan[s.log.length];
    s.log.push(`${r.pct}@${r.checkedAt}`);
    s.active++;
    s.maxActive = Math.max(s.maxActive, s.active);
    try {
      const v = step === undefined ? true : step === "throw" ? "throw" : typeof step === "boolean" ? step : await step.promise;
      if (v === "throw") throw new Error("boom");
      if (v) s.last = `${r.pct}@${r.checkedAt}`;
      return v;
    } finally {
      s.active--;
    }
  };
  return { s, write };
}
const tag = (r: WeekReading) => `${r.pct}@${r.checkedAt}`;

test.beforeEach(() => resetWeekMemoSyncForTest());

test("2.104.6 실패 뒤 같은 값 재시도 → written, 성공 뒤 reused(write 0회)", async () => {
  const { s, write } = store([false, true]);
  const A = rd(63, -1);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.log.length, 2);
  assert.equal(await syncWeekMemo(A, write), "reused");
  assert.equal(await syncWeekMemo(A, write), "reused");
  assert.equal(s.log.length, 2, "성공 뒤 추가 호출 0회");
  assert.equal(s.last, tag(A));
});

test("2.104.6 false 3회 뒤 4번째는 write 0회 failed(같은 값 최대 3번)", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = store([false, false, false, true]);
  const A = rd(63, -1);
  for (let i = 1; i <= 3; i++) {
    assert.equal(await syncWeekMemo(A, write), "failed");
    assert.equal(s.log.length, i);
  }
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.log.length, 3, "4번째 write 0회");
  assert.equal(weekMemoSyncStateForTest(A).attempts, 3);
});

test("2.104.6 write throw는 failed이고 다음 호출에서 재시도", async () => {
  const { s, write } = store(["throw", true]);
  const A = rd(63, -1);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.log.length, 2);
});

test("2.104.6 더 새 checkedAt이면 시도 횟수 초기화", async () => {
  const { s, write } = store([false, false, false, false, true]);
  const A = rd(63, -2);
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.log.length, 3);
  const A2 = rd(63, -1);
  assert.equal(await syncWeekMemo(A2, write), "failed");
  assert.equal(s.log.length, 4, "새 checkedAt은 write 호출됨");
  assert.equal(weekMemoSyncStateForTest(A2).attempts, 1);
  assert.equal(await syncWeekMemo(A2, write), "written");
});

test("2.104.6 동시 두 호출(같은 값) → write 1회, 둘 다 written", async () => {
  const { s, write } = store();
  const A = rd(63, -1);
  assert.deepEqual(await Promise.all([syncWeekMemo(A, write), syncWeekMemo(A, write)]), ["written", "written"]);
  assert.equal(s.log.length, 1);
});

test("2.104.6 순서: 낡은 A 쓰기 지연 중 새 B → A→B 순서, 최종 B, 동시 실행 없음", async () => {
  const dA = deferred<boolean>();
  const { s, write } = store([dA]);
  const A = rd(61, -10), B = rd(60, -5);
  const pA = syncWeekMemo(A, write);
  await flush();
  assert.deepEqual(s.log, [tag(A)], "A 시작");
  const pB = syncWeekMemo(B, write);
  await flush();
  assert.deepEqual(s.log, [tag(A)], "A가 끝나기 전엔 B를 시작하지 않음");
  dA.resolve(true);
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(s.log, [tag(A), tag(B)]);
  assert.equal(s.last, tag(B), "마지막 기록 = 새 값");
  assert.equal(s.maxActive, 1, "동시에 실행된 적 없음");
});

test("2.104.6 낡은 값 배제: B 뒤의 A는 write 0회 stale, B 시도 횟수 그대로", async () => {
  const A = rd(61, -10), B = rd(60, -5);
  {
    const { s, write } = store();
    assert.equal(await syncWeekMemo(B, write), "written");
    assert.equal(await syncWeekMemo(A, write), "stale");
    assert.deepEqual(s.log, [tag(B)]);
    assert.equal(s.last, tag(B));
  }
  resetWeekMemoSyncForTest();
  {
    const { s, write } = store([false, false, false]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
    const before = weekMemoSyncStateForTest(B);
    assert.equal(await syncWeekMemo(A, write), "stale");
    assert.equal(s.log.length, 3, "A write 0회");
    assert.deepEqual(weekMemoSyncStateForTest(B), before, "B 시도 횟수·상태 그대로");
    assert.equal(await syncWeekMemo(B, write), "failed", "B는 여전히 상한");
    assert.equal(s.log.length, 3);
  }
});

test("2.104.6 대기 중(시작 전) A는 새 B가 오면 write 없이 stale", async () => {
  const dZ = deferred<boolean>();
  const { s, write } = store([dZ]);
  const Z = rd(50, -20), A = rd(61, -10), B = rd(60, -5);
  const pZ = syncWeekMemo(Z, write);
  await flush();
  const pA = syncWeekMemo(A, write);
  await flush();
  assert.equal(weekMemoSyncStateForTest(A).attempts, 1, "A 예약됨");
  const pB = syncWeekMemo(B, write);
  const a = track(pA);
  await flush();
  assert.equal(a.settled, false, "취소된 A도 이미 시작·대기 중인 쓰기(Z·B)가 끝날 때까지 settle하지 않음");
  dZ.resolve(true);
  assert.deepEqual(await Promise.all([pZ, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(s.log, [tag(Z), tag(B)], "A는 write 호출 없음");
  assert.equal(s.last, tag(B));
  // 같은 확인 시각의 다른 값으로 취소된 예약은 그 값의 시도 횟수에 세지 않는다(상한까지 남은 횟수 보존).
  resetWeekMemoSyncForTest();
  const d2 = deferred<boolean>();
  const t = store([d2]);
  const X = rd(61, -5), Y = rd(60, -5);
  const pZ2 = syncWeekMemo(Z, t.write);
  await flush();
  const pX = syncWeekMemo(X, t.write);
  assert.equal(weekMemoSyncStateForTest(X).attempts, 1);
  const pY = syncWeekMemo(Y, t.write);
  assert.equal(weekMemoSyncStateForTest(X).attempts, 0, "취소된 X는 시도 0회로 되돌림");
  d2.resolve(true);
  assert.deepEqual(await Promise.all([pZ2, pX, pY]), ["written", "stale", "written"]);
  assert.deepEqual(t.s.log, [tag(Z), tag(Y)]);
});

test("2.104.6 같은 박자에 들어온 값 중 가장 새 값만 쓴다", async () => {
  const { s, write } = store();
  const A = rd(61, -10), B = rd(60, -5);
  const pA = syncWeekMemo(A, write);
  const pB = syncWeekMemo(B, write);
  assert.deepEqual(await Promise.all([pA, pB]), ["stale", "written"]);
  assert.deepEqual(s.log, [tag(B)], "낡은 A를 쓰고 바로 덮지 않음");
});

test("2.104.6 stale·awaitWeekMemoIdle은 지연된 새 쓰기가 끝날 때까지 settle하지 않음(성공·실패)", async () => {
  for (const ok of [true, false]) {
    for (const k of [0, 1, 2]) {
      resetWeekMemoSyncForTest();
      const dB = deferred<boolean>();
      const { s, write } = store([dB, true]);
      const A = rd(61, -10), B = rd(60, -5), C = rd(59, -1);
      const pB = syncWeekMemo(B, write);
      await flush();
      const a = track(syncWeekMemo(A, write));
      const idle = track(awaitWeekMemoIdle());
      await flush();
      assert.equal(a.settled, false, "B가 풀리기 전엔 A settle 안 함");
      assert.equal(idle.settled, false, "B가 풀리기 전엔 idle settle 안 함");
      dB.resolve(ok);
      // 기다림이 풀린 직후(await 0·1·2번) 새 값 C가 들어와도 A는 'stale'만 돌려주고 C는 자기 규칙대로 쓴다.
      await ticks(k);
      const pC = syncWeekMemo(C, write);
      assert.equal(await pB, ok ? "written" : "failed");
      await flush();
      assert.equal(a.settled, true);
      assert.equal(a.value, "stale");
      assert.equal(idle.settled, true);
      assert.equal(await pC, "written");
      assert.deepEqual(s.log, [tag(B), tag(C)], "A는 write 0회");
    }
  }
});

test("2.104.6 awaitWeekMemoIdle: 쓰기가 없으면 바로, 부른 뒤 들어온 쓰기는 기다리지 않음", async () => {
  const empty = track(awaitWeekMemoIdle());
  await ticks(2);
  assert.equal(empty.settled, true, "쓰기 없으면 즉시 settle");
  const dA = deferred<boolean>(), dC = deferred<boolean>();
  const { write } = store([dA, dC]);
  const pA = syncWeekMemo(rd(61, -10), write);
  await flush();
  const idle = track(awaitWeekMemoIdle());
  const pC = syncWeekMemo(rd(60, -5), write); // 부른 뒤 들어옴(대기)
  dA.resolve(true);
  await pA;
  await flush();
  assert.equal(idle.settled, true, "부른 때의 A만 기다림 — 뒤에 들어온 C(지연 중) 때문에 늘지 않음");
  dC.resolve(true);
  assert.equal(await pC, "written");
});

test("2.104.6 checkedAt이 날짜가 아니면 등록하지 않고 failed", async () => {
  const { s, write } = store();
  const B = rd(60, -5);
  assert.equal(await syncWeekMemo(B, write), "written");
  for (const bad of ["", "not-a-date"]) {
    assert.equal(await syncWeekMemo({ pct: 70, resetsAt: RESET, checkedAt: bad }, write), "failed");
  }
  assert.equal(s.log.length, 1, "write 0회");
  assert.equal(weekMemoSyncStateForTest(B).current, true, "기존 등록 그대로");
  assert.equal(await syncWeekMemo(B, write), "reused");
});

test("2.104.6 skip=same (i): 새 B 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const { s, write } = store();
  const A = rd(61, -10), B = rd(60, -5); // 저장된 메모가 60%라고 가정
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.log.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.log.length, 0, "낡은 A write 0회");
  assert.equal(weekMemoSyncStateForTest(B).done, false, "생략은 done이 아님");
  assert.equal(await syncWeekMemo(B, write), "written", "reused가 아니라 실제 write");
  assert.deepEqual(s.log, [tag(B)]);
});

test("2.104.6 skip=same (ii)(iii): A 쓰기 진행 중·성공 뒤의 B(same)는 write되어 최종 B", async () => {
  const A = rd(61, -10), B = rd(60, -5);
  { // (ii) A가 시작·지연된 동안 B(same): 부른 때 lastOk=null이므로 A가 나중에 성공해도 생략하지 않음
    const dA = deferred<boolean>();
    const { s, write } = store([dA]);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write, { skip: "same" });
    dA.resolve(true);
    assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
    assert.deepEqual(s.log, [tag(A), tag(B)]);
    assert.equal(s.last, tag(B));
  }
  resetWeekMemoSyncForTest();
  { // (iii) A 성공 뒤 B(same): lastIssued(A)와 값이 다름
    const { s, write } = store();
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written");
    assert.deepEqual(s.log, [tag(A), tag(B)]);
    assert.equal(s.last, tag(B));
  }
});

test("2.104.6 skip=same (iv): 복구 쓰기 실패 뒤 같은 B(same)는 다시 write, 진행 중이면 합류", async () => {
  const A = rd(61, -10), B = rd(60, -5); // 저장된 메모 60%
  {
    const { s, write } = store([true, false, true]);
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
    assert.equal(weekMemoSyncStateForTest(B).lastOk, false);
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false면 생략하지 않음");
    assert.deepEqual(s.log, [tag(A), tag(B), tag(B)]);
    assert.equal(s.last, tag(B));
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped", "같은 값으로 성공한 뒤엔 생략");
    assert.equal(s.log.length, 3);
  }
  resetWeekMemoSyncForTest();
  {
    const dB = deferred<boolean>();
    const { s, write } = store([true, dB]);
    assert.equal(await syncWeekMemo(A, write), "written");
    const p1 = syncWeekMemo(B, write, { skip: "same" });
    await flush();
    assert.equal(weekMemoSyncStateForTest(B).lastOk, null, "B 진행 중");
    const p2 = syncWeekMemo(B, write, { skip: "same" });
    await flush();
    dB.resolve(true);
    assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"], "진행 중인 같은 값에 합류");
    assert.deepEqual(s.log, [tag(A), tag(B)], "write 1회");
  }
});

test("2.104.6 skip=newer (v): lastIssued가 있어도 write 0회, 엔진 값 C 그대로", async () => {
  const A = rd(60, -10), B = rd(61, -5);
  { // lastIssued=A, lastOk=true
    const { s, write } = store();
    assert.equal(await syncWeekMemo(A, write), "written");
    s.last = "80@engine-C"; // 엔진이 더 새 값 C(80%)를 기록함
    assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
    assert.equal(s.log.length, 1);
    assert.equal(s.last, "80@engine-C");
    assert.equal(weekMemoSyncStateForTest(B).done, false);
  }
  resetWeekMemoSyncForTest();
  { // lastIssued 없음
    const { s, write } = store();
    assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
    assert.equal(s.log.length, 0);
  }
  resetWeekMemoSyncForTest();
  { // lastOk=false
    const { s, write } = store([false]);
    assert.equal(await syncWeekMemo(A, write), "failed");
    s.last = "80@engine-C";
    assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
    assert.equal(s.log.length, 1);
    assert.equal(s.last, "80@engine-C");
  }
});

test("2.104.6 A 진행 → B 대기 → C 등록: B 취소, 최종 메모·시도 횟수(A 성공·실패)", async () => {
  for (const aOk of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>(), dC = deferred<boolean>();
    const { s, write } = store([dA, dC]);
    const A = rd(61, -10), B = rd(60, -5), C = rd(59, -1);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write);
    await flush();
    assert.equal(weekMemoSyncStateForTest(B).attempts, 1, "B 대기");
    const pC = syncWeekMemo(C, write);
    assert.equal(weekMemoSyncStateForTest(C).attempts, 1);
    dA.resolve(aOk);
    assert.equal(await pA, aOk ? "written" : "failed");
    await flush();
    // C 실행 중: A의 결과가 C의 결과로 기록되지 않음
    const mid = weekMemoSyncStateForTest(C);
    assert.equal(mid.lastIssued && tag(mid.lastIssued), tag(C));
    assert.equal(mid.lastOk, null);
    dC.resolve(true);
    assert.deepEqual(await Promise.all([pB, pC]), ["stale", "written"]);
    assert.deepEqual(s.log, [tag(A), tag(C)], "B는 write 0회");
    assert.equal(s.last, tag(C));
    const end = weekMemoSyncStateForTest(C);
    assert.equal(end.attempts, 1);
    assert.equal(end.done, true);
    assert.equal(end.lastOk, true);
    assert.equal(await syncWeekMemo(B, write), "stale", "취소된 B는 다시 와도 낡은 값");
  }
});

test("2.104.6 같은 확인 시각 다른 값: 진행 중·성공 뒤·실패 뒤 × 두 순서", async () => {
  const X = rd(61, -5), Y = rd(60, -5);
  for (const [P, Q] of [[X, Y], [Y, X]]) {
    { // 진행 중: 합류하지 않고 뒤이어 씀
      resetWeekMemoSyncForTest();
      const dP = deferred<boolean>();
      const { s, write } = store([dP]);
      const pP = syncWeekMemo(P, write);
      await flush();
      const pQ = syncWeekMemo(Q, write);
      dP.resolve(true);
      assert.deepEqual(await Promise.all([pP, pQ]), ["written", "written"]);
      assert.deepEqual(s.log, [tag(P), tag(Q)]);
      assert.equal(s.last, tag(Q), "나중에 등록된 값");
      assert.equal(weekMemoSyncStateForTest(Q).attempts, 1);
    }
    { // 성공 뒤: 다른 값을 성공으로 재사용하지 않음
      resetWeekMemoSyncForTest();
      const { s, write } = store();
      assert.equal(await syncWeekMemo(P, write), "written");
      assert.equal(await syncWeekMemo(Q, write), "written");
      assert.equal(s.last, tag(Q));
      assert.equal(await syncWeekMemo(P, write), "written", "메모가 Q로 바뀌었으니 P의 성공은 재사용하지 않음");
      assert.equal(s.log.length, 3);
    }
    { // 실패 뒤: 재시도 횟수 공유하지 않음
      resetWeekMemoSyncForTest();
      const { s, write } = store([false]);
      assert.equal(await syncWeekMemo(P, write), "failed");
      assert.equal(await syncWeekMemo(Q, write), "written");
      assert.equal(weekMemoSyncStateForTest(Q).attempts, 1);
      assert.equal(weekMemoSyncStateForTest(P).attempts, 1);
      assert.equal(s.last, tag(Q));
    }
  }
});

test("2.104.6 같은 확인 시각에서 값별 3회 상한(A→B→A, B→A→B), 새 checkedAt에서 초기화", async () => {
  const X = rd(61, -5), Y = rd(60, -5);
  for (const [P, Q] of [[X, Y], [Y, X]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store([false, false, false, false]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(P, write), "failed");
    assert.equal(await syncWeekMemo(Q, write), "failed");
    assert.equal(s.log.length, 4, "Q는 자기 첫 시도");
    assert.equal(await syncWeekMemo(P, write), "failed");
    assert.equal(s.log.length, 4, "P는 번갈아도 더 시도하지 않음");
    assert.equal(weekMemoSyncStateForTest(P).attempts, 3);
    const P2 = { ...P, checkedAt: iso(-1) };
    assert.equal(await syncWeekMemo(P2, write), "written", "더 새 checkedAt은 다시 3회");
    assert.equal(s.log.length, 5);
  }
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 GitHub

const ENVW = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
type Beh = null | number | "hang" | "badjson" | { body: unknown } | Deferred<void>;
/** 허브 메모 라벨 하나만 흉내. plan.GET/PATCH/POST의 앞에서부터 한 번씩 그 동작(null=기본). 'hang'은 signal이 끊을 때까지 응답 없음. */
function fakeHub(desc: string | null = null) {
  const h = {
    desc,
    calls: [] as string[],
    writes: [] as string[],
    aborted: 0,
    plan: { GET: [] as Beh[], PATCH: [] as Beh[], POST: [] as Beh[] } as Record<string, Beh[]>,
  };
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const label = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
    assert.ok(u.pathname === label || (method === "POST" && u.pathname === `/repos/${HUB_REPO}/labels`), u.pathname);
    h.calls.push(method);
    const beh = h.plan[method]?.shift() ?? null;
    if (beh && typeof beh === "object" && "promise" in beh) await beh.promise;
    else if (beh === "hang") {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => { h.aborted++; reject(new Error("aborted")); });
      });
    } else if (typeof beh === "number") return json(beh, {});
    else if (beh === "badjson") return new Response("{not json", { status: 200, headers: { "content-type": "application/json" } });
    else if (beh && typeof beh === "object" && "body" in beh) return json(200, beh.body);
    if (init?.signal?.aborted) throw new Error("aborted");
    if (method === "GET") return h.desc == null ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.desc });
    const d = JSON.parse(String(init!.body)).description as string;
    if (method === "PATCH") {
      if (h.desc == null) return json(404, { message: "Not Found" });
      h.desc = d; h.writes.push(d);
      return json(200, {});
    }
    h.desc = d; h.writes.push(d);
    return json(201, {});
  }) as typeof fetch;
  const puts = () => h.calls.filter((m) => m !== "GET").length;
  return { h, f, puts };
}
const realWrite = (f: typeof fetch, extra: { timeoutMs?: number; env?: Record<string, string> } = {}) =>
  (x: WeekReading, ctx: WeekMemoWriteCtx) => writeWeekMemo(x, extra.env ?? ENVW, f, { beforePut: ctx.beforePut, nowMs: NOW, timeoutMs: extra.timeoutMs });

test("2.104.6 writeWeekMemo: 쓰기 토큰 없음 → fetch 0회 failed, 쓰기 기록 그대로", async () => {
  const { h, f } = fakeHub(null);
  const A = rd(61, -10), B = rd(60, -5);
  assert.equal(await syncWeekMemo(A, realWrite(f, { env: {} })), "failed");
  assert.equal(h.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest(A).lastIssued, null, "실제 쓰기 전 실패는 쓰기 기록 아님");
  assert.equal(await syncWeekMemo(A, realWrite(f)), "written");
  assert.equal(await syncWeekMemo(B, realWrite(f, { env: { GITHUB_READ_TOKEN: "ghp_read_only" } })), "failed");
  const st = weekMemoSyncStateForTest(B);
  assert.equal(st.lastIssued && tag(st.lastIssued), tag(A));
  assert.equal(st.lastOk, true);
  assert.equal(h.desc, weekMemo(A));
});

test("2.104.6 writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed, 다음 요청에서 다시", async () => {
  const { h, f } = fakeHub(null);
  h.plan.POST.push(500);
  const A = rd(61, -10);
  assert.equal(await syncWeekMemo(A, realWrite(f)), "failed");
  assert.deepEqual(h.calls, ["GET", "PATCH", "POST"]);
  assert.equal(h.desc, null);
  assert.equal(weekMemoSyncStateForTest(A).lastOk, false, "POST를 보냈으니 실제 쓰기 실패");
  assert.equal(await syncWeekMemo(A, realWrite(f)), "written");
  assert.equal(h.desc, weekMemo(A));
  assert.equal(weekMemoSyncStateForTest(A).attempts, 2);
});

test("2.104.6 재조회 404·빈 description·지난 메모 → 쓰기 1회", async () => {
  const A = rd(61, -10);
  const cases: [string, string | null, Beh[]][] = [
    ["404(라벨 없음)", null, []],
    ["빈 description", "", []],
    ["description null", "", [{ body: { name: WEEKLY_MEMO_LABEL, description: null } }]],
    ["지난 메모(초기화 시각 지남)", weekMemo({ pct: 90, resetsAt: iso(-60), checkedAt: iso(-3 * 24 * 60) }), []],
    ["지난 메모(확인 시각은 더 새로움 — 엔진도 무시하는 무효 메모)", weekMemo({ pct: 90, resetsAt: iso(-1), checkedAt: iso(-2) }), []],
    ["무효 메모(확인 시각이 지금+10분)", weekMemo({ pct: 90, resetsAt: RESET, checkedAt: iso(10) }), []],
  ];
  for (const [name, desc, get] of cases) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(desc);
    h.plan.GET.push(...get);
    assert.equal(await syncWeekMemo(A, realWrite(f)), "written", name);
    assert.equal(h.writes.length, 1, name);
    assert.equal(h.desc, weekMemo(A), name);
  }
});

test("2.104.6 재조회 200 형식 이상 → 쓰기 0회 failed(쓰기 기록 그대로)", async () => {
  const A = rd(61, -10);
  const cases: [string, string | null, Beh[]][] = [
    ["description 키 없음", "x", [{ body: { name: WEEKLY_MEMO_LABEL } }]],
    ["description 숫자", "x", [{ body: { name: WEEKLY_MEMO_LABEL, description: 5 } }]],
    ["본문 null", "x", [{ body: null }]],
    ["JSON 파싱 예외", "x", ["badjson"]],
    ["잘린 메모", "7일 63% · 초기화", []],
    ["잘못된 메모", "hello", []],
    ["공백만", "   ", []],
  ];
  for (const [name, desc, get] of cases) {
    resetWeekMemoSyncForTest();
    const { h, f, puts } = fakeHub(desc);
    h.plan.GET.push(...get);
    assert.equal(await syncWeekMemo(A, realWrite(f)), "failed", name);
    assert.equal(puts(), 0, `${name}: 쓰기 0회`);
    assert.equal(h.desc, desc, name);
    assert.equal(weekMemoSyncStateForTest(A).lastIssued, null, name);
  }
});

test("2.104.6 재조회 500 → 쓰기 0회 failed, 쓰기 기록 그대로", async () => {
  const C = weekMemo(rd(80, -1));
  const { h, f, puts } = fakeHub(null);
  const Z = rd(50, -20), A = rd(61, -10);
  assert.equal(await syncWeekMemo(Z, realWrite(f)), "written");
  h.desc = C; // 엔진이 더 새 C를 씀
  h.plan.GET.push(500);
  const before = puts();
  assert.equal(await syncWeekMemo(A, realWrite(f)), "failed");
  assert.equal(puts(), before, "PATCH·POST 0회");
  assert.equal(h.desc, C, "더 새 허브 값 보존");
  const st = weekMemoSyncStateForTest(A);
  assert.equal(st.lastIssued && tag(st.lastIssued), tag(Z), "쓰기 기록 그대로");
  assert.equal(st.lastOk, true);
  assert.equal(st.attempts, 1, "확인 불능도 시도로 셈(무제한 재시도 금지)");
});

test("2.104.6 시간 초과: 재조회 응답 없음 → 중단 failed, 대기 중이던 다음 쓰기와 POST 진행", { timeout: 5000 }, async () => {
  const { h, f } = fakeHub(null);
  h.plan.GET.push("hang");
  const A = rd(61, -10), B = rd(60, -5);
  const w = realWrite(f, { timeoutMs: 20 });
  const pA = syncWeekMemo(A, w);
  await flush();
  const pB = syncWeekMemo(B, w);
  assert.equal(await pA, "failed");
  assert.equal(h.aborted, 1, "signal로 중단");
  assert.equal(await pB, "written");
  assert.deepEqual(h.calls, ["GET", "GET", "PATCH", "POST"]);
  assert.equal(h.desc, weekMemo(B));
  assert.equal(weekMemoSyncStateForTest(B).lastOk, true);
});

test("2.104.6 시간 초과: PATCH 응답 없음 → 중단 failed, 다음 쓰기 진행", { timeout: 5000 }, async () => {
  const old = weekMemo(rd(50, -30));
  const { h, f } = fakeHub(old);
  h.plan.PATCH.push("hang");
  const A = rd(61, -10), B = rd(60, -5);
  const w = realWrite(f, { timeoutMs: 20 });
  const pA = syncWeekMemo(A, w);
  await flush();
  const pB = syncWeekMemo(B, w);
  assert.equal(await pA, "failed");
  assert.equal(h.aborted, 1);
  assert.equal(await pB, "written");
  assert.deepEqual(h.calls, ["GET", "PATCH", "GET", "PATCH"], "시간 초과 PATCH 뒤 POST로 넘어가지 않음");
  assert.equal(h.desc, weekMemo(B));
});

test("2.104.6 대기 중 엔진 갱신: 대기하던 B는 더 새 C를 덮지 않고, 같은 B 다시 요청도 쓰기 0회", async () => {
  const { h, f, puts } = fakeHub(weekMemo(rd(50, -30)));
  const gAP = deferred(), gBG = deferred();
  h.plan.PATCH.push(gAP);
  h.plan.GET.push(null, gBG);
  const A = rd(61, -10), B = rd(60, -5), C = weekMemo(rd(80, -1));
  const pA = syncWeekMemo(A, realWrite(f));
  await flush();
  const pB = syncWeekMemo(B, realWrite(f));
  gAP.resolve();
  assert.equal(await pA, "written");
  await flush();
  h.desc = C; // B가 다시 읽기 전에 엔진이 더 새 C를 씀
  gBG.resolve();
  assert.equal(await pB, "skipped");
  assert.equal(puts(), 1, "A의 PATCH 하나뿐");
  assert.equal(h.desc, C);
  assert.equal(await syncWeekMemo(B, realWrite(f)), "skipped", "같은 B 다시 요청");
  assert.equal(puts(), 1);
  assert.equal(h.desc, C);
  const st = weekMemoSyncStateForTest(B);
  assert.equal(st.done, false);
  assert.equal(st.attempts, 0);
});

test("2.104.6 재조회에서 더 새 허브 값 → skipped, done·쓰기 기록·시도 횟수 그대로", async () => {
  const { h, f, puts } = fakeHub(null);
  const Z = rd(50, -20), A = rd(61, -10), C = weekMemo(rd(80, -1));
  assert.equal(await syncWeekMemo(Z, realWrite(f)), "written");
  h.desc = C;
  const n = puts();
  for (let i = 0; i < 4; i++) {
    assert.equal(await syncWeekMemo(A, realWrite(f)), "skipped");
    const st = weekMemoSyncStateForTest(A);
    assert.equal(st.done, false, "done 안 바뀜");
    assert.equal(st.attempts, 0, "시도 횟수 그대로");
    assert.equal(st.lastIssued && tag(st.lastIssued), tag(Z), "쓰기 기록 그대로");
    assert.equal(st.lastOk, true);
  }
  assert.equal(puts(), n, "PATCH·POST 0회");
  assert.equal(h.calls.filter((m) => m === "GET").length, 5, "요청마다 다시 읽음(상한에 걸리지 않음)");
  assert.equal(h.desc, C);
});

test("2.104.6 A 재조회 지연 → B same 등록 → A 조회 끝: A는 쓰지 않고 메모 보존", async () => {
  const M0 = weekMemo(rd(60, -30));
  const { h, f, puts } = fakeHub(M0);
  const g = deferred();
  h.plan.GET.push(g);
  const A = rd(61, -10), B = rd(60, -5);
  const pA = syncWeekMemo(A, realWrite(f));
  await flush();
  const pB = syncWeekMemo(B, realWrite(f), { skip: "same" });
  g.resolve();
  assert.deepEqual(await Promise.all([pA, pB]), ["stale", "skipped"]);
  assert.equal(puts(), 0, "낡은 A 쓰기 0회");
  assert.equal(h.desc, M0);
  assert.equal(weekMemoSyncStateForTest(B).lastIssued, null);
});

test("2.104.6 재조회 중 같은 값 호출은 그 작업에 붙어 같은 결과", async () => {
  for (const second of ["written", "failed"] as const) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(weekMemo(rd(50, -30)));
    const g = deferred();
    h.plan.GET.push(g);
    if (second === "failed") h.plan.PATCH.push(500);
    const A = rd(61, -10);
    const p1 = syncWeekMemo(A, realWrite(f));
    await flush();
    const p2 = syncWeekMemo(A, realWrite(f), { skip: "same" });
    g.resolve();
    assert.deepEqual(await Promise.all([p1, p2]), [second, second]);
    assert.deepEqual(h.calls, ["GET", "PATCH"], "다시 읽기·쓰기 1회");
  }
});

test("2.104.6 재조회 결과가 같은 내용이면 쓰지 않고, 확인 시각만 다르면 쓴다", async () => {
  const A = rd(61, -10);
  { // 같음(같은 시각·같은 값, 글자 하나까지) → 생략(성공 아님)
    const { f, puts } = fakeHub(weekMemo(A));
    assert.equal(await syncWeekMemo(A, realWrite(f)), "skipped");
    assert.equal(puts(), 0);
    assert.equal(weekMemoSyncStateForTest(A).done, false);
    assert.equal(weekMemoSyncStateForTest(A).lastIssued, null);
  }
  resetWeekMemoSyncForTest();
  { // 값은 같고 확인 시각이 더 이름 → 시각을 새로 씀
    const { h, f } = fakeHub(weekMemo({ ...A, checkedAt: iso(-20) }));
    assert.equal(await syncWeekMemo(A, realWrite(f)), "written");
    assert.equal(h.desc, weekMemo(A));
  }
  resetWeekMemoSyncForTest();
  { // 같은 확인 시각·다른 값 → 더 새것이 아님 → 씀
    const { h, f } = fakeHub(weekMemo({ ...A, pct: 70 }));
    assert.equal(await syncWeekMemo(A, realWrite(f)), "written");
    assert.equal(h.desc, weekMemo(A));
  }
});

test("2.104.6 세 호출(A, B, A) 네 때 × 박자 0·1·2: 마지막 값이 남고 같은 값 실제 쓰기는 한 번", async () => {
  const A = rd(61, -5), B = rd(60, -5); // 같은 확인 시각: 나중에 부른 값이 채택됨
  for (const when of ["queued", "running", "success", "failure"] as const) {
    for (const k of [0, 1, 2]) {
      resetWeekMemoSyncForTest();
      const { h, f } = fakeHub(weekMemo(rd(50, -30)));
      const w = realWrite(f);
      const ps: Promise<unknown>[] = [];
      let gate: Deferred<void> | null = null;
      if (when === "running") { gate = deferred(); h.plan.PATCH.push(gate); }
      if (when === "failure") h.plan.PATCH.push(500);
      ps.push(syncWeekMemo(A, w));
      if (when === "running") await flush();
      if (when === "success" || when === "failure") await ps[0];
      await ticks(k);
      ps.push(syncWeekMemo(B, w));
      await ticks(k);
      ps.push(syncWeekMemo(A, w));
      gate?.resolve();
      await Promise.all(ps);
      await flush();
      const label = `${when} k=${k}`;
      assert.equal(h.desc, weekMemo(A), `${label}: 마지막에 부른 A가 남음`);
      assert.equal(h.writes.at(-1), weekMemo(A), label);
      for (let i = 1; i < h.writes.length; i++) assert.notEqual(h.writes[i], h.writes[i - 1], `${label}: 같은 값을 연달아 다시 쓰지 않음 ${JSON.stringify(h.writes)}`);
      assert.equal(h.writes.filter((x) => x === weekMemo(A)).length, h.writes.includes(weekMemo(B)) ? 2 : 1, `${label}: A 실제 쓰기 ${JSON.stringify(h.writes)}`);
    }
  }
});

test("2.104.6 취소가 정해진 예약에는 합류하지 않음: 취소 직후 박자 0·1·2에 같은 값이 와도 stale 또는 새 작업", async () => {
  for (const k of [0, 1, 2]) {
    { // (a) 낡은 A가 대기 중 B에 취소된 직후 A 다시 → 취소된 A에 붙지 않고 stale, A write 0회
      resetWeekMemoSyncForTest();
      const dZ = deferred<boolean>();
      const { s, write } = store([dZ]);
      const Z = rd(50, -20), A = rd(61, -10), B = rd(60, -5);
      const pZ = syncWeekMemo(Z, write);
      await flush();
      const pA1 = syncWeekMemo(A, write);
      const pB = syncWeekMemo(B, write);
      await ticks(k);
      const pA2 = syncWeekMemo(A, write);
      dZ.resolve(true);
      assert.deepEqual(await Promise.all([pZ, pA1, pB, pA2]), ["written", "stale", "written", "stale"], `k=${k}`);
      assert.deepEqual(s.log, [tag(Z), tag(B)], `k=${k}: A write 0회`);
    }
    { // (b) 더 새 C가 이미 최신일 때 낡은 A·B·A → 셋 다 stale, 쓰기 0회(시험장 #702 모양)
      resetWeekMemoSyncForTest();
      const { s, write } = store();
      const A = rd(61, -10), B = rd(60, -10), C = rd(59, -1);
      assert.equal(await syncWeekMemo(C, write), "written");
      const ps = [syncWeekMemo(A, write)];
      await ticks(k);
      ps.push(syncWeekMemo(B, write));
      await ticks(k);
      ps.push(syncWeekMemo(A, write));
      assert.deepEqual(await Promise.all(ps), ["stale", "stale", "stale"], `k=${k}`);
      assert.deepEqual(s.log, [tag(C)], `k=${k}: 쓰기 0회`);
    }
    { // (c) 같은 확인 시각: X 예약이 Y에 취소된 직후 X 다시 → 취소된 예약에 붙지 않고 새 작업(시도 1회부터), 최종 X 한 번
      resetWeekMemoSyncForTest();
      const dZ = deferred<boolean>();
      const { s, write } = store([dZ]);
      const Z = rd(50, -20), X = rd(61, -5), Y = rd(60, -5);
      const pZ = syncWeekMemo(Z, write);
      await flush();
      const pX1 = syncWeekMemo(X, write);
      const pY = syncWeekMemo(Y, write);
      await ticks(k);
      const pX2 = syncWeekMemo(X, write);
      assert.equal(weekMemoSyncStateForTest(X).attempts, 1, `k=${k}: 새 작업의 시도 1회`);
      dZ.resolve(true);
      assert.deepEqual(await Promise.all([pZ, pX1, pY, pX2]), ["written", "stale", "stale", "written"], `k=${k}`);
      assert.deepEqual(s.log, [tag(Z), tag(X)], `k=${k}: Y write 0회, X 한 번`);
    }
  }
});

test("2.104.6 경계: 아주 큰·작은 확인 시각과 아주 큰 값·소수 정밀도", async () => {
  const MAX = "+275760-09-13T00:00:00.000Z", MIN = "-271821-04-20T00:00:00.000Z"; // Date가 나타낼 수 있는 끝
  { // 가장 작은 시각 등록 뒤 보통 시각은 더 새 값 → 씀
    const { s, write } = store();
    assert.equal(await syncWeekMemo({ pct: 10, resetsAt: RESET, checkedAt: MIN }, write), "written");
    assert.equal(await syncWeekMemo(rd(20, -1), write), "written");
    assert.equal(s.log.length, 2);
  }
  resetWeekMemoSyncForTest();
  { // 가장 큰 시각 뒤 보통 시각은 stale, 범위를 1ms 넘는 시각은 날짜가 아니라 failed(넘침을 받아들이지 않음)
    const { s, write } = store();
    assert.equal(await syncWeekMemo({ pct: 10, resetsAt: RESET, checkedAt: MAX }, write), "written");
    assert.equal(await syncWeekMemo(rd(20, -1), write), "stale");
    assert.equal(await syncWeekMemo({ pct: 30, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.001Z" }, write), "failed");
    assert.equal(s.log.length, 1);
  }
  resetWeekMemoSyncForTest();
  { // 1e308과 Number.MAX_VALUE, 0.1+0.2와 0.3은 서로 다른 값으로 센다(같다고 잘못 재사용하지 않고 씀) — 더하거나 평균 내는 계산은 없음
    const { s, write } = store();
    const c = iso(-5);
    assert.equal(await syncWeekMemo({ pct: 1e308, resetsAt: RESET, checkedAt: c }, write), "written");
    assert.equal(await syncWeekMemo({ pct: Number.MAX_VALUE, resetsAt: RESET, checkedAt: c }, write), "written");
    assert.equal(await syncWeekMemo({ pct: 0.1 + 0.2, resetsAt: RESET, checkedAt: c }, write), "written");
    assert.equal(await syncWeekMemo({ pct: 0.3, resetsAt: RESET, checkedAt: c }, write), "written");
    assert.equal(await syncWeekMemo({ pct: 0.3, resetsAt: RESET, checkedAt: c }, write), "reused");
    assert.equal(s.log.length, 4);
  }
});

test("2.104.6 같은 확인 시각·같은 pct에서 초기화 시각만 다른 값은 별개로 쓰고 시도 횟수를 공유하지 않음", async () => {
  const X = rd(60, -5, RESET), Y = rd(60, -5, "2026-12-31T15:00:00.000Z");
  {
    const { s, write } = store();
    assert.equal(await syncWeekMemo(X, write), "written");
    assert.equal(await syncWeekMemo(Y, write), "written", "reused가 아니라 실제 write");
    assert.equal(s.log.length, 2);
  }
  resetWeekMemoSyncForTest();
  {
    const { s, write } = store([false, false, false, false]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, write), "failed");
    assert.equal(await syncWeekMemo(Y, write), "failed", "Y는 자기 첫 시도(write 호출)");
    assert.equal(s.log.length, 4);
    assert.equal(weekMemoSyncStateForTest(Y).attempts, 1);
    assert.equal(weekMemoSyncStateForTest(X).attempts, 3);
  }
});

test("2.104.6 같은 값 3번째 시도 진행 중에 온 일반·same 호출은 합류해 같은 결과, 총 쓰기 3회(성공·실패)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d3 = deferred<boolean>();
    const { s, write } = store([false, false, d3]);
    const A = rd(61, -5);
    assert.equal(await syncWeekMemo(A, write), "failed");
    assert.equal(await syncWeekMemo(A, write), "failed");
    const p3 = syncWeekMemo(A, write);
    await flush();
    assert.equal(weekMemoSyncStateForTest(A).attempts, 3, "3번째 시도 진행 중");
    const pN = syncWeekMemo(A, write);
    const pS = syncWeekMemo(A, write, { skip: "same" });
    d3.resolve(ok);
    const want = ok ? "written" : "failed";
    assert.deepEqual(await Promise.all([p3, pN, pS]), [want, want, want]);
    assert.equal(s.log.length, 3, "총 쓰기 3회");
  }
});

test("2.104.6 쓰기 직전 낡아 취소가 정해진 작업에는 같은 값 재호출이 붙지 않음(60→61→60, 61→60→61)", async () => {
  for (const [P, Q] of [[rd(60, -5), rd(61, -5)], [rd(61, -5), rd(60, -5)]]) {
    for (let k = 0; k <= 12; k++) {
      resetWeekMemoSyncForTest();
      const { h, f } = fakeHub(weekMemo(rd(50, -30)));
      const g = deferred();
      h.plan.GET.push(g);
      const w = realWrite(f);
      const p1 = syncWeekMemo(P, w);
      await flush();
      const pQ = syncWeekMemo(Q, w); // P가 다시 읽는 중에 Q 등록 → P는 PATCH 직전 beforePut=false
      g.resolve();
      await ticks(k); // beforePut=false 뒤 execute가 정리하기 전 박자까지 지나가게
      const p2 = syncWeekMemo(P, w);
      const out = await Promise.all([p1, pQ, p2]);
      await flush();
      const label = `${P.pct}→${Q.pct}→${P.pct} k=${k} ${JSON.stringify(out)} ${JSON.stringify(h.calls)}`;
      assert.equal(out[2], "written", `${label}: 마지막 P는 새 작업(또는 아직 쓸 수 있는 작업)으로 기록`);
      assert.equal(h.desc, weekMemo(P), `${label}: 마지막에 부른 값이 남음`);
      assert.equal(h.writes.at(-1), weekMemo(P), label);
    }
  }
});

test("2.104.6 awaitWeekMemoIdle·낡은 값 호출은 대기 중 예약까지 기다림: A만 풀리고 B 지연 중엔 미완료", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>(), dB = deferred<boolean>();
    const { s, write } = store([dA, dB]);
    const A = rd(61, -10), B = rd(60, -5), Z = rd(50, -20);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write); // 대기(예약)
    const idle = track(awaitWeekMemoIdle());
    const old = track(syncWeekMemo(Z, write));
    dA.resolve(true);
    assert.equal(await pA, "written");
    await flush();
    assert.equal(idle.settled, false, "B가 지연된 동안 idle 미완료");
    assert.equal(old.settled, false, "B가 지연된 동안 낡은 값 호출 미완료");
    dB.resolve(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    await flush();
    assert.equal(idle.settled, true);
    assert.equal(old.value, "stale");
    assert.deepEqual(s.log, [tag(A), tag(B)]);
  }
});

test("2.104.6 skip 호출도 진행 중 쓰기가 끝난 뒤에 skipped(A 성공·실패)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const { s, write } = store([dA]);
    const A = rd(61, -10), B = rd(60, -5);
    const pA = syncWeekMemo(A, write);
    await flush();
    const b = track(syncWeekMemo(B, write, { skip: "newer" }));
    await flush();
    assert.equal(b.settled, false, "A 쓰기가 끝나기 전엔 skipped로 끝나지 않음");
    dA.resolve(ok);
    assert.equal(await pA, ok ? "written" : "failed");
    await flush();
    assert.equal(b.settled, true);
    assert.equal(b.value, "skipped");
    assert.deepEqual(s.log, [tag(A)]);
  }
});

test("2.104.6 시간 초과: PATCH 404 뒤 생성 POST 응답 없음 → 중단 failed, 대기 중이던 다음 쓰기 진행", { timeout: 5000 }, async () => {
  const { h, f } = fakeHub(null);
  h.plan.POST.push("hang");
  const A = rd(61, -10), B = rd(60, -5);
  const w = realWrite(f, { timeoutMs: 20 });
  const pA = syncWeekMemo(A, w);
  await flush();
  const pB = syncWeekMemo(B, w);
  assert.equal(await pA, "failed");
  assert.equal(h.aborted, 1, "POST도 signal로 중단");
  assert.equal(weekMemoSyncStateForTest(B).lastIssued?.pct, 61, "POST를 보냈으니 A의 실제 쓰기");
  assert.equal(weekMemoSyncStateForTest(B).lastOk, false);
  assert.equal(await pB, "written");
  assert.deepEqual(h.calls, ["GET", "PATCH", "POST", "GET", "PATCH", "POST"]);
  assert.equal(h.desc, weekMemo(B));
});
