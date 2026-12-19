// 2.104.6 상황판 실시간 Claude 주간 사용량 → 허브 메모(orch:claude-week) 쓰기 관리. 서버 인스턴스(프로세스)마다 따로.
//
// 구조: 쓰는 일꾼 하나(running) + 다음에 쓸 값 한 칸(slot). Promise 사슬을 손으로 잇지 않는다.
//   - 한 번에 쓰기 하나만 실행한다. 실제 라벨 PATCH는 취소할 수 없으므로, 먼저 시작한 낡은 값이 새 값보다
//     늦게 끝나 허브 메모를 덮는 일은 '실행 순서'로 막는다.
//   - 더 새 값이 등록되면 칸에 있던(아직 시작 전) 예약은 'stale'로 취소되고 새 값으로 바뀐다. 취소된 예약에는 합류하지 않는다.
//   - 진행 중인 쓰기는 실제 PATCH 직전(begin)에 아직 최신 값인지 다시 보고, 아니면 쓰지 않는다('stale').
// 시도 횟수: 같은 확인 시각(checkedAt) 안에서 값(pct·resetsAt)마다 첫 시도 포함 WEEK_MEMO_MAX_ATTEMPTS번.
//   타이머 없이 다음 요청이 올 때만 다시 쓴다. 더 새 checkedAt이 오면 모두 0부터.
// 같은 확인 시각에 다른 값이 오면 나중에 등록된 값을 채택한다(진행 중 쓰기에 합류하지 않고 시도 횟수도 따로).
// 생략(skip)은 done을 만들지 않는다. skip="newer"(호출자가 본 허브 메모가 더 새로움)는 절대 쓰지 않는다.
// skip="same"을 무시하고 쓰는 것은 '실제 쓰기'(begin 통과)가 진행 중이거나 마지막 실제 쓰기가 다른 값·실패일 때뿐이다 —
//   재조회만 하는 중인 앞 쓰기는 새 값 등록으로 begin이 거절되어 메모를 못 바꾸므로 이유가 되지 않는다.
// 다시 읽은 허브 메모가 이미 정확히 같으면 writeWeekMemo가 begin 전에 "skipped"를 돌려준다(실제 쓰기 없음 → done·기록 그대로).
// lastIssued·lastOk는 이 프로세스가 '실제로 쓰기를 시작한'(begin 통과) 값과 그 결과다 — 다시 읽기 실패·토큰 없음·
//   시간 초과처럼 쓰기 전에 끝난 시도는 바꾸지 않는다.
// 보장 범위: 같은 프로세스 안의 순서만 보장한다. 엔진(GitHub Actions)이나 다른 인스턴스가 허브 메모를 쓰는 것과는
//   원자적이지 않다 — 쓰기 직전에 허브를 다시 읽어 더 새 값이면 보존하지만(writeWeekMemo), 다시 읽은 뒤 PATCH가 닿기
//   전의 아주 짧은 틈에 엔진이 쓴 값은 덮일 수 있다(GitHub 라벨에는 조건부 쓰기가 없음). 그 경우도 다음 엔진 기록이 다시 고친다.
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** write 결과: true/"written" 씀, false/"failed" 실패, "skipped" 다시 읽어 보니 더 새 허브 값이라 보존, "cancelled" begin이 거절해 안 씀. */
export type WeekMemoWriteResult = boolean | "written" | "skipped" | "failed" | "cancelled";
/** begin(): 실제 쓰기(PATCH) 바로 앞에서 부른다. 아직 최신 값이면 true(이때부터 실제 쓰기 기록), 아니면 false → 쓰지 말 것. */
export type WeekMemoWrite = (r: WeekReading, begin: () => boolean) => Promise<WeekMemoWriteResult>;

type Job = {
  r: WeekReading;
  t: number;
  key: string;
  gen: number;
  write: WeekMemoWrite;
  /** 결과가 정해졌거나(begin 거절·칸에서 취소) 끝난 쓰기 — 여기에는 합류하지 않는다. */
  closed: boolean;
  /** begin을 받는 write인가(인자 2개 선언). 아니면 시작하자마자 실제로 쓰고 있을 수 있다고 본다. */
  twoPhase: boolean;
  /** 허브 메모를 실제로 바꾸고 있을 수 있음: begin 통과, 또는 begin을 모르는 write가 실행 중. */
  writing: boolean;
  promise: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome) => void;
};

let gen = 0;
let cur = Number.NEGATIVE_INFINITY; // 지금 다루는 가장 새 checkedAt(ms)
let latestKey: string | null = null; // cur에서 채택한 값
let doneKey: string | null = null; // cur에서 실제 쓰기가 성공한 값(채택 값이 바뀌면 지움)
let attempts = new Map<string, number>(); // cur 안에서 값별 시도 횟수
let running: Job | null = null;
let slot: Job | null = null;
let lastIssued: WeekReading | null = null;
let lastOk: boolean | null = null;
let idleWaiters: (() => void)[] = [];

// 값 키 = 허브에 실제로 적히는 값(weekMemo와 같은 0~100 자르기·소수 한 자리). 아주 큰 값(1e308 → ×10 넘침)도 100으로 같아진다.
const memoPct = (n: number) => Math.max(0, Math.min(100, Math.round(Number(n) * 10) / 10));
const keyOf = (r: WeekReading) => `${memoPct(r.pct)}@${new Date(Date.parse(r.resetsAt)).toISOString()}`;
const isLatest = (j: Job) => j.gen === gen && j.t === cur && j.key === latestKey;

function flushIdle(): void {
  if (running || slot) return;
  const ws = idleWaiters;
  idleWaiters = [];
  for (const w of ws) w();
}

function cancelSlot(): void {
  const s = slot;
  if (!s) return;
  slot = null;
  s.closed = true;
  s.resolve("stale");
}

function pump(): void {
  if (running) return;
  const job = slot;
  if (!job) { flushIdle(); return; }
  slot = null;
  running = job;
  void runJob(job);
}

async function runJob(job: Job): Promise<void> {
  let outcome: WeekMemoSyncOutcome;
  if (!isLatest(job)) {
    outcome = "stale";
  } else {
    const counts = attempts;
    counts.set(job.key, (counts.get(job.key) ?? 0) + 1);
    let begun: boolean | null = null;
    if (!job.twoPhase) job.writing = true; // begin을 모르는 write: 언제 실제로 쓰는지 모르므로 실행 중 내내 쓰는 중으로 본다
    const begin = () => {
      if (begun !== null) return begun;
      begun = isLatest(job);
      if (begun) { lastIssued = job.r; lastOk = null; job.writing = true; }
      else job.closed = true;
      return begun;
    };
    let res: WeekMemoWriteResult;
    try { res = await job.write(job.r, begin); } catch { res = false; }
    if (begun === false || res === "cancelled") outcome = "stale";
    else if (res === true || res === "written") outcome = "written";
    else if (res === "skipped") outcome = "skipped";
    else outcome = "failed";
    // 실제로 쓰기를 시작한 경우만 기록(begin 통과, 또는 begin을 모르는 단순 write가 true/false를 돌려줌).
    const issued = begun === true || (begun === null && typeof res === "boolean");
    if (issued && job.gen === gen) { lastIssued = job.r; lastOk = outcome === "written"; }
    // 쓰지 않은 결과(stale·skipped)는 이 값의 시도 횟수에 세지 않는다.
    if (outcome === "stale" || outcome === "skipped") counts.set(job.key, Math.max(0, (counts.get(job.key) ?? 1) - 1));
    // 새 상태(더 새 checkedAt·다른 채택 값)는 건드리지 않는다.
    if (outcome === "written" && isLatest(job)) doneKey = job.key;
  }
  job.closed = true;
  job.writing = false;
  if (job.gen === gen && running === job) running = null;
  job.resolve(outcome);
  if (job.gen === gen) pump();
}

async function finish(p: Promise<WeekMemoSyncOutcome>): Promise<WeekMemoSyncOutcome> {
  const o = await p;
  if (o === "stale" || o === "skipped") await awaitWeekMemoIdle();
  return o;
}

const sameValue = (a: WeekReading, b: WeekReading) => keyOf(a) === keyOf(b);

/**
 * 유효한 실시간 값 r을 허브 메모에 맞춘다(쓰기 필요 여부와 별개로 r의 checkedAt을 최신으로 등록).
 * opts.skip: "same" 호출자가 읽은 메모가 r과 같은 값, "newer" 호출자가 읽은 메모가 r보다 같거나 새롭고 값이 다름.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite | ((r: WeekReading) => Promise<boolean>), opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r?.checkedAt ?? "");
  if (!Number.isFinite(t) || !Number.isFinite(Date.parse(r?.resetsAt ?? "")) || !Number.isFinite(Number(r?.pct))) return "failed";
  const key = keyOf(r);
  // (가) 낡은 값: 쓰지 않고, 이미 시작·대기 중인 더 새 쓰기가 끝날 때까지 기다린다.
  if (t < cur) { await awaitWeekMemoIdle(); return "stale"; }
  if (t > cur) {
    cur = t;
    attempts = new Map();
    latestKey = key;
    doneKey = null;
    cancelSlot(); // 칸의 예약은 더 오래된 값
  } else if (key !== latestKey) {
    latestKey = key; // 같은 확인 시각의 다른 값: 나중에 등록된 값 채택
    doneKey = null;
    cancelSlot();
  }
  // (나) 쓸 필요 판단 — 부른 때의 상태로 정한다.
  if (opts.skip === "newer") return finish(Promise.resolve("skipped"));
  // same: 호출자가 읽은 메모를 바꿀 수 있는 '실제 쓰기'가 진행 중이 아니고, 이 프로세스가 쓴 적 없거나 마지막 실제 쓰기가
  //   같은 값으로 성공했으면 생략. 재조회 중(begin 전)인 앞 쓰기나 칸의 예약은 위 등록으로 최신이 아니게 되어 begin에서
  //   거절되므로(또는 r과 같은 값이라 허브가 같으면 쓰지 않으므로) 메모를 바꾸지 못한다 — 그것 때문에 쓰지 않는다.
  if (opts.skip === "same" && !(running && running.writing) && (lastIssued === null || (lastOk === true && sameValue(lastIssued, r)))) return finish(Promise.resolve("skipped"));
  // (다) 쓰기 규칙
  if (doneKey === key) return "reused";
  if (running && !running.closed && isLatest(running) && running.key === key) return finish(running.promise);
  if (slot && !slot.closed && slot.key === key && slot.t === t) return finish(slot.promise);
  if ((attempts.get(key) ?? 0) >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 다음 값 칸에 넣고 일꾼을 깨운다.
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const job: Job = { r, t, key, gen, write: write as WeekMemoWrite, closed: false, twoPhase: write.length >= 2, writing: false, promise, resolve };
  cancelSlot();
  slot = job;
  pump();
  return finish(promise);
}

/** 이미 시작·대기 중인 메모 쓰기가 모두 끝날 때까지(성공·실패 상관없이) 기다린다. 쓰기를 새로 시작하지 않고 reject하지 않는다. */
export function awaitWeekMemoIdle(): Promise<void> {
  if (!running && !slot) return Promise.resolve();
  return new Promise<void>((res) => { idleWaiters.push(res); });
}

/** 지금 시작했거나 대기 중인 메모 쓰기가 있는가(동기 확인 — awaitWeekMemoIdle이 돌아온 뒤 부른 쪽 await 사이에 새 쓰기가 들어왔는지 보는 용도). */
export function weekMemoBusy(): boolean {
  return running !== null || slot !== null;
}

/** 테스트용: 지금 상태(값은 `${pct}@${resetsAt}` 키). */
export function weekMemoSyncStateForTest() {
  return {
    cur: Number.isFinite(cur) ? new Date(cur).toISOString() : null,
    latest: latestKey,
    done: doneKey,
    attempts: Object.fromEntries(attempts),
    lastIssued,
    lastOk,
    running: running?.key ?? null,
    queued: slot?.key ?? null,
  };
}

/** 테스트용: awaitWeekMemoIdle로 기다리는 호출 수(POST가 동기화 지점에 닿았다는 신호). */
export function weekMemoIdleWaitersForTest(): number {
  return idleWaiters.length;
}

export function resetWeekMemoSyncForTest(): void {
  gen++;
  const s = slot;
  slot = null;
  running = null;
  if (s) { s.closed = true; s.resolve("stale"); }
  cur = Number.NEGATIVE_INFINITY;
  latestKey = null;
  doneKey = null;
  attempts = new Map();
  lastIssued = null;
  lastOk = null;
  flushIdle();
}
