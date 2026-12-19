// 2.104.6 재발 방지: 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
// ① 실패하면 같은 확인 시각(checkedAt)·같은 값마다 첫 시도 포함 최대 3번, 다음 요청이 올 때만 다시 쓴다.
// ② 쓰기는 일꾼 하나 + 다음 값 한 칸으로 한 번에 하나씩 — 낡은 값이 새 값을 덮지 않는다.
// ③ 생략(skip)은 done을 만들지 않고, 더 새 허브 메모(엔진이 쓴 값)는 덮지 않는다.
// 뒤쪽 테스트는 실제 writeWeekMemo(다시 읽기·제한 시간)를 가짜 GitHub fetch와 이어 돌린다.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoSyncOutcome } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, parseWeekMemo, weekMemo, type WeekReading } from "./weeklyLock";

beforeEach(() => resetWeekMemoSyncForTest());

const T0 = Date.now() - 10 * 60_000;
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
const RESET = new Date(Date.now() + 2 * 24 * 3600_000).toISOString();
const rd = (pct: number, sec: number): WeekReading => ({ pct, resetsAt: RESET, checkedAt: at(sec) });
const keyOf = (r: WeekReading) => `${r.pct}@${r.resetsAt}`;

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
/** 여러 번 setImmediate를 돌려 걸린 마이크로태스크·가짜 fetch를 모두 흘려보낸다. */
const flush = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
function track<T>(p: Promise<T>) {
  const t: { settled: boolean; value?: T } = { settled: false };
  void p.then((v) => { t.settled = true; t.value = v; });
  return t;
}

// ---------------------------------------------------------------- 가짜 write (가짜 저장소 변수)

type Step = boolean | Error | Deferred<boolean>;
/** 가짜 write: 실제 쓰기처럼 시작할 때 begin()을 부르고(거절되면 쓰지 않음), plan 순서대로 결과를 낸다(없으면 성공). */
function store(plan: Step[] = [], initial: WeekReading | null = null) {
  const s = { calls: [] as WeekReading[], stored: initial, running: 0, maxRunning: 0, plan };
  const write = async (r: WeekReading, begin: () => boolean) => {
    if (!begin()) return "cancelled" as const;
    s.calls.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      const step = s.plan.length ? s.plan.shift()! : true;
      if (step instanceof Error) throw step;
      const ok = typeof step === "boolean" ? step : await step.promise;
      if (ok) s.stored = r;
      return ok;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

test("2.104.6 실패 뒤 같은 checkedAt 재호출은 다시 쓰고, 성공 뒤에는 reused", async () => {
  const { s, write } = store([false, true]);
  const a = rd(63, 0);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(s.calls.length, 1);
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(s.calls.length, 2, "실패 뒤 다시 씀");
  assert.equal(await syncWeekMemo(a, write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 호출 0회");
  assert.deepEqual(s.stored, a);
});

test("2.104.6 같은 값 3회 실패 뒤 4번째는 write 0회 failed", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = store([false, false, false, true]);
  const a = rd(63, 0);
  for (let i = 1; i <= 3; i++) {
    assert.equal(await syncWeekMemo(a, write), "failed");
    assert.equal(s.calls.length, i, `${i}번째 시도는 write 호출`);
  }
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
  assert.equal(weekMemoSyncStateForTest().attempts[keyOf(a)], 3);
});

test("2.104.6 write가 throw해도 failed이고 다음 호출에서 다시 쓴다", async () => {
  const { s, write } = store([new Error("boom"), true]);
  const a = rd(63, 0);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(s.calls.length, 2);
});

test("2.104.6 더 새 checkedAt이면 시도 횟수를 새로 센다", async () => {
  const { s, write } = store([false, false, false, true]);
  const a = rd(63, 0);
  for (let i = 0; i < 3; i++) await syncWeekMemo(a, write);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(s.calls.length, 3);
  const b = rd(63, 60);
  assert.equal(await syncWeekMemo(b, write), "written", "새 checkedAt은 다시 3회");
  assert.equal(s.calls.length, 4);
  assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(b)]: 1 });
});

test("2.104.6 동시 두 호출(같은 checkedAt)은 write 1회, 둘 다 written", async () => {
  const d = deferred<boolean>();
  const { s, write } = store([d]);
  const a = rd(63, 0);
  const both = Promise.all([syncWeekMemo(a, write), syncWeekMemo(a, write)]);
  await flush();
  d.resolve(true);
  assert.deepEqual(await both, ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("2.104.6 순서: 낡은 A 쓰기 지연 중 새 B가 오면 A→B 순서로 한 번에 하나씩, 최종 B", async () => {
  const dA = deferred<boolean>();
  const { s, write } = store([dA]);
  const A = rd(61, 0), B = rd(60, 10);
  const pA = syncWeekMemo(A, write);
  await flush();
  const pB = syncWeekMemo(B, write);
  await flush();
  assert.deepEqual(s.calls, [A], "B는 A가 끝날 때까지 시작하지 않음");
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B, "마지막 기록 = 새 값");
  assert.equal(s.maxRunning, 1, "동시에 실행된 적 없음");
});

test("2.104.6 낡은 값 배제: B 처리 뒤 A는 write 0회 stale", async () => {
  const { s, write } = store();
  const A = rd(61, 0), B = rd(60, 10);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.stored, B);
});

test("2.104.6 낡은 값 배제: 대기 중인 A는 B가 오면 write 없이 stale", async () => {
  const dX = deferred<boolean>();
  const { s, write } = store([dX]);
  const X = rd(50, -10), A = rd(61, 0), B = rd(60, 10);
  const pX = syncWeekMemo(X, write);
  await flush();
  const pA = syncWeekMemo(A, write);
  const pB = syncWeekMemo(B, write);
  dX.resolve(true);
  assert.equal(await pX, "written");
  assert.equal(await pA, "stale");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [X, B], "A는 write 호출 없음");
  assert.deepEqual(s.stored, B);
});

test("2.104.6 상한: B 3회 실패 뒤 낡은 A는 stale이고 B 시도 횟수 그대로", async () => {
  const { s, write } = store([false, false, false]);
  const A = rd(61, 0), B = rd(60, 10);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.deepEqual(weekMemoSyncStateForTest(), before, "B의 시도 횟수·상태 그대로");
  assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(s.calls.length, 3);
});

test("2.104.6 stale은 더 새 쓰기가 끝날 때까지 기다린다(성공·실패)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dB = deferred<boolean>();
    const { s, write } = store([dB]);
    const A = rd(61, 0), B = rd(60, 10);
    const pB = syncWeekMemo(B, write);
    await flush();
    const tA = track(syncWeekMemo(A, write));
    await flush();
    assert.equal(tA.settled, false, `B(${ok}) 쓰기가 풀리기 전에는 settle 안 함`);
    dB.resolve(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    await flush();
    assert.equal(tA.settled, true);
    assert.equal(tA.value, "stale");
    assert.deepEqual(s.calls, [B]);
  }
});

test("2.104.6 awaitWeekMemoIdle: 지연 중 대기, 성공·실패 뒤 settle, 쓰기 없으면 즉시", async () => {
  const idle0 = track(awaitWeekMemoIdle());
  await flush(1);
  assert.equal(idle0.settled, true, "쓰기가 없으면 즉시");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    const { write } = store([d]);
    const p = syncWeekMemo(rd(63, 0), write);
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false, "쓰기가 지연된 동안 settle 안 함");
    d.resolve(ok);
    await p;
    await flush();
    assert.equal(idle.settled, true, `쓰기 ${ok ? "성공" : "실패"} 뒤 settle`);
  }
});

test("2.104.6 awaitWeekMemoIdle 뒤 한 박자(await 0·1·2) 안에 들어온 새 쓰기도 정상 처리", async () => {
  for (const ticks of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>(), dB = deferred<boolean>();
    const { s, write } = store([dA, dB]);
    const A = rd(61, 0), B = rd(60, 10);
    const pA = syncWeekMemo(A, write);
    const idle = awaitWeekMemoIdle();
    dA.resolve(true);
    await idle;
    for (let i = 0; i < ticks; i++) await Promise.resolve();
    const pB = syncWeekMemo(B, write);
    const idle2 = track(awaitWeekMemoIdle());
    await flush();
    assert.deepEqual(s.calls, [A, B], `ticks=${ticks}: 새 쓰기가 시작됨`);
    assert.equal(idle2.settled, false, "새로 부른 기다림은 새 쓰기를 기다림");
    dB.resolve(true);
    assert.equal(await pA, "written");
    assert.equal(await pB, "written");
    await flush();
    assert.equal(idle2.settled, true);
    assert.deepEqual(s.stored, B);
  }
});

test("2.104.6 skip=same (i): 쓴 적 없으면 skipped, 뒤의 낡은 A는 stale, skip 없는 같은 B는 write", async () => {
  const M60 = rd(60, -60);
  const { s, write } = store([], M60);
  const A = rd(61, 0), B = rd(60, 10);
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().done, null, "생략은 done을 만들지 않음");
  assert.equal(await syncWeekMemo(B, write), "written", "reused가 아니라 write");
  assert.deepEqual(s.calls, [B]);
});

test("2.104.6 skip=same (ii): A 쓰기 진행 중이면 B도 write, 순서 A→B", async () => {
  const dA = deferred<boolean>();
  const { s, write } = store([dA], rd(60, -60));
  const A = rd(61, 0), B = rd(60, 10);
  const pA = syncWeekMemo(A, write);
  await flush();
  const pB = syncWeekMemo(B, write, { skip: "same" });
  await flush();
  dA.resolve(true); // A가 나중에 성공해도 B는 건너뛰지 않음(부른 때 A가 진행 중이었음)
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B);
  // begin을 모르는 단순 write((r) => Promise<boolean>)도 같다: 진행 중인 쓰기가 있으면 same이어도 건너뛰지 않음
  resetWeekMemoSyncForTest();
  const calls: WeekReading[] = [];
  let stored: WeekReading | null = rd(60, -60);
  const gate = deferred<boolean>();
  const plain = async (r: WeekReading) => { calls.push(r); const ok = r === A ? await gate.promise : true; if (ok) stored = r; return ok; };
  const qA = syncWeekMemo(A, plain);
  await flush();
  const qB = syncWeekMemo(B, plain, { skip: "same" });
  gate.resolve(true);
  assert.equal(await qA, "written");
  assert.equal(await qB, "written");
  assert.deepEqual(calls, [A, B]);
  assert.deepEqual(stored, B);
});

test("2.104.6 skip=same (iii): A 성공 뒤 값이 다른 B는 write", async () => {
  const { s, write } = store([], rd(60, -60));
  const A = rd(61, 0), B = rd(60, 10);
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B);
});

test("2.104.6 skip=same (iv): 복구 쓰기 실패 뒤 같은 B same은 다시 write", async () => {
  const { s, write } = store([true, false, true], rd(60, -60));
  const A = rd(61, 0), B = rd(60, 10);
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
  assert.deepEqual(weekMemoSyncStateForTest().lastIssued, B);
  assert.equal(weekMemoSyncStateForTest().lastOk, false);
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false라 skipped 아님");
  assert.deepEqual(s.calls, [A, B, B]);
  assert.deepEqual(s.stored, B);
});

test("2.104.6 skip=same: 같은 값 B 쓰기 진행 중이면 합류(쓰기 1회)", async () => {
  const dB = deferred<boolean>();
  const { s, write } = store([dB]);
  const B = rd(60, 10);
  const p1 = syncWeekMemo(B, write);
  await flush();
  assert.equal(weekMemoSyncStateForTest().lastOk, null, "진행 중");
  const p2 = syncWeekMemo(B, write, { skip: "same" });
  await flush();
  dB.resolve(true);
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("2.104.6 skip=newer (v): lastIssued가 있어도 write 0회 skipped, 엔진 값 C 그대로", async () => {
  const A = rd(60, 0), B = rd(61, 10), C = rd(80, 20);
  // lastIssued = A(성공)
  const one = store();
  assert.equal(await syncWeekMemo(A, one.write), "written");
  one.s.stored = C; // 엔진이 더 새 값 C를 기록
  assert.equal(await syncWeekMemo(B, one.write, { skip: "newer" }), "skipped");
  assert.equal(one.s.calls.length, 1);
  assert.deepEqual(one.s.stored, C);
  // lastIssued 없음 / lastOk=false 에서도 항상 write 0회
  resetWeekMemoSyncForTest();
  const two = store([], C);
  assert.equal(await syncWeekMemo(B, two.write, { skip: "newer" }), "skipped");
  assert.equal(two.s.calls.length, 0);
  resetWeekMemoSyncForTest();
  const three = store([false], C);
  assert.equal(await syncWeekMemo(A, three.write), "failed");
  assert.equal(await syncWeekMemo(B, three.write, { skip: "newer" }), "skipped");
  assert.equal(three.s.calls.length, 1);
  assert.deepEqual(three.s.stored, C);
});

test("2.104.6 같은 checkedAt 다른 값: 진행 중 × 두 순서(합류 안 함, 나중 값이 남음)", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const [P, Q] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const dP = deferred<boolean>();
    const { s, write } = store([dP]);
    const pP = syncWeekMemo(P, write);
    await flush();
    const pQ = syncWeekMemo(Q, write);
    await flush();
    assert.deepEqual(s.calls, [P], "Q는 P의 진행 중 쓰기에 합류하지 않고 기다림");
    dP.resolve(true);
    assert.equal(await pP, "written");
    assert.equal(await pQ, "written");
    assert.deepEqual(s.calls, [P, Q]);
    assert.deepEqual(s.stored, Q, "나중에 등록된 값이 남음");
  }
});

test("2.104.6 같은 checkedAt 다른 값: 성공 후 × 두 순서(재사용 안 함)", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const [P, Q] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store();
    assert.equal(await syncWeekMemo(P, write), "written");
    assert.equal(await syncWeekMemo(Q, write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.deepEqual(s.calls, [P, Q]);
    assert.deepEqual(s.stored, Q);
  }
});

test("2.104.6 같은 checkedAt 다른 값: 실패 후 × 두 순서(시도 횟수 따로)", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const [P, Q] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store([false, false, true]);
    assert.equal(await syncWeekMemo(P, write), "failed");
    assert.equal(await syncWeekMemo(Q, write), "failed");
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [keyOf(P)]: 1, [keyOf(Q)]: 1 }, "재시도 횟수 공유 안 함");
    assert.equal(await syncWeekMemo(Q, write), "written");
    assert.deepEqual(s.stored, Q);
  }
});

test("2.104.6 같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 시도 안 함(역순도), 새 checkedAt은 초기화", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const [P, Q] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = store([false, false, false, false]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(P, write), "failed");
    assert.equal(await syncWeekMemo(Q, write), "failed");
    assert.equal(s.calls.length, 4, "Q는 따로 시도");
    assert.equal(await syncWeekMemo(P, write), "failed");
    assert.equal(s.calls.length, 4, "P는 번갈아 와도 3회 상한을 넘지 않음");
    const P2 = { ...P, checkedAt: at(60) };
    assert.equal(await syncWeekMemo(P2, write), "written", "더 새 checkedAt은 횟수 초기화");
    assert.equal(s.calls.length, 5);
  }
});

test("2.104.6 A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C, 시도 횟수", async () => {
  for (const okA of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const { s, write } = store([dA]);
    const A = rd(61, 0), B = rd(62, 10), C = rd(63, 20);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write);
    const pC = syncWeekMemo(C, write);
    dA.resolve(okA);
    assert.equal(await pA, okA ? "written" : "failed");
    assert.equal(await pB, "stale", "대기 중이던 B는 취소");
    assert.equal(await pC, "written");
    assert.deepEqual(s.calls, [A, C]);
    assert.deepEqual(s.stored, C);
    const st = weekMemoSyncStateForTest();
    assert.deepEqual(st.attempts, { [keyOf(C)]: 1 }, "C 1회, B는 세지 않음");
    assert.equal(st.done, keyOf(C));
    assert.deepEqual(st.lastIssued, C);
    assert.equal(st.lastOk, true);
  }
});

test("2.104.6 빈 값: checkedAt이 날짜가 아니면 write 0회 failed", async () => {
  const { s, write } = store();
  assert.equal(await syncWeekMemo({ pct: 60, resetsAt: RESET, checkedAt: "" }, write), "failed");
  assert.equal(await syncWeekMemo({ pct: 60, resetsAt: "", checkedAt: at(0) }, write), "failed");
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().cur, null, "상태 안 바뀜");
});

test("2.104.6 취소가 정해진 예약·쓰기에는 합류하지 않음(await 0·1·2 한 박자 포함): 더 새 값 뒤 A·B·A는 셋 다 stale·쓰기 0회", async () => {
  for (const ticks of [0, 1, 2]) {
    // (1) 칸에서 취소된 예약: Z 진행 중, A 예약 → 더 새 C가 A를 취소 → 그 뒤 A·B·A(모두 C보다 낡음)는 셋 다 stale
    resetWeekMemoSyncForTest();
    const dZ = deferred<boolean>();
    const { s, write } = store([dZ]);
    const Z = rd(40, -30), A = rd(61, 0), B = rd(60, 0), C = rd(63, 20);
    const pZ = syncWeekMemo(Z, write);
    await flush();
    const pA0 = syncWeekMemo(A, write);
    const pC = syncWeekMemo(C, write);
    const later: Promise<WeekMemoSyncOutcome>[] = [];
    for (const r of [A, B, A]) {
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      later.push(syncWeekMemo(r, write));
    }
    dZ.resolve(true);
    assert.equal(await pZ, "written");
    assert.equal(await pA0, "stale", `ticks=${ticks}: 칸의 A는 취소`);
    assert.deepEqual(await Promise.all(later), ["stale", "stale", "stale"], `ticks=${ticks}: A·B·A 셋 다 stale`);
    assert.equal(await pC, "written");
    assert.deepEqual(s.calls, [Z, C], `ticks=${ticks}: A·B 쓰기 0회`);

    // (2) begin이 거절해 취소가 정해졌지만 아직 끝나지 않은(running에 남은) 쓰기: 같은 A가 다시 와도 합류하지 않고 새로 씀
    resetWeekMemoSyncForTest();
    const gate = deferred<void>(), tail = deferred<void>();
    const writes: WeekReading[] = [];
    const slow = async (r: WeekReading, begin: () => boolean) => {
      if (r === A) await gate.promise;
      if (!begin()) { await tail.promise; return "cancelled" as const; }
      writes.push(r);
      return true;
    };
    const p1 = syncWeekMemo(A, slow);
    await flush();
    const pB = syncWeekMemo(B, slow); // 같은 확인 시각의 다른 값 → A1은 begin에서 거절됨
    gate.resolve();
    await flush();
    for (let i = 0; i < ticks; i++) await Promise.resolve();
    const p2 = syncWeekMemo(A, slow); // A1은 취소가 정해졌지만 아직 running
    tail.resolve();
    assert.equal(await p1, "stale");
    assert.equal(await pB, "stale", "B는 칸에서 A2에게 밀려 취소");
    assert.equal(await p2, "written", `ticks=${ticks}: 취소된 A1에 합류하지 않고 새로 씀`);
    assert.deepEqual(writes, [A]);
  }
});

test("2.104.6 경계: 아주 큰·작은 값과 소수 정밀도 — 무한·NaN은 failed, 100 넘는 값은 허브에 적히는 100으로 같은 값, 최대 날짜도 처리", async () => {
  const { s, write } = store();
  for (const pct of [Infinity, -Infinity, NaN]) assert.equal(await syncWeekMemo({ pct, resetsAt: RESET, checkedAt: at(0) }, write), "failed", String(pct));
  assert.equal(s.calls.length, 0);
  // 1e308·Number.MAX_VALUE(×10 하면 넘침)·150·200은 모두 메모 '100%' → 한 번만 씀
  assert.equal(await syncWeekMemo({ pct: 1e308, resetsAt: RESET, checkedAt: at(0) }, write), "written");
  for (const pct of [Number.MAX_VALUE, 150, 200]) assert.equal(await syncWeekMemo({ pct, resetsAt: RESET, checkedAt: at(0) }, write), "reused", String(pct));
  assert.equal(weekMemo({ pct: 1e308, resetsAt: RESET, checkedAt: at(0) }), weekMemo({ pct: 150, resetsAt: RESET, checkedAt: at(0) }));
  // 소수 정밀도: 60.04는 60과 같은 메모, 60.1은 다른 값
  resetWeekMemoSyncForTest();
  assert.equal(await syncWeekMemo(rd(60, 0), write), "written");
  assert.equal(await syncWeekMemo(rd(60.04, 0), write), "reused");
  assert.equal(await syncWeekMemo(rd(60.1, 0), write), "written");
  // 아주 작은 값: 음수·-0은 0%로 같은 값
  resetWeekMemoSyncForTest();
  assert.equal(await syncWeekMemo(rd(0, 0), write), "written");
  assert.equal(await syncWeekMemo(rd(-0, 0), write), "reused");
  assert.equal(await syncWeekMemo(rd(-1e-300, 0), write), "reused");
  // 날짜 최대값(+275760-09-13): 등록·표시가 넘치지 않고, 그보다 이른 값은 stale
  resetWeekMemoSyncForTest();
  const MAX_DATE = "+275760-09-13T00:00:00.000Z";
  assert.equal(await syncWeekMemo({ pct: 60, resetsAt: RESET, checkedAt: MAX_DATE }, write), "written");
  assert.equal(weekMemoSyncStateForTest().cur, MAX_DATE);
  assert.equal(await syncWeekMemo(rd(61, 0), write), "stale");
  assert.equal(await syncWeekMemo({ pct: 60, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.001Z" }, write), "failed", "최대 날짜를 넘는 시각은 날짜가 아님");
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 GitHub

const ENVW = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
/** 요청 하나의 흉내: 상태 숫자, 응답 없음(signal로만 끝남), 처리 전에 기다림, 처리 뒤 응답 전에 기다림, 원문 응답. */
type HubStep = number | "hang" | { before: Deferred<void> } | { after: Deferred<void> } | { raw: string } | { json: unknown };
function fakeHub(memo?: string, timeoutMs = 1000) {
  const h = {
    memo,
    calls: [] as { method: string; path: string; desc?: string }[],
    next: { GET: [] as HubStep[], PATCH: [] as HubStep[], POST: [] as HubStep[] },
    aborted: 0,
    written: [] as string[],
  };
  const res = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const untilAbort = (signal: AbortSignal | null | undefined) => new Promise<never>((_, reject) => {
    if (!signal) return; // signal이 없으면 영원히 끝나지 않음 → 제한 시간이 없다는 뜻이라 테스트가 멈춰 실패
    signal.addEventListener("abort", () => { h.aborted++; reject(new DOMException("aborted", "AbortError")); });
  });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = (init?.method ?? "GET") as "GET" | "PATCH" | "POST";
    const body = init?.body ? JSON.parse(String(init.body)) as { name?: string; description?: string } : undefined;
    h.calls.push({ method, path: u.pathname, desc: body?.description });
    const step = h.next[method]?.shift();
    if (step === "hang") return untilAbort(init?.signal);
    if (typeof step === "number") return res(step, {});
    if (step && "raw" in step) return new Response(step.raw, { status: 200, headers: { "content-type": "application/json" } });
    if (step && "json" in step) return res(200, step.json);
    if (step && "before" in step) await Promise.race([step.before.promise, untilAbort(init?.signal)]);
    let out: Response;
    if (method === "GET" && u.pathname === MEMO_PATH) out = h.memo === undefined ? res(404, { message: "Not Found" }) : res(200, { name: WEEKLY_MEMO_LABEL, description: h.memo });
    else if (method === "PATCH" && u.pathname === MEMO_PATH) {
      if (h.memo === undefined) out = res(404, { message: "Not Found" });
      else { h.memo = body!.description; h.written.push(h.memo!); out = res(200, {}); }
    } else if (method === "POST" && u.pathname === `/repos/${HUB_REPO}/labels`) { h.memo = body!.description; h.written.push(h.memo!); out = res(201, {}); }
    else out = res(404, {});
    if (step && "after" in step) await Promise.race([step.after.promise, untilAbort(init?.signal)]);
    return out;
  }) as typeof fetch;
  const write = (r: WeekReading, begin: () => boolean) => writeWeekMemo(r, ENVW, f, { begin, timeoutMs });
  const writes = () => h.calls.filter((c) => c.method !== "GET").length;
  return { h, f, write, writes };
}
const waitFor = async (cond: () => boolean, what: string) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 1));
  assert.ok(cond(), what);
};

test("2.104.6 writeWeekMemo: 쓰기 토큰 없음 → 호출 0회 failed, 쓰기 기록 그대로", async () => {
  const g = fakeHub();
  const A = rd(61, 0), B = rd(60, 10);
  assert.equal(await syncWeekMemo(A, g.write), "written");
  const n = g.h.calls.length;
  assert.equal(await writeWeekMemo(B, {}, g.f), "failed");
  assert.equal(await syncWeekMemo(B, (r, begin) => writeWeekMemo(r, {}, g.f, { begin })), "failed");
  assert.equal(g.h.calls.length, n, "GitHub 호출 0회");
  const st = weekMemoSyncStateForTest();
  assert.deepEqual(st.lastIssued, A, "실제 쓰기 전 실패는 쓰기 기록을 바꾸지 않음");
  assert.equal(st.lastOk, true);
  assert.equal(g.h.memo, weekMemo(A));
});

test("2.104.6 writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed, 기록은 그 값 실패", async () => {
  const g = fakeHub();
  g.h.next.POST.push(500);
  const A = rd(61, 0);
  assert.equal(await syncWeekMemo(A, g.write), "failed");
  assert.deepEqual(g.h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(g.h.memo, undefined);
  const st = weekMemoSyncStateForTest();
  assert.deepEqual(st.lastIssued, A);
  assert.equal(st.lastOk, false);
  assert.equal(await syncWeekMemo(A, g.write), "written", "다음 요청에서 다시 씀");
  assert.equal(g.h.memo, weekMemo(A));
});

test("2.104.6 writeWeekMemo 재조회 판정표: 404·빈 설명·공백·만료는 쓰고, 잘못된 메모·키 없음·타입 틀림·JSON 예외·500은 쓰기 0회 failed", async () => {
  const r = rd(61, 0);
  const past = new Date(Date.now() - 3600_000).toISOString();
  const older = weekMemo(rd(50, -60));
  const newer = weekMemo(rd(80, 30));
  const rows: { name: string; memo?: string; step?: HubStep; want: string; writes: number }[] = [
    { name: "404(라벨 없음)", want: "written", writes: 2 }, // PATCH 404 → POST 생성
    { name: "빈 설명", memo: "", want: "written", writes: 1 },
    { name: "공백만 있는 설명", memo: "   ", want: "written", writes: 1 },
    { name: "description null(GitHub의 빈 설명)", memo: "x", step: { json: { name: WEEKLY_MEMO_LABEL, description: null } }, want: "written", writes: 1 },
    { name: "정상 형식의 지난(초기화 지남) 메모", memo: weekMemo({ pct: 99, resetsAt: past, checkedAt: at(-120) }), want: "written", writes: 1 },
    { name: "더 오래된 유효 메모", memo: older, want: "written", writes: 1 },
    { name: "더 새 유효 메모", memo: newer, want: "skipped", writes: 0 },
    { name: "잘린 메모", memo: "7일 6", want: "failed", writes: 0 },
    { name: "description 키 없음", step: { json: { name: WEEKLY_MEMO_LABEL } }, want: "failed", writes: 0 },
    { name: "description 타입 틀림", step: { json: { name: WEEKLY_MEMO_LABEL, description: 42 } }, want: "failed", writes: 0 },
    { name: "JSON 파싱 예외", step: { raw: "{not json" }, want: "failed", writes: 0 },
    { name: "읽기 500", memo: newer, step: 500, want: "failed", writes: 0 },
  ];
  for (const row of rows) {
    const g = fakeHub(row.memo);
    if (row.step !== undefined) g.h.next.GET.push(row.step);
    assert.equal(await writeWeekMemo(r, ENVW, g.f, { timeoutMs: 1000 }), row.want, row.name);
    assert.equal(g.writes(), row.writes, `${row.name}: 쓰기 요청 수`);
    if (row.want === "written") assert.equal(g.h.memo, weekMemo(r), row.name);
    else assert.equal(g.h.memo, row.memo, `${row.name}: 허브 값 그대로`);
  }
});

test("2.104.6 시간 초과: 응답 없는 PATCH는 제한 시간 뒤 중단되어 failed, 대기 중 다음 쓰기와 POST는 진행", async () => {
  const g = fakeHub(undefined, 40);
  g.h.next.PATCH.push("hang");
  const A = rd(61, 0), B = rd(60, 10);
  const pA = syncWeekMemo(A, g.write);
  await waitFor(() => g.h.calls.some((c) => c.method === "PATCH"), "A의 PATCH 시작");
  const pB = syncWeekMemo(B, g.write);
  assert.equal(await pA, "failed", "제한 시간 뒤 failed");
  assert.equal(g.h.aborted, 1, "signal로 중단됨");
  assert.equal(await pB, "written");
  assert.deepEqual(g.h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  assert.equal(g.h.memo, weekMemo(B));
});

test("2.104.6 시간 초과: 첫 재조회가 응답 없으면 중단되어 failed, 쓰기 0회, 허브 값 보존", async () => {
  const C = weekMemo(rd(80, 30));
  const g = fakeHub(C, 40);
  g.h.next.GET.push("hang");
  assert.equal(await syncWeekMemo(rd(61, 0), g.write), "failed");
  assert.equal(g.h.aborted, 1);
  assert.equal(g.writes(), 0);
  assert.equal(g.h.memo, C);
  assert.equal(weekMemoSyncStateForTest().lastIssued, null, "실제 쓰기 전 실패는 기록을 바꾸지 않음");
});

test("2.104.6 재조회에서 더 새 허브 값이면 skipped: done 안 바뀜, 쓰기 기록·시도 횟수 그대로, 같은 값 다시 요청도 보존", async () => {
  const g = fakeHub();
  const X = rd(55, -30), A = rd(61, 0);
  assert.equal(await syncWeekMemo(X, g.write), "written");
  const C = weekMemo(rd(80, 30));
  g.h.memo = C; // 엔진이 더 새 값을 씀
  const before = weekMemoSyncStateForTest();
  const n = g.writes();
  assert.equal(await syncWeekMemo(A, g.write), "skipped");
  const st = weekMemoSyncStateForTest();
  assert.equal(st.done, null, "done 안 바뀜");
  assert.deepEqual(st.lastIssued, before.lastIssued);
  assert.equal(st.lastOk, true);
  assert.equal(st.attempts[keyOf(A)] ?? 0, 0, "시도 횟수에 세지 않음");
  assert.equal(await syncWeekMemo(A, g.write), "skipped", "같은 값 다시 요청해도 보존");
  assert.equal(g.writes(), n);
  assert.equal(g.h.memo, C);
});

test("2.104.6 대기 중 엔진 갱신: A 진행 중 B 대기, 엔진이 C를 쓰면 B는 skipped, 최종 C", async () => {
  const g = fakeHub(weekMemo(rd(50, -60)));
  const gate = deferred<void>();
  g.h.next.PATCH.push({ after: gate });
  const A = rd(61, 0), B = rd(62, 10);
  const pA = syncWeekMemo(A, g.write);
  await waitFor(() => g.h.memo === weekMemo(A), "A의 PATCH가 허브에 닿음");
  const pB = syncWeekMemo(B, g.write);
  const C = weekMemo(rd(80, 30));
  g.h.memo = C; // B가 기다리는 동안 엔진이 더 새 값을 씀
  gate.resolve();
  assert.equal(await pA, "written");
  assert.equal(await pB, "skipped");
  assert.equal(g.h.memo, C);
  assert.deepEqual(g.h.written, [weekMemo(A)], "B는 쓰지 않음");
  assert.equal(weekMemoSyncStateForTest().done, null);
});

test("2.104.6 A 재조회 지연 → B same 등록 → A 조회 끝: A 쓰기 0회, 메모 보존", async () => {
  const M = weekMemo(rd(60, -60)); // B와 같은 값(60%)의 더 오래된 메모
  const g = fakeHub(M);
  const gate = deferred<void>();
  g.h.next.GET.push({ before: gate });
  const A = rd(61, 0), B = rd(60, 10);
  const pA = syncWeekMemo(A, g.write);
  await waitFor(() => g.h.calls.length === 1, "A의 재조회 시작");
  const pB = syncWeekMemo(B, g.write, { skip: "same" });
  gate.resolve();
  assert.equal(await pA, "stale", "PATCH 직전 검사로 A는 쓰지 않음");
  assert.equal(await pB, "skipped", "A가 실제 쓰기 전에 취소되므로 B도 쓸 필요 없음");
  assert.ok(!g.h.calls.some((c) => c.desc?.startsWith("7일 61%")), "낡은 값 A 쓰기 0회");
  assert.equal(g.writes(), 0, "PATCH·POST 0회");
  assert.equal(g.h.memo, M, "메모 문자열(확인 시각 포함) 그대로");
  const final = parseWeekMemo(g.h.memo);
  assert.equal(final?.pct, 60, "메모 값 보존");
  assert.equal(final?.resetsAt, RESET);
});

test("2.104.6 실제 쓰기 전(재조회 중·칸 대기) 앞 쓰기 뒤 더 새 B가 same으로 오면 B는 skipped, PATCH·POST 0회, 메모 문자열 그대로(60%·65%·같은 확인 시각·await 0·1·2)", async () => {
  for (const pct of [60, 65]) {
    for (const shape of ["rereading", "queued", "same-checkedAt", "reread-answered"] as const) {
      for (const ticks of [0, 1, 2]) {
        const label = `B ${pct}% ${shape} ticks=${ticks}`;
        resetWeekMemoSyncForTest();
        const bSec = shape === "same-checkedAt" ? 0 : 10;
        const M = weekMemo(rd(pct, -60)); // B와 같은 값의 메모(B 자신과는 확인 시각이 다름)
        const g = fakeHub(M);
        const gate = deferred<void>();
        // reread-answered: 허브가 GET을 처리했지만 응답이 아직 안 돌아옴
        g.h.next.GET.push(shape === "reread-answered" ? { after: gate } : { before: gate });
        const pending: Promise<WeekMemoSyncOutcome>[] = [];
        const Z = rd(55, -30), A = rd(61, 0), B = rd(pct, bSec);
        if (shape === "queued") {
          pending.push(syncWeekMemo(Z, g.write)); // Z 재조회 중
          await flush(2);
          pending.push(syncWeekMemo(A, g.write)); // A는 칸에서 대기
        } else {
          pending.push(syncWeekMemo(A, g.write)); // A 재조회 중
        }
        await waitFor(() => g.h.calls.length === 1, `${label}: 앞 쓰기의 재조회 시작`);
        for (let i = 0; i < ticks; i++) await Promise.resolve();
        const pB = syncWeekMemo(B, g.write, { skip: "same" });
        for (let i = 0; i < ticks; i++) await Promise.resolve();
        gate.resolve();
        for (const o of await Promise.all(pending)) assert.equal(o, "stale", `${label}: 앞 쓰기는 실제 쓰기 전에 취소`);
        assert.equal(await pB, "skipped", label);
        await awaitWeekMemoIdle();
        assert.equal(g.writes(), 0, `${label}: PATCH·POST 0회 ${JSON.stringify(g.h.calls)}`);
        assert.equal(g.h.memo, M, `${label}: 메모 문자열 그대로`);
        const st = weekMemoSyncStateForTest();
        assert.equal(st.lastIssued, null, `${label}: 실제 쓰기 기록 없음`);
        assert.equal(st.done, null, `${label}: 생략은 done을 만들지 않음`);
      }
    }
  }
});

test("2.104.6 앞 쓰기가 실제 PATCH 중이면 더 새 B same도 쓴다(실제 writeWeekMemo, 최종 B)", async () => {
  for (const pct of [60, 65]) {
    resetWeekMemoSyncForTest();
    const M = weekMemo(rd(pct, -60));
    const g = fakeHub(M);
    const gate = deferred<void>();
    g.h.next.PATCH.push({ before: gate }); // A의 PATCH가 나갔지만 아직 안 닿음
    const A = rd(61, 0), B = rd(pct, 10);
    const pA = syncWeekMemo(A, g.write);
    await waitFor(() => g.h.calls.some((c) => c.method === "PATCH"), "A의 PATCH 시작");
    const pB = syncWeekMemo(B, g.write, { skip: "same" });
    gate.resolve(); // A가 나중에 성공해도 B는 건너뛰지 않음(부른 때 A의 실제 쓰기가 진행 중)
    assert.equal(await pA, "written");
    assert.equal(await pB, "written");
    assert.deepEqual(g.h.written, [weekMemo(A), weekMemo(B)], `B ${pct}%: A→B 순서`);
    assert.equal(g.h.memo, weekMemo(B));
  }
});

test("2.104.6 재조회가 이미 같은 메모면 PATCH 없이 skipped: done·쓰기 기록·시도 횟수 그대로, 허브를 비우거나 지우면 같은 값을 다시 씀", async () => {
  const A = rd(61, 0);
  // (1) 쓴 적 없음: 허브가 정확히 A면 실제 쓰기 0회 skipped — 여러 번 되풀이해도 시도 횟수 0(상한에 닿지 않음)
  const g = fakeHub(weekMemo(A));
  for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS + 1; i++) assert.equal(await syncWeekMemo(A, g.write), "skipped", `${i + 1}번째`);
  assert.equal(g.writes(), 0, "PATCH·POST 0회");
  let st = weekMemoSyncStateForTest();
  assert.equal(st.done, null, "실제 쓰기 없음 → done 아님");
  assert.equal(st.lastIssued, null);
  assert.equal(st.lastOk, null);
  assert.equal(st.attempts[keyOf(A)] ?? 0, 0);
  // 허브를 비우면(빈 설명) 같은 값을 다시 요청할 때 reused가 아니라 실제로 쓴다
  g.h.memo = "";
  assert.equal(await syncWeekMemo(A, g.write), "written");
  assert.equal(g.h.memo, weekMemo(A));
  assert.equal(g.writes(), 1);

  // (2) 앞 회차에 X를 실제로 썼고, 이번엔 허브가 정확히 A → 쓰기 기록(X·성공) 그대로, 라벨이 지워지면(404) 다시 생성
  resetWeekMemoSyncForTest();
  const X = rd(55, -30);
  const g2 = fakeHub();
  assert.equal(await syncWeekMemo(X, g2.write), "written");
  g2.h.memo = weekMemo(A); // 다른 쪽이 정확히 A를 기록
  const n = g2.writes();
  assert.equal(await syncWeekMemo(A, g2.write), "skipped");
  assert.equal(await syncWeekMemo(A, g2.write, { skip: "same" }), "skipped", "same이어도 실제로 쓰지 않음");
  assert.equal(g2.writes(), n, "PATCH·POST 0회");
  st = weekMemoSyncStateForTest();
  assert.deepEqual(st.lastIssued, X, "쓰기 기록 그대로");
  assert.equal(st.lastOk, true);
  assert.equal(st.done, null);
  g2.h.memo = undefined; // 라벨이 지워짐
  assert.equal(await syncWeekMemo(A, g2.write), "written", "reused가 아니라 다시 씀");
  assert.equal(g2.h.memo, weekMemo(A));
  assert.deepEqual(g2.h.calls.slice(-3).map((c) => c.method), ["GET", "PATCH", "POST"]);

  // (3) 경계: 값은 같고 확인 시각만 더 오래된 메모는 정확히 같은 메모가 아니므로 덮어쓴다
  resetWeekMemoSyncForTest();
  const g3 = fakeHub(weekMemo(rd(61, -60)));
  assert.equal(await syncWeekMemo(A, g3.write), "written");
  assert.equal(g3.writes(), 1);
  assert.equal(g3.h.memo, weekMemo(A));
  // writeWeekMemo 자체도 같은 메모면 begin을 부르지 않는다
  let begun = 0;
  assert.equal(await writeWeekMemo(A, ENVW, fakeHub(weekMemo(A)).f, { begin: () => { begun++; return true; }, timeoutMs: 1000 }), "skipped");
  assert.equal(begun, 0, "실제 쓰기를 시작하지 않음");
});

test("2.104.6 모든 순서: A·B·A 세 호출 × 앞 호출 네 때 × await 0·1·2 → 마지막 값이 남고 같은 값이 연달아 두 번 쓰이지 않음", async () => {
  const A = rd(61, 0), B = rd(60, 0), Z = rd(40, -30); // A·B는 같은 확인 시각, Z는 더 오래된 값
  const perms: WeekReading[][] = [[A, B, A], [A, A, B], [B, A, A]];
  for (const when of ["queued", "running", "success", "failure"] as const) {
    for (const order of perms) {
      for (const ticks of [0, 1, 2]) {
        const label = `${when} ${order.map((r) => r.pct).join("→")} ticks=${ticks}`;
        resetWeekMemoSyncForTest();
        const g = fakeHub();
        const gate = deferred<void>();
        const pending: Promise<WeekMemoSyncOutcome>[] = [];
        if (when === "queued") {
          g.h.next.GET.push({ before: gate }); // Z가 진행 중이라 앞 A는 칸에서 대기
          pending.push(syncWeekMemo(Z, g.write));
          await flush(2);
          pending.push(syncWeekMemo(A, g.write));
        } else if (when === "running") {
          g.h.next.GET.push({ before: gate });
          pending.push(syncWeekMemo(A, g.write));
          await flush(2);
        } else {
          if (when === "failure") g.h.next.PATCH.push(500);
          assert.equal(await syncWeekMemo(A, g.write), when === "success" ? "written" : "failed", label);
          gate.resolve();
        }
        for (const r of order) {
          pending.push(syncWeekMemo(r, g.write));
          for (let i = 0; i < ticks; i++) await Promise.resolve();
        }
        gate.resolve();
        await Promise.all(pending);
        await awaitWeekMemoIdle();
        const last = order[order.length - 1];
        assert.equal(g.h.memo, weekMemo(last), `${label}: 마지막에 부른 값이 남음`);
        for (let i = 1; i < g.h.written.length; i++) assert.notEqual(g.h.written[i], g.h.written[i - 1], `${label}: 같은 값을 연달아 두 번 쓰지 않음 ${JSON.stringify(g.h.written)}`);
        if (when === "queued" || when === "running") assert.equal(g.h.written.filter((w) => w === weekMemo(last)).length, 1, `${label}: 마지막 값 실제 쓰기 1회`);
      }
    }
  }
});
