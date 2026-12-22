// 2.104.6 재발 방지: 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
// 쓰기 실패 → 다음 요청에서 다시(같은 값은 첫 시도 포함 3회까지), 쓰기는 한 번에 하나씩 순서대로(낡은 값이 새 값을 덮지 않음),
// 더 새 허브 메모(엔진이 쓴 값)는 덮지 않음, 생략(skipped)은 성공(done)이 아님.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncSnapshotForTest, type WeekMemoSyncOutcome, type WeekMemoWriteCtl } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
const iso = (min: number) => new Date(NOW + min * 60_000).toISOString();
const rd = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: iso(min) });
const keyOf = (r: WeekReading) => `${r.pct}@${new Date(Date.parse(r.resetsAt)).toISOString()}`;

/** 마이크로태스크와 setImmediate까지 다 돌린다. */
const flush = () => new Promise<void>((r) => setImmediate(r));
const ticks = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
function track<T>(p: Promise<T>) {
  const o: { done: boolean; value?: T } = { done: false };
  void p.then((v) => { o.done = true; o.value = v; });
  return o;
}

type Res = boolean | "written" | "skipped" | "failed" | "throw";
type Step = Res | ReturnType<typeof deferred<Res>>;

/** 가짜 쓰기: 실제 쓰기(바깥 호출)를 시작하는 순간 ctl.begin()을 부르고, plan에 따라 결과를 낸다. last = 가짜 저장소에 남은 값. */
function fakeStore() {
  const s = {
    last: null as WeekReading | null,
    calls: [] as WeekReading[],
    running: 0,
    maxRunning: 0,
    plan: [] as Step[],
    write: async (r: WeekReading, ctl: WeekMemoWriteCtl): Promise<boolean | "written" | "skipped" | "failed"> => {
      s.calls.push(r);
      s.running++;
      s.maxRunning = Math.max(s.maxRunning, s.running);
      try {
        const step = s.plan.length ? s.plan.shift()! : true;
        if (!ctl.begin()) return "skipped";
        const v: Res = typeof step === "object" ? await step.promise : step;
        if (v === "throw") throw new Error("boom");
        if (v === true || v === "written") s.last = r;
        return v;
      } finally {
        s.running--;
      }
    },
  };
  return s;
}

test.beforeEach(() => resetWeekMemoSyncForTest());

test("false 3회 뒤 4번째 호출은 write 0회 failed", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const s = fakeStore();
  const a = rd(61, -1);
  s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(a, s.write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(a, s.write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
  // 경계: 3번째(마지막) 시도가 성공하면 written, 그 뒤 reused
  resetWeekMemoSyncForTest();
  const t = fakeStore();
  t.plan.push(false, false, true);
  assert.deepEqual([await syncWeekMemo(a, t.write), await syncWeekMemo(a, t.write), await syncWeekMemo(a, t.write)], ["failed", "failed", "written"]);
  assert.equal(await syncWeekMemo(a, t.write), "reused");
  assert.equal(t.calls.length, 3);
});

test("실패 뒤 같은 checkedAt 다시 부르면 write 2번째 호출, 성공 뒤엔 reused", async () => {
  const s = fakeStore();
  const a = rd(61, -1);
  s.plan.push(false, true);
  assert.equal(await syncWeekMemo(a, s.write), "failed");
  assert.equal(await syncWeekMemo(a, s.write), "written");
  assert.equal(s.calls.length, 2);
  assert.equal(await syncWeekMemo(a, s.write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 호출 0회");
  assert.deepEqual(s.last, a);
});

test("write가 throw해도 failed이고 다음 호출에서 재시도", async () => {
  const s = fakeStore();
  const a = rd(61, -1);
  s.plan.push("throw", true);
  assert.equal(await syncWeekMemo(a, s.write), "failed");
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false, "실제 쓰기 중 throw는 실패 기록");
  assert.equal(await syncWeekMemo(a, s.write), "written");
  assert.equal(s.calls.length, 2);
});

test("더 새 checkedAt이면 시도 횟수 새로 시작", async () => {
  const s = fakeStore();
  s.plan.push(false, false, false);
  for (let i = 0; i < 4; i++) await syncWeekMemo(rd(61, -2), s.write);
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(rd(61, -1), s.write), "written", "3회 실패한 뒤 새 checkedAt은 write 호출");
  assert.equal(s.calls.length, 4);
});

test("동시 두 호출(같은 checkedAt) → write 1회, 둘 다 written", async () => {
  const s = fakeStore();
  const a = rd(61, -1);
  assert.deepEqual(await Promise.all([syncWeekMemo(a, s.write), syncWeekMemo(a, s.write)]), ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("순서: 낡은 A 쓰기 지연 중 새 B → write 순서 A→B, 마지막 B, 동시 실행 없음", async () => {
  const s = fakeStore();
  const A = rd(61, -2), B = rd(62, -1);
  const dA = deferred<Res>();
  s.plan.push(dA);
  const pA = syncWeekMemo(A, s.write);
  await flush();
  assert.equal(s.calls.length, 1, "A 쓰기 시작");
  const pB = syncWeekMemo(B, s.write);
  await flush();
  assert.equal(s.calls.length, 1, "A가 끝나기 전엔 B를 쓰지 않음");
  dA.resolve(true);
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.last, B);
  assert.equal(s.maxRunning, 1);
});

test("낡은 값 배제: B 처리 뒤 A는 write 0회 stale", async () => {
  const s = fakeStore();
  const A = rd(61, -2), B = rd(62, -1);
  assert.equal(await syncWeekMemo(B, s.write), "written");
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.last, B);
});

test("A가 예약 대기 중(write 전)에 B가 오면 A는 write 없이 stale", async () => {
  const s = fakeStore();
  const X = rd(60, -3), A = rd(61, -2), B = rd(62, -1);
  const dX = deferred<Res>();
  s.plan.push(dX);
  const pX = syncWeekMemo(X, s.write);
  await flush(); // X 실행 중 → A는 한 칸 예약
  const pA = syncWeekMemo(A, s.write);
  await flush();
  const pB = syncWeekMemo(B, s.write);
  dX.resolve(true);
  assert.deepEqual(await Promise.all([pX, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(s.calls, [X, B], "A는 write 0회");
  assert.deepEqual(s.last, B);
});

test("대기 중 A 뒤 더 새 B가 생략(same)으로 등록되면 A는 write 함수도 부르지 않음", async () => {
  const s = fakeStore();
  const X = rd(60, -3), A = rd(61, -2), B = rd(60, -1);
  const dX = deferred<Res>();
  s.plan.push(dX);
  const pX = syncWeekMemo(X, s.write);
  await flush();
  const pA = syncWeekMemo(A, s.write); // 한 칸 예약
  await flush();
  const pB = syncWeekMemo(B, s.write, { skip: "same" }); // 쓰기 없이 최신 확인 시각만 등록(lastIssued=X, lastOk=null이라 생략 안 됨 → 쓰기)
  dX.resolve(true);
  assert.deepEqual(await Promise.all([pX, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(s.calls, [X, B], "A는 꺼낼 때 이미 낡아 write 0회");
  // 생략으로 끝나는 B: 대기 중 A는 꺼낼 때 걸러져 write 함수를 부르지 않음
  resetWeekMemoSyncForTest();
  const t = fakeStore();
  const dY = deferred<Res>();
  t.plan.push(dY);
  const Y = rd(60, -4);
  const pY = syncWeekMemo(Y, t.write);
  await flush();
  const pA2 = syncWeekMemo(A, t.write);
  await flush();
  // A가 한 칸에서 기다리는 중에 더 새 B가 쓰기 없이 등록만 됨(newer)
  const pB2 = syncWeekMemo(B, t.write, { skip: "newer" });
  dY.resolve(true);
  assert.deepEqual(await Promise.all([pY, pA2, pB2]), ["written", "stale", "skipped"]);
  assert.deepEqual(t.calls, [Y], "A는 write 함수 호출 0회");
});

test("취소된 예약이 지워지기 전 한 박자: A·B·A(await 0·1·2) — 취소된 예약에 합류하지 않음", async () => {
  for (const gap of [0, 1, 2]) {
    // (a) 더 새 N이 이미 등록·실행 중: 낡은 A·B·A는 셋 다 stale, 쓰기 0회
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const dN = deferred<Res>();
    s.plan.push(dN);
    const N = rd(70, 0), A = rd(61, -2), B = rd(62, -1);
    const pN = syncWeekMemo(N, s.write);
    await flush();
    const outs: Promise<WeekMemoSyncOutcome>[] = [syncWeekMemo(A, s.write)];
    await ticks(gap);
    outs.push(syncWeekMemo(B, s.write));
    await ticks(gap);
    outs.push(syncWeekMemo(A, s.write));
    dN.resolve(true);
    assert.deepEqual(await Promise.all(outs), ["stale", "stale", "stale"], `gap${gap}`);
    assert.equal(await pN, "written");
    assert.deepEqual(s.calls, [N], `gap${gap}: 낡은 값 쓰기 0회`);
    // (b) 같은 확인 시각: 예약 A가 B에 밀려 취소된 직후 다시 온 A는 취소된 예약에 붙지 않고 새로 예약해 씀
    resetWeekMemoSyncForTest();
    const t = fakeStore();
    const dX = deferred<Res>();
    t.plan.push(dX);
    const X = rd(60, -3), A2 = rd(61, -1), B2 = rd(62, -1);
    const pX = syncWeekMemo(X, t.write);
    await flush();
    const o: Promise<WeekMemoSyncOutcome>[] = [syncWeekMemo(A2, t.write)];
    await ticks(gap);
    o.push(syncWeekMemo(B2, t.write)); // A 예약 취소
    await ticks(gap);
    o.push(syncWeekMemo(A2, t.write)); // 취소된 A에 합류하면 영영 안 써짐
    dX.resolve(true);
    assert.deepEqual(await Promise.all(o), ["stale", "stale", "written"], `gap${gap}`);
    assert.equal(await pX, "written");
    assert.deepEqual(t.calls, [X, A2], `gap${gap}`);
    assert.deepEqual(t.last, A2);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [keyOf(A2)]: 1 }, `gap${gap}: 취소된 예약은 횟수에 안 셈`);
  }
});

test("숫자 경계: 아주 큰·작은 pct와 확인 시각 범위 끝 — 넘침 없이 값별로 따로, 범위 밖·읽을 수 없는 값은 안전하게", async () => {
  const s = fakeStore();
  const big = rd(Number.MAX_VALUE, -1), big2 = rd(1e308, -1), tiny = rd(5e-324, -1), zero = rd(0, -1);
  s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(big, s.write), "failed");
  assert.equal(await syncWeekMemo(big, s.write), "failed", "MAX_VALUE 상한");
  assert.equal(await syncWeekMemo(big2, s.write), "written", "1e308은 MAX_VALUE와 다른 값(횟수 따로)");
  assert.equal(await syncWeekMemo(tiny, s.write), "written");
  assert.equal(await syncWeekMemo(zero, s.write), "written", "5e-324와 0은 다른 값");
  // 소수 정밀도: 60.1과 60.10000000000001은 다른 값, 0.1+0.2는 자기 자신과 같은 값(reused)
  assert.equal(await syncWeekMemo(rd(60.1, -1), s.write), "written");
  assert.equal(await syncWeekMemo(rd(60.10000000000001, -1), s.write), "written");
  const fp = rd(0.1 + 0.2, -1);
  assert.equal(await syncWeekMemo(fp, s.write), "written");
  assert.equal(await syncWeekMemo({ ...fp }, s.write), "reused");
  // 읽을 수 없는 resetsAt도 던지지 않고 그대로 키로 씀
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: "x", checkedAt: iso(-1) }, s.write), "written");
  // 확인 시각: Date 범위 끝(8.64e15ms)은 받고, 1ms 넘으면 failed·write 0
  resetWeekMemoSyncForTest();
  const u = fakeStore();
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.001Z" }, u.write), "failed");
  assert.equal(u.calls.length, 0);
  assert.equal(weekMemoSyncSnapshotForTest().cur, null);
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.000Z" }, u.write), "written");
  assert.equal(weekMemoSyncSnapshotForTest().cur, "+275760-09-13T00:00:00.000Z");
  assert.equal(await syncWeekMemo(rd(62, -1), u.write), "stale", "범위 끝 뒤의 보통 시각은 낡음");
});

test("같은 박자에 연달아 들어온 값은 가장 새 값만 쓴다", async () => {
  const s = fakeStore();
  const A = rd(61, -2), B = rd(62, -1);
  const pA = syncWeekMemo(A, s.write);
  const pB = syncWeekMemo(B, s.write);
  assert.deepEqual(await Promise.all([pA, pB]), ["stale", "written"]);
  assert.deepEqual(s.calls, [B], "낡은 A를 쓰고 바로 덮지 않음");
});

test("상한: B 3회 실패 뒤 낡은 A는 stale이고 B 횟수·상태 그대로", async () => {
  const s = fakeStore();
  const A = rd(61, -2), B = rd(62, -1);
  s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, s.write), "failed");
  const before = weekMemoSyncSnapshotForTest();
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.deepEqual(weekMemoSyncSnapshotForTest(), before);
  assert.equal(before.attempts[keyOf(B)], 3);
  assert.equal(await syncWeekMemo(B, s.write), "failed", "B는 여전히 상한");
  assert.equal(s.calls.length, 3);
});

async function staleWaitsForNewer(outcome: boolean) {
  {
    const s = fakeStore();
    const A = rd(61, -2), B = rd(62, -1);
    const dB = deferred<Res>();
    s.plan.push(dB);
    const pB = syncWeekMemo(B, s.write);
    await flush();
    const a = track(syncWeekMemo(A, s.write));
    await flush();
    assert.equal(a.done, false, "B write가 풀리기 전엔 settle 안 함");
    dB.resolve(outcome);
    await pB;
    await flush();
    assert.equal(a.done, true);
    assert.equal(a.value, "stale");
    assert.equal(s.calls.length, 1);
  }
}
test("stale도 최신 쓰기를 기다림: B 성공 뒤에 settle", () => staleWaitsForNewer(true));
test("stale도 최신 쓰기를 기다림: B 실패 뒤에 settle", () => staleWaitsForNewer(false));

test("awaitWeekMemoIdle: 쓰기 지연 중엔 settle 안 함, 성공·실패 뒤 settle, 쓰기 없으면 즉시", async () => {
  const idle0 = track(awaitWeekMemoIdle());
  await flush();
  assert.equal(idle0.done, true, "쓰기 없으면 즉시");
  for (const outcome of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const d = deferred<Res>();
    s.plan.push(d);
    const p = syncWeekMemo(rd(61, -1), s.write);
    await flush();
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.done, false);
    d.resolve(outcome);
    await p;
    await flush();
    assert.equal(idle.done, true);
  }
  // throw도 reject 없이 settle
  resetWeekMemoSyncForTest();
  const s = fakeStore();
  const d = deferred<Res>();
  s.plan.push(d);
  const p = syncWeekMemo(rd(61, -1), s.write);
  const idle = awaitWeekMemoIdle();
  d.resolve("throw");
  assert.equal(await p, "failed");
  await idle;
});

test("awaitWeekMemoIdle: 부른 뒤 들어온 쓰기는 기다리지 않는다", async () => {
  const s = fakeStore();
  const dA = deferred<Res>(), dB = deferred<Res>();
  s.plan.push(dA, dB);
  const pA = syncWeekMemo(rd(61, -2), s.write);
  await flush();
  const idle = track(awaitWeekMemoIdle());
  const pB = syncWeekMemo(rd(62, -1), s.write);
  await flush();
  dA.resolve(true);
  await pA;
  await flush();
  assert.equal(idle.done, true, "부른 때의 A만 기다림(뒤에 온 B 때문에 늘어나지 않음)");
  assert.equal(s.calls.length, 2, "B는 진행 중");
  dB.resolve(true);
  await pB;
});

test("skip=same (i): 새 B 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const s = fakeStore(); // 저장된 메모 60% 가정
  const A = rd(61, -2), B = rd(60, -1);
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(B, s.write), "written", "생략 뒤 skip 없는 같은 B는 reused가 아니라 write");
  assert.equal(s.calls.length, 1);
});

test("skip=same (ii): A 쓰기 지연 중 B(same) → A→B, 마지막 B", async () => {
  const s = fakeStore();
  const A = rd(61, -2), B = rd(60, -1);
  const dA = deferred<Res>();
  s.plan.push(dA);
  const pA = syncWeekMemo(A, s.write);
  await flush();
  const pB = syncWeekMemo(B, s.write, { skip: "same" });
  await flush();
  dA.resolve(true);
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.last, B);
});

test("skip=same (iii): A 성공 뒤 B(same)도 write", async () => {
  const s = fakeStore();
  const A = rd(61, -2), B = rd(60, -1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.last, B);
});

test("skip=same (iv): 복구 쓰기 실패 뒤 same 재요청은 다시 write, 진행 중 same은 합류", async () => {
  const s = fakeStore(); // 메모 60% 가정
  const A = rd(61, -2), B = rd(60, -1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  s.plan.push(false);
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "failed");
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false);
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "written", "lastOk=false면 생략하지 않음");
  assert.equal(s.calls.length, 3);
  assert.deepEqual(s.last, B);
  // 같은 값 B의 앞선 쓰기가 진행 중(lastOk=null)이면 생략이 아니라 합류
  resetWeekMemoSyncForTest();
  const t = fakeStore();
  const d = deferred<Res>();
  t.plan.push(d);
  const p1 = syncWeekMemo(B, t.write);
  await flush();
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, null);
  const p2 = track(syncWeekMemo(B, t.write, { skip: "same" }));
  await flush();
  assert.equal(p2.done, false, "생략으로 바로 끝나지 않음");
  d.resolve(true);
  assert.equal(await p1, "written");
  await flush();
  assert.equal(p2.value, "written");
  assert.equal(t.calls.length, 1);
});

test("건너뛸지는 부른 때 상태로: 같은 값 앞 쓰기가 진행 중이면 same이어도 생략하지 않는다", async () => {
  const s = fakeStore();
  const A = rd(60, -2), B = rd(60, -1); // 값 같고 B가 더 새 확인 시각
  const dA = deferred<Res>();
  s.plan.push(dA);
  const pA = syncWeekMemo(A, s.write);
  await flush();
  const pB = syncWeekMemo(B, s.write, { skip: "same" }); // 부른 때 lastOk=null
  dA.resolve(true); // A가 나중에 성공해도
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
});

test("skip=newer (v): lastIssued가 있어도 write 0회 skipped, 엔진 값 C 그대로", async () => {
  const s = fakeStore();
  const A = rd(60, -3), B = rd(61, -2), C = rd(80, -1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  s.last = C; // 엔진이 기록한 더 새 값
  assert.equal(await syncWeekMemo(B, s.write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.last, C);
  // lastOk=false·lastIssued 없음에서도 항상 write 0회
  s.plan.push(false);
  assert.equal(await syncWeekMemo(rd(62, 0), s.write), "failed");
  assert.equal(await syncWeekMemo(rd(63, 1), s.write, { skip: "newer" }), "skipped");
  resetWeekMemoSyncForTest();
  assert.equal(await syncWeekMemo(rd(63, 2), s.write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 2);
  assert.equal(weekMemoSyncSnapshotForTest().done[keyOf(rd(63, 2))], undefined, "생략은 done을 건드리지 않음");
});

async function aRunBQueuedCRegistered(aOk: boolean) {
  {
    const s = fakeStore();
    const A = rd(61, -3), B = rd(62, -2), C = rd(63, -1);
    const dA = deferred<Res>();
    s.plan.push(dA);
    const pA = syncWeekMemo(A, s.write);
    await flush();
    const pB = syncWeekMemo(B, s.write);
    await flush();
    const pC = syncWeekMemo(C, s.write);
    await flush();
    assert.deepEqual(weekMemoSyncSnapshotForTest().lastIssued, A, "대기 중인 B·C는 실제 쓰기 기록이 아님");
    dA.resolve(aOk);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [aOk ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(s.calls, [A, C], "B는 write 0회");
    assert.deepEqual(s.last, C);
    const snap = weekMemoSyncSnapshotForTest();
    assert.equal(snap.cur, C.checkedAt);
    assert.deepEqual(snap.attempts, { [keyOf(C)]: 1 }, "C 1회, 취소된 B는 세지 않음");
    assert.deepEqual(snap.lastIssued, C);
    assert.equal(snap.lastOk, true);
    assert.equal(await syncWeekMemo(B, s.write), "stale");
  }
}
test("A 진행 → B 대기 → C 등록: A 성공, B 취소, 최종 C, 시도 횟수", () => aRunBQueuedCRegistered(true));
test("A 진행 → B 대기 → C 등록: A 실패, B 취소, 최종 C, 시도 횟수", () => aRunBQueuedCRegistered(false));

test("같은 checkedAt 다른 값: 진행 중·성공 후·실패 후 × 두 순서 — 나중 값 채택, 합류·재사용 안 함", async () => {
  for (const [first, second] of [[rd(61, -1), rd(62, -1)], [rd(62, -1), rd(61, -1)]]) {
    // 진행 중
    resetWeekMemoSyncForTest();
    let s = fakeStore();
    const d = deferred<Res>();
    s.plan.push(d);
    const p1 = syncWeekMemo(first, s.write);
    await flush();
    const p2 = syncWeekMemo(second, s.write);
    await flush();
    assert.equal(s.calls.length, 1, "진행 중인 다른 값에 합류하지 않고 대기");
    d.resolve(true);
    assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
    assert.deepEqual(s.calls, [first, second]);
    assert.deepEqual(s.last, second);
    // 성공 후: 다른 값의 성공을 재사용하지 않음, 다시 first가 오면 마지막 기록이 second라 다시 씀
    resetWeekMemoSyncForTest();
    s = fakeStore();
    assert.equal(await syncWeekMemo(first, s.write), "written");
    assert.equal(await syncWeekMemo(second, s.write), "written");
    assert.deepEqual(s.last, second);
    assert.equal(await syncWeekMemo(first, s.write), "written", "first의 옛 성공을 재사용하지 않음");
    assert.deepEqual(s.last, first);
    assert.equal(await syncWeekMemo(first, s.write), "reused");
    assert.equal(s.calls.length, 3);
    // 실패 후: 횟수 공유 안 함
    resetWeekMemoSyncForTest();
    s = fakeStore();
    s.plan.push(false, false, false);
    for (let i = 0; i < 3; i++) await syncWeekMemo(first, s.write);
    assert.equal(await syncWeekMemo(second, s.write), "written", "first의 실패 횟수를 공유하지 않음");
    assert.deepEqual(s.last, second);
    const snap = weekMemoSyncSnapshotForTest();
    assert.equal(snap.attempts[keyOf(first)], 3);
    assert.equal(snap.attempts[keyOf(second)], 1);
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 시도 안 함(역순도), 새 checkedAt은 초기화", async () => {
  for (const [X, Y] of [[rd(61, -1), rd(62, -1)], [rd(62, -1), rd(61, -1)]]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    s.plan.push(false, false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, s.write), "failed");
    assert.equal(await syncWeekMemo(Y, s.write), "failed");
    assert.equal(await syncWeekMemo(X, s.write), "failed");
    assert.equal(s.calls.length, 4, "X는 번갈아도 3회 상한을 넘지 않음");
    assert.deepEqual(s.calls.slice(-1), [Y]);
    const X2 = { ...X, checkedAt: iso(0) };
    assert.equal(await syncWeekMemo(X2, s.write), "written", "더 새 checkedAt은 초기화");
    assert.equal(s.calls.length, 5);
  }
});

test("checkedAt을 읽을 수 없는 값은 write 0회 failed", async () => {
  const s = fakeStore();
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "x" }, s.write), "failed");
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncSnapshotForTest().cur, null);
});

// ---------------------------------------------------------------- 실제 writeWeekMemo(재조회·제한 시간)와 이어서

const ENVW = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
type Act = { kind: "status"; status: number } | { kind: "hang" } | { kind: "gate"; gate: Promise<void>; after?: boolean } | { kind: "body"; body: string };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;

/** 허브 메모 라벨 하나만 흉내 내는 가짜 GitHub. queue[method]의 첫 동작을 그 요청에 쓴다. hang은 signal을 보고 멈춘다. */
function fakeHub(memo: string | null) {
  const h = {
    memo,
    calls: [] as { method: string; path: string }[],
    writes: [] as string[],
    aborted: 0,
    queue: { GET: [] as Act[], PATCH: [] as Act[], POST: [] as Act[] } as Record<string, Act[]>,
    f: null as unknown as typeof fetch,
  };
  const json = (status: number, j: unknown = {}) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  h.f = (async (url: string | URL, init: RequestInit = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? "GET";
    h.calls.push({ method, path: u.pathname });
    const act = h.queue[method]?.shift();
    if (act?.kind === "hang") {
      return new Promise<Response>((_, rej) => {
        init.signal?.addEventListener("abort", () => { h.aborted++; rej(new DOMException("aborted", "AbortError")); });
      });
    }
    if (act?.kind === "gate" && !act.after) await act.gate;
    if (act?.kind === "status") return json(act.status);
    if (act?.kind === "body") return new Response(act.body, { status: 200, headers: { "content-type": "application/json" } });
    let res: Response;
    if (method === "GET" && u.pathname === MEMO_PATH) res = h.memo == null ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.memo });
    else if (method === "PATCH" && u.pathname === MEMO_PATH) {
      if (h.memo == null) res = json(404, { message: "Not Found" });
      else { h.memo = JSON.parse(String(init.body)).description; h.writes.push(h.memo!); res = json(200); }
    } else if (method === "POST" && u.pathname === `/repos/${HUB_REPO}/labels`) {
      h.memo = JSON.parse(String(init.body)).description; h.writes.push(h.memo!); res = json(201);
    } else res = json(404);
    if (act?.kind === "gate" && act.after) await act.gate;
    return res;
  }) as typeof fetch;
  return h;
}
const realWrite = (h: ReturnType<typeof fakeHub>, timeoutMs?: number, env: Record<string, string | undefined> = ENVW) =>
  (r: WeekReading, ctl: WeekMemoWriteCtl) => writeWeekMemo(r, env, h.f, { beforeWrite: ctl.begin, timeoutMs });
const hubWrites = (h: ReturnType<typeof fakeHub>) => h.calls.filter((c) => c.method === "PATCH" || c.method === "POST").length;

test("writeWeekMemo: 쓰기 토큰 없음 → fetch 0회 failed, 쓰기 기록 그대로", async () => {
  const h = fakeHub(null);
  const X = rd(60, -2), Y = rd(61, -1);
  assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
  const before = weekMemoSyncSnapshotForTest();
  const n = h.calls.length;
  assert.equal(await writeWeekMemo(Y, {}, h.f), "failed");
  assert.equal(await syncWeekMemo(Y, realWrite(h, undefined, {})), "failed");
  assert.equal(h.calls.length, n, "fetch 0회");
  const after = weekMemoSyncSnapshotForTest();
  assert.deepEqual(after.lastIssued, before.lastIssued);
  assert.equal(after.lastOk, true);
  assert.equal(after.attempts[keyOf(Y)], 1);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed", async () => {
  const h = fakeHub(null);
  h.queue.POST.push({ kind: "status", status: 500 });
  const A = rd(61, -1);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.memo, null);
  const snap = weekMemoSyncSnapshotForTest();
  assert.deepEqual(snap.lastIssued, A);
  assert.equal(snap.lastOk, false);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written", "다음 요청에서 다시");
  assert.equal(h.memo, weekMemo(A));
});

test("writeWeekMemo: 재조회 응답 없음 → 제한 시간 뒤 중단 failed, PATCH 0", async () => {
  const h = fakeHub(weekMemo(rd(80, 5)));
  h.queue.GET.push({ kind: "hang" });
  const A = rd(61, -1);
  const t0 = Date.now();
  assert.equal(await writeWeekMemo(A, ENVW, h.f, { timeoutMs: 30 }), "failed");
  assert.ok(Date.now() - t0 < 5000, "기본 8초가 아니라 주입한 제한 시간");
  assert.equal(h.aborted, 1, "signal로 중단됨");
  assert.equal(hubWrites(h), 0);
  assert.equal(h.memo, weekMemo(rd(80, 5)));
  // sync를 거쳐도 실제 쓰기 기록은 그대로
  h.queue.GET.push({ kind: "hang" });
  assert.equal(await syncWeekMemo(A, realWrite(h, 30)), "failed");
  assert.equal(weekMemoSyncSnapshotForTest().lastIssued, null);
});

test("제한 시간: PATCH 응답 없음 → 중단 failed, 대기 중 다음 쓰기와 POST는 진행", async () => {
  const h = fakeHub(null);
  h.queue.PATCH.push({ kind: "hang" });
  const A = rd(61, -2), B = rd(62, -1);
  const pA = syncWeekMemo(A, realWrite(h, 30));
  await flush();
  const pB = syncWeekMemo(B, realWrite(h, 30));
  assert.deepEqual(await Promise.all([pA, pB]), ["failed", "written"]);
  assert.equal(h.aborted, 1);
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  assert.equal(h.memo, weekMemo(B));
});

test("writeWeekMemo 재조회: 200인데 description 없음·타입 틀림·JSON 예외·잘못된 메모·공백만이면 쓰기 0 failed", async () => {
  const bodies = [JSON.stringify({ name: WEEKLY_MEMO_LABEL }), JSON.stringify({ description: 5 }), JSON.stringify({ description: { a: 1 } }), JSON.stringify([1]), "not json{", "null",
    JSON.stringify({ description: "7일 abc% · 초기화 x" }), JSON.stringify({ description: weekMemo(rd(80, 1)).slice(0, 20) }), JSON.stringify({ description: "  " })];
  for (const body of bodies) {
    resetWeekMemoSyncForTest();
    const h = fakeHub("원래 값");
    h.queue.GET.push({ kind: "body", body });
    assert.equal(await syncWeekMemo(rd(61, -1), realWrite(h)), "failed", body);
    assert.equal(hubWrites(h), 0, body);
    assert.equal(h.memo, "원래 값");
  }
});

test("writeWeekMemo 재조회: 404·빈 설명·지난 메모는 쓰기 1회", async () => {
  const A = rd(61, -1);
  const expired = weekMemo({ pct: 90, resetsAt: iso(-60 * 24), checkedAt: iso(-60 * 24 * 7) });
  for (const memo of [null, "", expired]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(memo);
    assert.equal(await syncWeekMemo(A, realWrite(h)), "written", String(memo));
    assert.equal(h.writes.length, 1);
    assert.equal(h.memo, weekMemo(A));
  }
});

test("writeWeekMemo 재조회 500이면 쓰기 0 failed, 허브 값 그대로", async () => {
  const C = weekMemo(rd(80, 1));
  const h = fakeHub(C);
  h.queue.GET.push({ kind: "status", status: 500 });
  assert.equal(await syncWeekMemo(rd(61, -1), realWrite(h)), "failed");
  assert.equal(hubWrites(h), 0);
  assert.equal(h.memo, C);
  const snap = weekMemoSyncSnapshotForTest();
  assert.equal(snap.lastIssued, null, "실제 쓰기 전 실패는 쓰기 기록을 바꾸지 않음");
  assert.equal(snap.lastOk, null);
});

test("쓰기 직전 재조회에서 더 새 허브 값 → skipped, done·기록·횟수 그대로, 대기 중 엔진 갱신 뒤 같은 값 재요청도 쓰기 0", async () => {
  const C = weekMemo(rd(80, 0));
  const h = fakeHub(C);
  const X = rd(60, -3);
  // 먼저 기록 하나 남겨 둔다(허브를 잠깐 옛 값으로)
  h.memo = weekMemo(rd(50, -4));
  assert.equal(await syncWeekMemo(X, realWrite(h)), "written");
  h.memo = C;
  const before = weekMemoSyncSnapshotForTest();
  const B = rd(61, -1);
  assert.equal(await syncWeekMemo(B, realWrite(h)), "skipped");
  const after = weekMemoSyncSnapshotForTest();
  assert.equal(after.done[keyOf(B)] ?? false, false);
  assert.equal(after.attempts[keyOf(B)] ?? 0, 0, "시도 횟수 그대로");
  assert.deepEqual(after.lastIssued, before.lastIssued);
  assert.equal(after.lastOk, before.lastOk);
  assert.equal(h.memo, C);
  assert.equal(h.writes.length, 1);
  // 대기 중 엔진 갱신: A 쓰기가 끝나기 전에 B가 대기, 그 사이 엔진이 더 새 E를 씀
  resetWeekMemoSyncForTest();
  const g = fakeHub(weekMemo(rd(50, -10)));
  const gate = deferred();
  g.queue.PATCH.push({ kind: "gate", gate: gate.promise, after: true });
  const A2 = rd(61, -3), B2 = rd(62, -2);
  const pA = syncWeekMemo(A2, realWrite(g));
  await flush();
  const pB = syncWeekMemo(B2, realWrite(g));
  await flush();
  const E = weekMemo(rd(70, -1));
  g.memo = E; // 엔진
  gate.resolve();
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "skipped"]);
  assert.equal(g.memo, E);
  assert.equal(await syncWeekMemo(B2, realWrite(g)), "skipped", "같은 값 다시 요청해도");
  assert.equal(g.memo, E);
  assert.equal(g.writes.length, 1, "A 한 번뿐");
});

test("재조회 결과가 쓸 문자열과 같으면 skipped이고 성공으로 세지 않음", async () => {
  const A = rd(61, -1);
  const h = fakeHub(weekMemo(A));
  assert.equal(await syncWeekMemo(A, realWrite(h)), "skipped");
  assert.equal(hubWrites(h), 0);
  const snap = weekMemoSyncSnapshotForTest();
  assert.equal(snap.done[keyOf(A)] ?? false, false);
  assert.equal(snap.lastOk, null);
  // 같은 시각·다른 값이면(나중에 등록된 값) 덮어씀
  resetWeekMemoSyncForTest();
  const g = fakeHub(weekMemo(rd(62, -1)));
  assert.equal(await syncWeekMemo(A, realWrite(g)), "written");
  assert.equal(g.memo, weekMemo(A));
});

test("A 재조회 지연 중 B(same) 등록 → A 조회 끝나도 낡은 쓰기 0회, 메모 보존", async () => {
  const M = weekMemo(rd(60, -5));
  const h = fakeHub(M);
  const gate = deferred();
  h.queue.GET.push({ kind: "gate", gate: gate.promise });
  const A = rd(61, -2), B = rd(60, -1);
  const pA = syncWeekMemo(A, realWrite(h));
  await flush();
  assert.equal(h.calls.length, 1, "A 재조회 중");
  const pB = track(syncWeekMemo(B, realWrite(h), { skip: "same" }));
  gate.resolve();
  assert.equal(await pA, "stale");
  await flush();
  assert.equal(pB.value, "skipped");
  assert.equal(hubWrites(h), 0);
  assert.equal(h.memo, M);
});

test("앞 작업이 다시 읽는 중에 같은 값이 옴 → 붙어서 같은 결과", async () => {
  const h = fakeHub(null);
  const gate = deferred();
  h.queue.GET.push({ kind: "gate", gate: gate.promise });
  const A = rd(61, -1);
  const p1 = syncWeekMemo(A, realWrite(h));
  await flush();
  const p2 = syncWeekMemo(A, realWrite(h), { skip: "same" });
  const p3 = syncWeekMemo(A, realWrite(h));
  gate.resolve();
  assert.deepEqual(await Promise.all([p1, p2, p3]), ["written", "written", "written"]);
  assert.equal(h.writes.length, 1);
  assert.equal(h.calls.filter((c) => c.method === "GET").length, 1);
});

test("호출 세 개(A·B·A 다시)를 네 때 × 모든 순서 × await 0·1·2로 — 마지막 값이 남고 같은 값 실제 쓰기는 한 번", async () => {
  const states = ["queued", "running", "succeeded", "failed"] as const;
  for (const [P, Q] of [[rd(61, -1), rd(62, -1)], [rd(62, -1), rd(61, -1)]]) {
    for (const state of states) {
      for (const gap of [0, 1, 2]) {
        const label = `${P.pct}→${Q.pct}→${P.pct} ${state} gap${gap}`;
        resetWeekMemoSyncForTest();
        const h = fakeHub(weekMemo(rd(50, -30)));
        const gate = deferred();
        if (state === "running") h.queue.PATCH.push({ kind: "gate", gate: gate.promise });
        if (state === "failed") h.queue.PATCH.push({ kind: "status", status: 500 });
        const outs: Promise<WeekMemoSyncOutcome>[] = [];
        outs.push(syncWeekMemo(P, realWrite(h)));
        if (state === "running") { while (!h.calls.some((c) => c.method === "PATCH")) await flush(); }
        if (state === "succeeded" || state === "failed") await outs[0];
        await ticks(gap);
        outs.push(syncWeekMemo(Q, realWrite(h)));
        await ticks(gap);
        outs.push(syncWeekMemo(P, realWrite(h)));
        gate.resolve();
        const res = await Promise.all(outs);
        await awaitWeekMemoIdle();
        assert.equal(h.memo, weekMemo(P), `${label}: 마지막에 부른 값이 남음 ${JSON.stringify(res)} ${JSON.stringify(h.writes)}`);
        assert.ok(res[2] === "written" || res[2] === "reused", `${label}: ${res[2]}`);
        for (let i = 1; i < h.writes.length; i++) assert.notEqual(h.writes[i], h.writes[i - 1], `${label}: 같은 값을 연달아 다시 쓰지 않음`);
        if (!h.writes.includes(weekMemo(Q))) assert.equal(h.writes.filter((w) => w === weekMemo(P)).length, 1, `${label}: 같은 값 실제 쓰기 한 번`);
      }
    }
  }
});

// ---------------------------------------------------------------- 미리 검수 지적(2.129.0) 반례

test("거부 직후(rollback 전) 같은 값이 다시 와도 거부된 작업에 붙지 않고 새로 예약해 씀", async () => {
  // 가짜 쓰기: begin()이 거부되면 돌아가기 전에 잠깐 멈춰, 그 사이 같은 값을 다시 부른다
  const A = rd(61, -1), B = rd(62, -1);
  const h = fakeHub(weekMemo(rd(50, -30)));
  const gate = deferred();
  h.queue.GET.push({ kind: "gate", gate: gate.promise });
  let again: Promise<WeekMemoSyncOutcome> | null = null;
  const w = (r: WeekReading, ctl: WeekMemoWriteCtl) => writeWeekMemo(r, ENVW, h.f, {
    beforeWrite: () => {
      const ok = ctl.begin();
      if (!ok && r === A && !again) again = syncWeekMemo(A, realWrite(h)); // 거부가 정해진 바로 그 순간
      return ok;
    },
  });
  const pA = syncWeekMemo(A, w);
  await flush();
  const pB = syncWeekMemo(B, realWrite(h)); // 같은 checkedAt 다른 값 → A 거부
  gate.resolve();
  assert.equal(await pA, "stale");
  assert.ok(again, "거부 순간에 다시 부름");
  assert.equal(await again, "written", "거부된 작업에 합류하지 않음");
  assert.equal(await pB, "stale");
  assert.equal(h.memo, weekMemo(A));
  // 실제 writeWeekMemo 그대로, 재조회를 푼 뒤 박자 0~15에서 다시 부름(검수 재현: ticks(11))
  for (let n = 0; n <= 15; n++) {
    resetWeekMemoSyncForTest();
    const g = fakeHub(weekMemo(rd(50, -30)));
    const gt = deferred();
    g.queue.GET.push({ kind: "gate", gate: gt.promise });
    const o1 = syncWeekMemo(A, realWrite(g));
    await flush();
    const o2 = syncWeekMemo(B, realWrite(g));
    gt.resolve();
    await ticks(n);
    const o3 = syncWeekMemo(A, realWrite(g));
    const res = await Promise.all([o1, o2, o3]);
    await awaitWeekMemoIdle();
    assert.equal(g.memo, weekMemo(A), `ticks(${n}) ${JSON.stringify(res)}`);
    assert.ok(res[2] === "written", `ticks(${n}) ${JSON.stringify(res)}`);
  }
});

test("인자 하나인 write(r)도 시작 때 쓰기 기록: A 지연 중 B(same)는 A 성공·실패 모두 복구 쓰기", async () => {
  for (const aOk of [true, false]) {
    resetWeekMemoSyncForTest();
    const calls: WeekReading[] = [];
    let last: WeekReading | null = null;
    const dA = deferred<boolean>();
    const write = async (r: WeekReading): Promise<boolean> => {
      calls.push(r);
      const ok = calls.length === 1 ? await dA.promise : true;
      if (ok) last = r;
      return ok;
    };
    const A = rd(61, -2), B = rd(60, -1);
    const pA = syncWeekMemo(A, write);
    await flush();
    assert.deepEqual(weekMemoSyncSnapshotForTest().lastIssued, A, "진행 중 쓰기 기록");
    assert.equal(weekMemoSyncSnapshotForTest().lastOk, null);
    const pB = syncWeekMemo(B, write, { skip: "same" });
    dA.resolve(aOk);
    assert.deepEqual(await Promise.all([pA, pB]), [aOk ? "written" : "failed", "written"], `A ${aOk}`);
    assert.deepEqual(calls, [A, B]);
    assert.deepEqual(last, B);
  }
});

test("awaitWeekMemoIdle: 부른 때 예약돼 있던 B(시작 전)도 끝날 때까지 기다림", async () => {
  const s = fakeStore();
  const dA = deferred<Res>(), dB = deferred<Res>();
  s.plan.push(dA, dB);
  const pA = syncWeekMemo(rd(61, -2), s.write);
  await flush();
  const pB = syncWeekMemo(rd(62, -1), s.write); // 한 칸 예약
  const idle = track(awaitWeekMemoIdle());
  dA.resolve(true);
  await pA;
  await flush();
  assert.equal(idle.done, false, "예약된 B가 끝나기 전엔 settle 안 함");
  dB.resolve(true);
  await pB;
  await flush();
  assert.equal(idle.done, true);
  // 첫 일이 아직 시작 전(같은 박자)인 경우
  resetWeekMemoSyncForTest();
  const t = fakeStore();
  const d = deferred<Res>();
  t.plan.push(d);
  const p = syncWeekMemo(rd(61, -1), t.write);
  const idle2 = track(awaitWeekMemoIdle());
  await flush();
  assert.equal(t.calls.length, 1);
  assert.equal(idle2.done, false);
  d.resolve(false);
  await p;
  await flush();
  assert.equal(idle2.done, true);
});

test("skip=newer·same도 앞 쓰기가 끝나기 전엔 settle하지 않음", async () => {
  // newer: A 쓰기 지연 중 더 새 B(newer)
  const s = fakeStore();
  const dA = deferred<Res>();
  s.plan.push(dA);
  const pA = syncWeekMemo(rd(61, -2), s.write);
  await flush();
  const b = track(syncWeekMemo(rd(62, -1), s.write, { skip: "newer" }));
  await flush();
  assert.equal(b.done, false, "newer: A가 풀리기 전 settle 안 함");
  dA.resolve(true);
  await pA;
  await flush();
  assert.equal(b.value, "skipped");
  // same: A 재조회 지연 중 B(same)
  resetWeekMemoSyncForTest();
  const M = weekMemo(rd(60, -5));
  const h = fakeHub(M);
  const gate = deferred();
  h.queue.GET.push({ kind: "gate", gate: gate.promise });
  const pA2 = syncWeekMemo(rd(61, -2), realWrite(h));
  await flush();
  const b2 = track(syncWeekMemo(rd(60, -1), realWrite(h), { skip: "same" }));
  await flush();
  assert.equal(b2.done, false, "same: A 재조회가 풀리기 전 settle 안 함");
  gate.resolve();
  assert.equal(await pA2, "stale");
  await flush();
  assert.equal(b2.value, "skipped");
  assert.equal(h.memo, M);
});

test("취소·거부된 호출도 최신 쓰기가 끝나기 전엔 settle하지 않음", async () => {
  // 예약 취소: A 진행 → B 예약 → C 등록(C 쓰기 지연)
  const s = fakeStore();
  const dA = deferred<Res>(), dC = deferred<Res>();
  s.plan.push(dA, dC);
  const pA = syncWeekMemo(rd(61, -3), s.write);
  await flush();
  const b = track(syncWeekMemo(rd(62, -2), s.write));
  await flush();
  const pC = syncWeekMemo(rd(63, -1), s.write);
  dA.resolve(true);
  await pA;
  await flush();
  assert.equal(s.calls.length, 2, "C 쓰기 중");
  assert.equal(b.done, false, "취소된 B는 C가 끝나기 전 settle 안 함");
  dC.resolve(true);
  await pC;
  await flush();
  assert.equal(b.value, "stale");
  // 실행 직전 거부: A 재조회 중 더 새 B 등록(B 쓰기 지연)
  resetWeekMemoSyncForTest();
  const h = fakeHub(weekMemo(rd(50, -30)));
  const gate = deferred(), gB = deferred();
  h.queue.GET.push({ kind: "gate", gate: gate.promise });
  h.queue.PATCH.push({ kind: "gate", gate: gB.promise });
  const a = track(syncWeekMemo(rd(61, -2), realWrite(h)));
  await flush();
  const pB = syncWeekMemo(rd(62, -1), realWrite(h));
  gate.resolve();
  while (!h.calls.some((c) => c.method === "PATCH")) await flush();
  assert.equal(a.done, false, "거부된 A는 B 쓰기가 끝나기 전 settle 안 함");
  gB.resolve();
  assert.equal(await pB, "written");
  await flush();
  assert.equal(a.value, "stale");
  assert.equal(h.writes.length, 1);
});

test("제한 시간: PATCH 404 뒤 생성 POST 응답 없음 → 중단 failed, 대기 중 다음 쓰기는 진행", async () => {
  const h = fakeHub(null);
  h.queue.POST.push({ kind: "hang" });
  const A = rd(61, -2), B = rd(62, -1);
  const pA = syncWeekMemo(A, realWrite(h, 30));
  await flush();
  const pB = syncWeekMemo(B, realWrite(h, 30));
  assert.deepEqual(await Promise.all([pA, pB]), ["failed", "written"]);
  assert.equal(h.aborted, 1, "생성 POST가 signal로 중단됨");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST", "GET", "PATCH", "POST"]);
  assert.equal(h.memo, weekMemo(B));
});

// ---------------------------------------------------------------- 미리 검수 지적(2.129.0) 2차 반례

test("A 재조회 대기 중 엔진이 더 새 C를 쓰고 같은 A가 newer로 다시 오면 기존 A는 쓰지 않음", async () => {
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const old = weekMemo(rd(50, -30));
    const h = fakeHub(old);
    const gate = deferred();
    h.queue.GET.push({ kind: "gate", gate: gate.promise, after: true }); // 옛 메모를 읽은 뒤 응답 대기
    const A = rd(61, -2);
    const pA = syncWeekMemo(A, realWrite(h));
    await flush();
    const C = weekMemo(rd(80, -1));
    h.memo = C; // 엔진
    await ticks(gap);
    const pA2 = syncWeekMemo(A, realWrite(h), { skip: "newer" }); // 더 새 C를 본 호출
    await ticks(gap);
    const pA3 = syncWeekMemo(A, realWrite(h)); // 낡은 캐시로 같은 A가 또 옴 → 새로 예약, 재조회로 C 보존
    gate.resolve();
    const res = await Promise.all([pA, pA2, pA3]);
    assert.deepEqual(res.slice(0, 2), ["stale", "skipped"], `gap${gap} ${JSON.stringify(res)}`);
    assert.equal(res[2], "skipped", `gap${gap}`);
    assert.equal(hubWrites(h), 0, `gap${gap}: PATCH·POST 0`);
    assert.equal(h.memo, C);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, {}, `gap${gap}: 횟수 그대로`);
  }
});

test("인자 하나로 감싼 writeWeekMemo가 재조회에서 생략하면 skipped, 기록·횟수 그대로", async () => {
  const C = weekMemo(rd(80, 0));
  const h = fakeHub(C);
  const A = rd(61, -1);
  const w1 = (r: WeekReading) => writeWeekMemo(r, ENVW, h.f);
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(A, w1), "skipped", `${i}`);
  assert.equal(h.calls.filter((c) => c.method === "GET").length, 4, "상한에 걸리지 않고 매번 재조회");
  assert.equal(hubWrites(h), 0);
  const snap = weekMemoSyncSnapshotForTest();
  assert.deepEqual(snap.attempts, {});
  assert.equal(snap.lastIssued, null);
  assert.equal(snap.lastOk, null);
  assert.equal(h.memo, C);
  // 인자 하나 boolean writer의 진행 중 기록은 그대로(앞 테스트 `인자 하나인 write(r)도…`), 성공 기록 뒤 생략은 앞 기록을 되살림
  resetWeekMemoSyncForTest();
  const g = fakeHub(weekMemo(rd(50, -30)));
  const wg = (r: WeekReading) => writeWeekMemo(r, ENVW, g.f);
  const X = rd(60, -3);
  assert.equal(await syncWeekMemo(X, wg), "written");
  g.memo = weekMemo(rd(70, 5));
  assert.equal(await syncWeekMemo(rd(61, -1), wg), "skipped");
  assert.deepEqual(weekMemoSyncSnapshotForTest().lastIssued, X);
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, true);
});

test("A 재조회 지연 중 같은 값·더 새 확인 시각 B가 same·newer로 등록 → A 쓰기 0, 메모 보존", async () => {
  for (const skip of ["same", "newer"] as const) {
    resetWeekMemoSyncForTest();
    const M = weekMemo(rd(50, -30));
    const h = fakeHub(M);
    const gate = deferred();
    h.queue.GET.push({ kind: "gate", gate: gate.promise });
    const A = rd(61, -2), B = rd(61, -1); // pct·resetsAt 같고 확인 시각만 다름
    const pA = syncWeekMemo(A, realWrite(h));
    await flush();
    const pB = syncWeekMemo(B, realWrite(h), { skip });
    gate.resolve();
    assert.deepEqual(await Promise.all([pA, pB]), ["stale", "skipped"], skip);
    assert.equal(hubWrites(h), 0, skip);
    assert.equal(h.memo, M);
  }
});

test("skip=same: 마지막 실제 쓰기가 같은 값으로 성공했으면 더 새 확인 시각 B는 skipped, write 0, 횟수 0", async () => {
  const s = fakeStore();
  const A = rd(60, -2), B = rd(60, -1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.equal(weekMemoSyncSnapshotForTest().attempts[keyOf(B)] ?? 0, 0);
});

test("무효화된 일의 시도 횟수 되돌리기는 한 번만: 앞 실패 1회는 그대로 남음", async () => {
  const h = fakeHub(weekMemo(rd(50, -30)));
  h.queue.PATCH.push({ kind: "status", status: 500 });
  const A = rd(61, -2);
  assert.equal(await syncWeekMemo(A, realWrite(h)), "failed"); // 1회
  const gate = deferred();
  h.queue.GET.push({ kind: "gate", gate: gate.promise, after: true });
  const pA = syncWeekMemo(A, realWrite(h)); // 2회째 재조회 중
  await flush();
  assert.equal(weekMemoSyncSnapshotForTest().attempts[keyOf(A)], 2);
  const pA2 = syncWeekMemo(A, realWrite(h), { skip: "newer" }); // 무효화(되돌림 1번)
  gate.resolve(); // 이어서 begin 거부(되돌림 또 하지 않음)
  assert.deepEqual(await Promise.all([pA, pA2]), ["stale", "skipped"]);
  assert.equal(weekMemoSyncSnapshotForTest().attempts[keyOf(A)], 1, "앞 실패 1회만 남음");
  assert.equal(h.writes.length, 0);
});
