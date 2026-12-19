// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다. Server-only, 모듈 메모리.
//
// 구조: 쓰는 일꾼 하나(pump) + 다음에 쓸 값 한 칸(queued) + 지금 쓰는 것(running). 한 프로세스의 메모 쓰기는 늘 한 번에
// 하나씩만 돈다. 새 값이 오면 한 칸의 옛 예약은 'stale'로 치워지고(취소가 정해진 예약에는 합류하지 않음), 일꾼은 다음
// 박자(await null)에 시작해 같은 박자에 연달아 들어온 값 중 가장 새 값만 쓴다. 실제 라벨 PATCH는 취소할 수 없으므로
// 낡은 값이 새 값보다 늦게 끝나 덮어쓰는 일을 '실행 순서'로 막는다.
//
// 등록: 유효한 실시간 값은 쓰기가 필요하든 말든 모두 '최신 등록'(cur 확인 시각 + 그 시각의 마지막 값 curKey)을 갱신한다.
//   더 옛 확인 시각 → 'stale'. 같은 확인 시각에 다른 값 → 나중에 등록된 값을 채택(동시 조회 결과가 다를 수 있음).
// 시도 횟수: 한 확인 시각 안에서 값(pct·resetsAt)별로 따로 센다(A→B→A로 번갈아 상한을 넘을 수 없음). 더 새 확인 시각이
//   오면 모두 0부터. 'written'·'failed'만 센다('skipped'·'stale'은 바깥 쓰기를 안 보냈고 상한을 쓰지 않음).
// 쓰기 기록: lastIssued·lastOk 는 '실제 쓰기를 보낸 순간'(staged 쓰기는 ctx.begin() 이 true를 준 순간, 아니면 write 호출
//   순간)에만 바뀐다. 다시 읽기 실패·토큰 없음·시간 초과·더 새 허브 값 보존처럼 보내기 전에 끝난 일은 기록을 바꾸지 않는다.
//
// 보장 범위(못 하는 것): 이 프로세스(서버 인스턴스) 안에서만 줄을 세운다. 인스턴스가 여러 개거나 엔진(GitHub Actions)이
//   같은 라벨을 쓰는 것과는 원자적이지 않다 — 쓰기 직전 허브를 다시 읽어 더 새 값이면 보존하지만(writeWeekMemo), 그 읽기와
//   PATCH 사이에 엔진이 쓴 값은 덮을 수 있다. 시간 초과로 끊은 PATCH가 GitHub 쪽에서는 늦게 반영될 수도 있다.
import type { WeekReading } from "./weeklyLock";

/** 한 확인 시각·한 값에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 이 프로세스가 이 값을 방금 썼다(자기 쓰기 성공, 또는 같은 값의 진행 중·예약된 쓰기에 합류해 성공)
 * reused : 이전 요청에서 이미 성공해서 쓰기 없이 돌려줌
 * failed : 쓰기 실패·throw·확인 불능·시도 상한 도달
 * stale  : 이미 더 새 값을 다루고 있어 쓰지 않음
 * skipped: 쓸 필요가 없어(호출자 판단, 또는 쓰기 직전 다시 읽은 허브 값이 더 새로움) 실제로 쓰지 않음 — done을 만들지 않는다
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 쓰기 함수 결과. true/"written" = 바깥 쓰기 성공, false/"failed" = 실패, "skipped" = 보내지 않음(더 새 허브 값), "stale" = begin() 이 false. */
export type WeekMemoWriteResult = boolean | "written" | "skipped" | "failed" | "stale";
/** staged 쓰기는 되돌릴 수 없는 바깥 호출(PATCH·POST) 바로 앞에서 begin() 을 부르고, false면 보내지 않고 "stale"을 돌려준다. */
export interface WeekMemoWriteCtx { begin: () => boolean }
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<WeekMemoWriteResult>;

interface Job {
  r: WeekReading;
  t: number;
  key: string;
  write: WeekMemoWrite;
  staged: boolean;
  tries: Map<string, number>;
  cancelled: boolean;
  result: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome | Promise<WeekMemoSyncOutcome>) => void;
  /** 이 일이 끝나거나(실행 완료) 취소되면 풀림 — awaitWeekMemoIdle 이 기다리는 것. */
  finished: Promise<void>;
  finish: () => void;
}

let epoch = 0;
let cur: number | null = null;
let curKey: string | null = null;
let tries = new Map<string, number>();
let lastIssued: WeekReading | null = null;
let lastOk: boolean | null = null;
let running: Job | null = null;
let queued: Job | null = null;
let pumping = false;

const keyOf = (r: WeekReading) => `${Number(r.pct)}@${new Date(Date.parse(r.resetsAt)).toISOString()}`;
const sameValue = (a: WeekReading, b: WeekReading) => keyOf(a) === keyOf(b);
const isCurrent = (j: Job) => j.t === cur && j.key === curKey;

/** 부른 때 이미 시작·대기 중인 일(except 제외)이 끝날 때까지. 그 뒤에 들어온 일은 기다리지 않는다. */
function idleSnapshot(except?: Job): Promise<void> {
  const ps = [running, queued].filter((j): j is Job => !!j && j !== except).map((j) => j.finished);
  return Promise.all(ps).then(() => undefined);
}

/** 취소된 일: 지금 시작·대기 중인 더 새 쓰기가 끝난 뒤 'stale'로 settle. */
function settleStale(j: Job): void {
  j.cancelled = true;
  j.finish();
  j.resolve(idleSnapshot(j).then(() => "stale" as const));
}

function newJob(r: WeekReading, t: number, key: string, write: WeekMemoWrite, staged: boolean): Job {
  let resolve!: Job["resolve"];
  let finish!: () => void;
  const result = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const finished = new Promise<void>((res) => { finish = res; });
  return { r, t, key, write, staged, tries, cancelled: false, result, resolve, finished, finish };
}

function ensurePump(): void {
  if (pumping) return;
  pumping = true;
  void pump(epoch);
}

async function pump(myEpoch: number): Promise<void> {
  await null; // 다음 박자에 시작: 같은 박자에 연달아 들어온 값 중 가장 새 값만 쓴다
  try {
    while (myEpoch === epoch && queued) {
      const job = queued;
      queued = null;
      running = job;
      await runJob(job, myEpoch);
      if (myEpoch === epoch) running = null;
    }
  } finally {
    if (myEpoch === epoch) pumping = false;
  }
}

async function runJob(job: Job, myEpoch: number): Promise<void> {
  if (!isCurrent(job)) { settleStale(job); return; } // 꺼낼 때 검사: 기다리는 동안 더 새 등록이 생김
  const before = { lastIssued, lastOk };
  let issued = false;
  const issue = () => { issued = true; lastIssued = job.r; lastOk = null; };
  const ctx: WeekMemoWriteCtx = {
    begin: () => {
      if (issued) return true;
      // 보내기 직전 검사: 다시 읽는 동안 더 새 등록이 생김. 취소는 바로 표시 — running 에서 지워지기 전 한 박자에 온 같은 값이 합류하지 않게
      if (myEpoch !== epoch || !isCurrent(job)) { job.cancelled = true; return false; }
      issue();
      return true;
    },
  };
  if (!job.staged) issue();
  let res: WeekMemoWriteResult;
  try { res = await job.write(job.r, ctx); } catch { res = false; }
  const outcome: WeekMemoSyncOutcome = res === true || res === "written" ? "written" : res === "skipped" ? "skipped" : res === "stale" ? "stale" : "failed";
  if (myEpoch === epoch) {
    if (outcome === "written" || outcome === "failed") {
      if (issued && lastIssued === job.r) lastOk = outcome === "written";
      job.tries.set(job.key, (job.tries.get(job.key) ?? 0) + 1);
    } else if (issued && lastIssued === job.r) {
      // staged 가 아닌 쓰기가 "보내지 않았다"고 알림: 그 시점의 실제 기록은 이 일 직전 값(쓰기는 한 줄로만 돌아 그새 바뀐 것 없음)
      lastIssued = before.lastIssued;
      lastOk = before.lastOk;
    }
  }
  if (outcome === "stale") { settleStale(job); return; }
  job.finish();
  job.resolve(outcome);
}

/**
 * 실시간 값 r을 허브 메모에 맞춘다. opts.skip: "same" = 호출자가 읽은 메모가 r과 같은 값, "newer" = 호출자가 읽은 메모가
 * 더 새로움(절대 쓰지 않음). opts.staged: write 가 ctx.begin() 을 보내기 직전에 부른다(쓰기 기록을 그때 남김).
 * 절대 throw 하지 않는다.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite | ((r: WeekReading) => Promise<WeekMemoWriteResult>), opts: { skip?: "same" | "newer"; staged?: boolean } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r?.checkedAt);
  if (!r || !Number.isFinite(t) || !Number.isFinite(Date.parse(r.resetsAt)) || !Number.isFinite(Number(r.pct))) return "failed";
  const key = keyOf(r);
  // (가) 등록
  if (cur !== null && t < cur) { await idleSnapshot(); return "stale"; }
  if (cur === null || t > cur) { cur = t; tries = new Map(); }
  curKey = key;
  // (나) 쓸 필요 판단
  if (opts.skip === "newer") { await idleSnapshot(); return "skipped"; }
  const same = [running, queued].find((j) => j && !j.cancelled && j.t === t && j.key === key);
  if (same) return same.result; // 같은 값의 앞 작업(예약·다시 읽는 중·쓰는 중)에 붙어 같은 결과
  if (opts.skip === "same" && (lastIssued === null || (lastOk === true && sameValue(lastIssued, r)))) { await idleSnapshot(); return "skipped"; }
  // (다) 쓰기 규칙
  if (lastOk === true && lastIssued && Date.parse(lastIssued.checkedAt) === t && sameValue(lastIssued, r)) return "reused";
  if ((tries.get(key) ?? 0) >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 예약: 한 칸의 옛 예약은 치운다
  const job = newJob(r, t, key, write as WeekMemoWrite, Boolean(opts.staged));
  const prev = queued;
  queued = job;
  if (prev) settleStale(prev);
  ensurePump();
  return job.result;
}

/** 부른 때 이미 시작·대기 중인 모든 메모 쓰기가 (성공이든 실패든) 끝날 때까지. reject 없음, 쓰기를 새로 시작하지 않음. */
export function awaitWeekMemoIdle(): Promise<void> {
  return idleSnapshot();
}

/** 지금 시작했거나 대기 중인 메모 쓰기가 있는가. 기다린 뒤 다음 일 바로 앞에서 다시 확인하는 데 쓴다. */
export function weekMemoBusy(): boolean {
  return !!(running || queued);
}

/** 테스트용: 시도 횟수·쓰기 기록 들여다보기. attempts 키는 "pct@resetsAt(ISO)". */
export function weekMemoSyncSnapshotForTest(): { checkedAt: string | null; attempts: Record<string, number>; lastIssued: WeekReading | null; lastOk: boolean | null; busy: boolean } {
  return {
    checkedAt: cur === null ? null : new Date(cur).toISOString(),
    attempts: Object.fromEntries(tries),
    lastIssued,
    lastOk,
    busy: !!(running || queued),
  };
}

export function resetWeekMemoSyncForTest(): void {
  epoch++;
  for (const j of [running, queued]) if (j) { j.cancelled = true; j.finish(); j.resolve("stale"); }
  cur = null;
  curKey = null;
  tries = new Map();
  lastIssued = null;
  lastOk = null;
  running = null;
  queued = null;
  pumping = false;
}
