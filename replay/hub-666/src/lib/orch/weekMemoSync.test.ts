// 2.104.6 실시간 주간 사용량 → 허브 메모 쓰기 규칙(재시도·순서·낡은 값 배제·생략) 재발 방지. HTTP 없이 가짜 write 로 본다.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WEEK_MEMO_MAX_ATTEMPTS, awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoGate, type WeekMemoWriteResult } from "./weekMemoSync";
import type { WeekReading } from "./weeklyLock";

beforeEach(() => resetWeekMemoSyncForTest());

type Res = boolean | WeekMemoWriteResult | "throw";
const at = (min: number) => new Date(Date.parse("2026-12-18T06:00:00Z") + min * 60_000).toISOString();
const R = (pct: number, min: number): WeekReading => ({ pct, resetsAt: "2026-12-24T15:00:00.000Z", checkedAt: at(min) });
const turns = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
function deferred<T = Res>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
/** 가짜 허브: plan 순서대로 쓰기 결과를 주고(없으면 성공), 성공한 값만 memo 에 남긴다. */
function hub(memo: number | null = null, plan: (Res | Promise<Res>)[] = []) {
  const s = {
    memo, plan, log: [] as number[], running: 0, max: 0,
    write: async (r: WeekReading): Promise<boolean | WeekMemoWriteResult> => {
      s.log.push(r.pct);
      s.max = Math.max(s.max, ++s.running);
      try {
        const x = await (s.plan.shift() ?? true);
        if (x === "throw") throw new Error("boom");
        if (x === true || x === "written") s.memo = r.pct;
        return x;
      } finally { s.running--; }
    },
  };
  return s;
}
const watch = <T>(p: Promise<T>) => { const w = { settled: false, p }; void p.then(() => { w.settled = true; }); return w; };

test("실패 뒤 같은 값은 다시 쓰고, 성공 뒤에는 쓰지 않는다(reused)", async () => {
  for (const bad of [false, "failed", "throw"] as Res[]) {
    resetWeekMemoSyncForTest();
    const s = hub(null, [bad]);
    assert.equal(await syncWeekMemo(R(63, 0), s.write), "failed", String(bad));
    assert.equal(await syncWeekMemo(R(63, 0), s.write), "written");
    assert.equal(await syncWeekMemo(R(63, 0), s.write), "reused");
    assert.deepEqual(s.log, [63, 63]);
  }
});

test("3회 상한: 4번째는 write 0회·failed, 더 새 확인 시각이면 다시 3회", async () => {
  assert.equal(WEEK_MEMO_MAX_ATTEMPTS, 3);
  const s = hub(null, Array(6).fill(false));
  for (const min of [0, 1]) {
    for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(R(63, min), s.write), "failed");
    assert.equal(s.log.length, 3 * (min + 1));
  }
});

test("동시 두 호출 → write 1회, 둘 다 written", async () => {
  const s = hub();
  assert.deepEqual(await Promise.all([syncWeekMemo(R(63, 0), s.write), syncWeekMemo(R(63, 0), s.write)]), ["written", "written"]);
  assert.deepEqual(s.log, [63]);
});

test("순서: 낡은 A 쓰기가 늦어도 A→B 한 번에 하나씩, 마지막 기록은 B", async () => {
  const d = deferred();
  const s = hub(null, [d.promise]);
  const a = syncWeekMemo(R(61, 0), s.write);
  await turns();
  const b = syncWeekMemo(R(60, 1), s.write);
  await turns();
  assert.deepEqual(s.log, [61], "A 가 끝나기 전에 B 를 시작하지 않음");
  d.resolve(true);
  assert.deepEqual(await Promise.all([a, b]), ["written", "written"]);
  assert.deepEqual([s.log, s.memo, s.max], [[61, 60], 60, 1]);
});

test("낡은 값: B 뒤의 A 는 write 0회·stale, B 의 시도 횟수·상태는 그대로", async () => {
  const ok = hub();
  await syncWeekMemo(R(60, 1), ok.write);
  assert.equal(await syncWeekMemo(R(61, 0), ok.write), "stale");
  assert.deepEqual([ok.log, ok.memo], [[60], 60]);
  assert.equal(await syncWeekMemo(R(60, 1), ok.write), "reused");

  resetWeekMemoSyncForTest();
  const s = hub(null, [false, false, false]);
  for (let i = 0; i < 2; i++) await syncWeekMemo(R(60, 1), s.write);
  assert.equal(await syncWeekMemo(R(61, 0), s.write), "stale");
  await syncWeekMemo(R(60, 1), s.write);
  assert.equal(await syncWeekMemo(R(61, 0), s.write), "stale");
  assert.equal(await syncWeekMemo(R(60, 1), s.write), "failed");
  assert.deepEqual(s.log, [60, 60, 60], "낡은 값이 끼어도 총 3회");
});

test("A 진행 → B 대기 → C 등록: A 성공·실패 모두 B 는 쓰지 않고, 최종 C, C 는 자기 횟수 3회", async () => {
  for (const aOk of [true, false]) {
    resetWeekMemoSyncForTest();
    const d = deferred();
    const s = hub(null, [d.promise, false, false, false]);
    const a = syncWeekMemo(R(61, 0), s.write);
    await turns();
    const b = syncWeekMemo(R(62, 1), s.write);
    const c = syncWeekMemo(R(63, 2), s.write);
    d.resolve(aOk);
    assert.deepEqual(await Promise.all([a, b, c]), [aOk ? "written" : "failed", "stale", "failed"]);
    assert.equal(s.memo, aOk ? 61 : null);
    for (let i = 0; i < 3; i++) assert.equal(await syncWeekMemo(R(63, 2), s.write), "failed");
    assert.deepEqual(s.log, [61, 63, 63, 63]);

    // 같은 확인 시각의 값들: 취소된 B 는 횟수에 세지 않고, 마지막 실제 쓰기 결과(C)도 바꾸지 않는다.
    resetWeekMemoSyncForTest();
    const d2 = deferred();
    const s2 = hub(null, [d2.promise]);
    const all = [syncWeekMemo(R(61, 0), s2.write)];
    await turns();
    all.push(syncWeekMemo(R(62, 0), s2.write), syncWeekMemo(R(63, 0), s2.write));
    d2.resolve(aOk);
    assert.deepEqual(await Promise.all(all), [aOk ? "written" : "failed", "stale", "written"]);
    assert.equal(s2.memo, 63);
    assert.equal(await syncWeekMemo(R(63, 0), s2.write), "reused");
    s2.plan.push(false, false, false);
    for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(R(62, 0), s2.write), "failed");
    assert.deepEqual(s2.log, [61, 63, 62, 62, 62]);
  }
});

test("stale·skipped·awaitWeekMemoIdle 은 진행 중인 새 값 쓰기가 성공·실패로 끝난 뒤에만 끝난다", async () => {
  await awaitWeekMemoIdle(); // 쓰기가 없으면 바로 끝남
  for (const ok of [true, false]) {
    resetWeekMemoSyncForTest();
    const d = deferred();
    const s = hub(null, [d.promise]);
    const b = syncWeekMemo(R(60, 1), s.write);
    const stale = watch(syncWeekMemo(R(61, 0), s.write));
    const newer = watch(syncWeekMemo(R(60, 1), s.write, { skip: "newer" }));
    const idle = watch(awaitWeekMemoIdle());
    await turns();
    assert.deepEqual([stale.settled, newer.settled, idle.settled], [false, false, false]);
    d.resolve(ok);
    assert.equal(await stale.p, "stale");
    assert.equal(await newer.p, "skipped");
    await idle.p;
    assert.equal(await b, ok ? "written" : "failed");
    assert.deepEqual(s.log, [60]);
  }
});

test("awaitWeekMemoIdle 은 기다리는 사이 더해진 쓰기까지 기다린다", async () => {
  const [d1, d2] = [deferred(), deferred()];
  const s = hub(60, [d1.promise, d2.promise]);
  void syncWeekMemo(R(61, 0), s.write);
  await turns();
  const idle = watch(awaitWeekMemoIdle());
  const b = syncWeekMemo(R(60, 1), s.write, { skip: "same" }); // A 가 메모를 61 로 바꾸므로 되돌려 써야 함
  d1.resolve(true);
  await turns();
  assert.deepEqual([s.log, idle.settled], [[61, 60], false]);
  d2.resolve(true);
  await idle.p;
  assert.equal(await b, "written");
});

test("skip=same: 쓰지 않고도 최신으로 등록되고, 생략은 done 을 만들지 않는다", async () => {
  const s = hub(60);
  assert.equal(await syncWeekMemo(R(60, 1), s.write, { skip: "same" }), "skipped");
  assert.equal(await syncWeekMemo(R(61, 0), s.write), "stale");
  assert.deepEqual(s.log, []);
  assert.equal(await syncWeekMemo(R(60, 1), s.write), "written");
  assert.equal(await syncWeekMemo(R(60, 2), s.write, { skip: "same" }), "skipped", "마지막 쓰기가 같은 값으로 성공");
  assert.deepEqual(s.log, [60]);
});

test("skip=same 이어도 이 프로세스가 낡은 A 를 썼거나 쓰는 중이면 B 로 되돌린다", async () => {
  for (const [name, aRes] of [["진행 중", true], ["진행 중 실패", false], ["성공 뒤", true]] as const) {
    resetWeekMemoSyncForTest();
    const d = deferred();
    const s = hub(60, [d.promise]);
    const a = syncWeekMemo(R(61, 0), s.write);
    await turns();
    if (name === "성공 뒤") { d.resolve(aRes); await a; }
    const b = syncWeekMemo(R(60, 1), s.write, { skip: "same" });
    d.resolve(aRes);
    assert.equal(await b, "written", name);
    assert.deepEqual([s.log, s.memo], [[61, 60], 60], name);
  }
});

test("skip=same: 되돌리는 쓰기가 실패하면 다음 요청이 다시 쓴다", async () => {
  const s = hub(60, [true, false]);
  await syncWeekMemo(R(61, 0), s.write);
  assert.equal(await syncWeekMemo(R(60, 1), s.write, { skip: "same" }), "failed");
  assert.equal(await syncWeekMemo(R(60, 1), s.write, { skip: "same" }), "written");
  assert.deepEqual([s.log, s.memo], [[61, 60, 60], 60]);
});

test("skip=same: 같은 값 쓰기가 진행 중이면 합류하고, 대기 중 생략에 '써야 함'이 합류하면 쓴다", async () => {
  const d = deferred();
  const s = hub(60, [d.promise]);
  const first = syncWeekMemo(R(60, 1), s.write);
  await turns();
  const join = watch(syncWeekMemo(R(60, 1), s.write, { skip: "same" }));
  await turns();
  assert.equal(join.settled, false);
  d.resolve(true);
  assert.deepEqual([await first, await join.p, s.log], ["written", "written", [60]]);

  resetWeekMemoSyncForTest();
  const s2 = hub(60);
  const out = await Promise.all([syncWeekMemo(R(60, 1), s2.write, { skip: "same" }), syncWeekMemo(R(60, 1), s2.write)]);
  assert.deepEqual([out, s2.log], [["written", "written"], [60]]);
});

test("skip=newer: 앞선 쓰기 기록(없음·성공·실패)과 상관없이 write 0회·skipped, 엔진 값 C 그대로", async () => {
  for (const prev of [null, true, false]) {
    resetWeekMemoSyncForTest();
    const s = hub(null, prev === null ? [] : [prev]);
    if (prev !== null) await syncWeekMemo(R(60, 0), s.write);
    s.memo = 80; // 엔진이 기록한 더 새 C
    const before = s.log.length;
    assert.equal(await syncWeekMemo(R(61, 1), s.write, { skip: "newer" }), "skipped");
    assert.deepEqual([s.log.length, s.memo], [before, 80]);
  }
});

test("쓰기 직전 보존(write 가 skipped): done·실제 쓰기 기록·시도 횟수 그대로", async () => {
  const s = hub(null, [true, "skipped", "skipped", "skipped", "skipped"]);
  await syncWeekMemo(R(60, 0), s.write);
  for (let i = 0; i < 4; i++) assert.equal(await syncWeekMemo(R(61, 1), s.write), "skipped");
  assert.equal(await syncWeekMemo(R(60, 2), s.write, { skip: "same" }), "skipped", "마지막 실제 쓰기는 여전히 60% 성공");
  assert.equal(s.log.length, 5);

  resetWeekMemoSyncForTest();
  const s2 = hub(null, ["skipped", "skipped", false, false, false]);
  const out: string[] = [];
  for (let i = 0; i < 6; i++) out.push(await syncWeekMemo(R(61, 1), s2.write));
  assert.deepEqual([out, s2.log.length], [["skipped", "skipped", "failed", "failed", "failed", "failed"], 5]);
});

test("같은 확인 시각·다른 값: 진행 중·성공 후·실패 후 × 두 순서 — 나중 값을 채택하고 합류·재사용·횟수 공유 없음", async () => {
  for (const [x, y] of [[61, 60], [60, 61]]) {
    for (const when of ["진행 중", "성공 후", "실패 후"]) {
      resetWeekMemoSyncForTest();
      const d = deferred();
      const s = hub(null, [d.promise]);
      const first = syncWeekMemo(R(x, 0), s.write);
      await turns();
      const res = when !== "실패 후";
      if (when !== "진행 중") { d.resolve(res); await first; }
      const second = syncWeekMemo(R(y, 0), s.write);
      d.resolve(res);
      assert.equal(await first, res ? "written" : "failed", `${x}→${y} ${when}`);
      assert.equal(await second, "written", `${x}→${y} ${when}`);
      assert.deepEqual([s.log, s.memo], [[x, y], y]);
      assert.equal(await syncWeekMemo(R(y, 0), s.write), "reused");
      assert.equal(await syncWeekMemo(R(x, 0), s.write), "written", "허브는 이제 다른 값이므로 앞 성공을 재사용하지 않음");
      assert.equal(s.memo, x);
    }
    // 번갈아 와도 값마다 3회, 더 새 확인 시각에서만 초기화
    resetWeekMemoSyncForTest();
    const s = hub(null, Array(9).fill(false));
    for (let i = 0; i < 3; i++) await syncWeekMemo(R(x, 0), s.write);
    await syncWeekMemo(R(y, 0), s.write);
    assert.equal(await syncWeekMemo(R(x, 0), s.write), "failed");
    assert.deepEqual(s.log, [x, x, x, y]);
    for (let i = 0; i < 3; i++) await syncWeekMemo(R(y, 0), s.write);
    assert.deepEqual(s.log, [x, x, x, y, y, y]);
    await syncWeekMemo(R(x, 1), s.write);
    assert.equal(s.log.length, 7);
  }
});

test("같은 확인 시각 A 진행 → B 대기 → 다시 A: 최종 A, B 는 쓰지 않음", async () => {
  const d = deferred();
  const s = hub(null, [d.promise]);
  const a = syncWeekMemo(R(61, 0), s.write);
  await turns();
  const b = syncWeekMemo(R(60, 0), s.write);
  const again = syncWeekMemo(R(61, 0), s.write);
  d.resolve(true);
  assert.deepEqual(await Promise.all([a, b, again]), ["written", "stale", "written"]);
  assert.deepEqual([s.log, s.memo], [[61], 61]);
});

test("쓰기 직전 관문: 더 새 허브 값·남이 쓴 같은 시각 다른 값은 보존, 낡은 값·이 프로세스가 쓴 값은 덮음, 그새 더 새 값이 등록되면 막음", async () => {
  const ask = async (r: WeekReading, memo: WeekReading | null) => {
    let ok: boolean | null = null;
    await syncWeekMemo(r, async (_, may) => { ok = may(memo); return ok ? "written" : "skipped"; });
    return ok;
  };
  const rows: [string, WeekReading | null, boolean][] = [
    ["메모 없음", null, true], ["낡은 값", R(80, 0), true], ["더 새 다른 값", R(80, 2), false], ["더 새 같은 값", R(60, 2), false],
    ["같은 시각 같은 값", R(60, 1), true], ["같은 시각, 남이 쓴 다른 값", R(80, 1), false],
  ];
  for (const [name, memo, want] of rows) {
    resetWeekMemoSyncForTest();
    assert.equal(await ask(R(60, 1), memo), want, name);
  }
  assert.equal(await ask(R(61, 5), null), true);
  assert.equal(await ask(R(60, 5), R(61, 5)), true, "같은 시각이라도 이 프로세스가 쓴 값이면 나중 값으로 바꿈");

  resetWeekMemoSyncForTest();
  const d = deferred<void>();
  let patched = 0;
  const slow = async (_: WeekReading, may: WeekMemoGate): Promise<WeekMemoWriteResult> => { await d.promise; if (!may(null)) return "skipped"; patched++; return "written"; };
  const a = syncWeekMemo(R(61, 0), slow);
  await turns();
  const b = syncWeekMemo(R(60, 1), slow, { skip: "same" });
  d.resolve();
  assert.deepEqual([await a, await b, patched], ["stale", "skipped", 0]);
});

test("확인 시각을 읽을 수 없는 값은 쓰지 않고 failed, 상태도 바꾸지 않는다", async () => {
  const s = hub();
  assert.equal(await syncWeekMemo({ ...R(61, 0), checkedAt: "x" }, s.write), "failed");
  assert.equal(await syncWeekMemo(R(60, 0), s.write), "written");
  assert.deepEqual(s.log, [60]);
});
