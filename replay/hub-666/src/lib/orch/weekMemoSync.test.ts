// 2.104.6 재발 방지: 상황판 실시간 주간 사용량 → 허브 메모(orch:claude-week) 쓰기.
//   실패하면 다음 요청에서 다시(같은 값은 첫 시도 포함 최대 3번), 한 줄로 순서대로, 낡은 값은 새 값을 덮지 않음,
//   생략(skipped)은 성공(done)이 아님, 쓰기 직전 허브를 다시 읽어 더 새 값(엔진)을 보존.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, isOwnWeekMemo, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoSyncOutcome } from "./weekMemoSync";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";
import { writeWeekMemo } from "./github";

beforeEach(() => resetWeekMemoSyncForTest());

const DAY = 24 * 3600_000;
const T0 = Date.now() - 10 * 60_000; // 확인 시각은 지금보다 조금 앞(유효한 실시간 값처럼)
const RESET = new Date(T0 + 3 * DAY).toISOString();
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
const R = (pct: number, sec: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: at(sec) });
const keyOf = (r: WeekReading) => `${r.pct}@${new Date(r.resetsAt).toISOString()}`;
const ENV_W = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((a) => { resolve = a; });
  return { promise, resolve };
}
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
function track<T>(p: Promise<T>) {
  const o: { settled: boolean; value?: T } = { settled: false };
  p.then((v) => { o.settled = true; o.value = v; });
  return o;
}

type Plan = boolean | "throw" | "skipped" | "presend" | Deferred<boolean>;
/**
 * 가짜 저장소 + write. plan 앞에서부터 결과를 꺼낸다(없으면 성공). 실행 중 개수로 동시 실행을 잰다.
 * writeWeekMemo 처럼 실제 전송(PATCH) 직전에 ctx.onSend()를 부른다 — "skipped"·"presend"(전송 전 실패)는 부르지 않는다.
 */
function fakeStore(initial: string | null = null) {
  const s = { memo: initial, calls: [] as WeekReading[], running: 0, maxRunning: 0, plan: [] as Plan[] };
  const write = async (r: WeekReading, ctx?: { onSend?: () => void }): Promise<boolean | "skipped" | "failed"> => {
    s.calls.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      const p = s.plan.shift() ?? true;
      if (p === "skipped") return "skipped";
      if (p === "presend") return "failed";
      ctx?.onSend?.();
      if (p === "throw") throw new Error("boom");
      const ok = typeof p === "boolean" ? p : await p.promise;
      if (ok) s.memo = weekMemo(r);
      return ok;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

test("실패 뒤 같은 checkedAt 재호출은 다시 쓰고, 성공 뒤에는 reused(쓰기 0회)", async () => {
  const { s, write } = fakeStore();
  s.plan.push(false);
  const r = R(63, 0);
  assert.equal(await syncWeekMemo(r, write), "failed");
  assert.equal(s.calls.length, 1);
  assert.equal(await syncWeekMemo(r, write), "written");
  assert.equal(s.calls.length, 2, "실패 뒤 다음 요청에서 다시 씀");
  assert.equal(await syncWeekMemo(r, write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤에는 쓰기 0회");
  assert.equal(s.memo, weekMemo(r));
});

test("같은 값 3회 실패 뒤 4번째는 쓰기 0회 failed, 더 새 checkedAt은 횟수 새로 시작", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = fakeStore();
  s.plan.push(false, false, false);
  const r = R(63, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(r, write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(r, write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 쓰기 0회");
  assert.equal(weekMemoSyncStateForTest().values[keyOf(r)].attempts, 3);
  const newer = R(63, 10);
  assert.equal(await syncWeekMemo(newer, write), "written");
  assert.equal(s.calls.length, 4, "더 새 checkedAt은 다시 시도");
  assert.equal(weekMemoSyncStateForTest().values[keyOf(newer)].attempts, 1);
});

test("write가 throw해도 failed이고 다음 호출에서 재시도", async () => {
  const { s, write } = fakeStore();
  s.plan.push("throw");
  const r = R(63, 0);
  assert.equal(await syncWeekMemo(r, write), "failed");
  assert.equal(await syncWeekMemo(r, write), "written");
  assert.equal(s.calls.length, 2);
});

test("동시 두 호출(같은 checkedAt·같은 값)은 쓰기 1회, 둘 다 written", async () => {
  const { s, write } = fakeStore();
  const d = deferred<boolean>();
  s.plan.push(d);
  const r = R(63, 0);
  const both = Promise.all([syncWeekMemo(r, write), syncWeekMemo(r, write)]);
  await tick();
  d.resolve(true);
  assert.deepEqual(await both, ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("순서: 낡은 A 쓰기 지연 중 새 B → 호출 순서 A→B, 최종 B, 동시 실행 없음", async () => {
  const { s, write } = fakeStore();
  const dA = deferred<boolean>();
  s.plan.push(dA);
  const A = R(61, 0), B = R(60, 10);
  const pA = syncWeekMemo(A, write);
  await tick();
  const pB = syncWeekMemo(B, write);
  await tick();
  assert.deepEqual(s.calls, [A], "A가 끝나기 전에 B를 시작하지 않음");
  dA.resolve(true);
  assert.deepEqual([await pA, await pB], ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.equal(s.memo, weekMemo(B), "마지막 기록 = 새 값");
  assert.equal(s.maxRunning, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 뒤의 A는 쓰기 0회 stale, B 횟수·상태 그대로", async () => {
  const { s, write } = fakeStore();
  const A = R(61, 0), B = R(60, 10);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 1);
  assert.equal(s.memo, weekMemo(B));

  resetWeekMemoSyncForTest();
  const t = fakeStore();
  t.s.plan.push(false, false, false);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, t.write), "failed");
  const before = JSON.stringify(weekMemoSyncStateForTest());
  assert.equal(await syncWeekMemo(A, t.write), "stale");
  assert.equal(JSON.stringify(weekMemoSyncStateForTest()), before, "B의 시도 횟수·상태가 바뀌지 않음");
  assert.equal(await syncWeekMemo(B, t.write), "failed");
  assert.equal(t.s.calls.length, 3, "A도 B도 더 쓰지 않음");
});

test("A가 줄에서 대기 중(쓰기 전)에 더 새 B가 오면 A는 쓰기 없이 stale", async () => {
  const { s, write } = fakeStore();
  const dP = deferred<boolean>();
  s.plan.push(dP);
  const P = R(50, 0), A = R(61, 5), B = R(60, 10);
  const pP = syncWeekMemo(P, write);
  await tick();
  const pA = syncWeekMemo(A, write); // P 뒤에서 대기
  await tick();
  const pB = syncWeekMemo(B, write);
  dP.resolve(true);
  assert.deepEqual([await pP, await pA, await pB], ["written", "stale", "written"]);
  assert.deepEqual(s.calls, [P, B], "A는 write 0회");
  assert.equal(s.memo, weekMemo(B));
  assert.equal(weekMemoSyncStateForTest().values[keyOf(B)].attempts, 1);
});

test("stale 호출·awaitWeekMemoIdle은 지연된 새 쓰기가 끝나야(성공·실패 각각) settle, 쓰기가 없으면 즉시", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const dB = deferred<boolean>();
    s.plan.push(dB);
    const pB = syncWeekMemo(R(60, 10), write);
    await tick();
    const a = track(syncWeekMemo(R(61, 0), write));
    const idle = track(awaitWeekMemoIdle());
    await tick();
    assert.equal(a.settled, false, `B(${ok}) 전에는 stale도 settle하지 않음`);
    assert.equal(idle.settled, false, `B(${ok}) 전에는 idle도 settle하지 않음`);
    dB.resolve(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    await tick();
    assert.equal(a.settled, true);
    assert.equal(a.value, "stale");
    assert.equal(idle.settled, true);
    assert.equal(s.calls.length, 1, "낡은 A는 쓰지 않음");
  }
  resetWeekMemoSyncForTest();
  const empty = track(awaitWeekMemoIdle());
  await tick(2);
  assert.equal(empty.settled, true, "쓰기가 없으면 바로 끝남");
});

test("awaitWeekMemoIdle: 기다리는 사이 줄에 새 쓰기가 들어오면 그것까지 기다림", async () => {
  const { s, write } = fakeStore();
  const dA = deferred<boolean>(), dB = deferred<boolean>();
  s.plan.push(dA, dB);
  const pA = syncWeekMemo(R(61, 0), write);
  await tick();
  const idle = track(awaitWeekMemoIdle());
  const pB = syncWeekMemo(R(60, 10), write); // idle을 부른 뒤에 들어온 쓰기
  dA.resolve(true);
  await pA;
  await tick();
  assert.equal(idle.settled, false, "A만 끝났을 때는 아직(B가 남음)");
  dB.resolve(true);
  await pB;
  await tick();
  assert.equal(idle.settled, true);
});

test("skip=same (i): 새 B 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const B = R(60, 10), A = R(61, 0);
  const { s, write } = fakeStore(weekMemo(R(60, -30))); // 저장된 메모 60%
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().values[keyOf(B)].done, false, "생략은 done이 아님");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 0, "낡은 A는 쓰지 않음");
  assert.equal(await syncWeekMemo(B, write), "written", "생략 뒤 skip 없이 오면 reused가 아니라 씀");
  assert.equal(s.calls.length, 1);
});

test("skip=same (ii)(iii): A 진행 중·성공 뒤에 오는 B(same)도 써서 최종 B", async () => {
  const A = R(61, 0), B = R(60, 10);
  // (ii) A가 시작·지연된 중에 B(same)
  const x = fakeStore(weekMemo(R(60, -30)));
  const dA = deferred<boolean>();
  x.s.plan.push(dA);
  const pA = syncWeekMemo(A, x.write);
  await tick();
  const pB = syncWeekMemo(B, x.write, { skip: "same" });
  await tick();
  dA.resolve(true);
  assert.deepEqual([await pA, await pB], ["written", "written"]);
  assert.deepEqual(x.s.calls, [A, B]);
  assert.equal(x.s.memo, weekMemo(B));
  // (iii) A 성공 뒤 B(same): lastIssued(A)와 값이 달라 씀
  resetWeekMemoSyncForTest();
  const y = fakeStore(weekMemo(R(60, -30)));
  assert.equal(await syncWeekMemo(A, y.write), "written");
  assert.equal(await syncWeekMemo(B, y.write, { skip: "same" }), "written");
  assert.deepEqual(y.s.calls, [A, B]);
  assert.equal(y.s.memo, weekMemo(B));
  // A 실패 뒤 B(same): 실패한 쓰기가 실제로 반영됐을 수 있어 생략하지 않음
  resetWeekMemoSyncForTest();
  const z = fakeStore(weekMemo(R(60, -30)));
  z.s.plan.push(false);
  assert.equal(await syncWeekMemo(A, z.write), "failed");
  assert.equal(await syncWeekMemo(B, z.write, { skip: "same" }), "written");
  assert.deepEqual(z.s.calls, [A, B]);
});

test("skip=same (iv): 복구 쓰기 실패 뒤 같은 B(same)는 다시 쓰고, 같은 값이 진행 중이면 합류", async () => {
  const A = R(61, 0), B = R(60, 10);
  const { s, write } = fakeStore(weekMemo(R(60, -30)));
  assert.equal(await syncWeekMemo(A, write), "written");
  s.plan.push(false);
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false라 생략하지 않음");
  assert.deepEqual(s.calls, [A, B, B]);
  assert.equal(s.memo, weekMemo(B));
  // 같은 값 B의 앞선 쓰기가 진행 중(lastOk=null)이면 skip=same도 생략하지 않고 합류
  resetWeekMemoSyncForTest();
  const t = fakeStore();
  const d = deferred<boolean>();
  t.s.plan.push(d);
  const p1 = syncWeekMemo(B, t.write);
  await tick();
  const p2 = track(syncWeekMemo(B, t.write, { skip: "same" }));
  await tick();
  assert.equal(p2.settled, false, "진행 중 쓰기에 합류해 기다림");
  d.resolve(true);
  assert.equal(await p1, "written");
  await tick();
  assert.equal(p2.value, "written");
  assert.equal(t.s.calls.length, 1);
});

test("skip=newer (v): lastIssued 유무와 상관없이 쓰기 0회, 엔진 값 C 그대로", async () => {
  const A = R(60, 0), B = R(61, 10);
  const C = weekMemo(R(80, 20));
  const { s, write } = fakeStore();
  assert.equal(await syncWeekMemo(A, write), "written");
  s.memo = C; // 엔진이 더 새 값을 기록함
  assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.equal(s.memo, C);
  assert.equal(weekMemoSyncStateForTest().values[keyOf(B)].done, false);
  // lastIssued 없음
  resetWeekMemoSyncForTest();
  const t = fakeStore(C);
  assert.equal(await syncWeekMemo(B, t.write, { skip: "newer" }), "skipped");
  assert.equal(t.s.calls.length, 0);
  // 마지막 쓰기 실패(lastOk=false)
  resetWeekMemoSyncForTest();
  const u = fakeStore(C);
  u.s.plan.push(false);
  assert.equal(await syncWeekMemo(A, u.write), "failed");
  assert.equal(await syncWeekMemo(B, u.write, { skip: "newer" }), "skipped");
  assert.equal(u.s.calls.length, 1);
  assert.equal(u.s.memo, C);
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B는 취소되고 최종 C, C 시도 1회", async () => {
  for (const okA of [true, false]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const dA = deferred<boolean>();
    s.plan.push(dA);
    const A = R(61, 0), B = R(62, 10), C = R(63, 20);
    const pA = syncWeekMemo(A, write);
    await tick();
    const pB = syncWeekMemo(B, write);
    await tick();
    const pC = syncWeekMemo(C, write);
    dA.resolve(okA);
    assert.deepEqual([await pA, await pB, await pC], [okA ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(s.calls, [A, C], "B는 쓰지 않음");
    assert.equal(s.memo, weekMemo(C));
    const st = weekMemoSyncStateForTest();
    assert.equal(st.values[keyOf(C)].attempts, 1);
    assert.equal(st.values[keyOf(B)], undefined, "B의 횟수는 남지 않음");
    assert.deepEqual(st.last, { pct: 63, checkedAt: C.checkedAt, ok: true });
  }
});

test("같은 확인 시각 다른 값: 진행 중 × 두 순서 — 합류하지 않고 나중 값이 최종", async () => {
  for (const [first, second] of [[R(60, 0), R(61, 0)], [R(61, 0), R(60, 0)]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const d = deferred<boolean>();
    s.plan.push(d, false); // 두 번째 값의 쓰기는 실패 — 합류했다면 'written'이 됐을 것
    const p1 = syncWeekMemo(first, write);
    await tick();
    const p2 = syncWeekMemo(second, write);
    await tick();
    d.resolve(true);
    assert.deepEqual([await p1, await p2], ["written", "failed"], "진행 중 Promise에 합류하지 않음");
    assert.deepEqual(s.calls, [first, second]);
    assert.equal(await syncWeekMemo(second, write), "written");
    assert.equal(s.memo, weekMemo(second), "나중에 등록된 값이 최종");
    const st = weekMemoSyncStateForTest();
    assert.equal(st.values[keyOf(first)].attempts, 1);
    assert.equal(st.values[keyOf(second)].attempts, 2, "횟수를 공유하지 않음");
  }
});

test("같은 확인 시각 다른 값: 성공 후·실패 후 × 두 순서 — 재사용·횟수 공유 없음", async () => {
  for (const [first, second] of [[R(60, 0), R(61, 0)], [R(61, 0), R(60, 0)]]) {
    // 성공 후
    resetWeekMemoSyncForTest();
    const x = fakeStore();
    assert.equal(await syncWeekMemo(first, x.write), "written");
    assert.equal(await syncWeekMemo(second, x.write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.equal(x.s.memo, weekMemo(second));
    assert.equal(await syncWeekMemo(first, x.write), "written", "메모가 다른 값이 됐으니 first도 reused가 아님");
    assert.equal(x.s.memo, weekMemo(first));
    assert.equal(x.s.calls.length, 3);
    // 실패 후
    resetWeekMemoSyncForTest();
    const y = fakeStore();
    y.s.plan.push(false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(first, y.write), "failed");
    assert.equal(await syncWeekMemo(second, y.write), "written", "first의 상한이 second에 번지지 않음");
    assert.equal(y.s.calls.length, 4);
    assert.equal(y.s.memo, weekMemo(second));
  }
});

test("같은 checkedAt 값별 횟수: A 3회 실패→B→A는 더 시도 안 함(역순 B→A→B도), 새 checkedAt은 초기화", async () => {
  for (const [x, y] of [[R(60, 0), R(61, 0)], [R(61, 0), R(60, 0)]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    s.plan.push(false, false, false, false);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(x, write), "failed");
    assert.equal(await syncWeekMemo(y, write), "failed", "다른 값은 자기 횟수로 시도");
    assert.equal(s.calls.length, 4);
    assert.equal(await syncWeekMemo(x, write), "failed");
    assert.equal(s.calls.length, 4, "번갈아 와도 x는 3회 상한을 넘지 않음");
    assert.equal(weekMemoSyncStateForTest().values[keyOf(x)].attempts, 3);
    const nx = { ...x, checkedAt: at(10) };
    assert.equal(await syncWeekMemo(nx, write), "written", "더 새 checkedAt은 횟수 초기화");
    assert.equal(s.calls.length, 5);
  }
});

test("쓰기 직전 재조회가 더 새 허브 값을 보존하면 skipped, done·쓰기 기록·시도 횟수 그대로", async () => {
  const { s, write } = fakeStore();
  const A = R(61, 0), B = R(60, 10);
  assert.equal(await syncWeekMemo(A, write), "written");
  s.plan.push("skipped", "skipped"); // writeWeekMemo가 다시 읽어 더 새 허브 값을 보존함
  assert.equal(await syncWeekMemo(B, write), "skipped");
  let st = weekMemoSyncStateForTest();
  assert.equal(st.values[keyOf(B)].done, false);
  assert.equal(st.values[keyOf(B)].attempts, 0, "시도 횟수에 세지 않음");
  assert.deepEqual(st.last, { pct: 61, checkedAt: A.checkedAt, ok: true }, "실제 쓰기 기록 그대로");
  assert.equal(await syncWeekMemo(B, write), "skipped");
  st = weekMemoSyncStateForTest();
  assert.equal(st.values[keyOf(B)].attempts, 0);
  assert.equal(s.memo, weekMemo(A));
});

// ---------------------------------------------------------------- writeWeekMemo(실제 GitHub 쓰기) + 가짜 허브

const LABEL_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type HubMode = { get?: "ok" | 500 | "hang" | "nodesc" | "badtype" | "badjson"; post?: "ok" | 500; hangPatches?: number; patch?: "ok" | 500 };
/**
 * 허브 메모 라벨 하나만 흉내 낸다. memo: undefined = 라벨 없음(404), null = 설명 없음. hang은 signal 중단을 보고 멈춘다.
 * getGate·patchGate 가 있으면 그 GET·PATCH 는 풀릴 때까지 기다린다. patch: 500 이면 PATCH 가 500(전송 뒤 실패).
 */
function fakeHub(memo: string | null | undefined, mode: HubMode = {}) {
  const h = { memo, mode, calls: [] as { method: string; path: string }[], aborted: 0, getGate: null as Deferred<void> | null, patchGate: null as Deferred<void> | null };
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const hang = (init?: RequestInit) => new Promise<Response>((_, rej) => {
    init?.signal?.addEventListener("abort", () => { h.aborted++; rej(new DOMException("aborted", "AbortError")); });
  });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    h.calls.push({ method, path: u.pathname });
    if (u.pathname === LABEL_PATH && method === "GET") {
      if (h.getGate) await h.getGate.promise;
      const m = h.mode.get ?? "ok";
      if (m === "hang") return hang(init);
      if (m === 500) return json(500, {});
      if (m === "nodesc") return json(200, { name: WEEKLY_MEMO_LABEL });
      if (m === "badtype") return json(200, { name: WEEKLY_MEMO_LABEL, description: 123 });
      if (m === "badjson") return new Response("{not json", { status: 200, headers: { "content-type": "application/json" } });
      return h.memo === undefined ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.memo });
    }
    if (u.pathname === LABEL_PATH && method === "PATCH") {
      if ((h.mode.hangPatches ?? 0) > 0) { h.mode.hangPatches!--; return hang(init); }
      const p500 = h.mode.patch === 500; // 요청을 받은 순간의 설정으로 응답
      if (h.patchGate) await h.patchGate.promise;
      if (p500) return json(500, {});
      if (h.memo === undefined) return json(404, { message: "Not Found" });
      h.memo = JSON.parse(String(init!.body)).description;
      return json(200, {});
    }
    if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") {
      if (h.mode.post === 500) return json(500, {});
      h.memo = JSON.parse(String(init!.body)).description;
      return json(201, {});
    }
    return json(404, {});
  }) as typeof fetch;
  const writes = () => h.calls.filter((c) => c.method !== "GET").length;
  const count = (method: string) => h.calls.filter((c) => c.method === method).length;
  return { h, f, writes, count };
}

test("writeWeekMemo: 쓰기 토큰 없음 → 호출 0회 failed", async () => {
  const g = fakeHub(undefined);
  assert.equal(await writeWeekMemo(R(60, 0), {}, g.f), "failed");
  assert.equal(await writeWeekMemo(R(60, 0), { GITHUB_READ_TOKEN: "ghp_read_only" }, g.f), "failed", "읽기 토큰으로는 쓰지 않음");
  assert.equal(g.h.calls.length, 0);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed", async () => {
  const g = fakeHub(undefined, { post: 500 });
  assert.equal(await writeWeekMemo(R(60, 0), ENV_W, g.f), "failed");
  assert.deepEqual(g.h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(g.h.memo, undefined);
});

test("writeWeekMemo: 허브 재조회 500·응답 없음(시간 초과)이면 쓰기 0회 failed", async () => {
  const C = weekMemo(R(80, 20));
  for (const get of [500, "hang"] as const) {
    const g = fakeHub(C, { get });
    const t = Date.now();
    assert.equal(await writeWeekMemo(R(60, 10), ENV_W, g.f, { timeoutMs: 30 }), "failed", String(get));
    assert.equal(g.writes(), 0, "확인 못 하면 쓰지 않음");
    assert.equal(g.h.memo, C, "더 새 허브 값 그대로");
    if (get === "hang") {
      assert.equal(g.h.aborted, 1, "응답 없는 조회를 signal로 중단");
      assert.ok(Date.now() - t < 5000);
    }
  }
});

test("writeWeekMemo: 200이지만 description 없음·타입 틀림·JSON 예외·잘못된 메모면 쓰기 0회 failed", async () => {
  for (const get of ["nodesc", "badtype", "badjson"] as const) {
    const g = fakeHub("x", { get });
    assert.equal(await writeWeekMemo(R(60, 10), ENV_W, g.f), "failed", get);
    assert.equal(g.writes(), 0, get);
  }
  for (const bad of ["7일 6", "7일 63% · 초기화 2026-12-24T15:00:00.000Z", "garbage"]) {
    const g = fakeHub(bad);
    assert.equal(await writeWeekMemo(R(60, 10), ENV_W, g.f), "failed", bad);
    assert.equal(g.writes(), 0, bad);
    assert.equal(g.h.memo, bad);
  }
});

test("writeWeekMemo: 404·빈 설명·null 설명이면 쓰기 1회, 정상 형식의 지난 메모는 덮어쓰기 1회", async () => {
  const r = R(60, 10);
  const none = fakeHub(undefined);
  assert.equal(await writeWeekMemo(r, ENV_W, none.f), "written");
  assert.equal(none.count("POST"), 1, "404 → 라벨 생성 1회");
  assert.equal(none.h.memo, weekMemo(r));
  for (const empty of ["", null]) {
    const g = fakeHub(empty);
    assert.equal(await writeWeekMemo(r, ENV_W, g.f), "written", JSON.stringify(empty));
    assert.equal(g.count("PATCH"), 1);
    assert.equal(g.count("POST"), 0);
    assert.equal(g.h.memo, weekMemo(r));
  }
  const expired = weekMemo({ pct: 99, resetsAt: new Date(Date.now() - DAY).toISOString(), checkedAt: new Date(Date.now() - 2 * DAY).toISOString() });
  const old = fakeHub(expired);
  assert.equal(await writeWeekMemo(r, ENV_W, old.f), "written");
  assert.equal(old.count("PATCH"), 1);
  assert.equal(old.h.memo, weekMemo(r));
  const older = fakeHub(weekMemo(R(70, 0))); // 같은 주, 더 오래된 다른 값
  assert.equal(await writeWeekMemo(r, ENV_W, older.f), "written");
  assert.equal(older.h.memo, weekMemo(r));
});

test("writeWeekMemo: 같은 확인 시각·다른 값의 허브 메모는 보존, 더 새 같은 값도 보존", async () => {
  const r = R(60, 10);
  const sameTime = weekMemo(R(61, 10));
  const g = fakeHub(sameTime);
  assert.equal(await writeWeekMemo(r, ENV_W, g.f), "skipped");
  assert.equal(g.writes(), 0);
  assert.equal(g.h.memo, sameTime);
  const newerSame = weekMemo(R(60, 20)); // 엔진이 쓴 같은 값·더 새 시각
  const n = fakeHub(newerSame);
  assert.equal(await writeWeekMemo(r, ENV_W, n.f), "skipped");
  assert.equal(n.writes(), 0, "PATCH·POST 0회");
  assert.equal(n.h.memo, newerSame, "C 문자열 그대로");
  // isCurrent가 false면(재조회 사이 더 새 값 등록) 쓰지 않음
  const c = fakeHub(undefined);
  assert.equal(await writeWeekMemo(r, ENV_W, c.f, { isCurrent: () => false }), "skipped");
  assert.equal(c.writes(), 0);
});

test("시간 초과: 응답 없는 PATCH는 제한 시간 뒤 중단되어 failed, 대기 중이던 다음 쓰기와 POST는 진행", async () => {
  const g = fakeHub(undefined, { hangPatches: 1 });
  const w = (x: WeekReading, ctx: { isCurrent: () => boolean }) => writeWeekMemo(x, ENV_W, g.f, { isCurrent: ctx.isCurrent, timeoutMs: 30 });
  const A = R(61, 0), B = R(60, 10);
  const pA = syncWeekMemo(A, w);
  await tick(2);
  const pB = syncWeekMemo(B, w);
  assert.deepEqual([await pA, await pB], ["failed", "written"]);
  assert.equal(g.h.aborted, 1, "응답 없는 PATCH를 signal로 중단");
  assert.deepEqual(g.h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  assert.equal(g.h.memo, weekMemo(B));
});

test("대기 중 엔진 갱신: 줄에서 기다리는 동안 엔진이 더 새 값을 쓰면 덮지 않고(skipped) 같은 값 재요청도 쓰기 0회", async () => {
  const g = fakeHub(undefined);
  const w = (x: WeekReading, ctx: { isCurrent: () => boolean }) => writeWeekMemo(x, ENV_W, g.f, { isCurrent: ctx.isCurrent });
  const gate = deferred<void>();
  g.h.getGate = gate;
  const A = R(61, 0), B = R(60, 10);
  const pA = syncWeekMemo(A, w);
  await tick(2);
  const pB = syncWeekMemo(B, w); // A 뒤에서 대기
  const C = weekMemo(R(80, 20));
  g.h.memo = C; // 그사이 엔진이 더 새 값을 기록
  g.h.getGate = null;
  gate.resolve();
  assert.deepEqual([await pA, await pB], ["stale", "skipped"]);
  assert.equal(g.writes(), 0, "PATCH·POST 0회");
  assert.equal(g.h.memo, C);
  let st = weekMemoSyncStateForTest();
  assert.equal(st.values[keyOf(B)].done, false);
  assert.equal(st.values[keyOf(B)].attempts, 0);
  assert.equal(st.last, null, "실제 쓰기 기록 없음");
  assert.equal(await syncWeekMemo(B, w), "skipped", "같은 값을 다시 요청해도 보존");
  assert.equal(g.writes(), 0);
  st = weekMemoSyncStateForTest();
  assert.equal(st.values[keyOf(B)].attempts, 0);
});

test("A 재조회 지연 중 B(same) 등록 → A는 쓰지 않고 최종 메모 보존", async () => {
  const M = weekMemo(R(60, -30)); // 허브 메모 60%(B와 같은 값)
  const g = fakeHub(M);
  const w = (x: WeekReading, ctx: { isCurrent: () => boolean }) => writeWeekMemo(x, ENV_W, g.f, { isCurrent: ctx.isCurrent });
  const gate = deferred<void>();
  g.h.getGate = gate;
  const A = R(61, 0), B = R(60, 10);
  const pA = syncWeekMemo(A, w);
  await tick(2);
  assert.equal(g.count("GET"), 1, "A의 재조회가 진행 중");
  const pB = syncWeekMemo(B, w, { skip: "same" });
  g.h.getGate = null;
  gate.resolve();
  const outs: WeekMemoSyncOutcome[] = [await pA, await pB];
  assert.deepEqual(outs, ["stale", "skipped"]);
  assert.equal(g.writes(), 0, "낡은 A의 PATCH·POST 0회");
  assert.equal(g.h.memo, M, "최종 메모 보존");
});

// ---------------------------------------------------------------- 같은 확인 시각에 값이 교차(수정 1회차, Codex 지적 1·2·3)

test("같은 확인 시각: A 성공 → 다른 값 B 진행 중 → A 재등록이면 reused 없이 B 뒤에 A를 다시 써서 최종 A(두 순서, B 성공·실패)", async () => {
  for (const [A, B] of [[R(60, 0), R(61, 0)], [R(61, 0), R(60, 0)]]) {
    for (const okB of [true, false]) {
      for (const skip of [undefined, "same"] as const) {
        const label = `${A.pct}→${B.pct}→${A.pct} B=${okB} skip=${skip}`;
        resetWeekMemoSyncForTest();
        const { s, write } = fakeStore();
        assert.equal(await syncWeekMemo(A, write), "written", label);
        const dB = deferred<boolean>();
        s.plan.push(dB);
        const pB = syncWeekMemo(B, write);
        await tick();
        assert.deepEqual(s.calls, [A, B], `${label}: B 실행 중`);
        const a2 = track(syncWeekMemo(A, write, skip ? { skip } : {}));
        await tick();
        assert.equal(a2.settled, false, `${label}: B 진행 중에는 A의 이전 성공을 재사용하지 않고 기다림`);
        dB.resolve(okB);
        assert.equal(await pB, okB ? "written" : "failed", label);
        await awaitWeekMemoIdle();
        await tick();
        assert.equal(a2.value, "written", label);
        assert.deepEqual(s.calls, [A, B, A], `${label}: B 뒤에 A를 다시 씀`);
        assert.equal(s.maxRunning, 1, label);
        assert.equal(s.memo, weekMemo(A), `${label}: 마지막 등록 값 A가 최종`);
        assert.equal(await syncWeekMemo(A, write), "reused", `${label}: 다시 쓴 뒤에는 reused`);
        assert.equal(s.calls.length, 3, label);
      }
    }
  }
});

test("같은 확인 시각: A 성공 → B 예약(시작 전) → A 재등록이면 B는 쓰지 않고 A는 reused, 최종 A", async () => {
  for (const [A, B] of [[R(60, 0), R(61, 0)], [R(61, 0), R(60, 0)]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    assert.equal(await syncWeekMemo(A, write), "written");
    const pB = syncWeekMemo(B, write); // 아직 줄에서 차례를 기다리는 중(시작 전)
    const pA = syncWeekMemo(A, write);
    assert.deepEqual([await pB, await pA], ["stale", "reused"]);
    assert.deepEqual(s.calls, [A], "B는 쓰지 않음");
    assert.equal(s.memo, weekMemo(A));
  }
});

test("같은 확인 시각: A 진행 중 → B 예약 → A 재등록이면 A에 합류하고 B는 쓰지 않음, 최종 A", async () => {
  for (const [A, B] of [[R(60, 0), R(61, 0)], [R(61, 0), R(60, 0)]]) {
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    const dA = deferred<boolean>();
    s.plan.push(dA);
    const pA = syncWeekMemo(A, write);
    await tick();
    const pB = syncWeekMemo(B, write);
    await tick();
    const pA2 = syncWeekMemo(A, write);
    dA.resolve(true);
    assert.deepEqual([await pA, await pB, await pA2], ["written", "stale", "written"]);
    assert.deepEqual(s.calls, [A]);
    assert.equal(s.memo, weekMemo(A));
  }
});

test("writeWeekMemo+syncWeekMemo: 같은 확인 시각 다른 값을 차례로 쓰면 이 프로세스가 쓴 앞 값은 나중 값으로 바뀜(두 순서), A→B→A도 최종 A", async () => {
  for (const [A, B] of [[R(60, 0), R(61, 0)], [R(61, 0), R(60, 0)]]) {
    resetWeekMemoSyncForTest();
    const g = fakeHub(undefined);
    const w = (x: WeekReading, ctx: { isCurrent: () => boolean; isOwn: (h: WeekReading) => boolean }) => writeWeekMemo(x, ENV_W, g.f, ctx);
    assert.equal(await syncWeekMemo(A, w), "written");
    assert.equal(g.h.memo, weekMemo(A));
    assert.equal(await syncWeekMemo(B, w), "written", `${A.pct}→${B.pct}: 이 프로세스가 쓴 같은 시각 값은 외부 메모가 아님`);
    assert.equal(g.h.memo, weekMemo(B));
    assert.equal(await syncWeekMemo(A, w), "written", `${A.pct}→${B.pct}→${A.pct}`);
    assert.equal(g.h.memo, weekMemo(A), "마지막 등록 값이 최종");
    assert.equal(g.count("PATCH"), 3);
    // 진행 중 B 뒤의 A 재등록(지적 1)도 실제 writeWeekMemo로
    resetWeekMemoSyncForTest();
    const h = fakeHub(undefined);
    const wh = (x: WeekReading, ctx: { isCurrent: () => boolean; isOwn: (h: WeekReading) => boolean }) => writeWeekMemo(x, ENV_W, h.f, ctx);
    assert.equal(await syncWeekMemo(A, wh), "written");
    const gate = deferred<void>();
    h.h.getGate = gate;
    const pB = syncWeekMemo(B, wh);
    await tick();
    const pA = syncWeekMemo(A, wh);
    await tick();
    h.h.getGate = null;
    gate.resolve();
    // B의 재조회 중에 A가 다시 채택됐으니 B는 PATCH 직전 검사로 쓰지 않고, A는 이전 성공을 재사용하지 않고 다시 맞춘다.
    assert.deepEqual([await pB, await pA], ["stale", "written"]);
    assert.equal(h.h.memo, weekMemo(A), "최종 A");
  }
});

test("writeWeekMemo+syncWeekMemo: 외부가 쓴 같은 확인 시각·다른 값은 이 프로세스가 같은 시각 값을 쓴 적이 있어도 보존", async () => {
  const g = fakeHub(undefined);
  const w = (x: WeekReading, ctx: { isCurrent: () => boolean; isOwn: (h: WeekReading) => boolean }) => writeWeekMemo(x, ENV_W, g.f, ctx);
  assert.equal(await syncWeekMemo(R(60, 0), w), "written");
  const ext = weekMemo(R(62, 0)); // 같은 시각, 이 프로세스가 쓴 적 없는 값
  g.h.memo = ext;
  const n = g.writes();
  assert.equal(await syncWeekMemo(R(61, 0), w), "skipped");
  // 61 은 재조회에서 생략돼 허브를 바꾸지 않았으니 60 의 성공 표시는 그대로(수정 2회차) — reused 로 쓰기 없이 끝나 외부 값을 덮지 않음
  assert.equal(await syncWeekMemo(R(60, 0), w), "reused", "앞서 쓴 60도 외부 값을 덮지 않음");
  assert.equal(g.writes(), n, "PATCH·POST 0회");
  assert.equal(g.h.memo, ext);
});

test("writeWeekMemo: 공백만 있는 설명은 확인 불능(쓰기 0회 failed), 진짜 빈 설명·null은 쓰기 1회", async () => {
  const r = R(60, 10);
  for (const ws of [" ", "   ", "\n", "\t", "   ", "\r\n"]) {
    const g = fakeHub(ws);
    assert.equal(await writeWeekMemo(r, ENV_W, g.f), "failed", JSON.stringify(ws));
    assert.equal(g.writes(), 0, JSON.stringify(ws));
    assert.equal(g.h.memo, ws);
  }
  for (const empty of ["", null]) {
    const g = fakeHub(empty);
    assert.equal(await writeWeekMemo(r, ENV_W, g.f), "written", JSON.stringify(empty));
    assert.equal(g.writes(), 1);
    assert.equal(g.h.memo, weekMemo(r));
  }
  // 앞뒤 공백이 붙은 정상 메모는 정상 메모로 읽음
  const padded = `  ${weekMemo(R(61, 10))}\n`;
  const p = fakeHub(padded);
  assert.equal(await writeWeekMemo(r, ENV_W, p.f), "skipped", "같은 시각·다른 외부 값 → 보존");
  assert.equal(p.writes(), 0);
  const paddedOld = fakeHub(`  ${weekMemo(R(70, 0))} `);
  assert.equal(await writeWeekMemo(r, ENV_W, paddedOld.f), "written", "더 오래된 정상 메모 → 덮어씀");
  assert.equal(paddedOld.h.memo, weekMemo(r));
});

// ---------------------------------------------------------------- 전송 전에 끝난 쓰기는 실제 쓰기 기록을 바꾸지 않음(수정 2회차, Codex 지적 1·2)

const PAIRS: [WeekReading, WeekReading][] = [[R(60, 0), R(61, 0)], [R(61, 0), R(60, 0)]];
type Ctx = Parameters<Parameters<typeof syncWeekMemo>[1]>[1];

test("수정 2회차: 외부 같은 시각 메모 A → A 쓰기가 전송 전 실패(500·시간 초과·잘못된 응답·토큰 없음) → 같은 시각 B는 쓰기 0회 skipped, 외부 A 보존(두 순서)", async () => {
  for (const [A, B] of PAIRS) {
    for (const fail of [500, "hang", "badtype", "badjson", "nodesc", "token"] as const) {
      const label = `${A.pct}→${B.pct} ${fail}`;
      resetWeekMemoSyncForTest();
      const ext = weekMemo(A); // 엔진·다른 서버가 이미 쓴 같은 시각 메모
      const g = fakeHub(ext, fail === "token" ? {} : { get: fail });
      let env: Record<string, string> = fail === "token" ? {} : ENV_W;
      const w = (x: WeekReading, ctx: Ctx) => writeWeekMemo(x, env, g.f, { ...ctx, timeoutMs: 30 });
      assert.equal(await syncWeekMemo(A, w), "failed", label);
      assert.equal(g.writes(), 0, `${label}: PATCH 를 보내지 않음`);
      assert.equal(isOwnWeekMemo(A), false, `${label}: 전송하지 않은 값은 자기 쓰기가 아님`);
      let st = weekMemoSyncStateForTest();
      assert.equal(st.values[keyOf(A)].attempts, 1, `${label}: 실패 횟수는 반영`);
      assert.equal(st.values[keyOf(A)].done, false, label);
      assert.equal(st.last, null, `${label}: 실제 쓰기 기록 없음`);
      g.h.mode.get = "ok";
      env = ENV_W;
      assert.equal(await syncWeekMemo(B, w), "skipped", `${label}: 외부 메모 A 를 자기 앞 값으로 오인하지 않음`);
      assert.equal(g.writes(), 0, `${label}: PATCH·POST 0회`);
      assert.equal(g.h.memo, ext, `${label}: 외부 메모 문자열 그대로`);
      st = weekMemoSyncStateForTest();
      assert.deepEqual(st.values[keyOf(B)], { attempts: 0, done: false }, label);
      assert.equal(st.values[keyOf(A)].attempts, 1, label);
      assert.equal(st.last, null, label);
    }
    // 같은 경우를 가짜 write 로(동기화 모듈만): 전송 전 실패("presend")는 자기 쓰기·마지막 실제 기록을 남기지 않음
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    s.plan.push("presend");
    assert.equal(await syncWeekMemo(A, write), "failed");
    assert.equal(isOwnWeekMemo(A), false);
    assert.equal(weekMemoSyncStateForTest().last, null);
    assert.equal(await syncWeekMemo(A, write), "written", "전송 전 실패도 다음 요청에서 다시 시도");
    assert.equal(isOwnWeekMemo(A), true, "실제로 보낸 뒤에는 자기 쓰기");
  }
});

test("수정 2회차: A 성공 → 더 새 허브 메모 → 같은 시각 B가 재조회에서 생략되면 A의 성공 표시·횟수·마지막 실제 기록 그대로(두 순서)", async () => {
  for (const [A, B] of PAIRS) {
    for (const kind of ["engine-newer", "external-same-time"] as const) {
      const label = `${A.pct}→${B.pct} ${kind}`;
      resetWeekMemoSyncForTest();
      const g = fakeHub(undefined);
      const w = (x: WeekReading, ctx: Ctx) => writeWeekMemo(x, ENV_W, g.f, ctx);
      assert.equal(await syncWeekMemo(A, w), "written", label);
      const C = kind === "engine-newer" ? weekMemo(R(80, 20)) : weekMemo(R(62, 0));
      g.h.memo = C;
      const before = weekMemoSyncStateForTest();
      assert.deepEqual(before.values[keyOf(A)], { attempts: 1, done: true }, label);
      const n = g.writes();
      assert.equal(await syncWeekMemo(B, w), "skipped", label);
      assert.equal(g.writes(), n, `${label}: PATCH·POST 0회`);
      const after = weekMemoSyncStateForTest();
      assert.deepEqual(after.values[keyOf(A)], { attempts: 1, done: true }, `${label}: A 의 성공 표시·횟수 그대로`);
      assert.deepEqual(after.values[keyOf(B)], { attempts: 0, done: false }, `${label}: B 횟수 0`);
      assert.deepEqual(after.last, before.last, `${label}: 마지막 실제 기록(A) 그대로`);
      assert.equal(isOwnWeekMemo(A), true, label);
      assert.equal(isOwnWeekMemo(B), false, `${label}: 생략한 B 는 자기 쓰기가 아님`);
      assert.equal(await syncWeekMemo(A, w), "reused", `${label}: A 는 그대로 reused`);
      assert.equal(g.writes(), n, label);
      assert.equal(g.h.memo, C, `${label}: 더 새 허브 메모 그대로`);
    }
    // 동기화 모듈만(가짜 write 가 "skipped")
    resetWeekMemoSyncForTest();
    const { s, write } = fakeStore();
    assert.equal(await syncWeekMemo(A, write), "written");
    s.plan.push("skipped");
    assert.equal(await syncWeekMemo(B, write), "skipped");
    assert.deepEqual(weekMemoSyncStateForTest().values[keyOf(A)], { attempts: 1, done: true });
    assert.equal(await syncWeekMemo(A, write), "reused");
    assert.equal(s.calls.length, 2);
  }
});

test("수정 2회차: B 재조회 중과 B 전송 중 A 재등록을 구분 — 재조회 중에는 A의 성공 표시 유지, 전송 중에는 재사용 없이 B 뒤에 A를 다시 씀(두 순서, B 성공·실패)", async () => {
  for (const [A, B] of PAIRS) {
    // (1) B 재조회 중: 아직 허브를 바꾸지 않았으니 A 의 성공 표시를 지우지 않는다. A 가 다시 채택되면 B 는 PATCH 직전 검사로 쓰지 않는다.
    resetWeekMemoSyncForTest();
    const g = fakeHub(undefined);
    const w = (x: WeekReading, ctx: Ctx) => writeWeekMemo(x, ENV_W, g.f, ctx);
    assert.equal(await syncWeekMemo(A, w), "written");
    const gate = deferred<void>();
    g.h.getGate = gate;
    const pB = syncWeekMemo(B, w);
    await tick();
    assert.equal(weekMemoSyncStateForTest().values[keyOf(A)].done, true, `${A.pct}→${B.pct}: B 재조회 중에는 A 의 done 유지`);
    assert.equal(isOwnWeekMemo(B), false, "B 는 아직 보내지 않음");
    const pA = syncWeekMemo(A, w);
    await tick();
    g.h.getGate = null;
    gate.resolve();
    assert.deepEqual([await pB, await pA], ["stale", "written"]);
    assert.equal(isOwnWeekMemo(B), false, "B 는 끝내 보내지 않음");
    assert.equal(g.h.memo, weekMemo(A));
    // (2) B 전송 중: PATCH 가 나갔으니 A 의 이전 성공은 '메모 = A' 를 뜻하지 않는다 → 기다렸다가 B 뒤에 A 를 다시 쓴다.
    for (const okB of [true, false]) {
      const label = `${A.pct}→${B.pct}→${A.pct} B전송=${okB}`;
      resetWeekMemoSyncForTest();
      const h = fakeHub(undefined);
      const wh = (x: WeekReading, ctx: Ctx) => writeWeekMemo(x, ENV_W, h.f, ctx);
      assert.equal(await syncWeekMemo(A, wh), "written", label);
      const pg = deferred<void>();
      h.h.patchGate = pg;
      if (!okB) h.h.mode.patch = 500;
      const pB2 = syncWeekMemo(B, wh);
      await tick();
      assert.equal(h.count("PATCH"), 2, `${label}: B 의 PATCH 가 나감`);
      h.h.mode.patch = "ok";
      assert.equal(isOwnWeekMemo(B), true, `${label}: 보낸 B 는 자기 쓰기`);
      assert.equal(weekMemoSyncStateForTest().values[keyOf(A)].done, false, `${label}: 전송이 시작되면 A 의 done 을 지움`);
      const a2 = track(syncWeekMemo(A, wh));
      await tick();
      assert.equal(a2.settled, false, `${label}: B 전송 중에는 A 를 재사용하지 않고 기다림`);
      h.h.patchGate = null;
      pg.resolve();
      assert.equal(await pB2, okB ? "written" : "failed", label);
      await awaitWeekMemoIdle();
      await tick();
      assert.equal(a2.value, "written", label);
      assert.equal(h.count("PATCH"), 3, `${label}: B 뒤에 A 를 다시 씀`);
      assert.equal(h.h.memo, weekMemo(A), `${label}: 최종 A`);
    }
  }
});

test("수정 2회차: 전송 뒤 실패(PATCH 500)는 반영됐을 수 있어 자기 쓰기로 남고 다른 값 성공 재사용도 막음(두 순서)", async () => {
  for (const [A, B] of PAIRS) {
    const label = `${A.pct}→${B.pct}`;
    resetWeekMemoSyncForTest();
    const g = fakeHub(undefined);
    const w = (x: WeekReading, ctx: Ctx) => writeWeekMemo(x, ENV_W, g.f, ctx);
    assert.equal(await syncWeekMemo(A, w), "written", label);
    g.h.mode.patch = 500;
    assert.equal(await syncWeekMemo(B, w), "failed", label);
    g.h.mode.patch = "ok";
    assert.equal(isOwnWeekMemo(B), true, `${label}: 보낸 뒤 실패한 B 는 자기 쓰기로 남음`);
    const st = weekMemoSyncStateForTest();
    assert.deepEqual(st.last, { pct: B.pct, checkedAt: B.checkedAt, ok: false }, `${label}: 마지막 실제 기록 = 실패한 B`);
    assert.equal(st.values[keyOf(A)].done, false, label);
    assert.equal(await syncWeekMemo(A, w), "written", `${label}: A 를 재사용하지 않고 다시 씀`);
    assert.equal(g.h.memo, weekMemo(A));
  }
});
