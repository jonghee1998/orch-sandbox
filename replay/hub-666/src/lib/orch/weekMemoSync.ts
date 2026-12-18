// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(서버 한 개 안의 상태).
//   - 쓰기는 모듈 수준 사슬(chain)로 한 번에 하나씩, 시작한 순서대로 실행한다. 실제 라벨 PATCH는 취소할 수 없어서,
//     먼저 시작한 낡은 값의 쓰기가 새 값보다 늦게 끝나 메모를 덮는 일을 실행 순서로 막는다.
//   - 가장 새 확인 시각(cur)과, 그 시각 안에서 마지막에 등록된 값(curKey)만 쓴다. 더 이른 확인 시각은 'stale'.
//     같은 확인 시각에 다른 값(동시 조회 결과가 다를 수 있음)이 오면 나중에 등록된 값을 채택한다.
//   - 시도 횟수·성공(done)·진행 중 쓰기(inflight)는 (확인 시각, 값)마다 따로 둔다. 같은 값은 첫 시도 포함
//     최대 WEEK_MEMO_MAX_ATTEMPTS번이고, 더 새 확인 시각이 오면 모두 새로 시작한다. 시간 타이머 재시도는 없다.
//   - 생략(skipped)은 성공이 아니다: done은 실제 쓰기 성공으로만 true.
//   - 마지막 실제 쓰기(lastIssued·lastOk)는 쓰기가 '실제로 시작될 때'(ctx.commit, 아니면 true/false·throw로 끝날 때)만
//     바뀐다. 대기 중이거나 시작 전에 취소된 쓰기, 쓰기 직전 다시 읽어 보존(skipped)한 쓰기, commit 전에 "failed"로 끝난
//     쓰기(쓰기 토큰 없음·재조회 실패·확인 불능·시간 초과)는 이 기록과 다른 값의 done을 건드리지 않는다.
//   - skip:"same"은 등록 때 실제 쓰기가 진행 중(lastOk=null)이었다면 그 쓰기가 나중에 성공해도 생략하지 않는다(같은
//     확인 시각은 합류, 더 새 확인 시각은 그 뒤에 순서대로 씀).
// 보장 범위: 같은 서버 프로세스 안의 쓰기 순서만. 엔진(GitHub Actions)이나 다른 서버 인스턴스의 쓰기와는
//   원자적이지 않다 — 쓰기 직전 허브를 다시 읽어(writeWeekMemo) 더 새 값이면 보존하지만, 다시 읽기와 PATCH 사이에
//   엔진이 쓴 값은 덮일 수 있다(다음 엔진 기록·다음 GET이 바로잡음). 제한 시간으로 중단한 PATCH가 GitHub에서
//   늦게 반영되는 경우도 막지 못한다.
import type { WeekReading } from "./weeklyLock";

/** 한 (확인 시각, 값)에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 이 프로세스가 이 값을 방금 썼다(자기 쓰기 성공, 또는 같은 값의 진행 중 쓰기에 합류해 성공)
 * reused : 이전 요청에서 이미 성공해서 쓰기 없이 돌려줌
 * failed : 쓰기 실패·throw·확인 불능·시도 상한 도달
 * stale  : 이미 더 새 값을 다루고 있어 쓰지 않음(시작 전 취소 포함)
 * skipped: 쓸 필요가 없어 쓰지 않음(호출자가 알린 same/newer, 또는 쓰기 직전 다시 읽어 더 새 허브 값을 보존)
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 실제 쓰기 함수의 결과. skipped = 쓰지 않음(더 새 허브 값 보존, 또는 ctx.commit()이 false). */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";

/** 쓰기 함수가 실제 PATCH 직전에 부른다. false면 그새 더 새 값이 등록되어 쓰면 안 된다(→ "skipped"를 돌려줄 것). */
export interface WeekMemoWriteContext { commit: () => boolean }

/**
 * true/false만 주는 쓰기 함수(또는 throw)는 시작하면 곧 실제 쓰기로 본다(끝날 때 기록).
 * 문자열 결과를 주는 쓰기 함수는 실제 쓰기 직전에 ctx.commit()을 부른다: commit 없이 "failed"면 실제 쓰기 전 실패로 본다.
 */
export type WeekMemoWriter = (r: WeekReading, ctx: WeekMemoWriteContext) => Promise<boolean | WeekMemoWriteResult>;

type Entry = { attempts: number; done: boolean; inflight: Job | null };
type Job = {
  r: WeekReading;
  t: number;
  key: string;
  gen: number;
  entry: Entry;
  /** false = skip:"same" 요청만 붙은 예약: 실행 차례에 생략 조건을 다시 보고, 맞으면 쓰지 않는다. */
  mustWrite: boolean;
  /** 등록 때 실행 중이던 쓰기. 그 쓰기가 실제로 썼으면(committed) 등록 때 생략 불가(lastOk=null)였으므로 꼭 쓴다. */
  watch: Job | null;
  committed: boolean;
  cancelled: boolean;
  promise: Promise<WeekMemoSyncOutcome>;
};

let gen = 0; // resetWeekMemoSyncForTest 세대: 이전 세대의 쓰기는 끝나도 상태를 건드리지 않는다
let cur: number | null = null; // 가장 새 확인 시각(ms)
let curKey: string | null = null; // cur 안에서 마지막에 등록된 값
let entries = new Map<string, Entry>(); // cur 안의 값별 상태
let lastIssued: WeekReading | null = null; // 이 프로세스가 마지막으로 실제로 쓰기 시작한 값
let lastOk: boolean | null = null; // 그 쓰기 결과(진행 중 null)
let chain: Promise<unknown> = Promise.resolve();
let running: Job | null = null; // write()를 부른 뒤 아직 끝나지 않은 쓰기(사슬이라 한 번에 하나)
const open = new Set<Job>(); // 예약됐고 아직 실제 쓰기를 시작하지 않은(취소 가능한) 쓰기

/**
 * 값 비교 열쇠: 메모 글자(weekMemo)와 같은 규칙 — pct는 0.1 단위로 반올림해 0~100으로 묶고(0.1+0.2 = 0.3,
 * 1e308·Number.MAX_VALUE = 100, 아주 작은 값·음수 = 0, NaN = 0), 초기화 시각은 같은 순간이면 표기가 달라도 같다.
 */
export function weekMemoKey(r: Pick<WeekReading, "pct" | "resetsAt">): string {
  const t = Date.parse(r.resetsAt);
  const p = Math.max(0, Math.min(100, Math.round(Number(r.pct) * 10) / 10)) || 0;
  return `${p}@${Number.isFinite(t) ? new Date(t).toISOString() : String(r.resetsAt)}`;
}

const isLatest = (j: Job) => j.gen === gen && cur === j.t && curKey === j.key;

function entryFor(key: string): Entry {
  let e = entries.get(key);
  if (!e) { e = { attempts: 0, done: false, inflight: null }; entries.set(key, e); }
  return e;
}

/** 가장 새 값이 바뀌면 아직 실제 쓰기를 시작하지 않은 다른 값의 예약을 취소한다(합류도 막음). */
function cancelNonLatest(): void {
  for (const j of open) {
    if (isLatest(j)) continue;
    j.cancelled = true;
    open.delete(j);
    if (j.entry.inflight === j) j.entry.inflight = null;
  }
}

/** 확인 시각을 등록한다. 더 이르면 false(stale). */
function register(t: number, key: string): boolean {
  if (cur !== null && t < cur) return false;
  if (cur === null || t > cur) {
    cur = t;
    curKey = key;
    entries = new Map();
    cancelNonLatest();
  } else if (curKey !== key) {
    curKey = key; // 같은 확인 시각의 다른 값: 나중에 등록된 값 채택
    cancelNonLatest();
  }
  return true;
}

/** skip:"same" 생략 조건: 이 프로세스가 쓴 적이 없거나, 마지막 실제 쓰기가 같은 값으로 성공했을 때. */
const canSkipSame = (r: WeekReading) => !lastIssued || (lastOk === true && weekMemoKey(lastIssued) === weekMemoKey(r));

function commitJob(j: Job): void {
  j.committed = true;
  open.delete(j);
  lastIssued = j.r;
  lastOk = null;
  j.entry.done = false;
  if (j.t === cur) for (const [k, e] of entries) if (k !== j.key) e.done = false; // 다른 값이 메모를 덮었으니 재사용 불가
}

function finishJob(j: Job): void {
  if (j.gen !== gen) return;
  open.delete(j);
  if (j.entry.inflight === j) j.entry.inflight = null;
}

async function runJob(j: Job, write: WeekMemoWriter): Promise<WeekMemoSyncOutcome> {
  if (j.gen !== gen) return "stale";
  try {
    if (j.cancelled || !isLatest(j)) { j.cancelled = true; return "stale"; }
    const e = j.entry;
    // 실행 차례에 다시 판단: 앞선 쓰기가 모두 끝나 lastIssued·done이 확정된 뒤다. 단 등록 때 실행 중이던 쓰기가
    // 실제로 썼다면 등록 시점엔 결과를 모르는(lastOk=null) 상태였으니 생략하지 않는다(그 뒤 성공했어도 이 값의 확인 시각을 쓴다).
    if (!j.mustWrite && !j.watch?.committed && canSkipSame(j.r)) return "skipped";
    if (e.done) return "reused";
    if (e.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
    e.attempts++;
    let refused = false;
    const ctx: WeekMemoWriteContext = {
      commit: () => {
        if (j.gen !== gen) return false;
        if (j.committed) return true;
        if (j.cancelled || !isLatest(j)) { j.cancelled = true; refused = true; return false; }
        commitJob(j);
        return true;
      },
    };
    let res: WeekMemoWriteResult;
    // 문자열 결과를 주는 쓰기 함수는 실제 쓰기 직전에 ctx.commit()을 부른다는 약속이다: commit 없이 "failed"면
    // 실제 쓰기 전에 끝난 실패(쓰기 토큰 없음·재조회 실패·확인 불능·시간 초과). true/false·throw는 시작하면 곧 실제 쓰기로 본다.
    let beforeWrite = false;
    running = j;
    try {
      const v = await write(j.r, ctx);
      res = v === true || v === "written" ? "written" : v === "skipped" ? "skipped" : "failed";
      beforeWrite = !j.committed && (v === "skipped" || v === "failed");
    } catch {
      res = "failed";
    } finally {
      if (running === j) running = null;
    }
    if (j.gen !== gen) return res === "written" ? "written" : res === "skipped" ? "skipped" : "failed";
    if (beforeWrite) {
      // 실제로 쓰지 않았으니 쓰기 기록(lastIssued·lastOk)·다른 값의 done은 그대로.
      // 보존(skipped)·PATCH 직전 거절(stale)과, 실패했지만 그새 더 새 값이 등록된(취소) 경우는 횟수에 세지 않는다.
      if (res === "skipped") { e.attempts--; return refused ? "stale" : "skipped"; }
      if (j.cancelled || !isLatest(j)) { j.cancelled = true; e.attempts--; return "stale"; }
      return "failed"; // 확인 불능 실패는 횟수에 센다(무제한 재조회 금지)
    }
    if (res === "skipped") res = "failed"; // 쓰기를 시작한 뒤의 skipped는 결과를 모름 → 실패로
    if (!j.committed) commitJob(j); // true/false만 주는 쓰기 함수(또는 throw): 실제 쓰기로 기록
    const ok = res === "written";
    if (lastIssued === j.r) lastOk = ok;
    if (ok && j.t === cur && entries.get(j.key) === e) e.done = true;
    return ok ? "written" : "failed";
  } finally {
    j.watch = null; // 판단이 끝났으니 앞 쓰기를 놓아 준다(쓰기끼리 서로 붙잡아 쌓이지 않게)
    finishJob(j);
  }
}

/** 지금 사슬의 끝(성공·실패 상관없이, reject 없음). */
const chainSettled = (): Promise<void> => chain.then(() => undefined, () => undefined);

/**
 * 실시간 값 r을 허브 메모에 맞춘다. 쓸 필요와 별개로 모든 유효한 r의 확인 시각을 최신 값으로 등록한다.
 *   skip 없음 : 써야 한다
 *   skip:"same" : 호출자가 읽은 메모가 r과 pct·resetsAt이 같다 → 이 프로세스가 쓴 적 없거나 마지막 쓰기가 같은 값으로
 *                 성공했으면 생략, 아니면(다른 값을 썼거나 진행 중·실패) 쓴다. 같은 값의 진행 중 쓰기에는 합류한다.
 *   skip:"newer": 호출자가 읽은 메모가 더 새롭다 → 절대 쓰지 않는다(엔진이 쓴 더 새 값 보존).
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWriter, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  if (!Number.isFinite(t)) return "failed";
  const key = weekMemoKey(r);
  if (!register(t, key)) { await chainSettled(); return "stale"; }
  if (opts.skip === "newer") { await chainSettled(); return "skipped"; }
  const e = entryFor(key);
  const live = e.inflight && !e.inflight.cancelled ? e.inflight : null;
  if (live) {
    if (opts.skip !== "same") live.mustWrite = true; // 생략 조건부 예약에 '써야 함' 요청이 붙으면 꼭 쓴다
    return live.promise;
  }
  // 등록 때 실행 중인 쓰기를 기억한다(살아 있는 같은 값·같은 확인 시각 쓰기면 위에서 합류했으므로, 다른 값·이전 확인 시각
  // 또는 취소된 쓰기다). 그 쓰기가 실제로 썼는지는 이 예약의 실행 차례(그 쓰기가 끝난 뒤)에 본다.
  const watch = running && running.gen === gen ? running : null;
  const job: Job = { r, t, key, gen, entry: e, mustWrite: opts.skip !== "same", watch, committed: false, cancelled: false, promise: null as unknown as Promise<WeekMemoSyncOutcome> };
  e.inflight = job;
  open.add(job);
  job.promise = chain.then(() => runJob(job, write));
  chain = job.promise.catch(() => undefined);
  return job.promise;
}

/** 지금 시작·대기 중인 모든 메모 쓰기가 끝날 때까지 기다린다(기다리는 중 들어온 쓰기 포함, reject 없음, 새 쓰기 시작 없음). */
export async function awaitWeekMemoIdle(): Promise<void> {
  return afterWeekMemoIdle(() => undefined);
}

/**
 * 메모 쓰기가 모두 끝난 것을 확인한 바로 그 동기 실행 구간에서 next를 시작한다. awaitWeekMemoIdle() 뒤에 이어서 쓰면
 * 반환~재개 사이에 새 쓰기가 등록될 수 있으므로(그 쓰기가 끝나기 전에 next가 돌아감), 마지막 사슬 확인과 next 호출 사이에
 * await를 두지 않는다. next가 시작된 뒤에 등록된 쓰기는 기다리지 않는다.
 */
export async function afterWeekMemoIdle<T>(next: () => T | Promise<T>): Promise<T> {
  for (;;) {
    const c = chain;
    await c.then(() => undefined, () => undefined);
    if (c === chain) return next();
  }
}

export function resetWeekMemoSyncForTest(): void {
  gen++;
  cur = null;
  curKey = null;
  entries = new Map();
  lastIssued = null;
  lastOk = null;
  chain = Promise.resolve();
  running = null;
  open.clear();
}

/** 테스트용 상태 보기(값 열쇠 = weekMemoKey). */
export function weekMemoSyncSnapshotForTest(): { cur: string | null; curKey: string | null; attempts: Record<string, number>; done: Record<string, boolean>; lastIssued: WeekReading | null; lastOk: boolean | null } {
  const attempts: Record<string, number> = {};
  const done: Record<string, boolean> = {};
  for (const [k, e] of entries) {
    if (e.attempts) attempts[k] = e.attempts;
    if (e.done) done[k] = true;
  }
  return { cur: cur === null ? null : new Date(cur).toISOString(), curKey, attempts, done, lastIssued, lastOk };
}
