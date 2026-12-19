// 2.104.6 재발 방지: 실시간 주간 사용량 → 허브 메모 쓰기(weekMemoSync.ts + github.ts writeWeekMemo).
// 가짜 쓰기(fakeStore)로 규칙을 보고, 동시성·다시 읽기 테스트는 실제 writeWeekMemo + 가짜 fetch(fakeHub, 바깥 요청만 흉내)로 돈다.
import assert from "node:assert/strict";
import test from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, gatedWeekMemoWrite, resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoSyncOutcome, type WeekMemoWriteResult } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" }; // weeklyLock.test.ts ENV와 같은 가짜 값
const T0 = Date.now();
const RESET = new Date(T0 + 2 * 24 * 3600_000).toISOString();
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const rd = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: at(min) });
const tick = () => new Promise<void>((r) => setImmediate(r));

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T = void>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
function track<T>(p: Promise<T>) {
  const s: { done: boolean; value?: T } = { done: false };
  void p.then((v) => { s.done = true; s.value = v; });
  return s;
}

// ---------------------------------------------------------------- 가짜 쓰기(저장소 변수 하나)

type Plan = "ok" | "fail" | "throw" | Deferred<"ok" | "fail"> | Deferred<"ok" | "fail" | "throw">;
function fakeStore(stored: WeekReading | null = null) {
  const s = { calls: [] as WeekReading[], stored, running: 0, maxRunning: 0, plan: [] as Plan[] };
  const exec = async (r: WeekReading): Promise<"written" | "failed"> => {
    s.calls.push(r);
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    try {
      let p = s.plan.shift() ?? "ok";
      if (typeof p === "object") p = await p.promise;
      if (p === "throw") throw new Error("boom");
      if (p === "fail") return "failed";
      s.stored = r;
      return "written";
    } finally {
      s.running--;
    }
  };
  // gate 쓰기: gate.begin()이 실제 쓰기 시작(바깥 호출에 해당)
  const write = gatedWeekMemoWrite(async (r, gate) => (gate.begin() ? exec(r) : "skipped"));
  // gate 없는 boolean 콜백(지시의 (r) => Promise<boolean> 그대로): 불리는 순간이 실제 쓰기
  const plain = async (r: WeekReading): Promise<boolean> => (await exec(r)) === "written";
  return Object.assign(s, { write, plain });
}

test.beforeEach(() => resetWeekMemoSyncForTest());

test("export: WEEK_MEMO_MAX_ATTEMPTS=3 등 다섯 이름", () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  assert.equal(typeof syncWeekMemo, "function");
  assert.equal(typeof awaitWeekMemoIdle, "function");
  assert.equal(typeof resetWeekMemoSyncForTest, "function");
  const outcomes: WeekMemoSyncOutcome[] = ["written", "reused", "failed", "stale", "skipped"];
  assert.equal(outcomes.length, 5);
});

test("실패 뒤 같은 값 다시 부르면 다시 쓰고, 성공 뒤에는 reused", async () => {
  const s = fakeStore();
  s.plan.push("fail", "ok");
  const A = rd(60, 0);
  assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(s.calls.length, 1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  assert.equal(s.calls.length, 2);
  assert.equal(await syncWeekMemo(A, s.write), "reused");
  assert.equal(await syncWeekMemo(A, s.write), "reused");
  assert.equal(s.calls.length, 2, "성공 뒤 추가 호출 0회");
  assert.deepEqual(s.stored, A);
});

test("같은 값 false 3회 뒤 4번째는 write 0회 failed", async () => {
  const s = fakeStore();
  s.plan.push("fail", "fail", "fail", "ok");
  const A = rd(60, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(s.calls.length, 3);
  assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(s.calls.length, 3, "상한 뒤 write 0회");
  assert.equal(s.stored, null);
});

test("write가 throw해도 failed이고 다음 호출에서 재시도", async () => {
  const s = fakeStore();
  s.plan.push("throw", "ok");
  const A = rd(60, 0);
  assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(await syncWeekMemo(A, s.write), "written");
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.stored, A);
});

test("더 새 checkedAt이면 시도 횟수 새로 시작", async () => {
  const s = fakeStore();
  s.plan.push("fail", "fail", "fail", "fail", "fail", "fail");
  const A = rd(60, 0), B = rd(61, 1);
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(A, s.write), "failed");
  assert.equal(s.calls.length, 3);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.equal(s.calls.length, 6, "새 checkedAt은 다시 3회까지 write");
  assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.equal(s.calls.length, 6);
});

test("동시 두 호출(같은 값) → write 1회, 둘 다 written", async () => {
  const s = fakeStore();
  const d = deferred<"ok" | "fail">();
  s.plan.push(d);
  const A = rd(60, 0);
  const both = Promise.all([syncWeekMemo(A, s.write), syncWeekMemo({ ...A }, s.write)]);
  await tick();
  d.resolve("ok");
  assert.deepEqual(await both, ["written", "written"]);
  assert.equal(s.calls.length, 1);
});

test("순서 보장: 낡은 A 쓰기 지연 중 B → A→B 순서, 최종 B, 동시 실행 없음", async () => {
  const s = fakeStore();
  const d = deferred<"ok" | "fail">();
  s.plan.push(d, "ok");
  const A = rd(61, 0), B = rd(60, 1);
  const pa = syncWeekMemo(A, s.write);
  const pb = syncWeekMemo(B, s.write);
  await tick();
  assert.equal(s.calls.length, 1, "B는 A가 끝나기 전에 시작하지 않음");
  d.resolve("ok");
  assert.equal(await pa, "written");
  assert.equal(await pb, "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B);
  assert.equal(s.maxRunning, 1);
});

test("낡은 값 배제: B 뒤 A는 write 0회 stale, 대기 중 A는 B가 오면 stale", async () => {
  const s = fakeStore();
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(B, s.write), "written");
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.deepEqual(s.calls, [B]);
  assert.deepEqual(s.stored, B);

  resetWeekMemoSyncForTest();
  const t = fakeStore();
  const d = deferred<"ok" | "fail">();
  t.plan.push(d, "ok");
  const X = rd(50, -1);
  const px = syncWeekMemo(X, t.write);
  const pa = syncWeekMemo(A, t.write); // X 뒤에 대기
  const pb = syncWeekMemo(B, t.write); // A 예약 취소
  d.resolve("ok");
  assert.deepEqual(await Promise.all([px, pa, pb]), ["written", "stale", "written"]);
  assert.deepEqual(t.calls, [X, B], "A는 write 0회");
  assert.deepEqual(t.stored, B);
});

test("상한: B 3회 실패 뒤 낡은 A는 stale이고 B 횟수·상태 그대로", async () => {
  const s = fakeStore();
  s.plan.push("fail", "fail", "fail", "ok", "ok");
  const A = rd(61, 0), B = rd(60, 1);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(B, s.write), "failed");
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(await syncWeekMemo(B, s.write), "failed", "B는 여전히 상한");
  assert.equal(s.calls.length, 3);
  assert.equal(s.stored, null);
});

test("stale도 최신 쓰기를 기다림(성공·실패 각각)", async () => {
  for (const end of ["ok", "fail"] as const) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const d = deferred<"ok" | "fail">();
    s.plan.push(d);
    const A = rd(61, 0), B = rd(60, 1);
    const pb = track(syncWeekMemo(B, s.write));
    const pa = track(syncWeekMemo(A, s.write));
    await tick();
    assert.equal(pa.done, false, `${end}: B가 풀리기 전엔 A가 settle하지 않음`);
    d.resolve(end);
    await tick();
    assert.equal(pb.value, end === "ok" ? "written" : "failed");
    assert.equal(pa.value, "stale", end);
    assert.deepEqual(s.calls, [B]);
  }
});

test("awaitWeekMemoIdle: 지연 중엔 안 끝나고 풀린 뒤(성공·실패) 끝남, 쓰기 없으면 바로", async () => {
  const none = track(awaitWeekMemoIdle());
  await tick();
  assert.equal(none.done, true, "쓰기 없으면 바로");
  for (const end of ["ok", "fail"] as const) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const d = deferred<"ok" | "fail">();
    s.plan.push(d);
    const p = syncWeekMemo(rd(60, 0), s.write);
    const idle = track(awaitWeekMemoIdle());
    await tick();
    assert.equal(idle.done, false, end);
    d.resolve(end);
    await p;
    await tick();
    assert.equal(idle.done, true, end);
  }
});

test("awaitWeekMemoIdle 끝난 뒤 0·1·2박자 안에 새 쓰기가 오면 다시 부른 idle은 새 쓰기를 기다림", async () => {
  for (const beats of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const d1 = deferred<"ok" | "fail">(), d2 = deferred<"ok" | "fail">();
    s.plan.push(d1, d2);
    void syncWeekMemo(rd(60, 0), s.write);
    const idle = awaitWeekMemoIdle();
    d1.resolve("ok");
    await idle;
    for (let i = 0; i < beats; i++) await Promise.resolve();
    const pb = syncWeekMemo(rd(61, 1), s.write);
    const idle2 = track(awaitWeekMemoIdle());
    await tick();
    assert.equal(idle2.done, false, `${beats}박자: 새 쓰기를 기다림`);
    d2.resolve("ok");
    assert.equal(await pb, "written");
    await tick();
    assert.equal(idle2.done, true);
  }
});

test("skip=same (i) B same 먼저 → skipped, 낡은 A stale, 그 뒤 B skip 없이 → write", async () => {
  const B = rd(60, 1), A = rd(61, 0);
  const s = fakeStore(rd(60, -5)); // 저장된 메모 60% 가정
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "skipped");
  assert.equal(await syncWeekMemo(A, s.write), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(B, s.write), "written", "생략은 done을 만들지 않음");
  assert.deepEqual(s.calls, [B]);
});

test("skip=same (ii) A 쓰기 지연 중 B same → B도 write, 순서 A→B", async () => {
  const s = fakeStore(rd(60, -5));
  const d = deferred<"ok" | "fail">();
  s.plan.push(d, "ok");
  const A = rd(61, 0), B = rd(60, 1);
  const pa = syncWeekMemo(A, s.write);
  const pb = syncWeekMemo(B, s.write, { skip: "same" });
  await tick();
  d.resolve("ok"); // A가 나중에 성공해도 B를 건너뛰지 않는다(부른 때 상태로 판단)
  assert.equal(await pa, "written");
  assert.equal(await pb, "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B);
});

test("skip=same (iii) A 성공 뒤 B same → B write", async () => {
  const s = fakeStore(rd(60, -5));
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "written");
  assert.deepEqual(s.calls, [A, B]);
  assert.deepEqual(s.stored, B);
});

test("skip=same (iv) B same 복구 실패 뒤 다시 same → write 다시", async () => {
  const s = fakeStore(rd(60, -5));
  s.plan.push("ok", "fail", "ok");
  const A = rd(61, 0), B = rd(60, 1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(B, s.write, { skip: "same" }), "written", "실패한 복구 쓰기는 성공으로 치지 않음");
  assert.deepEqual(s.calls, [A, B, B]);
  assert.deepEqual(s.stored, B);
});

test("skip=newer: 쓴 적 없음·성공 뒤·실패 뒤 모두 write 0회 skipped, 엔진 값 C 그대로", async () => {
  const s = fakeStore();
  assert.equal(await syncWeekMemo(rd(61, 0), s.write, { skip: "newer" }), "skipped", "쓴 적 없음");
  assert.equal(s.calls.length, 0);
  const A = rd(60, 1);
  assert.equal(await syncWeekMemo(A, s.write), "written");
  const C = rd(80, 10);
  s.stored = C; // 엔진이 기록한 더 새 값
  assert.equal(await syncWeekMemo(rd(61, 2), s.write, { skip: "newer" }), "skipped", "lastIssued 있어도");
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.stored, C);
  s.plan.push("fail");
  assert.equal(await syncWeekMemo(rd(62, 3), s.write), "failed");
  assert.equal(await syncWeekMemo(rd(62, 3), s.write, { skip: "newer" }), "skipped", "lastOk=false여도");
  assert.equal(s.calls.length, 2);
});

test("같은 확인 시각 다른 값: 진행 중·성공 후·실패 후 × 두 순서", async () => {
  const A = rd(60, 0), B = rd(61, 0); // 같은 checkedAt
  for (const [X, Y] of [[A, B], [B, A]]) {
    // 진행 중: Y는 X에 합류하지 않고 자기 쓰기를 한다, 최종 Y
    resetWeekMemoSyncForTest();
    let s = fakeStore();
    const d = deferred<"ok" | "fail">();
    s.plan.push(d, "ok");
    const px = syncWeekMemo(X, s.write);
    const py = syncWeekMemo(Y, s.write);
    assert.notEqual(px, py);
    d.resolve("ok");
    assert.deepEqual(await Promise.all([px, py]), ["written", "written"]);
    assert.deepEqual(s.calls, [X, Y]);
    assert.deepEqual(s.stored, Y);
    // 성공 후: 다른 값을 성공으로 재사용하지 않는다, 그 뒤 X 다시도 재사용 아님
    resetWeekMemoSyncForTest();
    s = fakeStore();
    assert.equal(await syncWeekMemo(X, s.write), "written");
    assert.equal(await syncWeekMemo(Y, s.write), "written");
    assert.equal(await syncWeekMemo(X, s.write), "written");
    assert.deepEqual(s.calls, [X, Y, X]);
    assert.deepEqual(s.stored, X);
    // 실패 후: Y는 X의 시도 횟수를 나눠 쓰지 않는다
    resetWeekMemoSyncForTest();
    s = fakeStore();
    s.plan.push("fail", "fail", "fail", "ok");
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, s.write), "failed");
    assert.equal(await syncWeekMemo(Y, s.write), "written");
    assert.deepEqual(s.stored, Y);
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 시도 안 함(역순도), 더 새 checkedAt은 초기화", async () => {
  const A = rd(60, 0), B = rd(61, 0);
  for (const [X, Y] of [[A, B], [B, A]]) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    s.plan.push("fail", "fail", "fail", "fail", "fail", "fail", "ok");
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, s.write), "failed");
    assert.equal(await syncWeekMemo(Y, s.write), "failed");
    assert.equal(await syncWeekMemo(X, s.write), "failed");
    assert.equal(s.calls.length, 4, "X는 4번째 시도를 하지 않음(번갈아도 상한 유지)");
    assert.equal(await syncWeekMemo(Y, s.write), "failed");
    assert.equal(await syncWeekMemo(Y, s.write), "failed");
    assert.equal(await syncWeekMemo(Y, s.write), "failed");
    assert.equal(s.calls.length, 6, "Y도 자기 몫 3회까지만");
    const X2 = { ...X, checkedAt: at(1) };
    assert.equal(await syncWeekMemo(X2, s.write), "written", "더 새 checkedAt은 0부터");
    assert.equal(s.calls.length, 7);
  }
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각, B 취소, 최종 메모와 시도 횟수", async () => {
  for (const end of ["ok", "fail"] as const) {
    resetWeekMemoSyncForTest();
    const s = fakeStore();
    const d = deferred<"ok" | "fail">();
    s.plan.push(d, "fail", "fail", "ok");
    const A = rd(60, 0), B = rd(61, 1), C = rd(62, 2);
    const pa = syncWeekMemo(A, s.write);
    const pb = syncWeekMemo(B, s.write);
    const pc = syncWeekMemo(C, s.write);
    d.resolve(end);
    assert.deepEqual(await Promise.all([pa, pb, pc]), [end === "ok" ? "written" : "failed", "stale", "failed"]);
    assert.equal(await syncWeekMemo(C, s.write), "failed");
    assert.equal(await syncWeekMemo(C, s.write), "written", "C의 횟수는 A와 따로 0부터 — 3번째 시도 허용");
    assert.deepEqual(s.calls, [A, C, C, C], "B는 write 0회");
    assert.deepEqual(s.stored, C);
    assert.equal(await syncWeekMemo(A, s.write), "stale");
    assert.equal(await syncWeekMemo(B, s.write), "stale");
    assert.equal(await syncWeekMemo(C, s.write), "reused");
    assert.equal(s.calls.length, 4);
  }
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 GitHub 라벨

const LABEL_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type HubCall = { method: string; path: string; body?: { name?: string; description?: string } };
function fakeHub(desc?: string) {
  const h = {
    desc,
    calls: [] as HubCall[],
    holds: [] as { method: string; until: Promise<void> }[],
    status: {} as Record<string, number[]>,
    hang: [] as string[],
    aborted: 0,
    rawGet: null as null | (() => Response),
  };
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    h.calls.push({ method, path: u.pathname, body });
    const hi = h.holds.findIndex((x) => x.method === method);
    if (hi >= 0) { const [x] = h.holds.splice(hi, 1); await x.until; }
    const gi = h.hang.indexOf(method);
    if (gi >= 0) {
      h.hang.splice(gi, 1);
      return new Promise<Response>((_, reject) => {
        // 응답 없음: signal이 중단될 때만 멈춘다(제한 시간이 없으면 영원히 걸림)
        init?.signal?.addEventListener("abort", () => { h.aborted++; reject(new DOMException("aborted", "AbortError")); }, { once: true });
      });
    }
    const st = h.status[method]?.shift();
    if (st) return json(st, {});
    if (u.pathname === LABEL_PATH && method === "GET") {
      if (h.rawGet) return h.rawGet();
      return h.desc === undefined ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.desc });
    }
    if (u.pathname === LABEL_PATH && method === "PATCH") {
      if (h.desc === undefined) return json(404, { message: "Not Found" });
      h.desc = body.description;
      return json(200, {});
    }
    if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") { h.desc = body.description; return json(201, {}); }
    return json(404, {});
  }) as typeof fetch;
  const writes = (content?: string) => h.calls.filter((c) => (c.method === "PATCH" || c.method === "POST") && (content === undefined || c.body?.description === content));
  const gets = () => h.calls.filter((c) => c.method === "GET");
  const hold = (method: string) => { const d = deferred(); h.holds.push({ method, until: d.promise }); return d; };
  return Object.assign(h, { f, writes, gets, hold });
}
const real = (h: ReturnType<typeof fakeHub>, timeoutMs?: number, env: Record<string, string | undefined> = ENV) => gatedWeekMemoWrite((r, gate) => writeWeekMemo(r, env, h.f, { gate, timeoutMs }));

test("writeWeekMemo: 쓰기 토큰 없음 → 호출 0회 failed, 쓰기 기록 그대로", async () => {
  const h = fakeHub();
  assert.equal(await writeWeekMemo(rd(60, 0), {}, h.f), "failed");
  assert.equal(h.calls.length, 0);
  const A = rd(60, 0);
  assert.equal(await syncWeekMemo(A, real(h)), "written");
  const n = h.calls.length;
  assert.equal(await syncWeekMemo(rd(70, 1), real(h, undefined, {})), "failed");
  assert.equal(h.calls.length, n, "토큰 없으면 바깥 호출 0");
  // 실제 쓰기 기록은 여전히 A 성공 → A와 같은 값 same은 생략
  assert.equal(await syncWeekMemo(rd(60, 2), real(h), { skip: "same" }), "skipped");
  assert.equal(h.calls.length, n);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed, 다음 호출에서 다시 씀", async () => {
  const h = fakeHub(); // 라벨 없음
  h.status.POST = [500];
  const A = rd(60, 0);
  assert.equal(await syncWeekMemo(A, real(h)), "failed");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "POST"]);
  assert.equal(h.desc, undefined);
  assert.equal(await syncWeekMemo(A, real(h), { skip: "same" }), "written", "실제 쓰기 실패 기록(ok=false)이라 생략하지 않음");
  assert.equal(h.desc, weekMemo(A));
});

test("writeWeekMemo: 다시 읽기 결과 표(404·빈 설명·공백·null·만료·잘못된 문자열·키 없음·타입 틀림·JSON 예외·500)", async () => {
  const A = rd(60, 0);
  const want = weekMemo(A);
  const expired = weekMemo({ pct: 90, resetsAt: new Date(T0 - 3600_000).toISOString(), checkedAt: new Date(T0 - 2 * 3600_000).toISOString() });
  const older = weekMemo(rd(40, -30));
  const raw = (status: number, text: string) => () => new Response(text, { status, headers: { "content-type": "application/json" } });
  const rows: { name: string; setup: (h: ReturnType<typeof fakeHub>) => void; result: WeekMemoWriteResult; patch: number; post: number }[] = [
    { name: "404", setup: () => {}, result: "written", patch: 1, post: 1 },
    { name: "빈 설명", setup: (h) => { h.desc = ""; }, result: "written", patch: 1, post: 0 },
    { name: "공백만", setup: (h) => { h.desc = "   "; }, result: "written", patch: 1, post: 0 },
    { name: "null", setup: (h) => { h.rawGet = raw(200, JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: null })); h.desc = ""; }, result: "written", patch: 1, post: 0 },
    { name: "만료 메모", setup: (h) => { h.desc = expired; }, result: "written", patch: 1, post: 0 },
    { name: "지난 메모", setup: (h) => { h.desc = older; }, result: "written", patch: 1, post: 0 },
    { name: "잘린 메모", setup: (h) => { h.desc = "7일 6"; }, result: "failed", patch: 0, post: 0 },
    { name: "description 키 없음", setup: (h) => { h.rawGet = raw(200, JSON.stringify({ name: WEEKLY_MEMO_LABEL })); }, result: "failed", patch: 0, post: 0 },
    { name: "타입 틀림", setup: (h) => { h.rawGet = raw(200, JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 5 })); }, result: "failed", patch: 0, post: 0 },
    { name: "JSON 예외", setup: (h) => { h.rawGet = raw(200, "{not json"); }, result: "failed", patch: 0, post: 0 },
    { name: "500", setup: (h) => { h.status.GET = [500]; }, result: "failed", patch: 0, post: 0 },
  ];
  for (const row of rows) {
    const h = fakeHub();
    row.setup(h);
    const before = h.desc;
    assert.equal(await writeWeekMemo(A, ENV, h.f), row.result, row.name);
    assert.equal(h.calls.filter((c) => c.method === "PATCH").length, row.patch, `${row.name} PATCH`);
    assert.equal(h.calls.filter((c) => c.method === "POST").length, row.post, `${row.name} POST`);
    assert.equal(h.desc, row.result === "written" ? want : before, row.name);
  }
});

test("다시 읽은 메모가 쓸 내용과 글자까지 같으면 쓰기 0회 skipped, 값만 같고 시각이 다르면 새로 씀", async () => {
  const A = rd(60, 0);
  const h = fakeHub(weekMemo(A));
  assert.equal(await writeWeekMemo(A, ENV, h.f), "unchanged");
  assert.equal(await syncWeekMemo(A, real(h)), "skipped");
  assert.equal(await syncWeekMemo(A, real(h)), "skipped", "같은 글자는 성공(done)이 아님 → 다시 확인");
  assert.equal(h.writes().length, 0);
  assert.equal(h.gets().length, 3);
  const h2 = fakeHub(weekMemo(rd(60, -5))); // 같은 값, 옛 시각
  assert.equal(await writeWeekMemo(A, ENV, h2.f), "written");
  assert.equal(h2.writes().length, 1);
  assert.equal(h2.desc, weekMemo(A));
});

test("같은 확인 시각 다른 값 메모: 이 프로세스가 쓴 것만 덮고 엔진 메모는 보존", async () => {
  const E = weekMemo(rd(62, 0));
  const h = fakeHub(E);
  assert.equal(await writeWeekMemo(rd(63, 0), ENV, h.f, { gate: { begin: () => true, isOwn: () => false } }), "skipped");
  assert.equal(h.desc, E);
  assert.equal(await writeWeekMemo(rd(63, 0), ENV, h.f, { gate: { begin: () => true, isOwn: (r) => weekMemo(r) === E } }), "written");
  assert.equal(h.desc, weekMemo(rd(63, 0)));
  // syncWeekMemo로: A를 쓴 뒤 같은 시각 B → 자기 메모라 덮어 B
  resetWeekMemoSyncForTest();
  const h2 = fakeHub();
  assert.equal(await syncWeekMemo(rd(60, 0), real(h2)), "written");
  assert.equal(await syncWeekMemo(rd(61, 0), real(h2)), "written");
  assert.equal(h2.desc, weekMemo(rd(61, 0)));
});

test("더 새 허브 값 보존: 쓰기 직전 다시 읽어 더 새 값이면 skipped, done·쓰기 기록·시도 횟수 그대로", async () => {
  const h = fakeHub(weekMemo(rd(40, -20)));
  const A = rd(60, 0);
  assert.equal(await syncWeekMemo(A, real(h)), "written");
  const C = weekMemo(rd(80, 4));
  h.desc = C; // 엔진이 더 새 값을 씀
  const B = rd(61, 2);
  for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS + 1; i++) assert.equal(await syncWeekMemo(B, real(h)), "skipped", `${i}번째도 skipped(시도 횟수에 안 셈, done 아님)`);
  assert.equal(h.gets().length, 1 + WEEK_MEMO_MAX_ATTEMPTS + 1, "done이 아니라 매번 다시 확인");
  assert.equal(h.writes().length, 1);
  assert.equal(h.desc, C);
  const n = h.calls.length;
  assert.equal(await syncWeekMemo(rd(60, 3), real(h), { skip: "same" }), "skipped", "쓰기 기록은 여전히 A 성공");
  assert.equal(h.calls.length, n);
});

test("대기 중 엔진 갱신: 대기하던 A가 다시 읽어 엔진 C를 보존, 같은 값 다시 요청해도 쓰기 0회", async () => {
  const h = fakeHub(weekMemo(rd(40, -20)));
  const patchZ = h.hold("PATCH");
  const Z = rd(50, -10), A = rd(60, 0);
  const pz = syncWeekMemo(Z, real(h));
  await tick();
  const getA = h.hold("GET"); // Z의 GET은 이미 지남 → A의 다시 읽기만 잡힘
  const pa = syncWeekMemo(A, real(h));
  patchZ.resolve();
  assert.equal(await pz, "written");
  await tick();
  const C = weekMemo(rd(70, 3));
  h.desc = C; // A가 대기하던 동안 엔진이 더 새 값을 씀
  getA.resolve();
  assert.equal(await pa, "skipped");
  assert.equal(await syncWeekMemo(A, real(h)), "skipped");
  assert.equal(h.writes(weekMemo(A)).length, 0);
  assert.equal(h.desc, C);
});

test("A 다시 읽기 지연 → B same 등록 → A 조회 끝: 낡은 쓰기 0회, 메모 보존", async () => {
  const M = weekMemo(rd(60, -5));
  const h = fakeHub(M);
  const getA = h.hold("GET");
  const A = rd(61, 0), B = rd(60, 1);
  const pa = track(syncWeekMemo(A, real(h)));
  const pb = track(syncWeekMemo(B, real(h), { skip: "same" }));
  await tick();
  assert.equal(pb.done, false, "B 생략도 A가 끝날 때까지 기다림");
  getA.resolve();
  await awaitWeekMemoIdle();
  await tick();
  assert.equal(pa.value, "stale");
  assert.equal(pb.value, "skipped");
  assert.equal(h.writes().length, 0, "A는 PATCH 직전 검사에서 막힘");
  assert.equal(h.desc, M);
});

test("skip=same: 같은 값 B 작업이 다시 읽는 중·쓰는 중이면 합류해 같은 결과", async () => {
  for (const phase of ["GET", "PATCH"]) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(50, -5)));
    const held = h.hold(phase);
    const B = rd(60, 1);
    const p1 = syncWeekMemo(B, real(h));
    await tick();
    const p2 = syncWeekMemo({ ...B }, real(h), { skip: "same" });
    const p3 = syncWeekMemo({ ...B }, real(h));
    held.resolve();
    assert.deepEqual(await Promise.all([p1, p2, p3]), ["written", "written", "written"], phase);
    assert.equal(h.writes().length, 1, `${phase}: 실제 쓰기 1회`);
    assert.equal(h.gets().length, 1, `${phase}: 다시 읽기 1회`);
    assert.equal(h.desc, weekMemo(B));
  }
});

test("쓰기 직전 다시 읽기 500·시간 초과면 쓰기 0회 failed, 쓰기 기록 그대로", async () => {
  for (const kind of ["500", "timeout"] as const) {
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(40, -20)));
    const A = rd(60, 0);
    assert.equal(await syncWeekMemo(A, real(h, 30)), "written");
    const C = weekMemo(rd(80, 4));
    h.desc = C;
    if (kind === "500") h.status.GET = [500];
    else h.hang.push("GET");
    const started = Date.now();
    assert.equal(await syncWeekMemo(rd(61, 2), real(h, 30)), "failed", kind);
    if (kind === "timeout") {
      assert.equal(h.aborted, 1, "응답 없는 fetch는 signal로 중단됨");
      assert.ok(Date.now() - started >= 25);
    }
    assert.equal(h.writes().length, 1, `${kind}: 확인 불능이면 쓰지 않음`);
    assert.equal(h.desc, C);
    const n = h.calls.length;
    assert.equal(await syncWeekMemo(rd(60, 3), real(h, 30), { skip: "same" }), "skipped", "실제 쓰기 전 실패는 기록(A 성공)을 바꾸지 않음");
    assert.equal(h.calls.length, n);
  }
});

test("시간 초과: 응답 없는 PATCH는 제한 시간 뒤 중단되어 failed, 대기 중이던 다음 쓰기와 POST는 진행", async () => {
  const h = fakeHub(); // 라벨 없음 → 다음 쓰기는 PATCH 404 뒤 POST
  h.hang.push("PATCH");
  const A = rd(60, 0), B = rd(61, 1);
  const pa = syncWeekMemo(A, real(h, 30));
  await tick(); // A가 PATCH 응답을 기다리는 중(바깥 호출을 이미 보냄)
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH"]);
  const pb = syncWeekMemo(B, real(h, 30)); // A 뒤에 대기
  assert.equal(await pa, "failed");
  assert.equal(h.aborted, 1);
  assert.equal(await pb, "written");
  assert.deepEqual(h.calls.map((c) => c.method), ["GET", "PATCH", "GET", "PATCH", "POST"]);
  assert.equal(h.desc, weekMemo(B));
});

test("모든 순서: A·B·A 세 호출을 네 때(예약·진행·성공 후·실패 후)와 0·1·2박자로 돌려도 마지막 값이 남고 같은 값 실제 쓰기는 한 번", async () => {
  const A = rd(60, 0), B = rd(61, 0); // 같은 확인 시각, 다른 값 → 나중 값 채택
  const MA = weekMemo(A), MB = weekMemo(B);
  const beatsOf = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  for (const when of ["예약", "다시 읽는 중", "쓰는 중", "성공 후", "실패 후"] as const) {
    for (const b1 of [0, 1, 2]) for (const b2 of [0, 1, 2]) {
      resetWeekMemoSyncForTest();
      const h = fakeHub(weekMemo(rd(40, -20)));
      const label = `${when} ${b1}/${b2}`;
      const releases: Deferred<void>[] = [];
      const ps: Promise<WeekMemoSyncOutcome>[] = [];
      if (when === "예약") {
        releases.push(h.hold("PATCH")); // 앞선 Z가 쓰는 중이라 A는 예약 상태
        ps.push(syncWeekMemo(rd(50, -10), real(h)));
        ps.push(syncWeekMemo(A, real(h)));
        await tick();
      } else if (when === "다시 읽는 중" || when === "쓰는 중") {
        releases.push(h.hold(when === "다시 읽는 중" ? "GET" : "PATCH"));
        ps.push(syncWeekMemo(A, real(h)));
        await tick(); // A가 잡힌 지점(다시 읽기 응답 대기 또는 PATCH 응답 대기)까지 감
      } else {
        if (when === "실패 후") h.status.PATCH = [500];
        assert.equal(await syncWeekMemo(A, real(h)), when === "성공 후" ? "written" : "failed", label);
      }
      const aBefore = h.writes(MA).length;
      await beatsOf(b1);
      ps.push(syncWeekMemo(B, real(h)));
      await beatsOf(b2);
      ps.push(syncWeekMemo({ ...A }, real(h)));
      for (const r of releases) r.resolve();
      await Promise.all(ps);
      await awaitWeekMemoIdle();
      assert.equal(h.desc, MA, `${label}: 마지막에 부른 A가 남음`);
      const aAfter = h.writes(MA).length - aBefore;
      if (when === "예약" || when === "다시 읽는 중" || when === "쓰는 중") {
        assert.equal(h.writes(MA).length, 1, `${label}: A 실제 쓰기 1회(합류)`);
        assert.equal(h.writes(MB).length, 0, `${label}: B는 취소·차단`);
      } else {
        assert.ok(aAfter <= 1, `${label}: A 다시 부름은 최대 한 번만 씀`);
      }
    }
  }
});

test("취소된 작업이 아직 진행 중 칸에 남은 한 박자(0·1·2박자)에 온 호출: A·B·A 셋 다 stale·쓰기 0회, 같은 값 다시 부름은 취소된 작업에 합류하지 않음", async () => {
  const A = rd(60, 0), B = rd(61, 0); // 같은 확인 시각, 다른 값
  const beatsOf = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  for (const beats of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
    // (1) 더 새 C(skip=newer)가 등록되면 A(진행 중)·B(대기)·A 다시 셋 다 stale, 쓰기 0회
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(40, -20)));
    const getA = h.hold("GET");
    const pa = syncWeekMemo(A, real(h));
    await tick();
    await beatsOf(beats);
    const pb = syncWeekMemo(B, real(h));
    const pc = syncWeekMemo(rd(70, 1), real(h), { skip: "newer" });
    getA.resolve();
    await beatsOf(beats);
    const pa2 = syncWeekMemo({ ...A }, real(h));
    assert.deepEqual(await Promise.all([pa, pb, pa2, pc]), ["stale", "stale", "stale", "skipped"], `${beats}박자`);
    assert.equal(h.writes().length, 0, `${beats}박자: 쓰기 0회`);
    // (2) A 진행 중 같은 시각 B 등록 → A는 PATCH 직전에 막힘(취소). 그 한 박자에 A를 다시 부르면 새 작업으로 A를 한 번 쓴다
    resetWeekMemoSyncForTest();
    const h2 = fakeHub(weekMemo(rd(40, -20)));
    const get2 = h2.hold("GET");
    const qa = syncWeekMemo(A, real(h2));
    await tick();
    const qb = syncWeekMemo(B, real(h2));
    get2.resolve();
    await beatsOf(beats);
    const qa2 = syncWeekMemo({ ...A }, real(h2));
    const out = await Promise.all([qa, qb, qa2]);
    await awaitWeekMemoIdle();
    assert.equal(out[2], "written", `${beats}박자: 취소된 A에 붙어 stale로 끝나지 않음`);
    assert.equal(out[1], "stale", `${beats}박자: B는 A 다시 부름에 밀림`);
    assert.equal(h2.writes(weekMemo(A)).length, 1, `${beats}박자: A 실제 쓰기 1회`);
    assert.equal(h2.writes(weekMemo(B)).length, 0);
    assert.equal(h2.desc, weekMemo(A));
    // (3) 같은 순서를 begin 바로 앞 한 곳만 기다리는 쓰기로: 막힌(취소된) A가 진행 중 칸에서 지워지기 전 박자를 확실히 지나감
    resetWeekMemoSyncForTest();
    const gateWait = deferred();
    let first = true;
    const written: WeekReading[] = [];
    const w = gatedWeekMemoWrite(async (r, g) => {
      if (first) { first = false; await gateWait.promise; }
      if (!g.begin()) return "skipped";
      written.push(r);
      return "written";
    });
    const ra = syncWeekMemo(A, w);
    const rb = syncWeekMemo(B, w);
    gateWait.resolve();
    await beatsOf(beats);
    const ra2 = syncWeekMemo({ ...A }, w);
    const out3 = await Promise.all([ra, rb, ra2]);
    await awaitWeekMemoIdle();
    assert.equal(out3[0], "stale", `${beats}박자: 막힌 A`);
    assert.equal(out3[2], "written", `${beats}박자: 취소가 정해진 A에 합류하지 않고 새로 씀`);
    // 박자가 늦으면 A가 칸에서 빠진 뒤 그때 최신이던 B가 먼저 쓰일 수 있다 — 마지막에 부른 A가 남고 A 실제 쓰기는 한 번
    assert.deepEqual(written.at(-1), A, `${beats}박자: 마지막 기록 A`);
    assert.equal(written.filter((x) => x.pct === A.pct).length, 1, `${beats}박자: A 한 번`);
  }
});

test("아주 큰 값·아주 작은 값: Infinity·NaN·잘못된 시각은 쓰기 0회 failed, Number.MAX_VALUE·소수 정밀도는 넘침 없이 값별로 다룸", async () => {
  const s = fakeStore();
  for (const bad of [
    { ...rd(60, 0), pct: Infinity }, { ...rd(60, 0), pct: -Infinity }, { ...rd(60, 0), pct: NaN },
    { ...rd(60, 0), checkedAt: "x" }, { ...rd(60, 0), resetsAt: "" }, { ...rd(60, 0), checkedAt: new Date(8.64e15 + 1).toString() },
  ]) assert.equal(await syncWeekMemo(bad as WeekReading, s.write), "failed", JSON.stringify(bad));
  assert.equal(s.calls.length, 0, "무효 값은 쓰기 0회");
  assert.equal(await syncWeekMemo(rd(60, 0), s.write), "written", "무효 값은 최신 등록도 바꾸지 않음");
  assert.equal(await syncWeekMemo({ ...rd(0, 1), pct: Number.MAX_VALUE }, s.write), "written", "MAX_VALUE도 열쇠 계산에서 넘치지 않음");
  assert.equal(await syncWeekMemo({ ...rd(0, 1), pct: Number.MIN_VALUE }, s.write), "written", "아주 작은 양수는 MAX_VALUE와 다른 값");
  assert.equal(await syncWeekMemo({ ...rd(0, 2), pct: 0.1 + 0.2 }, s.write), "written");
  assert.equal(await syncWeekMemo({ ...rd(0, 2), pct: 0.1 + 0.2 }, s.write), "reused", "같은 수는 같은 값");
  assert.equal(await syncWeekMemo({ ...rd(0, 2), pct: 0.3 }, s.write), "written", "0.1+0.2와 0.3은 다른 수 — 다른 값의 성공을 재사용하지 않음");
  assert.equal(s.calls.length, 5);
});

// ---------------------------------------------------------------- 수정 1회차(Codex 지적 1·3)

const RESET2 = new Date(T0 + 3 * 24 * 3600_000).toISOString();
const SAME_TIME_PAIRS: [string, WeekReading, WeekReading][] = [
  ["pct만 다름", rd(60, 0), rd(61, 0)],
  ["resetsAt만 다름", rd(60, 0), rd(60, 0, RESET2)],
  ["pct·resetsAt 둘 다 다름", rd(60, 0), rd(61, 0, RESET2)],
];
const failNext = (h: ReturnType<typeof fakeHub>, kind: "500" | "timeout") => { if (kind === "500") h.status.PATCH = [500]; else h.hang.push("PATCH"); };

test("같은 확인 시각 X 성공 → Y 실패 → Y 다시: 허브에 남은 X를 자기 메모로 알아보고 Y를 상한 안에서 다시 씀(pct만·resetsAt만·둘 다 × 두 순서 × 500·시간 초과)", async () => {
  for (const [name, P, Q] of SAME_TIME_PAIRS) for (const [X, Y] of [[P, Q], [Q, P]]) for (const kind of ["500", "timeout"] as const) {
    const label = `${name} ${X === P ? "P→Q" : "Q→P"} ${kind}`;
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(40, -20))); // 옛 메모가 있어 첫 쓰기는 PATCH 1회
    assert.equal(await syncWeekMemo(X, real(h, 30)), "written", label);
    assert.equal(h.desc, weekMemo(X));
    failNext(h, kind);
    assert.equal(await syncWeekMemo(Y, real(h, 30)), "failed", label);
    assert.equal(h.desc, weekMemo(X), `${label}: 실패한 Y는 허브를 못 바꿈`);
    assert.equal(await syncWeekMemo(Y, real(h, 30)), "written", `${label}: 허브의 X는 이 프로세스가 쓴 것 → Y를 다시 씀`);
    assert.equal(h.desc, weekMemo(Y), label);
    assert.equal(h.writes(weekMemo(Y)).length, 2, `${label}: Y 실제 쓰기 2회(실패 1 + 성공 1)`);
    assert.equal(await syncWeekMemo(Y, real(h, 30)), "reused", label);
    assert.equal(h.writes(weekMemo(Y)).length, 2, label);
  }
});

test("같은 확인 시각 X 성공 → Y 3회 실패 → 4번째 Y는 쓰기 0회 failed, X 다시는 허브가 이미 X라 쓰기 0회(두 순서)", async () => {
  for (const [name, P, Q] of SAME_TIME_PAIRS) for (const [X, Y] of [[P, Q], [Q, P]]) {
    const label = `${name} ${X === P ? "P→Q" : "Q→P"}`;
    resetWeekMemoSyncForTest();
    const h = fakeHub(weekMemo(rd(40, -20))); // 옛 메모가 있어 첫 쓰기는 PATCH 1회
    assert.equal(await syncWeekMemo(X, real(h)), "written", label);
    h.status.PATCH = [500, 500, 500];
    for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS; i++) assert.equal(await syncWeekMemo(Y, real(h)), "failed", `${label} ${i}`);
    assert.equal(h.writes(weekMemo(Y)).length, WEEK_MEMO_MAX_ATTEMPTS, `${label}: Y는 매번 실제로 다시 시도(자기 메모 X를 외부 값으로 오인하지 않음)`);
    const n = h.calls.length;
    assert.equal(await syncWeekMemo(Y, real(h)), "failed", `${label}: 상한`);
    assert.equal(h.calls.length, n, `${label}: 상한 뒤 바깥 호출 0`);
    assert.equal(await syncWeekMemo(X, real(h)), "skipped", `${label}: 허브가 이미 X와 글자까지 같음`);
    assert.equal(h.writes(weekMemo(X)).length, 1, label);
    assert.equal(h.desc, weekMemo(X), label);
  }
});

test("자기 메모 판단: 바깥 호출을 보낸 값만 자기 것 — 다시 읽기 실패·토큰 없음으로 못 보낸 값은 아님, 같은 시각 엔진 메모는 계속 보존", async () => {
  const X = rd(60, 0), Y = rd(61, 0), E = rd(62, 0);
  const h = fakeHub(weekMemo(rd(40, -20))); // 옛 메모가 있어 첫 쓰기는 PATCH 1회
  assert.equal(await syncWeekMemo(X, real(h)), "written");
  h.status.GET = [500];
  assert.equal(await syncWeekMemo(Y, real(h)), "failed");
  assert.equal(h.writes(weekMemo(Y)).length, 0, "다시 읽기 실패면 바깥 쓰기 0");
  h.desc = weekMemo(E); // 엔진이 같은 시각 다른 값 E를 씀(자기 메모 아님)
  assert.equal(await syncWeekMemo(Y, real(h)), "skipped", "외부 메모 E는 같은 시각이라도 덮지 않음");
  assert.equal(h.desc, weekMemo(E));
  assert.equal(await syncWeekMemo(X, real(h)), "reused", "X는 앞서 성공(마지막 실제 쓰기) → 쓰지 않고, E는 보존");
  assert.equal(h.desc, weekMemo(E));
  assert.equal(h.writes().length, 1);
});

test("boolean 쓰기 콜백: true는 written이고 그 뒤 reused, false는 failed이고 다시 시도, false 3회 뒤 상한", async () => {
  let n = 0;
  const A = rd(60, 0);
  const yes: (r: WeekReading) => Promise<boolean> = async () => { n++; return true; };
  assert.equal(await syncWeekMemo(A, yes), "written");
  assert.equal(await syncWeekMemo(A, yes), "reused");
  assert.equal(n, 1, "성공 뒤 추가 호출 0");
  assert.equal(await syncWeekMemo(rd(60, 1), yes, { skip: "same" }), "skipped", "true도 실제 쓰기 성공 기록(같은 값 same은 생략)");
  assert.equal(n, 1);
  resetWeekMemoSyncForTest();
  const plan = [false, true];
  let m = 0;
  const flaky = async (_r: WeekReading) => { m++; return plan.shift()!; };
  assert.equal(await syncWeekMemo(A, flaky), "failed");
  assert.equal(await syncWeekMemo(A, flaky), "written");
  assert.equal(await syncWeekMemo(A, flaky), "reused");
  assert.equal(m, 2);
  resetWeekMemoSyncForTest();
  let k = 0;
  const no = async (_r: WeekReading) => { k++; return false; };
  for (let i = 0; i < WEEK_MEMO_MAX_ATTEMPTS + 1; i++) assert.equal(await syncWeekMemo(A, no), "failed");
  assert.equal(k, WEEK_MEMO_MAX_ATTEMPTS, "false도 시도 횟수에 셈");
  resetWeekMemoSyncForTest();
  assert.equal(await syncWeekMemo(A, async () => { throw new Error("boom"); }), "failed", "throw는 failed");
  assert.equal(await syncWeekMemo(A, async () => true), "written", "throw 뒤 다시 시도");
});

// ---------------------------------------------------------------- gate 없는 boolean 콜백의 진행 중·실패 기록(수정 2회차)
// 위 테스트들의 fakeStore.write는 gate.begin()을 부른다. 여기서는 같은 경우를 gate를 모르는 순수 (r) => Promise<boolean>로 돈다.

test("gate 없는 boolean 콜백: A 지연 중 더 새 B(60%) same → B도 씀, 순서 A→B, 최종 B, 동시 실행 없음(A 성공·false·throw)", async () => {
  for (const end of ["ok", "fail", "throw"] as const) {
    resetWeekMemoSyncForTest();
    const s = fakeStore(rd(60, -5)); // 저장된 메모 60% 가정 → 호출자는 B를 same으로 알림
    const d = deferred<"ok" | "fail" | "throw">();
    s.plan.push(d, "ok");
    const A = rd(61, 0), B = rd(60, 1);
    const pa = syncWeekMemo(A, s.plain);
    const pb = track(syncWeekMemo(B, s.plain, { skip: "same" }));
    await tick();
    assert.equal(pb.done, false, `${end}: A가 끝나기 전에는 B도 안 끝남`);
    d.resolve(end); // A가 나중에 성공해도 B를 건너뛰지 않는다(부른 때 상태로 판단)
    assert.equal(await pa, end === "ok" ? "written" : "failed", end);
    await awaitWeekMemoIdle();
    await tick();
    assert.equal(pb.value, "written", `${end}: B는 복구 쓰기`);
    assert.deepEqual(s.calls, [A, B], end);
    assert.deepEqual(s.stored, B, `${end}: 최종 B`);
    assert.equal(s.maxRunning, 1, end);
  }
});

test("gate 없는 boolean 콜백: 같은 확인 시각 A 진행 중·성공 후·실패 후 다른 값 B same → B 씀, 최종 B(pct만·resetsAt만·둘 다 × 두 순서)", async () => {
  for (const [name, P, Q] of SAME_TIME_PAIRS) for (const [X, Y] of [[P, Q], [Q, P]]) {
    const label = `${name} ${X === P ? "P→Q" : "Q→P"}`;
    // 진행 중(X 성공·실패 각각): Y는 X에 합류하지 않고 X 뒤에 자기 쓰기
    for (const end of ["ok", "fail"] as const) {
      resetWeekMemoSyncForTest();
      const s = fakeStore(Y); // 호출자가 읽은 메모가 Y와 같은 값이라 same
      const d = deferred<"ok" | "fail">();
      s.plan.push(d, "ok");
      const px = syncWeekMemo(X, s.plain);
      const py = syncWeekMemo(Y, s.plain, { skip: "same" });
      await tick();
      d.resolve(end);
      assert.deepEqual(await Promise.all([px, py]), [end === "ok" ? "written" : "failed", "written"], `${label} 진행 중 ${end}`);
      assert.deepEqual(s.calls, [X, Y], `${label} 진행 중 ${end}`);
      assert.deepEqual(s.stored, Y, `${label} 진행 중 ${end}: 최종 Y`);
      assert.equal(s.maxRunning, 1);
    }
    // 성공 후
    resetWeekMemoSyncForTest();
    let s = fakeStore(Y);
    assert.equal(await syncWeekMemo(X, s.plain), "written", label);
    assert.equal(await syncWeekMemo(Y, s.plain, { skip: "same" }), "written", `${label} 성공 후: 허브가 X로 바뀜 → Y 다시 씀`);
    assert.deepEqual(s.stored, Y, label);
    // 실패 후(false·throw): X가 실제로 반영됐을 수 있어 Y를 생략하지 않는다
    for (const how of ["fail", "throw"] as const) {
      resetWeekMemoSyncForTest();
      s = fakeStore(Y);
      s.plan.push(how);
      assert.equal(await syncWeekMemo(X, s.plain), "failed", `${label} ${how}`);
      assert.equal(await syncWeekMemo(Y, s.plain, { skip: "same" }), "written", `${label} 실패 후 ${how}`);
      assert.deepEqual(s.calls, [X, Y], `${label} ${how}`);
      assert.deepEqual(s.stored, Y, `${label} ${how}`);
    }
  }
});

test("gate 없는 boolean 콜백: false·throw 뒤 같은 값 same은 다시 씀(앞 성공 기록이 있어도), 성공 뒤 same은 생략, 진행 중 같은 값 same은 합류", async () => {
  const A = rd(60, 0);
  for (const how of ["fail", "throw"] as const) {
    resetWeekMemoSyncForTest();
    const s = fakeStore(A);
    s.plan.push(how);
    assert.equal(await syncWeekMemo(A, s.plain), "failed", how);
    assert.equal(await syncWeekMemo(A, s.plain, { skip: "same" }), "written", `${how} 뒤 same은 다시 씀`);
    assert.deepEqual(s.calls, [A, A], how);
    // 앞 성공 기록(X)이 남은 채 다음 쓰기(Y)가 실패
    resetWeekMemoSyncForTest();
    const t = fakeStore();
    const X = rd(61, 1), Y = rd(60, 2);
    t.plan.push("ok", how, "ok");
    assert.equal(await syncWeekMemo(X, t.plain), "written");
    assert.equal(await syncWeekMemo(Y, t.plain), "failed", how);
    t.stored = Y; // 호출자가 Y와 같은 값을 읽었다고 알림(실패 응답이어도 반영됐을 수 있음)
    assert.equal(await syncWeekMemo(Y, t.plain, { skip: "same" }), "written", `${how}: 마지막 실제 쓰기 Y가 실패 → same이어도 다시 씀`);
    assert.deepEqual(t.calls, [X, Y, Y], how);
    assert.deepEqual(t.stored, Y);
    assert.equal(await syncWeekMemo({ ...Y, checkedAt: at(3) }, t.plain, { skip: "same" }), "skipped", "성공 뒤 같은 값 same은 생략");
    assert.equal(t.calls.length, 3);
  }
  // 진행 중 같은 값 same → 합류(쓰기 1회, 같은 결과), 성공·실패 각각
  for (const end of ["ok", "fail"] as const) {
    resetWeekMemoSyncForTest();
    const s = fakeStore(A);
    const d = deferred<"ok" | "fail">();
    s.plan.push(d);
    const p1 = syncWeekMemo(A, s.plain);
    const p2 = syncWeekMemo({ ...A }, s.plain, { skip: "same" });
    await tick();
    d.resolve(end);
    const out = end === "ok" ? "written" : "failed";
    assert.deepEqual(await Promise.all([p1, p2]), [out, out], end);
    assert.equal(s.calls.length, 1, `${end}: 같은 값 쓰기 1회`);
  }
});

test("gate 없는 boolean 콜백: same 먼저는 skipped·낡은 값 stale, newer는 항상 쓰기 0회, 값별 3회 상한(번갈아도), 더 새 시각은 초기화", async () => {
  // same 먼저(이 프로세스가 아직 안 씀) → skipped, 낡은 A stale, 생략은 done이 아님
  let s = fakeStore(rd(60, -5));
  const B = rd(60, 1), A = rd(61, 0);
  assert.equal(await syncWeekMemo(B, s.plain, { skip: "same" }), "skipped");
  assert.equal(await syncWeekMemo(A, s.plain), "stale");
  assert.equal(s.calls.length, 0);
  assert.equal(await syncWeekMemo(B, s.plain), "written", "생략은 done을 만들지 않음");
  // newer: 성공 뒤·실패 뒤·진행 중 모두 쓰기 0회, 엔진 C 그대로
  resetWeekMemoSyncForTest();
  s = fakeStore();
  assert.equal(await syncWeekMemo(rd(60, 1), s.plain), "written");
  const C = rd(80, 10);
  s.stored = C;
  assert.equal(await syncWeekMemo(rd(61, 2), s.plain, { skip: "newer" }), "skipped", "성공 뒤");
  s.plan.push("fail");
  assert.equal(await syncWeekMemo(rd(62, 3), s.plain), "failed");
  s.stored = C;
  assert.equal(await syncWeekMemo(rd(63, 4), s.plain, { skip: "newer" }), "skipped", "실패 뒤");
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.stored, C);
  // 값별 3회 상한, 두 순서
  const P = rd(60, 0), Q = rd(61, 0);
  for (const [X, Y] of [[P, Q], [Q, P]]) {
    resetWeekMemoSyncForTest();
    const t = fakeStore();
    t.plan.push("fail", "fail", "fail", "fail", "ok");
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(X, t.plain), "failed");
    assert.equal(await syncWeekMemo(Y, t.plain), "failed");
    assert.equal(await syncWeekMemo(X, t.plain), "failed");
    assert.equal(await syncWeekMemo(X, t.plain, { skip: "same" }), "failed", "same이어도 상한");
    assert.equal(t.calls.length, 4, "X는 4번째 시도를 하지 않음");
    assert.equal(await syncWeekMemo({ ...X, checkedAt: at(1) }, t.plain), "written", "더 새 checkedAt은 0부터");
    assert.equal(t.calls.length, 5);
  }
});
