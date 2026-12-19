// 2.104.6 재발 방지: 실시간 주간 사용량 메모 쓰기(weekMemoSync.ts + github.ts writeWeekMemo).
// 앞쪽은 가짜 write(boolean)로 줄 세우기·상한·낡은 값 배제·skip 규칙을, 뒤쪽은 실제 writeWeekMemo(재조회·PATCH·POST)를
// 가짜 허브 fetch(바깥 요청만 흉내, signal 을 보고 멈춤)와 이어서 돌린다.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncSnapshotForTest, type WeekMemoSyncOutcome, type WeekMemoWriteCtx } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

beforeEach(() => resetWeekMemoSyncForTest());

const BASE = Date.parse("2026-12-18T06:00:00.000Z");
const RESET = "2026-12-24T15:00:00.000Z";
const rd = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: new Date(BASE + min * 60_000).toISOString() });
const keyOf = (r: WeekReading) => `${r.pct}|${r.resetsAt}`;
const ticks = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}
function track<T>(p: Promise<T>) {
  const s = { settled: false, value: undefined as T | undefined };
  void p.then((v) => { s.settled = true; s.value = v; });
  return s;
}

/** 가짜 write: plan 이 boolean·"throw"·Promise 를 돌려준다. 성공하면 st.last(가짜 저장소)에 기록. 동시 실행 수를 센다. */
function writer(plan: (r: WeekReading, n: number) => boolean | "throw" | Promise<boolean> = () => true) {
  const calls: WeekReading[] = [];
  const st = { last: null as WeekReading | null, active: 0, maxActive: 0 };
  const write = async (r: WeekReading): Promise<boolean> => {
    const n = calls.push(r);
    st.active++;
    st.maxActive = Math.max(st.maxActive, st.active);
    try {
      const v = await plan(r, n);
      if (v === "throw") throw new Error("boom");
      if (v) st.last = r;
      return v;
    } finally {
      st.active--;
    }
  };
  return { write, calls, st };
}

test("실패 뒤 같은 checkedAt 재시도: failed 뒤 written, 성공 뒤에는 write 0회 reused", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const outs = [false, true];
  const w = writer((_, n) => outs[n - 1]);
  const a = rd(61, 0);
  const first: WeekMemoSyncOutcome = await syncWeekMemo(a, w.write);
  assert.equal(first, "failed");
  assert.equal(await syncWeekMemo(a, w.write), "written");
  assert.equal(w.calls.length, 2);
  assert.equal(await syncWeekMemo(a, w.write), "reused");
  assert.equal(await syncWeekMemo(a, w.write), "reused");
  assert.equal(w.calls.length, 2, "성공 뒤 추가 호출 0회");
});

test("같은 값 3회 상한: false 3회 뒤 4번째 호출은 write 0회 failed", async () => {
  const w = writer(() => false);
  const a = rd(61, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(a, w.write), "failed");
  assert.equal(w.calls.length, 3);
  assert.equal(await syncWeekMemo(a, w.write), "failed");
  assert.equal(w.calls.length, 3, "4번째는 write 0회");
  assert.equal(weekMemoSyncSnapshotForTest().vals[keyOf(a)].attempts, 3);
});

test("write가 throw해도 failed이고 다음 호출에서 재시도", async () => {
  const w = writer((_, n) => (n === 1 ? "throw" : true));
  const a = rd(61, 0);
  assert.equal(await syncWeekMemo(a, w.write), "failed");
  assert.equal(await syncWeekMemo(a, w.write), "written");
  assert.equal(w.calls.length, 2);
  assert.deepEqual(w.st.last, a);
});

test("더 새 checkedAt이면 시도 횟수를 새로 시작", async () => {
  const w = writer((r) => r.checkedAt !== rd(61, 0).checkedAt);
  const a = rd(61, 0);
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(a, w.write), "failed");
  assert.equal(w.calls.length, 3);
  const b = rd(61, 1); // 같은 값, 더 새 확인 시각
  assert.equal(await syncWeekMemo(b, w.write), "written");
  assert.equal(w.calls.length, 4);
  assert.deepEqual(weekMemoSyncSnapshotForTest().vals, { [keyOf(b)]: { attempts: 1, done: true } }, "새 시각은 횟수를 모두 초기화(새 시각의 성공 1회만 셈)");
});

test("동시 두 호출(같은 checkedAt) write 1회, 둘 다 written", async () => {
  const gate = deferred<boolean>();
  const w = writer(() => gate.promise);
  const a = rd(61, 0);
  const p = Promise.all([syncWeekMemo(a, w.write), syncWeekMemo(a, w.write)]);
  await ticks(3);
  gate.resolve(true);
  assert.deepEqual(await p, ["written", "written"]);
  assert.equal(w.calls.length, 1);
});

test("순서 보장: 낡은 A 쓰기 지연 중 새 B를 넣으면 A→B 순서, 마지막 기록 B, 동시 실행 없음", async () => {
  const gate = deferred<boolean>();
  const A = rd(61, 0), B = rd(60, 1);
  const w = writer((r) => (r === A ? gate.promise : true));
  const pA = syncWeekMemo(A, w.write);
  const pB = syncWeekMemo(B, w.write);
  await ticks(5);
  assert.deepEqual(w.calls, [A], "B는 A가 끝날 때까지 기다림");
  gate.resolve(true);
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.st.last, B);
  assert.equal(w.st.maxActive, 1);
});

test("낡은 값 배제: B 뒤 A는 write 0회 stale, 대기 중 A는 B가 오면 write 없이 stale", async () => {
  const A = rd(61, 0), B = rd(60, 1);
  const w = writer();
  assert.equal(await syncWeekMemo(B, w.write), "written");
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.deepEqual(w.calls, [B]);
  assert.deepEqual(w.st.last, B);

  resetWeekMemoSyncForTest();
  const gate = deferred<boolean>();
  const X = rd(50, -1);
  const w2 = writer((r) => (r === X ? gate.promise : true));
  const pX = syncWeekMemo(X, w2.write); // 실행 중
  const pA = syncWeekMemo(A, w2.write); // 대기 칸
  const pB = syncWeekMemo(B, w2.write); // 더 새 값 → A 취소
  gate.resolve(true);
  assert.deepEqual(await Promise.all([pX, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(w2.calls, [X, B], "A는 write 호출 없음");
  assert.deepEqual(w2.st.last, B);
});

test("상한 뒤 낡은 A: B 시도 횟수·상태 그대로, A는 stale", async () => {
  const A = rd(61, 0), B = rd(60, 1);
  const w = writer(() => false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, w.write), "failed");
  const before = weekMemoSyncSnapshotForTest();
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.deepEqual(weekMemoSyncSnapshotForTest(), before, "B의 시도 횟수·상태 그대로");
  assert.equal(await syncWeekMemo(B, w.write), "failed");
  assert.equal(w.calls.length, 3);
});

test("stale은 지연된 새 값 쓰기가 끝난 뒤(성공·실패 각각)에만 settle", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const gate = deferred<boolean>();
    const A = rd(61, 0), B = rd(60, 1);
    const w = writer(() => gate.promise);
    const pB = track(syncWeekMemo(B, w.write));
    const pA = track(syncWeekMemo(A, w.write));
    await ticks(10);
    assert.equal(pA.settled, false, "B 쓰기가 풀리기 전에는 settle 안 함");
    gate.resolve(ok);
    await awaitWeekMemoIdle();
    await ticks(5);
    assert.equal(pA.settled, true);
    assert.equal(pA.value, "stale");
    assert.equal(pB.value, ok ? "written" : "failed");
    assert.deepEqual(w.calls, [B]);
  }
});

test("awaitWeekMemoIdle: 쓰기가 지연된 동안 settle하지 않고 끝난 뒤(성공·실패) settle, 쓰기가 없으면 즉시 settle", async () => {
  const empty = track(awaitWeekMemoIdle());
  await ticks(1);
  assert.equal(empty.settled, true, "쓰기 없으면 즉시");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const gate = deferred<boolean>();
    const w = writer(() => gate.promise);
    void syncWeekMemo(rd(61, 0), w.write);
    const idle = track(awaitWeekMemoIdle());
    await ticks(10);
    assert.equal(idle.settled, false);
    gate.resolve(ok);
    await ticks(10);
    assert.equal(idle.settled, true);
    assert.equal(w.calls.length, 1, "awaitWeekMemoIdle 은 쓰기를 새로 시작하지 않음");
  }
});

test("skip=same (i): 새 B 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const A = rd(61, 0), B = rd(60, 1); // 저장된 메모 60% 가정
  const w = writer();
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "skipped");
  assert.equal(w.calls.length, 0);
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.equal(w.calls.length, 0);
  assert.equal(await syncWeekMemo(B, w.write), "written", "생략은 reused 를 만들지 않음");
  assert.deepEqual(w.calls, [B]);
});

test("skip=same (ii)(iii): A 쓰기 진행 중·성공 뒤에 B(same)가 오면 B도 write되어 마지막 기록 B", async () => {
  const A = rd(61, 0), B = rd(60, 1);
  const gate = deferred<boolean>();
  const w = writer((r) => (r === A ? gate.promise : true));
  const pA = syncWeekMemo(A, w.write);
  await ticks(2);
  const pB = syncWeekMemo(B, w.write, { skip: "same" });
  gate.resolve(true); // A가 나중에 성공해도 B는 건너뛰지 않음
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.st.last, B);

  resetWeekMemoSyncForTest();
  const w2 = writer();
  assert.equal(await syncWeekMemo(A, w2.write), "written");
  assert.equal(await syncWeekMemo(B, w2.write, { skip: "same" }), "written");
  assert.deepEqual(w2.calls, [A, B]);
  assert.deepEqual(w2.st.last, B);
});

test("skip=same (iv): 복구 쓰기 실패 뒤 다시 same이면 write, 같은 값 진행 중이면 합류", async () => {
  const A = rd(61, 0), B = rd(60, 1);
  let bOk = false;
  const w = writer((r) => (r === A ? true : bOk));
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "failed");
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false);
  bOk = true;
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "written", "lastOk=false 면 생략하지 않음");
  assert.deepEqual(w.calls, [A, B, B]);
  assert.deepEqual(w.st.last, B);

  resetWeekMemoSyncForTest();
  const gate = deferred<boolean>();
  const w2 = writer((r) => (r === B ? gate.promise : true));
  await syncWeekMemo(A, w2.write);
  const p1 = syncWeekMemo(B, w2.write);
  await ticks(2);
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, null, "B 쓰기 진행 중");
  const p2 = track(syncWeekMemo(B, w2.write, { skip: "same" }));
  await ticks(5);
  assert.equal(p2.settled, false, "진행 중이면 skipped 로 끝내지 않고 합류");
  gate.resolve(true);
  assert.equal(await p1, "written");
  await ticks(2);
  assert.equal(p2.value, "written");
  assert.equal(w2.calls.length, 2);
});

test("skip=newer (v): lastIssued 유무·lastOk 상관없이 write 0회 skipped, 엔진 값 C 그대로", async () => {
  const A = rd(60, 0), B = rd(61, 1), C = rd(80, 2);
  const w = writer();
  assert.equal(await syncWeekMemo(A, w.write), "written");
  w.st.last = C; // 엔진이 더 새 C 를 기록
  assert.equal(await syncWeekMemo(B, w.write, { skip: "newer" }), "skipped");
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.st.last, C);
  for (const prep of ["none", "failed"] as const) {
    resetWeekMemoSyncForTest();
    const w2 = writer(() => false);
    if (prep === "failed") await syncWeekMemo(A, w2.write);
    const n = w2.calls.length;
    assert.equal(await syncWeekMemo(B, w2.write, { skip: "newer" }), "skipped", prep);
    assert.equal(w2.calls.length, n, prep);
  }
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B는 취소되고 최종 메모 C, 시도 횟수 단언", async () => {
  for (const okA of [true, false]) {
    resetWeekMemoSyncForTest();
    const A = rd(61, 0), B = rd(62, 1), C = rd(63, 2);
    const gate = deferred<boolean>();
    const w = writer((r) => (r === A ? gate.promise : true));
    const pA = syncWeekMemo(A, w.write);
    const pB = syncWeekMemo(B, w.write);
    const pC = syncWeekMemo(C, w.write);
    gate.resolve(okA);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [okA ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(w.calls, [A, C], "B는 write 없음");
    assert.deepEqual(w.st.last, C);
    const s = weekMemoSyncSnapshotForTest();
    assert.deepEqual(s.vals, { [keyOf(C)]: { attempts: 1, done: true } }, "B 취소는 횟수에 안 셈(B 항목 없음), C 는 자기 성공 1회, A 결과는 C 상태를 안 건드림");
    assert.deepEqual(s.lastIssued, C);
    assert.equal(s.lastOk, true);
    assert.equal(await syncWeekMemo(B, w.write), "stale");
    assert.equal(await syncWeekMemo(C, w.write), "reused");
    assert.equal(w.calls.length, 2);
  }
});

test("같은 확인 시각 다른 값: 진행 중·성공 후·실패 후 × 두 순서 모두 나중 등록 값이 남고 합류·재사용·횟수 공유 없음", async () => {
  const A = rd(61, 0), B = rd(62, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    // 진행 중
    resetWeekMemoSyncForTest();
    const gate = deferred<boolean>();
    const w = writer((r) => (r === X ? gate.promise : true));
    const pX = syncWeekMemo(X, w.write);
    await ticks(2);
    const pY = syncWeekMemo(Y, w.write);
    gate.resolve(true);
    assert.deepEqual(await Promise.all([pX, pY]), ["written", "written"]);
    assert.deepEqual(w.calls, [X, Y], "다른 값의 진행 중 쓰기에 합류하지 않음");
    assert.deepEqual(w.st.last, Y);
    // 성공 후
    resetWeekMemoSyncForTest();
    const w2 = writer();
    assert.equal(await syncWeekMemo(X, w2.write), "written");
    assert.equal(await syncWeekMemo(Y, w2.write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.deepEqual(w2.st.last, Y);
    assert.equal(await syncWeekMemo(X, w2.write), "written", "Y가 덮은 뒤 X 는 reused 아님");
    assert.deepEqual(w2.calls, [X, Y, X]);
    assert.deepEqual(w2.st.last, X);
    // 실패 후
    resetWeekMemoSyncForTest();
    const w3 = writer((r, n) => (r === X ? false : n > 0));
    assert.equal(await syncWeekMemo(X, w3.write), "failed");
    assert.equal(await syncWeekMemo(Y, w3.write), "written");
    const s = weekMemoSyncSnapshotForTest();
    assert.equal(s.vals[keyOf(X)].attempts, 1);
    assert.deepEqual(s.vals[keyOf(Y)], { attempts: 1, done: true }, "횟수 공유 없음(Y 는 자기 성공 1회만)");
    assert.equal(s.latestKey, keyOf(Y));
    assert.deepEqual(w3.st.last, Y);
  }
});

test("같은 확인 시각 값별 시도 횟수: A 3회 실패 → B 시도 → A 재요청은 더 시도하지 않음(역순도), 새 checkedAt은 초기화", async () => {
  const A = rd(61, 0), B = rd(62, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const w = writer(() => false);
    for (let i = 0; i < 3; i++) await syncWeekMemo(X, w.write);
    assert.equal(await syncWeekMemo(Y, w.write), "failed");
    assert.equal(w.calls.length, 4);
    assert.equal(await syncWeekMemo(X, w.write), "failed");
    assert.equal(w.calls.length, 4, "번갈아 넣어도 X 는 3회 상한");
    assert.equal(await syncWeekMemo(Y, w.write), "failed");
    assert.equal(w.calls.length, 5, "Y 는 자기 횟수(2번째)");
    const newer = { ...X, checkedAt: rd(0, 1).checkedAt };
    assert.equal(await syncWeekMemo(newer, w.write), "failed");
    assert.equal(w.calls.length, 6, "더 새 checkedAt 은 횟수 초기화");
  }
});

test("같은 확인 시각 A·B를 번갈아 성공시켜도 값마다 실제 쓰기는 첫 시도 포함 최대 3번(두 순서)", async () => {
  const A = rd(61, 0), B = rd(62, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const w = writer();
    const outs: WeekMemoSyncOutcome[] = [];
    for (let i = 0; i < 4; i++) { outs.push(await syncWeekMemo(X, w.write)); outs.push(await syncWeekMemo(Y, w.write)); }
    assert.deepEqual(outs, ["written", "written", "written", "written", "written", "written", "failed", "reused"], "X 4번째는 상한, Y 는 마지막 성공이 그대로라 reused");
    assert.equal(w.calls.filter((r) => r === X).length, 3, "성공도 시도 횟수에 셈");
    assert.equal(w.calls.filter((r) => r === Y).length, 3);
    assert.deepEqual(w.st.last, Y);
    const s = weekMemoSyncSnapshotForTest();
    assert.equal(s.vals[keyOf(X)].attempts, 3);
    assert.equal(s.vals[keyOf(Y)].attempts, 3);
    assert.equal(await syncWeekMemo(X, w.write), "failed");
    assert.equal(w.calls.length, 6, "몇 번을 더 번갈아도 쓰기 없음");
    const newer = { ...X, checkedAt: rd(0, 1).checkedAt };
    assert.equal(await syncWeekMemo(newer, w.write), "written", "더 새 checkedAt 은 횟수 초기화");
    assert.equal(w.calls.length, 7);
  }
});

test("같은 확인 시각 A 실패 2번 뒤 성공 → B → A 다시: A의 네 번째 쓰기 없음(두 순서)", async () => {
  const A = rd(61, 0), B = rd(62, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    let xn = 0;
    const w = writer((r) => (r === X ? ++xn > 2 : true));
    assert.deepEqual([await syncWeekMemo(X, w.write), await syncWeekMemo(X, w.write), await syncWeekMemo(X, w.write)], ["failed", "failed", "written"]);
    assert.equal(await syncWeekMemo(Y, w.write), "written");
    assert.equal(await syncWeekMemo(X, w.write), "failed", "X 는 이미 3번 씀");
    assert.equal(w.calls.filter((r) => r === X).length, 3);
    assert.equal(await syncWeekMemo(Y, w.write), "reused");
    assert.deepEqual(w.st.last, Y, "허브는 Y 그대로");
  }
});

test("잘못된 checkedAt은 write 0회 failed이고 상태를 바꾸지 않음", async () => {
  const w = writer();
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "bad" }, w.write), "failed");
  assert.equal(w.calls.length, 0);
  assert.equal(weekMemoSyncSnapshotForTest().cur, null);
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 허브 fetch

const ENV_W = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const DAY = 24 * 3600_000;
const LABEL_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
/** 지금 기준 실시간 값(초 단위 확인 시각, 초기화는 2일 뒤). writeWeekMemo 의 '더 새 메모' 판정은 지금 시각으로 유효성을 본다. */
function liveAt(pct: number, sec: number, now = Date.now()): WeekReading {
  return { pct, resetsAt: new Date(now + 2 * DAY).toISOString(), checkedAt: new Date(now + sec * 1000).toISOString() };
}

type Gate = Promise<void> | undefined;
function fakeHub(desc: string | null = null) {
  const h = {
    desc,
    sets: [] as string[],
    calls: [] as string[],
    aborted: 0,
    timeoutMs: 1000,
    gate: undefined as undefined | ((method: string, n: number) => Gate),
    override: undefined as undefined | ((method: string, n: number) => Response | undefined),
    afterSet: undefined as undefined | ((n: number) => void),
  };
  const json = (status: number, j?: unknown) => new Response(j === undefined ? "{}" : JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = new URL(String(url)).pathname;
    const n = h.calls.push(`${method} ${path}`);
    const g = h.gate?.(method, h.calls.filter((c) => c.startsWith(`${method} `)).length);
    if (g) {
      await new Promise<void>((res, rej) => {
        const sig = init?.signal;
        sig?.addEventListener("abort", () => { h.aborted++; rej(new DOMException("aborted", "AbortError")); });
        g.then(res, rej);
      });
    }
    const o = h.override?.(method, n);
    if (o) return o;
    const set = (d: string) => { h.desc = d; h.sets.push(d); h.afterSet?.(h.sets.length); };
    if (method === "GET" && path === LABEL_PATH) return h.desc == null ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.desc });
    if (method === "PATCH" && path === LABEL_PATH) {
      if (h.desc == null) return json(404, { message: "Not Found" });
      set(JSON.parse(String(init!.body)).description);
      return json(200, {});
    }
    if (method === "POST" && path === `/repos/${HUB_REPO}/labels`) { set(JSON.parse(String(init!.body)).description); return json(201, {}); }
    return json(404, {});
  }) as typeof fetch;
  const write = (r: WeekReading, ctx: WeekMemoWriteCtx) => writeWeekMemo(r, ENV_W, f, { ctx, timeoutMs: h.timeoutMs });
  const writes = () => h.calls.filter((c) => c.startsWith("PATCH ") || c.startsWith("POST ")).length;
  return { h, f, write, writes };
}
const never = () => new Promise<void>(() => undefined);

test("writeWeekMemo: 쓰기 토큰이 없으면 호출 0회, sync는 failed이고 쓰기 기록은 그대로", async () => {
  const { h, write } = fakeHub(null);
  const A = liveAt(61, -60), B = liveAt(62, -30);
  assert.equal(await syncWeekMemo(A, write), "written");
  const n = h.calls.length;
  const noToken = (r: WeekReading, ctx: WeekMemoWriteCtx) => writeWeekMemo(r, {}, (() => { throw new Error("no call"); }) as unknown as typeof fetch, { ctx });
  assert.equal(await writeWeekMemo(B, {}, (() => { throw new Error("no call"); }) as unknown as typeof fetch), "unknown");
  assert.equal(await syncWeekMemo(B, noToken), "failed");
  assert.equal(h.calls.length, n, "바깥 호출 0회");
  const s = weekMemoSyncSnapshotForTest();
  assert.deepEqual(s.lastIssued, A, "실제 쓰기 전 실패는 쓰기 기록을 바꾸지 않음");
  assert.equal(s.lastOk, true);
  assert.equal(s.vals[keyOf(B)].attempts, 1, "확인 불능도 시도 횟수에 셈");
  assert.equal(h.desc, weekMemo(A));
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패는 failed이고, lastOk=false라 같은 값 same도 다시 쓴다", async () => {
  const { h, write } = fakeHub(null);
  const A = liveAt(61, -60);
  h.override = (m) => (m === "POST" ? new Response("{}", { status: 500 }) : undefined);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.deepEqual(h.calls, [`GET ${LABEL_PATH}`, `PATCH ${LABEL_PATH}`, `POST /repos/${HUB_REPO}/labels`]);
  assert.equal(h.desc, null);
  assert.deepEqual(weekMemoSyncSnapshotForTest().lastIssued, A);
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false, "보낸 쓰기의 실패는 기록");
  h.override = undefined;
  assert.equal(await syncWeekMemo(A, write, { skip: "same" }), "written");
  assert.equal(h.desc, weekMemo(A));
});

test("writeWeekMemo: 재조회 시간 초과는 PATCH 0회, PATCH 시간 초과는 failed — 가짜 fetch가 signal로 중단됨", async () => {
  const A = liveAt(61, -60);
  const r1 = fakeHub(weekMemo(liveAt(50, -600)));
  r1.h.timeoutMs = 30;
  r1.h.gate = (m) => (m === "GET" ? never() : undefined);
  assert.equal(await writeWeekMemo(A, ENV_W, r1.f, { timeoutMs: 30 }), "unknown");
  assert.equal(r1.h.aborted, 1, "제한 시간 뒤 signal 로 중단");
  assert.equal(r1.writes(), 0);
  assert.equal(await syncWeekMemo(A, r1.write), "failed");
  assert.equal(r1.writes(), 0);
  assert.equal(weekMemoSyncSnapshotForTest().lastIssued, null, "보내기 전 시간 초과는 쓰기 기록 아님");

  resetWeekMemoSyncForTest();
  const r2 = fakeHub(weekMemo(liveAt(50, -600)));
  r2.h.timeoutMs = 30;
  r2.h.gate = (m) => (m === "PATCH" ? never() : undefined);
  assert.equal(await syncWeekMemo(A, r2.write), "failed");
  assert.equal(r2.h.aborted, 1);
  assert.deepEqual(r2.h.calls, [`GET ${LABEL_PATH}`, `PATCH ${LABEL_PATH}`], "시간 초과는 404 가 아니므로 POST 없음");
  assert.equal(weekMemoSyncSnapshotForTest().lastOk, false);
});

test("시간 초과로 멈춘 쓰기 뒤에 대기 중이던 다음 쓰기와 생성 POST가 진행됨", async () => {
  const { h, write } = fakeHub(null);
  h.timeoutMs = 30;
  h.gate = (m, n) => (m === "PATCH" && n === 1 ? never() : undefined);
  const A = liveAt(61, -60), B = liveAt(62, -30);
  const pA = syncWeekMemo(A, write);
  await ticks(5);
  const pB = syncWeekMemo(B, write);
  assert.deepEqual(await Promise.all([pA, pB]), ["failed", "written"]);
  assert.equal(h.aborted, 1);
  assert.deepEqual(h.calls.slice(2), [`GET ${LABEL_PATH}`, `PATCH ${LABEL_PATH}`, `POST /repos/${HUB_REPO}/labels`]);
  assert.equal(h.desc, weekMemo(B));
});

test("writeWeekMemo 재조회: 200이어도 description 없음·타입 틀림·JSON 예외·잘못된 메모면 쓰기 0회 failed", async () => {
  const A = liveAt(61, -60);
  const bodies: [string, () => Response][] = [
    ["description 없음", () => new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL }), { status: 200 })],
    ["타입 틀림", () => new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 61 }), { status: 200 })],
    ["JSON 예외", () => new Response("{not json", { status: 200 })],
    ["잘린 메모", () => new Response(JSON.stringify({ description: "7일 61% · 초기화 20" }), { status: 200 })],
    ["500", () => new Response("{}", { status: 500 })],
  ];
  for (const [name, body] of bodies) {
    resetWeekMemoSyncForTest();
    const { h, write, writes } = fakeHub("x");
    h.override = (m) => (m === "GET" ? body() : undefined);
    assert.equal(await syncWeekMemo(A, write), "failed", name);
    assert.equal(writes(), 0, name);
    assert.equal(h.desc, "x", name);
  }
});

test("writeWeekMemo 재조회: 404·빈 설명·공백만 있는 설명·null 설명은 쓰기 1회, 정상 형식의 지난 메모는 덮어쓰기 1회", async () => {
  const now = Date.now();
  const A = liveAt(61, -60, now);
  const expiredNewer = weekMemo({ pct: 90, resetsAt: new Date(now - 3600_000).toISOString(), checkedAt: new Date(now - 10_000).toISOString() });
  const old = weekMemo(liveAt(40, -3600, now));
  const cases: [string, string | null, boolean][] = [["404", null, false], ["빈 설명", "", false], ["공백만", "   ", false], ["null 설명", "", true], ["지난 메모", old, false], ["초기화 지난 더 새 메모", expiredNewer, false]];
  for (const [name, desc, nullDesc] of cases) {
    resetWeekMemoSyncForTest();
    const { h, write } = fakeHub(desc);
    if (nullDesc) h.override = (m) => (m === "GET" ? new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: null }), { status: 200 }) : undefined);
    assert.equal(await syncWeekMemo(A, write), "written", name);
    assert.deepEqual(h.sets, [weekMemo(A)], name);
  }
});

test("재조회에서 더 새 허브 값을 보면 skipped: done·쓰기 기록·시도 횟수 그대로, 다시 요청해도 PATCH 0회", async () => {
  const { h, write, writes } = fakeHub(null);
  const A = liveAt(60, -120), B = liveAt(61, -60), C = liveAt(80, 30);
  assert.equal(await syncWeekMemo(A, write), "written");
  h.desc = weekMemo(C); // 엔진이 더 새 값을 기록
  const n = writes();
  const before = weekMemoSyncSnapshotForTest();
  assert.equal(await syncWeekMemo(B, write), "skipped");
  const s = weekMemoSyncSnapshotForTest();
  assert.deepEqual(s.lastIssued, before.lastIssued);
  assert.equal(s.lastOk, true);
  assert.deepEqual(s.vals[keyOf(B)], { attempts: 0, done: false });
  assert.equal(await syncWeekMemo(B, write), "skipped", "done 을 만들지 않아 reused 아님(다시 확인)");
  assert.equal(writes(), n);
  assert.equal(h.desc, weekMemo(C));
});

test("대기 중 엔진 갱신: A를 쓰는 동안 엔진이 더 새 C를 쓰면 대기 중 B는 C를 덮지 않고, 같은 B를 다시 요청해도 쓰기 0회", async () => {
  const { h, write, writes } = fakeHub(null);
  const A = liveAt(60, -120), B = liveAt(61, -60), C = liveAt(80, 30);
  const gate = deferred<void>();
  h.gate = (m, n) => (m === "PATCH" && n === 1 ? gate.promise : undefined);
  h.afterSet = (n) => { if (n === 1) h.desc = weekMemo(C); }; // A 기록 직후 엔진이 C 를 씀
  const pA = syncWeekMemo(A, write);
  await ticks(5);
  const pB = syncWeekMemo(B, write);
  gate.resolve();
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "skipped"]);
  const n = writes();
  assert.equal(await syncWeekMemo(B, write), "skipped");
  assert.equal(writes(), n);
  assert.equal(h.desc, weekMemo(C));
});

test("A 재조회 지연 → B same 등록 → A 조회 끝: 낡은 쓰기 0회, 허브 메모 보존", async () => {
  const M = weekMemo(liveAt(60, -300));
  const { h, write, writes } = fakeHub(M);
  const gate = deferred<void>();
  h.gate = (m, n) => (m === "GET" && n === 1 ? gate.promise : undefined);
  const A = liveAt(61, -60), B = liveAt(60, -30);
  const pA = syncWeekMemo(A, write);
  await ticks(3);
  const pB = track(syncWeekMemo(B, write, { skip: "same" }));
  await ticks(5);
  gate.resolve();
  assert.equal(await pA, "stale", "PATCH 직전 최신 확인에서 취소");
  await awaitWeekMemoIdle();
  await ticks(3);
  assert.equal(pB.value, "skipped");
  assert.equal(writes(), 0);
  assert.equal(h.desc, M);
  assert.equal(weekMemoSyncSnapshotForTest().lastIssued, null, "다시 읽기만 한 것은 쓰기 기록 아님");
});

test("skip=same 같은 값이 재조회 중·예약 중인 쓰기에 합류: 성공이면 written, 실패면 failed(실제 writeWeekMemo)", async () => {
  for (const phase of ["reading", "queued"] as const) for (const ok of [true, false]) {
    const label = `${phase} ${ok ? "성공" : "실패"}`;
    resetWeekMemoSyncForTest();
    const { h, write } = fakeHub(null);
    const gate = deferred<void>();
    h.gate = (m, n) => (m === "GET" && n === 1 ? gate.promise : undefined); // 첫 재조회를 붙잡음
    if (!ok) h.override = (m) => (m === "PATCH" ? new Response("{}", { status: 500 }) : undefined);
    const A = liveAt(61, -60);
    const ps: Promise<WeekMemoSyncOutcome>[] = [];
    if (phase === "queued") ps.push(syncWeekMemo(liveAt(50, -120), write)); // 앞 값이 재조회 중 → A 는 예약만
    const pA = syncWeekMemo(A, write);
    await ticks(3);
    assert.equal(weekMemoSyncSnapshotForTest().lastIssued, null, `${label}: 아직 실제 쓰기 전`);
    const same = track(syncWeekMemo(A, write, { skip: "same" }));
    await ticks(5);
    assert.equal(same.settled, false, `${label}: skipped 로 끝내지 않고 합류`);
    gate.resolve();
    const want = ok ? "written" : "failed";
    assert.equal(await pA, want, label);
    await Promise.all(ps);
    await awaitWeekMemoIdle();
    await ticks(3);
    assert.equal(same.value, want, label);
    assert.equal(h.calls.filter((c) => c.startsWith("PATCH ")).length, 1, `${label}: 실제 쓰기 1회`);
    if (ok) assert.equal(h.desc, weekMemo(A), label);
    assert.equal(weekMemoSyncSnapshotForTest().vals[keyOf(A)].attempts, 1, `${label}: 합류는 시도 횟수를 더하지 않음`);
  }
});

test("재조회 같음 경계: 같은 시각·같은 값이면 쓰기 0회, 값이 같아도 시각이 다르면 시각을 새로 씀", async () => {
  const A = liveAt(61, -60);
  const same = fakeHub(weekMemo(A));
  assert.equal(await syncWeekMemo(A, same.write), "skipped");
  assert.equal(same.writes(), 0);
  assert.deepEqual(weekMemoSyncSnapshotForTest().vals[keyOf(A)], { attempts: 0, done: false }, "unchanged 는 성공(done)으로 안 셈");
  resetWeekMemoSyncForTest();
  const older = fakeHub(weekMemo({ ...A, checkedAt: new Date(Date.parse(A.checkedAt) - 60_000).toISOString() }));
  assert.equal(await syncWeekMemo(A, older.write), "written");
  assert.deepEqual(older.h.sets, [weekMemo(A)]);
});

test("모든 순서: A·B·A 다시를 앞 호출 예약·진행 중·성공·실패 때 await 0·1·2번으로 돌려도 마지막에 부른 값이 남고 같은 값 연속 쓰기 없음", async () => {
  const timings = ["queued", "running", "succeeded", "failed"] as const;
  const orders = [["A", "B", "A"], ["A", "A", "B"], ["B", "A", "A"]] as const;
  for (const timing of timings) for (const order of orders) for (const gap of [0, 1, 2]) {
    const label = `${timing} ${order.join("")} gap${gap}`;
    resetWeekMemoSyncForTest();
    const { h, write } = fakeHub(null);
    const now = Date.now();
    const vals = { A: liveAt(61, -60, now), B: liveAt(62, -60, now) }; // 같은 확인 시각
    const Z = liveAt(50, -120, now);
    const gate = deferred<void>();
    if (timing === "queued" || timing === "running") h.gate = (m, n) => (m === "PATCH" && n === 1 ? gate.promise : undefined);
    if (timing === "failed") h.override = (m, n) => (m === "PATCH" && n === 2 ? new Response("{}", { status: 500 }) : undefined);
    const ps: Promise<WeekMemoSyncOutcome>[] = [];
    if (timing === "queued") { ps.push(syncWeekMemo(Z, write)); ps.push(syncWeekMemo(vals.A, write)); } // Z 실행 중, A 는 예약만
    if (timing === "running") ps.push(syncWeekMemo(vals.A, write));
    if (timing === "queued" || timing === "running") {
      for (let i = 0; i < 50 && !h.calls.some((c) => c.startsWith("PATCH ")); i++) await ticks(1);
      assert.ok(h.calls.some((c) => c.startsWith("PATCH ")), label);
    }
    if (timing === "succeeded") assert.equal(await syncWeekMemo(vals.A, write), "written", label);
    if (timing === "failed") assert.equal(await syncWeekMemo(vals.A, write), "failed", label);
    for (const name of order) { ps.push(syncWeekMemo(vals[name], write)); await ticks(gap); }
    gate.resolve();
    await Promise.all(ps);
    await awaitWeekMemoIdle();
    assert.equal(h.desc, weekMemo(vals[order[2]]), `${label}: 마지막에 부른 값이 남음`);
    for (let i = 1; i < h.sets.length; i++) assert.notEqual(h.sets[i], h.sets[i - 1], `${label}: 같은 값 연속 실제 쓰기 없음 ${JSON.stringify(h.sets)}`);
  }
});

test("취소가 정해진 한 박자: A 재조회 중 더 새 값이 등록돼 A가 취소된 직후 await 0·1·2번 사이 A·B·A가 와도 셋 다 stale, 쓰기 0회", async () => {
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const M = weekMemo(liveAt(55, -600));
    const { h, write, writes } = fakeHub(M);
    const gate = deferred<void>();
    h.gate = (m, n) => (m === "GET" && n === 1 ? gate.promise : undefined);
    const A = liveAt(61, -60), B = liveAt(62, -60), N = liveAt(70, -30);
    const pA = syncWeekMemo(A, write);
    await ticks(3);
    const pN = syncWeekMemo(N, write, { skip: "newer" }); // 더 새 값 등록(쓰지 않음) → A 는 PATCH 직전에 취소된다
    gate.resolve();
    const later: Promise<WeekMemoSyncOutcome>[] = [];
    for (const r of [A, B, A]) { await ticks(gap); later.push(syncWeekMemo(r, write)); }
    assert.deepEqual(await Promise.all([pA, ...later]), ["stale", "stale", "stale", "stale"], `gap${gap}`);
    assert.equal(await pN, "skipped");
    await awaitWeekMemoIdle();
    assert.equal(writes(), 0, `gap${gap}: 취소가 정해진 쓰기에 합류하지 않고 쓰기 0회`);
    assert.equal(h.desc, M);
    assert.equal(weekMemoSyncSnapshotForTest().lastIssued, null);
  }
});

test("초기화 뒤 옛 쓰기의 보냄 표시와 결과는 새 상태를 바꾸지 않음", async () => {
  const gate = deferred<void>();
  const write = async (_r: WeekReading, ctx: WeekMemoWriteCtx) => { ctx.beginRead(); await gate.promise; ctx.markSent(); return "written" as const; };
  void syncWeekMemo(rd(61, 0), write);
  await ticks(2);
  resetWeekMemoSyncForTest();
  gate.resolve();
  await ticks(10);
  const s = weekMemoSyncSnapshotForTest();
  assert.equal(s.lastIssued, null, "옛 세대 쓰기는 쓰기 기록을 남기지 않음");
  assert.equal(s.lastOk, null);
  assert.equal(s.cur, null);
});

test("아주 큰 값·아주 작은 값: 최대·최소 날짜는 받고 범위 밖 날짜는 write 0회 failed, 큰 pct·소수 정밀도는 값별로 따로", async () => {
  const w = writer();
  const minR = { pct: 1, resetsAt: RESET, checkedAt: "-271821-04-20T00:00:00.000Z" };
  const maxR = { pct: 1, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.000Z" };
  assert.equal(await syncWeekMemo(minR, w.write), "written");
  assert.equal(await syncWeekMemo(maxR, w.write), "written", "최대 날짜(8.64e15)도 유한한 시각");
  assert.equal(await syncWeekMemo({ ...maxR, checkedAt: "+275760-09-13T00:00:00.001Z" }, w.write), "failed", "범위 밖 → NaN → 모름");
  assert.equal(await syncWeekMemo(minR, w.write), "stale", "최소 날짜는 최대 뒤에 낡음");
  assert.equal(w.calls.length, 2);
  resetWeekMemoSyncForTest();
  const w2 = writer();
  const t = rd(0, 0).checkedAt;
  for (const pct of [Number.MAX_VALUE, Number.MIN_VALUE, 61.04, 61.05]) assert.equal(await syncWeekMemo({ pct, resetsAt: RESET, checkedAt: t }, w2.write), "written", String(pct));
  assert.equal(w2.calls.length, 4, "61.04 와 61.05 는 다른 값(정밀도 그대로 비교)");
  assert.equal(w2.st.last?.pct, 61.05, "같은 시각은 나중 값");
  assert.equal(await syncWeekMemo({ pct: 61.05, resetsAt: RESET, checkedAt: t }, w2.write), "reused");
});
