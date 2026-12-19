// 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(2.104.6).
// 엔진(scripts/orch/weekly-lock.mjs)은 저장소 메모만 읽으므로, 메모를 못 쓰면 엔진과 상황판의 잠김 판정이 갈린다.
//
// 구조: 쓰는 일꾼 하나(running) + 다음에 쓸 값 한 칸(pending). 한 번에 하나만 쓰고, 손으로 이은 Promise 사슬은 없다.
//   새 예약이 오면 칸에 있던 예약은 이미 최신이 아니므로(최신 값만 예약된다) 바로 취소된다('stale').
//   일꾼은 실행 직전과(쓰기 함수가 ctx.stillCurrent로) 실제 PATCH 직전에 다시 최신인지 본다.
// 상태:
//   cur / latestKey   : 지금 다루는 가장 새 확인 시각(ms)과 그 시각에 마지막으로 등록된 값(pct|resetsAt).
//                       같은 시각에 다른 값이 오면 나중에 등록된 값을 채택한다.
//   vals              : cur 시각의 값별 { attempts, done, job } — 값마다 시도 횟수를 따로 센다. 더 새 시각이 오면 모두 초기화.
//   lastIssued/lastOk : 이 프로세스가 마지막으로 '실제로' 보낸 쓰기(PATCH·POST)와 그 결과(null = 진행 중).
//                       다시 읽기만 한 것·토큰 없음·시간 초과로 보내지 못한 것은 쓰기 기록이 아니다.
// 보장 범위: 같은 서버 프로세스 안에서만 줄을 세운다(서버마다 따로). 엔진·다른 서버의 쓰기와는 원자적이지 않다 —
//   쓰기 직전에 허브 메모를 다시 읽어 더 새 값이면 보존하지만, 다시 읽은 뒤 PATCH 사이에 엔진이 쓴 값은 덮을 수 있다
//   (GitHub 라벨에는 조건부 쓰기가 없다). 그 경우 엔진의 다음 기록이 다시 바로잡는다.
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/**
 * 쓰기 함수 결과. boolean도 받는다(true = written, false = 보낸 쓰기 실패).
 *   written   : 실제로 씀          unchanged : 허브가 이미 글자 하나까지 같음(안 씀)
 *   newer     : 허브에 더 새 값 → 보존(안 씀)   unknown : 보내기 전 실패(토큰 없음·재조회 실패·시간 초과·잘못된 메모)
 *   failed    : 보낸 쓰기 실패(PATCH·POST 오류·시간 초과)   cancelled : PATCH 직전 더 최신 값이 등록돼 안 씀
 */
export type WeekMemoWriteResult = "written" | "unchanged" | "newer" | "unknown" | "failed" | "cancelled";
/** 쓰기 함수에 넘기는 손잡이. beginRead: 다시 읽기부터 한다고 알림(동기로 맨 처음 부름) · stillCurrent: 아직 최신인지 · markSent: 실제 PATCH를 보내기 직전. */
export type WeekMemoWriteCtx = { beginRead(): void; stillCurrent(): boolean; markSent(): void };
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<WeekMemoWriteResult | boolean>;

type Val = { attempts: number; done: boolean; job: Job | null };
type Job = {
  gen: number; t: number; key: string; r: WeekReading; val: Val; write: WeekMemoWrite;
  state: "queued" | "running" | "cancelled" | "finished"; reading: boolean; sent: boolean;
  promise: Promise<WeekMemoSyncOutcome>; resolve: (o: WeekMemoSyncOutcome) => void;
};

let gen = 0;
let cur: number | null = null;
let latestKey: string | null = null;
let vals = new Map<string, Val>();
let lastIssued: WeekReading | null = null;
let lastOk: boolean | null = null;
let lastSent: Job | null = null;
let running: Job | null = null;
let pending: Job | null = null;
let idleWaiters: (() => void)[] = [];

const keyOf = (r: WeekReading) => `${r.pct}|${r.resetsAt}`;
const sameValue = (a: WeekReading, b: WeekReading) => a.pct === b.pct && a.resetsAt === b.resetsAt;
const stillCurrent = (j: Job) => j.gen === gen && j.t === cur && j.key === latestKey;

/** 지금 일꾼이 쓰고 있거나 칸에 예약된 메모 쓰기가 (성공이든 실패든) 모두 끝날 때까지 기다린다. reject 없음, 새 쓰기를 시작하지 않음. */
export function awaitWeekMemoIdle(): Promise<void> {
  if (!running && !pending) return Promise.resolve();
  return new Promise((res) => idleWaiters.push(res));
}

/** 지금 이 순간 진행 중이거나 예약된 쓰기가 있는지(동기). 기다림이 끝난 뒤 다음 일 바로 앞에서 다시 확인하는 데 쓴다. */
export function weekMemoBusy(): boolean {
  return running !== null || pending !== null;
}

function flushIdle(): void {
  const w = idleWaiters;
  idleWaiters = [];
  for (const f of w) f();
}

function settleStale(j: Job): void {
  j.state = "cancelled";
  if (j.val.job === j) j.val.job = null;
  void awaitWeekMemoIdle().then(() => j.resolve("stale"));
}

function markSent(j: Job): void {
  if (j.sent || j.gen !== gen) return;
  j.sent = true;
  lastIssued = j.r;
  lastOk = null;
  lastSent = j;
  // 허브가 곧 이 값(또는 알 수 없음)이 되므로, 같은 시각의 다른 값은 더 이상 '이미 써 둠'이 아니다.
  if (j.t === cur) for (const [k, v] of vals) if (k !== j.key) v.done = false;
}

async function runJob(j: Job): Promise<void> {
  if (!stillCurrent(j)) { settleStale(j); return; }
  j.state = "running";
  const ctx: WeekMemoWriteCtx = {
    beginRead: () => { j.reading = true; },
    stillCurrent: () => {
      const ok = stillCurrent(j);
      // 취소가 정해진 순간 목록에서 뺀다 — 결과가 돌아오기 전 한 박자 사이에 같은 값이 와도 이 쓰기에 합류하지 않게.
      if (!ok) { j.state = "cancelled"; if (j.val.job === j) j.val.job = null; }
      return ok;
    },
    markSent: () => markSent(j),
  };
  let res: WeekMemoWriteResult;
  try {
    const p = j.write(j.r, ctx);
    if (!j.reading) markSent(j); // 다시 읽기 단계가 없는 쓰기 함수는 부른 순간이 실제 쓰기 시작
    const v = await p;
    res = v === true ? "written" : v === false ? "failed" : (["written", "unchanged", "newer", "unknown", "failed", "cancelled"] as const).includes(v) ? v : "failed";
  } catch {
    res = j.sent ? "failed" : "unknown";
  }
  if (j.sent && res !== "written" && res !== "failed") res = "failed"; // 보낸 뒤 결과를 모르면 실패로 센다
  if (j.sent && lastSent === j && j.gen === gen) lastOk = res === "written";
  const own = j.gen === gen && j.t === cur && vals.get(j.key) === j.val;
  let out: WeekMemoSyncOutcome;
  // 시도 횟수: 실제로 시도한 것(성공·보낸 뒤 실패·보내기 전 실패)은 모두 센다 — 같은 시각에 A·B를 번갈아 성공시켜도
  // 값마다 첫 시도 포함 최대 3번. 생략(newer·unchanged)·취소(stale)는 세지 않는다.
  if (res === "written") { out = "written"; j.val.attempts++; if (own) j.val.done = true; }
  else if (res === "failed" || res === "unknown") { out = "failed"; j.val.attempts++; }
  else if (res === "cancelled") out = "stale";
  else out = "skipped"; // newer·unchanged: 실제로 안 썼으니 done·쓰기 기록·시도 횟수 그대로
  j.state = "finished";
  if (j.val.job === j) j.val.job = null;
  j.resolve(out);
}

async function pump(): Promise<void> {
  const g = gen; // 테스트 초기화 뒤에는 옛 일꾼이 새 칸을 가져가지 않게
  while (pending && g === gen) {
    const j = pending;
    pending = null;
    running = j;
    try { await runJob(j); } finally { if (g === gen) running = null; }
  }
  if (g === gen) flushIdle();
}

function enqueue(j: Job): void {
  if (pending) settleStale(pending); // 칸에 있던 예약은 최신이 아님(최신 값만 예약된다)
  pending = j;
  if (!running) void pump();
}

/**
 * r = 호출자가 본 유효한 실시간 값. opts.skip: "same" = 읽어 둔 메모가 r과 pct·resetsAt이 같음,
 * "newer" = 읽어 둔 메모가 r보다 확인 시각이 같거나 새롭고 값이 다름(절대 덮지 않음).
 * skip이 있어도 r의 확인 시각은 최신 값으로 등록한다.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite | ((r: WeekReading) => Promise<boolean>), opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r?.checkedAt ?? "");
  if (!Number.isFinite(t)) return "failed"; // 모르는 시각은 등록도 쓰기도 하지 않음
  if (cur !== null && t < cur) { await awaitWeekMemoIdle(); return "stale"; }
  if (cur === null || t > cur) { cur = t; vals = new Map(); }
  const key = keyOf(r);
  latestKey = key;
  if (opts.skip === "newer") { await awaitWeekMemoIdle(); return "skipped"; }
  let v = vals.get(key);
  // 같은 값의 쓰기가 예약 중이거나 진행 중(재조회 단계 포함 — 아직 lastIssued 가 없을 수 있음)이면 skip="same"이어도 합류한다.
  // 그 쓰기가 허브를 이 값으로 바꾸는 중이므로, 생략(skipped)하면 실제 결과(written·failed)를 숨기게 된다.
  const active = v?.job && (v.job.state === "queued" || v.job.state === "running") ? v.job : null;
  if (active) return active.promise;
  if (opts.skip === "same" && (!lastIssued || (lastOk === true && sameValue(lastIssued, r)))) { await awaitWeekMemoIdle(); return "skipped"; }
  if (!v) { v = { attempts: 0, done: false, job: null }; vals.set(key, v); }
  if (v.done) return "reused";
  if (v.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const j: Job = { gen, t, key, r, val: v, write: write as WeekMemoWrite, state: "queued", reading: false, sent: false, promise, resolve };
  v.job = j;
  enqueue(j);
  return promise;
}

/** 테스트용: 지금 상태(값별 시도 횟수·done, 마지막 실제 쓰기). */
export function weekMemoSyncSnapshotForTest(): { cur: number | null; latestKey: string | null; vals: Record<string, { attempts: number; done: boolean }>; lastIssued: WeekReading | null; lastOk: boolean | null } {
  return { cur, latestKey, vals: Object.fromEntries([...vals].map(([k, v]) => [k, { attempts: v.attempts, done: v.done }])), lastIssued, lastOk };
}

export function resetWeekMemoSyncForTest(): void {
  gen++;
  cur = null;
  latestKey = null;
  vals = new Map();
  lastIssued = null;
  lastOk = null;
  lastSent = null;
  running = null;
  pending = null;
  flushIdle();
}
