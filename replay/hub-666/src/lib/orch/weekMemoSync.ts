// 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(2.104.6).
// 엔진(scripts/orch/weekly-lock.mjs)은 이 메모만 읽으므로, 쓰기가 실패하면 다음 요청 때 다시 쓴다.
//
// 구조: 쓰는 일꾼 하나(running) + 다음에 쓸 값 한 칸(next). 손으로 Promise를 이어 붙이지 않는다.
//   - 같은 프로세스의 메모 쓰기는 한 번에 하나씩 실행된다(실제 라벨 PATCH는 취소할 수 없으므로 실행 순서로 막는다).
//   - 한 칸에는 언제나 '가장 나중에 등록된 값'만 들어간다. 더 새 값이 등록되면 한 칸의 옛 값은 취소(stale)된다.
//   - 일꾼은 다음 박자(await null 뒤)에 시작해, 같은 박자에 연달아 들어온 값 중 가장 새 값만 쓴다.
//   - 진행 중인 쓰기는 실제 쓰기(PATCH·POST) 바로 앞에서 ctx.beginWrite()로 자기가 아직 최신인지 다시 확인한다.
// 기록:
//   - 시도 횟수는 같은 checkedAt 안에서 값(pct·resetsAt)별로 따로 센다(첫 시도 포함 최대 WEEK_MEMO_MAX_ATTEMPTS).
//     더 새 checkedAt이 등록될 때만 모두 초기화한다. 시간 타이머로 다시 쓰지 않는다(다음 요청 때만).
//   - lastIssued·lastOk: 이 프로세스가 '실제로' 보낸 마지막 쓰기와 그 결과(진행 중이면 null).
//     다시 읽어 보니 쓸 필요가 없어 안 쓴 것(skipped)·실제 쓰기 전 실패(다시 읽기 실패·토큰 없음·시간 초과)는 기록하지 않는다.
//   - 'reused'는 마지막 실제 쓰기가 바로 이 값(확인 시각·pct·resetsAt)으로 성공했을 때만이다. 생략은 성공(done)이 아니다.
// 보장 범위: 한 서버 프로세스 안에서만 줄을 세운다. 서버가 여러 대이거나 엔진이 같은 라벨을 쓰는 것과는 원자적이지 않다
//   (쓰기 직전 다시 읽기와 PATCH 사이에 엔진이 쓰면 그 값을 덮을 수 있다 — 다음 엔진 기록이 다시 고친다).
import type { WeekReading } from "./weeklyLock";

/** 한 checkedAt·한 값에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 이 프로세스가 이 값을 방금 썼다(자기 쓰기 성공, 또는 같은 값 진행 중 쓰기에 합류해 성공)
 * reused : 이전 요청에서 이미 성공해서 쓰기 없이 돌려줌
 * failed : 쓰기 실패·throw·확인 불능·시도 상한 도달
 * stale  : 이미 더 새(또는 같은 확인 시각에 나중에 등록된) 값을 다루고 있어 쓰지 않음
 * skipped: 쓸 필요가 없어 쓰지 않음(호출자가 알렸거나, 쓰기 직전 다시 읽은 허브 값을 보존)
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 쓰기 콜백의 안쪽 결과. boolean도 받는다(true = written, false = failed). */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";

export interface WeekMemoWriteContext {
  /** 실제 쓰기(되돌릴 수 없는 바깥 호출) 바로 앞에서 부른다. false면 더 새 값이 등록된 것이니 쓰지 말고 끝낸다. */
  beginWrite: () => boolean;
}

/**
 * 쓰기 콜백. 인자를 하나만 받는 일반 write((r) => Promise<boolean>)는 부르는 순간을 실제 쓰기로 본다.
 * ctx를 받는 write(인자 둘)는 실제 쓰기 바로 앞에서 ctx.beginWrite()를 불러야 한다(다시 읽기 같은 준비는 쓰기로 안 셈).
 */
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteContext) => Promise<boolean | WeekMemoWriteResult>;

interface Job {
  r: WeekReading;
  key: string;
  vkey: string;
  write: WeekMemoWrite;
  issued: boolean;
  cancelled: boolean;
  finished: boolean;
  promise: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome) => void;
}

// pct는 메모 글자(weekMemo)와 같은 규칙(0~100, 소수 한 자리)으로 맞춘다: 0.1+0.2와 0.3, Number.MAX_VALUE와 1e308은 같은 메모라 같은 값.
const memoPct = (pct: number) => Math.max(0, Math.min(100, Math.round(Number(pct) * 10) / 10));
const valueKey = (r: WeekReading) => `${memoPct(r.pct)}|${Date.parse(r.resetsAt)}`;
const readingKey = (r: WeekReading) => `${Date.parse(r.checkedAt)}|${valueKey(r)}`;

let cur: number | null = null; // 지금 다루는 가장 새 checkedAt(ms)
let latestKey: string | null = null; // 가장 나중에 등록된 값(같은 checkedAt이면 나중 등록이 이김)
let attempts = new Map<string, number>(); // cur에서 값별 시도 횟수
let lastIssued: WeekReading | null = null;
let lastOk: boolean | null = null;
let running: Job | null = null;
let next: Job | null = null;
let pumping = false;
let gen = 0; // resetWeekMemoSyncForTest 뒤 옛 일꾼이 새 상태를 건드리지 않게

function idle(): Promise<void> {
  const ps = [running?.promise, next?.promise].filter((p): p is Promise<WeekMemoSyncOutcome> => !!p);
  return Promise.all(ps).then(() => undefined);
}

/** 한 칸의 예약을 취소한다. 그 예약을 기다리던 호출은, 지금 실행 중인 쓰기가 끝난 뒤 'stale'을 받는다. */
function cancel(job: Job): void {
  job.cancelled = true;
  if (next === job) next = null;
  const wait: Promise<unknown> = running ? running.promise : Promise.resolve();
  void wait.then(() => { job.finished = true; job.resolve("stale"); });
}

async function runJob(job: Job, g: number): Promise<void> {
  const map = attempts;
  map.set(job.vkey, (map.get(job.vkey) ?? 0) + 1);
  const ctx: WeekMemoWriteContext = {
    beginWrite: () => {
      if (g !== gen) return false;
      if (job.issued) return true;
      if (job.cancelled || latestKey !== job.key) { job.cancelled = true; return false; }
      job.issued = true;
      lastIssued = job.r;
      lastOk = null;
      return true;
    },
  };
  let result: boolean | WeekMemoWriteResult;
  // ctx를 받지 않는 일반 write((r) => Promise<boolean>)는 부르는 순간이 실제 쓰기다: 호출 직전에 최신인지 확인하고
  // lastIssued=r·lastOk=null로 기록한다(진행 중 들어온 same 값이 이 쓰기를 성공으로 오해해 생략하지 않게).
  const plain = job.write.length < 2;
  if (plain && !ctx.beginWrite()) result = "skipped";
  else {
    try { result = await job.write(job.r, ctx); } catch { result = false; }
  }
  let outcome: WeekMemoSyncOutcome;
  if (job.cancelled) outcome = "stale";
  else if (result === true || result === "written") outcome = "written";
  else if (result === "skipped") outcome = "skipped";
  else outcome = "failed";
  if (g === gen) {
    if (job.issued) lastOk = outcome === "written";
    else if (!job.cancelled && (typeof result === "boolean" || result === "written")) {
      // ctx를 받지만 beginWrite를 부르지 않은 쓰기 함수: 끝난 뒤에라도 실제로 쓴 것으로 센다(진행 중 표시는 못 함).
      lastIssued = job.r;
      lastOk = outcome === "written";
    }
    if (outcome === "stale" || outcome === "skipped") map.set(job.vkey, Math.max(0, (map.get(job.vkey) ?? 1) - 1));
  }
  job.finished = true;
  job.resolve(outcome);
}

async function pump(g: number): Promise<void> {
  await null; // 같은 박자에 연달아 들어온 값 중 가장 새 값만 쓰게 다음 박자에 시작
  while (g === gen && next) {
    const job = next;
    next = null;
    running = job;
    await runJob(job, g);
    if (g !== gen) return;
    running = null;
  }
  if (g === gen) pumping = false;
}

function schedule(r: WeekReading, key: string, write: WeekMemoWrite): Promise<WeekMemoSyncOutcome> {
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const job: Job = { r, key, vkey: valueKey(r), write, issued: false, cancelled: false, finished: false, promise, resolve };
  next = job; // 한 칸의 다른 값은 등록 때 이미 취소됐다(같은 값이면 합류했다)
  if (!pumping) { pumping = true; void pump(gen); }
  return promise;
}

function activeJob(key: string): Job | null {
  if (running && !running.cancelled && !running.finished && running.key === key) return running;
  if (next && next.key === key) return next; // 취소된 예약은 cancel()이 곧바로 한 칸에서 뺀다
  return null;
}

/**
 * r(호출자가 본 유효한 실시간 값)을 허브 메모에 맞춘다. reject하지 않는다.
 *   opts.skip 없음 : 써야 한다.
 *   skip="same"    : 호출자가 읽어 둔 메모가 r과 pct·resetsAt이 같다.
 *   skip="newer"   : 호출자가 읽어 둔 메모가 r보다 확인 시각이 같거나 새롭다(다른 쪽이 기록함) — 절대 쓰지 않는다.
 * 쓰기 필요 여부와 상관없이 r의 checkedAt을 최신으로 등록한다(더 새 값이 오면 옛 값의 쓰기를 막기 위해).
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  if (!Number.isFinite(t) || !Number.isFinite(Date.parse(r.resetsAt)) || !Number.isFinite(Number(r.pct))) return "failed";
  // (가) 등록: 더 옛 값은 지금 쓰기들이 끝난 뒤 stale
  if (cur !== null && t < cur) { await idle(); return "stale"; }
  if (cur === null || t > cur) { cur = t; attempts = new Map(); }
  const key = readingKey(r);
  latestKey = key;
  if (next && next.key !== key) cancel(next);
  // (나) skip="newer": 더 새 허브 메모를 덮지 않는다
  if (opts.skip === "newer") { await idle(); return "skipped"; }
  // 같은 값의 앞 작업(예약·다시 읽는 중·쓰는 중)이 있으면 붙어서 같은 결과
  const active = activeJob(key);
  if (active) return active.promise;
  // skip="same": 이 프로세스가 쓴 적이 없거나, 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략(부른 때의 상태로 정함)
  if (opts.skip === "same" && (lastIssued === null || (lastOk === true && valueKey(lastIssued) === valueKey(r)))) {
    await idle();
    return "skipped";
  }
  // (다) 쓰기 규칙
  if (lastIssued && lastOk === true && readingKey(lastIssued) === key) return "reused";
  if ((attempts.get(valueKey(r)) ?? 0) >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 다음에 쓸 값 한 칸에 넣는다
  return schedule(r, key, write);
}

/** 부른 때 이미 시작·대기 중인 메모 쓰기가 성공이든 실패든 끝날 때까지 기다린다(reject 없음, 새 쓰기 안 함). */
export function awaitWeekMemoIdle(): Promise<void> {
  return idle();
}

/** 지금 실행 중이거나 대기 중인 메모 쓰기가 있는가(기다린 뒤 새 쓰기가 들어왔는지 다시 확인하는 데 쓴다). */
export function weekMemoBusy(): boolean {
  return !!(running || next);
}

/** 테스트용: 값별 시도 횟수와 마지막 실제 쓰기 기록. */
export function weekMemoSyncStateForTest(r?: WeekReading): { attempts: number; lastIssued: WeekReading | null; lastOk: boolean | null; busy: boolean } {
  const n = r && cur !== null && Date.parse(r.checkedAt) === cur ? attempts.get(valueKey(r)) ?? 0 : 0;
  return { attempts: n, lastIssued, lastOk, busy: !!(running || next) };
}

export function resetWeekMemoSyncForTest(): void {
  gen++;
  cur = null;
  latestKey = null;
  attempts = new Map();
  lastIssued = null;
  lastOk = null;
  running = null;
  next = null;
  pumping = false;
}
