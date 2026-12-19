// 2.104.6 재발 방지: 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
// 쓰기 실패 → 다음 요청 때 다시(같은 값은 첫 시도 포함 최대 3번), 쓰기는 한 줄로(낡은 값이 새 값을 덮지 않게),
// 더 새 허브 메모(엔진 기록)는 덮지 않는다. 가짜 저장소(fakeStore)와, 실제 writeWeekMemo + 가짜 GitHub(fakeHub) 두 가지로 본다.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoWrite, type WeekMemoWriteResult } from "./weekMemoSync";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";
import { writeWeekMemo } from "./github";

const BASE = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
const at = (min: number) => new Date(BASE + min * 60_000).toISOString();
const R = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: at(min) });
const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const flush = () => new Promise<void>((r) => setImmediate(r));
async function until(cond: () => boolean, msg: string) {
  for (let i = 0; i < 200; i++) { if (cond()) return; await flush(); }
  assert.fail(`기다림 시간 초과: ${msg}`);
}
const micro = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
function track<T>(p: Promise<T>) {
  const t = { settled: false, value: undefined as T | undefined, promise: p };
  t.promise = p.then((v) => { t.settled = true; t.value = v; return v; });
  return t;
}

beforeEach(() => resetWeekMemoSyncForTest());

// ---------------------------------------------------------------- 가짜 저장소: write를 부르면 곧 실제 쓰기(beginWrite)

type Step = boolean | "throw" | Deferred<boolean>;
function fakeStore(initial: string | null = null) {
  const s = { stored: initial, calls: [] as WeekReading[], running: 0, maxRunning: 0, plan: [] as Step[], pre: [] as Deferred<void>[] };
  const write: WeekMemoWrite = async (r, ctx): Promise<boolean | WeekMemoWriteResult> => {
    const pre = s.pre.shift(); // 다시 읽기처럼 실제 쓰기 전에 걸리는 시간
    if (pre) await pre.promise;
    if (!ctx.beginWrite()) return "skipped";
    s.calls.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      const step = s.plan.shift() ?? true;
      if (step === "throw") throw new Error("boom");
      const ok = typeof step === "boolean" ? step : await step.promise;
      if (ok) s.stored = weekMemo(r);
      return ok;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

test("2.104.6 실패 뒤 같은 값 다시 부르면 다시 쓰고, 성공 뒤엔 쓰기 0회 reused", async () => {
  const { s, write } = fakeStore();
  const a = R(63, 0);
  s.plan.push(false);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(s.calls.length, 1);
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(s.calls.length, 2, "실패 뒤 두 번째 write 호출");
  assert.equal(await syncWeekMemo(a, write), "reused");
  assert.equal(await syncWeekMemo(a, write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 호출 0회");
  assert.equal(s.stored, weekMemo(a));
  const a2 = R(63, 1); // 값은 같고 확인 시각만 더 새로움 → 새 checkedAt은 done이 아님
  assert.equal(await syncWeekMemo(a2, write), "written");
  assert.equal(s.calls.length, 3);
  assert.equal(s.stored, weekMemo(a2));
});

test("2.104.6 같은 값 3번 실패하면 4번째는 쓰기 0회 failed, 더 새 확인 시각은 다시 3번", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = fakeStore();
  const a = R(63, 0);
  s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(s.calls.length, 3, "첫 시도 포함 3번까지 씀");
  assert.equal(weekMemoSyncStateForTest(a).attempts, 3);
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
  const b = R(63, 1); // 더 새 checkedAt → 다시 3번
  s.plan.push(false, false);
  assert.equal(await syncWeekMemo(b, write), "failed");
  assert.equal(await syncWeekMemo(b, write), "failed");
  assert.equal(await syncWeekMemo(b, write), "written");
  assert.equal(s.calls.length, 6);
  assert.equal(s.stored, weekMemo(b));
});

test("2.104.6 write가 throw해도 failed, 다음 호출에서 다시 씀", async () => {
  const { s, write } = fakeStore();
  const a = R(63, 0);
  s.plan.push("throw");
  assert.equal(await syncWeekMemo(a, write), "failed");
  assert.equal(await syncWeekMemo(a, write), "written");
  assert.equal(s.calls.length, 2);
});

test("2.104.6 동시 두 호출(같은 값)은 쓰기 1회, 둘 다 written", async () => {
  const { s, write } = fakeStore();
  const a = R(63, 0);
  assert.deepEqual(await Promise.all([syncWeekMemo(a, write), syncWeekMemo(a, write)]), ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("2.104.6 순서: 낡은 A 쓰기가 지연된 동안 새 B를 넣으면 A→B 순서, 마지막 기록 B, 동시 실행 없음", async () => {
  const { s, write } = fakeStore();
  const d = deferred<boolean>();
  s.plan.push(d);
  const A = R(61, 0), B = R(60, 1);
  const pa = syncWeekMemo(A, write);
  await until(() => s.calls.length === 1, "A 시작");
  const pb = syncWeekMemo(B, write);
  await flush();
  assert.equal(s.calls.length, 1, "B는 A가 끝나기를 기다림");
  d.resolve(true);
  assert.equal(await pa, "written");
  assert.equal(await pb, "written");
  assert.deepEqual(s.calls.map((c) => c.pct), [61, 60]);
  assert.equal(s.stored, weekMemo(B));
  assert.equal(s.maxRunning, 1, "동시에 실행된 적 없음");
});

test("2.104.6 낡은 값 배제: B 뒤 A는 쓰기 0회 stale, A가 대기 중에 B가 오면 A도 stale", async () => {
  const { s, write } = fakeStore();
  const A = R(61, 0), B = R(60, 1);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 1);
  assert.equal(s.stored, weekMemo(B));

  resetWeekMemoSyncForTest();
  const t = fakeStore();
  const d = deferred<boolean>();
  t.s.plan.push(d);
  const X = R(59, -1);
  const px = syncWeekMemo(X, t.write);
  await until(() => t.s.calls.length === 1, "X 시작");
  const pa = syncWeekMemo(A, t.write); // X 뒤에서 대기(아직 write 전)
  await flush();
  const pb = syncWeekMemo(B, t.write);
  d.resolve(true);
  assert.deepEqual(await Promise.all([px, pa, pb]), ["written", "stale", "written"]);
  assert.deepEqual(t.s.calls.map((c) => c.pct), [59, 60], "A는 write 없음");
  assert.equal(t.s.stored, weekMemo(B));
});

test("2.104.6 같은 박자에 낡은 값과 새 값이 들어오면 새 값만 씀", async () => {
  const { s, write } = fakeStore();
  const A = R(61, 0), B = R(60, 1);
  const pa = syncWeekMemo(A, write);
  const pb = syncWeekMemo(B, write);
  assert.deepEqual(await Promise.all([pa, pb]), ["stale", "written"]);
  assert.deepEqual(s.calls.map((c) => c.pct), [60], "낡은 A를 쓰고 바로 덮지 않음");
});

test("2.104.6 상한: B 3회 실패 뒤 낡은 A는 stale이고 B 시도 횟수·상태 그대로", async () => {
  const { s, write } = fakeStore();
  const A = R(61, 0), B = R(60, 1);
  s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(weekMemoSyncStateForTest(B).attempts, 3, "B 시도 횟수 그대로");
  assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(s.calls.length, 3, "A도 B도 더 쓰지 않음");
});

test("2.104.6 stale은 새 값 쓰기가 끝날 때까지 기다림(성공·실패 각각)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const d = deferred<boolean>();
    s.plan.push(d);
    const A = R(61, 0), B = R(60, 1);
    const pb = track(syncWeekMemo(B, write));
    await until(() => s.calls.length === 1, "B 시작");
    const pa = track(syncWeekMemo(A, write));
    await flush();
    await flush();
    assert.equal(pa.settled, false, `B가 풀리기 전엔 A가 settle하지 않음(ok=${ok})`);
    d.resolve(ok);
    assert.equal(await pa.promise, "stale");
    assert.equal(await pb.promise, ok ? "written" : "failed");
    assert.equal(s.calls.length, 1);
  }
});

test("2.104.6 awaitWeekMemoIdle: 부른 때의 쓰기만 기다림(성공·실패 각각), 쓰기 없으면 바로", async () => {
  const empty = track(awaitWeekMemoIdle());
  await flush();
  assert.equal(empty.settled, true, "쓰기가 없으면 바로 settle");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const d1 = deferred<boolean>(), d2 = deferred<boolean>();
    s.plan.push(d1, d2);
    const pa = syncWeekMemo(R(61, 0), write);
    await until(() => s.calls.length === 1, "A 시작");
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false, "쓰기가 지연된 동안 settle하지 않음");
    // 부른 뒤에 들어온 새 쓰기 C(지연)는 기다리지 않는다 — 기다림이 늘어나지 않음
    const pc = syncWeekMemo(R(62, 1), write);
    d1.resolve(ok);
    await idle.promise;
    assert.equal(await pa, ok ? "written" : "failed");
    await until(() => s.calls.length === 2, "C 시작");
    assert.equal(weekMemoSyncStateForTest().busy, true, "C는 아직 쓰는 중인데 idle은 이미 끝남");
    // 기다림이 끝난 뒤 다음 일 전에 들어온 새 쓰기도 기다림에 들어가지 않는다
    const idle2 = track(awaitWeekMemoIdle());
    d2.resolve(true);
    assert.equal(await pc, "written");
    await idle2.promise;
  }
});

test("2.104.6 skip=same (i) 새 B 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const B = R(60, 1), A = R(61, 0);
  const { s, write } = fakeStore(weekMemo(R(60, -5))); // 저장된 메모 60%
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 0, "낡은 A는 write 0회");
  assert.equal(await syncWeekMemo(B, write), "written", "생략 뒤 같은 B를 skip 없이 → reused가 아니라 write");
  assert.equal(s.calls.length, 1);
});

test("2.104.6 skip=same (ii)(iii) A 쓰기 진행 중·성공 뒤에 오는 B(same)는 씀", async () => {
  const A = R(61, 0), B = R(60, 1);
  // (ii) A 쓰기가 시작·지연된 동안 B(same): 부른 때 A가 진행 중이었으니 A가 나중에 성공해도 B를 씀
  {
    const { s, write } = fakeStore(weekMemo(R(60, -5)));
    const d = deferred<boolean>();
    s.plan.push(d);
    const pa = syncWeekMemo(A, write);
    await until(() => s.calls.length === 1, "A 시작");
    const pb = syncWeekMemo(B, write, { skip: "same" });
    await flush();
    d.resolve(true);
    assert.equal(await pa, "written");
    assert.equal(await pb, "written");
    assert.deepEqual(s.calls.map((c) => c.pct), [61, 60]);
    assert.equal(s.stored, weekMemo(B));
  }
  // (iii) A 쓰기 성공 뒤 B(same): lastIssued와 값이 달라 씀
  resetWeekMemoSyncForTest();
  {
    const { s, write } = fakeStore(weekMemo(R(60, -5)));
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written");
    assert.deepEqual(s.calls.map((c) => c.pct), [61, 60]);
    assert.equal(s.stored, weekMemo(B));
  }
});

test("2.104.6 skip=same (iv) 복구 쓰기 실패 뒤 같은 B(same)는 다시 씀, B 진행 중이면 합류", async () => {
  const A = R(61, 0), B = R(60, 1);
  {
    const { s, write } = fakeStore(weekMemo(R(60, -5)));
    s.plan.push(true, false);
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
    assert.equal(weekMemoSyncStateForTest().lastOk, false);
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false라 생략하지 않음");
    assert.deepEqual(s.calls.map((c) => c.pct), [61, 60, 60]);
    assert.equal(s.stored, weekMemo(B));
  }
  // B의 앞선 쓰기가 진행 중(lastOk=null)이면 생략하지 않고 합류(쓰기 1회)
  resetWeekMemoSyncForTest();
  {
    const { s, write } = fakeStore(weekMemo(R(60, -5)));
    const d = deferred<boolean>();
    s.plan.push(true, d);
    assert.equal(await syncWeekMemo(A, write), "written");
    const p1 = syncWeekMemo(B, write);
    await until(() => s.calls.length === 2, "B 시작");
    assert.equal(weekMemoSyncStateForTest().lastOk, null);
    const p2 = track(syncWeekMemo(B, write, { skip: "same" }));
    await flush();
    assert.equal(p2.settled, false, "진행 중 쓰기에 붙어 기다림");
    d.resolve(true);
    assert.deepEqual(await Promise.all([p1, p2.promise]), ["written", "written"]);
    assert.equal(s.calls.length, 2);
  }
  // 앞 작업이 아직 실제 쓰기 전(다시 읽는 중)에 같은 값이 와도 붙어서 같은 결과
  resetWeekMemoSyncForTest();
  {
    const { s, write } = fakeStore(weekMemo(R(60, -5)));
    const pre = deferred<void>();
    s.pre.push(pre);
    s.plan.push(false);
    const p1 = syncWeekMemo(B, write);
    await flush();
    const p2 = syncWeekMemo(B, write, { skip: "same" });
    const p3 = syncWeekMemo(B, write);
    pre.resolve();
    assert.deepEqual(await Promise.all([p1, p2, p3]), ["failed", "failed", "failed"], "생략으로 따로 끝나지 않고 같은 결과");
    assert.equal(s.calls.length, 1, "다시 쓰지 않음");
  }
});

test("2.104.6 skip=newer (v) lastIssued가 있어도 쓰기 0회 skipped, 엔진 값 C 그대로", async () => {
  const A = R(60, 0), B = R(61, 1), C = R(80, 5);
  const { s, write } = fakeStore();
  assert.equal(await syncWeekMemo(A, write), "written");
  s.stored = weekMemo(C); // 엔진이 더 새 C를 기록
  assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.equal(s.stored, weekMemo(C));
  // lastIssued 없음·lastOk=false여도 항상 0회
  resetWeekMemoSyncForTest();
  const t = fakeStore(weekMemo(C));
  assert.equal(await syncWeekMemo(B, t.write, { skip: "newer" }), "skipped");
  t.s.plan.push(false);
  assert.equal(await syncWeekMemo(R(61, 2), t.write), "failed");
  t.s.stored = weekMemo(C);
  assert.equal(await syncWeekMemo(R(62, 3), t.write, { skip: "newer" }), "skipped");
  assert.equal(t.s.calls.length, 1);
  assert.equal(t.s.stored, weekMemo(C));
});

test("2.104.6 A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C, 시도 횟수", async () => {
  for (const ok of [true, false]) {
    for (const sameAt of [false, true]) {
      resetWeekMemoSyncForTest();
      const { s, write } = fakeStore();
      const d = deferred<boolean>();
      s.plan.push(d);
      const A = R(61, 0), B = R(62, 1), C = sameAt ? R(63, 1) : R(63, 2);
      const pa = syncWeekMemo(A, write);
      await until(() => s.calls.length === 1, "A 시작");
      const pb = track(syncWeekMemo(B, write));
      await flush();
      const pc = syncWeekMemo(C, write);
      await flush();
      assert.equal(s.calls.length, 1);
      assert.equal(pb.settled, false, "취소된 B도 A가 끝날 때까지 기다림");
      d.resolve(ok);
      assert.deepEqual(await Promise.all([pa, pb.promise, pc]), [ok ? "written" : "failed", "stale", "written"], `ok=${ok} sameAt=${sameAt}`);
      assert.deepEqual(s.calls.map((c) => c.pct), [61, 63], "B는 write 없음");
      assert.equal(s.stored, weekMemo(C));
      assert.equal(weekMemoSyncStateForTest(C).attempts, 1);
      assert.equal(weekMemoSyncStateForTest(B).attempts, 0, "취소된 B는 시도 횟수에 안 셈");
      assert.equal(await syncWeekMemo(A, write), "stale", "A는 낡아서 다시 안 씀");
      if (sameAt) {
        // 같은 확인 시각의 B를 다시 부르면 나중 등록이라 채택되어 3번 상한이 그대로 남아 있음
        assert.equal(await syncWeekMemo(B, write), "written");
        assert.equal(s.stored, weekMemo(B));
      }
    }
  }
});

test("2.104.6 같은 확인 시각 다른 값: 진행 중·성공 후·실패 후 × 두 순서", async () => {
  const X = R(60, 0), Y = R(61, 0);
  for (const [P, Q] of [[X, Y], [Y, X]]) {
    // 진행 중(실제 쓰기 시작됨): Q는 P에 합류하지 않고 뒤에 따로 씀, 나중 등록 Q가 남음
    resetWeekMemoSyncForTest();
    {
      const { s, write } = fakeStore();
      const d = deferred<boolean>();
      s.plan.push(d);
      const pp = syncWeekMemo(P, write);
      await until(() => s.calls.length === 1, "P 시작");
      const pq = syncWeekMemo(Q, write);
      d.resolve(true);
      assert.deepEqual(await Promise.all([pp, pq]), ["written", "written"]);
      assert.deepEqual(s.calls.map((c) => c.pct), [P.pct, Q.pct]);
      assert.equal(s.stored, weekMemo(Q));
    }
    // 진행 중(아직 실제 쓰기 전): P는 실제 쓰기 직전 확인에서 멈추고 Q만 씀
    resetWeekMemoSyncForTest();
    {
      const { s, write } = fakeStore();
      const pre = deferred<void>();
      s.pre.push(pre);
      const pp = syncWeekMemo(P, write);
      await flush();
      const pq = syncWeekMemo(Q, write);
      pre.resolve();
      assert.deepEqual(await Promise.all([pp, pq]), ["stale", "written"]);
      assert.deepEqual(s.calls.map((c) => c.pct), [Q.pct]);
      assert.equal(weekMemoSyncStateForTest(P).attempts, 0, "취소된 P는 횟수에 안 셈");
    }
    // 성공 후: 다른 값을 성공으로 재사용하지 않음
    resetWeekMemoSyncForTest();
    {
      const { s, write } = fakeStore();
      assert.equal(await syncWeekMemo(P, write), "written");
      assert.equal(await syncWeekMemo(Q, write), "written");
      assert.equal(s.stored, weekMemo(Q));
      assert.equal(await syncWeekMemo(P, write), "written", "마지막 쓰기가 Q라 P는 다시 씀");
      assert.equal(s.stored, weekMemo(P));
      assert.equal(s.calls.length, 3);
    }
    // 실패 후: 시도 횟수를 공유하지 않음
    resetWeekMemoSyncForTest();
    {
      const { s, write } = fakeStore();
      s.plan.push(false, false);
      assert.equal(await syncWeekMemo(P, write), "failed");
      assert.equal(await syncWeekMemo(P, write), "failed");
      assert.equal(await syncWeekMemo(Q, write), "written");
      assert.equal(weekMemoSyncStateForTest(P).attempts, 2);
      assert.equal(weekMemoSyncStateForTest(Q).attempts, 1);
      assert.equal(s.stored, weekMemo(Q));
    }
  }
  // 새 확인 시각은 상한 초기화, 진행 중 same은 합류
  resetWeekMemoSyncForTest();
  const { s, write } = fakeStore();
  s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) await syncWeekMemo(X, write);
  assert.equal(await syncWeekMemo(X, write), "failed");
  const Z = R(60, 1);
  const d = deferred<boolean>();
  s.plan.push(d);
  const pz = syncWeekMemo(Z, write);
  await until(() => s.calls.length === 4, "Z 시작");
  const pz2 = syncWeekMemo(Z, write, { skip: "same" });
  d.resolve(true);
  assert.deepEqual(await Promise.all([pz, pz2]), ["written", "written"]);
  assert.equal(s.calls.length, 4);
});

test("2.104.6 같은 확인 시각 값별 시도 횟수: A 3회 실패→B→A는 더 안 씀(역순도), 새 확인 시각은 초기화", async () => {
  const A = R(60, 0), B = R(61, 0);
  for (const [P, Q] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    s.plan.push(false, false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(P, write), "failed");
    assert.equal(await syncWeekMemo(Q, write), "failed");
    assert.equal(s.calls.length, 4);
    assert.equal(await syncWeekMemo(P, write), "failed");
    assert.equal(s.calls.length, 4, "P는 번갈아도 3번을 넘지 못함");
    assert.equal(weekMemoSyncStateForTest(P).attempts, 3);
    assert.equal(weekMemoSyncStateForTest(Q).attempts, 1);
    const P2 = { ...P, checkedAt: at(1) };
    assert.equal(await syncWeekMemo(P2, write), "written", "더 새 checkedAt은 횟수 초기화");
    assert.equal(s.calls.length, 5);
  }
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 GitHub(바깥 요청만 흉내)

type Gate = Promise<void> | "hang" | undefined;
type M = "GET" | "PATCH" | "POST";
function fakeHub(desc?: string | null) {
  const h = {
    desc: desc as string | null | undefined,
    raw: undefined as string | undefined, // GET 200 응답 본문을 그대로(형식 틀림 시험)
    calls: [] as { method: string; body?: string }[],
    applied: [] as string[],
    gates: { GET: [] as Gate[], PATCH: [] as Gate[], POST: [] as Gate[] },
    fail: { GET: 0, PATCH: 0, POST: 0 },
    aborted: 0,
    f: null as unknown as typeof fetch,
  };
  const memoPath = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  h.f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = (init?.method ?? "GET") as M;
    h.calls.push({ method, body: init?.body ? String(init.body) : undefined });
    const gate = h.gates[method]?.shift();
    if (gate) {
      const signal = init?.signal ?? undefined;
      await new Promise<void>((res, rej) => {
        const onAbort = () => { h.aborted++; rej(new DOMException("aborted", "AbortError")); };
        if (signal?.aborted) return onAbort();
        signal?.addEventListener("abort", onAbort, { once: true });
        if (gate !== "hang") void gate.then(() => { signal?.removeEventListener("abort", onAbort); res(); });
      });
    }
    if (h.fail[method] > 0) { h.fail[method]--; return json(500, {}); }
    if (u.pathname === memoPath && method === "GET") {
      if (h.raw !== undefined) return new Response(h.raw, { status: 200, headers: { "content-type": "application/json" } });
      return h.desc === undefined ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.desc });
    }
    if (u.pathname === memoPath && method === "PATCH") {
      if (h.desc === undefined) return json(404, { message: "Not Found" });
      h.desc = JSON.parse(String(init!.body)).description;
      h.applied.push(h.desc!);
      return json(200, {});
    }
    if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") {
      h.desc = JSON.parse(String(init!.body)).description;
      h.applied.push(h.desc!);
      return json(201, {});
    }
    return json(404, {});
  }) as typeof fetch;
  return h;
}
const writes = (h: ReturnType<typeof fakeHub>) => h.calls.filter((c) => c.method !== "GET").length;
const realWrite = (h: ReturnType<typeof fakeHub>, timeoutMs?: number): WeekMemoWrite => (r, ctx) => writeWeekMemo(r, ENV, h.f, { beginWrite: ctx.beginWrite, timeoutMs });

test("2.104.6 writeWeekMemo 다시 읽기: 404·빈 설명·지난 메모는 씀, 잘못된 메모·description 없음·타입 틀림·JSON 예외는 쓰기 0회 failed", async () => {
  const r = R(63, 0);
  const expired = weekMemo({ pct: 90, resetsAt: at(-60), checkedAt: at(-7 * 24 * 60) }); // 정상 형식, 이미 지난 주
  const writesOk: [string, string | null | undefined, number][] = [
    ["404(라벨 없음)", undefined, 2], // PATCH 404 → POST
    ["빈 설명", "", 1],
    ["설명 null(GitHub의 설명 없는 라벨)", null, 1],
    ["지난 메모", expired, 1],
  ];
  for (const [name, desc, n] of writesOk) {
    const h = fakeHub(desc);
    assert.equal(await writeWeekMemo(r, ENV, h.f), "written", name);
    assert.equal(writes(h), n, name);
    assert.deepEqual(h.applied, [weekMemo(r)], `${name}: 쓰기 1회`);
  }
  const unknown: [string, (h: ReturnType<typeof fakeHub>) => void][] = [
    ["공백만 있는 설명", (h) => { h.desc = "   "; }],
    ["잘린 메모", (h) => { h.desc = weekMemo(r).slice(0, 20); }],
    ["형식 틀린 메모", (h) => { h.desc = "7일 abc% · 초기화 x · 확인 y"; }],
    ["description 키 없음", (h) => { h.raw = JSON.stringify({ name: WEEKLY_MEMO_LABEL }); }],
    ["description 숫자", (h) => { h.raw = JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 63 }); }],
    ["description 객체", (h) => { h.raw = JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: { pct: 63 } }); }],
    ["JSON 예외", (h) => { h.raw = "{not json"; }],
    ["본문 null", (h) => { h.raw = "null"; }],
  ];
  for (const [name, setup] of unknown) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(R(10, -30)));
    setup(h);
    const before = h.desc;
    assert.equal(await syncWeekMemo(r, realWrite(h)), "failed", name);
    assert.equal(writes(h), 0, `${name}: 쓰기 0회`);
    assert.equal(h.desc, before, name);
    assert.equal(weekMemoSyncStateForTest().lastIssued, null, `${name}: 실제 쓰기 전 실패는 쓰기 기록을 안 바꿈`);
  }
});

test("2.104.6 다시 읽기 경계: 확인 시각이 같으면 같은 글은 생략, 값이 다르면 보존", async () => {
  const r = R(63, 0);
  for (const [name, desc, want] of [
    ["같은 글(같은 시각·같은 값)", weekMemo(r), "skipped"],
    ["같은 시각·다른 값", weekMemo({ ...r, pct: 70 }), "skipped"],
    ["1ms 이른 시각", weekMemo({ ...r, pct: 70, checkedAt: new Date(Date.parse(r.checkedAt) - 1).toISOString() }), "written"],
    ["1ms 늦은 시각·같은 값", weekMemo({ ...r, checkedAt: new Date(Date.parse(r.checkedAt) + 1).toISOString() }), "skipped"],
  ] as const) {
    const h = fakeHub(desc);
    assert.equal(await writeWeekMemo(r, ENV, h.f), want, name);
    assert.equal(writes(h), want === "written" ? 1 : 0, name);
    if (want === "skipped") assert.equal(h.desc, desc, `${name}: 허브 값 그대로`);
  }
});

test("2.104.6 writeWeekMemo: 쓰기 토큰 없음·PATCH 404 뒤 POST 실패는 failed, 쓰기 기록은 실제 쓰기 때만 바뀜", async () => {
  const r = R(63, 0);
  const h0 = fakeHub();
  assert.equal(await writeWeekMemo(r, {}, h0.f), "failed");
  assert.equal(await syncWeekMemo(r, (x, ctx) => writeWeekMemo(x, { GITHUB_READ_TOKEN: "ghp_read_only" }, h0.f, { beginWrite: ctx.beginWrite })), "failed");
  assert.equal(h0.calls.length, 0, "쓰기 토큰 없음 → GitHub 호출 0회");
  assert.equal(weekMemoSyncStateForTest().lastIssued, null, "실제 쓰기 전 실패는 기록 안 바꿈");

  resetWeekMemoSyncForTest();
  const h = fakeHub(); // 라벨 없음 → PATCH 404 → POST 실패
  h.fail.POST = 1;
  assert.equal(await syncWeekMemo(r, realWrite(h)), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.desc, undefined);
  const st = weekMemoSyncStateForTest(r);
  assert.deepEqual([st.lastIssued, st.lastOk, st.attempts], [r, false, 1], "실제 쓰기를 보냈으니 기록됨");
  assert.equal(await syncWeekMemo(r, realWrite(h)), "written");
  assert.equal(h.desc, weekMemo(r));
});

test("2.104.6 제한 시간: 응답 없는 다시 읽기·PATCH는 중단되어 failed, 다음 쓰기와 POST는 진행", async () => {
  // 다시 읽기 시간 초과 → 쓰기 0회, 더 새 허브 값 보존, 쓰기 기록 그대로
  const C = weekMemo(R(80, 5));
  const h1 = fakeHub(C);
  h1.gates.GET.push("hang");
  assert.equal(await syncWeekMemo(R(63, 0), realWrite(h1, 20)), "failed");
  assert.equal(h1.aborted, 1, "가짜 fetch가 signal로 중단됨");
  assert.equal(writes(h1), 0);
  assert.equal(h1.desc, C);
  assert.equal(weekMemoSyncStateForTest().lastIssued, null);

  // A의 PATCH가 응답 없음 → 제한 시간 뒤 failed, 대기 중이던 B는 PATCH 404 → POST까지 진행
  resetWeekMemoSyncForTest();
  const h = fakeHub(); // 라벨 없음
  h.gates.PATCH.push("hang");
  const A = R(61, 0), B = R(62, 1);
  const pa = syncWeekMemo(A, realWrite(h, 20));
  await until(() => h.calls.some((c) => c.method === "PATCH"), "A PATCH 시작");
  const pb = syncWeekMemo(B, realWrite(h, 20));
  assert.equal(await pa, "failed");
  assert.equal(h.aborted, 1);
  assert.equal(await pb, "written");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  assert.equal(h.desc, weekMemo(B));
});

test("2.104.6 다시 읽기에서 더 새 허브 값이면 skipped, done·쓰기 기록·시도 횟수 그대로, 같은 값 다시 요청해도 안 씀", async () => {
  const P = R(55, -10), r = R(63, 0), C = weekMemo(R(80, 2));
  const h = fakeHub(weekMemo(R(50, -20)));
  assert.equal(await syncWeekMemo(P, realWrite(h)), "written");
  h.desc = C; // 엔진이 더 새 값을 기록
  const n = writes(h);
  assert.equal(await syncWeekMemo(r, realWrite(h)), "skipped");
  const st = weekMemoSyncStateForTest(r);
  assert.deepEqual([st.lastIssued, st.lastOk, st.attempts], [P, true, 0], "쓰기 기록·시도 횟수 그대로");
  assert.equal(await syncWeekMemo(r, realWrite(h)), "skipped", "done이 아니니 reused 아님, 다시 읽어 또 보존");
  assert.equal(writes(h), n, "쓰기 0회");
  assert.equal(h.desc, C);
});

test("2.104.6 대기 중 엔진 갱신: 차례가 온 쓰기가 다시 읽어 더 새 허브 값을 보존", async () => {
  const h = fakeHub(weekMemo(R(50, -20)));
  const xPatch = deferred<void>(), aGet = deferred<void>();
  h.gates.GET.push(undefined, aGet.promise);
  h.gates.PATCH.push(xPatch.promise);
  const X = R(55, -1), A = R(63, 0), C = weekMemo(R(80, 2));
  const px = syncWeekMemo(X, realWrite(h));
  await until(() => h.calls.some((c) => c.method === "PATCH"), "X PATCH 시작");
  const pa = syncWeekMemo(A, realWrite(h)); // X 뒤에서 대기
  xPatch.resolve();
  assert.equal(await px, "written");
  await until(() => h.calls.filter((c) => c.method === "GET").length === 2, "A 다시 읽기 시작");
  h.desc = C; // A가 기다리는 동안 엔진이 더 새 값을 기록
  aGet.resolve();
  assert.equal(await pa, "skipped");
  assert.equal(h.desc, C);
  assert.deepEqual(h.applied, [weekMemo(X)], "A는 쓰지 않음");
  assert.equal(await syncWeekMemo(A, realWrite(h)), "skipped", "같은 값을 다시 요청해도 보존");
  assert.deepEqual(h.applied, [weekMemo(X)]);
});

test("2.104.6 A 다시 읽기 지연 중 B(same) 등록 → A는 쓰기 0회, 메모 보존", async () => {
  const memo = weekMemo(R(60, -5));
  const h = fakeHub(memo);
  const aGet = deferred<void>();
  h.gates.GET.push(aGet.promise);
  const A = R(61, -1), B = R(60, 0);
  const pa = syncWeekMemo(A, realWrite(h));
  await until(() => h.calls.length === 1, "A 다시 읽기 시작");
  const pb = track(syncWeekMemo(B, realWrite(h), { skip: "same" }));
  await flush();
  assert.equal(pb.settled, false, "생략도 진행 중인 쓰기를 기다림");
  aGet.resolve();
  assert.equal(await pa, "stale");
  assert.equal(await pb.promise, "skipped");
  assert.equal(writes(h), 0, "낡은 A는 실제 쓰기 0회");
  assert.equal(h.desc, memo);
  assert.equal(weekMemoSyncStateForTest(A).attempts, 0);
});

test("2.104.6 A 쓰기 뒤 엔진 C(더 새), 그다음 B가 써야 함으로 와도 다시 읽어 C 보존", async () => {
  const h = fakeHub();
  const A = R(61, 0), B = R(60, 1), C = weekMemo(R(60, 3));
  assert.equal(await syncWeekMemo(A, realWrite(h)), "written");
  h.desc = C;
  const n = writes(h);
  assert.equal(await syncWeekMemo(B, realWrite(h)), "skipped");
  assert.equal(writes(h), n, "PATCH·POST 0회");
  assert.equal(h.desc, C);
});

test("2.104.6 첫 허브 읽기 500이면 쓰기 0회 failed, 더 새 허브 값 보존", async () => {
  const C = weekMemo(R(80, 5));
  const h = fakeHub(C);
  h.fail.GET = 1;
  const r = R(63, 0);
  assert.equal(await syncWeekMemo(r, realWrite(h)), "failed");
  assert.equal(writes(h), 0);
  assert.equal(await syncWeekMemo(r, realWrite(h)), "skipped", "다시 읽히면 더 새 C를 보존");
  assert.equal(writes(h), 0);
  assert.equal(h.desc, C);
});

test("2.104.6 세 호출(A, B, A 다시)을 네 때 × 박자 0·1·2로: 마지막 값이 남고 같은 값 실제 쓰기 한 번", async () => {
  const A = R(60, 0), B = R(61, 0); // 같은 확인 시각 → 나중에 부른 값이 채택
  const X = R(59, -1);
  for (const when of ["예약됨(시작 전)", "진행 중", "성공 뒤", "실패 뒤"] as const) {
    for (const k of [0, 1, 2]) {
      resetWeekMemoSyncForTest();
      const h = fakeHub(weekMemo(R(50, -20)));
      const label = `${when}, await ${k}번`;
      const gate = deferred<void>();
      const ps: Promise<string>[] = [];
      if (when === "예약됨(시작 전)") {
        h.gates.PATCH.push(gate.promise); // X가 실제 쓰기 중이라 A는 예약된 채 기다림
        ps.push(syncWeekMemo(X, realWrite(h)));
        await until(() => h.calls.some((c) => c.method === "PATCH"), "X PATCH");
        ps.push(syncWeekMemo(A, realWrite(h)));
      } else if (when === "진행 중") {
        h.gates.PATCH.push(gate.promise);
        ps.push(syncWeekMemo(A, realWrite(h)));
        await until(() => h.calls.some((c) => c.method === "PATCH"), "A PATCH");
      } else {
        if (when === "실패 뒤") h.fail.PATCH = 1;
        ps.push(syncWeekMemo(A, realWrite(h)));
        assert.equal(await ps[0], when === "성공 뒤" ? "written" : "failed", label);
      }
      await micro(k);
      ps.push(syncWeekMemo(B, realWrite(h)));
      await micro(k);
      const last = syncWeekMemo(A, realWrite(h));
      gate.resolve();
      const outs = await Promise.all([...ps, last]);
      await awaitWeekMemoIdle();
      assert.equal(h.desc, weekMemo(A), `${label}: 마지막에 부른 A가 남음`);
      assert.equal(h.applied.filter((d) => d === weekMemo(A)).length, 1, `${label}: A 실제 쓰기(성공) 한 번`);
      assert.equal(h.applied.filter((d) => d === weekMemo(B)).length, 0, `${label}: 취소된 B는 쓰지 않음`);
      assert.ok(["written", "reused"].includes(outs[outs.length - 1]), `${label}: ${outs.join(",")}`);
    }
  }
});

test("2.104.6 취소가 정해졌지만 아직 안 끝난 한 박자(await 0·1·2)에 같은 호출이 와도 취소된 작업에 합류하지 않음", async () => {
  const X = R(60, 0), Y = R(61, 0); // 같은 확인 시각
  for (const k of [0, 1, 2]) {
    // (1) 진행 중 X가 실제 쓰기 직전 확인에서 취소됨(beginWrite=false) → 끝나기 전 k박자 안에 X 다시
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(R(50, -20)));
    const xGet = deferred<void>();
    h.gates.GET.push(xGet.promise);
    const refused = deferred<void>();
    const write: WeekMemoWrite = (r, ctx) => writeWeekMemo(r, ENV, h.f, { beginWrite: () => { const ok = ctx.beginWrite(); if (!ok) refused.resolve(); return ok; } });
    const p1 = syncWeekMemo(X, write);
    await until(() => h.calls.length === 1, "X 다시 읽기 시작");
    const p2 = syncWeekMemo(Y, write); // Y가 최신 → X는 취소가 정해짐
    xGet.resolve();
    await refused.promise; // 취소가 정해진 바로 다음 박자(작업은 아직 안 끝남)
    for (let i = 0; i < k; i++) await Promise.resolve(); // micro()는 함수 await 자체가 한 박자라 여기선 직접 센다
    const p3 = syncWeekMemo(X, write); // 취소된 X에 붙지 않고 새로 예약
    const outs = await Promise.all([p1, p2, p3]);
    assert.equal(outs[0], "stale", `k=${k}`);
    assert.equal(outs[1], "stale", `k=${k}: Y는 다시 등록된 X에 밀림`);
    assert.equal(outs[2], "written", `k=${k}: 취소된 작업의 stale을 같이 받지 않음`);
    assert.equal(h.desc, weekMemo(X));
    assert.deepEqual(h.applied, [weekMemo(X)], `k=${k}: X 실제 쓰기 한 번`);

    // (2) 예약(한 칸)된 A가 같은 시각의 B에 밀려 취소된 직후 k박자 안에 A 다시 → 새 예약으로 씀
    resetWeekMemoSyncForTest();
    const { s, write: w2 } = fakeStore();
    const d = deferred<boolean>();
    s.plan.push(d);
    const pz = syncWeekMemo(R(59, -1), w2); // 실행 중(실제 쓰기 지연)
    await until(() => s.calls.length === 1, "Z 시작");
    const pa = track(syncWeekMemo(X, w2));
    await micro(k);
    const pb = syncWeekMemo(Y, w2); // A 예약 취소(정해짐, 아직 settle 전)
    await micro(k);
    const pa2 = syncWeekMemo(X, w2);
    assert.equal(pa.settled, false, "취소된 예약은 실행 중 쓰기가 끝날 때까지 settle 전");
    d.resolve(true);
    assert.deepEqual(await Promise.all([pz, pa.promise, pb, pa2]), ["written", "stale", "stale", "written"], `k=${k}`);
    assert.deepEqual(s.calls.map((c) => c.pct), [59, 60]);

    // (3) 더 새 C가 있으면 A·B·A 셋 다 stale, 쓰기 0회(시험장 #702)
    resetWeekMemoSyncForTest();
    const t = fakeStore();
    assert.equal(await syncWeekMemo(R(70, 5), t.write), "written");
    const ps = [syncWeekMemo(X, t.write)];
    await micro(k);
    ps.push(syncWeekMemo(Y, t.write));
    await micro(k);
    ps.push(syncWeekMemo(X, t.write));
    assert.deepEqual(await Promise.all(ps), ["stale", "stale", "stale"], `k=${k}`);
    assert.equal(t.s.calls.length, 1, "C 말고 쓰기 0회");
  }
});

/** ctx를 받지 않는 일반 write(스텝 서명 (r) => Promise<boolean>): 부르면 곧 실제 쓰기. */
function plainStore(initial: string | null = null) {
  const s = { stored: initial, calls: [] as WeekReading[], plan: [] as Step[] };
  const write = async (r: WeekReading): Promise<boolean> => {
    s.calls.push(r);
    const step = s.plan.shift() ?? true;
    if (step === "throw") throw new Error("boom");
    const ok = typeof step === "boolean" ? step : await step.promise;
    if (ok) s.stored = weekMemo(r);
    return ok;
  };
  return { s, write };
}

test("2.104.6 ctx 없는 일반 write: 진행 중 A 뒤의 B(same)는 씀(ii), 진행 중 B에 same B는 합류(iv), 진행 중 기록은 lastOk=null", async () => {
  const A = R(61, 0), B = R(60, 1);
  {
    const { s, write } = plainStore(weekMemo(R(60, -5)));
    const d = deferred<boolean>();
    s.plan.push(d);
    const pa = syncWeekMemo(A, write);
    await until(() => s.calls.length === 1, "A 시작");
    const st = weekMemoSyncStateForTest();
    assert.deepEqual([st.lastIssued, st.lastOk], [A, null], "일반 write도 호출 때 실제 쓰기로 기록");
    const pb = syncWeekMemo(B, write, { skip: "same" });
    await flush();
    d.resolve(true);
    assert.deepEqual(await Promise.all([pa, pb]), ["written", "written"]);
    assert.deepEqual(s.calls.map((c) => c.pct), [61, 60]);
    assert.equal(s.stored, weekMemo(B));
  }
  resetWeekMemoSyncForTest();
  {
    const { s, write } = plainStore(weekMemo(R(60, -5)));
    const d = deferred<boolean>();
    s.plan.push(true, false, d);
    assert.equal(await syncWeekMemo(A, write), "written");
    assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
    const p1 = syncWeekMemo(B, write, { skip: "same" }); // lastOk=false → 다시 씀
    await until(() => s.calls.length === 3, "B 다시 시작");
    const p2 = track(syncWeekMemo(B, write, { skip: "same" })); // 진행 중(lastOk=null) → 합류
    await flush();
    assert.equal(p2.settled, false);
    d.resolve(true);
    assert.deepEqual(await Promise.all([p1, p2.promise]), ["written", "written"]);
    assert.equal(s.calls.length, 3);
    assert.equal(s.stored, weekMemo(B));
  }
  // ctx는 받지만 beginWrite를 부르지 않는 write: 끝난 뒤에라도 실제 쓰기로 기록 → 다음엔 reused
  resetWeekMemoSyncForTest();
  {
    let n = 0;
    const w: WeekMemoWrite = async (_r, _ctx) => { n++; return true; };
    assert.equal(await syncWeekMemo(A, w), "written");
    assert.equal(weekMemoSyncStateForTest().lastOk, true);
    assert.equal(await syncWeekMemo(A, w), "reused");
    assert.equal(n, 1);
  }
});

test("2.104.6 skip=newer도 진행 중 쓰기가 끝날 때까지 기다린 뒤 skipped(성공·실패 각각)", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const d = deferred<boolean>();
    s.plan.push(d);
    const pa = syncWeekMemo(R(61, 0), write);
    await until(() => s.calls.length === 1, "A 시작");
    const pb = track(syncWeekMemo(R(62, 1), write, { skip: "newer" }));
    await flush();
    await flush();
    assert.equal(pb.settled, false, `A가 풀리기 전엔 settle하지 않음(ok=${ok})`);
    d.resolve(ok);
    assert.equal(await pb.promise, "skipped");
    assert.equal(await pa, ok ? "written" : "failed");
    assert.equal(s.calls.length, 1, "newer는 write 호출을 늘리지 않음");
  }
});

test("2.104.6 숫자 경계: NaN·Infinity·잘못된 시각은 쓰기 0회 failed, 아주 큰 값은 메모 범위로, 소수 정밀도 차이는 같은 값", async () => {
  const { s, write } = fakeStore();
  for (const bad of [
    { ...R(60, 0), pct: Number.NaN },
    { ...R(60, 0), pct: Number.POSITIVE_INFINITY },
    { ...R(60, 0), pct: Number.NEGATIVE_INFINITY },
    { ...R(60, 0), checkedAt: "+275760-09-13T00:00:00.001Z" }, // Date 최대 바로 뒤 → NaN
    { ...R(60, 0), resetsAt: "not-a-date" },
  ]) assert.equal(await syncWeekMemo(bad, write), "failed", JSON.stringify(bad));
  assert.equal(s.calls.length, 0, "무효 값은 write 0회");
  // 아주 큰 값(Number.MAX_VALUE·1e308)도 넘치지 않고 메모는 0~100 범위로 남음
  const huge = { ...R(60, 1), pct: Number.MAX_VALUE };
  assert.equal(await syncWeekMemo(huge, write), "written");
  assert.match(s.stored!, /^7일 100% /);
  const n0 = s.calls.length;
  assert.equal(await syncWeekMemo({ ...huge, pct: 1e308 }, write), "reused", "1e308도 같은 메모(100%) → 다시 쓰지 않음");
  assert.equal(s.calls.length, n0);
  const tiny = { ...R(60, 2), pct: Number.MIN_VALUE };
  assert.equal(await syncWeekMemo(tiny, write), "written");
  assert.match(s.stored!, /^7일 0% /);
  // 소수 정밀도: 0.1+0.2(=0.30000000000000004)와 0.3은 메모 글자가 같으니 같은 값 → 성공 뒤 reused
  const a = { ...R(0.3, 3) }, b = { ...a, pct: 0.1 + 0.2 };
  assert.equal(weekMemo(a), weekMemo(b));
  assert.equal(await syncWeekMemo(a, write), "written");
  const n = s.calls.length;
  assert.equal(await syncWeekMemo(b, write), "reused");
  assert.equal(s.calls.length, n, "정밀도 차이로 다시 쓰지 않음");
});
