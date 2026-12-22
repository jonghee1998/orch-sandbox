// 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다 (2.104.6). Server-only, module memory.
//
// 구조: 쓰는 일꾼 하나(work) + 다음에 쓸 값 한 칸(next). 같은 프로세스의 쓰기는 한 번에 하나씩만 돌아서, 먼저 시작한 낡은
// 값의 쓰기가 늦게 끝나 새 값을 덮는 일이 없다. 더 새 값이 등록되면 아직 바깥 요청을 보내지 않은 낡은 쓰기는 보내지 않는다.
//
// 규칙:
//   - 비교는 확인 시각(checkedAt). 더 오래된 값은 쓰지 않는다(stale). 같은 확인 시각의 다른 값은 나중에 등록된 값이 이긴다.
//   - 한 값(확인 시각·사용량·초기화 시각)은 첫 시도를 포함해 WEEK_MEMO_MAX_ATTEMPTS 번까지만 시도한다. 타이머 없이 다음 요청이
//     올 때만 다시 시도하고, 더 새 확인 시각이 오면 횟수를 새로 센다.
//   - 성공(reused 의 근거)은 실제로 쓴 것뿐이다. 건너뛴 것과 쓰기 직전 다시 읽어 더 새 허브 값을 남긴 것은 성공이 아니다.
//
// 보장 범위: 이 모듈의 상태는 서버 인스턴스마다 따로다. 다른 인스턴스와 엔진(scripts/orch)의 쓰기는 쓰기 직전 허브를 다시
// 읽어(writeWeekMemo) 더 새 값이면 남기는 것까지만 막는다. GitHub 라벨에는 조건부 쓰기가 없어 다시 읽기와 PATCH 사이에 끼어든
// 쓰기, 그리고 제한 시간이 지나 중단했지만 GitHub 가 이미 받은 PATCH 는 막지 못한다. 그때 남은 낡은 값은 다음 확인 값이 고친다.
import type { WeekReading } from "./weeklyLock";

/** 한 값에 대한 쓰기 시도 상한(첫 시도 포함). */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 이 값을 방금 썼다(진행 중인 같은 쓰기에 합류해 성공한 것 포함) · reused: 이전 요청에서 이미 써서 다시 쓰지 않음 ·
 * failed: 쓰기 실패·throw·시도 상한 · stale: 더 새 값(또는 같은 시각에 나중에 등록된 값)이 있어 쓰지 않음 ·
 * skipped: 쓸 필요가 없다고 호출자가 알렸거나, 쓰기 직전 다시 읽어 보니 허브 값을 그대로 둬야 해서 쓰지 않음.
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 쓰기 한 번의 결과. skipped = 바깥 쓰기 없이 허브 값을 그대로 둠(성공도 실패도 아님, 시도 횟수에 세지 않음). */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";

/** 쓰기 전에 허브를 다시 읽는 write 가 쓰는 손잡이. 쓰지 않는 write 는 불린 순간부터 바깥에 쓴 것으로 본다. */
export interface WeekMemoGate {
  /** 아직 바깥 쓰기를 보내지 않았다(다시 읽는 중). write 가 불리자마자 부른다. */
  hold(): void;
  /** 바깥 쓰기(PATCH·POST) 바로 앞에서 부른다. false 면 그새 다른 값이 등록됐으니 보내지 않는다. */
  send(): boolean;
}

/** true·false 는 written·failed 와 같다. */
export type WeekMemoWrite = (r: WeekReading, gate: WeekMemoGate) => Promise<boolean | WeekMemoWriteResult>;

interface Job {
  /** 확인 시각까지 포함한 값. */
  key: string;
  reading: WeekReading;
  write: WeekMemoWrite;
  /** opaque: write 가 손잡이를 쓰지 않아 보냈는지 모름(보낸 것으로 봄) · checking: 다시 읽는 중 · sent: 바깥 쓰기를 보냄 */
  phase: "opaque" | "checking" | "sent";
  /** 다른 값에 밀려 쓰지 않기로 정해짐 — 같은 값이 다시 와도 합류하지 않는다. */
  cancelled: boolean;
  /** 시도 횟수에 이미 셌다. */
  counted: boolean;
  outcome: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome | Promise<WeekMemoSyncOutcome>) => void;
  /** 이 쓰기가 끝나거나 취소되면 settle(부른 쪽에 결과를 주는 outcome 보다 먼저일 수 있다). */
  ended: Promise<void>;
  end: () => void;
}

interface State {
  /** 지금까지 등록된 가장 새 확인 시각과, 그 시각에 마지막으로 등록된 값. */
  newest: { t: number; key: string } | null;
  /** newest.t 안에서 값별 시도 횟수. */
  attempts: Map<string, number>;
  /** 끝난 마지막 실제 쓰기. value 는 확인 시각을 뺀 값. */
  last: { key: string; value: string; ok: boolean } | null;
  running: Job | null;
  next: Job | null;
  working: boolean;
}

const fresh = (): State => ({ newest: null, attempts: new Map(), last: null, running: null, next: null, working: false });
let state = fresh();

const valueOf = (r: WeekReading) => `${r.pct}@${Date.parse(r.resetsAt)}`;
const keyOf = (r: WeekReading) => `${valueOf(r)}@${Date.parse(r.checkedAt)}`;

/**
 * r(호출자가 본 유효한 실시간 값)을 최신 값으로 등록하고, 필요하면 허브 메모에 쓴다. reject 하지 않는다.
 * opts.skip — "same": 호출자가 읽어 둔 메모가 r 과 사용량·초기화 시각이 같다. 이 프로세스가 쓴 적이 없거나 마지막 쓰기가 같은
 * 값으로 성공했을 때만 건너뛴다. "newer": 읽어 둔 메모가 r 보다 새로워 덮으면 안 된다. 항상 건너뛴다.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  // 첫 await 전까지는 한 박자에 돈다 — 판단과 등록 사이에 다른 호출이 끼어들지 않는다.
  const s = state;
  const t = Date.parse(r.checkedAt);
  if (!Number.isFinite(t)) return "failed";
  if (s.newest && t < s.newest.t) return idle(s).then(() => "stale" as const);
  if (!s.newest || t > s.newest.t) s.attempts = new Map();

  const key = keyOf(r);
  const same = [s.running, s.next].find((j) => j && j.key === key && !j.cancelled) ?? null;
  // 바깥 쓰기를 보냈고 아직 안 끝났으면 허브 값을 모른다. 다시 읽는 중인 쓰기는 r 이 등록되면 보내지 않으므로 상관없다.
  const inFlight = !!s.running && s.running.phase !== "checking";
  const skip = opts.skip === "newer"
    || (opts.skip === "same" && !same && !inFlight && (!s.last || (s.last.ok && s.last.value === valueOf(r))));
  const done = !inFlight && !!s.last && s.last.ok && s.last.key === key;
  // 더 시도할 수 없는 값은 등록하지 않는다 — 같은 확인 시각의 다른 값이 대기 중이면 그 쓰기를 살려 둔다.
  if (!skip && !done && !same && (s.attempts.get(key) ?? 0) >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";

  s.newest = { t, key };
  const dropped = s.next && s.next.key !== key ? s.next : null;
  if (dropped) s.next = null;
  const job = skip || done ? null : same ?? enqueue(s, key, r, write);
  if (dropped) settle(s, dropped, "stale");
  if (skip) return idle(s).then(() => "skipped" as const);
  return job ? job.outcome : "reused";
}

/** 부른 때 이미 시작했거나 대기 중인 메모 쓰기가 성공이든 실패든 끝날 때까지 기다린다. 그 뒤에 들어온 쓰기는 기다리지 않는다. */
export function awaitWeekMemoIdle(): Promise<void> {
  return idle(state);
}

/** 지금 진행 중이거나 대기 중인 메모 쓰기가 있는지. 기다린 뒤 다음 일 바로 앞에서 다시 확인할 때 쓴다. */
export function weekMemoBusy(): boolean {
  return !!(state.running || state.next);
}

export function resetWeekMemoSyncForTest(): void {
  state = fresh(); // 돌던 일꾼은 옛 상태만 만진다
  onWait = null;
}

let onWait: (() => void) | null = null;
/** 테스트용: 누군가 진행·대기 중인 쓰기를 기다리기 시작할 때마다 부른다. */
export function onWeekMemoWaitForTest(fn: () => void): void {
  onWait = fn;
}

function idle(s: State): Promise<void> {
  if (s.running || s.next) onWait?.();
  return Promise.all([s.running?.ended, s.next?.ended]).then(() => undefined);
}

function enqueue(s: State, key: string, reading: WeekReading, write: WeekMemoWrite): Job {
  let resolve!: Job["resolve"], end!: Job["end"];
  const outcome = new Promise<WeekMemoSyncOutcome>((ok) => { resolve = ok; });
  const ended = new Promise<void>((ok) => { end = ok; });
  const job: Job = { key, reading, write, phase: "opaque", cancelled: false, counted: false, outcome, resolve, ended, end };
  s.next = job;
  if (!s.working) { s.working = true; void work(s); }
  return job;
}

/** 쓰기를 끝낸다. 밀려난 쓰기(stale)는 지금 진행·대기 중인 더 새 값의 쓰기까지 끝난 뒤에 돌려준다. */
function settle(s: State, job: Job, outcome: WeekMemoSyncOutcome): void {
  job.end();
  job.resolve(outcome === "stale" ? idle(s).then(() => outcome) : outcome);
}

async function work(s: State): Promise<void> {
  await null; // 같은 박자에 연달아 들어온 값은 마지막 것만 next 에 남는다
  while (s.next) {
    const job = s.next;
    s.next = null;
    s.running = job;
    const result = await attempt(s, job);
    // 보냈는데 written 이 아니면 결과를 모르는 쓰기 — 실패로 기록해 다음 same 이 건너뛰지 못하게 한다.
    const sent = result === "written" || job.phase === "sent" || (job.phase === "opaque" && result === "failed");
    if (sent) s.last = { key: job.key, value: valueOf(job.reading), ok: result === "written" };
    if (sent || result === "failed") countAttempt(s, job);
    s.running = null;
    settle(s, job, job.cancelled ? "stale" : result);
  }
  s.working = false;
}

/** 이 쓰기를 시도 한 번으로 센다(쓰기 하나에 한 번만). 이미 더 새 확인 시각을 다루고 있으면 세지 않는다. */
function countAttempt(s: State, job: Job): void {
  if (job.counted || s.newest?.t !== Date.parse(job.reading.checkedAt)) return;
  job.counted = true;
  s.attempts.set(job.key, (s.attempts.get(job.key) ?? 0) + 1);
}

async function attempt(s: State, job: Job): Promise<WeekMemoWriteResult> {
  const gate: WeekMemoGate = {
    hold: () => { if (job.phase === "opaque") job.phase = "checking"; },
    send: () => {
      if (s.newest?.key !== job.key) job.cancelled = true;
      if (job.cancelled) return false;
      job.phase = "sent";
      countAttempt(s, job); // 보내는 순간에 센다 — 보낸 뒤 취소된 값이 정리 전에 다시 와도 상한을 넘지 않는다
      return true;
    },
  };
  try {
    const r = await job.write(job.reading, gate);
    return r === true || r === "written" ? "written" : r === "skipped" ? "skipped" : "failed";
  } catch {
    return "failed";
  }
}
