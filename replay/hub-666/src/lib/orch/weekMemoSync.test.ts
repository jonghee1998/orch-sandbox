// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
// ① 실패하면 같은 값은 첫 시도 포함 최대 3번(값별·확인 시각별) ② 쓰기는 한 줄씩 순서대로(낡은 값이 새 값을 덮지 않음)
// ③ 생략(skipped)은 성공(done)이 아니다 ④ 더 새 허브 메모(엔진이 쓴 값)는 덮지 않는다(쓰기 직전 다시 읽기)
// 앞쪽은 가짜 write로 줄 세우기 규칙을, 뒤쪽은 실제 writeWeekMemo(다시 읽기·PATCH·POST)를 가짜 허브에 이어 본다.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, afterWeekMemoIdle, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoKey, weekMemoSyncSnapshotForTest, type WeekMemoSyncOutcome, type WeekMemoWriter } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const NOW = Date.now();
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
const RESET = at(3 * 24 * 60);
/** 실시간 값: pct, 확인 시각(지금 기준 분) */
const rd = (pct: number, checkedMin: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: at(checkedMin) });
const key = (r: WeekReading) => `${r.pct}@${new Date(Date.parse(r.resetsAt)).toISOString()}`;
const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const flush = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
async function until(cond: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) { if (cond()) return; await new Promise((r) => setImmediate(r)); }
  assert.fail(`기다림 시간 초과: ${what}`);
}
function track<T>(p: Promise<T>) {
  const s = { settled: false, value: undefined as T | undefined };
  p.then((v) => { s.settled = true; s.value = v; });
  return s;
}

/** 가짜 write: 호출 기록, 마지막으로 기록된 값(가짜 저장소), 동시 실행 수. plan 순서대로 결과(true/false/"throw"/지연 Promise). */
function fakeStore(initial: WeekReading | null = null) {
  const s = {
    calls: [] as WeekReading[],
    stored: initial,
    running: 0,
    maxRunning: 0,
    plan: [] as (boolean | "throw" | Promise<boolean>)[],
    write: (async (r: WeekReading) => {
      s.calls.push(r);
      s.running++;
      s.maxRunning = Math.max(s.maxRunning, s.running);
      try {
        const p = s.plan.length ? s.plan.shift()! : true;
        if (p === "throw") throw new Error("boom");
        const ok = await p;
        if (ok) s.stored = r;
        return ok;
      } finally { s.running--; }
    }) as WeekMemoWriter,
  };
  return s;
}

test.beforeEach(() => resetWeekMemoSyncForTest());

test("실패 뒤 같은 checkedAt 재호출은 다시 쓰고 성공 뒤에는 reused", async () => {
  const s = fakeStore();
  const A = rd(61, 0);
  s.plan.push(false);
  assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(await syncWeekMemo(A, s.write), "written");
  assert.equal(s.calls.length, 2, "실패 뒤 두 번째 호출에서 다시 씀");
  assert.equal(await syncWeekMemo(A, s.write), "reused");
  assert.equal(await syncWeekMemo({ ...A }, s.write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤에는 추가 호출 0");
  assert.deepEqual(s.stored, A);
});

test("같은 값 3회 실패 뒤 4번째는 쓰기 0회 failed, 더 새 checkedAt은 횟수 새로 시작", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const s = fakeStore();
  const A = rd(61, 0);
  s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
  assert.equal(weekMemoSyncSnapshotForTest().attempts[key(A)], 3);
  const A2 = rd(61, 1); // 같은 값, 더 새 확인 시각
  assert.equal(await syncWeekMemo(A2, s.write), "written");
  assert.equal(s.calls.length, 4, "더 새 checkedAt이면 다시 시도");
  assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [key(A2)]: 1 });
});

test("write가 throw해도 failed이고 다음 호출에서 재시도", async () => {
  const s = fakeStore();
  const A = rd(61, 0);
  s.plan.push("throw");
  assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false, "throw는 성공으로 치지 않음");
  assert.equal(await syncWeekMemo(A, s.write), "written");
  assert.equal(s.calls.length, 2);
});

test("동시 두 호출(같은 checkedAt·같은 값)은 쓰기 1회, 둘 다 written", async () => {
  const s = fakeStore();
  const A = rd(61, 0);
  const out = await Promise.all([syncWeekMemo(A, s.write), syncWeekMemo({ ...A }, s.write)]);
  assert.deepEqual(out, ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("순서 보장: 낡은 A 쓰기 지연 중 새 B가 오면 A→B 순서, 최종 B, 동시 실행 없음", async () => {
  const s = fakeStore();
  const A = rd(61, 0), B = rd(62, 1);
  const gate = deferred<boolean>();
  s.plan.push(gate.promise);
  const pa = syncWeekMemo(A, s.write);
  await until(() => s.calls.length === 1, "A write 시작");
  const pb = syncWeekMemo(B, s.write);
  await flush();
  assert.equal(s.calls.length, 1, "A가 끝나기 전에는 B를 시작하지 않음");
  gate.resolve(true);
  assert.deepEqual(await Promise.all([pa, pb]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B, "마지막 기록은 새 값 B");
  assert.equal(s.maxRunning, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 뒤의 A는 쓰기 0회 stale, A가 대기 중일 때 B가 오면 A도 stale", async () => {
  const s = fakeStore();
  const A = rd(61, 0), B = rd(62, 1);
  assert.equal(await syncWeekMemo(B, s.write), "written");
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.stored, B);

  resetWeekMemoSyncForTest();
  const t = fakeStore();
  const Z = rd(50, -5);
  const gate = deferred<boolean>();
  t.plan.push(gate.promise);
  const pz = syncWeekMemo(Z, t.write);
  await until(() => t.calls.length === 1, "Z write 시작");
  const pa = syncWeekMemo(A, t.write); // Z 뒤에 대기
  const pb = syncWeekMemo(B, t.write);
  gate.resolve(true);
  assert.deepEqual(await Promise.all([pz, pa, pb]), ["written", "stale", "written"]);
  assert.deepEqual(t.calls, [Z, B], "대기 중이던 A는 write 없이 stale");
  assert.deepEqual(t.stored, B);
});

test("B 3회 실패 뒤 낡은 A는 stale이고 B의 시도 횟수·상태는 그대로", async () => {
  const s = fakeStore();
  const A = rd(61, 0), B = rd(62, 1);
  s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, s.write), "failed");
  const before = weekMemoSyncSnapshotForTest();
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.deepEqual(weekMemoSyncSnapshotForTest(), before, "B의 시도 횟수·상태 그대로");
  assert.equal(before.attempts[key(B)], 3);
  assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.equal(s.calls.length, 3);
});

test("stale도 최신 쓰기를 기다림: B 성공·실패 각각 풀린 뒤에만 settle", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const A = rd(61, 0), B = rd(62, 1);
    const gate = deferred<boolean>();
    s.plan.push(gate.promise);
    const pb = syncWeekMemo(B, s.write);
    await until(() => s.calls.length === 1, "B write 시작");
    const a = track(syncWeekMemo(A, s.write));
    await flush();
    assert.equal(a.settled, false, `B(${ok})가 풀리기 전에는 A가 settle하지 않음`);
    gate.resolve(ok);
    assert.equal(await pb, ok ? "written" : "failed");
    await flush();
    assert.equal(a.settled, true);
    assert.equal(a.value, "stale");
    assert.equal(s.calls.length, 1, "A는 write 0회");
  }
});

test("awaitWeekMemoIdle: 지연 중 settle 안 함, 성공·실패 뒤 settle, 쓰기 없으면 즉시, 기다리는 중 들어온 쓰기도 기다림", async () => {
  const idle0 = track(awaitWeekMemoIdle());
  await flush(2);
  assert.equal(idle0.settled, true, "쓰기가 없으면 즉시 settle");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const gate = deferred<boolean>();
    s.plan.push(gate.promise);
    const p = syncWeekMemo(rd(61, 0), s.write);
    await until(() => s.calls.length === 1, "write 시작");
    const idle = track(awaitWeekMemoIdle());
    await flush();
    assert.equal(idle.settled, false);
    gate.resolve(ok);
    await p;
    await flush();
    assert.equal(idle.settled, true, `쓰기 ${ok ? "성공" : "실패"} 뒤 settle(reject 없음)`);
    assert.equal(s.calls.length, 1, "새 쓰기를 시작하지 않음");
  }
  // 기다리는 중에 들어온 쓰기까지 끝나야 settle
  resetWeekMemoSyncForTest();
  const s = fakeStore();
  const g1 = deferred<boolean>(), g2 = deferred<boolean>();
  s.plan.push(g1.promise, g2.promise);
  void syncWeekMemo(rd(61, 0), s.write);
  await until(() => s.calls.length === 1, "첫 쓰기 시작");
  const idle = track(awaitWeekMemoIdle());
  void syncWeekMemo(rd(62, 1), s.write);
  g1.resolve(true);
  await until(() => s.calls.length === 2, "둘째 쓰기 시작");
  await flush();
  assert.equal(idle.settled, false, "기다리는 중 들어온 쓰기도 기다림");
  g2.resolve(true);
  await flush();
  assert.equal(idle.settled, true);
});

test("skip=same (i): 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const s = fakeStore(rd(60, -10)); // 허브 메모 60% 가정
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(s.calls.length, 0, "낡은 A는 write 0회");
  assert.equal(weekMemoSyncSnapshotForTest().done[key(B)] ?? false, false, "생략은 done이 아님");
  assert.equal(await syncWeekMemo(B, s.write), "written", "생략 뒤 skip 없이 넣으면 reused가 아니라 write");
  assert.deepEqual(s.calls, [B]);
  // 생략 조건부 예약(same)에 skip 없는 요청이 붙으면 꼭 쓴다(생략으로 끝나지 않음)
  resetWeekMemoSyncForTest();
  const gate = deferred<"skipped">();
  const calls: WeekReading[] = [];
  const w: WeekMemoWriter = async (r) => { calls.push(r); return calls.length === 1 ? gate.promise : true; };
  const pz = syncWeekMemo(rd(50, -5), w); // 앞 쓰기(실제로는 쓰지 않고 끝남)
  await until(() => calls.length === 1, "앞 쓰기 시작");
  const pSame = syncWeekMemo(B, w, { skip: "same" });
  const pMust = syncWeekMemo(B, w);
  gate.resolve("skipped");
  assert.deepEqual(await Promise.all([pz, pSame, pMust]), ["skipped", "written", "written"]);
  assert.deepEqual(calls.slice(1), [B], "B를 한 번 씀");
});

test("skip=same (ii)(iii): A가 진행 중이거나 성공한 뒤 B(same)는 쓰여 최종 B", async () => {
  // (ii) A 쓰기가 시작·지연된 중
  const s = fakeStore(rd(60, -10));
  const A = rd(61, 0), B = rd(60, 1);
  const gate = deferred<boolean>();
  s.plan.push(gate.promise);
  const pa = syncWeekMemo(A, s.write);
  await until(() => s.calls.length === 1, "A write 시작");
  const pb = syncWeekMemo(B, s.write, { skip: "same" });
  gate.resolve(true);
  assert.deepEqual(await Promise.all([pa, pb]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B], "호출 순서 A→B");
  assert.deepEqual(s.stored, B, "마지막 기록 B(60%)");
  // (iii) A 쓰기가 성공한 뒤
  resetWeekMemoSyncForTest();
  const t = fakeStore(rd(60, -10));
  assert.equal(await syncWeekMemo(A, t.write), "written");
  assert.equal(await syncWeekMemo(B, t.write, { skip: "same" }), "written", "lastIssued(A)와 값이 달라 B를 씀");
  assert.deepEqual(t.calls, [A, B]);
  assert.deepEqual(t.stored, B);
});

test("skip=same (iv): 복구 쓰기 실패 뒤 같은 B(same)는 다시 쓰고, 같은 값 진행 중이면 합류", async () => {
  const s = fakeStore(rd(60, -10));
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  s.plan.push(false);
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "failed");
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false);
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "written", "lastOk=false라 생략하지 않고 다시 씀");
  assert.deepEqual(s.calls, [A, B, B]);
  assert.deepEqual(s.stored, B);
  // 같은 값의 앞선 쓰기가 진행 중(lastOk=null)이면 생략으로 끝나지 않고 합류
  resetWeekMemoSyncForTest();
  const t = fakeStore(rd(60, -10));
  const C = rd(60, 2);
  const gate = deferred<boolean>();
  t.plan.push(gate.promise);
  const pc = syncWeekMemo(C, t.write);
  await until(() => t.calls.length === 1, "C write 시작");
  const pc2 = track(syncWeekMemo(C, t.write, { skip: "same" }));
  await flush();
  assert.equal(pc2.settled, false, "진행 중인 같은 값 쓰기를 기다림(생략으로 바로 끝내지 않음)");
  gate.resolve(true);
  assert.equal(await pc, "written");
  await flush();
  assert.equal(pc2.value, "written");
  assert.equal(t.calls.length, 1, "합류: write 1회");
});

test("skip=newer (v): lastIssued 유무·lastOk와 상관없이 쓰기 0회, 엔진 값 C 그대로", async () => {
  const C = rd(80, 3);
  // lastIssued 있음(A 성공)
  const s = fakeStore();
  const A = rd(60, 0), B = rd(61, 1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  s.stored = C; // 엔진이 더 새 값 C를 기록
  assert.equal(await syncWeekMemo(B, s.write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.stored, C);
  assert.equal(weekMemoSyncSnapshotForTest().done[key(B)] ?? false, false);
  // lastIssued 없음
  resetWeekMemoSyncForTest();
  const t = fakeStore(C);
  assert.equal(await syncWeekMemo(B, t.write, { skip: "newer" }), "skipped");
  assert.equal(t.calls.length, 0);
  // lastOk=false
  resetWeekMemoSyncForTest();
  const u = fakeStore(C);
  u.plan.push(false);
  assert.equal(await syncWeekMemo(A, u.write), "failed");
  assert.equal(await syncWeekMemo(B, u.write, { skip: "newer" }), "skipped");
  assert.equal(await syncWeekMemo(A, u.write, { skip: "newer" }), "stale");
  assert.equal(u.calls.length, 1);
  assert.deepEqual(u.stored, C);
});

test("같은 checkedAt 다른 값: 진행 중·성공 후·실패 후 × 두 순서 — 나중 값 채택, 합류·횟수 공유 없음", async () => {
  const A = rd(61, 0), B = rd(62, 0); // 같은 확인 시각, 다른 값(동시 조회 결과가 다를 수 있음)
  for (const [X, Y] of [[A, B], [B, A]] as const) {
    // 진행 중
    resetWeekMemoSyncForTest();
    let s = fakeStore();
    const gate = deferred<boolean>();
    s.plan.push(gate.promise);
    const px = syncWeekMemo(X, s.write);
    await until(() => s.calls.length === 1, "X write 시작");
    const py = syncWeekMemo(Y, s.write);
    gate.resolve(true);
    assert.deepEqual(await Promise.all([px, py]), ["written", "written"], "Y는 X의 진행 중 쓰기에 합류하지 않음");
    assert.deepEqual(s.calls, [X, Y]);
    assert.deepEqual(s.stored, Y, "나중에 등록된 값 채택");
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [key(X)]: 1, [key(Y)]: 1 });
    // 성공 후
    resetWeekMemoSyncForTest();
    s = fakeStore();
    assert.equal(await syncWeekMemo(X, s.write), "written");
    assert.equal(await syncWeekMemo(Y, s.write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.deepEqual(s.stored, Y);
    assert.equal(await syncWeekMemo(X, s.write), "written", "Y가 덮은 뒤 X 다시 → 다시 씀");
    assert.deepEqual(s.calls, [X, Y, X]);
    assert.deepEqual(s.stored, X);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [key(X)]: 2, [key(Y)]: 1 });
    // 실패 후
    resetWeekMemoSyncForTest();
    s = fakeStore();
    s.plan.push(false);
    assert.equal(await syncWeekMemo(X, s.write), "failed");
    assert.equal(await syncWeekMemo(Y, s.write), "written");
    assert.deepEqual(s.stored, Y);
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [key(X)]: 1, [key(Y)]: 1 }, "횟수 공유 없음");
    // 진행 중 같은 값 same 합류 + 새 확인 시각 초기화
    const X2 = { ...X, checkedAt: at(1) };
    assert.equal(await syncWeekMemo(X2, s.write), "written");
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [key(X2)]: 1 }, "새 확인 시각에서 횟수 초기화");
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 시도 안 함(역순도), 더 새 checkedAt은 초기화", async () => {
  const A = rd(61, 0), B = rd(62, 0);
  for (const [X, Y] of [[A, B], [B, A]] as const) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    s.plan.push(false, false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, s.write), "failed");
    assert.equal(await syncWeekMemo(Y, s.write), "failed", "Y는 자기 횟수로 시도");
    assert.equal(s.calls.length, 4);
    assert.equal(await syncWeekMemo(X, s.write), "failed");
    assert.equal(s.calls.length, 4, "X는 번갈아 와도 더 시도하지 않음");
    assert.deepEqual(weekMemoSyncSnapshotForTest().attempts, { [key(X)]: 3, [key(Y)]: 1 });
    assert.equal(await syncWeekMemo(Y, s.write), "written");
    const X2 = { ...X, checkedAt: at(1) };
    assert.equal(await syncWeekMemo(X2, s.write), "written", "더 새 checkedAt이면 횟수 초기화");
    assert.equal(s.calls.length, 6);
  }
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 메모와 시도 횟수", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const A = rd(61, 0), B = rd(62, 1), C = rd(63, 2);
    const gate = deferred<boolean>();
    s.plan.push(gate.promise);
    const pa = syncWeekMemo(A, s.write);
    await until(() => s.calls.length === 1, "A write 시작");
    const pb = syncWeekMemo(B, s.write);
    const pc = syncWeekMemo(C, s.write);
    gate.resolve(ok);
    assert.deepEqual(await Promise.all([pa, pb, pc]), [ok ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(s.calls, [A, C], "B는 시작 전 취소");
    assert.deepEqual(s.stored, C);
    const snap = weekMemoSyncSnapshotForTest();
    assert.deepEqual(snap.attempts, { [key(C)]: 1 }, "B는 횟수에 세지 않음");
    assert.deepEqual(snap.lastIssued, C);
    assert.equal(snap.lastOk, true);
  }
});

test("취소가 정해진 쓰기에는 합류하지 않음: PATCH 직전 거절된 A가 끝나기 전에 A를 다시 부르면 새로 씀", async () => {
  const A = rd(61, 0), B = rd(62, 0); // 같은 확인 시각
  const readGate = deferred<void>(), endGate = deferred<void>();
  const log: string[] = [];
  let n = 0;
  const w: WeekMemoWriter = async (r, ctx) => {
    const me = ++n;
    if (me === 1) await readGate.promise; // A 재조회 중
    const ok = ctx.commit();
    log.push(`${r === A ? "A" : "B"}${me} ${ok}`);
    if (me === 1) await endGate.promise; // 거절이 정해진 뒤 아직 끝나지 않은 한 박자
    return ok ? "written" : "skipped";
  };
  const p1 = syncWeekMemo(A, w);
  await until(() => n === 1, "A 시작");
  const pB = syncWeekMemo(B, w); // 나중에 등록된 B 채택 → A 취소
  readGate.resolve();
  await until(() => log.length === 1, "A PATCH 직전 거절");
  const p2 = syncWeekMemo(A, w); // 다시 A가 최신 — 거절된 p1에 합류하면 안 됨
  endGate.resolve();
  assert.deepEqual(await Promise.all([p1, pB, p2]), ["stale", "stale", "written"]);
  assert.deepEqual(log, ["A1 false", "A2 true"], "B는 시작 전 취소, A는 새 예약으로 한 번 씀");
});

test("기다림 뒤 틈: stale·newer 대기가 끝난 직후 새 쓰기가 들어와도 대기한 호출은 쓰지 않고 새 쓰기는 한 번 실행", async () => {
  for (const kind of ["stale", "newer"] as const) for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const B = rd(62, 1), D = rd(63, 2);
    const gate = deferred<boolean>();
    s.plan.push(gate.promise);
    const pb = syncWeekMemo(B, s.write);
    await until(() => s.calls.length === 1, "B write 시작");
    const waiter = kind === "stale" ? syncWeekMemo(rd(61, 0), s.write) : syncWeekMemo({ ...B, pct: 70 }, s.write, { skip: "newer" });
    let pd: Promise<WeekMemoSyncOutcome> | null = null;
    // B가 끝나 대기가 풀리는 바로 그 틈에 새 쓰기 D가 들어온다
    void pb.then(async () => { for (let i = 0; i < gap; i++) await Promise.resolve(); pd = syncWeekMemo(D, s.write); });
    gate.resolve(true);
    assert.equal(await waiter, kind === "stale" ? "stale" : "skipped", `${kind} 한 박자 ${gap}`);
    await until(() => pd !== null, "D 등록");
    assert.equal(await pd!, "written");
    assert.deepEqual(s.calls, [B, D], `${kind} 한 박자 ${gap}: 대기한 호출은 쓰기 0회, D는 한 번`);
    assert.deepEqual(s.stored, D);
  }
});

test("취소로 끝났지만 목록에서 아직 안 지워진 한 박자(await 0·1·2번)에 같은 A가 오면 합류하지 않고 새로 씀(A·B·A 셋 다 stale 아님)", async () => {
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const A = rd(61, 0), B = rd(62, 0);
    const readGate = deferred<void>();
    const log: string[] = [];
    let n = 0;
    let p2: Promise<WeekMemoSyncOutcome> | null = null;
    const w: WeekMemoWriter = async (r, ctx) => {
      const me = ++n;
      if (me === 1) await readGate.promise;
      const ok = ctx.commit();
      log.push(`${r === A ? "A" : "B"}${me} ${ok}`);
      if (me === 1) {
        // 거절이 정해져 돌려준 뒤, 진행 중 목록에서 지워지기 전 한 박자(0·1·2번)에 같은 A가 온다
        void (async () => { for (let i = 0; i < gap; i++) await Promise.resolve(); p2 = syncWeekMemo(A, w); })();
      }
      return ok ? "written" : "skipped";
    };
    const p1 = syncWeekMemo(A, w);
    await until(() => n === 1, "A 시작");
    const pB = syncWeekMemo(B, w);
    readGate.resolve();
    await until(() => p2 !== null, "A 다시 호출");
    const out = await Promise.all([p1, pB, p2!]);
    assert.deepEqual(out, ["stale", "stale", "written"], `한 박자 ${gap}`);
    assert.deepEqual(log, ["A1 false", "A2 true"], `한 박자 ${gap}: A 실제 쓰기 한 번`);
  }
});

test("아주 큰·작은 값: pct 1e308·Number.MAX_VALUE·소수 정밀도와 최대 날짜에서도 열쇠가 유한하고 메모 글자 기준으로 같음", async () => {
  // 소수 정밀도: 0.1+0.2와 0.3은 같은 메모 글자 → 같은 값(성공 재사용)
  const s = fakeStore();
  const a = { pct: 0.1 + 0.2, resetsAt: RESET, checkedAt: at(0) };
  assert.equal(weekMemo(a), weekMemo({ ...a, pct: 0.3 }));
  assert.equal(weekMemoKey(a), weekMemoKey({ ...a, pct: 0.3 }));
  assert.equal(await syncWeekMemo(a, s.write), "written");
  assert.equal(await syncWeekMemo({ ...a, pct: 0.3 }, s.write), "reused");
  assert.equal(s.calls.length, 1);
  // 아주 큰 값: 메모처럼 100으로 묶이고 Infinity·NaN이 열쇠에 나오지 않음
  for (const big of [1e308, Number.MAX_VALUE, 1e308 + 1e308]) {
    const k = weekMemoKey({ pct: big, resetsAt: RESET });
    assert.match(k, /^100@/, String(big));
  }
  assert.equal(weekMemoKey({ pct: Number.MIN_VALUE, resetsAt: RESET }), weekMemoKey({ pct: 0, resetsAt: RESET }), "아주 작은 값은 0");
  assert.equal(weekMemoKey({ pct: -1e308, resetsAt: RESET }), weekMemoKey({ pct: 0, resetsAt: RESET }));
  // 확인 시각 경계: Date가 나타낼 수 있는 최대 시각은 등록, 넘으면 failed
  resetWeekMemoSyncForTest();
  const t = fakeStore();
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: new Date(8.64e15).toISOString() }, t.write), "written");
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.001Z" }, t.write), "failed");
  assert.equal(t.calls.length, 1);
});

test("잘못된 checkedAt은 등록·쓰기 없이 failed", async () => {
  const s = fakeStore();
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "bad" }, s.write), "failed");
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncSnapshotForTest().cur, null);
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 허브

type HubCall = { method: string; path: string; body?: string };
/** 가짜 허브 라벨 API. gates로 GET·PATCH를 한 번 멈출 수 있고, hang이면 signal이 올 때까지 응답하지 않는다. */
function fakeHub(memo: string | null) {
  const h = {
    memo,
    calls: [] as HubCall[],
    writes: [] as string[],
    aborted: 0,
    getGate: null as Promise<void> | null,
    patchGate: null as Promise<void> | null,
    hangGet: 0,
    hangPatch: 0,
    failGet: 0,
    failPatch: 0,
    failPost: 0,
    getBody: null as string | null,
    afterWrite: null as (() => void) | null,
    f: null as unknown as typeof fetch,
  };
  const memoPath = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
  const json = (status: number, j: unknown) => new Response(typeof j === "string" ? j : JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const hang = (signal?: AbortSignal | null) => new Promise<Response>((_, rej) => {
    signal?.addEventListener("abort", () => { h.aborted++; rej(new DOMException("aborted", "AbortError")); });
  });
  h.f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const body = init?.body ? String(init.body) : undefined;
    h.calls.push({ method, path: u.pathname, body });
    if (u.pathname === memoPath && method === "GET") {
      if (h.getGate) { const g = h.getGate; h.getGate = null; await g; }
      if (h.hangGet > 0) { h.hangGet--; return hang(init?.signal); }
      if (h.failGet > 0) { h.failGet--; return json(500, { name: WEEKLY_MEMO_LABEL, description: "" }); } // 본문이 읽혀도 상태 500이면 확인 불능
      if (h.getBody != null) return json(200, h.getBody);
      return h.memo == null ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.memo });
    }
    if (u.pathname === memoPath && method === "PATCH") {
      if (h.patchGate) { const g = h.patchGate; h.patchGate = null; await g; }
      if (h.hangPatch > 0) { h.hangPatch--; return hang(init?.signal); }
      if (h.failPatch > 0) { h.failPatch--; return json(500, {}); }
      if (h.memo == null) return json(404, { message: "Not Found" });
      h.memo = JSON.parse(body!).description;
      h.writes.push(h.memo!);
      h.afterWrite?.();
      return json(200, {});
    }
    if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") {
      if (h.failPost > 0) { h.failPost--; return json(500, {}); }
      const b = JSON.parse(body!);
      assert.equal(b.name, WEEKLY_MEMO_LABEL);
      h.memo = b.description;
      h.writes.push(h.memo!);
      return json(201, {});
    }
    return json(404, {});
  }) as typeof fetch;
  return h;
}
const realWriter = (h: ReturnType<typeof fakeHub>, timeoutMs = 5000, env: Record<string, string | undefined> = ENV): WeekMemoWriter =>
  (r, ctx) => writeWeekMemo(r, env, h.f, { beforeWrite: ctx.commit, timeoutMs });
const writesOf = (h: ReturnType<typeof fakeHub>) => h.calls.filter((c) => c.method === "PATCH" || c.method === "POST");

test("writeWeekMemo: 쓰기 토큰 없음은 fetch 0회 failed", async () => {
  const h = fakeHub(null);
  assert.equal(await writeWeekMemo(rd(61, 0), {}, h.f), "failed");
  assert.equal(await writeWeekMemo(rd(61, 0), { GITHUB_READ_TOKEN: "ghp_read_only", ORCH_GITHUB_TOKEN: "  " }, h.f), "failed");
  assert.equal(await syncWeekMemo(rd(61, 0), realWriter(h, 5000, {})), "failed");
  assert.equal(h.calls.length, 0);
});

test("writeWeekMemo: 재조회 404·빈 description·공백만·정상 형식 지난 메모는 쓰기 1회", async () => {
  const r = rd(61, 0);
  const cases: [string, string | null][] = [
    ["404(라벨 없음)", null],
    ["빈 description", ""],
    ["공백만 description", "   "],
    ["초기화 시각이 지난 메모", weekMemo({ pct: 90, resetsAt: at(-60), checkedAt: at(-120) })],
    ["확인 시각이 더 이른 메모", weekMemo(rd(40, -5))],
  ];
  for (const [what, memo] of cases) {
    const h = fakeHub(memo);
    assert.equal(await writeWeekMemo(r, ENV, h.f, { timeoutMs: 1000 }), "written", what);
    assert.equal(h.writes.length, 1, what);
    assert.equal(h.memo, weekMemo(r), what);
    if (memo == null) assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"], "PATCH 404 → POST로 생성");
  }
});

test("writeWeekMemo: 재조회 200이어도 description 없음·타입 틀림·JSON 예외·잘못된 메모면 쓰기 0회 failed", async () => {
  const bodies: [string, string][] = [
    ["description 키 없음", JSON.stringify({ name: WEEKLY_MEMO_LABEL })],
    ["description null", JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: null })],
    ["description 숫자", JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 123 })],
    ["JSON 아님", "{not json"],
    ["배열", "[]"],
    ["잘린 메모", JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: "7일 6" })],
    ["형식 틀린 메모", JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: "7일 120% · 초기화 x · 확인 y" })],
  ];
  for (const [what, body] of bodies) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(80, 2)));
    h.getBody = body;
    assert.equal(await syncWeekMemo(rd(61, 0), realWriter(h)), "failed", what);
    assert.equal(writesOf(h).length, 0, `${what}: 쓰기 0회`);
    assert.equal(h.memo, weekMemo(rd(80, 2)));
  }
});

test("writeWeekMemo: 재조회 500·시간 초과면 쓰기 0회 failed, 더 새 허브 값 보존", async () => {
  const C = weekMemo(rd(80, 2));
  const h = fakeHub(C);
  h.failGet = 1;
  assert.equal(await syncWeekMemo(rd(61, 0), realWriter(h)), "failed");
  assert.equal(writesOf(h).length, 0);
  resetWeekMemoSyncForTest();
  const t = fakeHub(C);
  t.hangGet = 1;
  const started = Date.now();
  assert.equal(await syncWeekMemo(rd(61, 0), realWriter(t, 30)), "failed");
  assert.ok(Date.now() - started < 3000, "제한 시간 뒤 끝남");
  assert.equal(t.aborted, 1, "응답 없는 조회를 signal로 중단");
  assert.equal(writesOf(t).length, 0);
  assert.equal(t.memo, C);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패는 failed, 다음 요청에서 다시 씀", async () => {
  const h = fakeHub(null);
  h.failPost = 1;
  const r = rd(61, 0);
  assert.equal(await syncWeekMemo(r, realWriter(h)), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.memo, null);
  assert.equal(await syncWeekMemo(r, realWriter(h)), "written");
  assert.equal(h.memo, weekMemo(r));
});

test("제한 시간: 응답 없는 PATCH는 중단되어 failed, 대기 중이던 다음 쓰기와 POST는 진행", async () => {
  const h = fakeHub(null);
  h.hangPatch = 1;
  const A = rd(61, 0), B = rd(62, 1);
  const pa = syncWeekMemo(A, realWriter(h, 30));
  await until(() => h.calls.some((c) => c.method === "PATCH"), "A PATCH 시작");
  const pb = syncWeekMemo(B, realWriter(h, 30));
  assert.deepEqual(await Promise.all([pa, pb]), ["failed", "written"]);
  assert.equal(h.aborted, 1, "응답 없는 PATCH를 signal로 중단");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"], "다음 쓰기의 PATCH 404 → POST 진행");
  assert.equal(h.memo, weekMemo(B));
});

test("낡은 캐시: 재조회에서 더 새 허브 값이면 skipped, done·쓰기 기록·시도 횟수 그대로", async () => {
  const C = weekMemo(rd(80, 2));
  const h = fakeHub(C);
  const r = rd(61, 0);
  const before = weekMemoSyncSnapshotForTest();
  assert.equal(await syncWeekMemo(r, realWriter(h)), "skipped");
  assert.equal(writesOf(h).length, 0);
  assert.equal(h.memo, C);
  const snap = weekMemoSyncSnapshotForTest();
  assert.equal(snap.done[key(r)] ?? false, false, "done 안 바뀜");
  assert.equal(snap.attempts[key(r)] ?? 0, 0, "시도 횟수 그대로");
  assert.deepEqual([snap.lastIssued, snap.lastOk], [before.lastIssued, before.lastOk], "쓰기 기록 그대로");
  // 같은 요청을 되풀이해도 상한에 걸리지 않고 매번 보존
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(r, realWriter(h)), "skipped");
  assert.equal(writesOf(h).length, 0);
});

test("대기 중 엔진 갱신: 앞 쓰기 대기 중 엔진이 더 새 값을 쓰면 skipped, 같은 값 다시 요청해도 쓰기 0회", async () => {
  const h = fakeHub(weekMemo(rd(40, -20)));
  const gate = deferred<void>();
  h.patchGate = gate.promise;
  const X = rd(50, -10), A = rd(61, 0);
  const px = syncWeekMemo(X, realWriter(h));
  await until(() => h.calls.some((c) => c.method === "PATCH"), "X PATCH 시작");
  const pa = syncWeekMemo(A, realWriter(h)); // X 뒤에 대기
  const C = weekMemo(rd(80, 2));
  h.afterWrite = () => { h.memo = C; h.afterWrite = null; }; // X 쓰기 직후, A가 시작하기 전에 엔진이 더 새 값 기록
  gate.resolve();
  assert.equal(await px, "written");
  assert.equal(await pa, "skipped");
  assert.equal(h.memo, C);
  assert.equal(await syncWeekMemo(A, realWriter(h)), "skipped", "같은 값 다시 요청");
  assert.deepEqual(h.writes, [weekMemo(X)], "A는 쓰기 0회");
  const snap = weekMemoSyncSnapshotForTest();
  assert.equal(snap.done[key(A)] ?? false, false);
  assert.equal(snap.attempts[key(A)] ?? 0, 0);
});

test("A 재조회 지연 → B same 등록 → A 조회 끝: 낡은 쓰기 0회, 최종 메모 보존", async () => {
  const M = weekMemo(rd(60, -5));
  const h = fakeHub(M);
  const gate = deferred<void>();
  h.getGate = gate.promise;
  const A = rd(61, 0), B = rd(60, 1);
  const pa = syncWeekMemo(A, realWriter(h));
  await until(() => h.calls.length === 1, "A 재조회 시작");
  const pb = syncWeekMemo(B, realWriter(h), { skip: "same" });
  await flush(2);
  gate.resolve();
  assert.deepEqual(await Promise.all([pa, pb]), ["stale", "skipped"]);
  assert.equal(writesOf(h).length, 0, "낡은 A 쓰기 0회");
  assert.equal(h.memo, M, "최종 메모 문자열 그대로");
});

test("실제 쓰기 전 실패(재조회 500·description 없음·시간 초과) 중 더 새 B(same) 등록: 쓰기 기록 그대로, B도 쓰지 않음", async () => {
  const OLD = weekMemo(rd(40, -20));
  const Z = rd(60, -5); // 앞서 이 프로세스가 쓴 값(같은 60%)
  const A = rd(61, 0), B = rd(60, 1);
  for (const prior of [false, true]) for (const how of ["500", "description 없음", "시간 초과"] as const) {
    const label = `${prior ? "앞서 Z 씀" : "쓴 적 없음"} · 재조회 ${how}`;
    resetWeekMemoSyncForTest();
    const h = fakeHub(prior ? OLD : weekMemo(Z));
    if (prior) assert.equal(await syncWeekMemo(Z, realWriter(h)), "written", label);
    const before = weekMemoSyncSnapshotForTest();
    const memoBefore = h.memo;
    const writesBefore = writesOf(h).length;
    const callsBefore = h.calls.length;
    const gate = deferred<void>();
    if (how === "시간 초과") h.hangGet = 1;
    else {
      h.getGate = gate.promise;
      if (how === "500") h.failGet = 1;
      else h.getBody = JSON.stringify({ name: WEEKLY_MEMO_LABEL });
    }
    const pa = syncWeekMemo(A, realWriter(h, 40));
    await until(() => h.calls.length === callsBefore + 1, `${label}: A 재조회 시작`);
    const pb = syncWeekMemo(B, realWriter(h, 40), { skip: "same" });
    await flush(2);
    gate.resolve();
    assert.deepEqual(await Promise.all([pa, pb]), ["stale", "skipped"], label);
    assert.equal(writesOf(h).length, writesBefore, `${label}: PATCH·POST 0회`);
    assert.equal(h.memo, memoBefore, `${label}: 메모 그대로`);
    const snap = weekMemoSyncSnapshotForTest();
    assert.deepEqual([snap.lastIssued, snap.lastOk], [before.lastIssued, before.lastOk], `${label}: 실제 쓰기 기록 그대로`);
    assert.equal(snap.done[key(B)] ?? false, false, `${label}: 생략은 done 아님`);
  }
});

test("실제 쓰기 전 실패(쓰기 토큰 없음·재조회 500·확인 불능·시간 초과)는 쓰기 기록과 다른 값의 done을 바꾸지 않음", async () => {
  const X = rd(61, 0), Y = rd(62, 0); // 같은 확인 시각, 다른 값
  for (const how of ["쓰기 토큰 없음", "500", "확인 불능", "시간 초과"] as const) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(40, -20)));
    assert.equal(await syncWeekMemo(X, realWriter(h)), "written", how);
    const failY = () => {
      if (how === "500") h.failGet = 1;
      else if (how === "확인 불능") h.getBody = "{not json";
      else if (how === "시간 초과") h.hangGet = 1;
      return realWriter(h, 30, how === "쓰기 토큰 없음" ? {} : ENV);
    };
    assert.equal(await syncWeekMemo(Y, failY()), "failed", how);
    h.getBody = null;
    assert.deepEqual(h.writes, [weekMemo(X)], `${how}: Y는 쓰기 0회`);
    let snap = weekMemoSyncSnapshotForTest();
    assert.deepEqual([snap.lastIssued, snap.lastOk], [X, true], `${how}: 실제 쓰기 기록은 X 그대로`);
    assert.equal(snap.done[key(X)], true, `${how}: X의 done 그대로`);
    assert.equal(snap.attempts[key(Y)], 1, `${how}: 시도 횟수는 셈`);
    // 뒤이은 같은 값 B(same, 더 새 checkedAt)는 메모가 X 그대로이니 생략
    // (먼저 상한: 실제 쓰기 전 실패도 3회 상한에 셈)
    assert.equal(await syncWeekMemo(Y, failY()), "failed", how);
    assert.equal(await syncWeekMemo(Y, failY()), "failed", how);
    h.getBody = null; h.failGet = 0; h.hangGet = 0;
    const calls = h.calls.length;
    assert.equal(await syncWeekMemo(Y, realWriter(h)), "failed", `${how}: 4번째`);
    assert.equal(h.calls.length, calls, `${how}: 4번째는 재조회도 안 함`);
    snap = weekMemoSyncSnapshotForTest();
    assert.equal(snap.attempts[key(Y)], 3);
    assert.equal(snap.done[key(X)], true, `${how}: 상한 뒤에도 X의 done 그대로`);
    assert.equal(await syncWeekMemo(X, realWriter(h)), "reused", `${how}: 메모가 X 그대로라 다시 쓰지 않음`);
    assert.equal(await syncWeekMemo({ ...X, checkedAt: at(1) }, realWriter(h), { skip: "same" }), "skipped", `${how}: 마지막 실제 쓰기가 같은 값으로 성공 → same 생략`);
    assert.deepEqual(h.writes, [weekMemo(X)], `${how}: 쓰기는 X 한 번뿐`);
  }
  // 겹침: X 씀 → Y 재조회 지연 → X 다시 등록(같은 확인 시각, 나중 값 채택) → Y 재조회 500 → Y stale(횟수 안 셈), X reused
  for (const how of ["500", "확인 불능"] as const) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(40, -20)));
    assert.equal(await syncWeekMemo(X, realWriter(h)), "written");
    const gate = deferred<void>();
    h.getGate = gate.promise;
    if (how === "500") h.failGet = 1; else h.getBody = JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 7 });
    const calls = h.calls.length;
    const py = syncWeekMemo(Y, realWriter(h));
    await until(() => h.calls.length === calls + 1, "Y 재조회 시작");
    const px = syncWeekMemo(X, realWriter(h));
    gate.resolve();
    assert.deepEqual(await Promise.all([py, px]), ["stale", "reused"], `겹침 ${how}`);
    assert.deepEqual(h.writes, [weekMemo(X)], `겹침 ${how}: X를 다시 쓰지 않음`);
    const snap = weekMemoSyncSnapshotForTest();
    assert.deepEqual([snap.lastIssued, snap.lastOk, snap.attempts[key(Y)] ?? 0], [X, true, 0], `겹침 ${how}`);
  }
});

test("실제 쓰기 진행 중 같은 값·더 새 checkedAt B(same)는 생략하지 않고 순서대로 씀, 같은 checkedAt은 합류", async () => {
  const OLD = weekMemo(rd(40, -20));
  const A = rd(60, 0), B = rd(60, 1); // 값 같음, B가 더 새 확인 시각
  for (const ok of [true, false]) {
    // 실제 writeWeekMemo: A의 PATCH가 진행 중(커밋됨, lastOk=null)일 때 B(same)·같은 A(same) 등록
    resetWeekMemoSyncForTest();
    const h = fakeHub(OLD);
    const gate = deferred<void>();
    h.patchGate = gate.promise;
    if (!ok) h.failPatch = 1;
    const pa = syncWeekMemo(A, realWriter(h));
    await until(() => h.calls.some((c) => c.method === "PATCH"), "A PATCH 시작");
    assert.equal(weekMemoSyncSnapshotForTest().lastOk, null, "A 실제 쓰기 진행 중");
    const pa2 = syncWeekMemo({ ...A }, realWriter(h), { skip: "same" }); // 같은 checkedAt → 합류
    const pb = syncWeekMemo(B, realWriter(h), { skip: "same" }); // 더 새 checkedAt → A 뒤에 씀
    gate.resolve();
    const outA = ok ? "written" : "failed";
    assert.deepEqual(await Promise.all([pa, pa2, pb]), [outA, outA, "written"], `A ${ok ? "성공" : "실패"}`);
    assert.deepEqual(h.writes, ok ? [weekMemo(A), weekMemo(B)] : [weekMemo(B)], `A ${ok}: 쓰기 순서 A→B, A 합류는 쓰기 추가 없음`);
    assert.equal(h.memo, weekMemo(B), "B의 확인 시각이 반영됨");
    assert.equal(h.calls.filter((c) => c.method === "PATCH").length, 2, "PATCH는 A 한 번 + B 한 번");
  }
  // 가짜 write(시작 = 실제 쓰기)도 같음
  resetWeekMemoSyncForTest();
  const s = fakeStore(rd(40, -20));
  const g = deferred<boolean>();
  s.plan.push(g.promise);
  const pa = syncWeekMemo(A, s.write);
  await until(() => s.calls.length === 1, "A write 시작");
  const pb = syncWeekMemo(B, s.write, { skip: "same" });
  g.resolve(true);
  assert.deepEqual(await Promise.all([pa, pb]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B);
  // 대조: A가 이미 성공한 '뒤'에 온 B(same)는 생략(지시 (나): lastOk=true·같은 값)
  resetWeekMemoSyncForTest();
  const h = fakeHub(OLD);
  assert.equal(await syncWeekMemo(A, realWriter(h)), "written");
  assert.equal(await syncWeekMemo(B, realWriter(h), { skip: "same" }), "skipped");
  assert.deepEqual(h.writes, [weekMemo(A)]);
});

test("writeWeekMemo: 재조회에 같은 확인 시각 다른 값이 있으면 덮어씀(더 새 값만 보존)", async () => {
  const r = rd(61, 0);
  const h = fakeHub(weekMemo(rd(70, 0)));
  assert.equal(await writeWeekMemo(r, ENV, h.f, { timeoutMs: 1000 }), "written");
  assert.equal(h.memo, weekMemo(r));
  const t = fakeHub(weekMemo({ ...rd(70, 0), checkedAt: new Date(Date.parse(r.checkedAt) + 1).toISOString() }));
  assert.equal(await writeWeekMemo(r, ENV, t.f, { timeoutMs: 1000 }), "skipped", "1ms라도 더 새 값이면 보존");
  assert.equal(writesOf(t).length, 0);
});

test("writeWeekMemo: 재조회 메모 확인 시각이 5분 넘게 미래면 무효로 보고 덮어씀", async () => {
  const r = rd(61, 0);
  const h = fakeHub(weekMemo(rd(70, 10)));
  assert.equal(await writeWeekMemo(r, ENV, h.f, { timeoutMs: 1000 }), "written");
  assert.equal(h.memo, weekMemo(r));
});

test("A·B·A 세 호출을 네 때(예약·진행·성공·실패)·모든 순서·한 박자 0~2로: 마지막 값이 남고 같은 값 연속 쓰기 없음", async () => {
  const A = rd(61, 0), B = rd(62, 0); // 같은 확인 시각(나중에 등록된 값이 이김)
  const OLD = weekMemo(rd(40, -20));
  const X = rd(50, -10);
  const seqs: WeekReading[][] = [[A, B, A], [A, A, B], [B, A, A]];
  const phases = ["예약(시작 전)", "진행(재조회 중)", "진행(PATCH 중)", "성공한 뒤", "실패한 뒤"] as const;
  for (const seq of seqs) for (const phase of phases) for (const gap of [0, 1, 2]) {
    const label = `${seq.map((r) => (r === A ? "A" : "B")).join("")} ${phase} 한 박자 ${gap}`;
    resetWeekMemoSyncForTest();
    const h = fakeHub(OLD);
    const w = realWriter(h);
    const all: Promise<WeekMemoSyncOutcome>[] = [];
    let release: (() => void) | null = null;
    if (phase === "예약(시작 전)") {
      const g = deferred<void>();
      h.patchGate = g.promise;
      all.push(syncWeekMemo(X, w));
      await until(() => h.calls.some((c) => c.method === "PATCH"), `${label}: X PATCH`);
      all.push(syncWeekMemo(seq[0], w));
      release = () => g.resolve();
    } else if (phase === "진행(재조회 중)") {
      const g = deferred<void>();
      h.getGate = g.promise;
      all.push(syncWeekMemo(seq[0], w));
      await until(() => h.calls.length === 1, `${label}: 재조회`);
      release = () => g.resolve();
    } else if (phase === "진행(PATCH 중)") {
      const g = deferred<void>();
      h.patchGate = g.promise;
      all.push(syncWeekMemo(seq[0], w));
      await until(() => h.calls.some((c) => c.method === "PATCH"), `${label}: PATCH`);
      release = () => g.resolve();
    } else if (phase === "성공한 뒤") {
      assert.equal(await syncWeekMemo(seq[0], w), "written", label);
    } else {
      h.failPatch = 1;
      assert.equal(await syncWeekMemo(seq[0], w), "failed", label);
    }
    for (const r of seq.slice(1)) {
      all.push(syncWeekMemo(r, w));
      for (let i = 0; i < gap; i++) await Promise.resolve();
    }
    release?.();
    await Promise.all(all);
    await awaitWeekMemoIdle();
    const last = seq[seq.length - 1];
    assert.equal(h.memo, weekMemo(last), `${label}: 마지막에 부른 값이 남음`);
    const ws = h.writes.filter((m) => m !== weekMemo(X));
    for (let i = 1; i < ws.length; i++) assert.notEqual(ws[i], ws[i - 1], `${label}: 같은 값 연속 쓰기 없음 ${JSON.stringify(ws)}`);
    if (seq[1] === seq[2] || phase !== "성공한 뒤") {
      // 앞 값이 덮이지 않았으면 같은 값 실제 쓰기는 한 번
      const sameCount = h.writes.filter((m) => m === weekMemo(last)).length;
      assert.equal(sameCount, 1, `${label}: ${JSON.stringify(h.writes)}`);
    }
  }
});

// ---------------------------------------------------------------- 수정 1/2: 대기 종료와 다음 일(cap 저장) 시작 사이의 경쟁
test("afterWeekMemoIdle: 쓰기 없으면 바로 next, 마지막 사슬 확인과 같은 동기 구간에서 시작", async () => {
  resetWeekMemoSyncForTest();
  let started = 0;
  assert.equal(await afterWeekMemoIdle(() => { started++; return "ok"; }), "ok");
  assert.equal(started, 1);
  // next 안에서 등록된 쓰기는 next가 이미 시작된 뒤이므로 기다리지 않는다(경계)
  const bGate = deferred<boolean>();
  let bDone: Promise<WeekMemoSyncOutcome> | null = null;
  const r = await afterWeekMemoIdle(() => { bDone = syncWeekMemo(rd(10, 1), () => bGate.promise); return "started"; });
  assert.equal(r, "started");
  bGate.resolve(true);
  assert.equal(await bDone, "written");
});

test("afterWeekMemoIdle: A 종료 직후 0~6칸 뒤 등록된 B도 cap 시작 전이면 끝난 뒤에 next", async () => {
  for (const failB of [false, true]) for (let depth = 0; depth <= 6; depth++) {
    resetWeekMemoSyncForTest();
    const aGate = deferred<boolean>(), bGate = deferred<boolean>(), cGate = deferred<boolean>();
    const live = new Set<string>(); // 등록됐고 아직 안 끝난 쓰기
    const reg = (name: string, p: Promise<WeekMemoSyncOutcome>) => { live.add(name); void p.then(() => live.delete(name)); return p; };
    let nextSaw: string[] | null = null;
    const aDone = reg("A", syncWeekMemo(rd(10, 1), () => aGate.promise));
    const idle = afterWeekMemoIdle(() => { nextSaw = [...live]; });
    let bDone: Promise<WeekMemoSyncOutcome> | null = null, cDone: Promise<WeekMemoSyncOutcome> | null = null;
    void aDone.then(async () => {
      for (let i = 0; i < depth; i++) await Promise.resolve(); // A 종료 뒤 depth칸 지나서 B 등록
      bDone = reg("B", syncWeekMemo(rd(11, 2), () => bGate.promise));
      void bDone.then(() => { cDone = reg("C", syncWeekMemo(rd(12, 3), () => cGate.promise)); }); // B 종료 직후 C 등록
    });
    aGate.resolve(true);
    await flush(3);
    const label = `depth=${depth} failB=${failB}`;
    if (nextSaw) assert.deepEqual(nextSaw, [], `${label}: next 시작 때 진행 중 쓰기 없음`);
    else assert.ok(bDone, `${label}: next가 안 돌았다면 B가 등록돼 있어야 함`);
    if (bDone) bGate.resolve(!failB);
    await flush(3);
    if (cDone) { assert.equal(nextSaw === null || (nextSaw as string[]).length === 0, true); cGate.resolve(true); }
    await idle;
    assert.ok(nextSaw, `${label}: 결국 next 실행`);
    assert.deepEqual(nextSaw, [], `${label}: next 시작 때 이미 등록된 쓰기는 모두 끝남`);
  }
});
