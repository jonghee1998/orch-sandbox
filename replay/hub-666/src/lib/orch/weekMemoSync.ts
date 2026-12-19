// 2.104.6 상황판이 본 Claude 실시간 주간 사용량 → 허브 메모(orch:claude-week) 쓰기 조정. 서버 전용, 모듈 메모리(인스턴스마다 따로).
//
// 구조: 쓰는 일꾼 하나(pump) + 다음에 쓸 값 한 칸(pending). 같은 프로세스의 메모 쓰기는 한 번에 하나씩만 돈다.
//   - 실시간 값마다 확인 시각(checkedAt)을 '최신 등록'(cur)으로 올린다. 더 옛 시각은 쓰지 않는다(stale).
//   - 같은 확인 시각에서 값(pct·resetsAt)이 다르면 나중에 등록된 값을 채택한다.
//   - 한 칸에 이미 있던 값이 최신이 아니게 되면 그 예약은 취소(stale)되고, 취소된 예약에는 합류하지 않는다.
//   - 실제 PATCH 직전(gate.begin, 사이에 await 없음)에 최신 등록을 다시 검사한다 — 다시 읽는 동안 더 새 값이 오면 쓰지 않는다.
//   - '실제 쓰기'는 바깥 호출(PATCH·POST)을 보내는 순간부터다. 그때만 쓰기 기록(lastWrite: 값·결과)을 남긴다.
//     쓰기 방식은 호출 계약으로 나눈다: gatedWeekMemoWrite(fn)으로 감싼 쓰기는 fn이 부르는 gate.begin()이 시작점,
//     감싸지 않은 (r) => Promise<boolean> 콜백은 부르는 순간이 시작점(진행 중 ok=null, 끝나면 true=성공·false/throw=실패).
//     다시 읽어 보니 같은 글자이거나 더 새 허브 값이 있어 안 쓴 것(skipped)은 성공도, 쓰기 기록도, 시도 횟수도 아니다.
//   - 시도 횟수는 같은 확인 시각 안에서 값별로 세고(첫 시도 포함 WEEK_MEMO_MAX_ATTEMPTS번), 더 새 확인 시각이 오면 모두 0부터.
//     타이머 재시도는 없다 — 다음 요청이 올 때만 다시 시도한다.
// 보장 범위: 같은 인스턴스 안의 순서만 보장한다. 엔진(GitHub Actions)이나 다른 인스턴스가 쓰는 것과는 원자적이지 않다 —
//   쓰기 직전 다시 읽기(writeWeekMemo)와 실제 PATCH 사이의 짧은 틈에 엔진이 쓴 값은 덮일 수 있다(라벨 API에 조건부 쓰기가 없음).
import { weekMemo, type WeekReading } from "./weeklyLock";

/** 한 확인 시각·한 값에 대한 총 쓰기 시도 상한(첫 시도 포함). */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 이 값을 실제로 썼다(자기 쓰기, 또는 같은 값 작업에 합류해 성공) · reused: 앞서 이미 성공해 쓰지 않음 ·
 * failed: 쓰기 실패·throw·확인 불능·시도 상한 · stale: 더 새 값이 등록돼 쓰지 않음 · skipped: 쓸 필요 없음(호출자 판단 또는 다시 읽어 보니).
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 쓰기 함수 결과. written만 성공. unchanged: 허브가 이미 글자까지 같음. skipped: 더 새 허브 값을 보존(또는 gate가 막음). */
export type WeekMemoWriteResult = "written" | "unchanged" | "skipped" | "failed";

export interface WeekMemoWriteGate {
  /** 바깥 쓰기(PATCH) 바로 앞에서 부른다(사이에 await 없이). false면 쓰지 않는다. true면 실제 쓰기 기록이 시작된다. */
  begin: () => boolean;
  /** 이 메모가 이 프로세스가 (지금 확인 시각에서) 바깥 쓰기를 보낸 적 있는 것인지 — 같은 확인 시각의 다른 값 메모가 자기 것인지 가릴 때. */
  isOwn: (stored: WeekReading) => boolean;
}

/**
 * gate를 쓰는 쓰기 함수(실제 GitHub writeWeekMemo처럼 바깥 쓰기 직전에 gate.begin()을 부름). syncWeekMemo에 줄 때는
 * gatedWeekMemoWrite(fn)으로 감싸야 gate 방식으로 다룬다 — 감싸지 않은 함수는 아래 boolean 콜백 방식이다.
 */
export type WeekMemoWrite = (r: WeekReading, gate: WeekMemoWriteGate) => Promise<WeekMemoWriteResult | boolean>;
/** 지시의 (r) => Promise<boolean> 콜백: 불리는 순간을 실제 쓰기 시작으로 기록하고, true = 성공, false·throw = 실패. */
export type WeekMemoBoolWrite = (r: WeekReading) => Promise<boolean>;
const GATED = Symbol("weekMemoGatedWrite");
/** gatedWeekMemoWrite가 만든 쓰기(호출 계약 표시). */
export type GatedWeekMemoWrite = { readonly [GATED]: WeekMemoWrite };
/**
 * 쓰기 방식을 명시하는 어댑터: fn이 바깥 쓰기 직전에 gate.begin()을 부른다는 계약. 이렇게 감싼 쓰기만 gate.begin()을 실제 쓰기 시작점으로
 * 삼는다(다시 읽기 실패·토큰 없음·더 새 메모 보존처럼 바깥 호출 전에 끝난 것은 쓰기 기록에 남지 않음).
 */
export function gatedWeekMemoWrite(fn: WeekMemoWrite): GatedWeekMemoWrite {
  return { [GATED]: fn };
}
type AnyWrite = WeekMemoBoolWrite | GatedWeekMemoWrite;

type WriteRecord = { reading: WeekReading; ok: boolean | null };
type Job = {
  r: WeekReading;
  t: number;
  key: string;
  gen: number;
  write: AnyWrite;
  promise: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome) => void;
  rec: WriteRecord | null;
  refused: boolean;
};

let gen = 0;
/** 지금 다루는 가장 새 실시간 값(확인 시각 ms·값 열쇠). */
let cur: { t: number; key: string } | null = null;
/** cur.t 안에서 값별 끝난 시도 수(written·failed). */
let attempts = new Map<string, number>();
/** 마지막 실제 쓰기(바깥 호출을 보낸 것)와 그 결과(null = 진행 중) — skip=same·reused 판단용(lastIssued·lastOk). */
let lastWrite: WriteRecord | null = null;
/**
 * cur.t에서 이 프로세스가 바깥 쓰기를 보낸 적 있는 메모 글자들(성공·실패·진행 중 모두 — 실패 응답이어도 실제로는 반영됐을 수 있음).
 * 마지막 시도(lastWrite)와 따로 둔다: X 성공 → Y 실패여도 허브에 남은 X를 자기 메모로 알아봐 Y를 다시 쓸 수 있게.
 */
let sentMemos = new Set<string>();
let active: Job | null = null;
let pending: Job | null = null;
let running = false;
let idleWaiters: (() => void)[] = [];

const keyOf = (r: WeekReading) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;
const sameValue = (a: WeekReading, b: WeekReading) => keyOf(a) === keyOf(b);
const afterIdle = <T>(v: T): Promise<T> => awaitWeekMemoIdle().then(() => v);

/** 이미 시작·대기 중인 모든 메모 쓰기가 (성공이든 실패든) 끝날 때까지. reject 없음, 새 쓰기를 시작하지 않음. */
export function awaitWeekMemoIdle(): Promise<void> {
  if (!running) return Promise.resolve();
  return new Promise((res) => idleWaiters.push(res));
}

/** 지금 진행 중이거나 대기 중인 메모 쓰기가 있는지(동기 확인). 기다린 뒤 다음 일 바로 앞에서 다시 확인하는 데 쓴다. */
export function isWeekMemoBusy(): boolean {
  return running || pending !== null;
}

function cancelPending(): void {
  const p = pending;
  if (!p) return;
  pending = null;
  void afterIdle("stale" as const).then(p.resolve);
}

async function pump(): Promise<void> {
  running = true;
  try {
    while (pending) {
      const job = pending;
      pending = null;
      active = job;
      const out = await runJob(job);
      if (active === job) active = null;
      if (out === "stale") void afterIdle(out).then(job.resolve); // 낡은 값도 최신 쓰기가 끝난 뒤 돌려준다
      else job.resolve(out);
    }
  } finally {
    running = false;
    const ws = idleWaiters;
    idleWaiters = [];
    for (const w of ws) w();
  }
}

/** 바깥 쓰기를 보낸 순간: 마지막 실제 쓰기 기록(결과 대기)을 남기고, 지금 확인 시각이면 '보낸 메모' 목록에 더한다. */
function markSent(job: Job): void {
  job.rec = { reading: job.r, ok: null };
  lastWrite = job.rec;
  if (cur?.t === job.t) sentMemos.add(weekMemo(job.r));
}

/**
 * stored(허브 등에서 읽은 메모)가 이 프로세스가 지금 확인 시각에서 바깥 쓰기를 보낸 메모인지(글자 비교, weekMemo로 맞춤).
 * 같은 확인 시각의 다른 값 메모를 덮어도 되는지 가릴 때 쓴다 — 자기 메모면 나중 값으로 바꾸고, 아니면(엔진 등 외부) 보존.
 */
export function isOwnWeekMemo(stored: WeekReading): boolean {
  return sentMemos.has(weekMemo(stored));
}

async function runJob(job: Job): Promise<WeekMemoSyncOutcome> {
  const isLatest = () => job.gen === gen && cur !== null && cur.t === job.t && cur.key === job.key;
  if (!isLatest()) return "stale";
  if (typeof job.write === "function") {
    // boolean 콜백: 부르는 순간(최신 확인과 사이에 await 없음)이 실제 쓰기 시작 → 진행 중 기록(ok=null)을 먼저 남기고 결과를 그 기록에 적는다.
    markSent(job);
    let ok = false;
    try { ok = (await job.write(job.r)) === true; } catch { ok = false; }
    job.rec!.ok = ok;
    if (job.gen === gen && cur?.t === job.t) attempts.set(job.key, (attempts.get(job.key) ?? 0) + 1);
    return ok ? "written" : "failed";
  }
  const fn = job.write[GATED];
  const gate: WeekMemoWriteGate = {
    begin: () => {
      if (job.refused) return false;
      if (!isLatest()) { job.refused = true; return false; }
      if (!job.rec) markSent(job);
      return true;
    },
    isOwn: isOwnWeekMemo,
  };
  let res: unknown;
  try { res = await fn(job.r, gate); } catch { res = "failed"; }
  if (job.refused) return "stale";
  const out: WeekMemoSyncOutcome = res === "written" || res === true ? "written" : res === "unchanged" || res === "skipped" ? "skipped" : "failed";
  // gate 계약을 어기고 begin 없이 written을 준 경우만 방어: 쓴 것으로 기록(뒤늦게라도 skip=same이 놓치지 않게).
  if (out === "written" && !job.rec && job.gen === gen) markSent(job);
  if (job.rec) job.rec.ok = out === "written"; // 바깥 호출을 보낸 뒤 skipped를 주면 모름 → 실패 쪽
  if ((out === "written" || out === "failed") && job.gen === gen && cur?.t === job.t) attempts.set(job.key, (attempts.get(job.key) ?? 0) + 1);
  return out;
}

function findJob(t: number, key: string): Job | null {
  for (const j of [active, pending]) if (j && j.gen === gen && !j.refused && j.t === t && j.key === key) return j;
  return null;
}

/**
 * r(유효한 실시간 값)을 허브 메모에 맞춘다. opts.skip: "same" = 호출자가 읽은 메모가 r과 같은 값, "newer" = 더 새 메모가 있음(절대 쓰지 않음).
 * skip과 상관없이 r의 확인 시각은 최신으로 등록된다.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoBoolWrite | GatedWeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  if (!Number.isFinite(t) || !Number.isFinite(Date.parse(r.resetsAt)) || !Number.isFinite(Number(r.pct))) return "failed";
  const key = keyOf(r);
  if (cur && t < cur.t) return afterIdle("stale");
  if (!cur || t > cur.t) { cur = { t, key }; attempts = new Map(); sentMemos = new Set(); } else cur = { t, key }; // 같은 시각: 나중 값 채택
  if (pending && !(pending.t === t && pending.key === key)) cancelPending();
  if (opts.skip === "newer") return afterIdle("skipped");
  const same = findJob(t, key);
  if (same) return same.promise; // 다시 읽는 중이든 쓰는 중이든 같은 값 작업에 붙는다
  if (opts.skip === "same" && (lastWrite === null || (lastWrite.ok === true && sameValue(lastWrite.reading, r)))) return afterIdle("skipped");
  if (lastWrite?.ok === true && Date.parse(lastWrite.reading.checkedAt) === t && keyOf(lastWrite.reading) === key) return "reused";
  if ((attempts.get(key) ?? 0) >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  pending = { r, t, key, gen, write, promise, resolve, rec: null, refused: false };
  if (!running) void pump();
  return promise;
}

/** 테스트용: 모든 상태 초기화(대기 중 예약은 stale로 끝냄). */
export function resetWeekMemoSyncForTest(): void {
  cancelPending();
  gen++;
  cur = null;
  attempts = new Map();
  lastWrite = null;
  sentMemos = new Set();
  active = null;
}
