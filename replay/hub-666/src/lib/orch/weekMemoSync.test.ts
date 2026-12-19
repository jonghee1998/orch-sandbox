// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다.
//   쓰기 실패 → 다음 요청에서 다시(같은 값은 첫 시도 포함 최대 3번), 한 번에 하나씩 순서대로, 낡은 값은 새 값을 덮지 않음,
//   쓰기 직전 허브를 다시 읽어 더 새 값(엔진 기록)은 보존, 확인할 수 없으면 쓰지 않음.
// 날짜는 고정값(2026-12)만, 토큰은 기존 가짜 값만 쓴다.
import assert from "node:assert/strict";
import test from "node:test";
import { HUB_REPO, WEEKLY_MEMO_LABEL, weekMemo, type WeekReading } from "./weeklyLock";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoSyncOutcome } from "./weekMemoSync";
import { writeWeekMemo } from "./github";

const BASE = Date.parse("2026-12-18T00:00:00.000Z");
const RESET = "2026-12-21T06:00:00.000Z";
/** pct, 확인 시각(BASE+분) */
const R = (pct: number, min: number, resetsAt = RESET): WeekReading => ({ pct, resetsAt, checkedAt: new Date(BASE + min * 60_000).toISOString() });
const key = (r: WeekReading) => `${r.pct}|${Date.parse(r.resetsAt)}`;

type Deferred<T> = { p: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const p = new Promise<T>((r) => { resolve = r; });
  return { p, resolve };
}
const tick = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

type Step = boolean | "throw" | Deferred<boolean>;
/** 가짜 쓰기: 실제 바깥 호출을 시작하는 순간 ctx.proceed()를 부르는 writeWeekMemo 와 같은 약속을 지킨다. */
function writer(plan: Step[] = []) {
  const s = { calls: [] as WeekReading[], stored: null as WeekReading | null, running: 0, max: 0 };
  const write = async (r: WeekReading, ctx: { proceed: () => boolean }) => {
    if (!ctx.proceed()) return "skipped" as const;
    s.calls.push(r);
    s.running++;
    s.max = Math.max(s.max, s.running);
    try {
      const step = plan.length ? plan.shift()! : true;
      if (step === "throw") throw new Error("boom");
      const ok = typeof step === "boolean" ? step : await step.p;
      if (ok) s.stored = r;
      return ok;
    } finally {
      s.running--;
    }
  };
  return { s, write };
}

/** settle 됐는지 보는 표시 */
function track<T>(p: Promise<T>) {
  const t = { settled: false, value: undefined as T | undefined, p };
  p.then((v) => { t.settled = true; t.value = v; });
  return t;
}

test.beforeEach(() => resetWeekMemoSyncForTest());

test("재시도: 실패 뒤 같은 값은 다시 쓰고, 성공 뒤에는 write 0회 reused", async () => {
  const w = writer([false, true]);
  const a = R(61, 0);
  assert.equal(await syncWeekMemo(a, w.write), "failed");
  assert.equal(await syncWeekMemo(a, w.write), "written");
  assert.equal(w.s.calls.length, 2);
  assert.equal(await syncWeekMemo(a, w.write), "reused");
  assert.equal(w.s.calls.length, 2, "성공 뒤 추가 호출 0");
  assert.deepEqual(w.s.stored, a);
});

test("상한: false 3회 뒤 4번째는 write 0회 failed, 더 새 checkedAt이면 다시 3회", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const w = writer([false, false, false]);
  const a = R(61, 0);
  for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(a, w.write), "failed");
  assert.equal(w.s.calls.length, 3);
  assert.equal(await syncWeekMemo(a, w.write), "failed");
  assert.equal(w.s.calls.length, 3, "4번째는 write 0회");
  const a2 = R(61, 1); // 같은 값, 더 새 확인 시각
  assert.equal(await syncWeekMemo(a2, w.write), "written");
  assert.equal(w.s.calls.length, 4, "새 checkedAt은 횟수 새로 시작");
  assert.deepEqual(weekMemoSyncStateForTest().attempts, { [key(a2)]: 1 });
});

test("throw는 failed이고 다음 호출에서 재시도", async () => {
  const w = writer(["throw", true]);
  const a = R(61, 0);
  assert.equal(await syncWeekMemo(a, w.write), "failed");
  assert.equal(await syncWeekMemo(a, w.write), "written");
  assert.equal(w.s.calls.length, 2);
});

test("겹침: 같은 값 동시 두 호출은 write 1회, 둘 다 written", async () => {
  const d = deferred<boolean>();
  const w = writer([d]);
  const a = R(61, 0);
  const both = Promise.all([syncWeekMemo(a, w.write), syncWeekMemo({ ...a }, w.write)]);
  await tick();
  d.resolve(true);
  assert.deepEqual(await both, ["written", "written"]);
  assert.equal(w.s.calls.length, 1);
});

test("순서: 낡은 A 쓰기가 지연된 채 새 B가 오면 A→B 순서로 하나씩, 최종 B", async () => {
  const d = deferred<boolean>();
  const w = writer([d, true]);
  const a = R(61, 0), b = R(62, 1);
  const pa = syncWeekMemo(a, w.write);
  await tick(); // A 의 write 가 시작되어 지연 중
  const pb = syncWeekMemo(b, w.write);
  await tick();
  assert.deepEqual(w.s.calls, [a], "B는 A가 끝날 때까지 시작하지 않음");
  d.resolve(true);
  assert.equal(await pa, "written");
  assert.equal(await pb, "written");
  assert.deepEqual(w.s.calls, [a, b]);
  assert.deepEqual(w.s.stored, b, "마지막 기록 = B");
  assert.equal(w.s.max, 1, "동시에 실행된 적 없음");
});

test("낡은 값 배제: B 뒤 A는 stale, 대기 중 A는 B가 오면 write 없이 stale, B 횟수 그대로", async () => {
  {
    const w = writer();
    const a = R(61, 0), b = R(62, 1);
    assert.equal(await syncWeekMemo(b, w.write), "written");
    assert.equal(await syncWeekMemo(a, w.write), "stale");
    assert.equal(w.s.calls.length, 1);
    assert.deepEqual(w.s.stored, b);
    assert.equal(await syncWeekMemo({ ...a, checkedAt: "not-a-date" }, w.write), "stale", "확인 시각을 못 읽으면 쓰지 않음");
    assert.equal(w.s.calls.length, 1);
  }
  resetWeekMemoSyncForTest();
  {
    const d = deferred<boolean>();
    const w = writer([d, true]);
    const z = R(60, -1), a = R(61, 0), b = R(62, 1);
    const pz = syncWeekMemo(z, w.write);
    await tick(); // z 의 write 가 시작되어 지연 중
    const pa = track(syncWeekMemo(a, w.write)); // z 뒤에서 대기(아직 write 전)
    const pb = syncWeekMemo(b, w.write);
    await tick();
    d.resolve(true);
    assert.equal(await pz, "written");
    assert.equal(await pb, "written");
    assert.equal(await pa.p, "stale");
    assert.deepEqual(w.s.calls, [z, b], "대기 중이던 A는 write 없이 취소");
  }
  resetWeekMemoSyncForTest();
  {
    const w = writer([false, false, false]);
    const a = R(61, 0), b = R(62, 1);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(b, w.write), "failed");
    assert.equal(await syncWeekMemo(a, w.write), "stale");
    const st = weekMemoSyncStateForTest();
    assert.deepEqual(st.attempts, { [key(b)]: 3 }, "B의 시도 횟수 그대로");
    assert.equal(st.cur, Date.parse(b.checkedAt));
    assert.equal(await syncWeekMemo(b, w.write), "failed");
    assert.equal(w.s.calls.length, 3, "A도 B도 더 쓰지 않음");
  }
});

test("stale도 최신 쓰기를 기다림: B 성공·실패 각각 뒤에 settle", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    const w = writer([d]);
    const a = R(61, 0), b = R(62, 1);
    const pb = syncWeekMemo(b, w.write);
    const pa = track(syncWeekMemo(a, w.write));
    await tick();
    assert.equal(pa.settled, false, "B 쓰기가 풀리기 전에는 settle 안 함");
    d.resolve(ok);
    assert.equal(await pb, ok ? "written" : "failed");
    assert.equal(await pa.p, "stale");
    assert.deepEqual(w.s.calls, [b]);
  }
});

test("awaitWeekMemoIdle: 지연 중엔 기다리고 성공·실패 뒤 settle, 쓰기 없으면 바로", async () => {
  const idle0 = track(awaitWeekMemoIdle());
  await tick(1);
  assert.equal(idle0.settled, true, "쓰기가 없으면 바로");
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d1 = deferred<boolean>();
    const w = writer([d1]);
    void syncWeekMemo(R(61, 0), w.write);
    const idle = track(awaitWeekMemoIdle()); // 예약만 된(아직 시작 전) 쓰기도 기다린다
    await tick();
    assert.equal(idle.settled, false);
    d1.resolve(ok);
    await idle.p;
    assert.equal(idle.settled, true);
    assert.equal(w.s.calls.length, 1);
  }
});

test("awaitWeekMemoIdle: 호출 시점의 쓰기만 기다림 — 뒤에 들어온 B 가 지연돼도 A 가 끝나면 settle(성공·실패)", async () => {
  for (const ok of [true, false]) {
    // (1) A 진행 중 대기 → 더 새 B 등록·지연 → A 만 끝나도 대기는 끝난다
    resetWeekMemoSyncForTest();
    {
      const dA = deferred<boolean>(), dB = deferred<boolean>();
      const w = writer([dA, dB]);
      const a = R(61, 0), b = R(62, 1);
      const pa = syncWeekMemo(a, w.write);
      await tick();
      const idle = track(awaitWeekMemoIdle());
      const pb = track(syncWeekMemo(b, w.write));
      await tick();
      assert.equal(idle.settled, false, `ok=${ok}: A 가 끝나기 전`);
      dA.resolve(ok);
      assert.equal(await pa, ok ? "written" : "failed");
      await tick();
      assert.equal(idle.settled, true, `ok=${ok}: 뒤에 들어온 B 를 기다리지 않음`);
      assert.equal(pb.settled, false, "B 는 아직 지연 중");
      assert.deepEqual(w.s.calls, [a, b]);
      const idle2 = track(awaitWeekMemoIdle()); // 이제 부르면 B 를 기다린다
      await tick();
      assert.equal(idle2.settled, false);
      dB.resolve(true);
      assert.equal(await pb.p, "written");
      await idle2.p;
      assert.deepEqual(w.s.stored, b);
    }
    // (2) X 실행 중 + A 대기 칸에서 대기 → 더 새 B 가 A 를 취소하고 대기 칸에 → X 가 끝나면 대기는 끝난다(B 지연과 무관)
    resetWeekMemoSyncForTest();
    {
      const dX = deferred<boolean>(), dB = deferred<boolean>();
      const w = writer([dX, dB]);
      const x = R(50, -1), a = R(61, 0), b = R(62, 1);
      const px = syncWeekMemo(x, w.write);
      await tick();
      const pa = track(syncWeekMemo(a, w.write));
      const idle = track(awaitWeekMemoIdle());
      const pb = track(syncWeekMemo(b, w.write));
      await tick();
      assert.equal(idle.settled, false);
      dX.resolve(ok);
      await px;
      await tick();
      assert.equal(pa.value, "stale");
      assert.equal(idle.settled, true, `ok=${ok}: 대신 들어온 B 를 기다리지 않음`);
      assert.equal(pb.settled, false);
      dB.resolve(true);
      assert.equal(await pb.p, "written");
      assert.deepEqual(w.s.calls, [x, b]);
    }
  }
  // (3) 기다림이 끝난 뒤 부른 쪽이 다음 일을 하기 전(await 0·1·2) 새 쓰기가 들어오면 그건 다음 대기가 기다린다
  for (const k of [0, 1, 2]) {
    resetWeekMemoSyncForTest();
    const dA = deferred<boolean>(), dC = deferred<boolean>();
    const w = writer([dA, dC]);
    void syncWeekMemo(R(61, 0), w.write);
    const idle = awaitWeekMemoIdle();
    await tick();
    dA.resolve(true);
    await idle;
    for (let i = 0; i < k; i++) await Promise.resolve();
    const pc = syncWeekMemo(R(62, 1), w.write);
    const idle2 = track(awaitWeekMemoIdle());
    await tick();
    assert.equal(idle2.settled, false, `k=${k}: 새 쓰기를 기다림`);
    dC.resolve(true);
    assert.equal(await pc, "written");
    await idle2.p;
    assert.equal(w.s.calls.length, 2);
  }
});

test("stale·skip 대기도 부른 때의 쓰기까지만: 뒤에 들어온 더 새 쓰기가 지연돼도 settle", async () => {
  for (const ok of [true, false]) {
    // (a) 낡은 값 stale: B 실행 중 낡은 A → 더 새 C 등록·지연 → B 가 끝나면 A 는 stale
    resetWeekMemoSyncForTest();
    {
      const dB = deferred<boolean>(), dC = deferred<boolean>();
      const w = writer([dB, dC]);
      const a = R(61, 0), b = R(62, 1), c = R(63, 2);
      const pb = syncWeekMemo(b, w.write);
      await tick();
      const pa = track(syncWeekMemo(a, w.write));
      const pc = track(syncWeekMemo(c, w.write));
      await tick();
      assert.equal(pa.settled, false);
      dB.resolve(ok);
      await pb;
      await tick();
      assert.equal(pa.value, "stale", `ok=${ok}: C 지연과 무관하게 settle`);
      assert.equal(pc.settled, false);
      dC.resolve(true);
      assert.equal(await pc.p, "written");
      assert.deepEqual(w.s.calls, [b, c]);
    }
    // (b) skip="newer": B 실행 중 N(newer) → 더 새 C 등록·지연 → B 가 끝나면 N 은 skipped
    resetWeekMemoSyncForTest();
    {
      const dB = deferred<boolean>(), dC = deferred<boolean>();
      const w = writer([dB, dC]);
      const b = R(62, 1), n = R(64, 2), c = R(63, 3);
      const pb = syncWeekMemo(b, w.write);
      await tick();
      const pn = track(syncWeekMemo(n, w.write, { skip: "newer" }));
      const pc = track(syncWeekMemo(c, w.write));
      await tick();
      assert.equal(pn.settled, false);
      dB.resolve(ok);
      await pb;
      await tick();
      assert.equal(pn.value, "skipped", `ok=${ok}`);
      assert.equal(pc.settled, false);
      dC.resolve(true);
      assert.equal(await pc.p, "written");
      assert.deepEqual(w.s.calls, [b, c], "newer 는 쓰지 않음");
    }
    // (c) skip="same"(쓴 적 없음): A 가 다시 읽는 중 S(same) → 더 새 C 등록·지연 → A 가 끝나면 S 는 skipped
    resetWeekMemoSyncForTest();
    {
      const gate = deferred<void>(), dC = deferred<boolean>();
      const calls: WeekReading[] = [];
      const write = async (r: WeekReading, ctx: { proceed: () => boolean }) => {
        if (calls.length === 0) await gate.p; // 첫 작업은 다시 읽는 중
        if (!ctx.proceed()) return "skipped" as const;
        calls.push(r);
        return r.pct === 63 ? dC.p : ok;
      };
      const a = R(61, 0), s = R(60, 1), c = R(63, 2);
      const pa = track(syncWeekMemo(a, write));
      await tick();
      const ps = track(syncWeekMemo(s, write, { skip: "same" }));
      const pc = track(syncWeekMemo(c, write));
      await tick();
      assert.equal(ps.settled, false);
      gate.resolve();
      await tick();
      assert.equal(pa.value, "stale");
      assert.equal(ps.value, "skipped", `ok=${ok}: C 지연과 무관하게 settle`);
      assert.equal(pc.settled, false);
      dC.resolve(true);
      assert.equal(await pc.p, "written");
      assert.deepEqual(calls, [c]);
    }
  }
});

test("빈 일꾼에 낡은 A·새 B 를 await 없이 연속 등록 → A stale, B 만 씀(값 같음·다름, 인자 1·2개, 같은 시각 다른 값도)", async () => {
  const pairs: [string, WeekReading, WeekReading][] = [
    ["값 다름", R(61, 0), R(62, 1)],
    ["값 같음", R(61, 0), R(61, 1)],
    ["같은 시각 다른 값", R(61, 0), R(62, 0)],
  ];
  for (const [name, a, b] of pairs) {
    for (const arity of [1, 2]) {
      for (const k of [0, 1, 2]) {
        resetWeekMemoSyncForTest();
        const label = `${name} 인자${arity} await×${k}`;
        const s = { calls: [] as WeekReading[], stored: null as WeekReading | null, running: 0, max: 0 };
        const body = async (r: WeekReading) => {
          s.calls.push(r);
          s.running++;
          s.max = Math.max(s.max, s.running);
          await Promise.resolve();
          s.stored = r;
          s.running--;
          return true;
        };
        const w1 = (r: WeekReading) => body(r);
        const w2 = async (r: WeekReading, ctx: { proceed: () => boolean }) => (ctx.proceed() ? body(r) : ("skipped" as const));
        const write = arity === 1 ? w1 : w2;
        const pa = syncWeekMemo(a, write);
        for (let i = 0; i < k; i++) await Promise.resolve();
        const pb = syncWeekMemo(b, write);
        const [oa, ob] = await Promise.all([pa, pb]);
        assert.equal(ob, "written", label);
        assert.deepEqual(s.stored, b, `${label}: 마지막 기록 = B`);
        assert.deepEqual(s.calls[s.calls.length - 1], b, `${label}: B 뒤에 A 쓰기 없음`);
        assert.equal(s.max, 1, `${label}: 동시 실행 없음`);
        if (k === 0) {
          assert.equal(oa, "stale", `${label}: 실행 직전 최신 검사`);
          assert.deepEqual(s.calls, [b], `${label}: A write 0회`);
        } else {
          assert.ok(oa === "stale" || oa === "written", `${label}: ${oa}`);
          assert.equal(s.calls.length, oa === "written" ? 2 : 1, label);
        }
      }
    }
  }
  // 역순: 새 B 다음 낡은 A → A 는 stale, B 만
  for (const arity of [1, 2]) {
    resetWeekMemoSyncForTest();
    const calls: WeekReading[] = [];
    const w1 = async (r: WeekReading) => { calls.push(r); return true; };
    const w2 = async (r: WeekReading, ctx: { proceed: () => boolean }) => (ctx.proceed() ? w1(r) : ("skipped" as const));
    const a = R(61, 0), b = R(62, 1);
    const write = arity === 1 ? w1 : w2;
    const pb = syncWeekMemo(b, write);
    const pa = syncWeekMemo(a, write);
    assert.deepEqual(await Promise.all([pb, pa]), ["written", "stale"], `역순 인자${arity}`);
    assert.deepEqual(calls, [b]);
  }
});

test("skip=same (i): 생략 뒤 낡은 A는 stale, 생략은 done을 만들지 않음", async () => {
  const w = writer();
  const a = R(61, 0), b = R(60, 1); // 허브 메모는 60%라고 가정
  assert.equal(await syncWeekMemo(b, w.write, { skip: "same" }), "skipped");
  assert.equal(w.s.calls.length, 0);
  assert.equal(await syncWeekMemo(a, w.write), "stale");
  assert.equal(w.s.calls.length, 0);
  assert.equal(weekMemoSyncStateForTest().done.length, 0, "생략은 done 아님");
  assert.equal(await syncWeekMemo(b, w.write), "written", "skip 없이 넣으면 reused 가 아니라 씀");
  assert.equal(w.s.calls.length, 1);
});

test("skip=same (ii)(iii): A 지연 중·성공 뒤에 온 B(same)도 쓴다", async () => {
  {
    const d = deferred<boolean>();
    const w = writer([d, true]);
    const a = R(61, 0), b = R(60, 1);
    const pa = syncWeekMemo(a, w.write);
    await tick();
    const pb = syncWeekMemo(b, w.write, { skip: "same" });
    d.resolve(true); // A 가 나중에 성공해도 B 를 건너뛰지 않음(부른 때의 상태로 판단)
    assert.equal(await pa, "written");
    assert.equal(await pb, "written");
    assert.deepEqual(w.s.calls, [a, b]);
    assert.deepEqual(w.s.stored, b);
  }
  resetWeekMemoSyncForTest();
  {
    const w = writer();
    const a = R(61, 0), b = R(60, 1);
    assert.equal(await syncWeekMemo(a, w.write), "written");
    assert.equal(await syncWeekMemo(b, w.write, { skip: "same" }), "written", "lastIssued(A)와 값이 다름");
    assert.deepEqual(w.s.stored, b);
  }
});

test("skip=same (iv): 복구 쓰기 실패 뒤 같은 B(same)는 다시 쓰고, 진행 중이면 합류", async () => {
  {
    const w = writer([true, false, true]);
    const a = R(61, 0), b = R(60, 1);
    assert.equal(await syncWeekMemo(a, w.write), "written");
    assert.equal(await syncWeekMemo(b, w.write, { skip: "same" }), "failed");
    assert.equal(weekMemoSyncStateForTest().lastOk, false);
    assert.equal(await syncWeekMemo(b, w.write, { skip: "same" }), "written", "lastOk=false 면 생략하지 않음");
    assert.equal(w.s.calls.length, 3);
    assert.deepEqual(w.s.stored, b);
  }
  resetWeekMemoSyncForTest();
  {
    const d = deferred<boolean>();
    const w = writer([d]);
    const b = R(60, 1);
    const p1 = syncWeekMemo(b, w.write);
    await tick();
    assert.equal(weekMemoSyncStateForTest().lastOk, null, "진행 중");
    const p2 = track(syncWeekMemo(b, w.write, { skip: "same" }));
    await tick();
    assert.equal(p2.settled, false, "진행 중 쓰기를 성공으로 치고 먼저 끝내지 않음");
    d.resolve(true);
    assert.equal(await p1, "written");
    assert.equal(await p2.p, "written", "같은 쓰기에 합류");
    assert.equal(w.s.calls.length, 1);
  }
});

test("skip=newer (v): 쓴 적이 있어도 항상 write 0회, 엔진 값 C 그대로", async () => {
  const w = writer([true, false]);
  const a = R(60, 0), b = R(61, 1), c = R(80, 2);
  assert.equal(await syncWeekMemo(a, w.write), "written");
  w.s.stored = c; // 엔진이 더 새 값을 기록
  assert.equal(await syncWeekMemo(b, w.write, { skip: "newer" }), "skipped");
  assert.equal(w.s.calls.length, 1);
  assert.deepEqual(w.s.stored, c);
  // 마지막 쓰기가 실패(lastOk=false)여도, 쓴 적이 없어도 newer 는 쓰지 않는다
  assert.equal(await syncWeekMemo(R(62, 3), w.write), "failed");
  assert.equal(await syncWeekMemo(R(63, 4), w.write, { skip: "newer" }), "skipped");
  resetWeekMemoSyncForTest();
  assert.equal(await syncWeekMemo(R(64, 5), w.write, { skip: "newer" }), "skipped");
  assert.equal(w.s.calls.length, 2);
  assert.deepEqual(w.s.stored, c);
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 각각 B 취소, 최종 C, 횟수", async () => {
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d = deferred<boolean>();
    const w = writer([d, true]);
    const a = R(61, 0), b = R(62, 1), c = R(63, 2);
    const pa = syncWeekMemo(a, w.write);
    await tick(); // A 진행 중
    const pb = syncWeekMemo(b, w.write);
    const pc = syncWeekMemo(c, w.write);
    await tick();
    d.resolve(ok);
    assert.equal(await pa, ok ? "written" : "failed");
    assert.equal(await pb, "stale");
    assert.equal(await pc, "written");
    assert.deepEqual(w.s.calls, [a, c], "B 는 쓰지 않음");
    assert.deepEqual(w.s.stored, c);
    const st = weekMemoSyncStateForTest();
    assert.deepEqual(st.attempts, { [key(c)]: 1 });
    assert.deepEqual(st.done, [key(c)]);
    assert.deepEqual(st.lastIssued, c);
    assert.equal(st.lastOk, true);
  }
});

test("같은 확인 시각 다른 값: 진행 중·성공 후·실패 후 × 두 순서, 나중 값 채택", async () => {
  for (const [first, second] of [[R(61, 0), R(62, 0)], [R(62, 0), R(61, 0)]]) {
    for (const phase of ["inflight", "after-ok", "after-fail"] as const) {
      resetWeekMemoSyncForTest();
      const d = deferred<boolean>();
      const w = writer(phase === "inflight" ? [d, true] : [phase === "after-ok", true]);
      let p1: Promise<WeekMemoSyncOutcome>;
      if (phase === "inflight") {
        p1 = syncWeekMemo(first, w.write);
        await tick();
      } else {
        p1 = Promise.resolve(await syncWeekMemo(first, w.write));
      }
      const p2 = syncWeekMemo(second, w.write);
      if (phase === "inflight") {
        await tick();
        assert.equal(w.s.calls.length, 1, "다른 값은 진행 중 쓰기에 합류하지 않고 기다림");
        d.resolve(true);
      }
      assert.equal(await p1, phase === "after-fail" ? "failed" : "written", phase);
      assert.equal(await p2, "written", `${phase}: 다른 값을 성공으로 재사용하지 않음`);
      assert.deepEqual(w.s.calls, [first, second], phase);
      assert.deepEqual(w.s.stored, second, `${phase}: 나중에 등록된 값이 남음`);
      assert.deepEqual(weekMemoSyncStateForTest().attempts, { [key(first)]: 1, [key(second)]: 1 }, `${phase}: 횟수는 값별로 따로`);
      // 다시 첫 값: 허브 메모가 second 로 바뀌었으니 첫 값의 예전 성공을 재사용하지 않고 다시 쓴다
      assert.equal(await syncWeekMemo(first, w.write), "written", `${phase}: 첫 값 다시`);
      assert.deepEqual(w.s.stored, first, `${phase}: 마지막에 부른 값이 남음`);
    }
  }
});

test("같은 checkedAt 값별 시도 횟수: A 3회 실패→B→A는 더 안 씀(역순도), 새 checkedAt 초기화", async () => {
  for (const [x, y] of [[R(61, 0), R(62, 0)], [R(62, 0), R(61, 0)]]) {
    resetWeekMemoSyncForTest();
    const w = writer([false, false, false, true]);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(x, w.write), "failed");
    assert.equal(await syncWeekMemo(y, w.write), "written");
    assert.equal(await syncWeekMemo(x, w.write), "failed", "A↔B 번갈아도 상한을 넘지 않음");
    assert.equal(w.s.calls.filter((r) => r.pct === x.pct).length, 3);
    const x2 = { ...x, checkedAt: R(0, 1).checkedAt };
    assert.equal(await syncWeekMemo(x2, w.write), "written", "더 새 checkedAt 은 초기화");
    assert.deepEqual(weekMemoSyncStateForTest().attempts, { [key(x2)]: 1 });
  }
});

test("취소된 예약의 한 박자: 취소가 정해진 작업에는 합류하지 않음(A·B·A × await 0·1·2)", async () => {
  for (const k of [0, 1, 2]) {
    const pause = async () => { for (let i = 0; i < k; i++) await Promise.resolve(); };
    // (1) #702 모양: X 가 일꾼을 잡은 동안 A·B·A 예약, 그 뒤 더 새 C → A·B·A 셋 다 stale, 쓰기 0
    resetWeekMemoSyncForTest();
    {
      const d = deferred<boolean>();
      const w = writer([d]);
      const x = R(50, -1), a = R(61, 0), b = R(62, 0), c = R(63, 1);
      const px = syncWeekMemo(x, w.write);
      await pause();
      const p1 = syncWeekMemo(a, w.write);
      await pause();
      const p2 = syncWeekMemo(b, w.write);
      await pause();
      const p3 = syncWeekMemo(a, w.write);
      await pause();
      const pc = syncWeekMemo(c, w.write);
      d.resolve(true);
      assert.deepEqual(await Promise.all([p1, p2, p3]), ["stale", "stale", "stale"], `k=${k}`);
      assert.equal(await px, "written");
      assert.equal(await pc, "written");
      assert.deepEqual(w.s.calls, [x, c], `k=${k}: A·B 쓰기 0회`);
    }
    // (2) A 가 바깥 호출 전(다시 읽는 중)에 B 로 취소된 뒤 한 박자 안에 A 다시 → 취소된 A 에 붙지 않고 새로 한 번 씀
    resetWeekMemoSyncForTest();
    {
      const gate = deferred<void>();
      const s = { calls: [] as WeekReading[] };
      const write = async (r: WeekReading, ctx: { proceed: () => boolean }) => {
        await gate.p; // 다시 읽는 중
        if (!ctx.proceed()) return "skipped" as const;
        s.calls.push(r);
        return true;
      };
      const a = R(61, 0), b = R(62, 0);
      const p1 = syncWeekMemo(a, write);
      await pause();
      const p2 = syncWeekMemo(b, write);
      await pause();
      const p3 = syncWeekMemo(a, write);
      gate.resolve();
      assert.deepEqual(await Promise.all([p1, p2, p3]), ["stale", "stale", "written"], `k=${k}`);
      assert.deepEqual(s.calls, [a], `k=${k}: 마지막 A 만 한 번`);
    }
  }
});

test("인자 1개 write(proceed 안 부름): 호출 순간을 실제 쓰기로 기록 — 진행 중 A 뒤 B(same) 복구, 실패 뒤 same 재시도", async () => {
  /** 명세 모양 그대로의 write: (r) => Promise<boolean>, ctx 를 받지 않음 */
  function plain(plan: Step[] = []) {
    const s = { calls: [] as WeekReading[], stored: null as WeekReading | null };
    const write = async (r: WeekReading) => {
      s.calls.push(r);
      const step = plan.length ? plan.shift()! : true;
      if (step === "throw") throw new Error("boom");
      const ok = typeof step === "boolean" ? step : await step.p;
      if (ok) s.stored = r;
      return ok;
    };
    return { s, write };
  }
  {
    const d = deferred<boolean>();
    const w = plain([d, true]);
    const a = R(61, 0), b = R(60, 1); // 허브 메모 60% 가정
    const pa = syncWeekMemo(a, w.write);
    await tick();
    assert.equal(weekMemoSyncStateForTest().lastOk, null, "진행 중인 A 가 쓰기 기록에 있음");
    const pb = syncWeekMemo(b, w.write, { skip: "same" });
    d.resolve(true);
    assert.deepEqual([await pa, await pb], ["written", "written"], "A 가 메모를 61% 로 바꿨으니 B 로 복구");
    assert.deepEqual(w.s.calls, [a, b]);
    assert.deepEqual(w.s.stored, b, "최종 60%");
  }
  resetWeekMemoSyncForTest();
  {
    const w = plain([false, true]);
    const a = R(61, 0);
    assert.equal(await syncWeekMemo(a, w.write), "failed");
    assert.equal(weekMemoSyncStateForTest().lastOk, false);
    assert.equal(await syncWeekMemo(a, w.write, { skip: "same" }), "written", "실패 뒤 same 은 생략하지 않고 다시 씀");
    assert.equal(w.s.calls.length, 2);
  }
  resetWeekMemoSyncForTest();
  {
    const w = plain(["throw", true]);
    const a = R(61, 0);
    assert.equal(await syncWeekMemo(a, w.write), "failed");
    assert.equal(await syncWeekMemo(a, w.write, { skip: "same" }), "written", "throw 도 실패로 기록");
    assert.equal(w.s.calls.length, 2);
  }
});

test("경계: 아주 큰·작은 값 — 최대 날짜·그 너머(NaN)·pct 소수 정밀도·Number.MAX_VALUE", async () => {
  const w = writer();
  // 확인 시각: JS 최대 날짜(8.64e15ms)는 정상 등록, 그 너머는 숫자로 못 읽어 쓰지 않음
  const max = { pct: 10, resetsAt: RESET, checkedAt: "+275760-09-13T00:00:00.000Z" };
  assert.equal(Date.parse(max.checkedAt), 8.64e15);
  assert.equal(await syncWeekMemo({ ...max, checkedAt: "+275760-09-13T00:00:00.001Z" }, w.write), "stale");
  assert.equal(w.s.calls.length, 0);
  assert.equal(await syncWeekMemo(max, w.write), "written");
  assert.equal(await syncWeekMemo(R(11, 0), w.write), "stale", "최대 날짜보다 이전은 낡은 값");
  assert.equal(w.s.calls.length, 1);
  // pct: 메모 글자(0.1 단위 반올림, 0~100)가 같으면 같은 값 — 0.1+0.2 와 0.3, MAX_VALUE 와 100, 1e-300 과 0
  resetWeekMemoSyncForTest();
  const t = R(0, 0).checkedAt;
  for (const [x, y] of [[0.1 + 0.2, 0.3], [Number.MAX_VALUE, 100], [1e-300, 0]]) {
    resetWeekMemoSyncForTest();
    const ww = writer();
    const rx = { pct: x, resetsAt: RESET, checkedAt: t }, ry = { pct: y, resetsAt: RESET, checkedAt: t };
    assert.equal(weekMemo(rx), weekMemo(ry), `${x}/${y}: 메모 글자 같음`);
    assert.equal(await syncWeekMemo(rx, ww.write), "written");
    assert.equal(await syncWeekMemo(ry, ww.write), "reused", `${x}/${y}: 같은 값으로 봄(다시 쓰지 않음)`);
    assert.equal(await syncWeekMemo(ry, ww.write, { skip: "same" }), "skipped");
    assert.equal(ww.s.calls.length, 1);
  }
});

// ---------------------------------------------------------------- 실제 writeWeekMemo + 가짜 GitHub(바깥 요청만 흉내)

const ENV = { ORCH_GITHUB_TOKEN: "ghp_test_write_token" };
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
type HubCall = { method: string; path: string; body?: string };
type Hook = (method: string) => Promise<Response | void> | Response | void;

function fakeHub(desc?: string) {
  const h = {
    desc: desc as string | undefined,
    calls: [] as HubCall[],
    aborted: 0,
    before: null as Hook | null, // 바깥 요청을 받기 전(응답을 바꾸거나 늦춤)
    after: null as ((method: string) => Promise<void> | void) | null, // 쓰기를 반영한 뒤 응답 전
  };
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    h.calls.push({ method, path: u.pathname, body: init?.body ? String(init.body) : undefined });
    const signal = init?.signal ?? undefined;
    const abortable = <T,>(p: Promise<T>) => new Promise<T>((resolve, reject) => {
      if (signal?.aborted) { h.aborted++; reject(signal.reason); return; }
      signal?.addEventListener("abort", () => { h.aborted++; reject(signal.reason); }, { once: true });
      p.then(resolve, reject);
    });
    const pre = h.before?.(method);
    const got = pre instanceof Promise ? await abortable(pre) : pre;
    if (got instanceof Response) return got;
    let res: Response;
    if (u.pathname === MEMO_PATH && method === "GET") res = h.desc == null ? json(404, { message: "Not Found" }) : json(200, { name: WEEKLY_MEMO_LABEL, description: h.desc });
    else if (u.pathname === MEMO_PATH && method === "PATCH") {
      if (h.desc == null) return json(404, { message: "Not Found" });
      h.desc = JSON.parse(String(init!.body)).description;
      res = json(200, {});
    } else if (u.pathname === `/repos/${HUB_REPO}/labels` && method === "POST") {
      h.desc = JSON.parse(String(init!.body)).description;
      res = json(201, {});
    } else return json(404, {});
    const post = h.after?.(method);
    if (post instanceof Promise) await abortable(post);
    return res;
  }) as typeof fetch;
  const writes = () => h.calls.filter((c) => c.method === "PATCH" || c.method === "POST");
  return { h, f, writes };
}
/** 응답이 없는 요청(가짜 fetch 가 signal 을 보고 멈춤) */
const never = () => new Promise<void>(() => undefined);
const real = (hub: ReturnType<typeof fakeHub>, env: Record<string, string> = ENV, timeoutMs = 30) =>
  (r: WeekReading, ctx: { proceed: () => boolean }) => writeWeekMemo(r, env, hub.f, { proceed: ctx.proceed, timeoutMs });

test("writeWeekMemo: 쓰기 토큰 없음 → fetch 0회 failed, 쓰기 기록 그대로", async () => {
  const hub = fakeHub();
  assert.equal(await writeWeekMemo(R(61, 0), {}, hub.f), "failed");
  assert.equal(hub.h.calls.length, 0);
  // syncWeekMemo 로: 앞서 성공한 쓰기 기록은 그대로(실제 쓰기 전 실패)
  const a = R(61, 0);
  assert.equal(await syncWeekMemo(a, real(hub)), "written");
  assert.equal(await syncWeekMemo(R(62, 1), real(hub, {})), "failed");
  const st = weekMemoSyncStateForTest();
  assert.deepEqual(st.lastIssued, a);
  assert.equal(st.lastOk, true);
  assert.equal(hub.h.desc, weekMemo(a));
});

test("writeWeekMemo 재조회 표: 404·빈 설명·지난 메모는 쓰고, 잘못된 응답은 쓰기 0회 failed", async () => {
  const r = R(61, 10);
  const json200 = (body: string) => () => new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  const valid = (desc: string | null) => json200(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: desc }));
  const oldMemo = weekMemo({ pct: 40, resetsAt: "2026-12-14T06:00:00.000Z", checkedAt: "2026-12-13T00:00:00.000Z" }); // 정상 형식, 이미 지난 주
  type Row = [string, string | undefined, Hook | null, string, number, number];
  // [이름, 허브 설명, GET 응답 바꾸기, 결과, PATCH 수, POST 수]
  const rows: Row[] = [
    ["404 라벨 없음", undefined, null, "written", 1, 1],
    ["빈 description", "", null, "written", 1, 0],
    ["description null(GitHub의 설명 없음)", "", (m) => (m === "GET" ? valid(null)() : undefined), "written", 1, 0],
    ["정상 형식의 지난 메모", oldMemo, null, "written", 1, 0],
    ["잘못된 문자열", "garbage", null, "failed", 0, 0],
    ["공백만", "   ", null, "failed", 0, 0],
    ["잘린 메모", weekMemo(R(55, 5)).slice(0, 20), null, "failed", 0, 0],
    ["description 키 없음", "x", (m) => (m === "GET" ? json200(JSON.stringify({ name: WEEKLY_MEMO_LABEL }))() : undefined), "failed", 0, 0],
    ["description 타입 틀림", "x", (m) => (m === "GET" ? json200(JSON.stringify({ name: WEEKLY_MEMO_LABEL, description: 42 }))() : undefined), "failed", 0, 0],
    ["JSON 파싱 예외", "x", (m) => (m === "GET" ? json200("{not json")() : undefined), "failed", 0, 0],
    ["본문 null", "x", (m) => (m === "GET" ? json200("null")() : undefined), "failed", 0, 0],
    ["읽기 500", "x", (m) => (m === "GET" ? new Response("{}", { status: 500 }) : undefined), "failed", 0, 0],
    ["더 새 메모(엔진)", weekMemo(R(80, 20)), null, "skipped", 0, 0],
  ];
  for (const [name, desc, before, want, patches, posts] of rows) {
    const hub = fakeHub(desc);
    hub.h.before = before;
    const got = await writeWeekMemo(r, ENV, hub.f, { timeoutMs: 1000 });
    assert.equal(got, want, name);
    assert.equal(hub.h.calls.filter((c) => c.method === "PATCH").length, patches, `${name} PATCH`);
    assert.equal(hub.h.calls.filter((c) => c.method === "POST").length, posts, `${name} POST`);
    if (want === "written") assert.equal(hub.h.desc, weekMemo(r), name);
    else assert.equal(hub.h.desc, desc, `${name}: 허브 메모 그대로`);
  }
  // syncWeekMemo 로: 확인 불능이면 쓰기 기록(lastIssued)도 바뀌지 않는다
  const hub = fakeHub("garbage");
  assert.equal(await syncWeekMemo(r, real(hub)), "failed");
  assert.equal(weekMemoSyncStateForTest().lastIssued, null);
  assert.equal(hub.writes().length, 0);
});

test("writeWeekMemo: PATCH 404 뒤 생성 POST 실패 → failed, 다음 요청에서 재시도", async () => {
  const hub = fakeHub();
  let failPost = true;
  hub.h.before = (m) => (m === "POST" && failPost ? new Response("{}", { status: 500 }) : undefined);
  const a = R(61, 0);
  assert.equal(await syncWeekMemo(a, real(hub)), "failed");
  assert.deepEqual(hub.writes().map((c) => c.method), ["PATCH", "POST"]);
  const st = weekMemoSyncStateForTest();
  assert.deepEqual(st.lastIssued, a, "POST 를 보냈으니 실제 쓰기");
  assert.equal(st.lastOk, false);
  assert.equal(hub.h.desc, undefined);
  failPost = false;
  assert.equal(await syncWeekMemo(a, real(hub)), "written");
  assert.equal(hub.h.desc, weekMemo(a));
  assert.equal(weekMemoSyncStateForTest().lastOk, true);
});

test("시간 초과: 응답 없는 재조회·PATCH는 제한 시간 뒤 중단 failed, 다음 쓰기와 POST 진행", async () => {
  {
    const hub = fakeHub();
    let gets = 0;
    hub.h.before = (m) => (m === "GET" && ++gets === 1 ? never() : undefined);
    const a = R(61, 0), b = R(62, 1);
    const pa = syncWeekMemo(a, real(hub));
    await tick(1);
    const pb = syncWeekMemo(b, real(hub)); // A 뒤에서 대기
    assert.equal(await pa, "failed", "재조회 시간 초과 = 실패");
    assert.equal(await pb, "written");
    assert.equal(hub.h.aborted, 1, "가짜 fetch 가 signal 로 중단됨");
    assert.deepEqual(hub.writes().map((c) => c.method), ["PATCH", "POST"], "B 의 PATCH(404) 뒤 생성 POST 진행");
    assert.equal(hub.h.desc, weekMemo(b));
    assert.deepEqual(weekMemoSyncStateForTest().lastIssued, b);
  }
  resetWeekMemoSyncForTest();
  {
    const old = weekMemo(R(40, -60));
    const hub = fakeHub(old);
    let patches = 0;
    hub.h.before = (m) => (m === "PATCH" && ++patches === 1 ? never() : undefined);
    const a = R(61, 0);
    assert.equal(await syncWeekMemo(a, real(hub)), "failed", "PATCH 시간 초과 = 실패");
    assert.equal(hub.h.aborted, 1);
    assert.equal(weekMemoSyncStateForTest().lastOk, false, "보낸 PATCH 는 실제 쓰기로 기록(결과 실패)");
    assert.equal(await syncWeekMemo(a, real(hub)), "written", "다음 요청에서 재시도");
    assert.equal(hub.h.desc, weekMemo(a));
  }
  resetWeekMemoSyncForTest();
  {
    // 시간 초과 전 실패도 쓰기 기록을 바꾸지 않음
    const hub = fakeHub();
    const a = R(61, 0);
    assert.equal(await syncWeekMemo(a, real(hub)), "written");
    hub.h.before = (m) => (m === "GET" ? never() : undefined);
    assert.equal(await syncWeekMemo(R(62, 1), real(hub)), "failed");
    const st = weekMemoSyncStateForTest();
    assert.deepEqual(st.lastIssued, a);
    assert.equal(st.lastOk, true);
  }
});

test("재조회에서 더 새 허브 값 보존 → skipped, done·쓰기 기록·횟수 그대로, 같은 값 다시 요청도 보존", async () => {
  const z = R(50, -1);
  const c = weekMemo(R(80, 5)); // 엔진이 쓴 더 새 값
  const hub = fakeHub();
  assert.equal(await syncWeekMemo(z, real(hub)), "written");
  // 대기 중 엔진 갱신: A 가 앞 쓰기 뒤에서 기다리는 동안 엔진이 C 를 씀
  const gate = deferred<void>();
  hub.h.after = (m) => (m === "PATCH" ? gate.p : undefined);
  const y = R(51, 0);
  const py = syncWeekMemo(y, real(hub));
  await tick();
  const a = R(61, 1);
  const pa = syncWeekMemo(a, real(hub));
  hub.h.after = null;
  hub.h.desc = c; // y 의 PATCH 가 반영된 뒤 엔진이 더 새 C 를 씀
  gate.resolve();
  assert.equal(await py, "written");
  const writesBefore = hub.writes().length;
  assert.equal(await pa, "skipped", "재조회에서 더 새 값을 보존");
  let st = weekMemoSyncStateForTest();
  assert.deepEqual(st.done, [], "done 안 바뀜");
  assert.deepEqual(st.attempts, { [key(a)]: 0 }, "시도 횟수 그대로");
  assert.deepEqual(st.lastIssued, y, "쓰기 기록 그대로");
  assert.equal(st.lastOk, true);
  // 같은 값 다시 요청 → 다시 읽어 또 보존
  assert.equal(await syncWeekMemo(a, real(hub)), "skipped");
  assert.equal(await syncWeekMemo(a, real(hub), { skip: "same" }), "skipped");
  st = weekMemoSyncStateForTest();
  assert.deepEqual(st.attempts, { [key(a)]: 0 });
  assert.equal(hub.writes().length, writesBefore, "PATCH·POST 0회");
  assert.equal(hub.h.desc, c);
});

test("A 재조회 지연 → B same 등록 → A 조회 끝: 낡은 쓰기 0회, 메모 보존", async () => {
  for (const prior of [true, false]) {
    resetWeekMemoSyncForTest();
    const m = R(60, -5);
    const hub = fakeHub(prior ? undefined : weekMemo(m));
    if (prior) assert.equal(await syncWeekMemo(m, real(hub)), "written"); // 이 프로세스가 60% 를 써 둠
    const memo = hub.h.desc;
    const writesBefore = hub.writes().length;
    const gate = deferred<void>();
    hub.h.before = (x) => (x === "GET" ? gate.p : undefined);
    const a = R(61, 0), b = R(60, 1);
    const pa = syncWeekMemo(a, real(hub, ENV, 1000));
    await tick();
    const pb = track(syncWeekMemo(b, real(hub, ENV, 1000), { skip: "same" }));
    await tick();
    assert.equal(pb.settled, false, "B 는 A 의 남은 일이 끝날 때까지 기다림");
    gate.resolve();
    assert.equal(await pa, "stale", "조회가 끝난 뒤 PATCH 직전 최신 검사에서 멈춤");
    assert.equal(await pb.p, "skipped");
    assert.equal(hub.writes().length, writesBefore, "낡은 A 쓰기 0회");
    assert.equal(hub.h.desc, memo, "메모 보존");
    assert.equal(weekMemoSyncStateForTest().lastIssued?.pct ?? null, prior ? 60 : null);
  }
});

test("A 쓰기 뒤 엔진 C(더 새), A보다 새롭고 C보다 오래된 같은 값 B → PATCH·POST 0회", async () => {
  for (const skip of [undefined, "same", "newer"] as const) {
    resetWeekMemoSyncForTest();
    const hub = fakeHub();
    const a = R(61, 0);
    assert.equal(await syncWeekMemo(a, real(hub)), "written");
    const c = weekMemo(R(60, 10));
    hub.h.desc = c;
    const n = hub.writes().length;
    const b = R(60, 5);
    assert.equal(await syncWeekMemo(b, real(hub), { skip }), "skipped", String(skip));
    assert.equal(hub.writes().length, n, `${skip}: PATCH·POST 0회`);
    assert.equal(hub.h.desc, c, `${skip}: C 문자열 그대로`);
  }
});

test("대기 중 엔진 갱신: A 진행 중 대기한 B는 재조회에서 더 새 C를 보존", async () => {
  const hub = fakeHub();
  const gate = deferred<void>();
  hub.h.after = (m) => (m === "POST" ? gate.p : undefined);
  const a = R(61, 0), b = R(62, 1);
  const pa = syncWeekMemo(a, real(hub, ENV, 1000));
  await tick();
  const pb = syncWeekMemo(b, real(hub, ENV, 1000)); // A 뒤에서 대기
  const c = weekMemo(R(80, 2));
  hub.h.desc = c; // A 의 쓰기가 반영된 뒤, B 가 시작하기 전 엔진이 C 를 씀
  gate.resolve();
  assert.equal(await pa, "written");
  assert.equal(await pb, "skipped");
  assert.equal(hub.h.desc, c);
  assert.equal(hub.writes().filter((x) => x.body?.includes("62%")).length, 0, "B 쓰기 0");
});

test("같은 확인 시각 재조회: 같은 문자열이면 생략, 값이 다르면 덮어씀", async () => {
  const r = R(61, 0);
  const same = fakeHub(weekMemo(r));
  assert.equal(await writeWeekMemo(r, ENV, same.f, { timeoutMs: 1000 }), "skipped", "글자까지 같으면 쓰지 않음(성공 아님)");
  assert.equal(same.writes().length, 0);
  const diff = fakeHub(weekMemo(R(62, 0)));
  assert.equal(await writeWeekMemo(r, ENV, diff.f, { timeoutMs: 1000 }), "written", "같은 시각·다른 값은 덮어씀");
  assert.equal(diff.h.desc, weekMemo(r));
  // syncWeekMemo 로: 같은 문자열 생략은 done 을 만들지 않음
  assert.equal(await syncWeekMemo(r, real(same)), "skipped");
  assert.deepEqual(weekMemoSyncStateForTest().done, []);
});

test("재조회 중인 같은 값 호출은 그 작업에 합류해 같은 결과", async () => {
  const hub = fakeHub();
  const gate = deferred<void>();
  hub.h.before = (m) => (m === "GET" ? gate.p : undefined);
  const a = R(61, 0);
  const p1 = syncWeekMemo(a, real(hub, ENV, 1000));
  await tick();
  const p2 = syncWeekMemo({ ...a }, real(hub, ENV, 1000), { skip: "same" });
  gate.resolve();
  assert.deepEqual(await Promise.all([p1, p2]), ["written", "written"]);
  assert.equal(hub.h.calls.filter((c) => c.method === "GET").length, 1);
  assert.equal(hub.h.calls.filter((c) => c.method === "PATCH").length, 1);
});

test("상한 직전 취소: A 2회 실패 뒤 3번째 재조회 중 B→A → 취소된 시도 횟수를 돌려받아 마지막 A 가 3번째로 씀(양방향 × await 0·1·2)", async () => {
  for (const [x, y] of [[R(61, 0), R(62, 0)], [R(62, 0), R(61, 0)]]) {
    for (const k of [0, 1, 2]) {
      resetWeekMemoSyncForTest();
      const label = `${x.pct}→${y.pct} await×${k}`;
      const pause = async () => { for (let i = 0; i < k; i++) await Promise.resolve(); };
      const hub = fakeHub(weekMemo(R(40, -60)));
      let failPatches = 2;
      hub.h.before = (m) => (m === "PATCH" && failPatches-- > 0 ? new Response("{}", { status: 500 }) : undefined);
      const w = real(hub, ENV, 1000);
      assert.equal(await syncWeekMemo(x, w), "failed", label);
      assert.equal(await syncWeekMemo(x, w), "failed", label);
      const gate = deferred<void>();
      hub.h.before = (m) => (m === "GET" ? gate.p : undefined); // 3번째 x 는 다시 읽는 중
      const p1 = syncWeekMemo(x, w);
      await tick();
      const p2 = syncWeekMemo(y, w);
      await pause();
      const p3 = syncWeekMemo(x, w);
      await pause();
      hub.h.before = null;
      gate.resolve();
      assert.deepEqual(await Promise.all([p1, p2, p3]), ["stale", "stale", "written"], label);
      const xPatches = hub.h.calls.filter((c) => c.method === "PATCH" && c.body?.includes(`${x.pct}%`)).length;
      assert.equal(xPatches, 3, `${label}: 실패 2 + 마지막 1`);
      assert.equal(hub.h.desc, weekMemo(x), label);
      assert.deepEqual(weekMemoSyncStateForTest().attempts, { [key(x)]: 3, [key(y)]: 0 }, `${label}: 취소된 시도는 세지 않음`);
    }
  }
});

test("인자 1개 writeWeekMemo 가 더 새 허브 값을 보존(skipped)하면 쓰기 기록·시도 횟수 그대로", async () => {
  const hub = fakeHub();
  const one = (r: WeekReading) => writeWeekMemo(r, ENV, hub.f, { timeoutMs: 1000 });
  const z = R(50, -1);
  assert.equal(await syncWeekMemo(z, one), "written");
  const c = weekMemo(R(80, 5));
  hub.h.desc = c; // 엔진이 더 새 값을 씀
  const a = R(61, 1);
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(a, one), "skipped", `${i + 1}번째`);
  const st = weekMemoSyncStateForTest();
  assert.deepEqual(st.attempts, { [key(a)]: 0 }, "시도 횟수 그대로");
  assert.deepEqual(st.lastIssued, z, "쓰기 기록 그대로");
  assert.equal(st.lastOk, true);
  assert.deepEqual(st.done, []);
  assert.equal(hub.writes().filter((x) => x.body?.includes("61%")).length, 0);
  assert.equal(hub.h.desc, c);
  // 같은 기록 위에서 skip=same 판단도 그대로(z 와 같은 값이면 생략)
  assert.equal(await syncWeekMemo({ ...z, checkedAt: R(0, 6).checkedAt }, one, { skip: "same" }), "skipped");
});

test("모든 순서: A·B·A 다시를 예약 전·진행 중·성공 뒤·실패 뒤 × await 0·1·2 → 마지막 A 남고 A 실제 쓰기 한 번", async () => {
  const phases = ["queued", "reading", "patching", "after-ok", "after-fail"] as const;
  for (const phase of phases) {
    for (const k of [0, 1, 2]) {
      resetWeekMemoSyncForTest();
      const label = `${phase} await×${k}`;
      const pause = async () => { for (let i = 0; i < k; i++) await Promise.resolve(); };
      const hub = fakeHub(weekMemo(R(40, -60)));
      const gate = deferred<void>();
      const z = R(70, 0), a = R(61, 0), b = R(62, 0); // 모두 같은 확인 시각
      let failFirstA = phase === "after-fail";
      hub.h.before = (m) => {
        if (m === "PATCH" && failFirstA) { failFirstA = false; return new Response("{}", { status: 500 }); }
        return undefined;
      };
      if (phase === "queued") hub.h.after = (m) => (m === "PATCH" ? gate.p : undefined); // Z 가 일꾼을 잡고 있음
      if (phase === "reading") hub.h.before = (m) => (m === "GET" ? gate.p : undefined);
      if (phase === "patching") hub.h.after = (m) => (m === "PATCH" ? gate.p : undefined);
      const w = real(hub, ENV, 1000);
      let pz: Promise<WeekMemoSyncOutcome> | null = null;
      if (phase === "queued") { pz = syncWeekMemo(z, w); await tick(); }
      const p1 = syncWeekMemo(a, w);
      if (phase === "after-ok" || phase === "after-fail") await p1;
      else await tick();
      await pause();
      const p2 = syncWeekMemo(b, w);
      await pause();
      const p3 = syncWeekMemo(a, w);
      await pause();
      // 이후 쓰기는 늦추지 않는다
      hub.h.after = null;
      if (phase === "reading") hub.h.before = null;
      gate.resolve();
      const [o1, o2, o3] = await Promise.all([p1, p2, p3]);
      if (pz) assert.equal(await pz, "written", label);
      await awaitWeekMemoIdle();
      assert.equal(hub.h.desc, weekMemo(a), `${label}: 마지막에 부른 A 가 남음`);
      const aWrites = hub.writes().filter((c) => c.body?.includes("61%")).length;
      const bWrites = hub.writes().filter((c) => c.body?.includes("62%")).length;
      assert.equal(o1, { queued: "stale", reading: "stale", patching: "written", "after-ok": "written", "after-fail": "failed" }[phase], label);
      if (!phase.startsWith("after")) {
        // A 가 끝나기 전: B 는 바깥 호출 전에 A 다시로 취소, 겹친 A 는 실제 쓰기 한 번
        assert.equal(o2, "stale", label);
        assert.equal(bWrites, 0, `${label}: B 실제 쓰기 0`);
        assert.equal(aWrites, 1, `${label}: A 실제 쓰기 한 번`);
        assert.equal(o3, "written", label);
      } else {
        // A 가 끝난 뒤: B 가 PATCH 를 보냈으면(written) A 를 다시 쓰고, 보내기 전에 A 다시가 오면 B 는 취소(stale)
        assert.ok(o2 === "written" || o2 === "stale", `${label}: ${o2}`);
        assert.equal(bWrites, o2 === "written" ? 1 : 0, `${label}: B 실제 쓰기`);
        const rewrite = o2 === "written" || phase === "after-fail";
        assert.equal(o3, rewrite ? "written" : "reused", label);
        assert.equal(aWrites, rewrite ? 2 : 1, `${label}: A 는 앞 쓰기 + 필요할 때만 한 번`);
      }
    }
  }
});
