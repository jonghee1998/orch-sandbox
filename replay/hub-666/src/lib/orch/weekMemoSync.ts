// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(서버 프로세스마다 따로).
//   - 쓰기가 실패하면 다음 요청이 올 때 다시 쓴다. 같은 checkedAt 안에서 값(pct·resetsAt)마다 첫 시도 포함
//     최대 WEEK_MEMO_MAX_ATTEMPTS 번(타이머 없음). 더 새 checkedAt 이 오면 모두 새로 센다.
//   - 구조: 쓰는 일꾼(worker) 하나 + 다음에 쓸 값 한 칸(pending). 손으로 이은 Promise 사슬은 쓰지 않는다.
//     라벨 PATCH 는 취소할 수 없으니 한 번에 하나씩 쓰고, 새 값이 등록되면 칸에서 기다리던 낡은 예약은 쓰지 않고 'stale'.
//   - 최신 등록 = 가장 새 checkedAt, 같은 checkedAt 이면 나중에 등록된 값. 최신이 아닌 쓰기는 실제 쓰기 직전(begin)에 멈춘다.
//   - '실제 쓰기' = 되돌릴 수 없는 바깥 호출(PATCH·POST)을 보낸 순간부터. 다시 읽기만 한 것·생략한 것은
//     성공(done)도 쓰기 기록(lastWrite)도 아니고 시도 횟수에도 넣지 않는다(실제 쓰기 전 실패도 횟수를 되돌린다).
//   - 생략(skipped)은 성공이 아니다. skip="newer"(더 새 허브 메모)는 절대 덮어쓰지 않는다.
//     skip="same" 은 이 프로세스가 실제로 쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다.
//   보장 범위: 이 프로세스 안의 순서만 지킨다. 엔진·다른 서버 인스턴스의 쓰기와는 원자적이지 않다 — 쓰기 직전 다시
//   읽어(writeWeekMemo) 더 새 값을 보존하지만, 다시 읽은 뒤 PATCH 사이에 남이 쓴 값은 덮을 수 있다.
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 쓰기 함수 결과. written 만 성공. unchanged(이미 같은 값)·skipped(더 새 허브 값 보존 또는 begin 거절)는 쓰지 않은 것. */
export type WeekMemoWriteResult = "written" | "unchanged" | "skipped" | "failed";

/** guarded 쓰기 함수가 되돌릴 수 없는 호출 바로 앞에서 부른다. false 면 그새 더 새 값이 등록됐으니 쓰지 않는다. */
export type WeekMemoWriteCtx = { begin: () => boolean };

export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<boolean | WeekMemoWriteResult>;

/** 실제로 시작한 쓰기 하나: ok 는 진행 중이면 null, 끝나면 성공 여부. */
type WriteRecord = { r: WeekReading; ok: boolean | null };

type Job = {
  r: WeekReading;
  t: number;
  key: string;
  write: WeekMemoWrite;
  guarded: boolean;
  epoch: number;
  counted: boolean; // 이 값의 시도 횟수에 들어가 있음(쓰지 않고 끝나면 되돌린다)
  cancelled: boolean; // 쓰지 않기로 정해짐 — 같은 값 요청이 와도 합류하지 않는다
  rec: WriteRecord | null; // begin 에 성공해 실제 쓰기를 시작했으면 그 기록
  promise: Promise<WeekMemoSyncOutcome>;
  resolve: (v: WeekMemoSyncOutcome | Promise<WeekMemoSyncOutcome>) => void;
};

type ValueState = { attempts: number; doneRec: WriteRecord | null; job: Job | null };

let epoch = 0; // resetWeekMemoSyncForTest 이전 일이 새 상태를 건드리지 않게
let cur: { t: number; key: string } | null = null; // 최신 등록(checkedAt ms, 값)
let vals = new Map<string, ValueState>(); // cur.t 의 값별 상태
let lastWrite: WriteRecord | null = null; // 이 프로세스의 마지막 '실제' 쓰기
let pending: Job | null = null; // 다음에 쓸 값 한 칸
let running: Job | null = null;
let worker: Promise<void> | null = null;

const normPct = (p: number) => Math.round(Number(p) * 10) / 10; // weekMemo 와 같은 0.1 단위
const valueKey = (r: WeekReading) => `${normPct(r.pct)}@${Date.parse(r.resetsAt)}`;
const sameValue = (a: WeekReading, b: WeekReading) => valueKey(a) === valueKey(b);

const isCurrent = (j: Job) => j.epoch === epoch && !!cur && cur.t === j.t && cur.key === j.key;
/** 같은 checkedAt 세대의 값 상태(더 새 checkedAt 이 왔으면 없음). */
const stateOf = (j: Job) => (j.epoch === epoch && cur && cur.t === j.t ? vals.get(j.key) : undefined);

function uncount(j: Job): void {
  const v = stateOf(j);
  if (j.counted && v && v.attempts > 0) v.attempts--;
  j.counted = false;
}

function detach(j: Job): void {
  const v = stateOf(j);
  if (v && v.job === j) v.job = null;
}

/** 칸에서 기다리던 예약을 쓰지 않고 취소한다. 결과는 지금 하던 쓰기가 끝난 뒤 'stale'. */
function cancelQueued(j: Job): void {
  if (pending === j) pending = null;
  j.cancelled = true;
  detach(j);
  uncount(j);
  j.resolve(awaitWeekMemoIdle().then(() => "stale" as const));
}

function begin(j: Job): boolean {
  if (j.cancelled || !isCurrent(j)) {
    j.cancelled = true;
    detach(j);
    return false;
  }
  if (!j.rec) {
    j.rec = { r: j.r, ok: null };
    lastWrite = j.rec;
  }
  return true;
}

async function runJob(j: Job): Promise<void> {
  let res: "written" | "failed" | "none";
  try {
    if (!j.guarded && !begin(j)) res = "none";
    else {
      const out = await j.write(j.r, { begin: () => begin(j) });
      res = out === true || out === "written" ? "written" : out === "unchanged" || out === "skipped" ? "none" : "failed";
    }
  } catch {
    res = "failed";
  }
  if (res === "written" && !j.rec && j.epoch === epoch) begin(j); // begin 을 안 부른 쓰기 함수 보호(기록은 남긴다)
  if (j.rec) j.rec.ok = res === "written";
  const v = stateOf(j);
  detach(j);
  if (res === "written") {
    if (v && j.rec) v.doneRec = j.rec;
    j.resolve("written");
  } else if (res === "failed") {
    // 실제 쓰기(begin) 전에 실패(다시 읽기 실패·시간 초과·토큰 없음·begin 전 throw)면 바깥 쓰기를 안 보냈으니
    // 시도 횟수를 되돌린다 — 허브가 회복되면 같은 checkedAt 으로 다시 쓸 수 있게. 실제 쓰기를 시작한 실패만 상한에 센다.
    if (!j.rec) uncount(j);
    j.resolve("failed");
  } else {
    // 실제로 쓰지 않음: 시도 횟수를 되돌리고, 최신이 아니라서 안 쓴 것이면 stale.
    const outcome: WeekMemoSyncOutcome = j.cancelled || !isCurrent(j) ? "stale" : "skipped";
    uncount(j);
    j.resolve(outcome);
  }
}

function kick(): void {
  if (worker) return;
  const myEpoch = epoch;
  const w: Promise<void> = (async () => {
    await null;
    while (myEpoch === epoch && pending) {
      const j = pending;
      pending = null;
      running = j;
      await runJob(j);
      if (running === j) running = null;
    }
    if (worker === w) worker = null;
  })();
  worker = w;
}

/** 최신 등록. 더 이전 checkedAt 이면 false. 최신이 아니게 된 칸의 예약은 취소한다. */
function register(t: number, key: string): boolean {
  if (cur && t < cur.t) return false;
  if (!cur || t > cur.t) {
    cur = { t, key };
    vals = new Map();
  } else cur.key = key; // 같은 checkedAt 이면 나중에 등록된 값을 쓴다(값별 시도 횟수는 그대로)
  if (pending && !isCurrent(pending)) cancelQueued(pending);
  return true;
}

/** 지금 일꾼이 하던·기다리던 메모 쓰기가 성공이든 실패든 모두 끝날 때까지 기다린다. reject 없음, 쓰기를 새로 시작하지 않음. */
export async function awaitWeekMemoIdle(): Promise<void> {
  while (worker) await worker;
}

/** 지금 하던·기다리는 메모 쓰기가 있는가(동기 확인). cap 저장 바로 앞에서 새 쓰기가 끼었는지 다시 볼 때 쓴다. */
export function weekMemoBusy(): boolean {
  return !!worker || !!pending;
}

/**
 * r(호출자가 본 유효한 실시간 값)을 허브 메모에 맞춘다. opts.skip: "same" = 읽어 둔 메모가 r 과 같은 값,
 * "newer" = 읽어 둔 메모가 r 보다 같거나 새 시각이고 값이 다름(덮지 않음). 쓸 필요와 상관없이 r 을 최신으로 등록한다.
 * opts.guarded: write 가 되돌릴 수 없는 호출 직전에 ctx.begin() 을 스스로 부른다(아니면 write 를 부르기 직전에 begin).
 */
export async function syncWeekMemo(
  r: WeekReading,
  write: WeekMemoWrite,
  opts: { skip?: "same" | "newer"; guarded?: boolean } = {},
): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  if (!Number.isFinite(t) || !Number.isFinite(Date.parse(r.resetsAt)) || !Number.isFinite(Number(r.pct))) return "failed";
  const key = valueKey(r);  // (가) 최신 확인 시각 등록. 낡은 값은 쓰지 않되, 하던·기다리던 더 새 쓰기가 끝날 때까지 기다린다.
  if (!register(t, key)) {
    await awaitWeekMemoIdle();
    return "stale";
  }
  // (나) 쓸 필요 판단 — 부른 지금의 상태로 정한다.
  if (opts.skip === "newer") {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  if (opts.skip === "same" && (!lastWrite || (lastWrite.ok === true && sameValue(lastWrite.r, r)))) {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  // (다) 같은 checkedAt·같은 값의 쓰기 규칙
  let v = vals.get(key);
  if (!v) vals.set(key, (v = { attempts: 0, doneRec: null, job: null }));
  if (v.doneRec && v.doneRec === lastWrite && v.doneRec.ok === true) return "reused";
  if (v.job && !v.job.cancelled) return v.job.promise;
  if (v.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 예약: 칸 하나에 넣고 일꾼이 순서대로 쓴다.
  let resolve!: Job["resolve"];
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const job: Job = { r, t, key, write, guarded: !!opts.guarded, epoch, counted: true, cancelled: false, rec: null, promise, resolve };
  v.attempts++;
  v.job = job;
  if (pending) cancelQueued(pending); // register 가 이미 비웠어야 한다(방어)
  pending = job;
  kick();
  return promise;
}

/** 테스트용: 지금 상태 보기(값별 시도 횟수·마지막 실제 쓰기·일꾼). */
export function weekMemoSyncSnapshotForTest(): {
  cur: { checkedAt: string; key: string } | null;
  attempts: Record<string, number>;
  lastWrite: { pct: number; checkedAt: string; ok: boolean | null } | null;
  pending: boolean;
  running: boolean;
} {
  const attempts: Record<string, number> = {};
  for (const [k, s] of vals) attempts[k] = s.attempts;
  return {
    cur: cur ? { checkedAt: new Date(cur.t).toISOString(), key: cur.key } : null,
    attempts,
    lastWrite: lastWrite ? { pct: lastWrite.r.pct, checkedAt: lastWrite.r.checkedAt, ok: lastWrite.ok } : null,
    pending: !!pending,
    running: !!running,
  };
}

/** 테스트용 값 키(시도 횟수 보기에 쓴다). */
export const weekMemoKeyForTest = valueKey;

export function resetWeekMemoSyncForTest(): void {
  const left = pending;
  epoch++;
  cur = null;
  vals = new Map();
  lastWrite = null;
  pending = null;
  running = null;
  worker = null;
  left?.resolve("stale");
}
