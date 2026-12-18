// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
// ① syncWeekMemo: 실패하면 다음 요청에서 다시 쓰기(같은 값은 첫 시도 포함 3번까지), 동시 요청은 쓰기 1번,
//    쓰기는 한 줄로 순서대로(낡은 값이 새 값을 덮지 않음), 생략(skip)은 done이 아님, 더 새 허브 메모는 덮지 않음.
// ② writeWeekMemo: 쓰기 직전 허브 메모를 다시 읽어 더 새 값이면 보존(skipped), 확인 불능이면 쓰지 않고 failed.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoSyncOutcome } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const BASE = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
/** checkedAt = BASE + min분, pct 기본 60 */
const rd = (min: number, pct = 60): WeekReading => ({ pct, resetsAt: RESET, checkedAt: new Date(BASE + min * 60_000).toISOString() });
const tick = () => new Promise<void>((r) => setImmediate(r));

function deferred<T>() {
  let resolve!: (v: T) => void;
  const p = new Promise<T>((r) => { resolve = r; });
  return { p, resolve };
}

type Step = boolean | "throw" | "skipped" | Promise<boolean>;
/** 가짜 write: steps를 차례로 소비(없으면 true). true면 가짜 저장소 last에 기록. 실행 중 개수 최대값도 잰다. */
function fakeWrite(...steps: Step[]) {
  const st = { calls: [] as WeekReading[], last: null as WeekReading | null, running: 0, maxRunning: 0, steps };
  const write = async (r: WeekReading): Promise<boolean> => {
    st.calls.push(r);
    st.running++;
    st.maxRunning = Math.max(st.maxRunning, st.running);
    try {
      const s = st.steps.length ? st.steps.shift()! : true;
      const v = s instanceof Promise ? await s : s;
      if (v === "throw") throw new Error("boom");
      if (v === "skipped") return "skipped" as unknown as boolean;
      if (v) st.last = r;
      return v;
    } finally {
      st.running--;
    }
  };
  return Object.assign(st, { write });
}

const settledFlag = (p: Promise<unknown>) => { const f = { done: false, value: undefined as unknown }; p.then((v) => { f.done = true; f.value = v; }); return f; };

test.beforeEach(() => resetWeekMemoSyncForTest());
test.after(() => resetWeekMemoSyncForTest());

test("실패 뒤 같은 checkedAt으로 다시 부르면 재시도, 성공 뒤에는 write 0회 reused", async () => {
  const w = fakeWrite(false, true);
  const A = rd(0);
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(w.calls.length, 2);
  assert.equal(await syncWeekMemo(A, w.write), "reused");
  assert.equal(await syncWeekMemo({ ...A }, w.write), "reused");
  assert.equal(w.calls.length, 2, "성공 뒤 추가 호출 0회");
});

test("false 3회 뒤 4번째 호출은 write 0회 failed", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const w = fakeWrite(false, false, false, true);
  const A = rd(0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(w.calls.length, 3);
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(w.calls.length, 3, "상한 뒤 write 0회");
});

test("write가 throw해도 failed이고 다음 호출에서 재시도", async () => {
  const w = fakeWrite("throw", true);
  const A = rd(0);
  assert.equal(await syncWeekMemo(A, w.write), "failed");
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(w.calls.length, 2);
  assert.deepEqual(w.last, A);
});

test("더 새 checkedAt이면 시도 횟수 새로 시작(3회 실패 뒤에도 write)", async () => {
  const w = fakeWrite(false, false, false, true);
  for (let i = 0; i < 3; i++) await syncWeekMemo(rd(0), w.write);
  assert.equal(await syncWeekMemo(rd(0), w.write), "failed");
  assert.equal(w.calls.length, 3);
  assert.equal(await syncWeekMemo(rd(1), w.write), "written");
  assert.equal(w.calls.length, 4);
  assert.deepEqual(weekMemoSyncStateForTest().attempts, { [`60|${Date.parse(RESET)}`]: 1 });
});

test("동시 Promise.all 두 호출(같은 checkedAt)은 write 1회, 둘 다 written", async () => {
  const d = deferred<boolean>();
  const w = fakeWrite(d.p);
  const A = rd(0);
  const both = Promise.all([syncWeekMemo(A, w.write), syncWeekMemo({ ...A }, w.write)]);
  await tick();
  d.resolve(true);
  assert.deepEqual(await both, ["written", "written"]);
  assert.equal(w.calls.length, 1);
});

test("순서 보장: 낡은 A 쓰기 지연 중 새 B → write 순서 A→B, 최종 B, 동시 실행 없음", async () => {
  const dA = deferred<boolean>();
  const w = fakeWrite(dA.p, true);
  const A = rd(0, 61), B = rd(1, 62);
  const pA = syncWeekMemo(A, w.write);
  await tick();
  const pB = syncWeekMemo(B, w.write);
  await tick();
  assert.equal(w.calls.length, 1, "B는 A가 끝날 때까지 시작하지 않음");
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.last, B);
  assert.equal(w.maxRunning, 1);
});

test("낡은 값 배제: B 뒤의 A는 write 0회 stale, chain 대기 중인 A는 B가 오면 stale", async () => {
  const w = fakeWrite();
  const A = rd(0, 61), B = rd(1, 62);
  assert.equal(await syncWeekMemo(B, w.write), "written");
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.last, B);

  resetWeekMemoSyncForTest();
  const dZ = deferred<boolean>();
  const w2 = fakeWrite(dZ.p, true, true);
  const Z = rd(-1, 50);
  const pZ = syncWeekMemo(Z, w2.write);
  await tick();
  const pA = syncWeekMemo(A, w2.write); // Z 뒤에 줄 섬(아직 write 전)
  await tick();
  const pB = syncWeekMemo(B, w2.write);
  dZ.resolve(true);
  assert.deepEqual(await Promise.all([pZ, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(w2.calls, [Z, B], "A는 write 없이 stale");
  assert.deepEqual(w2.last, B);
});

test("상한: B 3회 실패 뒤 낡은 A는 stale이고 B 상태는 그대로", async () => {
  const w = fakeWrite(false, false, false, true);
  const A = rd(0, 61), B = rd(1, 62);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, w.write), "failed");
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.deepEqual(weekMemoSyncStateForTest(), before, "B의 시도 횟수·상태 그대로");
  assert.equal(await syncWeekMemo(B, w.write), "failed");
  assert.equal(w.calls.length, 3);
});

test("stale도 최신 쓰기를 기다림: B 성공·B 실패 각각 뒤에 settle", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dB = deferred<boolean>();
    const w = fakeWrite(dB.p);
    const pB = syncWeekMemo(rd(1, 62), w.write);
    await tick();
    const fA = settledFlag(syncWeekMemo(rd(0, 61), w.write));
    await tick(); await tick();
    assert.equal(fA.done, false, "B가 풀리기 전엔 settle 안 함");
    dB.resolve(ok);
    await pB;
    await tick(); await tick();
    assert.equal(fA.done, true);
    assert.equal(fA.value, "stale");
    assert.equal(w.calls.length, 1);
  }
});

test("awaitWeekMemoIdle: 지연된 쓰기가 풀리기 전엔 안 끝나고 성공·실패 뒤 끝남, 쓰기 없으면 즉시", async () => {
  const f0 = settledFlag(awaitWeekMemoIdle());
  await tick();
  assert.equal(f0.done, true, "쓰기 없으면 즉시");
  for (const step of [true, false, "throw"] as const) {
    resetWeekMemoSyncForTest();
    const d = deferred<boolean | "throw">();
    const w = fakeWrite(d.p as Promise<boolean>);
    const p = syncWeekMemo(rd(0), w.write);
    await tick();
    const f = settledFlag(awaitWeekMemoIdle());
    await tick(); await tick();
    assert.equal(f.done, false);
    d.resolve(step);
    await p;
    await tick(); await tick();
    assert.equal(f.done, true, `${step} 뒤 settle`);
  }
});

test("skip=same (i) B same 뒤 낡은 A는 stale, skipped 뒤 skip 없는 B는 write", async () => {
  const w = fakeWrite();
  const A = rd(0, 61), B = rd(1, 60); // 저장된 메모 60% 가정
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "skipped");
  assert.equal(w.calls.length, 0);
  assert.equal(await syncWeekMemo(A, w.write), "stale");
  assert.equal(w.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().done, null, "생략은 done을 만들지 않음");
  assert.equal(await syncWeekMemo(B, w.write), "written", "reused가 아님");
  assert.deepEqual(w.calls, [B]);
});

test("skip=same (ii) A 쓰기 지연 중 B same → B도 write, 최종 B", async () => {
  const dA = deferred<boolean>();
  const w = fakeWrite(dA.p, true);
  const A = rd(0, 61), B = rd(1, 60);
  const pA = syncWeekMemo(A, w.write);
  await tick();
  const pB = syncWeekMemo(B, w.write, { skip: "same" });
  dA.resolve(true);
  assert.equal(await pA, "written");
  assert.equal(await pB, "written");
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.last, B);
});

test("skip=same (iii) A 성공 뒤 B same → B write, 최종 B", async () => {
  const w = fakeWrite();
  const A = rd(0, 61), B = rd(1, 60);
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "written");
  assert.deepEqual(w.calls, [A, B]);
  assert.deepEqual(w.last, B);
});

test("skip=same (iv) 복구 쓰기 실패 뒤 same도 다시 쓰고, 진행 중 same은 합류", async () => {
  const w = fakeWrite(true, false, true);
  const A = rd(0, 61), B = rd(1, 60);
  assert.equal(await syncWeekMemo(A, w.write), "written");
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "written", "lastOk=false면 생략하지 않음");
  assert.equal(w.calls.length, 3);
  assert.deepEqual(w.last, B);

  // 같은 값 B의 앞선 쓰기가 진행 중(lastOk=null)이면 생략하지 않고 합류(쓰기 1회)
  for (const first of [undefined, "same"] as const) {
    resetWeekMemoSyncForTest();
    const dB = deferred<boolean>();
    const w2 = fakeWrite(true, dB.p);
    await syncWeekMemo(A, w2.write);
    const p1 = syncWeekMemo(B, w2.write, first ? { skip: first } : undefined);
    await tick();
    const p2 = syncWeekMemo(B, w2.write, { skip: "same" });
    await tick();
    dB.resolve(true);
    assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
    assert.deepEqual(w2.calls, [A, B]);
  }
  resetWeekMemoSyncForTest();
  const dB = deferred<boolean>();
  const w3 = fakeWrite(dB.p);
  const p1 = syncWeekMemo(B, w3.write); // 이 프로세스 첫 쓰기가 진행 중
  await tick();
  const p2 = syncWeekMemo(B, w3.write, { skip: "same" });
  dB.resolve(true);
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.equal(w3.calls.length, 1);
});

test("예약된 같은 값 쓰기에 skip=same 합류: 실행 전 동시 호출 성공·실패 모두 같은 결과", async () => {
  const B = rd(1, 60);
  for (const ok of [true, false]) {
    // ① 이 프로세스가 아직 쓴 적 없음: 첫 쓰기를 예약한 직후(실행 전) 같은 값 skip=same
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    const w = fakeWrite(d.p, true);
    const p1 = syncWeekMemo(B, w.write);
    const p2 = syncWeekMemo({ ...B }, w.write, { skip: "same" }); // 같은 틱: 아직 running·lastDone 비어 있음
    await tick();
    d.resolve(ok);
    const want = ok ? "written" : "failed";
    assert.deepEqual(await Promise.all([p1, p2]), [want, want], `ok=${ok}: 두 요청이 같은 쓰기 결과`);
    assert.equal(w.calls.length, 1, "쓰기 1회");
    if (!ok) {
      assert.equal(await syncWeekMemo(B, w.write, { skip: "same" }), "written", "실패한 쓰기를 성공으로 치지 않고 다시 씀");
      assert.equal(w.calls.length, 2);
      assert.deepEqual(w.last, B);
    }

    // ② 다른 값 Z가 실행 중이라 B가 줄 서 있는 동안 같은 값 skip=same
    resetWeekMemoSyncForTest();
    const dZ = deferred<boolean>(), dB = deferred<boolean>();
    const w2 = fakeWrite(dZ.p, dB.p);
    const Z = rd(0, 50);
    const pZ = syncWeekMemo(Z, w2.write);
    await tick();
    const q1 = syncWeekMemo(B, w2.write);
    const q2 = syncWeekMemo(B, w2.write, { skip: "same" });
    dZ.resolve(true);
    await pZ;
    await tick();
    dB.resolve(ok);
    assert.deepEqual(await Promise.all([q1, q2]), [want, want]);
    assert.deepEqual(w2.calls, [Z, B]);

    // ③ 앞 확인 시각에 같은 값 B0이 성공한 뒤 새 확인 시각 B의 쓰기 예약 직후 skip=same
    resetWeekMemoSyncForTest();
    const d3 = deferred<boolean>();
    const w3 = fakeWrite(true, d3.p);
    const B0 = rd(0, 60);
    assert.equal(await syncWeekMemo(B0, w3.write), "written");
    const r1 = syncWeekMemo(B, w3.write);
    const r2 = syncWeekMemo(B, w3.write, { skip: "same" });
    await tick();
    d3.resolve(ok);
    assert.deepEqual(await Promise.all([r1, r2]), [want, want]);
    assert.deepEqual(w3.calls, [B0, B]);
  }
});

test("skip=newer (v) lastIssued가 있어도 write 0회 skipped, 엔진 값 C 그대로", async () => {
  for (const firstOk of [true, false, null]) {
    resetWeekMemoSyncForTest();
    const w = fakeWrite(firstOk ?? true);
    const A = rd(0, 60), B = rd(1, 61), C = rd(5, 80);
    if (firstOk !== null) await syncWeekMemo(A, w.write);
    w.last = C; // 엔진이 더 새 C를 기록
    const n = w.calls.length;
    assert.equal(await syncWeekMemo(B, w.write, { skip: "newer" }), "skipped");
    assert.equal(await syncWeekMemo(B, w.write, { skip: "newer" }), "skipped");
    assert.equal(w.calls.length, n, "write 0회");
    assert.deepEqual(w.last, C);
    assert.equal(weekMemoSyncStateForTest().done, null);
  }
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C, 시도 횟수", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const w = fakeWrite(dA.p, true);
    const A = rd(0, 61), B = rd(1, 62), C = rd(2, 63);
    const pA = syncWeekMemo(A, w.write);
    await tick();
    const pB = syncWeekMemo(B, w.write);
    const pC = syncWeekMemo(C, w.write);
    dA.resolve(ok);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [ok ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(w.calls, [A, C], "B는 write 없이 취소");
    assert.deepEqual(w.last, C);
    const s = weekMemoSyncStateForTest();
    assert.deepEqual(s.attempts, { [`63|${Date.parse(RESET)}`]: 1 }, "C 1회, B는 세지 않음");
    assert.equal(s.checkedAt, C.checkedAt);
    assert.deepEqual(s.lastIssued, C);
    assert.equal(s.lastOk, true);
  }
});

test("같은 확인 시각 다른 값: 진행 중 두 순서 모두 합류하지 않고 나중 값이 최종", async () => {
  for (const [X, Y] of [[rd(0, 61), rd(0, 62)], [rd(0, 62), rd(0, 61)]]) {
    resetWeekMemoSyncForTest();
    const dX = deferred<boolean>();
    const w = fakeWrite(dX.p, true);
    const pX = syncWeekMemo(X, w.write);
    await tick();
    const pY = syncWeekMemo(Y, w.write);
    await tick();
    assert.equal(w.calls.length, 1, "Y는 X의 진행 중 쓰기에 합류하지 않고 줄 섬");
    dX.resolve(true);
    assert.deepEqual(await Promise.all([pX, pY]), ["written", "written"]);
    assert.deepEqual(w.calls, [X, Y]);
    assert.deepEqual(w.last, Y);
  }
});

test("같은 확인 시각 다른 값: 성공 후 두 순서 모두 재사용 없이 다시 씀", async () => {
  for (const [X, Y] of [[rd(0, 61), rd(0, 62)], [rd(0, 62), rd(0, 61)]]) {
    resetWeekMemoSyncForTest();
    const w = fakeWrite();
    assert.equal(await syncWeekMemo(X, w.write), "written");
    assert.equal(await syncWeekMemo(Y, w.write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.deepEqual(w.last, Y);
    assert.equal(await syncWeekMemo(X, w.write), "written", "메모가 Y로 바뀌었으니 X도 다시 씀");
    assert.deepEqual(w.last, X);
    assert.equal(await syncWeekMemo(X, w.write), "reused");
    assert.equal(w.calls.length, 3);
  }
});

test("같은 확인 시각 다른 값: 실패 후 두 순서 모두 횟수 따로", async () => {
  for (const [X, Y] of [[rd(0, 61), rd(0, 62)], [rd(0, 62), rd(0, 61)]]) {
    resetWeekMemoSyncForTest();
    const w = fakeWrite(false, false, true);
    assert.equal(await syncWeekMemo(X, w.write), "failed");
    assert.equal(await syncWeekMemo(Y, w.write), "failed");
    const k = (r: WeekReading) => `${r.pct}|${Date.parse(RESET)}`;
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [k(X)]: 1, [k(Y)]: 1 }, "횟수 공유 안 함");
    assert.equal(await syncWeekMemo(Y, w.write), "written");
    assert.deepEqual(w.last, Y);
    assert.equal(w.calls.length, 3);
  }
});

test("같은 checkedAt: 값별 시도 횟수 보존(A 3회 실패→B→A, 역순 B→A→B), 새 checkedAt에서 초기화", async () => {
  for (const [X, Y] of [[rd(0, 61), rd(0, 62)], [rd(0, 62), rd(0, 61)]]) {
    resetWeekMemoSyncForTest();
    const w = fakeWrite(false, false, false, false, true);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, w.write), "failed");
    assert.equal(await syncWeekMemo(Y, w.write), "failed", "Y는 자기 첫 시도");
    assert.equal(w.calls.length, 4);
    assert.equal(await syncWeekMemo(X, w.write), "failed", "X는 번갈아도 더 시도하지 않음");
    assert.equal(w.calls.length, 4);
    const X2 = { ...X, checkedAt: rd(1).checkedAt };
    assert.equal(await syncWeekMemo(X2, w.write), "written", "더 새 checkedAt이면 초기화");
    assert.equal(w.calls.length, 5);
  }
});

test("write 결과 skipped(더 새 허브 값 보존): done·시도 횟수 그대로, 같은 값 다시 요청하면 다시 확인", async () => {
  const w = fakeWrite("skipped", "skipped", "skipped", "skipped");
  const A = rd(0, 61);
  const before = weekMemoSyncStateForTest();
  assert.equal(await syncWeekMemo(A, w.write), "skipped");
  const s = weekMemoSyncStateForTest();
  assert.equal(s.done, null, "done 안 바뀜");
  assert.deepEqual(s.attempts, {}, "시도 횟수 그대로");
  assert.equal(s.lastIssued, before.lastIssued, "실제 쓰기 기록 그대로");
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(A, w.write), "skipped");
  assert.equal(w.calls.length, 4, "상한에 걸리지 않고 매번 다시 확인");
});

// ---------------------------------------------------------------- writeWeekMemo (허브 재조회 + 쓰기)

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const LABEL_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type Override = number | "hang" | "abortable" | { raw: string } | { json: unknown } | Promise<void>;
/** 허브 메모 라벨 하나만 흉내 내는 가짜 fetch. memo undefined = 라벨 없음(404). 메서드별 override를 차례로 소비. */
function hubFake(memo?: string) {
  const st = { memo, calls: [] as { method: string; path: string }[], aborted: [] as string[], get: [] as Override[], patch: [] as Override[], post: [] as Override[] };
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    st.calls.push({ method, path: u.pathname });
    const ov = (method === "GET" ? st.get : method === "PATCH" ? st.patch : st.post).shift();
    if (ov === "hang") return new Promise<Response>(() => undefined); // 신호도 무시하는 응답 없음
    if (ov === "abortable") {
      // 응답은 없지만 신호를 받으면 실제 fetch처럼 AbortError로 끝남(신호가 없으면 영원히 대기)
      const signal = init?.signal;
      return new Promise<Response>((_, reject) => {
        signal?.addEventListener("abort", () => { st.aborted.push(method); reject(new DOMException("aborted", "AbortError")); }, { once: true });
      });
    }
    if (ov instanceof Promise) await ov;
    else if (typeof ov === "number") return json(ov, {});
    else if (ov && "raw" in ov) return new Response(ov.raw, { status: 200 });
    else if (ov && "json" in ov) return json(200, ov.json);
    if (u.pathname === LABEL_PATH) {
      if (method === "GET") return st.memo === undefined ? json(404, {}) : json(200, { name: WEEKLY_MEMO_LABEL, description: st.memo });
      if (method === "PATCH") {
        if (st.memo === undefined) return json(404, {});
        st.memo = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") { st.memo = JSON.parse(String(init!.body)).description; return json(201, {}); }
    return json(404, {});
  }) as typeof fetch;
  const writes = () => st.calls.filter((c) => c.method !== "GET").length;
  return Object.assign(st, { f, writes });
}
const real = (h: ReturnType<typeof hubFake>, timeoutMs = 30) =>
  (r: WeekReading, ctx?: { stillCurrent: () => boolean }) => writeWeekMemo(r, ENV, h.f, { timeoutMs, nowMs: BASE + 10 * 60_000, stillCurrent: ctx?.stillCurrent });

test("writeWeekMemo: 쓰기 토큰 없음 → 호출 0회 failed", async () => {
  const h = hubFake();
  assert.equal(await writeWeekMemo(rd(0), {}, h.f), "failed");
  assert.equal(await writeWeekMemo(rd(0), { GITHUB_READ_TOKEN: "ghp_read_only" }, h.f), "failed");
  assert.equal(h.calls.length, 0);
  assert.equal(await syncWeekMemo(rd(0), (x) => writeWeekMemo(x, {}, h.f)), "failed", "토큰 없음은 성공으로 치지 않음");
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed", async () => {
  const h = hubFake();
  h.post.push(500);
  assert.equal(await real(h)(rd(0)), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.memo, undefined);
});

test("writeWeekMemo: 허브 재조회 404·빈 description·지난 메모면 쓴다(각 쓰기 1회)", async () => {
  const r = rd(0, 61);
  const none = hubFake();
  assert.equal(await real(none)(r), "written");
  assert.deepEqual(none.calls.map((c) => c.method), ["GET", "PATCH", "POST"], "404 → PATCH 404 → POST 생성");
  assert.equal(none.memo, weekMemo(r));
  for (const desc of ["", "   "]) {
    const empty = hubFake(desc);
    assert.equal(await real(empty)(r), "written");
    assert.equal(empty.writes(), 1);
    assert.equal(empty.memo, weekMemo(r));
  }
  const nul = hubFake();
  nul.get.push({ json: { name: WEEKLY_MEMO_LABEL, description: null } }); // GitHub는 설명 없는 라벨을 null로 줌
  assert.equal(await real(nul)(r), "written");
  const old = hubFake(weekMemo(rd(-30, 40)));
  assert.equal(await real(old)(r), "written");
  assert.equal(old.writes(), 1);
  assert.equal(old.memo, weekMemo(r));
  // 지난(만료된) 메모: 초기화 시각이 이미 지났으면 확인 시각이 더 늦어도 덮어씀
  const expired = hubFake(weekMemo({ pct: 80, resetsAt: new Date(BASE).toISOString(), checkedAt: rd(5).checkedAt }));
  assert.equal(await real(expired)(r), "written");
  assert.equal(expired.writes(), 1);
  assert.equal(expired.memo, weekMemo(r));
});

test("writeWeekMemo: 200이지만 description 없음·타입 틀림·JSON 예외·잘못된 메모면 쓰기 0회 failed", async () => {
  const cases: Override[] = [{ json: { name: WEEKLY_MEMO_LABEL } }, { json: { description: 5 } }, { json: { description: { x: 1 } } }, { json: null }, { raw: "not json{" }];
  for (const ov of cases) {
    const h = hubFake();
    h.get.push(ov);
    assert.equal(await real(h)(rd(0)), "failed", JSON.stringify(ov));
    assert.equal(h.writes(), 0);
  }
  for (const bad of ["7일 6", "7일 61% · 초기화 x · 확인 y", "garbage"]) {
    const h = hubFake(bad);
    assert.equal(await real(h)(rd(0)), "failed", bad);
    assert.equal(h.writes(), 0);
    assert.equal(h.memo, bad);
  }
});

test("writeWeekMemo: 재조회 500·응답 없음(제한 시간)이면 쓰기 0회 failed", async () => {
  for (const ov of [500, 502, "hang"] as Override[]) {
    const h = hubFake(weekMemo(rd(-30, 40)));
    h.get.push(ov);
    const t0 = Date.now();
    assert.equal(await real(h, 30)(rd(0)), "failed", String(ov));
    assert.ok(Date.now() - t0 < 2000);
    assert.equal(h.writes(), 0);
    assert.equal(h.memo, weekMemo(rd(-30, 40)));
  }
});

test("writeWeekMemo: 더 새 허브 메모는 값이 같아도 skipped, PATCH·POST 0회", async () => {
  for (const pct of [60, 80]) {
    const C = weekMemo(rd(5, pct));
    const h = hubFake(C);
    assert.equal(await real(h)(rd(1, 60)), "skipped");
    assert.equal(h.writes(), 0);
    assert.equal(h.memo, C);
  }
  // 경계: 같은 확인 시각(값 다름)은 더 새 값이 아니라 덮어씀, 1ms라도 늦으면 보존
  const eq = hubFake(weekMemo(rd(1, 80)));
  assert.equal(await real(eq)(rd(1, 60)), "written");
  const later = { ...rd(1, 80), checkedAt: new Date(Date.parse(rd(1).checkedAt) + 1).toISOString() };
  const h2 = hubFake(weekMemo(later));
  assert.equal(await real(h2)(rd(1, 60)), "skipped");
  assert.equal(h2.writes(), 0);
});

test("writeWeekMemo: 확인 시각이 더 늦어도 만료·무효인 허브 메모는 덮어쓴다", async () => {
  const NOW = BASE + 10 * 60_000;
  const r = rd(1, 60);
  const iso = (ms: number) => new Date(ms).toISOString();
  const later = rd(5).checkedAt; // 실시간 값보다 늦은 확인 시각
  const cases: [string, WeekReading][] = [
    ["초기화가 1시간 전(만료), 확인 시각은 더 늦음", { pct: 80, resetsAt: iso(NOW - 3600_000), checkedAt: later }],
    ["초기화 = 지금(경계, 만료)", { pct: 80, resetsAt: iso(NOW), checkedAt: later }],
    ["초기화가 9일 뒤(무효)", { pct: 80, resetsAt: iso(NOW + 9 * 24 * 3600_000), checkedAt: later }],
    ["확인 시각이 지금+6분(미래, 무효)", { pct: 80, resetsAt: RESET, checkedAt: iso(NOW + 6 * 60_000) }],
    ["초기화 1시간 전(만료), 확인 시각은 더 이름", { pct: 80, resetsAt: iso(NOW - 3600_000), checkedAt: rd(-30).checkedAt }],
  ];
  for (const [name, hub] of cases) {
    const h = hubFake(weekMemo(hub));
    assert.equal(await writeWeekMemo(r, ENV, h.f, { timeoutMs: 30, nowMs: NOW }), "written", name);
    assert.equal(h.writes(), 1, name);
    assert.equal(h.memo, weekMemo(r), name);
  }
  // 대조: 초기화가 지금+1분(아직 유효)이고 확인 시각이 더 늦으면 보존
  const valid = weekMemo({ pct: 80, resetsAt: iso(NOW + 60_000), checkedAt: later });
  const h = hubFake(valid);
  assert.equal(await writeWeekMemo(r, ENV, h.f, { timeoutMs: 30, nowMs: NOW }), "skipped");
  assert.equal(h.writes(), 0);
  assert.equal(h.memo, valid);
});

test("writeWeekMemo: 제한 시간이 되면 재조회·PATCH·생성 POST 요청을 실제로 중단(abort)하고 failed", async () => {
  const cases: { name: string; memo?: string; at: "get" | "patch" | "post"; methods: string[] }[] = [
    { name: "재조회", memo: weekMemo(rd(-30, 40)), at: "get", methods: ["GET"] },
    { name: "PATCH", memo: weekMemo(rd(-30, 40)), at: "patch", methods: ["GET", "PATCH"] },
    { name: "생성 POST", memo: undefined, at: "post", methods: ["GET", "PATCH", "POST"] },
  ];
  for (const c of cases) {
    const h = hubFake(c.memo);
    h[c.at].push("abortable");
    assert.equal(await real(h, 30)(rd(0)), "failed", c.name);
    assert.deepEqual(h.calls.map((x) => x.method), c.methods, c.name);
    assert.deepEqual(h.aborted, [c.at.toUpperCase()], `${c.name}: 신호로 실제 중단`);
    assert.equal(h.memo, c.memo, `${c.name}: 메모 그대로`);
  }
  // 중단된 쓰기 뒤에 줄 서 있던 다음 쓰기는 진행(POST 생성까지)
  for (const at of ["patch", "post"] as const) {
    resetWeekMemoSyncForTest();
    const h = hubFake();
    if (at === "patch") h.patch.push("abortable"); else h.post.push("abortable");
    const A = rd(0, 61), B = rd(1, 62);
    const pA = syncWeekMemo(A, real(h, 30));
    await tick();
    const pB = syncWeekMemo(B, real(h, 30));
    assert.deepEqual(await Promise.all([pA, pB]), ["failed", "written"], at);
    assert.equal(h.aborted.length, 1, at);
    assert.equal(h.memo, weekMemo(B), at);
  }
});

test("응답 없는 PATCH는 제한 시간 뒤 failed, 대기 중이던 다음 쓰기와 POST는 진행", async () => {
  const h = hubFake();
  h.patch.push("hang");
  const A = rd(0, 61), B = rd(1, 62);
  const pA = syncWeekMemo(A, real(h, 30));
  await tick();
  const pB = syncWeekMemo(B, real(h, 30));
  assert.deepEqual(await Promise.all([pA, pB]), ["failed", "written"]);
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  assert.equal(h.memo, weekMemo(B));
});

test("대기 중 엔진 갱신: 줄 선 A는 더 새 C를 보고 쓰지 않음, 같은 값 다시 요청해도 C 보존", async () => {
  const h = hubFake(weekMemo(rd(-30, 40)));
  const dZ = deferred<boolean>();
  const z = fakeWrite(dZ.p);
  const pZ = syncWeekMemo(rd(-1, 50), z.write); // 앞선 쓰기가 아직 진행 중
  await tick();
  const A = rd(0, 61);
  const pA = syncWeekMemo(A, real(h));
  const C = weekMemo(rd(5, 80));
  h.memo = C; // A가 줄 서 있는 동안 엔진이 더 새 값을 씀
  dZ.resolve(true);
  await pZ;
  assert.equal(await pA, "skipped");
  assert.equal(h.writes(), 0);
  assert.equal(h.memo, C);
  assert.equal(await syncWeekMemo(A, real(h)), "skipped");
  assert.equal(h.writes(), 0);
  assert.equal(h.memo, C);
  assert.deepEqual(weekMemoSyncStateForTest().attempts, {}, "시도 횟수에 세지 않음");
});

test("A 재조회 지연 → B same 등록 → A 조회 끝: 낡은 쓰기 0회, 메모 보존", async () => {
  const M = weekMemo(rd(-10, 60));
  const h = hubFake(M);
  const gate = deferred<void>();
  h.get.push(gate.p);
  const A = rd(0, 61), B = rd(1, 60);
  const pA = syncWeekMemo(A, real(h));
  await tick();
  const pB = syncWeekMemo(B, real(h), { skip: "same" });
  await tick();
  gate.resolve();
  const out: WeekMemoSyncOutcome[] = await Promise.all([pA, pB]);
  assert.deepEqual(out, ["stale", "skipped"]);
  assert.equal(h.writes(), 0, "A의 PATCH·POST 0회");
  assert.equal(h.memo, M);
  assert.equal(weekMemoSyncStateForTest().lastIssued, null, "실제 쓰기 기록 없음");
});
