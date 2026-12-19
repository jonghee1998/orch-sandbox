// 2.104.6 상황판 실시간 Claude 주간 사용량 → 허브 메모(orch:claude-week) 쓰기 관리(서버 프로세스 하나 안에서).
//   · 같은 값(확인 시각 + pct·resetsAt)은 첫 시도 포함 최대 WEEK_MEMO_MAX_ATTEMPTS번. 타이머 없이 다음 요청이 올 때만 다시 쓴다.
//     같은 확인 시각 안에서는 값별로 횟수를 따로 보존하고(A→B→A로 번갈아도 상한을 못 넘음), 더 새 확인 시각이 오면 모두 새로 시작.
//   · 모든 쓰기는 모듈 수준 chain 한 줄로 순서대로 실행 — 먼저 시작한 낡은 값이 새 값보다 늦게 끝나 덮어쓰지 않는다
//     (라벨 PATCH는 취소할 수 없으므로 실행 순서로 막는다).
//   · 차례가 왔을 때와 실제 쓰기 바로 앞(ctx.claim, 사이에 await 없음)에 '지금 등록된 최신 값'인지 다시 확인해, 아니면 쓰지 않는다(stale).
//   · 생략(skip)과 성공(done)은 별개: 생략은 done을 만들지 않는다. skip="newer"는 절대 쓰지 않는다.
//   · lastWrite = 이 프로세스가 '실제로 쓰기를 시작한'(claim 통과) 마지막 값과 그 결과(진행 중 null). 쓰기 전 실패(재조회 실패·토큰 없음·
//     시간 초과)·취소는 lastWrite를 바꾸지 않고, 각 쓰기는 자기 기록 객체만 고친다(A의 성공이 B의 결과로 남지 않음).
// 보장 범위: 서버 인스턴스마다 따로이고, 엔진(GitHub Actions) 쓰기와는 원자적이지 않다 — 재조회와 PATCH 사이의 짧은 틈에 엔진이
// 쓴 값은 덮일 수 있다(다음 엔진 기록·재조회가 바로잡음). docs/ORCH_MANUAL.md 주간 잠금 항목 참고.
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** write 결과: written 실제로 씀 / skipped 쓰기 직전 재조회에서 더 새 허브 값을 보존(또는 claim 거부) / failed. boolean도 받는다. */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";
/** claim(): 실제 쓰기 바로 앞에서 부른다. false면 쓰지 말 것(그새 더 새 값이 등록됨). */
export type WeekMemoWriteCtx = { claim: () => boolean };
/** 두 번째 인자(ctx)를 받지 않는 write는 호출 순간을 실제 쓰기 시작으로 본다. */
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<WeekMemoWriteResult | boolean>;

type Job = { promise: Promise<WeekMemoSyncOutcome>; cancelled: boolean };
type Entry = { attempts: number; done: boolean; inflight: Job | null };
/** 한 확인 시각(checkedAt)의 상태. 더 새 확인 시각이 오면 통째로 바뀐다. curVal = 그 시각에서 마지막으로 등록된 값. */
type Gen = { at: number; curVal: string; entries: Map<string, Entry> };
type WriteRecord = { reading: WeekReading; ok: boolean | null };

let gen: Gen | null = null;
let lastWrite: WriteRecord | null = null;
let chain: Promise<void> = Promise.resolve();

const settle = (p: Promise<unknown>): Promise<void> => p.then(() => undefined, () => undefined);
const valKey = (r: WeekReading) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;
const sameFull = (a: WeekReading, b: WeekReading) => valKey(a) === valKey(b) && Date.parse(a.checkedAt) === Date.parse(b.checkedAt);

export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite | ((r: WeekReading) => Promise<WeekMemoWriteResult | boolean>), opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const at = Date.parse(r.checkedAt);
  // 못 읽는 값은 등록하지 않는다(모름 → 실패).
  if (!Number.isFinite(at) || !Number.isFinite(Date.parse(r.resetsAt)) || !Number.isFinite(Number(r.pct))) return "failed";
  const k = valKey(r);
  // (가) 등록: 이미 더 새 확인 시각을 다루고 있으면 낡은 값 — 쓰지 않고 지금 줄(더 새 값 쓰기)이 끝나기를 기다린다.
  if (gen && at < gen.at) { await settle(chain); return "stale"; }
  if (!gen || at > gen.at) gen = { at, curVal: k, entries: new Map() };
  else gen.curVal = k; // 같은 확인 시각에 다른 값: 나중에 등록된 값을 채택
  const g = gen;
  // (나) 쓸 필요 판단 — 부른 때의 상태로 정한다(아래까지 await 없음).
  if (opts.skip === "newer") { await settle(chain); return "skipped"; }
  if (opts.skip === "same" && (lastWrite === null || (lastWrite.ok === true && valKey(lastWrite.reading) === k))) { await settle(chain); return "skipped"; }
  // (다) 같은 확인 시각·같은 값의 상태
  let e = g.entries.get(k);
  if (!e) { e = { attempts: 0, done: false, inflight: null }; g.entries.set(k, e); }
  const entry = e;
  if (entry.done && lastWrite?.ok === true && sameFull(lastWrite.reading, r)) return "reused";
  if (entry.inflight && !entry.inflight.cancelled) return entry.inflight.promise; // 진행 중·예약된 같은 값에 합류(취소된 예약엔 합류 안 함)
  if (entry.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 쓰기 예약
  entry.attempts++;
  const job: Job = { promise: Promise.resolve<WeekMemoSyncOutcome>("stale"), cancelled: false };
  const current = () => gen === g && g.curVal === k;
  const cancel = () => {
    job.cancelled = true;
    entry.attempts--; // 취소는 이 값의 시도 횟수에 세지 않음
    if (entry.inflight === job) entry.inflight = null;
  };
  const run = async (): Promise<WeekMemoSyncOutcome> => {
    if (!current()) { cancel(); return "stale"; }
    let mine: WriteRecord | null = null;
    const claim = () => {
      if (mine) return true;
      if (job.cancelled || !current()) { if (!job.cancelled) cancel(); return false; }
      mine = { reading: r, ok: null };
      lastWrite = mine;
      return true;
    };
    if (write.length < 2) claim();
    let res: WeekMemoWriteResult | boolean;
    try { res = await (write as WeekMemoWrite)(r, { claim }); } catch { res = false; }
    if (job.cancelled) return "stale"; // claim 거부: 실제로 쓰지 않음
    if (entry.inflight === job) entry.inflight = null;
    const out: WeekMemoWriteResult = res === true || res === "written" ? "written" : res === "skipped" ? "skipped" : "failed";
    const rec = mine as WriteRecord | null;
    if (rec) rec.ok = out === "written"; // 자기 기록만
    if (out === "written") { entry.done = true; return "written"; }
    if (out === "skipped" && !rec) { entry.attempts--; return "skipped"; } // 더 새 허브 값 보존: 시도·기록·done 그대로
    return out === "skipped" ? "skipped" : "failed";
  };
  job.promise = chain.then(run, run);
  chain = settle(job.promise);
  entry.inflight = job;
  return job.promise;
}

/** 지금 줄에 있는(시작·대기 중) 모든 메모 쓰기가 성공이든 실패든 끝날 때까지 기다린다. reject 없음, 쓰기를 새로 시작하지 않음. */
export function awaitWeekMemoIdle(): Promise<void> {
  return settle(chain);
}

/** 지금 줄(chain)의 식별값. 새 쓰기가 줄에 서면 바뀐다 — 기다린 뒤 '그새 새 쓰기가 들어왔는지' 동기적으로 확인하는 데 쓴다. */
export function weekMemoChain(): Promise<void> {
  return chain;
}

export function resetWeekMemoSyncForTest(): void {
  gen = null;
  lastWrite = null;
  chain = Promise.resolve();
}

/** 테스트용: r의 확인 시각이 지금 다루는 시각이면 그 값의 시도 횟수·done, 그리고 마지막 실제 쓰기 기록. */
export function weekMemoSyncSnapshotForTest(r: WeekReading): { attempts: number; done: boolean; lastWrite: WriteRecord | null } {
  const e = gen && gen.at === Date.parse(r.checkedAt) ? gen.entries.get(valKey(r)) : undefined;
  return { attempts: e?.attempts ?? 0, done: e?.done ?? false, lastWrite: lastWrite ? { reading: lastWrite.reading, ok: lastWrite.ok } : null };
}
