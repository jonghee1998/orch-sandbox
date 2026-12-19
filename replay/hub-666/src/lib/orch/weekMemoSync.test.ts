// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(weekMemoSync.ts).
// 앞 절반은 가짜 write로 규칙(재시도·상한·줄 세우기·낡은 값 배제·skip)을, 뒤 절반은 실제 writeWeekMemo(다시 읽기 + PATCH/POST)를
// 가짜 GitHub(바깥 요청만 흉내)와 이어서 돌린다.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncSnapshotForTest, type WeekMemoSyncOutcome, type WeekMemoWriteCtx } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const BASE = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
const at = (min: number) => new Date(BASE + min * 60_000).toISOString();
const rd = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: at(min) });
const keyOf = (r: WeekReading) => `${r.pct}@${r.resetsAt}`;

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
function track<T>(p: Promise<T>) {
  const s: { settled: boolean; value?: T } = { settled: false };
  void p.then((v) => { s.settled = true; s.value = v; });
  return s;
}

/** 가짜 저장소 + 가짜 write. plan 의 앞에서부터: true/false 결과, "throw", 또는 지연(Deferred<boolean>). 비면 true. */
type Step = boolean | "throw" | Deferred<boolean>;
function fakeStore() {
  const s = { memo: null as WeekReading | null, calls: [] as WeekReading[], running: 0, maxRunning: 0, plan: [] as Step[] };
  const write = async (r: WeekReading, _ctx?: WeekMemoWriteCtx) => {
    s.calls.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      const step = s.plan.length ? s.plan.shift()! : true;
      if (step === "throw") throw new Error("boom");
      const ok = typeof step === "object" ? await step.promise : step;
      if (ok) s.memo = r;
      return ok;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

test("2.104.6 WEEK_MEMO_MAX_ATTEMPTS = 3", () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
});

test("재시도: 실패 뒤 같은 값은 다시 쓰고, 성공 뒤에는 reused", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.plan = [false];
  const r = rd(61, 0);
  assert.equal(await syncWeekMemo(r, write), "failed");
  assert.equal(await syncWeekMemo(r, write), "written");
  assert.equal(s.calls.length, 2, "실패 뒤 2번째 write");
  assert.equal(await syncWeekMemo(r, write), "reused");
  assert.equal(await syncWeekMemo({ ...r }, write), "reused", "같은 값이면 다른 객체여도 reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 호출 0회");
  assert.deepEqual(s.memo, r);
});

test("3회 상한: 실패 3번 뒤 4번째는 write 0회 failed", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.plan = [false, false, false, true];
  const r = rd(61, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(r, write), "failed");
  assert.equal(s.calls.length, 3, "3번째 시도까지는 write");
  assert.equal(await syncWeekMemo(r, write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
  assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [keyOf(r)]: 3 });
});

test("throw는 failed, 다음 호출에서 재시도", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.plan = ["throw"];
  const r = rd(61, 0);
  assert.equal(await syncWeekMemo(r, write), "failed");
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false);
  assert.equal(await syncWeekMemo(r, write), "written");
  assert.equal(s.calls.length, 2);
});

test("더 새 checkedAt이면 시도 횟수 새로 시작", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.plan = [false, false, false];
  for (let i = 0; i < 3; i++) await syncWeekMemo(rd(61, 0), write);
  assert.equal(await syncWeekMemo(rd(61, 0), write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(rd(61, 1), write), "written", "새 checkedAt은 다시 3회");
  assert.equal(s.calls.length, 4);
  assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [keyOf(rd(61, 1))]: 1 });
});

test("동시 두 호출(같은 값) → write 1회, 둘 다 written", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const r = rd(61, 0);
  assert.deepEqual(await Promise.all([syncWeekMemo(r, write), syncWeekMemo({ ...r }, write)]), ["written", "written"]);
  assert.equal(s.calls.length, 1);
  // 진행 중(지연)인 쓰기에도 합류
  resetWeekMemoSyncForTest();
  const g = fakeStore();
  const d = deferred<boolean>();
  g.s.plan = [d];
  const p1 = syncWeekMemo(r, g.write);
  await flush();
  const p2 = syncWeekMemo({ ...r }, g.write);
  d.resolve(true);
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.equal(g.s.calls.length, 1);
});

test("순서 보장: 낡은 A 쓰기 지연 중 새 B → A→B 순서, 최종 B, 동시 실행 없음", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const dA = deferred<boolean>();
  s.plan = [dA];
  const A = rd(61, 0), B = rd(62, 1);
  const pA = syncWeekMemo(A, write);
  await flush();
  assert.deepEqual(s.calls, [A], "A 쓰기 시작");
  const pB = syncWeekMemo(B, write);
  await flush();
  assert.deepEqual(s.calls, [A], "A가 끝나기 전에는 B를 시작하지 않음");
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B], "호출 순서 A→B");
  assert.deepEqual(s.memo, B, "마지막 기록은 B");
  assert.equal(s.maxRunning, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 뒤의 A는 write 0회 stale, 대기 중 A는 B가 오면 stale", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const A = rd(61, 0), B = rd(62, 1);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.deepEqual(s.calls, [B], "A는 write 0회");
  assert.deepEqual(s.memo, B);
  // A가 한 칸에서 기다리는 중(아직 write 전)에 B가 오면 A는 write 없이 stale
  resetWeekMemoSyncForTest();
  const g = fakeStore();
  const dX = deferred<boolean>();
  g.s.plan = [dX];
  const X = rd(50, -5);
  const pX = syncWeekMemo(X, g.write);
  await flush();
  const pA = syncWeekMemo(A, g.write);
  const pB = syncWeekMemo(B, g.write);
  dX.resolve(true);
  assert.deepEqual(await Promise.all([pX, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(g.s.calls, [X, B], "A는 write 없이 치워짐");
  assert.deepEqual(g.s.memo, B);
});

test("상한 보존: B 3회 실패 뒤 낡은 A는 stale이고 B 횟수 그대로", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.plan = [false, false, false];
  const A = rd(61, 0), B = rd(62, 1);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  const before = weekMemoSyncSnapshotForTest();
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.deepEqual(weekMemoSyncSnapshotForTest(), before, "B의 시도 횟수·상태가 바뀌지 않음");
  assert.equal(await syncWeekMemo(B, write), "failed", "B는 여전히 상한");
  assert.equal(s.calls.length, 3);
});

test("stale은 진행 중인 새 쓰기가 끝난 뒤(성공·실패)에 settle", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const dB = deferred<boolean>();
    s.plan = [dB];
    const pB = syncWeekMemo(rd(62, 1), write);
    await flush();
    const tA = track(syncWeekMemo(rd(61, 0), write));
    await flush();
    assert.equal(tA.settled, false, `B(${ok}) 쓰기가 풀리기 전에는 settle 하지 않음`);
    dB.resolve(ok);
    await pB;
    await flush();
    assert.equal(tA.settled, true);
    assert.equal(tA.value, "stale");
    assert.equal(s.calls.length, 1);
  }
});

test("awaitWeekMemoIdle: 지연 중엔 안 끝나고 풀린 뒤(성공·실패) 끝남, 쓰기 없으면 즉시", async () => {
  resetWeekMemoSyncForTest();
  const none = track(awaitWeekMemoIdle());
  await flush(1);
  assert.equal(none.settled, true, "쓰기 없으면 즉시");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const d = deferred<boolean>();
    s.plan = [d];
    const p = syncWeekMemo(rd(61, 0), write);
    await flush();
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false);
    d.resolve(ok);
    await p;
    await flush();
    assert.equal(idle.settled, true, `쓰기 ${ok ? "성공" : "실패"} 뒤 settle`);
    assert.equal(s.calls.length, 1, "쓰기를 새로 시작하지 않음");
  }
});

test("awaitWeekMemoIdle: 부른 뒤 들어온 쓰기는 기다리지 않음", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const dA = deferred<boolean>(), dB = deferred<boolean>(), dC = deferred<boolean>();
  s.plan = [dA, dC];
  void dB;
  const pA = syncWeekMemo(rd(50, 0), write);
  await flush();
  const pB = syncWeekMemo(rd(55, 1), write); // 한 칸에서 대기
  const idle = track(awaitWeekMemoIdle()); // 부른 때: A 진행 중 + B 대기
  const pC = syncWeekMemo(rd(60, 2), write); // 부른 뒤: B를 치우고 C 대기
  dA.resolve(true);
  await pA;
  await flush();
  assert.deepEqual(s.calls.map((r) => r.pct), [50, 60], "C가 시작됨");
  assert.equal(idle.settled, true, "C 쓰기가 진행 중이어도 부른 때의 일(A·치워진 B)이 끝났으니 settle");
  const tB = track(pB);
  await flush();
  assert.equal(tB.settled, false, "치워진 B의 stale은 C(더 새 쓰기)가 끝날 때까지 기다림");
  dC.resolve(true);
  assert.equal(await pC, "written");
  assert.equal(await pB, "stale");
});

test("skip=same (i): 새 B same이면 skipped, 뒤의 낡은 A는 stale, skipped 뒤 B를 skip 없이 넣으면 write", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.memo = rd(60, -10); // 저장된 메모 60% 가정
  const B = rd(60, 1), A = rd(61, 0);
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 0, "낡은 A write 0회");
  assert.equal(await syncWeekMemo(B, write), "written", "생략은 done을 만들지 않으므로 reused가 아니라 write");
  assert.equal(s.calls.length, 1);
});

test("skip=same (ii)(iii): A 쓰기 진행 중·성공 뒤 B same도 write, 최종 B", async () => {
  // (ii) A(61%) 쓰기가 시작·지연된 중에 B(60%, 더 새) same
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.memo = rd(60, -10);
  const dA = deferred<boolean>();
  s.plan = [dA];
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, write);
  await flush();
  const pB = syncWeekMemo(B, write, { skip: "same" });
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(s.calls, [A, B], "호출 순서 A→B");
  assert.deepEqual(s.memo, B);
  // (iii) A 성공 뒤 B same
  resetWeekMemoSyncForTest();
  const g = fakeStore();
  g.s.memo = rd(60, -10);
  assert.equal(await syncWeekMemo(A, g.write), "written");
  assert.equal(await syncWeekMemo(B, g.write, { skip: "same" }), "written", "lastIssued(A)와 값이 달라 write");
  assert.deepEqual(g.s.memo, B);
});

test("skip=same (iv): 복구 쓰기 실패 뒤 같은 B same은 다시 write, 진행 중 same은 합류", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.memo = rd(60, -10);
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, write), "written");
  s.plan = [false];
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
  assert.deepEqual(s.memo, A);
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false라 skipped가 아니라 다시 write");
  assert.equal(s.calls.length, 3);
  assert.deepEqual(s.memo, B);
  // B 쓰기가 진행 중(lastOk=null)일 때 같은 B same → 합류
  resetWeekMemoSyncForTest();
  const g = fakeStore();
  g.s.memo = rd(60, -10);
  assert.equal(await syncWeekMemo(A, g.write), "written");
  const dB = deferred<boolean>();
  g.s.plan = [dB];
  const p1 = syncWeekMemo(B, g.write, { skip: "same" });
  await flush();
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, null);
  const t2 = track(syncWeekMemo({ ...B }, g.write, { skip: "same" }));
  await flush();
  assert.equal(t2.settled, false, "skipped로 바로 끝나지 않음");
  dB.resolve(true);
  assert.equal(await p1, "written");
  await flush();
  assert.equal(t2.value, "written");
  assert.equal(g.s.calls.length, 2, "B write 1회");
});

test("skip=newer (v): lastIssued가 있어도 write 0회 skipped, 엔진 값 C 그대로", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const A = rd(60, 0), B = rd(61, 1), C = rd(80, 5);
  assert.equal(await syncWeekMemo(A, write), "written");
  s.memo = C; // 엔진이 더 새 값 C를 기록
  assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.memo, C);
  assert.equal(await syncWeekMemo(B, write), "written", "skipped는 done을 만들지 않음(호출자가 다시 써야 한다고 하면 씀)");
  // lastIssued 없음
  resetWeekMemoSyncForTest();
  const g = fakeStore();
  g.s.memo = C;
  assert.equal(await syncWeekMemo(B, g.write, { skip: "newer" }), "skipped");
  // lastOk=false(실패한 같은 값 뒤)·lastOk=null(진행 중)
  g.s.plan = [false];
  assert.equal(await syncWeekMemo(rd(62, 2), g.write), "failed");
  assert.equal(await syncWeekMemo(rd(62, 2), g.write, { skip: "newer" }), "skipped");
  const d = deferred<boolean>();
  g.s.plan = [d];
  const p = syncWeekMemo(rd(63, 3), g.write);
  await flush();
  const tn = track(syncWeekMemo(rd(63, 3), g.write, { skip: "newer" }));
  d.resolve(false);
  await p;
  await flush();
  assert.equal(tn.value, "skipped");
  assert.equal(g.s.calls.length, 2, "newer 호출은 항상 write 0회");
  assert.deepEqual(g.s.memo, C);
});

test("같은 확인 시각 다른 값: 진행 중·성공 후·실패 후 × 두 순서", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    // 진행 중: Y는 X의 진행 중 Promise에 합류하지 않고 따로 쓴다
    resetWeekMemoSyncForTest();
    let g = fakeStore();
    const d = deferred<boolean>();
    g.s.plan = [d];
    const pX = syncWeekMemo(X, g.write);
    await flush();
    const pY = syncWeekMemo(Y, g.write);
    d.resolve(true);
    assert.deepEqual(await Promise.all([pX, pY]), ["written", "written"]);
    assert.deepEqual(g.s.calls, [X, Y]);
    assert.deepEqual(g.s.memo, Y, "나중에 등록된 값");
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [keyOf(X)]: 1, [keyOf(Y)]: 1 }, "값별 시도 횟수");
    // 성공 후: 다른 값을 성공으로 재사용하지 않음
    resetWeekMemoSyncForTest();
    g = fakeStore();
    assert.equal(await syncWeekMemo(X, g.write), "written");
    assert.equal(await syncWeekMemo(Y, g.write), "written", "reused 아님");
    assert.deepEqual(g.s.memo, Y);
    assert.equal(await syncWeekMemo(X, g.write), "written", "Y를 쓴 뒤 X가 다시 오면 X를 다시 씀(마지막 등록 값)");
    assert.deepEqual(g.s.memo, X);
    // 실패 후: 시도 횟수 공유 없음
    resetWeekMemoSyncForTest();
    g = fakeStore();
    g.s.plan = [false, false, false];
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, g.write), "failed");
    assert.equal(await syncWeekMemo(Y, g.write), "written", "X의 상한이 Y에 번지지 않음");
    assert.deepEqual(g.s.memo, Y);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [keyOf(X)]: 3, [keyOf(Y)]: 1 });
    // 새 확인 시각이면 상한 초기화
    assert.equal(await syncWeekMemo({ ...X, checkedAt: at(1) }, g.write), "written");
  }
});

test("같은 확인 시각 값별 시도 횟수: A 3회 실패→B→A는 더 시도 안 함, 역순도, 새 checkedAt은 초기화", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    s.plan = [false, false, false, false];
    for (let i = 0; i < 3; i++) await syncWeekMemo(X, write);
    assert.equal(await syncWeekMemo(Y, write), "failed", "Y는 1번째 시도(실패)");
    assert.equal(await syncWeekMemo(X, write), "failed");
    assert.equal(s.calls.length, 4, "X는 더 시도하지 않음");
    assert.equal(await syncWeekMemo(Y, write), "written", "Y는 아직 상한 전");
    assert.equal(await syncWeekMemo(X, write), "failed");
    assert.equal(s.calls.length, 5);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [keyOf(X)]: 3, [keyOf(Y)]: 2 });
    assert.equal(await syncWeekMemo({ ...X, checkedAt: at(1) }, write), "written", "더 새 checkedAt에서는 초기화");
    assert.equal(s.calls.length, 6);
  }
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 메모·시도 횟수", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const prev = rd(40, -10);
    s.memo = prev;
    const dA = deferred<boolean>();
    s.plan = [dA];
    const A = rd(50, 0), B = rd(55, 1), C = rd(60, 2);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write);
    const pC = syncWeekMemo(C, write);
    dA.resolve(ok);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [ok ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(s.calls, [A, C], "B는 취소되어 write 0회");
    assert.deepEqual(s.memo, C);
    const snap = weekMemoSyncSnapshotForTest();
    assert.equal(snap.checkedAt, C.checkedAt);
    assert.deepEqual(snap.attempts, { [keyOf(C)]: 1 }, "C 1회, B는 세지 않음");
    assert.deepEqual(snap.lastIssued, C);
    assert.equal(snap.lastOk, true);
    assert.equal(await syncWeekMemo(A, write), "stale", "A 재요청은 낡음");
    assert.equal(await syncWeekMemo(B, write), "stale");
  }
  // C가 쓰기 없는 등록(skip:"newer")이면 대기 중 B는 꺼낼 때 낡아 write 0회, 메모는 A 결과 그대로
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const prev = rd(40, -10);
    s.memo = prev;
    const dA = deferred<boolean>();
    s.plan = [dA];
    const A = rd(50, 0), B = rd(55, 1), C = rd(60, 2);
    const pA = syncWeekMemo(A, write);
    await flush();
    const pB = syncWeekMemo(B, write);
    const pC = syncWeekMemo(C, write, { skip: "newer" });
    dA.resolve(ok);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [ok ? "written" : "failed", "stale", "skipped"]);
    assert.deepEqual(s.calls, [A]);
    assert.deepEqual(s.memo, ok ? A : prev);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, {}, "C 시각으로 넘어가 횟수 0");
  }
});

test("같은 박자에 연달아 들어온 값은 가장 새 값만 쓴다", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const A = rd(61, 0), B = rd(62, 1);
  const pA = syncWeekMemo(A, write);
  const pB = syncWeekMemo(B, write);
  assert.deepEqual(await Promise.all([pA, pB]), ["stale", "written"]);
  assert.deepEqual(s.calls, [B], "낡은 A를 쓰고 바로 덮지 않음");
});

test("대기 중 예약이 등록 변경으로 낡으면 꺼낼 때 write 없이 stale", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const dX = deferred<boolean>();
  s.plan = [dX];
  const X = rd(50, 0), A = rd(61, 1), B = rd(62, 2);
  const pX = syncWeekMemo(X, write);
  await flush();
  const pA = syncWeekMemo(A, write); // 한 칸에서 대기
  const tB = track(syncWeekMemo(B, write, { skip: "newer" })); // 더 새 등록(쓰기 없음)
  await flush();
  assert.equal(tB.settled, false, "skipped도 대기 중인 쓰기가 끝날 때까지 기다림");
  dX.resolve(true);
  assert.equal(await pX, "written");
  assert.equal(await pA, "stale");
  await flush();
  assert.equal(tB.value, "skipped");
  assert.deepEqual(s.calls, [X], "A는 꺼낼 때 낡아 write 0회");
});

// ---------------------------------------------------------------- 실제 writeWeekMemo(다시 읽기 + PATCH/POST)와 이어서

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${WEEKLY_MEMO_LABEL}`;
type HubCall = { method: string; path: string; body?: string; status?: number };
type Gate = { method: string; phase: "before" | "after"; entered: Deferred<void>; release: Deferred<void> };

/** 허브 메모 라벨만 흉내 내는 가짜 GitHub. desc: undefined = 라벨 없음. gate/hang 으로 응답을 늦추거나 멈춘다(signal 을 보고 끊김). */
function hubFake(desc?: string | null) {
  const h = {
    desc: desc as string | null | undefined,
    calls: [] as HubCall[],
    gates: [] as Gate[],
    hangs: [] as string[],
    aborted: 0,
    failPatch: 0,
    failPost: 0,
    getResponse: null as null | (() => Response),
  };
  const abortErr = () => Object.assign(new Error("aborted"), { name: "AbortError" });
  const waitOr = (p: Promise<unknown>, signal?: AbortSignal | null) => !signal ? p : Promise.race([p, new Promise((_, reject) => {
    if (signal.aborted) { h.aborted++; reject(abortErr()); return; }
    signal.addEventListener("abort", () => { h.aborted++; reject(abortErr()); }, { once: true });
  })]);
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const rec: HubCall = { method, path: decodeURIComponent(u.pathname), body: init?.body ? String(init.body) : undefined };
    h.calls.push(rec);
    const hi = h.hangs.indexOf(method);
    if (hi >= 0) { h.hangs.splice(hi, 1); await waitOr(new Promise(() => undefined), init?.signal); }
    const gate = (phase: "before" | "after") => {
      const i = h.gates.findIndex((g) => g.method === method && g.phase === phase);
      if (i < 0) return null;
      const [g] = h.gates.splice(i, 1);
      g.entered.resolve();
      return waitOr(g.release.promise, init?.signal);
    };
    await gate("before");
    let res: Response;
    if (rec.path === MEMO_PATH && method === "GET") res = h.getResponse ? h.getResponse() : h.desc === undefined ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.desc });
    else if (rec.path === MEMO_PATH && method === "PATCH") {
      if (h.failPatch > 0) { h.failPatch--; res = json(500, {}); }
      else if (h.desc === undefined) res = json(404, { message: "Not Found" });
      else { h.desc = JSON.parse(rec.body!).description; res = json(200, {}); }
    } else if (rec.path === `/repos/${HUB_REPO}/labels` && method === "POST") {
      if (h.failPost > 0) { h.failPost--; res = json(500, {}); }
      else { h.desc = JSON.parse(rec.body!).description; res = json(201, {}); }
    } else res = json(404, {});
    rec.status = res.status;
    await gate("after");
    return res;
  }) as typeof fetch;
  const gate = (method: string, phase: "before" | "after" = "before") => {
    const g: Gate = { method, phase, entered: deferred<void>(), release: deferred<void>() };
    h.gates.push(g);
    return { entered: g.entered.promise, release: () => g.release.resolve() };
  };
  const writer = (env: Record<string, string | undefined> = ENV, timeoutMs?: number) =>
    (x: WeekReading, ctx: WeekMemoWriteCtx) => writeWeekMemo(x, env, f, { begin: ctx.begin, timeoutMs });
  const count = (method: string) => h.calls.filter((c) => c.method === method).length;
  const writes = () => h.calls.filter((c) => c.method !== "GET").length;
  return { h, f, gate, writer, count, writes };
}
const staged = { staged: true } as const;

test("실제 쓰기: 쓰기 토큰 없음 → 호출 0회 failed, 쓰기 기록 그대로", async () => {
  resetWeekMemoSyncForTest();
  const g = hubFake();
  const A = rd(61, 0), B = rd(62, 1);
  assert.equal(await syncWeekMemo(A, g.writer(), staged), "written");
  const n = g.h.calls.length;
  assert.equal(await syncWeekMemo(B, g.writer({}), staged), "failed");
  assert.equal(g.h.calls.length, n, "GitHub 호출 0회");
  const snap = weekMemoSyncSnapshotForTest();
  assert.deepEqual(snap.lastIssued, A, "보내기 전 실패는 쓰기 기록을 바꾸지 않음");
  assert.equal(snap.lastOk, true);
  assert.deepEqual(snap.attempts, { [keyOf(B)]: 1 }, "시도로는 셈");
  assert.equal(g.h.desc, weekMemo(A));
});

test("실제 쓰기: PATCH 404 뒤 생성 POST 실패 → failed, 다음 호출에서 재시도", async () => {
  resetWeekMemoSyncForTest();
  const g = hubFake();
  g.h.failPost = 1;
  const A = rd(61, 0);
  assert.equal(await syncWeekMemo(A, g.writer(), staged), "failed");
  assert.deepEqual(g.h.calls.map((c) => [c.method, c.status]), [["GET", 404], ["PATCH", 404], ["POST", 500]]);
  assert.equal(g.h.desc, undefined);
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false);
  assert.equal(await syncWeekMemo(A, g.writer(), staged), "written");
  assert.equal(g.count("POST"), 2);
  assert.equal(g.h.desc, weekMemo(A));
  assert.equal(await syncWeekMemo(A, g.writer(), staged), "reused");
  assert.equal(g.h.calls.length, 6);
});

test("실제 쓰기: 재조회 응답 없음 → 제한 시간 뒤 중단 failed, 대기 중 다음 쓰기와 POST 진행", async () => {
  resetWeekMemoSyncForTest();
  const g = hubFake();
  g.h.hangs.push("GET");
  const X = rd(61, 0), Y = rd(62, 1);
  const pX = syncWeekMemo(X, g.writer(ENV, 30), staged);
  await flush();
  const pY = syncWeekMemo(Y, g.writer(ENV, 30), staged);
  assert.equal(await pX, "failed", "응답 없는 재조회는 제한 시간 뒤 failed");
  assert.equal(g.h.aborted, 1, "가짜 fetch가 signal로 끊김");
  assert.equal(await pY, "written", "대기 중이던 다음 쓰기가 진행");
  assert.deepEqual(g.h.calls.map((c) => c.method), ["GET", "GET", "PATCH", "POST"]);
  assert.equal(g.h.desc, weekMemo(Y));
  assert.deepEqual(weekMemoSyncSnapshotForTest().lastIssued, Y);
});

test("실제 쓰기: PATCH 응답 없음 → 제한 시간 뒤 중단 failed, POST 안 보냄", async () => {
  resetWeekMemoSyncForTest();
  const old = weekMemo(rd(50, -10));
  const g = hubFake(old);
  g.h.hangs.push("PATCH");
  const X = rd(61, 0);
  assert.equal(await syncWeekMemo(X, g.writer(ENV, 30), staged), "failed");
  assert.equal(g.h.aborted, 1);
  assert.equal(g.count("POST"), 0, "라벨이 있는지 모르니 만들지 않음");
  assert.equal(g.h.desc, old);
  const snap = weekMemoSyncSnapshotForTest();
  assert.deepEqual(snap.lastIssued, X, "PATCH를 보낸 뒤라 쓰기 기록은 남음");
  assert.equal(snap.lastOk, false);
  assert.equal(await syncWeekMemo(X, g.writer(ENV, 30), staged), "written", "다음 요청에서 재시도");
});

test("실제 쓰기: 재조회에서 더 새 허브 값 → skipped, done·쓰기 기록·시도 횟수 그대로, 같은 값 다시 요청", async () => {
  resetWeekMemoSyncForTest();
  const g = hubFake();
  const P = rd(50, -1), A = rd(61, 0), C = rd(80, 5);
  assert.equal(await syncWeekMemo(P, g.writer(), staged), "written");
  const before = weekMemoSyncSnapshotForTest();
  g.h.desc = weekMemo(C); // 엔진이 더 새 C를 기록
  const w = g.writes();
  assert.equal(await syncWeekMemo(A, g.writer(), staged), "skipped");
  let snap = weekMemoSyncSnapshotForTest();
  assert.deepEqual(snap.lastIssued, before.lastIssued, "쓰기 기록 그대로");
  assert.equal(snap.lastOk, true);
  assert.deepEqual(snap.attempts, {}, "시도 횟수 그대로(0)");
  assert.equal(await syncWeekMemo(A, g.writer(), staged), "skipped", "done이 아니므로 reused가 아니라 다시 확인 → 다시 보존");
  snap = weekMemoSyncSnapshotForTest();
  assert.deepEqual(snap.attempts, {});
  assert.equal(g.writes(), w, "PATCH·POST 0회");
  assert.equal(g.h.desc, weekMemo(C));
});

test("실제 쓰기: 대기 중 엔진 갱신 → 대기하던 쓰기는 PATCH 0회", async () => {
  resetWeekMemoSyncForTest();
  const g = hubFake(weekMemo(rd(40, -10)));
  const X = rd(50, 0), A = rd(61, 1), C = rd(80, 5);
  const gx = g.gate("PATCH", "after"); // X의 PATCH는 반영된 뒤 응답이 늦음
  const pX = syncWeekMemo(X, g.writer(), staged);
  await gx.entered;
  const pA = syncWeekMemo(A, g.writer(), staged); // 대기
  g.h.desc = weekMemo(C); // 대기 중 엔진 갱신
  gx.release();
  assert.equal(await pX, "written");
  assert.equal(await pA, "skipped");
  assert.equal(g.count("PATCH"), 1, "A는 PATCH 0회");
  assert.equal(g.h.desc, weekMemo(C));
  // 대기 중 엔진 갱신 뒤 같은 값 다시 요청: 생략은 done이 아니므로 reused가 아니라 다시 확인 → 다시 보존
  assert.equal(await syncWeekMemo(A, g.writer(), staged), "skipped");
  assert.equal(g.count("PATCH"), 1, "다시 요청해도 PATCH 1회 그대로");
  assert.equal(weekMemoSyncSnapshotForTest().attempts[keyOf(A)] ?? 0, 0, "A 시도 횟수 0");
  assert.equal(g.h.desc, weekMemo(C));
});

test("skip=same 생략: A 성공 뒤 같은 값 A'(더 새 시각)는 쓰기 없이 skipped", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const A = rd(61, 0), A2 = rd(61, 1);
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(A2, write, { skip: "same" }), "skipped", "lastOk=true이고 lastIssued와 같은 값");
  assert.equal(s.calls.length, 1, "write 수 그대로");
  assert.equal(weekMemoSyncSnapshotForTest().checkedAt, A2.checkedAt, "생략해도 최신 확인 시각은 등록");
});

test("skip=same 생략도 대기 중인 쓰기가 끝난 뒤 settle(lastIssued 있음·없음)", async () => {
  for (const withPrev of [true, false]) {
    resetWeekMemoSyncForTest();
    const g = hubFake(weekMemo(rd(50, -10)));
    const A = rd(61, 0), X = rd(70, 1), A2 = rd(61, 2);
    if (withPrev) assert.equal(await syncWeekMemo(A, g.writer(), staged), "written");
    const gx = g.gate("GET");
    const pX = syncWeekMemo(X, g.writer(), staged);
    await gx.entered; // X가 쓰기 직전 다시 읽는 중(아직 보내기 전이라 쓰기 기록은 그대로)
    const t = track(syncWeekMemo(A2, g.writer(), { skip: "same", staged: true }));
    await flush();
    assert.equal(t.settled, false, `${withPrev ? "lastIssued=A" : "lastIssued 없음"}: X가 끝나기 전에는 settle 하지 않음`);
    gx.release();
    assert.equal(await pX, "stale", "X는 더 새 A2 등록으로 PATCH 직전 취소");
    await flush();
    assert.equal(t.value, "skipped");
    assert.equal(g.count("PATCH"), withPrev ? 1 : 0);
  }
});

test("staged가 아닌 쓰기가 skipped·stale을 돌려주면 쓰기 기록은 그대로", async () => {
  for (const res of ["skipped", "stale"] as const) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const A = rd(61, 0), B = rd(62, 1), A2 = rd(61, 2);
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, async () => res), res);
    const snap = weekMemoSyncSnapshotForTest();
    assert.deepEqual(snap.lastIssued, A, `${res}: lastIssued 그대로`);
    assert.equal(snap.lastOk, true, `${res}: lastOk 그대로`);
    assert.deepEqual(snap.attempts, {}, `${res}: 시도로 세지 않음`);
    assert.equal(await syncWeekMemo(A2, write, { skip: "same" }), "skipped", "A와 같은 값은 여전히 생략");
    assert.equal(s.calls.length, 1);
  }
});

test("실제 쓰기: A 재조회 지연 중 B same 등록 → A PATCH 0회, 메모 보존", async () => {
  resetWeekMemoSyncForTest();
  const memo = weekMemo(rd(60, -1));
  const g = hubFake(memo);
  const A = rd(61, 0), B = rd(60, 1);
  const ga = g.gate("GET");
  const pA = syncWeekMemo(A, g.writer(), staged);
  await ga.entered;
  const pB = syncWeekMemo(B, g.writer(), { skip: "same", staged: true });
  ga.release();
  assert.equal(await pA, "stale", "다시 읽기가 끝난 뒤 PATCH 직전 재검사로 취소");
  assert.equal(await pB, "skipped");
  assert.equal(g.writes(), 0, "PATCH·POST 0회");
  assert.equal(g.h.desc, memo);
  assert.equal(weekMemoSyncSnapshotForTest().lastIssued, null);
});

test("실제 쓰기: 재조회 200 이상 응답(description 없음·타입 틀림·JSON 예외·잘못된 메모) → 쓰기 0회 failed", async () => {
  const json = (j: unknown) => () => new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
  const cases: [string, () => Response][] = [
    ["description 키 없음", json({ name: WEEKLY_MEMO_LABEL })],
    ["description 숫자", json({ name: WEEKLY_MEMO_LABEL, description: 5 })],
    ["description 배열", json({ name: WEEKLY_MEMO_LABEL, description: ["x"] })],
    ["본문 null", json(null)],
    ["JSON 예외", () => new Response("not json{", { status: 200, headers: { "content-type": "application/json" } })],
    ["잘린 메모", json({ description: weekMemo(rd(50, -1)).slice(0, 20) })],
    ["잘못된 메모", json({ description: "garbage" })],
    ["공백만 있는 설명(비어 있지 않음)", json({ description: "   " })],
    ["500", () => new Response("{}", { status: 500 })],
  ];
  for (const [name, res] of cases) {
    resetWeekMemoSyncForTest();
    const g = hubFake();
    g.h.getResponse = res;
    assert.equal(await syncWeekMemo(rd(61, 0), g.writer(), staged), "failed", name);
    assert.equal(g.writes(), 0, `${name}: PATCH·POST 0회`);
    const snap = weekMemoSyncSnapshotForTest();
    assert.equal(snap.lastIssued, null, `${name}: 쓰기 기록 그대로`);
    assert.deepEqual(snap.attempts, { [keyOf(rd(61, 0))]: 1 });
  }
});

test("실제 쓰기: 404·빈 설명·null 설명은 메모 없음으로 1회 쓰고, 지난 메모는 덮어씀", async () => {
  const A = rd(61, 0);
  const expired = weekMemo({ pct: 90, resetsAt: at(-3 * 24 * 60), checkedAt: at(-8 * 24 * 60) });
  for (const [name, desc, patch, post] of [["404", undefined, 1, 1], ["빈 설명", "", 1, 0], ["null 설명", null, 1, 0], ["지난 메모", expired, 1, 0]] as const) {
    resetWeekMemoSyncForTest();
    const g = hubFake(desc);
    assert.equal(await syncWeekMemo(A, g.writer(), staged), "written", name);
    assert.equal(g.count("PATCH"), patch, `${name}: PATCH`);
    assert.equal(g.count("POST"), post, `${name}: POST`);
    assert.equal(g.h.desc, weekMemo(A));
  }
});

test("실제 쓰기: 허브 메모 확인 시각이 같으면 더 새것이 아니라 같음 — 덮어쓰기 진행", async () => {
  resetWeekMemoSyncForTest();
  const g = hubFake(weekMemo(rd(70, 0)));
  const A = rd(61, 0);
  assert.equal(await syncWeekMemo(A, g.writer(), staged), "written");
  assert.equal(g.count("PATCH"), 1);
  assert.equal(g.h.desc, weekMemo(A));
  // 1ms 더 새로우면 보존
  resetWeekMemoSyncForTest();
  const newer = weekMemo({ pct: 70, resetsAt: RESET, checkedAt: new Date(Date.parse(at(0)) + 1000).toISOString() });
  const g2 = hubFake(newer);
  assert.equal(await syncWeekMemo(A, g2.writer(), staged), "skipped");
  assert.equal(g2.h.desc, newer);
});

test("실제 쓰기: 재조회 중인 같은 값은 합류해 같은 결과", async () => {
  resetWeekMemoSyncForTest();
  const g = hubFake();
  const A = rd(61, 0);
  const ga = g.gate("GET");
  const p1 = syncWeekMemo(A, g.writer(), staged);
  await ga.entered;
  const p2 = syncWeekMemo({ ...A }, g.writer(), staged);
  const p3 = syncWeekMemo({ ...A }, g.writer(), { skip: "same", staged: true });
  ga.release();
  assert.deepEqual(await Promise.all([p1, p2, p3]), ["written", "written", "written"]);
  assert.equal(g.count("GET"), 1);
  assert.equal(g.count("PATCH"), 1);
});

test("실제 쓰기: 취소됐지만 아직 목록에서 안 지워진 한 박자 — 같은 값은 취소된 작업에 합류하지 않음(박자 0·1·2)", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  for (const n of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const g = hubFake(weekMemo(rd(50, -10)));
    const ga = g.gate("GET");
    let a2Started!: (p: Promise<WeekMemoSyncOutcome>) => void;
    const a2 = new Promise<Promise<WeekMemoSyncOutcome>>((r) => { a2Started = r; });
    // A의 begin()이 false(취소 확정)를 준 바로 그 순간부터 await n번 뒤에 같은 값 A를 다시 부른다 — 아직 running 에서 안 지워진 한 박자
    const spy = (x: WeekReading, ctx: WeekMemoWriteCtx) => writeWeekMemo(x, ENV, g.f, {
      begin: () => {
        const ok = ctx.begin();
        if (!ok) {
          let p: Promise<unknown> = Promise.resolve();
          if (n === 0) a2Started(syncWeekMemo({ ...A }, g.writer(), staged));
          else { for (let i = 1; i < n; i++) p = p.then(() => undefined); void p.then(() => a2Started(syncWeekMemo({ ...A }, g.writer(), staged))); }
        }
        return ok;
      },
    });
    const pA = syncWeekMemo(A, spy, staged);
    await ga.entered;
    const pB = syncWeekMemo(B, g.writer(), { skip: "newer", staged: true }); // 같은 시각 다른 값 등록 → A는 begin()에서 취소됨
    ga.release();
    const pA2 = await a2;
    const [a, b, a2r] = await Promise.all([pA, pB, pA2]);
    assert.equal(a, "stale", `박자 ${n}: A는 취소`);
    assert.equal(b, "skipped");
    assert.equal(a2r, "written", `박자 ${n}: 취소된 A에 합류해 stale을 받으면 안 됨`);
    assert.equal(g.h.desc, weekMemo(A), `박자 ${n}: 마지막에 부른 A가 남음`);
    assert.equal(g.count("PATCH"), 1, `박자 ${n}: A 실제 쓰기 1회`);
  }
});

test("A·B·A 예약이 모두 더 새 등록으로 낡으면 셋 다 stale, 쓰기 0회(박자 0·1·2)", async () => {
  for (const g1 of [0, 1, 2]) for (const g2 of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const dX = deferred<boolean>();
    s.plan = [dX];
    const X = rd(40, -1), A = rd(61, 0), B = rd(60, 0), D = rd(70, 1);
    const pX = syncWeekMemo(X, write);
    await flush();
    const gap = async (k: number) => { for (let i = 0; i < k; i++) await Promise.resolve(); };
    const pA = syncWeekMemo(A, write);
    await gap(g1);
    const pB = syncWeekMemo(B, write);
    await gap(g2);
    const pA2 = syncWeekMemo({ ...A }, write);
    const pD = syncWeekMemo(D, write, { skip: "newer" });
    dX.resolve(true);
    assert.deepEqual(await Promise.all([pX, pA, pB, pA2, pD]), ["written", "stale", "stale", "stale", "skipped"], `박자 ${g1}/${g2}`);
    assert.deepEqual(s.calls, [X], `박자 ${g1}/${g2}: A·B·A 쓰기 0회`);
  }
});

test("아주 큰 값·아주 작은 값: NaN·Infinity·날짜 범위 밖은 쓰기 0회 failed, Number.MAX_VALUE는 100%로, 소수 한 자리는 같은 값", async () => {
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  const bad: WeekReading[] = [
    { ...rd(61, 0), pct: Number.NaN },
    { ...rd(61, 0), pct: Number.POSITIVE_INFINITY },
    { ...rd(61, 0), pct: Number.NEGATIVE_INFINITY },
    { ...rd(61, 0), checkedAt: "+275760-09-13T00:00:00.001Z" }, // Date 최대(8.64e15ms) + 1ms
    { ...rd(61, 0), resetsAt: "not a date" },
    { ...rd(61, 0), checkedAt: "" },
  ];
  for (const r of bad) assert.equal(await syncWeekMemo(r, write), "failed", JSON.stringify(r));
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncSnapshotForTest().checkedAt, null, "무효 값은 등록도 하지 않음");
  // 실제 쓰기도 무효 확인 시각이면 호출 0회
  const g = hubFake();
  assert.equal(await writeWeekMemo({ ...rd(61, 0), checkedAt: "+275760-09-13T00:00:00.001Z" }, ENV, g.f), "failed");
  assert.equal(g.h.calls.length, 0);
  // 아주 큰 pct 는 메모에서 100%로 눌림(넘침 없음), 날짜 최댓값 경계는 유효
  const huge: WeekReading = { pct: Number.MAX_VALUE, resetsAt: RESET, checkedAt: new Date(8.64e15).toISOString() };
  assert.equal(await syncWeekMemo(huge, g.writer(), staged), "written");
  assert.match(g.h.desc!, /^7일 100% · /);
  // 아주 작은 값·소수: 0과 60.1은 그대로, 같은 소수 값은 같은 값으로 보고 reused
  resetWeekMemoSyncForTest();
  const f2 = fakeStore();
  assert.equal(await syncWeekMemo({ ...rd(0, 0), pct: Number.MIN_VALUE }, f2.write), "written");
  assert.equal(await syncWeekMemo({ ...rd(60.1, 1) }, f2.write), "written");
  assert.equal(await syncWeekMemo({ ...rd(60.1, 1), pct: 60.1 }, f2.write), "reused");
  assert.equal(f2.s.calls.length, 2);
});

test("실제 쓰기: 같은 값 A·다른 값 B·A 다시 — 네 때 × 모든 순서 × 박자 0·1·2", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  const gap = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  const ok: Record<string, readonly WeekMemoSyncOutcome[]> = { A: ["written", "stale", "failed"], B: ["written", "stale"], A2: ["written", "reused"] };
  for (const phase of ["queued", "running", "succeeded", "failed"] as const) {
    for (const g1 of [0, 1, 2]) for (const g2 of [0, 1, 2]) {
      const label = `${phase} gap ${g1}/${g2}`;
      resetWeekMemoSyncForTest();
      const g = hubFake(weekMemo(rd(50, -10)));
      let pA: Promise<WeekMemoSyncOutcome>;
      let release = () => undefined as void;
      if (phase === "queued") pA = syncWeekMemo(A, g.writer(), staged);
      else if (phase === "running") {
        const ga = g.gate("PATCH");
        release = ga.release;
        pA = syncWeekMemo(A, g.writer(), staged);
        await ga.entered;
      } else {
        if (phase === "failed") g.h.failPatch = 1;
        pA = Promise.resolve(await syncWeekMemo(A, g.writer(), staged));
      }
      await gap(g1);
      const pB = syncWeekMemo(B, g.writer(), staged);
      await gap(g2);
      const pA2 = syncWeekMemo({ ...A }, g.writer(), staged);
      release();
      const [a, b, a2] = await Promise.all([pA, pB, pA2]);
      await awaitWeekMemoIdle();
      assert.ok(ok.A.includes(a), `${label}: A=${a}`);
      assert.ok(ok.B.includes(b), `${label}: B=${b}`);
      assert.ok(ok.A2.includes(a2), `${label}: A2=${a2}`);
      assert.equal(g.h.desc, weekMemo(A), `${label}: 마지막에 부른 값 A가 남음`);
      const done = g.h.calls.filter((c) => (c.method === "PATCH" || c.method === "POST") && c.status! < 300).map((c) => JSON.parse(c.body!).description);
      for (let i = 1; i < done.length; i++) assert.notEqual(done[i], done[i - 1], `${label}: 같은 값 연속 실제 쓰기 없음 ${JSON.stringify(done)}`);
      if (phase === "queued" || phase === "running") assert.deepEqual(done, [weekMemo(A)], `${label}: A 실제 쓰기 1회, B 0회`);
    }
  }
});
