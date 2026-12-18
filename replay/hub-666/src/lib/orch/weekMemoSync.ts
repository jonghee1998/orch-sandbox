// 2.104.6 상황판 실시간 Claude 주간 사용량 → 허브 메모(orch:claude-week) 쓰기 줄 세우기.
// route.ts 는 Next.js 규칙상 GET·POST 말고 export 할 수 없어 상태와 테스트용 초기화를 여기 둔다.
//
// 규칙(이 서버 프로세스 하나 안에서):
//   · 모든 유효한 실시간 값의 확인 시각(checkedAt)을 최신으로 등록한다. 같은 확인 시각에 값이 다르면 나중에 등록된 값을 쓴다.
//   · 쓰기는 모듈 수준 Promise 사슬(chain)로 한 번에 하나씩 순서대로 돈다 — 먼저 시작한 낡은 값의 PATCH 가 최신 값보다
//     늦게 끝나 메모를 덮는 일이 없다(라벨 PATCH 는 취소할 수 없으므로 실행 순서로 막는다).
//   · 예약된 쓰기는 실행 직전, 그리고 write 가 PATCH 직전에 ctx.isCurrent() 로 다시 묻는다 — 그새 더 새 값이 등록됐으면 쓰지 않는다.
//   · 같은 확인 시각 안에서 값(pct·resetsAt)마다 시도는 첫 시도 포함 WEEK_MEMO_MAX_ATTEMPTS 번까지. 더 새 확인 시각이 오면 모두 초기화.
//     시간 타이머는 없다 — 다음 요청이 올 때만 다시 쓴다.
//   · 생략(skipped)은 성공(done)이 아니다. done 은 실제 쓰기 성공으로만 생긴다.
// 보장 범위: 다른 서버 인스턴스·엔진(GitHub Actions)의 쓰기와는 원자적이지 않다. 쓰기 직전 다시 읽기(writeWeekMemo)가 더 새 허브 값을
// 보존하지만, 그 읽기와 PATCH 사이에 엔진이 쓰는 짧은 틈은 막지 못한다(라벨 API 에 조건부 쓰기가 없음).
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** 실제 쓰기 함수 결과. written: 이번에 실제로 씀 / skipped: 실제 쓰기 없음(허브에 더 새 값·이미 같은 메모·그새 더 새 값 등록 — 성공 기록·시도 횟수 그대로) / failed. */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";
export interface WeekMemoWriteCtx {
  /** 이 쓰기의 값이 아직 최신 등록 값인지. write 는 PATCH·POST 직전에 물어 false 면 쓰지 않고 "skipped" 를 돌려준다
   *  (false 를 준 순간 이 예약의 시도 횟수가 반환되므로, false 를 받은 뒤 실제로 쓰면 안 된다). */
  isCurrent: () => boolean;
}
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<boolean | WeekMemoWriteResult>;

const ms = (iso: string) => Date.parse(iso);
const valueKey = (r: WeekReading) => `${Number(r.pct)}|${ms(r.resetsAt)}`;
const sameFull = (a: WeekReading, b: WeekReading) => valueKey(a) === valueKey(b) && ms(a.checkedAt) === ms(b.checkedAt);

/** 지금 다루는 가장 새 값(확인 시각 + 값). */
let cur: { at: number; key: string } | null = null;
/** 확인 시각이 새로 바뀔 때마다(+초기화 때) 1씩. 낡은 쓰기가 새 상태를 건드리지 않게. */
let epoch = 0;
/** 초기화 세대. 초기화 전에 시작한 쓰기가 끝나도 새 상태를 건드리지 않게. */
let gen = 0;
/** cur.at 안에서 값별 시도 횟수. */
let attempts = new Map<string, number>();
/** cur.at 안에서 값별 진행 중(예약 포함) 쓰기. open=false 면 이미 쓰지 않기로(취소) 또는 결과가 정해진 것 — 합류하지 않는다. */
interface Entry { p: Promise<WeekMemoSyncOutcome>; open: boolean }
let inflight = new Map<string, Entry>();
/** 실제로 시작한(write 를 부른) 지금 진행 중인 쓰기의 값. */
let running: WeekReading | null = null;
/** 마지막으로 끝난 실제 쓰기(허브에 쓰려고 한 것)의 값과 성공 여부. 생략·취소된 쓰기는 바꾸지 않는다. */
let last: { r: WeekReading; ok: boolean } | null = null;
let chain: Promise<unknown> = Promise.resolve();

const settle = (p: Promise<unknown>): Promise<void> => p.then(() => undefined, () => undefined);
const isCur = (r: WeekReading) => !!cur && cur.at === ms(r.checkedAt) && cur.key === valueKey(r);

function toResult(v: unknown): WeekMemoWriteResult {
  if (v === true || v === "written") return "written";
  if (v === "skipped") return "skipped";
  return "failed";
}

/**
 * r(호출자가 본 유효한 실시간 값)을 허브 메모에 맞춘다.
 * opts.skip: "same" = 호출자가 읽은 메모가 r 과 같은 값 / "newer" = 호출자가 읽은 메모가 r 보다 새롭다(절대 덮지 않음).
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const at = ms(r.checkedAt);
  const key = valueKey(r);
  if (!Number.isFinite(at) || key.includes("NaN")) return "failed"; // 모르는 값은 쓰지 않는다
  // (가) 등록
  if (cur && at < cur.at) { await awaitWeekMemoIdle(); return "stale"; }
  if (!cur || at > cur.at) { epoch++; attempts = new Map(); inflight = new Map(); }
  cur = { at, key };
  // (나) 쓸 필요 판단
  if (opts.skip === "newer") { await awaitWeekMemoIdle(); return "skipped"; }
  if (opts.skip === "same") {
    const eff = running ? { r: running, ok: null as boolean | null } : last;
    if (!eff || (eff.ok === true && valueKey(eff.r) === key)) { await awaitWeekMemoIdle(); return "skipped"; }
  }
  // (다) 같은 값: 성공한 쓰기가 마지막이면 재사용, 진행 중이면 합류, 상한이면 실패
  if (!running && last?.ok && sameFull(last.r, r)) return "reused";
  const joined = inflight.get(key);
  if (joined?.open) return joined.p;
  const n = attempts.get(key) ?? 0;
  if (n >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 쓰기 예약
  attempts.set(key, n + 1);
  const myEpoch = epoch, myGen = gen, myAttempts = attempts;
  const undoAttempt = () => { if (gen === myGen && epoch === myEpoch && attempts === myAttempts) attempts.set(key, Math.max(0, (attempts.get(key) ?? 1) - 1)); };
  const entry: Entry = { p: undefined as unknown as Promise<WeekMemoSyncOutcome>, open: true };
  // 결과가 정해지거나(취소 포함) 쓰지 않기로 한 순간 동기적으로 닫는다 — 그 뒤 온 같은 값은 합류하지 않고 새로 예약한다(취소된 예약에 합류해 최신 값이 빠지는 일 방지).
  const close = () => {
    if (!entry.open) return;
    entry.open = false;
    if (gen === myGen && inflight.get(key) === entry) inflight.delete(key);
  };
  // 이 예약이 실제 쓰기 없이 끝나기로 정해진 순간(실행 직전 stale·PATCH/POST 직전 isCurrent false·결과 skipped) 부른다.
  // 합류 차단(close)과 선점한 시도 횟수 반환을 한 동기 구간에서 함께 한다 — 취소 확정 직후 같은 값이 다시 와도 횟수가 남아 있다.
  // 여러 경로에서 불려도 반환은 이 예약당 정확히 한 번(refunded). undoAttempt 의 gen·epoch·attempts 검사로 새 상태는 건드리지 않는다.
  let refunded = false;
  const cancel = () => {
    close();
    if (refunded) return;
    refunded = true;
    undoAttempt();
  };
  entry.p = chain.then(async (): Promise<WeekMemoSyncOutcome> => {
    if (gen !== myGen || !isCur(r)) { cancel(); return "stale"; } // 그새 더 새 값이 등록됨 → write 없이 취소
    running = r;
    let res: WeekMemoWriteResult;
    const isCurrent = () => {
      const c = gen === myGen && isCur(r);
      if (!c) cancel(); // write 가 PATCH·POST 직전에 취소를 확인한 그 순간 합류 금지 + 횟수 반환
      return c;
    };
    try { res = toResult(await write(r, { isCurrent })); } catch { res = "failed"; }
    if (res === "skipped") cancel(); else close(); // 이미 취소돼 반환했으면 cancel 은 다시 반환하지 않는다
    if (gen !== myGen) return res === "skipped" ? "stale" : res;
    running = null;
    if (res === "skipped") return isCur(r) ? "skipped" : "stale";
    last = { r, ok: res === "written" };
    return res;
  });
  const p = entry.p;
  inflight.set(key, entry);
  chain = settle(p);
  return p;
}

/** 지금 이미 시작·예약된 모든 메모 쓰기가 끝날 때까지(성공·실패 상관없이) 기다린다. 쓰기를 새로 시작하지 않고 reject 하지 않는다.
 *  기다리는 동안 새로 들어온 쓰기는 기다리지 않는다(부른 순간의 사슬만). */
export function awaitWeekMemoIdle(): Promise<void> {
  return settle(chain);
}

/** 사슬이 더는 바뀌지 않을 때까지(기다리는 동안 새로 붙은 쓰기도 끝날 때까지) 기다린 뒤 fn 을 부른다(POST claude-cap 의 cap 저장).
 *  마지막 "사슬이 그대로" 확인과 fn 호출을 같은 동기 구간에서 하므로, 확인 뒤 await 재개 사이에 새 쓰기가 등록돼
 *  cap 저장이 그 쓰기보다 앞서는 틈이 없다. fn 의 결과·throw 는 그대로 돌려준다. */
export async function runWhenWeekMemoQuiet<T>(fn: () => Promise<T> | T): Promise<T> {
  for (;;) {
    const c = chain;
    await settle(c);
    if (c === chain) return fn(); // 확인과 호출 사이에 await 없음
  }
}

export function resetWeekMemoSyncForTest(): void {
  cur = null;
  epoch++;
  gen++;
  attempts = new Map();
  inflight = new Map();
  running = null;
  last = null;
  chain = Promise.resolve();
}
