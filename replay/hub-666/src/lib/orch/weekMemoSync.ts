// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(서버 프로세스마다 따로).
//   - 쓰기가 실패하면 다음 요청이 올 때 다시 쓴다. 같은 checkedAt 안에서는 값(pct·resetsAt)마다 첫 시도 포함 최대
//     WEEK_MEMO_MAX_ATTEMPTS 번(타이머 없음), 더 새 checkedAt 이 오면 모두 새로 센다.
//   - 구조: 쓰는 일꾼 하나(pump) + 다음에 쓸 값 한 칸(next). 한 번에 하나만 쓰고, 새 예약이 오면 칸에 있던 앞 예약은 취소(stale)된다.
//     라벨 PATCH 는 보낸 뒤에는 취소할 수 없으니, 낡은 값이 늦게 끝나 새 값을 덮는 일을 실행 순서로 막는다.
//     일꾼은 다음 박자(await null 뒤)에 시작해 같은 박자에 연달아 들어온 값 중 가장 새 값만 쓴다.
//   - 최신 등록 값(가장 새 checkedAt, 같은 시각이면 나중에 등록된 값)이 아니면 쓰지 않는다 — 일꾼이 꺼낼 때, 그리고 쓰기 함수가
//     실제 PATCH 직전에 ctx.begin() 으로 다시 확인한다(재조회 같은 비동기 일 뒤에도 낡은 쓰기 0회).
//   - '실제 쓰기'는 바깥 호출(PATCH·POST)을 보낸 순간부터다(ctx.begin() 이 true 를 돌려준 때). 그때 lastIssued 를 기록하고
//     끝나면 lastOk 를 적는다. 재조회 실패·토큰 없음·시간 초과처럼 실제 쓰기 전에 끝난 일과 생략(skipped)은 기록을 바꾸지 않는다.
//     begin 을 부르지 않는 단순한 쓰기 함수(true/false)는 호출 자체를 실제 쓰기로 친다(안전한 쪽).
//   - 생략(skipped)은 성공(done=reused)이 아니다. skip="newer"(더 새 허브 메모)는 절대 덮어쓰지 않는다.
//     skip="same" 은 진행 중인 쓰기가 없고, 이 프로세스가 쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다
//     (판단은 부른 때의 상태로 한다).
// 보장 범위: 엔진(GitHub Actions)이 허브 라벨을 쓰는 것과는 잠금이 없다. 쓰기 함수(writeWeekMemo)가 PATCH 직전에 허브를 다시 읽어
// 더 새 값이면 보존하지만, 그 재조회와 PATCH 사이에 엔진이 쓴 값은 덮을 수 있다(완전한 원자성은 보장하지 않음).
// 여러 서버 인스턴스끼리도 서로 모른다(인스턴스마다 따로 센다).
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;
const FUTURE_SLACK_MS = 5 * 60_000;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** 쓰기 함수 결과: true/"written" = 실제로 씀, "skipped" = 쓰기 직전 다시 보니 쓸 필요 없음(보존), false/"failed" = 실패. */
export type WeekMemoWriteResult = boolean | "written" | "skipped" | "failed";
/** begin(): 실제 PATCH 직전에 부른다. false 면 그새 더 새 값이 등록됐으니 쓰지 말고 "skipped" 를 돌려준다. */
export type WeekMemoWriteCtx = { begin: () => boolean };
type Write = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<WeekMemoWriteResult>;

type Job = {
  r: WeekReading;
  t: number;
  key: string;
  write: Write;
  attempts: Map<string, number>; // 이 예약을 센 시도 횟수 표(되돌릴 때 같은 표에)
  promise: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome) => void;
};

type State = {
  cur: number | null; // 가장 새 실시간 checkedAt(ms)
  curKey: string | null; // cur 시각에 마지막으로 등록된 값
  attempts: Map<string, number>; // cur 시각의 값별 시도 횟수
  jobs: Map<string, Job>; // cur 시각의 합류할 수 있는 예약·진행 중 쓰기(값별). 취소·끝난 것은 곧바로 뺀다.
  lastIssued: WeekReading | null; // 마지막 실제 쓰기 값
  lastOk: boolean | null; // 그 결과(진행 중 null)
  running: Job | null;
  next: Job | null;
  pumping: boolean;
};

const fresh = (): State => ({ cur: null, curKey: null, attempts: new Map(), jobs: new Map(), lastIssued: null, lastOk: null, running: null, next: null, pumping: false });
let S: State = fresh();

const keyOf = (r: WeekReading) => `${r.pct}|${Date.parse(r.resetsAt)}`;
const sameValue = (a: WeekReading, b: WeekReading) => keyOf(a) === keyOf(b);
const isLatest = (s: State, job: Job) => s === S && s.cur === job.t && s.curKey === job.key;

/** 부른 때 이미 시작·대기 중인 쓰기들. 뒤에 들어온 쓰기는 포함하지 않는다. reject 없음. */
function idleOf(s: State): Promise<void> {
  const ps = [s.running?.promise, s.next?.promise].filter((p): p is Promise<WeekMemoSyncOutcome> => !!p);
  return ps.length ? Promise.all(ps).then(() => undefined) : Promise.resolve();
}

/** 지금 이미 시작·대기 중인 메모 쓰기가 성공이든 실패든 끝날 때까지 기다린다(reject 없음, 쓰기를 새로 시작하지 않음). */
export function awaitWeekMemoIdle(): Promise<void> {
  return idleOf(S);
}

/** 지금 시작·대기 중인 메모 쓰기가 하나도 없는가(동기 확인). 기다린 뒤 다음 일 바로 앞에서 다시 확인하는 데 쓴다. */
export function weekMemoIdleNow(): boolean {
  return !S.running && !S.next;
}

function detach(s: State, job: Job): void {
  if (s.jobs.get(job.key) === job) s.jobs.delete(job.key);
}
function uncount(job: Job): void {
  const n = job.attempts.get(job.key) ?? 0;
  if (n > 0) job.attempts.set(job.key, n - 1);
}

async function pump(s: State): Promise<void> {
  s.pumping = true;
  try {
    await null; // 다음 박자: 같은 박자에 연달아 들어온 값 중 가장 새 것만 칸에 남는다
    while (s.next) {
      const job = s.next;
      s.next = null;
      s.running = job;
      await run(s, job);
      s.running = null;
    }
  } finally {
    s.pumping = false;
  }
}

async function run(s: State, job: Job): Promise<void> {
  if (!isLatest(s, job)) {
    detach(s, job);
    uncount(job);
    job.resolve("stale");
    return;
  }
  let begun = false;
  let cancelled = false;
  const ctx: WeekMemoWriteCtx = {
    begin: () => {
      if (begun) return true;
      if (cancelled || !isLatest(s, job)) {
        cancelled = true;
        detach(s, job); // 취소가 정해진 쓰기에는 합류시키지 않는다
        return false;
      }
      begun = true;
      s.lastIssued = job.r;
      s.lastOk = null;
      return true;
    },
  };
  let res: WeekMemoWriteResult;
  try { res = await job.write(job.r, ctx); } catch { res = false; }
  detach(s, job);
  const outcome = res === true || res === "written" ? "written" : res === "skipped" ? "skipped" : "failed";
  if (!begun && !cancelled && (typeof res === "boolean" || outcome === "written")) {
    begun = true; // begin 을 부르지 않는 쓰기 함수: 호출 자체를 실제 쓰기로 친다
    s.lastIssued = job.r;
  }
  if (begun) s.lastOk = outcome === "written";
  if (outcome === "skipped" || cancelled) {
    uncount(job); // 쓰지 않았으니 이 값의 시도 횟수에 세지 않는다
    job.resolve(cancelled || !isLatest(s, job) ? "stale" : "skipped");
    return;
  }
  job.resolve(outcome);
}

function enqueue(s: State, job: Job): void {
  const prev = s.next;
  s.next = job;
  if (prev) {
    // 칸에 있던 앞 예약은 취소: 쓰지 않고, 지금 실행 중인 쓰기가 끝난 뒤 stale 로 끝난다.
    detach(s, prev);
    uncount(prev);
    const ahead = s.running?.promise ?? Promise.resolve();
    void ahead.then(() => prev.resolve("stale"));
  }
  if (!s.pumping) void pump(s);
}

export async function syncWeekMemo(
  r: WeekReading,
  write: Write,
  opts: { skip?: "same" | "newer" } = {},
): Promise<WeekMemoSyncOutcome> {
  const s = S;
  const t = Date.parse(r.checkedAt);
  // (가) 낡은 값: 쓰지 않되, 이미 시작·대기 중인 더 새 값의 쓰기가 끝날 때까지 기다린다.
  // 날짜로 못 읽는 값·5분 넘게 미래(최대 날짜 포함, pickWeekReading 과 같은 기준)는 최신 시각으로 등록하지 않는다 — 한 번 차지하면 진짜 값이 모두 stale 이 됨.
  if (!Number.isFinite(t) || t > Date.now() + FUTURE_SLACK_MS || (s.cur !== null && t < s.cur)) {
    await idleOf(s);
    return "stale";
  }
  if (s.cur === null || t > s.cur) {
    s.cur = t;
    s.attempts = new Map();
    s.jobs = new Map(); // 이전 시각의 예약·진행 중 쓰기는 일꾼 줄에 남아 차례가 오면 stale 로 끝난다
  }
  const key = keyOf(r);
  s.curKey = key; // 같은 시각이면 나중에 등록된 값을 채택
  // (나) 쓸 필요 판단
  if (opts.skip === "newer") {
    await idleOf(s);
    return "skipped";
  }
  const join = s.jobs.get(key);
  if (join) return join.promise; // 같은 값의 예약·진행 중 쓰기에 합류(다시 읽는 중이든 쓰는 중이든)
  if (opts.skip === "same" && !s.running && (!s.lastIssued || (s.lastOk === true && sameValue(s.lastIssued, r)))) {
    await idleOf(s);
    return "skipped";
  }
  // (다) 같은 값이 이미 실제로 쓰여 성공했고 그 뒤 다른 실제 쓰기가 없음 → 재사용
  if (s.lastIssued && s.lastOk === true && Date.parse(s.lastIssued.checkedAt) === t && sameValue(s.lastIssued, r)) return "reused";
  const n = s.attempts.get(key) ?? 0;
  if (n >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 예약
  s.attempts.set(key, n + 1);
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const job: Job = { r, t, key, write, attempts: s.attempts, promise, resolve };
  s.jobs.set(key, job);
  enqueue(s, job);
  return promise;
}

export function resetWeekMemoSyncForTest(): void {
  S = fresh(); // 이전 상태의 일꾼·쓰기는 옛 상태만 건드린다
}
