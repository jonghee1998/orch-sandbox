// 2.104.6 상황판 실시간 Claude 주간 사용량 → 허브 메모(orch:claude-week) 쓰기 관리. 서버 인스턴스(프로세스)마다 따로다.
//
// 구조: 쓰는 일꾼 하나(running) + 다음에 쓸 값 한 칸(next). Promise를 손으로 이어 붙이지 않는다.
//   - 새 쓰기가 오면 한 칸의 예약을 바꿔 끼운다(밀려난 낡은 예약은 쓰지 않고 'stale').
//   - 일꾼은 다음 박자(await null 뒤)에 시작해, 같은 박자에 연달아 들어온 값 중 가장 새 값만 쓴다.
//   - 실제 쓰기(되돌릴 수 없는 PATCH·POST)는 한 번에 하나씩, 들어온 순서대로 실행된다 → 먼저 시작한 낡은 값이
//     최신 값보다 늦게 끝나 허브 메모를 덮는 일이 이 프로세스 안에서는 없다.
// 확인 시각(checkedAt) 규칙:
//   - 이보다 이전 값 → 쓰지 않고 'stale'(이미 시작·대기 중인 쓰기가 끝난 뒤 돌려줌).
//   - 더 새 값 → 상태(값별 시도 횟수·성공 여부) 모두 초기화. 같은 확인 시각 안에서는 pct·resetsAt 값별로 따로 센다.
//   - 같은 확인 시각에 다른 값 → 나중에 등록된 값을 채택(진행 중인 다른 값 쓰기에 합류하지 않음, 횟수 공유 안 함).
// 실제 쓰기 기록(lastIssued·lastOk)은 쓰기 함수가 바깥 호출 직전에 ctl.begin()을 부른 순간부터다.
//   다시 읽어 보니 생략한 것·바깥 호출 전 실패(토큰 없음·재조회 실패·시간 초과)는 기록을 바꾸지 않는다.
// 보장 범위: 엔진(GitHub Actions)이나 다른 상황판 인스턴스의 쓰기와는 원자적이지 않다. 쓰기 직전에 허브 메모를 다시 읽어
//   더 새 값이면 보존하지만, 그 재조회와 PATCH 사이에 바깥에서 쓴 값은 덮일 수 있다(GitHub 라벨에 조건부 쓰기가 없음).
import type { WeekReading } from "./weeklyLock";

/** 한 checkedAt·한 값에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** 쓰기 함수의 결과: 실제로 씀 / 쓰기 직전 다시 읽어 생략(더 새 허브 값 보존·같은 내용) / 실패. true·false도 받는다(written·failed). */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";
/** begin(): 실제 바깥 쓰기를 보내기 직전에 부른다. false면 그새 더 새 값이 등록됐으니 쓰지 말고 돌아간다.
 *  인자 하나(r)만 받는 쓰기 함수는 부르는 순간을 실제 쓰기 시작으로 본다(sync가 대신 begin). */
export interface WeekMemoWriteCtl { begin: () => boolean }
export type WeekMemoWriter = (r: WeekReading, ctl: WeekMemoWriteCtl) => Promise<boolean | WeekMemoWriteResult>;

type Entry = { attempts: number; done: boolean; job: Job | null };
type Job = {
  r: WeekReading;
  t: number;
  key: string;
  entry: Entry;
  write: WeekMemoWriter;
  epoch: number;
  cancelled: boolean;
  /** 실제 바깥 쓰기를 시작함(begin 통과) — 그 뒤로는 무효화할 수 없다. */
  begun: boolean;
  /** 시도 횟수 되돌리기를 이미 함(한 번만). */
  rolledBack: boolean;
  /** 이 일 자체가 끝남(실행 완료 또는 취소) — awaitWeekMemoIdle이 기다린다. */
  finished: Promise<void>;
  finish: () => void;
  /** 부른 쪽이 받는 결과. */
  outcome: Promise<WeekMemoSyncOutcome>;
  settle: (o: WeekMemoSyncOutcome) => void;
};

let cur: number | null = null; // 지금 다루는 가장 새 checkedAt(ms)
let curKey: string | null = null; // 그 checkedAt에서 마지막으로 등록된 값
let entries = new Map<string, Entry>(); // cur의 값별 상태
let running: Job | null = null;
let next: Job | null = null;
let workerOn = false;
let lastIssued: WeekReading | null = null; // 마지막으로 실제 쓰기를 시작한 값
let lastOk: boolean | null = null; // 그 쓰기의 결과(진행 중 null)
let epoch = 0;

const isoKey = (v: string) => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : String(v); };
const keyOf = (r: WeekReading) => `${Number(r.pct)}@${isoKey(r.resetsAt)}`;
const sameValue = (a: WeekReading, b: WeekReading) => keyOf(a) === keyOf(b);
const sameReading = (a: WeekReading, b: WeekReading) => sameValue(a, b) && Date.parse(a.checkedAt) === Date.parse(b.checkedAt);
const isCurrent = (job: Job) => job.epoch === epoch && !job.cancelled && cur === job.t && curKey === job.key;

/** 부른 때 이미 시작·대기 중인 메모 쓰기가 (성공이든 실패든) 끝날 때까지. 뒤에 들어온 쓰기는 기다리지 않는다. reject 없음. */
export function awaitWeekMemoIdle(): Promise<void> {
  const w = [running?.finished, next?.finished].filter((p): p is Promise<void> => !!p);
  return w.length ? Promise.all(w).then(() => undefined) : Promise.resolve();
}

/** 지금 시작·대기 중인 메모 쓰기가 있는지(동기). awaitWeekMemoIdle 뒤에 새 쓰기가 들어왔는지 다시 확인할 때 쓴다. */
export function weekMemoBusy(): boolean {
  return running !== null || next !== null;
}

function rollback(job: Job): void {
  if (job.rolledBack) return;
  job.rolledBack = true;
  job.entry.attempts = Math.max(0, job.entry.attempts - 1);
  if (job.entry.job === job) job.entry.job = null;
}

/** 아직 바깥 쓰기를 시작하지 않은 일을 무효화: 합류 대상에서 빼고 횟수를 되돌린다(begin은 거부, 꺼낼 때는 cancel). */
function invalidate(job: Job | null, upTo: number): void {
  if (!job || job.epoch !== epoch || job.begun || job.cancelled || job.t > upTo) return;
  job.cancelled = true;
  rollback(job);
}

/** 쓰지 않고 끝난 예약(밀려남·그새 낡음): 시도 횟수에서 빼고, 지금 남은 쓰기가 끝난 뒤 'stale'. */
function cancel(job: Job): void {
  job.cancelled = true;
  rollback(job);
  job.finish();
  void awaitWeekMemoIdle().then(() => job.settle("stale"));
}

async function execute(job: Job): Promise<WeekMemoSyncOutcome> {
  let begun = false;
  let refused = false;
  const ctl: WeekMemoWriteCtl = {
    begin: () => {
      if (begun) return true;
      // 거부가 정해진 순간 합류 대상에서 뺀다(쓰기 함수가 돌아오기 전 박자에 같은 값이 와도 새로 예약하게).
      if (!isCurrent(job)) { if (!refused) { refused = true; job.cancelled = true; rollback(job); } return false; }
      begun = true;
      job.begun = true;
      lastIssued = job.r;
      lastOk = null;
      return true;
    },
  };
  // 인자 하나인 write(r)는 ctl.begin()을 부를 수 없으니, 부르는 순간을 실제 쓰기 시작으로 본다.
  // 그 함수가 'skipped'(다시 읽어 생략)를 돌려주면 실제 쓰기가 아니었으므로 앞 기록·횟수를 되살린다.
  const implicit = job.write.length < 2;
  const prevIssued = lastIssued, prevOk = lastOk;
  if (implicit && !ctl.begin()) return "stale";
  let raw: boolean | WeekMemoWriteResult;
  try { raw = await job.write(job.r, ctl); } catch { raw = false; }
  const res: WeekMemoWriteResult = raw === true || raw === "written" ? "written" : raw === "skipped" ? "skipped" : "failed";
  if (job.epoch !== epoch) return res === "written" ? "written" : "failed";
  if (refused && !begun) return "stale"; // 거부 때 이미 rollback
  if (!begun) {
    if (res === "skipped") { rollback(job); return "skipped"; } // 다시 읽어 생략: done·기록·횟수 그대로
    if (res === "failed") { if (job.entry.job === job) job.entry.job = null; return "failed"; } // 바깥 쓰기 전 실패: 기록 그대로
    lastIssued = job.r; // begin을 부르지 않는 쓰기 함수가 썼다고 알림 → 지금 기록
  }
  if (implicit && res === "skipped") {
    lastIssued = prevIssued; // 쓰기는 한 번에 하나라 그사이 다른 쓰기가 기록을 바꾸지 않았다
    lastOk = prevOk;
    rollback(job);
    if (job.entry.job === job) job.entry.job = null;
    return "skipped";
  }
  const ok = res === "written"; // ctl을 받는 쓰기 함수가 begin 뒤 'skipped'면 약속 위반 → 실패로 친다
  lastOk = ok;
  if (job.entry.job === job) job.entry.job = null;
  if (ok && cur === job.t && entries.get(job.key) === job.entry) job.entry.done = true;
  return ok ? "written" : "failed";
}

async function work(myEpoch: number): Promise<void> {
  await null; // 다음 박자: 같은 박자에 들어온 값 중 가장 새 것만
  while (myEpoch === epoch && next) {
    const job = next;
    next = null;
    if (!isCurrent(job)) { cancel(job); continue; }
    running = job;
    const out = await execute(job);
    if (myEpoch !== epoch) { job.finish(); job.settle(out); return; }
    running = null;
    job.finish();
    if (out === "stale") void awaitWeekMemoIdle().then(() => job.settle("stale"));
    else job.settle(out);
  }
  if (myEpoch === epoch) workerOn = false;
}

/**
 * 유효한 실시간 값 r을 허브 메모에 맞춘다. opts.skip: "same" = 호출자가 읽은 메모가 r과 값이 같음,
 * "newer" = 호출자가 읽은 메모가 확인 시각이 같거나 새롭고 값이 다름(절대 쓰지 않음). 쓰기 여부와 상관없이 r의 checkedAt을 등록한다.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWriter, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(String(r?.checkedAt ?? ""));
  if (!Number.isFinite(t)) return "failed";
  const key = keyOf(r);
  if (cur !== null && t < cur) { await awaitWeekMemoIdle(); return "stale"; }
  if (cur === null || t > cur) { cur = t; entries = new Map(); }
  curKey = key;
  if (opts.skip === "newer") {
    // 호출자가 이 확인 시각 이상인 허브 메모를 봤다: 같은 값이라도 아직 바깥 쓰기를 시작하지 않은 일은 쓰지 않게 한다.
    invalidate(running, t);
    invalidate(next, t);
    await awaitWeekMemoIdle();
    return "skipped";
  }
  let e = entries.get(key);
  if (!e) { e = { attempts: 0, done: false, job: null }; entries.set(key, e); }
  // 같은 값의 앞 작업이 예약·재조회·쓰기 중이면 그 결과를 같이 받는다(skip="same"이어도 따로 생략하지 않음).
  // 취소(cancel)·낡음으로 끝난 예약은 같은 동기 흐름에서 e.job을 비우므로(rollback) 취소가 정해진 예약에는 합류하지 않는다.
  if (e.job) return e.job.outcome;
  if (opts.skip === "same" && (lastIssued === null || (lastOk === true && sameValue(lastIssued, r)))) { await awaitWeekMemoIdle(); return "skipped"; }
  if (e.done && lastOk === true && lastIssued && sameReading(lastIssued, r)) return "reused";
  e.done = false; // 그 뒤 다른 값이 실제로 쓰였으면 옛 성공을 재사용하지 않는다
  if (e.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  e.attempts++;
  let finish!: () => void;
  let settle!: (o: WeekMemoSyncOutcome) => void;
  const finished = new Promise<void>((res) => { finish = res; });
  const outcome = new Promise<WeekMemoSyncOutcome>((res) => { settle = res; });
  const job: Job = { r, t, key, entry: e, write, epoch, cancelled: false, begun: false, rolledBack: false, finished, finish, outcome, settle };
  e.job = job;
  const prev = next;
  next = job;
  if (prev) cancel(prev);
  if (!workerOn) { workerOn = true; void work(epoch); }
  return outcome;
}

export function resetWeekMemoSyncForTest(): void {
  epoch++;
  cur = null;
  curKey = null;
  entries = new Map();
  running = null;
  next = null;
  workerOn = false;
  lastIssued = null;
  lastOk = null;
}

/** 테스트용 상태 보기(값 키 = "pct@resetsAt ISO"). */
export function weekMemoSyncSnapshotForTest(): { cur: string | null; attempts: Record<string, number>; done: Record<string, boolean>; lastIssued: WeekReading | null; lastOk: boolean | null } {
  const list = [...entries];
  return {
    cur: cur === null ? null : new Date(cur).toISOString(),
    attempts: Object.fromEntries(list.filter(([, e]) => e.attempts > 0).map(([k, e]) => [k, e.attempts])),
    done: Object.fromEntries(list.filter(([, e]) => e.done).map(([k]) => [k, true])),
    lastIssued,
    lastOk,
  };
}
