// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(서버 프로세스마다 따로).
//
// 구조: 쓰는 일꾼 하나(working) + 다음에 쓸 값 한 칸(pending) + 지금 쓰는 일(running). Promise 사슬을 손으로 잇지 않는다.
//   - 이 프로세스의 쓰기는 한 번에 하나씩 순서대로 실행된다. 라벨 PATCH 는 취소할 수 없으니 낡은 값이 늦게 끝나 새 값을 덮지 않게.
//   - 더 새 확인 시각(checkedAt)이 등록되면 대기 중인 낡은 값은 쓰지 않고('stale'), 실행 중이라도 바깥 호출 직전(ctx.proceed)에 다시 확인한다.
//     일꾼은 첫 작업도 비동기로 시작하므로 같은 박자에 낡은 값·새 값이 이어 오면 낡은 값은 실행 직전 검사에서 걸러진다.
//   - 기다림(awaitWeekMemoIdle·stale·skipped)은 부른 순간 이미 시작·대기 중인 쓰기까지만 기다린다(뒤에 온 쓰기로 늘어나지 않음).
//   - 같은 확인 시각에 다른 값이 오면(겹친 실시간 조회) 나중에 등록된 값을 채택한다. 진행 중인 다른 값 쓰기에 합류하지 않는다.
//   - 쓰기가 실패하면 다음 요청이 올 때 다시 쓴다. 같은 확인 시각 안에서 값(pct·resetsAt)별로 첫 시도 포함 최대
//     WEEK_MEMO_MAX_ATTEMPTS 번(타이머 없음). 더 새 확인 시각이 오면 모두 초기화.
//   - '실제 쓰기'는 되돌릴 수 없는 바깥 호출(PATCH·POST)을 보낸 순간부터다(write 가 ctx.proceed() 를 불러 true 를 받은 때).
//     그 전에 끝난 일(다시 읽기 실패·토큰 없음·시간 초과·더 새 허브 값 보존)은 쓰기 기록(lastIssued·lastOk)을 바꾸지 않는다.
//   - 생략(skipped)은 성공(done)이 아니다. skip="newer"(더 새 허브 메모)는 절대 쓰지 않는다.
//     skip="same" 은 이 프로세스가 실제로 쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다.
//   - 같은 값 호출은 그 값의 앞 작업(대기 중·다시 읽는 중·쓰는 중)에 붙어 같은 결과를 받는다. 취소가 정해진 작업에는 붙지 않는다.
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** write 가 돌려주는 값: true·"written" = 실제로 씀, false·"failed" = 실패, "skipped" = 쓰지 않음(더 새 허브 값 보존·같은 내용·취소). */
export type WeekMemoWriteResult = boolean | "written" | "skipped" | "failed";
/** proceed(): 바깥 쓰기 호출 바로 앞에서 부른다. false 면 쓰지 말 것(그새 더 새 값이 등록됨). true 면 그 순간부터 실제 쓰기로 기록된다. */
export type WeekMemoWriteCtx = { proceed: () => boolean };

type Issued = { r: WeekReading; ok: boolean | null };
type Slot = { attempts: number; done: boolean };
type Job = {
  epoch: number;
  r: WeekReading;
  t: number;
  key: string;
  slot: Slot;
  write: (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<WeekMemoWriteResult>;
  state: "pending" | "running" | "finished";
  canceled: boolean;
  refunded: boolean; // 취소로 이 작업의 시도 횟수를 이미 돌려줌
  issued: Issued | null;
  prevLast: Issued | null; // markIssued 직전의 쓰기 기록(인자 1개 write 가 "skipped" 를 주면 되돌림)
  clearedDone: Slot[]; // markIssued 가 done 을 지운 다른 값 칸
  promise: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome) => void;
};

let epoch = 0; // resetWeekMemoSyncForTest 이전 작업이 새 상태를 건드리지 않게
let cur: number | null = null; // 지금 다루는 가장 새 실시간 값의 checkedAt(ms)
let curKey: string | null = null; // cur 에서 가장 나중에 등록된 값
let slots = new Map<string, Slot>(); // cur 확인 시각 안의 값별 시도 횟수·성공
let pending: Job | null = null; // 다음에 쓸 값 한 칸
let running: Job | null = null; // 지금 쓰는 일
let working = false; // 일꾼이 돌고 있음
let last: Issued | null = null; // 마지막 실제 쓰기(lastIssued·lastOk)
let live = new Set<Job>(); // 아직 끝나지 않은(promise 가 settle 전인) 작업 — 대기 칸에서 취소돼 'stale' 을 기다리는 것 포함

// 같은 값 = 메모 글자가 같은 값: pct 는 weekMemo 와 같이 0.1 단위 반올림·0~100 으로 맞춘다(0.1+0.2 와 0.3, MAX_VALUE 와 100).
const valueKey = (r: WeekReading) => `${Math.max(0, Math.min(100, Math.round(Number(r.pct) * 10) / 10))}|${Date.parse(r.resetsAt)}`;
const sameValue = (a: WeekReading, b: WeekReading) => valueKey(a) === valueKey(b);
const isCurrent = (j: Job) => j.epoch === epoch && !j.canceled && j.t === cur && j.key === curKey;

/**
 * 부른 순간 이미 시작·대기 중인 메모 쓰기만 성공이든 실패든 끝날 때까지 기다린다. reject 없음, 새 쓰기를 시작하지 않음.
 * 부른 뒤 새로 등록된 쓰기는 기다리지 않는다(새 요청이 계속 와도 대기가 늘어나지 않게). 쓰기가 없으면 바로 끝난다.
 */
export function awaitWeekMemoIdle(): Promise<void> {
  const snap = [...live].map((j) => j.promise);
  if (!snap.length) return Promise.resolve();
  return Promise.all(snap).then(() => undefined);
}

/**
 * 이 프로세스에 아직 끝나지 않은 메모 쓰기가 있는지(동기 확인). awaitWeekMemoIdle 이 돌려준 뒤 호출자의 await 가 돌아오기 전
 * 한 박자에 새 쓰기가 들어올 수 있으니, 다음 일(cap 저장) 바로 앞에서 다시 확인하는 데 쓴다.
 */
export function weekMemoWriteInFlight(): boolean {
  return live.size > 0;
}

function settle(job: Job, outcome: WeekMemoSyncOutcome): void {
  live.delete(job);
  job.resolve(outcome);
}

function finish(job: Job, outcome: WeekMemoSyncOutcome): void {
  job.state = "finished";
  if (running === job) running = null;
  settle(job, outcome);
}

/** 대기 칸의 작업을 취소: 쓰지 않고, 취소하는 순간 이미 시작·대기 중이던 쓰기가 끝난 뒤 'stale'. */
function cancelPending(): void {
  const job = pending;
  if (!job) return;
  pending = null;
  job.canceled = true;
  job.state = "finished";
  live.delete(job); // 자기 자신은 기다리지 않는다
  const wait = awaitWeekMemoIdle();
  live.add(job);
  void wait.then(() => settle(job, "stale"));
}

/** 새 등록으로 최신이 아니게 된 작업을 정리한다. 바깥 호출을 이미 보낸 실행 중 작업은 끝까지 간다(취소 불가). */
function supersede(): void {
  if (pending && !isCurrent(pending)) cancelPending();
  if (running && !running.issued && !isCurrent(running)) {
    running.canceled = true;
    // 취소가 정해진 작업은 바깥 쓰기를 못 한다(proceed 가 false): 그 시도는 지금 바로 돌려줘서, 끝나기 전에 같은 값이 다시 와도 상한에 걸리지 않게.
    refund(running);
  }
}

function refund(job: Job): void {
  if (job.refunded || job.state !== "running") return;
  job.refunded = true;
  if (job.slot.attempts > 0) job.slot.attempts--;
}

function proceed(job: Job): boolean {
  if (!isCurrent(job) || job.state !== "running") return false;
  markIssued(job);
  return true;
}

function markIssued(job: Job): void {
  if (job.issued) return;
  job.prevLast = last;
  job.issued = { r: job.r, ok: null };
  last = job.issued;
  // 허브 메모가 이 값으로 바뀌(었을 수 있으)니 같은 확인 시각의 다른 값 성공은 더 이상 재사용하지 않는다.
  if (job.t === cur) for (const [k, s] of slots) if (k !== job.key && s.done) { s.done = false; job.clearedDone.push(s); }
}

/** 호출 순간 기록한 인자 1개 write 가 "skipped"(바깥 쓰기 안 함)를 주면 그 기록을 없던 일로 한다. 쓰기는 한 줄이라 그사이 다른 기록은 없다. */
function unmarkIssued(job: Job): void {
  if (!job.issued) return;
  if (last === job.issued) last = job.prevLast;
  for (const s of job.clearedDone) s.done = true;
  job.clearedDone = [];
  job.issued = null;
}

async function runJob(job: Job): Promise<void> {
  if (!isCurrent(job)) return finish(job, "stale");
  if (job.slot.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return finish(job, "failed");
  job.slot.attempts++;
  job.state = "running";
  // ctx 를 받지 않는 write(인자 1개, 예: (r) => Promise<boolean>)는 proceed 를 부를 수 없다: 호출하는 순간을 실제 쓰기 시작으로 본다
  // (보수적 — 일찍 기록하면 skip="same" 생략이 줄어 더 쓸 뿐, 덜 쓰지 않는다).
  if (job.write.length < 2) markIssued(job);
  let res: WeekMemoWriteResult = false;
  try { res = await job.write(job.r, { proceed: () => proceed(job) }); } catch { res = false; }
  if (job.epoch !== epoch) return finish(job, "stale");
  if (res === true || res === "written") {
    markIssued(job); // proceed 를 부르지 않는 write 도 썼다고 했으면 실제 쓰기로 기록
    job.issued!.ok = true;
    job.slot.done = true; // job.slot 은 job.t 의 칸이라 cur 가 바뀌었으면 버려진 칸이다(새 상태를 건드리지 않음)
    return finish(job, "written");
  }
  if (res === "skipped") {
    // 바깥 쓰기를 하지 않았다(write 의 약속): 인자 수와 상관없이 이 값의 시도 횟수에 세지 않고 쓰기 기록·done 은 그대로.
    unmarkIssued(job);
    refund(job);
    return finish(job, isCurrent(job) ? "skipped" : "stale");
  }
  if (job.issued) job.issued.ok = false;
  return finish(job, "failed");
}

function kick(): void {
  if (working) return;
  working = true;
  const my = epoch;
  void (async () => {
    // 첫 작업도 비동기로 시작한다(앞서 이어진 일 뒤에 실행되는 것과 같다): 같은 박자에 더 새 값이 이어 등록되면
    // 실행 직전 검사(runJob 의 isCurrent)로 낡은 값은 쓰지 않는다.
    await Promise.resolve();
    while (my === epoch && pending) {
      const job = pending;
      pending = null;
      running = job;
      await runJob(job);
    }
    if (my !== epoch) return;
    working = false;
  })();
}

function joinable(t: number, key: string): Job | null {
  for (const j of [running, pending]) {
    if (j && j.epoch === epoch && j.state !== "finished" && !j.canceled && j.t === t && j.key === key) return j;
  }
  return null;
}

/**
 * r: 호출자가 본 유효한 실시간 값. opts.skip 이 없으면 '써야 한다'.
 *   skip="same" : 호출자가 읽어 둔 메모가 r 과 pct·resetsAt 이 같다.
 *   skip="newer": 호출자가 읽어 둔 메모가 r 보다 확인 시각이 늦다(또는 같은 시각에 값이 다르다).
 * 쓸 필요와 별개로 모든 유효한 값의 checkedAt 을 최신으로 등록한다. reject 하지 않는다.
 */
export async function syncWeekMemo(
  r: WeekReading,
  write: (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<WeekMemoWriteResult>,
  opts: { skip?: "same" | "newer" } = {},
): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  // (가) 낡은 값: 쓰지 않고, 이미 시작·대기 중인 더 새 값의 쓰기가 끝날 때까지 기다린다.
  if (!Number.isFinite(t) || (cur !== null && t < cur)) {
    await awaitWeekMemoIdle();
    return "stale";
  }
  const key = valueKey(r);
  if (cur === null || t > cur) {
    cur = t;
    slots = new Map();
  }
  curKey = key; // 같은 확인 시각이면 나중에 등록된 값을 채택
  supersede();
  // (나) 쓸 필요 판단 — 부른 때의 상태로 정한다.
  if (opts.skip === "newer") {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  const j = joinable(t, key);
  if (j) return j.promise;
  if (opts.skip === "same" && (!last || (last.ok === true && sameValue(last.r, r)))) {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  // (다) 같은 확인 시각·같은 값의 쓰기 규칙
  let slot = slots.get(key);
  if (!slot) slots.set(key, (slot = { attempts: 0, done: false }));
  if (slot.done) return "reused";
  if (slot.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 다음에 쓸 값 칸에 넣고 일꾼을 깨운다.
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const job: Job = { epoch, r, t, key, slot, write, state: "pending", canceled: false, refunded: false, issued: null, prevLast: null, clearedDone: [], promise, resolve };
  cancelPending(); // supersede 뒤라 보통 비어 있다
  live.add(job);
  pending = job;
  kick();
  return promise;
}

/** 테스트용 상태 보기. */
export function weekMemoSyncStateForTest(): { cur: number | null; attempts: Record<string, number>; done: string[]; lastIssued: WeekReading | null; lastOk: boolean | null; busy: boolean } {
  return {
    cur,
    attempts: Object.fromEntries([...slots].map(([k, s]) => [k, s.attempts])),
    done: [...slots].filter(([, s]) => s.done).map(([k]) => k),
    lastIssued: last?.r ?? null,
    lastOk: last?.ok ?? null,
    busy: working,
  };
}

export function resetWeekMemoSyncForTest(): void {
  epoch++;
  cur = null;
  curKey = null;
  slots = new Map();
  pending = null;
  running = null;
  working = false;
  last = null;
  // 이전 상태의 작업(끝나지 않는 가짜 쓰기 포함)을 기다리는 쪽이 멈추지 않게 모두 'stale' 로 끝낸다.
  const old = [...live];
  live = new Set();
  for (const j of old) j.resolve("stale");
}
