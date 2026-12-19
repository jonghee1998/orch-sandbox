// 2.104.6 재발 방지: 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
// ① 쓰기가 실패하면 같은 값(같은 확인 시각·같은 값)은 첫 시도 포함 최대 3번까지 다음 요청 때 다시 쓴다
// ② 쓰기는 이 서버 안에서 한 줄로 순서대로 — 오래된 값이 새 값보다 늦게 끝나 덮어쓰지 않는다
// ③ 쓰기 직전에 허브를 다시 읽어 엔진이 쓴 더 새 값은 덮지 않고, 확인할 수 없으면 쓰지 않는다(실패)
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncSnapshotForTest, type WeekMemoSyncOutcome } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

beforeEach(() => resetWeekMemoSyncForTest());

const T = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
/** 확인 시각 T+min분, 값 pct% */
const rd = (pct: number, min: number): WeekReading => ({ pct, resetsAt: RESET, checkedAt: new Date(T + min * 60_000).toISOString() });
const tick = () => new Promise<void>((r) => setImmediate(r));
const micro = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
function deferred<V>() {
  let resolve!: (v: V) => void;
  const promise = new Promise<V>((r) => { resolve = r; });
  return { promise, resolve };
}
function track<V>(p: Promise<V>) {
  const t: { done: boolean; value?: V } = { done: false };
  p.then((v) => { t.done = true; t.value = v; });
  return t;
}
async function until(cond: () => boolean, what: string) {
  for (let i = 0; i < 500; i++) { if (cond()) return; await tick(); }
  throw new Error(`기다림 시간 초과: ${what}`);
}

// ---------------------------------------------------------------- 가짜 write(허브 바깥 요청만 흉내)

type Step = boolean | "throw" | { promise: Promise<boolean> };
/** plan 순서대로 결과를 내는 가짜 write. stored = 마지막으로 성공한 값(가짜 저장소). */
function fakeWrite(plan: Step[] = []) {
  const s = { calls: [] as WeekReading[], stored: null as WeekReading | null, running: 0, maxRunning: 0, plan };
  const write = async (r: WeekReading): Promise<boolean> => {
    s.calls.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      const step = s.plan.length ? s.plan.shift()! : true;
      if (step === "throw") throw new Error("boom");
      const ok = typeof step === "boolean" ? step : await step.promise;
      if (ok) s.stored = r;
      return ok;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

test("실패 뒤 같은 값 재시도, 성공 뒤 reused", async () => {
  const { s, write } = fakeWrite([false, true]);
  const A = rd(61, 0);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.calls.length, 2, "실패 뒤 두 번째 호출");
  assert.equal(await syncWeekMemo(A, write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 호출 0회");
  assert.deepEqual(s.stored, A);
});

test("같은 값 3회 실패 뒤 4번째는 write 0회 failed", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const { s, write } = fakeWrite([false, false, false, true]);
  const A = rd(61, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.calls.length, 3, "3번째(마지막 허용)까지는 write");
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(s.calls.length, 3, "4번째는 write 0회");
  assert.equal(weekMemoSyncSnapshotForTest(A).attempts, 3);
});

test("write throw는 failed이고 다음 호출에서 재시도", async () => {
  const { s, write } = fakeWrite(["throw", true]);
  const A = rd(61, 0);
  assert.equal(await syncWeekMemo(A, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(s.calls.length, 2);
});

test("더 새 checkedAt이면 시도 횟수 새로 시작", async () => {
  const { s, write } = fakeWrite([false, false, false, true]);
  for (let i = 0; i < 3; i++) await syncWeekMemo(rd(61, 0), write);
  assert.equal(await syncWeekMemo(rd(61, 0), write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(rd(61, 1), write), "written", "더 새 확인 시각은 다시 3회");
  assert.equal(s.calls.length, 4);
  assert.equal(weekMemoSyncSnapshotForTest(rd(61, 1)).attempts, 1);
});

test("checkedAt을 못 읽으면 등록 없이 write 0회 failed", async () => {
  const { s, write } = fakeWrite();
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "not-a-date" }, write), "failed");
  assert.equal(await syncWeekMemo({ pct: 61, resetsAt: RESET, checkedAt: "+999999-01-01T00:00:00.000Z" }, write), "failed", "아주 큰 날짜도 거부");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(rd(61, 0), write), "written", "무효 값이 등록되지 않아 정상 값이 낡은 값으로 몰리지 않음");
});

test("동시 두 호출(같은 값)은 write 1회, 둘 다 written", async () => {
  const { s, write } = fakeWrite();
  const A = rd(61, 0);
  assert.deepEqual(await Promise.all([syncWeekMemo(A, write), syncWeekMemo(A, write)]), ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("순서 보장: 지연된 낡은 A 뒤 새 B는 A→B 순서로 한 번에 하나씩", async () => {
  const dA = deferred<boolean>();
  const { s, write } = fakeWrite([dA, true]);
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, write);
  await tick();
  const pB = syncWeekMemo(B, write);
  await tick();
  assert.equal(s.calls.length, 1, "B는 A가 끝날 때까지 시작하지 않음");
  dA.resolve(true);
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B], "호출 순서 A→B");
  assert.deepEqual(s.stored, B, "마지막 기록 = 새 값 B");
  assert.equal(s.maxRunning, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 뒤 A는 write 0회 stale", async () => {
  const { s, write } = fakeWrite();
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(B, write), "written");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.stored, B);
});

test("chain 대기 중인 A는 더 새 B가 오면 write 없이 stale", async () => {
  // (1) 앞 쓰기 X 뒤에서 기다리던 A
  const dX = deferred<boolean>();
  const { s, write } = fakeWrite([dX, true]);
  const X = rd(62, -1), A = rd(61, 0), B = rd(60, 1);
  const pX = syncWeekMemo(X, write);
  await tick();
  const pA = syncWeekMemo(A, write);
  const pB = syncWeekMemo(B, write);
  dX.resolve(true);
  assert.deepEqual(await Promise.all([pX, pA, pB]), ["written", "stale", "written"]);
  assert.deepEqual(s.calls, [X, B], "A는 write 호출 없음");
  // (2) 앞 쓰기 없이 같은 박자에 A·B
  resetWeekMemoSyncForTest();
  const w2 = fakeWrite();
  const [a2, b2] = await Promise.all([syncWeekMemo(A, w2.write), syncWeekMemo(B, w2.write)]);
  assert.equal(a2, "stale");
  assert.equal(b2, "written");
  assert.deepEqual(w2.s.calls, [B]);
});

test("B 3회 실패 뒤 낡은 A는 stale이고 B 횟수 그대로", async () => {
  const { s, write } = fakeWrite([false, false, false]);
  const A = rd(61, 0), B = rd(60, 1);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, write), "failed");
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 3);
  assert.equal(weekMemoSyncSnapshotForTest(B).attempts, 3, "B 시도 횟수 그대로");
  assert.equal(await syncWeekMemo(B, write), "failed", "B는 여전히 상한");
  assert.equal(s.calls.length, 3);
});

test("stale도 지연된 새 값 쓰기(성공·실패)가 끝난 뒤 settle", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dB = deferred<boolean>();
    const { s, write } = fakeWrite([dB]);
    const A = rd(61, 0), B = rd(60, 1);
    const pB = syncWeekMemo(B, write);
    await tick();
    const tA = track(syncWeekMemo(A, write));
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(tA.done, false, `B(${ok}) 쓰기가 풀리기 전에는 A가 settle하지 않음`);
    dB.resolve(ok);
    assert.equal(await pB, ok ? "written" : "failed");
    await until(() => tA.done, "A settle");
    assert.equal(tA.value, "stale");
    assert.deepEqual(s.calls, [B], "A는 write 0회");
  }
});

test("awaitWeekMemoIdle: 지연 중엔 기다리고 성공·실패 뒤 settle, 쓰기 없으면 즉시", async () => {
  const idle0 = track(awaitWeekMemoIdle());
  await micro(3);
  assert.equal(idle0.done, true, "쓰기가 없으면 바로 끝남");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    const { s, write } = fakeWrite([d]);
    const p = syncWeekMemo(rd(61, 0), write);
    await tick();
    const idle = track(awaitWeekMemoIdle());
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(idle.done, false, "쓰기가 지연된 동안 settle 안 함");
    d.resolve(ok);
    await p;
    await until(() => idle.done, "idle settle");
    assert.equal(s.calls.length, 1, "기다리기만 하고 쓰기를 새로 시작하지 않음");
  }
});

test("skip=same (i): 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  // 허브 메모가 이미 60%라고 가정
  const { s, write } = fakeWrite();
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "skipped");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(A, write), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(weekMemoSyncSnapshotForTest(B).done, false, "생략은 done이 아님");
  assert.equal(await syncWeekMemo(B, write), "written", "reused가 아니라 실제 write");
  assert.equal(s.calls.length, 1);
});

test("skip=same (ii): A 쓰기 진행 중 B same은 write되어 A→B", async () => {
  const dA = deferred<boolean>();
  const { s, write } = fakeWrite([dA, true]);
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, write);
  await tick();
  const pB = syncWeekMemo(B, write, { skip: "same" });
  dA.resolve(true); // A가 나중에 성공해도 B는 부른 때의 판단(진행 중 → 써야 함)대로
  assert.deepEqual(await Promise.all([pA, pB]), ["written", "written"]);
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B);
});

test("skip=same (iii): A 성공 뒤 값 다른 B same은 write", async () => {
  const { s, write } = fakeWrite();
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B);
});

test("skip=same (iv): 복구 쓰기 실패 뒤 같은 B same은 다시 write, 진행 중이면 합류", async () => {
  const { s, write } = fakeWrite([true, false, true]);
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, write), "written");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(B, write, { skip: "same" }), "written", "lastOk=false → 생략하지 않고 다시 write");
  assert.deepEqual(s.calls, [A, B, B]);
  assert.deepEqual(s.stored, B);
  // 같은 B의 앞선 쓰기가 진행 중(lastOk=null)이면 합류
  resetWeekMemoSyncForTest();
  const d = deferred<boolean>();
  const w2 = fakeWrite([d]);
  const p1 = syncWeekMemo(B, w2.write);
  await tick();
  const p2 = syncWeekMemo(B, w2.write, { skip: "same" });
  await tick();
  d.resolve(true);
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"], "생략이 아니라 진행 중 쓰기에 합류");
  assert.equal(w2.s.calls.length, 1);
});

test("skip=newer (v): lastIssued 유무·결과와 상관없이 write 0회 skipped", async () => {
  const A = rd(60, 0), B = rd(61, 1), C = rd(80, 5);
  // lastIssued 없음
  const w0 = fakeWrite();
  assert.equal(await syncWeekMemo(B, w0.write, { skip: "newer" }), "skipped");
  assert.equal(w0.s.calls.length, 0);
  // lastIssued = A(성공), 엔진이 C를 기록
  resetWeekMemoSyncForTest();
  const { s, write } = fakeWrite();
  assert.equal(await syncWeekMemo(A, write), "written");
  s.stored = C;
  assert.equal(await syncWeekMemo(B, write, { skip: "newer" }), "skipped");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.stored, C, "엔진 값 C 그대로");
  // lastIssued = A(실패)
  resetWeekMemoSyncForTest();
  const w1 = fakeWrite([false]);
  assert.equal(await syncWeekMemo(A, w1.write), "failed");
  assert.equal(await syncWeekMemo(B, w1.write, { skip: "newer" }), "skipped");
  assert.equal(w1.s.calls.length, 1);
  // lastIssued = A(진행 중)
  resetWeekMemoSyncForTest();
  const d = deferred<boolean>();
  const w2 = fakeWrite([d]);
  const pA = syncWeekMemo(A, w2.write);
  await tick();
  const tB = track(syncWeekMemo(B, w2.write, { skip: "newer" }));
  await tick();
  assert.equal(tB.done, false, "진행 중 쓰기를 기다림");
  d.resolve(true);
  await pA;
  await until(() => tB.done, "B settle");
  assert.equal(tB.value, "skipped");
  assert.equal(w2.s.calls.length, 1);
});

test("같은 checkedAt에서 값별 시도 횟수: A 3회 실패→B→A는 더 시도 안 함(역순도)", async () => {
  for (const [x, y] of [[61, 60], [60, 61]]) {
    resetWeekMemoSyncForTest();
    const X = rd(x, 0), Y = rd(y, 0);
    const { s, write } = fakeWrite([false, false, false, true, true]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, write), "failed");
    assert.equal(await syncWeekMemo(Y, write), "written", "다른 값은 자기 횟수로 시도");
    assert.equal(await syncWeekMemo(X, write), "failed", "번갈아도 X는 3회 상한 유지");
    assert.equal(s.calls.length, 4);
    assert.equal(weekMemoSyncSnapshotForTest(X).attempts, 3);
    assert.equal(weekMemoSyncSnapshotForTest(Y).attempts, 1);
    assert.equal(await syncWeekMemo(rd(x, 1), write), "written", "더 새 checkedAt에서는 횟수 초기화");
    assert.equal(s.calls.length, 5);
  }
});

test("같은 checkedAt 다른 값: 진행 중·성공 후·실패 후 × 두 순서, 나중 값 채택·합류 안 함", async () => {
  for (const [first, second] of [[rd(61, 0), rd(60, 0)], [rd(60, 0), rd(61, 0)]]) {
    // 진행 중
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    const w1 = fakeWrite([d, true]);
    const p1 = syncWeekMemo(first, w1.write);
    await tick();
    const p2 = syncWeekMemo(second, w1.write);
    await tick();
    assert.equal(w1.s.calls.length, 1, "다른 값은 진행 중 Promise에 합류하지 않고 줄을 섬");
    d.resolve(true);
    assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
    assert.deepEqual(w1.s.calls, [first, second]);
    assert.deepEqual(w1.s.stored, second, "나중 값 채택");
    // 성공 후
    resetWeekMemoSyncForTest();
    const w2 = fakeWrite();
    assert.equal(await syncWeekMemo(first, w2.write), "written");
    assert.equal(await syncWeekMemo(second, w2.write), "written", "다른 값을 성공으로 재사용하지 않음");
    assert.deepEqual(w2.s.stored, second);
    assert.equal(w2.s.calls.length, 2);
    // 실패 후
    resetWeekMemoSyncForTest();
    const w3 = fakeWrite([false, true]);
    assert.equal(await syncWeekMemo(first, w3.write), "failed");
    assert.equal(await syncWeekMemo(second, w3.write), "written");
    assert.equal(weekMemoSyncSnapshotForTest(first).attempts, 1, "재시도 횟수는 값별(공유 안 함)");
    assert.equal(weekMemoSyncSnapshotForTest(second).attempts, 1);
    assert.deepEqual(w3.s.stored, second);
  }
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C·횟수", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>();
    const { s, write } = fakeWrite([dA, true]);
    const A = rd(61, 0), B = rd(62, 1), C = rd(63, 2);
    const pA = syncWeekMemo(A, write);
    await tick();
    const pB = syncWeekMemo(B, write);
    const pC = syncWeekMemo(C, write);
    dA.resolve(ok);
    assert.deepEqual(await Promise.all([pA, pB, pC]), [ok ? "written" : "failed", "stale", "written"]);
    assert.deepEqual(s.calls, [A, C], "B는 write 0회");
    assert.deepEqual(s.stored, C);
    const snap = weekMemoSyncSnapshotForTest(C);
    assert.equal(snap.attempts, 1, "C 시도 1회");
    assert.deepEqual(snap.lastWrite, { reading: C, ok: true }, "A의 결과가 C의 기록으로 남지 않음");
    assert.equal(await syncWeekMemo(B, write), "stale", "취소된 B를 다시 넣어도 낡은 값");
    assert.equal(s.calls.length, 2);
  }
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 허브(바깥 요청만 흉내)

const ENVW = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type HubCall = { method: string; path: string; body?: string };
function abortable<V>(p: Promise<V>, signal?: AbortSignal | null): Promise<V> {
  return new Promise<V>((res, rej) => {
    if (signal?.aborted) return rej(new Error("aborted"));
    signal?.addEventListener("abort", () => rej(new Error("aborted")), { once: true });
    p.then(res, rej);
  });
}
function fakeHub(initial: string | null = null) {
  const h = {
    memo: initial as string | null,
    calls: [] as HubCall[],
    written: [] as string[],
    aborted: 0,
    failPatch: 0,
    failPost: 0,
    /** 재조회 응답을 바꿈(없으면 memo 그대로) */
    readResponse: null as null | (() => Response),
    /** 요청을 붙잡아 둠(Promise를 돌려주면 그동안 응답하지 않음, signal로 중단되면 멈춤) */
    hold: null as null | ((c: HubCall) => Promise<void> | void),
    /** 성공한 쓰기 바로 뒤(엔진 흉내) */
    onWrite: null as null | (() => void),
  };
  const json = (status: number, j: unknown = {}) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const c: HubCall = { method, path: u.pathname, body: init?.body ? String(init.body) : undefined };
    h.calls.push(c);
    const signal = init?.signal;
    signal?.addEventListener("abort", () => { h.aborted++; }, { once: true });
    const held = h.hold?.(c);
    if (held) await abortable(held, signal);
    const wrote = (d: string) => { h.memo = d; h.written.push(d); const w = h.onWrite; h.onWrite = null; w?.(); };
    if (u.pathname === MEMO_PATH) {
      if (method === "GET") {
        if (h.readResponse) return h.readResponse();
        return h.memo == null ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.memo });
      }
      if (method === "PATCH") {
        if (h.failPatch > 0) { h.failPatch--; return json(500); }
        if (h.memo == null) return json(404, { message: "Not Found" });
        wrote(JSON.parse(String(init!.body)).description);
        return json(200);
      }
    }
    if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") {
      if (h.failPost > 0) { h.failPost--; return json(500); }
      wrote(JSON.parse(String(init!.body)).description);
      return json(201);
    }
    return json(404);
  }) as typeof fetch;
  const writes = () => h.calls.filter((c) => c.method === "PATCH" || c.method === "POST").length;
  return { h, f, writes };
}
const realWrite = (f: typeof fetch, opts: { timeoutMs?: number; env?: Record<string, string | undefined> } = {}) =>
  (x: WeekReading, ctx: { claim: () => boolean }) => writeWeekMemo(x, opts.env ?? ENVW, f, { claim: ctx.claim, timeoutMs: opts.timeoutMs });

test("writeWeekMemo: 쓰기 토큰 없음 → 호출 0회 failed", async () => {
  const { h, f } = fakeHub();
  assert.equal(await writeWeekMemo(rd(61, 0), {}, f), "failed");
  assert.equal(await writeWeekMemo(rd(61, 0), { GITHUB_READ_TOKEN: "ghp_read_only" }, f), "failed", "읽기 토큰으로는 쓰지 않음");
  assert.equal(h.calls.length, 0);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed", async () => {
  const { h, f } = fakeHub(null);
  h.failPost = 1;
  assert.equal(await writeWeekMemo(rd(61, 0), ENVW, f), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.memo, null);
});

test("writeWeekMemo: 재조회 200이지만 description 없음·타입 틀림·JSON 예외·잘못된 메모면 쓰기 0회 failed", async () => {
  const good = weekMemo(rd(60, -5));
  const bodies: [string, string][] = [
    ["description 키 없음", JSON.stringify({ name: WEEKLY_MEMO_LABEL })],
    ["description 숫자", JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 123 })],
    ["description 객체", JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: { a: 1 } })],
    ["응답이 배열", JSON.stringify([])],
    ["응답이 null", "null"],
    ["JSON 파싱 예외", "{not json"],
    ["잘린 메모", JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: good.slice(0, 20) })],
    ["엉뚱한 메모", JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: "7일 abc%" })],
  ];
  for (const [what, body] of bodies) {
    const { h, f, writes } = fakeHub(good);
    h.readResponse = () => new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    assert.equal(await writeWeekMemo(rd(61, 0), ENVW, f), "failed", what);
    assert.equal(writes(), 0, `${what}: 쓰기 0회`);
    assert.equal(h.memo, good);
  }
});

test("writeWeekMemo: 404면 쓰기, 빈 description·공백·null이면 쓰기, 정상 형식의 지난 메모는 덮어쓰기", async () => {
  const r = rd(61, 0);
  // 404(라벨 없음) → PATCH 404 → POST 생성
  const a = fakeHub(null);
  assert.equal(await writeWeekMemo(r, ENVW, a.f), "written");
  assert.deepEqual(a.h.written, [weekMemo(r)], "쓰기 1회");
  // 빈 글자·공백만 → 메모 없음
  for (const d of ["", "   "]) {
    const b = fakeHub(d);
    assert.equal(await writeWeekMemo(r, ENVW, b.f), "written", JSON.stringify(d));
    assert.deepEqual(b.h.written, [weekMemo(r)]);
  }
  // null(GitHub의 설명 없는 라벨)
  const c = fakeHub("");
  c.h.readResponse = () => new Response(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: null }), { status: 200 });
  assert.equal(await writeWeekMemo(r, ENVW, c.f), "written");
  assert.equal(c.h.written.length, 1);
  // 정상 형식이지만 지난 메모(초기화 시각이 이미 지났고 확인 시각도 오래됨)
  const old = weekMemo({ pct: 90, resetsAt: "2026-12-10T15:00:00.000Z", checkedAt: "2026-12-09T00:00:00.000Z" });
  const e = fakeHub(old);
  assert.equal(await writeWeekMemo(r, ENVW, e.f), "written");
  assert.deepEqual(e.h.written, [weekMemo(r)], "덮어쓰기 1회");
});

test("writeWeekMemo: 재조회 500·시간 초과면 쓰기 0회 failed", async () => {
  const keep = weekMemo(rd(80, 5));
  const a = fakeHub(keep);
  a.h.readResponse = () => new Response("{}", { status: 500 });
  assert.equal(await writeWeekMemo(rd(61, 0), ENVW, a.f), "failed");
  assert.equal(a.writes(), 0);
  assert.equal(a.h.memo, keep);
  const b = fakeHub(keep);
  b.h.hold = (c) => (c.method === "GET" ? new Promise<void>(() => undefined) : undefined); // 응답 없음
  const t0 = Date.now();
  assert.equal(await writeWeekMemo(rd(61, 0), ENVW, b.f, { timeoutMs: 30 }), "failed");
  assert.ok(Date.now() - t0 < 2000, "제한 시간 뒤 끝남");
  assert.equal(b.h.aborted, 1, "signal로 중단됨");
  assert.equal(b.writes(), 0);
  assert.equal(b.h.memo, keep);
});

test("writeWeekMemo: 더 새 허브 메모면 같은 값이라도 skipped, PATCH 0회", async () => {
  const r = rd(61, 0);
  const newerSame = weekMemo(rd(61, 1));
  const a = fakeHub(newerSame);
  assert.equal(await writeWeekMemo(r, ENVW, a.f), "skipped");
  assert.equal(a.writes(), 0);
  assert.equal(a.h.memo, newerSame);
  // 경계: 확인 시각이 같고 값이 다르면 '더 새'가 아님 → 씀
  const b = fakeHub(weekMemo(rd(60, 0)));
  assert.equal(await writeWeekMemo(r, ENVW, b.f), "written");
  assert.equal(b.h.memo, weekMemo(r));
  // claim이 false(그새 더 새 값이 등록됨)면 PATCH 0회
  const c = fakeHub(null);
  assert.equal(await writeWeekMemo(r, ENVW, c.f, { claim: () => false }), "skipped");
  assert.deepEqual(c.h.calls.map((x) => x.method), ["GET"]);
});

test("세 호출(A·B·A 다시) × 네 때 × 모든 순서 × await 0·1·2: 마지막 값이 남고 같은 값 실제 쓰기 1회", async () => {
  const A = rd(61, 0), B = rd(60, 0), X = rd(59, -1);
  const mA = weekMemo(A), mB = weekMemo(B), mX = weekMemo(X);
  for (const phase of ["scheduled", "running", "succeeded", "failed"] as const) {
    for (const order of [["B", "A"], ["A", "B"]] as const) {
      for (const gap of [0, 1, 2]) {
        const label = `${phase} ${order.join("→")} gap ${gap}`;
        resetWeekMemoSyncForTest();
        const { h, f } = fakeHub(null);
        const w = realWrite(f);
        const release = deferred<void>();
        const all: Promise<WeekMemoSyncOutcome>[] = [];
        if (phase === "scheduled") {
          // 앞 쓰기 X의 PATCH·POST를 붙잡아 A가 줄에서 기다리게
          h.hold = (c) => (c.method !== "GET" && c.body?.includes(mX) ? release.promise : undefined);
          all.push(syncWeekMemo(X, w));
          await until(() => h.calls.some((c) => c.method !== "GET" && c.body?.includes(mX)), `${label}: X 쓰기 시작`);
          all.push(syncWeekMemo(A, w));
        } else if (phase === "running") {
          h.hold = (c) => (c.method !== "GET" && c.body?.includes(mA) ? release.promise : undefined);
          all.push(syncWeekMemo(A, w));
          await until(() => h.calls.some((c) => c.method !== "GET" && c.body?.includes(mA)), `${label}: A 쓰기 시작`);
        } else if (phase === "succeeded") {
          assert.equal(await syncWeekMemo(A, w), "written", label);
        } else {
          h.failPatch = 1;
          assert.equal(await syncWeekMemo(A, w), "failed", label);
        }
        for (const name of order) {
          await micro(gap);
          all.push(syncWeekMemo(name === "A" ? A : B, w));
        }
        await micro(gap);
        release.resolve();
        await Promise.all(all);
        await awaitWeekMemoIdle();
        const last = order[order.length - 1] === "A" ? mA : mB;
        assert.equal(h.memo, last, `${label}: 마지막에 부른 값이 남음`);
        assert.equal(h.written.filter((m) => m === last).length, 1, `${label}: 마지막 값 실제 쓰기 1회`);
        assert.ok(h.written.filter((m) => m === mA).length <= 1, `${label}: A 실제 쓰기 1회 이하`);
        assert.ok(h.written.filter((m) => m === mB).length <= 1, `${label}: B 실제 쓰기 1회 이하`);
        if (phase === "scheduled" && last === mB) assert.equal(weekMemoSyncSnapshotForTest(A).attempts, 0, `${label}: 취소된 A 예약은 시도로 세지 않음`);
      }
    }
  }
});

test("취소가 정해진 예약에는 합류하지 않음: 취소 뒤 한 박자(await 0·1·2) 안의 같은 값은 새로 줄을 섬", async () => {
  const A = rd(61, 0), B = rd(60, 0);
  const mA = weekMemo(A), mB = weekMemo(B);
  for (const waitCancel of [false, true]) {
    for (const gap of [0, 1, 2]) {
      const label = `${waitCancel ? "취소 확정 뒤" : "재조회 풀린 뒤"} gap ${gap}`;
      resetWeekMemoSyncForTest();
      const { h, f } = fakeHub(null);
      const w = realWrite(f);
      const gate = deferred<void>();
      h.hold = (c) => (c.method === "GET" ? gate.promise : undefined);
      const tA = track(syncWeekMemo(A, w));
      await until(() => h.calls.length === 1, `${label}: A 재조회 시작`);
      h.hold = null;
      const pB = syncWeekMemo(B, w); // 같은 확인 시각의 다른 값 → A 예약은 PATCH 직전 claim에서 취소
      gate.resolve();
      if (waitCancel) await until(() => tA.done, `${label}: A 취소`);
      await micro(gap);
      const pA2 = syncWeekMemo(A, w); // 마지막에 부른 값
      const outs = await Promise.all([pB, pA2]);
      await awaitWeekMemoIdle();
      if (waitCancel) assert.equal(tA.value, "stale", `${label}: 첫 A는 취소`);
      assert.equal(outs[1], "written", `${label}: 다시 부른 A는 취소된 예약에 합류하지 않고 씀`);
      assert.equal(h.memo, mA, `${label}: 마지막에 부른 A가 남음`);
      assert.equal(h.written.filter((m) => m === mA).length, 1, `${label}: A 실제 쓰기 1회`);
      // 취소 확정을 기다리는 동안엔 B가 최신이라 먼저 써질 수 있다(그 뒤 A가 덮음). 같은 값 실제 쓰기는 1회 이하.
      assert.ok(h.written.filter((m) => m === mB).length <= 1, `${label}: B 실제 쓰기 1회 이하`);
    }
  }
});

test("A·B·A 셋 다 stale: 더 새 값이 newer로 등록되면 예약된 쓰기 0회", async () => {
  const X = rd(59, -1), A = rd(61, 0), B = rd(60, 0), N = rd(70, 1);
  const mX = weekMemo(X);
  for (const gap of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const { h, f } = fakeHub(null);
    const w = realWrite(f);
    const gate = deferred<void>();
    h.hold = (c) => (c.method !== "GET" && c.body?.includes(mX) ? gate.promise : undefined);
    const pX = syncWeekMemo(X, w);
    await until(() => h.calls.some((c) => c.method !== "GET"), `gap ${gap}: X 쓰기 시작`);
    const ps: Promise<WeekMemoSyncOutcome>[] = [];
    for (const r of [A, B, A]) { ps.push(syncWeekMemo(r, w)); await micro(gap); }
    const pN = syncWeekMemo(N, w, { skip: "newer" }); // 허브에 더 새 값이 있다고 알림 → 예약된 A·B 취소
    await micro(gap);
    gate.resolve();
    assert.equal(await pX, "written");
    assert.deepEqual(await Promise.all(ps), ["stale", "stale", "stale"], `gap ${gap}: A·B·A 셋 다 stale`);
    assert.equal(await pN, "skipped");
    assert.deepEqual(h.written, [mX], `gap ${gap}: 예약된 쓰기 0회(X만)`);
    assert.equal(weekMemoSyncSnapshotForTest(N).attempts, 0);
  }
});

test("쓰기 직전 재조회에서 더 새 허브 값이면 skipped, done·쓰기 기록·횟수 그대로, 같은 값 다시 요청도 skipped", async () => {
  const { h, f, writes } = fakeHub(null);
  const w = realWrite(f);
  const Z = rd(50, -5), A = rd(61, 0), C = rd(80, 5);
  assert.equal(await syncWeekMemo(Z, w), "written");
  h.memo = weekMemo(C); // 엔진이 더 새 값을 씀
  const before = writes();
  assert.equal(await syncWeekMemo(A, w), "skipped");
  const snap = weekMemoSyncSnapshotForTest(A);
  assert.equal(snap.done, false);
  assert.equal(snap.attempts, 0, "시도 횟수 그대로");
  assert.deepEqual(snap.lastWrite, { reading: Z, ok: true }, "실제 쓰기 기록 그대로");
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(A, w), "skipped", "같은 값 다시 요청도 다시 확인해 보존(상한에 걸리지 않음)");
  assert.equal(writes(), before, "PATCH·POST 0회");
  assert.equal(h.memo, weekMemo(C));
});

test("A 재조회 지연 → B same 등록 → A 조회 끝: 낡은 쓰기 0회, 메모 보존", async () => {
  const M = weekMemo(rd(60, -5));
  const { h, f, writes } = fakeHub(M);
  const w = realWrite(f);
  const gate = deferred<void>();
  h.hold = (c) => (c.method === "GET" ? gate.promise : undefined);
  const A = rd(61, 0), B = rd(60, 1);
  const pA = syncWeekMemo(A, w);
  await until(() => h.calls.length === 1, "A 재조회 시작");
  const tB = track(syncWeekMemo(B, w, { skip: "same" }));
  await tick();
  assert.equal(tB.done, false, "B는 진행 중 쓰기를 기다림");
  h.hold = null;
  gate.resolve();
  assert.equal(await pA, "stale", "재조회 뒤 PATCH 직전 검사에서 취소");
  await until(() => tB.done, "B settle");
  assert.equal(tB.value, "skipped");
  assert.equal(writes(), 0, "낡은 쓰기 0회");
  assert.equal(h.memo, M);
  assert.equal(weekMemoSyncSnapshotForTest(B).lastWrite, null, "취소된 A는 쓰기 기록을 남기지 않음");
});

test("대기 중 엔진 갱신: chain에서 기다리던 A는 엔진의 더 새 C를 덮지 않음", async () => {
  const { h, f } = fakeHub(null);
  const w = realWrite(f);
  const X = rd(59, -1), A = rd(61, 0), C = rd(80, 3);
  const gate = deferred<void>();
  h.hold = (c) => (c.method === "POST" ? gate.promise : undefined);
  const pX = syncWeekMemo(X, w);
  await until(() => h.calls.some((c) => c.method === "POST"), "X 쓰기 시작");
  const pA = syncWeekMemo(A, w);
  h.onWrite = () => { h.memo = weekMemo(C); }; // X가 끝난 직후 엔진이 C를 씀
  h.hold = null;
  gate.resolve();
  assert.equal(await pX, "written");
  assert.equal(await pA, "skipped");
  assert.equal(h.memo, weekMemo(C), "엔진 값 C 보존");
  assert.deepEqual(h.written, [weekMemo(X)], "A는 쓰지 않음");
});

test("A 쓰기 뒤 엔진 C(더 새), A보다 새롭고 C보다 오래된 같은 값 B → PATCH·POST 0회", async () => {
  for (const skip of [undefined, "same", "newer"] as const) {
    resetWeekMemoSyncForTest();
    const { h, f, writes } = fakeHub(null);
    const w = realWrite(f);
    const A = rd(61, 0), B = rd(60, 1), C = rd(60, 2);
    assert.equal(await syncWeekMemo(A, w), "written");
    h.memo = weekMemo(C);
    const before = writes();
    assert.equal(await syncWeekMemo(B, w, { skip }), "skipped", String(skip));
    assert.equal(writes(), before, `${skip}: PATCH·POST 0회`);
    assert.equal(h.memo, weekMemo(C), `${skip}: C 문자열 그대로`);
  }
});

test("실제 쓰기 전 실패(토큰 없음·재조회 실패·시간 초과)는 쓰기 기록을 바꾸지 않음", async () => {
  const { h, f } = fakeHub(null);
  const Z = rd(50, -5);
  assert.equal(await syncWeekMemo(Z, realWrite(f)), "written");
  const zRec = { reading: Z, ok: true };
  // 토큰 없음
  const A1 = rd(61, 0);
  assert.equal(await syncWeekMemo(A1, realWrite(f, { env: {} })), "failed");
  assert.deepEqual(weekMemoSyncSnapshotForTest(A1).lastWrite, zRec);
  assert.equal(weekMemoSyncSnapshotForTest(A1).attempts, 1, "확인 불능 실패는 시도로 셈");
  // 재조회 500
  const A2 = rd(61, 1);
  h.readResponse = () => new Response("{}", { status: 500 });
  assert.equal(await syncWeekMemo(A2, realWrite(f)), "failed");
  assert.deepEqual(weekMemoSyncSnapshotForTest(A2).lastWrite, zRec);
  h.readResponse = null;
  // 재조회 시간 초과
  const A3 = rd(61, 2);
  h.hold = (c) => (c.method === "GET" ? new Promise<void>(() => undefined) : undefined);
  assert.equal(await syncWeekMemo(A3, realWrite(f, { timeoutMs: 20 })), "failed");
  assert.deepEqual(weekMemoSyncSnapshotForTest(A3).lastWrite, zRec);
  assert.equal(h.memo, weekMemo(Z));
  // 실제 쓰기(PATCH) 실패는 그 값의 기록으로 남음
  h.hold = null;
  h.failPatch = 1;
  const A4 = rd(61, 3);
  assert.equal(await syncWeekMemo(A4, realWrite(f)), "failed");
  assert.deepEqual(weekMemoSyncSnapshotForTest(A4).lastWrite, { reading: A4, ok: false });
});

test("제한 시간: 응답 없는 재조회·PATCH는 중단되어 failed, 다음 쓰기와 POST는 진행", async () => {
  const { h, f } = fakeHub(null);
  const w = realWrite(f, { timeoutMs: 30 });
  const A = rd(61, 0), B = rd(60, 1);
  let first = true;
  h.hold = (c) => {
    if (c.method === "PATCH" && first) { first = false; return new Promise<void>(() => undefined); } // 첫 PATCH 응답 없음
    return undefined;
  };
  const pA = syncWeekMemo(A, w);
  await until(() => h.calls.some((c) => c.method === "PATCH"), "A PATCH 시작");
  const pB = syncWeekMemo(B, w); // A가 매달린 동안 줄을 섬
  const t0 = Date.now();
  assert.equal(await pA, "failed", "응답 없는 PATCH는 제한 시간 뒤 중단 → failed");
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(h.aborted, 1, "signal로 중단됨");
  assert.equal(await pB, "written", "다음 쓰기는 막히지 않고 진행");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"], "B는 PATCH 404 뒤 POST까지 진행");
  assert.equal(h.memo, weekMemo(B));
  assert.deepEqual(weekMemoSyncSnapshotForTest(B).lastWrite, { reading: B, ok: true });
});
