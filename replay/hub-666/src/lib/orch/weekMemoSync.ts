// 2.104.6 상황판이 본 Claude 실시간 주간 사용량 → 허브 메모(orch:claude-week) 쓰기 조율. Server-only, module memory.
//
// 보장(같은 서버 프로세스 안):
//   - 쓰기는 한 번에 하나씩 순서대로(chain). 가장 새 확인 시각(checkedAt)만 인정해 낡은 값이 새 값을 덮지 않는다.
//   - 실패하면 다음 요청이 올 때 다시 쓴다(타이머 없음). 같은 값은 첫 시도를 포함해 최대 3번, 더 새 확인 시각이 오면 다시 3번.
//   - 생략(skip)은 성공으로 치지 않는다. 엔진이 기록한 더 새 메모(skip=newer, 또는 write 가 "skipped")는 덮지 않는다.
// 보장하지 못하는 것: 프로세스가 여러 개면 횟수·순서를 따로 센다. 엔진처럼 밖에서 쓰는 쪽과는 원자적이지 않다 —
// 쓰기 직전에 허브를 다시 읽지만(github.ts writeWeekMemo) 그 읽기와 PATCH 사이의 아주 짧은 틈은 막지 못한다
// (GitHub 라벨에는 조건부 쓰기가 없음). 제한 시간이 지나 중단한 PATCH 가 GitHub 쪽에서 뒤늦게 적용되는 것도 막지 못한다.
// 그 틈에 덮였어도 다음 실시간 값·엔진 기록이 다시 맞춘다.
import type { WeekReading } from "./weeklyLock";

/** 한 확인 시각의 한 값(pct·resetsAt)에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 이 값을 방금 씀(진행 중이던 같은 값 쓰기에 합류해 성공한 것 포함) · reused: 앞서 이미 써서 쓰기 없음 ·
 * failed: 쓰기 실패·throw·시도 상한 · stale: 더 새 값(또는 같은 시각에 나중에 온 다른 값)이 있어 쓰지 않음 ·
 * skipped: 쓸 필요가 없거나 허브 메모가 더 새로워 쓰지 않음.
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 쓰기 한 번의 결과. skipped = 아무것도 쓰지 않음(쓰기 직전에 더 새 허브 메모를 봤거나 isLatest() 가 false). */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";

/**
 * 실제 쓰기 함수. 안에서 비동기 조회를 했다면 실제로 쓰기 직전에 isLatest() 를 다시 보고, false 면 쓰지 말고 "skipped".
 * boolean 도 받는다: true = written, false = failed.
 */
export type WeekMemoWrite = (r: WeekReading, isLatest: () => boolean) => Promise<WeekMemoWriteResult | boolean>;

/** 예약된 쓰기. mustWrite=false(skip=same 으로만 들어옴)면 실행 직전에 허브가 이미 맞는지 다시 판단한다. */
type Job = { mustWrite: boolean; promise: Promise<WeekMemoSyncOutcome> };
/** 지금 다루는 가장 새 확인 시각과 채택한 값. tries 는 값별 횟수라 A→B→A 로 번갈아 와도 상한을 넘지 못한다. */
type Current = { at: number; key: string; tries: Map<string, number>; job: Job | null };

let cur: Current | null = null;
/** 마지막으로 끝난 실제 쓰기 — 대기 중 예약·건너뛴 쓰기는 여기에 남지 않는다. */
let lastWrite: { at: number; key: string; ok: boolean } | null = null;
/** write 호출이 돌고 있음(허브가 어떤 값이 될지 아직 모름). */
let writing = false;
/** 모든 쓰기를 잇는 줄. 거부되지 않는다. */
let chain: Promise<void> = Promise.resolve();

const valueKey = (r: WeekReading): string => `${r.pct}|${Date.parse(r.resetsAt)}`;

/** 호출자가 읽은 '같은 값' 메모가 지금도 그대로인가: 이 프로세스가 쓴 적 없거나, 마지막 쓰기가 같은 값으로 성공. */
const memoStillSame = (key: string): boolean => !lastWrite || (lastWrite.ok && lastWrite.key === key);
/** 이 확인 시각·이 값을 이미 썼고 그 뒤 다른 쓰기가 없었나. */
const alreadyWritten = (at: number, key: string): boolean => !!lastWrite && lastWrite.ok && lastWrite.at === at && lastWrite.key === key;

const asResult = (v: unknown): WeekMemoWriteResult => (v === true || v === "written" ? "written" : v === "skipped" ? "skipped" : "failed");

/**
 * 호출자가 본 유효한 실시간 값 r 을 가장 새 값으로 등록하고, 필요하면 메모를 쓴다. 거부(reject)하지 않는다.
 * opts.skip — "same": 호출자가 읽은 메모가 r 과 같은 값, "newer": 호출자가 읽은 메모가 r 보다 새로움(절대 쓰지 않음).
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const at = Date.parse(r.checkedAt);
  const key = valueKey(r);
  if (!Number.isFinite(at)) return "failed"; // 순서를 정할 수 없는 값이 '가장 새 값'이 되면 이후 비교가 모두 틀어진다

  // 등록(첫 await 전이라 동기적으로 끝남)
  if (cur && at < cur.at) {
    await chain; // 이미 시작·대기 중인 더 새 값의 쓰기
    return "stale";
  }
  if (!cur || at > cur.at) cur = { at, key, tries: new Map(), job: null };
  else if (cur.key !== key) { cur.key = key; cur.job = null; } // 같은 시각의 다른 값: 나중에 온 값을 채택, 앞 예약에 합류하지 않음
  const mine = cur;

  if (opts.skip === "newer") {
    await chain;
    return "skipped";
  }
  if (mine.job) {
    if (opts.skip !== "same") mine.job.mustWrite = true;
    return mine.job.promise;
  }
  if (!writing) {
    if (opts.skip === "same" && memoStillSame(key)) {
      await chain;
      return "skipped";
    }
    if (alreadyWritten(at, key)) return "reused";
  }
  if ((mine.tries.get(key) ?? 0) >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";

  const job: Job = { mustWrite: opts.skip !== "same", promise: Promise.resolve("failed") };
  job.promise = chain.then(() => runWrite(r, at, key, mine, job, write));
  mine.job = job;
  chain = job.promise.then(() => undefined, () => undefined);
  return job.promise;
}

/** 차례가 된 쓰기 하나. 기다리는 동안 바뀐 상태(더 새 값·앞 쓰기의 실제 결과)로 쓸지 다시 정한다. */
async function runWrite(r: WeekReading, at: number, key: string, mine: Current, job: Job, write: WeekMemoWrite): Promise<WeekMemoSyncOutcome> {
  // 결과가 정해진 그 순간 예약을 비운다 — 이미 끝난 쓰기에 다음 요청이 합류하지 않게.
  const settle = (o: WeekMemoSyncOutcome): WeekMemoSyncOutcome => { if (mine.job === job) mine.job = null; return o; };
  let superseded = false;
  const isLatest = () => {
    if (cur === mine && mine.key === key) return true;
    superseded = true;
    return false;
  };
  if (!isLatest()) return settle("stale");
  if (!job.mustWrite && memoStillSame(key)) return settle("skipped");
  if (alreadyWritten(at, key)) return settle("reused");
  const tried = mine.tries.get(key) ?? 0;
  if (tried >= WEEK_MEMO_MAX_ATTEMPTS) return settle("failed");

  let result: WeekMemoWriteResult;
  writing = true;
  try { result = asResult(await write(r, isLatest)); } catch { result = "failed"; }
  writing = false;
  if (result === "skipped") return settle(superseded ? "stale" : "skipped"); // 쓰지 않았으니 횟수도 쓰기 기록도 그대로
  mine.tries.set(key, tried + 1);
  lastWrite = { at, key, ok: result === "written" };
  return settle(result);
}

/** 시작했거나 대기 중인 메모 쓰기가(기다리는 동안 새로 들어온 것까지) 성공이든 실패든 모두 끝날 때까지 기다린다. 쓰기를 시작하지 않고, 거부하지 않는다. */
export async function awaitWeekMemoIdle(): Promise<void> {
  for (;;) {
    const seen = chain;
    await seen;
    if (seen === chain) return;
  }
}

export function resetWeekMemoSyncForTest(): void {
  cur = null;
  lastWrite = null;
  writing = false;
  chain = Promise.resolve();
}
