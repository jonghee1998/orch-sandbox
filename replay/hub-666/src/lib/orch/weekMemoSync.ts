// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다 — 엔진(weekly-lock.mjs)은
// 저장소마다 이 메모만 읽으므로, 쓰기가 실패하면 엔진과 상황판의 잠금 판정이 갈릴 수 있었다.
//
// 구조: 쓰는 일꾼 하나 + 다음에 쓸 값 한 칸(next). 한 번에 하나만 실행하고, 일꾼은 다음 박자(await null)에 시작해
//   같은 박자에 연달아 들어온 값 중 가장 새 값만 쓴다. 새 값이 등록되면 칸에 남아 있던 낡은 예약은 그 자리에서 취소(stale).
// 등록: 유효한 실시간 값은 쓸 필요가 없어도(skip) 모두 '최신 값'으로 등록한다 — 확인 시각(checkedAt)이 더 새로우면 상태를
//   새로 시작하고, 같은 확인 시각에 다른 값(pct·resetsAt)이면 나중에 등록된 값을 채택한다(값별 시도 횟수·성공은 따로 보존).
// 실제 쓰기: 되돌릴 수 없는 바깥 호출(PATCH·POST)을 보내는 순간부터. 쓰기 함수가 두 번째 인자(ctx)를 받으면 그 직전에
//   ctx.beforePut()을 부르고(여기서 최신 등록인지 다시 본다), 받지 않는 쓰기 함수는 부르는 순간을 실제 쓰기로 본다.
//   다시 읽어 보니 안 써도 되는 것(skipped)은 성공(done)도 쓰기 기록(lastIssued·lastOk)도 아니고 시도 횟수에도 넣지 않는다.
// 보장 범위: 같은 서버 프로세스 안의 쓰기 순서·횟수만 보장한다. 서버가 여러 대면 서버마다 따로 3번이고, 엔진이 쓰는 것과는
//   원자적이지 않다(쓰기 직전 다시 읽은 뒤 PATCH가 도착하기 전 사이에 엔진이 쓴 값은 덮일 수 있음 — 엔진은 다음 기록에서 다시 쓴다).
import type { WeekReading } from "./weeklyLock";

/** 한 확인 시각·한 값에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** 쓰기 함수 안쪽 결과: written = 실제로 씀, skipped = 다시 읽어 보니 안 써도 됨(더 새 값·같은 내용), failed = 확인 불능·쓰기 실패. */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";
export interface WeekMemoWriteCtx {
  /** 실제 쓰기(PATCH·POST) 바로 앞에 부른다. false면 그새 더 새 값이 등록된 것이니 쓰지 말고 "skipped"를 돌려준다. */
  beforePut(): boolean;
}
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<boolean | WeekMemoWriteResult>;

type Val = { attempts: number; done: boolean; inflight: Job | null };
type State = { ck: number; key: string; vals: Map<string, Val> };
type Job = {
  r: WeekReading;
  key: string;
  state: State;
  write: WeekMemoWrite;
  promise: Promise<WeekMemoSyncOutcome>;
  settle: (o: WeekMemoSyncOutcome) => void;
  /** 끝나거나 취소되면 풀림(awaitWeekMemoIdle용, reject 없음). */
  finished: Promise<void>;
  finish: () => void;
};
type Issue = { r: WeekReading; ok: boolean | null };

let state: State | null = null; // 지금 다루는 가장 새 확인 시각과 그 안의 최신 값
let lastIssue: Issue | null = null; // 이 프로세스가 마지막으로 실제 쓰기를 시작한 값과 결과(진행 중이면 null)
let running: Job | null = null;
let next: Job | null = null;
let working = false;
let epoch = 0;

const keyOf = (r: WeekReading) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;
const isCurrent = (j: Job) => j.state === state && state.key === j.key;
function valOf(s: State, key: string): Val {
  let v = s.vals.get(key);
  if (!v) s.vals.set(key, (v = { attempts: 0, done: false, inflight: null }));
  return v;
}

/** 등록. 더 이전 확인 시각이면 false(stale). 새 등록 때문에 최신이 아니게 된 예약은 그 자리에서 취소한다. */
function register(key: string, ck: number): boolean {
  if (!state || ck > state.ck) state = { ck, key, vals: new Map() };
  else if (ck < state.ck) return false;
  else state.key = key;
  if (next && !isCurrent(next)) cancel(next);
  return true;
}

function cancel(job: Job): void {
  if (next === job) next = null;
  const v = job.state.vals.get(job.key);
  if (v && v.inflight === job) { v.inflight = null; v.attempts--; } // 쓰지 않았으니 이 값의 횟수에 세지 않음
  job.finish();
  settleStale(job);
}

/** stale은 그때 이미 시작·대기 중인 (더 새) 쓰기가 끝난 뒤에 돌려준다. 같은 동기 구간에 들어온 예약까지 포함하도록 한 박자 뒤에 본다. */
function settleStale(job: Job): void {
  void Promise.resolve().then(awaitWeekMemoIdle).then(() => job.settle("stale"));
}

function kick(): void {
  if (working) return;
  working = true;
  const my = epoch;
  void (async () => {
    await null; // 다음 박자: 같은 박자에 들어온 값 중 가장 새 값만 남는다
    while (my === epoch && next) {
      const job = next;
      next = null;
      running = job;
      const o = await execute(job);
      if (running === job) running = null;
      job.finish();
      if (o === "stale") settleStale(job);
      else job.settle(o);
    }
    if (my === epoch) working = false;
  })();
}

async function execute(job: Job): Promise<WeekMemoSyncOutcome> {
  const run: { issued: Issue | null; dropped: boolean } = { issued: null, dropped: false }; // 콜백 안에서 바뀌므로 객체에 담는다
  const drop = () => {
    // 쓰지 않기로 정해진 순간 진행 중 표시를 같은 동기 구간에서 지운다 — 그 뒤 같은 값 재호출은 이 작업에 붙지 않고 새 작업이 된다.
    run.dropped = true;
    const v = job.state.vals.get(job.key);
    if (v && v.inflight === job) { v.inflight = null; v.attempts--; }
  };
  const ctx: WeekMemoWriteCtx = {
    beforePut: () => {
      if (run.issued) return true;
      if (run.dropped) return false;
      if (!isCurrent(job)) { drop(); return false; }
      run.issued = lastIssue = { r: job.r, ok: null };
      for (const [k, v] of job.state.vals) if (k !== job.key) v.done = false; // 메모가 이 값으로 바뀌므로 다른 값의 성공은 무효
      return true;
    },
  };
  if (job.write.length < 2) ctx.beforePut(); // ctx를 받지 않는 쓰기 함수: 부르는 순간이 실제 쓰기
  let res: boolean | WeekMemoWriteResult;
  try { res = await job.write(job.r, ctx); } catch { res = false; }
  const issued = run.issued;
  const ok = !!issued && (res === true || res === "written");
  if (issued && lastIssue === issued) issued.ok = ok;
  if (run.dropped) return "stale"; // 상태는 drop()에서 이미 정리함
  const v = job.state.vals.get(job.key);
  const mine = !!v && v.inflight === job;
  if (mine) v!.inflight = null;
  if (!issued && res === "skipped") {
    if (mine) v!.attempts--; // 안 썼으니 시도 횟수 그대로
    return isCurrent(job) ? "skipped" : "stale";
  }
  if (ok) {
    if (mine && job.state === state) v!.done = true;
    return "written";
  }
  return "failed";
}

/**
 * 실시간 값 r을 허브 메모에 맞춘다. opts.skip: "same" = 호출자가 읽은 메모가 r과 pct·resetsAt이 같음,
 * "newer" = 호출자가 읽은 메모가 확인 시각이 같거나 더 새로움(절대 덮지 않음). 없으면 써야 함.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const ck = Date.parse(r?.checkedAt);
  if (!Number.isFinite(ck)) return "failed"; // 모르는 시각은 등록하지 않음
  const key = keyOf(r);
  if (!register(key, ck)) { await awaitWeekMemoIdle(); return "stale"; }
  const s = state!;
  const pending = s.vals.get(key)?.inflight;
  // 건너뛸지는 부른 때의 상태로 정한다(진행 중인 쓰기는 성공으로 치지 않음). same이라도 같은 값의 작업이 이미 예약·시작됐으면
  // (다시 읽는 중이든 쓰는 중이든) 따로 생략으로 끝내지 않고 그 작업에 붙는다.
  if (opts.skip === "newer" || (opts.skip === "same" && !pending && (!lastIssue || (lastIssue.ok === true && keyOf(lastIssue.r) === key)))) {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  const v = valOf(s, key);
  if (v.done) return "reused";
  if (v.inflight) return v.inflight.promise; // 같은 값의 예약·진행 중 작업에 합류
  if (v.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  v.attempts++;
  let settle!: (o: WeekMemoSyncOutcome) => void;
  let finish!: () => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { settle = res; });
  const finished = new Promise<void>((res) => { finish = res; });
  const job: Job = { r, key, state: s, write, promise, settle, finished, finish };
  v.inflight = job;
  next = job; // 칸에 있던 예약은 register에서 이미 취소됨(같은 값이면 위에서 합류)
  kick();
  return promise;
}

/** 부른 때 이미 시작·대기 중인 메모 쓰기가 (성공이든 실패든) 끝날 때까지 기다린다. 새 쓰기를 시작하지 않고, 뒤에 들어온 쓰기는 기다리지 않는다. */
export function awaitWeekMemoIdle(): Promise<void> {
  const ps = [running?.finished, next?.finished].filter((p): p is Promise<void> => !!p);
  return Promise.all(ps).then(() => undefined);
}

/** 지금 시작·대기 중인 메모 쓰기가 있는지(동기). 기다린 뒤 다음 일 바로 앞에서 새 쓰기가 끼었는지 다시 확인하는 데 쓴다. */
export function weekMemoBusy(): boolean {
  return !!running || !!next;
}

export function resetWeekMemoSyncForTest(): void {
  epoch++;
  state = null;
  lastIssue = null;
  running = null;
  next = null;
  working = false;
}

/** 테스트용: r 값의 상태(현재 확인 시각 안에서)와 마지막 실제 쓰기. */
export function weekMemoSyncStateForTest(r?: WeekReading): { current: boolean; attempts: number; done: boolean; inflight: boolean; lastIssued: WeekReading | null; lastOk: boolean | null } {
  const ck = r ? Date.parse(r.checkedAt) : NaN;
  const v = r && state && state.ck === ck ? state.vals.get(keyOf(r)) : undefined;
  return {
    current: !!r && !!state && state.ck === ck && state.key === keyOf(r),
    attempts: v?.attempts ?? 0,
    done: v?.done ?? false,
    inflight: !!v?.inflight,
    lastIssued: lastIssue?.r ?? null,
    lastOk: lastIssue?.ok ?? null,
  };
}
