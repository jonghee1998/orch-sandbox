// 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다 (2.104.6). Server-only, module memory.
//   - 쓰기는 한 줄(chain)로 하나씩 순서대로. 쓸지 말지는 자기 차례가 왔을 때 '그때의 실제 결과'(last)로 정한다.
//   - 가장 나중에 등록된 값(latest)만 쓴다: 더 새 checkedAt 이 이기고, 같은 checkedAt 에 다른 값이면 나중에 등록된 값.
//   - 실패하면 다음 요청이 올 때 다시 쓴다(타이머 없음). 같은 checkedAt·같은 값은 첫 시도 포함 WEEK_MEMO_MAX_ATTEMPTS 번까지.
// 보장 범위: 서버 프로세스마다 따로다. 다른 프로세스·엔진의 쓰기는 쓰기 직전 재조회(github.ts writeWeekMemo)로 보존하지만,
// 라벨에는 조건부 쓰기가 없어 재조회와 PATCH 사이에 끼어든 쓰기, 제한 시간 뒤 GitHub 에 늦게 닿은 PATCH 까지는 막지 못한다.
import type { WeekReading } from "./weeklyLock";

/** 한 checkedAt 의 한 값에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 방금 썼다(같은 값의 진행 중 쓰기에 합류한 경우 포함) · reused: 앞서 쓴 값이라 쓰지 않음 ·
 * failed: 실패·throw·시도 상한 · stale: 더 새(또는 같은 시각에 나중에 등록된) 값이 있어 쓰지 않음 ·
 * skipped: 쓸 필요가 없거나 더 새 허브 메모를 보존함.
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 실제 쓰기 결과. skipped = 쓰기 직전에 보니 더 새 값이 있어 쓰지 않음(시도·쓰기 기록에 남기지 않는다). */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";
/** isLatest: 아직 이 값을 써야 하는지. 비동기 재조회 뒤, 실제로 쓰기 직전에 다시 확인하라고 넘긴다. true/false 는 written/failed. */
export type WeekMemoWrite = (r: WeekReading, isLatest: () => boolean) => Promise<boolean | WeekMemoWriteResult>;

type Latest = { at: number; key: string; attempts: Map<string, number> };
type Job = { r: WeekReading; at: number; key: string; attempts: Map<string, number>; must: boolean; write: WeekMemoWrite; promise: Promise<WeekMemoSyncOutcome> };

let latest: Latest | null = null;
/** 이 프로세스가 마지막으로 끝낸 실제 쓰기. 대기 중이거나 건너뛴 쓰기는 여기 남지 않는다. */
let last: { at: number; key: string; ok: boolean } | null = null;
/** 대기·진행 중인 쓰기(checkedAt+값마다 하나). */
let pending = new Map<string, Job>();
let chain: Promise<void> = Promise.resolve();

const noop = () => undefined;
const idOf = (at: number, key: string) => `${at}|${key}`;

/** 자기 차례가 온 쓰기 하나. 판단과 pending 정리 사이에 await 가 없어, 끝난 판단에 뒤늦게 합류하는 요청이 없다. */
async function execute(job: Job): Promise<WeekMemoSyncOutcome> {
  const isLatest = () => latest !== null && latest.at === job.at && latest.key === job.key;
  try {
    for (;;) {
      if (!isLatest()) return "stale";
      if (!job.must && (!last || (last.ok && last.key === job.key))) return "skipped";
      if (last?.ok && last.at === job.at && last.key === job.key) return "reused";
      const tried = job.attempts.get(job.key) ?? 0;
      if (tried >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
      job.attempts.set(job.key, tried + 1);
      let superseded = false;
      let result: boolean | WeekMemoWriteResult;
      try {
        result = await job.write(job.r, () => { const ok = isLatest(); superseded = !ok; return ok; });
      } catch { result = "failed"; }
      if (result === "skipped") {
        job.attempts.set(job.key, tried);
        if (superseded) continue; // 밀려나 안 썼다: 위에서 stale. 그새 이 값이 다시 등록됐으면 쓴다.
        return "skipped";
      }
      const ok = result === true || result === "written";
      last = { at: job.at, key: job.key, ok };
      return ok ? "written" : "failed";
    }
  } finally {
    pending.delete(idOf(job.at, job.key));
  }
}

/**
 * 실시간 값 r 을 최신으로 등록하고, 필요하면 메모에 쓴다. Never throws.
 * skip 없음: 써야 한다. "same": 호출자가 본 메모가 r 과 같은 값 — 이 프로세스가 쓴 적 없거나 마지막 쓰기가 같은 값으로
 * 성공했을 때만 생략. "newer": 호출자가 본 메모가 더 새롭다 — 절대 쓰지 않는다.
 * 어느 경우든 앞서 시작·대기 중이던 쓰기가 끝난 뒤에 돌아온다.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const at = Date.parse(r.checkedAt);
  if (!Number.isFinite(at)) { await chain; return "failed"; } // 순서를 모르는 값은 등록도 쓰기도 하지 않는다
  const key = `${r.pct}|${Date.parse(r.resetsAt)}`;
  if (latest && at < latest.at) { await chain; return "stale"; }
  if (!latest || at > latest.at) latest = { at, key, attempts: new Map() };
  else latest.key = key;
  if (opts.skip === "newer") { await chain; return "skipped"; }
  const must = opts.skip !== "same";
  const running = pending.get(idOf(at, key));
  if (running) {
    if (must) running.must = true;
    return running.promise;
  }
  const job: Job = { r, at, key, attempts: latest.attempts, must, write, promise: Promise.resolve("failed") };
  job.promise = chain.then(() => execute(job));
  pending.set(idOf(at, key), job);
  chain = job.promise.then(noop, noop);
  return job.promise;
}

/** 시작·대기 중인 메모 쓰기가 모두 끝날 때까지(기다리는 사이 새로 줄 선 것까지) 기다린다. 쓰기를 시작하지 않고 reject 하지 않는다. */
export async function awaitWeekMemoIdle(): Promise<void> {
  for (;;) {
    const seen = chain;
    await seen;
    if (seen === chain) return;
  }
}

export function resetWeekMemoSyncForTest(): void {
  latest = null;
  last = null;
  pending = new Map();
  chain = Promise.resolve();
}
