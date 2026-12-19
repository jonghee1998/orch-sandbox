// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(서버 프로세스마다 따로).
//   - 쓰기가 실패하면 다음 요청이 올 때 다시 쓴다(같은 checkedAt·같은 값은 첫 시도 포함 최대 WEEK_MEMO_MAX_ATTEMPTS번, 타이머 없음).
//     같은 checkedAt 안에서는 값(pct·resetsAt)마다 횟수를 따로 두고, 더 새 checkedAt이 오면 모두 새로 센다.
//   - 구조: 쓰는 일꾼 하나(running) + 다음에 쓸 값 한 칸(next). 한 번에 하나만 실제로 쓴다 — 라벨 PATCH는 취소할 수 없으니
//     낡은 값이 늦게 끝나 새 값을 덮지 않게 실행 순서로 막는다. 새 값이 오면 한 칸의 낡은 예약은 쓰지 않고 'stale'로 끝난다.
//   - 실행 직전과, 쓰기 함수가 허브를 다시 읽은 뒤 PATCH 직전(ctx.proceed)에 '지금도 가장 새로 등록된 값인가'를 다시 본다.
//   - '실제 쓰기'는 바깥 호출(PATCH·POST)을 보낸 순간부터다(ctx.onSend). 다시 읽고 안 쓴 것(skipped)·보내기 전 실패는
//     성공(written·reused)도 쓰기 기록(lastIssued·lastOk)도 아니다. 보존(skipped)·취소(stale)는 시도 횟수에서도 뺀다.
//   - 생략(skipped)은 성공이 아니다. skip="newer"(더 새 허브 메모)는 절대 덮어쓰지 않는다.
//     skip="same"은 이 프로세스가 쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다.
// 보장 범위: 이 프로세스 안의 순서·중복만 막는다. 엔진(Actions)이나 다른 서버 인스턴스의 쓰기와는 원자적이지 않다 —
//   쓰기 직전에 허브를 다시 읽어 더 새 값이면 보존하지만, 다시 읽은 뒤 PATCH가 닿기 전 짧은 사이에 엔진이 쓴 값은 덮을 수 있다.
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/**
 * 쓰기 함수가 돌려주는 값. true/false(예전 방식)는 바깥 호출을 보낸 것으로 본다(안을 모르니 메모가 바뀌었을 수 있다고 본다).
 *   written  : 실제로 씀          skipped  : 다시 읽어 보니 더 새(또는 글자까지 같은) 허브 메모라 안 씀
 *   failed   : 실패(보내기 전이면 쓰기 기록 그대로)   cancelled: PATCH 직전 ctx.proceed()가 false라 안 씀
 */
export type WeekMemoWriteResult = "written" | "skipped" | "failed" | "cancelled";
export interface WeekMemoWriteCtx {
  /** PATCH 바로 앞에서 부른다: false면 그새 더 새 값이 등록된 것 → 쓰지 말고 "cancelled". */
  proceed?: () => boolean;
  /** 바깥 쓰기 호출(PATCH)을 보내기 바로 앞에서 부른다(이 순간부터 '실제 쓰기'). */
  onSend?: () => void;
  /**
   * 쓰기 함수가 첫 await 전에 부르면 '보내는 순간을 onSend로 알리겠다'는 뜻. 부르지 않는 쓰기(예: true/false만 주는 함수)는
   * 호출한 순간 바깥 호출을 보낸 것으로 본다(안을 모르니 메모가 바뀔 수 있다고 본다).
   */
  deferSend?: () => void;
  /** 이 프로세스가 마지막으로 실제로 보낸 값(같은 확인 시각의 허브 메모가 내 것인지 가리는 데 씀). */
  lastSent?: WeekReading | null;
}
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<boolean | WeekMemoWriteResult>;

type Job = {
  r: WeekReading;
  t: number;
  key: string;
  epoch: number;
  write: WeekMemoWrite;
  cancelled: boolean;
  /** 쓰기 결과가 정해짐(running에서 아직 안 빠졌어도 합류 대상 아님). */
  finished: boolean;
  promise: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome) => void;
};
/** 이 프로세스가 실제로 보낸 마지막 쓰기(lastIssued)와 결과(lastOk: 진행 중 null, 끝나면 성공 여부). */
type Issued = { r: WeekReading; t: number; key: string; ok: boolean | null };

let epoch = 0; // resetWeekMemoSyncForTest 이전 쓰기가 새 상태를 건드리지 않게
let cur: number | null = null; // 지금 다루는 가장 새 실시간 값의 checkedAt(ms)
let curVal: WeekReading | null = null; // cur 시각에서 가장 나중에 등록된 값(같은 시각 다른 값이면 나중 것)
let attempts = new Map<string, number>(); // cur 시각의 값별 시도 횟수
let lastIssued: Issued | null = null;
let running: Job | null = null; // 일꾼이 지금 실행 중인 쓰기
let next: Job | null = null; // 다음에 쓸 값 한 칸
let idleWaiters: (() => void)[] = [];

const valueKey = (r: WeekReading) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;
const isCurrent = (j: Job) => j.epoch === epoch && !j.cancelled && cur === j.t && curVal !== null && valueKey(curVal) === j.key;

/** 지금 일꾼이 실행 중인 쓰기와 한 칸에 대기 중인 쓰기가 모두 끝날 때까지(성공·실패 상관없이) 기다린다. reject 없음. */
export function awaitWeekMemoIdle(): Promise<void> {
  if (!running && !next) return Promise.resolve();
  return new Promise<void>((res) => { idleWaiters.push(res); });
}

/** 지금 실행 중이거나 한 칸에 대기 중인 쓰기가 있는가(동기). 기다림이 끝난 직후 새 쓰기가 들어왔는지 다시 볼 때 쓴다. */
export function weekMemoBusy(): boolean {
  return running !== null || next !== null;
}

function flushIdle(): void {
  const ws = idleWaiters;
  idleWaiters = [];
  for (const w of ws) w();
}

/** 실제로 쓰지 않고 끝난 쓰기(보존·취소)는 이 값의 시도 횟수에서 뺀다(그사이 더 새 시각이 왔으면 이미 새로 셌다). */
function giveBackAttempt(j: Job): void {
  if (j.epoch !== epoch || cur !== j.t) return;
  const n = attempts.get(j.key) ?? 0;
  if (n > 0) attempts.set(j.key, n - 1);
}

/** 취소된 쓰기는 'stale' — 다른 낡은 호출처럼, 이미 시작·대기 중인 더 새 쓰기가 끝난 뒤에 알린다. */
function settleStale(j: Job): void {
  void awaitWeekMemoIdle().then(() => j.resolve("stale"));
}

function cancelSlot(): void {
  const j = next;
  if (!j) return;
  next = null;
  j.cancelled = true;
  giveBackAttempt(j);
  settleStale(j);
}

async function execute(j: Job): Promise<WeekMemoSyncOutcome> {
  if (!isCurrent(j)) {
    j.cancelled = true;
    giveBackAttempt(j);
    return "stale";
  }
  let mine: Issued | null = null;
  const markSent = () => {
    if (mine || j.epoch !== epoch) return;
    mine = { r: j.r, t: j.t, key: j.key, ok: null };
    lastIssued = mine;
  };
  let deferred = false;
  // proceed()가 false를 주는 순간 취소를 정한다: 쓰기 함수가 "cancelled"로 끝나 running에서 빠지기 전 한 박자에
  // 같은 값이 다시 와도 이 작업에 합류하지 않고 새로 예약하게(시험장 #702: A·B·A 셋 다 stale·쓰기 0회).
  const proceed = () => { const ok = isCurrent(j); if (!ok) j.cancelled = true; return ok; };
  const ctx: WeekMemoWriteCtx = { proceed, onSend: markSent, deferSend: () => { deferred = true; }, lastSent: lastIssued?.r ?? null };
  let res: boolean | WeekMemoWriteResult;
  try {
    const p = j.write(j.r, ctx); // 첫 await 전까지는 동기로 돈다: deferSend를 부르지 않은 쓰기는 지금 보낸 것으로 본다
    if (!deferred) markSent();
    res = await p;
  } catch { res = false; }
  // 결과가 정해진 이 순간 끝남을 표시한다: pump가 running을 비우기 전 한 박자에 같은 값이 와도 끝난 작업에 붙어
  // 이미 정해진 결과(예: failed)를 받지 않고 규칙(reused·횟수 안에서 다시 쓰기)대로 가게.
  j.finished = true;
  if (typeof res === "boolean" || res === "written") markSent();
  const done = (ok: boolean) => { if (mine) (mine as Issued).ok = ok; };
  if (res === true || res === "written") { done(true); return "written"; }
  if (res === "skipped") { giveBackAttempt(j); return "skipped"; }
  if (res === "cancelled") { j.cancelled = true; giveBackAttempt(j); return "stale"; }
  done(false); // false·"failed"·알 수 없는 값 — 성공으로 치지 않는다
  return "failed";
}

async function pump(): Promise<void> {
  if (running) return;
  const myEpoch = epoch;
  while (next && epoch === myEpoch) {
    const j = next;
    next = null;
    running = j;
    const outcome = await execute(j);
    if (epoch !== myEpoch) { j.resolve(outcome); return; }
    running = null;
    if (outcome === "stale") settleStale(j);
    else j.resolve(outcome);
  }
  if (epoch === myEpoch && !running && !next) flushIdle();
}

/**
 * r = 호출자가 본 유효한 실시간 값. opts.skip: "same"(읽어 둔 메모가 같은 값) | "newer"(읽어 둔 메모가 같거나 더 새 시각의 다른 값,
 * 또는 더 새 시각). 쓸 필요와 상관없이 모든 유효한 값의 checkedAt을 최신으로 등록한다.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  // (가) 낡은 값(또는 시각을 알 수 없는 값)은 쓰지 않되, 이미 시작·대기 중인 더 새 쓰기가 끝날 때까지 기다린다.
  if (!Number.isFinite(t) || (cur !== null && t < cur)) {
    await awaitWeekMemoIdle();
    return "stale";
  }
  if (cur === null || t > cur) {
    cur = t;
    attempts = new Map();
  }
  curVal = r; // 같은 시각 다른 값이면 나중에 등록된 값을 채택
  if (next && !isCurrent(next)) cancelSlot(); // 한 칸의 낡은 예약은 쓰지 않는다(실행 중 쓰기는 PATCH 직전 proceed로 멈춤)
  // (나) 쓸 필요 판단
  if (opts.skip === "newer") {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  const key = valueKey(r);
  // 같은 값의 앞 작업이 예약·다시 읽기·쓰기 중이면(취소가 정해진 것 말고) 붙어서 그 결과를 같이 받는다.
  const active = [running, next].find((j) => j && j.epoch === epoch && !j.cancelled && !j.finished && j.t === t && j.key === key);
  if (active) return active.promise;
  if (opts.skip === "same" && (!lastIssued || (lastIssued.ok === true && valueKey(lastIssued.r) === key))) {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  // (다) 같은 checkedAt·같은 값
  if (lastIssued && lastIssued.ok === true && lastIssued.t === t && lastIssued.key === key) return "reused";
  const n = attempts.get(key) ?? 0;
  if (n >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 한 칸에 넣고 일꾼을 깨운다
  attempts.set(key, n + 1);
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const job: Job = { r, t, key, epoch, write, cancelled: false, finished: false, promise, resolve };
  cancelSlot(); // 남아 있다면 다른 값(같은 값이면 위에서 붙었다)
  next = job;
  void pump();
  return promise;
}

export function resetWeekMemoSyncForTest(): void {
  epoch++;
  cur = null;
  curVal = null;
  attempts = new Map();
  lastIssued = null;
  running = null;
  const j = next;
  next = null;
  if (j) { j.cancelled = true; j.resolve("stale"); }
  flushIdle();
}
