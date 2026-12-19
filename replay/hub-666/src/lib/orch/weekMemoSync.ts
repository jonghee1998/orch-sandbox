// 2.104.6 상황판이 본 Claude 실시간 주간 사용량 → 허브 메모(orch:claude-week) 쓰기.
// 엔진(scripts/orch/weekly-lock.mjs)은 메모만 읽으므로, 메모 쓰기가 실패하면 엔진과 상황판의 잠금 판정이 갈린다.
//
// 구조: 쓰는 일꾼 하나 + 다음에 쓸 일 한 칸(slot). Promise 를 손으로 잇지 않는다.
//   - 한 번에 하나만 실행한다(running). 먼저 시작한 낡은 값의 쓰기가 새 값보다 늦게 끝나 메모를 덮는 일이 없다.
//   - 일꾼은 다음 박자(await null 뒤)에 시작한다 → 같은 박자에 연달아 들어온 값 중 가장 새 값만 쓴다.
//   - 새 값이 등록되면(더 새 checkedAt, 또는 같은 checkedAt 의 다른 값 = 나중 등록 채택) 칸의 낡은 일은 바로 취소(stale),
//     실행 중이지만 아직 바깥 쓰기(PATCH·POST)를 보내지 않은 일도 취소 표시 → 쓰기 직전 ctx.issue() 가 false.
//   - 같은 값(같은 checkedAt·pct·resetsAt) 호출은 취소되지 않은 앞 일에 붙어 그 결과를 같이 받는다(쓰기 1회).
//   - 시도 횟수는 같은 checkedAt 안에서 값별로 세고(첫 시도 포함 최대 3), 더 새 checkedAt 이 오면 모두 새로 시작한다.
//     시간 타이머 재시도는 없다 — 다음 요청이 올 때만 다시 쓴다.
//   - '실제 쓰기 기록'(lastIssued·lastOk)은 바깥 쓰기를 보낸 일만 남긴다. 다시 읽어 보니 더 새·같은 값이라 안 쓴 것(skipped)과
//     쓰기 전 실패(토큰 없음·재조회 실패·시간 초과)는 기록을 바꾸지 않는다. done('reused')은 마지막 실제 쓰기가 같은 값으로
//     성공했을 때만이고, 생략(skipped)으로는 절대 생기지 않는다.
// 보장 범위: 서버 인스턴스(프로세스)마다 따로다. 쓰기 직전에 허브 메모를 다시 읽어 더 새 값이면 보존하지만, 다시 읽은 뒤
//   PATCH 가 닿기 전 짧은 사이에 엔진이 쓴 값까지 막지는 못한다(GitHub 라벨에는 조건부 쓰기가 없어 완전한 원자성은 보장 못 함).
import type { WeekReading } from "./weeklyLock";

/** 한 checkedAt·값에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** 쓰기 함수 결과. boolean 도 받는다(true = written, false = failed). */
export type WeekMemoWriteResult = "written" | "skipped" | "failed" | "stale";
/**
 * 쓰기 함수에 주는 손잡이. readFirst(): 첫 await 전에 불러 '바깥 쓰기 전에 issue()를 부르겠다'고 알린다.
 * issue(): 바깥 쓰기(PATCH·POST) 바로 앞에서 부른다 — false 면 그새 더 새 값이 등록된 것이니 쓰지 말고 "stale".
 * readFirst 를 부르지 않는 쓰기 함수는 불린 순간부터 실제 쓰기로 본다(취소 불가).
 */
export interface WeekMemoWriteCtx { readFirst(): void; issue(): boolean }
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<boolean | WeekMemoWriteResult>;

type Job = {
  r: WeekReading;
  at: number;
  key: string;
  write: WeekMemoWrite;
  counts: Map<string, number>;
  cancelled: boolean;
  declared: boolean;
  issued: boolean;
  settled: boolean;
  done: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome) => void;
};

let epoch = 0;
let cur: number | null = null; // 지금 다루는 가장 새 실시간 값의 checkedAt(ms)
let curKey: string | null = null; // 그 checkedAt 에서 가장 나중에 등록된 값
let counts = new Map<string, number>(); // cur 안에서 값별 시도 횟수
let running: Job | null = null;
let slot: Job | null = null;
let working = false;
let lastReal: { r: WeekReading; ok: boolean } | null = null; // 마지막으로 끝난 실제 쓰기

const keyOf = (r: WeekReading) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;
const isCurrent = (j: Job) => j.at === cur && j.key === curKey;

function finish(j: Job, o: WeekMemoSyncOutcome): void {
  if (j.settled) return;
  j.settled = true;
  j.resolve(o);
}

function register(at: number, key: string): void {
  if (cur === null || at > cur) {
    cur = at;
    curKey = key;
    counts = new Map();
  } else if (key !== curKey) {
    curKey = key; // 같은 checkedAt 의 다른 값: 나중에 등록된 값을 채택
  } else return;
  if (slot && !isCurrent(slot)) {
    const j = slot;
    slot = null;
    j.cancelled = true;
    finish(j, "stale");
  }
  if (running && !running.issued && !isCurrent(running)) running.cancelled = true;
}

/** 부른 때 이미 시작·대기 중인 일만 기다린다(그 뒤 들어온 일은 기다리지 않음). */
function idle(): Promise<void> {
  const ps = [running, slot].filter((j): j is Job => !!j && !j.settled).map((j) => j.done);
  return ps.length ? Promise.all(ps).then(() => undefined) : Promise.resolve();
}

function kick(): void {
  if (working) return;
  working = true;
  const my = epoch;
  void (async () => {
    await null; // 같은 박자에 들어온 값 중 가장 새 값만 쓰게 다음 박자에 시작
    while (my === epoch && slot) {
      const j = slot;
      slot = null;
      await runJob(j, my);
    }
    if (my === epoch) working = false;
  })();
}

async function runJob(j: Job, my: number): Promise<void> {
  if (j.cancelled || !isCurrent(j)) {
    j.cancelled = true;
    finish(j, "stale");
    return;
  }
  running = j;
  const ctx: WeekMemoWriteCtx = {
    readFirst: () => { j.declared = true; },
    issue: () => {
      if (my !== epoch || j.cancelled || !isCurrent(j)) return false;
      j.issued = true;
      return true;
    },
  };
  let res: boolean | WeekMemoWriteResult;
  try {
    const p = j.write(j.r, ctx);
    if (!j.declared) j.issued = true; // 다시 읽기를 알리지 않은 쓰기는 불린 순간부터 실제 쓰기
    res = await p;
  } catch {
    res = false;
  }
  if (my !== epoch) return;
  if (running === j) running = null;
  const out: WeekMemoSyncOutcome = res === true || res === "written" ? "written" : res === "skipped" ? "skipped" : res === "stale" ? "stale" : "failed";
  if (out === "written") j.issued = true;
  if (out === "written" || out === "failed") {
    j.counts.set(j.key, (j.counts.get(j.key) ?? 0) + 1);
    if (j.issued) lastReal = { r: j.r, ok: out === "written" };
  }
  finish(j, out);
}

/**
 * 유효한 실시간 값 r 을 최신으로 등록하고, 필요하면 허브 메모를 r 로 맞춘다.
 * skip="same": 호출자가 읽은 메모가 r 과 같은 값 / skip="newer": 호출자가 읽은 메모가 같거나 더 새 시각의 다른 값(절대 쓰지 않음).
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const at = Date.parse(String(r?.checkedAt ?? ""));
  if (!r || !Number.isFinite(at) || !Number.isFinite(Number(r.pct)) || !Number.isFinite(Date.parse(String(r.resetsAt ?? "")))) return "failed";
  if (cur !== null && at < cur) {
    await idle();
    return "stale";
  }
  const key = keyOf(r);
  register(at, key);
  if (opts.skip === "newer") {
    await idle();
    return "skipped";
  }
  const join = [running, slot].find((j): j is Job => !!j && !j.cancelled && !j.settled && isCurrent(j));
  if (join) return join.done;
  const pend = running && running.issued && !running.settled ? running : null; // 바깥 쓰기를 보냈을 수 있는 일
  if (opts.skip === "same") {
    const li = pend ? pend.r : lastReal?.r ?? null;
    const lo = pend ? null : lastReal?.ok ?? null;
    if (!li || (lo === true && keyOf(li) === key)) {
      await idle();
      return "skipped";
    }
  }
  if (!pend && lastReal?.ok && Date.parse(lastReal.r.checkedAt) === at && keyOf(lastReal.r) === key) return "reused";
  if ((counts.get(key) ?? 0) >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const done = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  slot = { r, at, key, write, counts, cancelled: false, declared: false, issued: false, settled: false, done, resolve };
  kick();
  return done;
}

/** 지금 이미 시작·대기 중인 모든 메모 쓰기가 성공이든 실패든 끝날 때까지 기다린다(reject 없음, 새 쓰기 없음). */
export function awaitWeekMemoIdle(): Promise<void> {
  return idle();
}

/** 지금 시작·대기 중인(끝나지 않은) 메모 쓰기가 있는가. 기다린 뒤 다음 일 바로 앞에서 새 쓰기가 들어왔는지 동기로 확인할 때 쓴다. */
export function weekMemoPending(): boolean {
  return [running, slot].some((j) => !!j && !j.settled);
}

/** 테스트용: 등록·횟수·실제 쓰기 기록(진행 중인 실제 쓰기는 lastOk=null). */
export function weekMemoSyncStateForTest(): { cur: string | null; attempts: Record<string, number>; lastIssued: WeekReading | null; lastOk: boolean | null } {
  const pend = running && running.issued && !running.settled ? running : null;
  return {
    cur: cur === null ? null : new Date(cur).toISOString(),
    attempts: Object.fromEntries(counts),
    lastIssued: pend ? pend.r : lastReal?.r ?? null,
    lastOk: pend ? null : lastReal?.ok ?? null,
  };
}

export function resetWeekMemoSyncForTest(): void {
  epoch++;
  cur = null;
  curKey = null;
  counts = new Map();
  running = null;
  slot = null;
  working = false;
  lastReal = null;
}
