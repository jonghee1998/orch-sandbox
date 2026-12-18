// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남기는 줄 세우기.
// route.ts(GET, 2단계 POST)가 쓴다. Next.js route.ts는 GET·POST 말고 export할 수 없어 상태를 여기 둔다.
//   · 쓰기가 실패하면 다음 요청이 다시 쓴다(시간 타이머 없음). 같은 확인 시각(checkedAt)·같은 값은 첫 시도 포함 최대
//     WEEK_MEMO_MAX_ATTEMPTS번. 같은 checkedAt 안에서는 값(pct·resetsAt)별로 따로 세고, 더 새 checkedAt이 오면 모두 새로.
//   · 이 프로세스의 쓰기는 모듈 Promise 사슬(chain)로 한 번에 하나씩 순서대로 돈다. 실행 직전(그리고 write가 받은
//     stillCurrent로 실제 PATCH 직전)에 더 새 값이 등록됐으면 쓰지 않는다 → 낡은 값이 새 값을 덮지 않는다.
//   · 생략(skip)은 성공(done)이 아니다. skip="newer"(더 새 허브 메모)는 절대 쓰지 않는다. skip="same"은 이 프로세스가
//     쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다.
// 보장 범위: 서버(인스턴스)마다 따로다. 엔진 같은 외부 쓰기와는 원자적이지 않다 — writeWeekMemo가 쓰기 직전에 허브를 다시
// 읽어 더 새 값이면 보존하지만, 그 읽기와 PATCH 사이에 엔진이 쓰면 덮을 수 있다(라벨 API에 조건부 쓰기가 없음).
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 이 프로세스가 이 값을 방금 썼다(자기 쓰기 성공, 또는 같은 값 진행 중 쓰기에 합류해 성공)
 * reused : 이전 요청에서 이미 성공해 쓰기 없이 돌려줌
 * failed : 쓰기 실패·throw·확인 불능·시도 상한 도달
 * stale  : 이미 더 새 값을 다루고 있어 쓰지 않음
 * skipped: 쓸 필요 없음(호출자의 skip, 또는 쓰기 직전 재조회에서 더 새 허브 값을 보존)
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** write 콜백 결과. boolean이면 true = written, false = failed. "skipped" = 더 새 허브 값을 보존해 쓰지 않음. */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";
export interface WeekMemoWriteContext {
  /** 지금도 이 값이 등록된 최신 값인지. write는 실제 PATCH·POST 직전에 다시 보고 false면 쓰지 않는다("skipped"). */
  stillCurrent: () => boolean;
}
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteContext) => Promise<WeekMemoWriteResult | boolean>;

type Entry = { p: Promise<WeekMemoSyncOutcome>; allSame: boolean };

const tOf = (r: WeekReading) => Date.parse(r.checkedAt);
const keyOf = (r: { pct: number; resetsAt: string }) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;

let gen = 0; // curT가 바뀔 때마다 +1 (attempts·inflight 주인 표시)
let curT: number | null = null; // 지금 다루는 가장 새 실시간 값의 checkedAt
let curKey: string | null = null; // 그 checkedAt에서 가장 나중에 등록된 값
let attempts = new Map<string, number>(); // curT 안 값별 쓰기 시도 횟수
let inflight = new Map<string, Entry>(); // curT 안 값별 진행·대기 중 쓰기
let doneKey: string | null = null; // curT 안에서 실제 쓰기로 성공한 값 (생략으로는 절대 두지 않음)
let running: WeekReading | null = null; // 지금 실행 중인 실제 쓰기(대기 중인 쓰기와 별개)
let lastDone: { r: WeekReading; ok: boolean } | null = null; // 마지막으로 끝난 실제 쓰기와 결과
let chain: Promise<unknown> = Promise.resolve();
const pending = new Set<Entry>(); // 등록됐고 아직 끝나지 않은 쓰기(동기로 읽을 수 있음)

/** 기다리는 사이 사슬에 쓰기가 더 붙었으면(chain이 바뀜) 그것도 끝날 때까지 반복한다. */
async function idle(): Promise<void> {
  for (;;) {
    const c = chain;
    await c.then(() => undefined, () => undefined);
    if (c === chain) return;
  }
}

/**
 * 등록됐지만 아직 안 끝난 메모 쓰기가 있는가(동기). awaitWeekMemoIdle()이 돌아온 뒤 호출자가 재개되기 전에 새 쓰기가 등록될 수
 * 있으므로, 호출자는 `while (weekMemoBusy()) await awaitWeekMemoIdle();` 뒤 같은 동기 구간에서 곧바로 다음 일을 시작한다.
 */
export function weekMemoBusy(): boolean {
  return pending.size > 0;
}

/** 이 프로세스가 마지막으로 시작한 쓰기(lastIssued)와 그 결과(lastOk: 진행 중이면 null). */
const lastIssued = (): WeekReading | null => running ?? lastDone?.r ?? null;
const lastOk = (): boolean | null => (running ? null : lastDone?.ok ?? null);

/** skip="same"을 믿어도 되는가: 이 프로세스가 쓴 적 없음, 또는 마지막 실제 쓰기가 같은 값으로 성공. */
function sameSkipOk(r: WeekReading): boolean {
  const issued = lastIssued();
  if (!issued) return true;
  return lastOk() === true && keyOf(issued) === keyOf(r);
}

function normalize(v: unknown): WeekMemoWriteResult {
  if (v === true || v === "written") return "written";
  if (v === "skipped") return "skipped";
  return "failed";
}

export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = tOf(r);
  const key = keyOf(r);
  if (!Number.isFinite(t) || !Number.isFinite(Date.parse(r.resetsAt))) return "failed"; // 모르는 값은 성공으로 치지 않음
  // (가) 최신 확인 시각 등록. 더 낡은 값은 이미 시작·대기 중인 더 새 쓰기가 끝나길 기다린 뒤 stale.
  if (curT !== null && t < curT) { await idle(); return "stale"; }
  if (curT === null || t > curT) {
    gen++;
    curT = t;
    curKey = key;
    attempts = new Map();
    inflight = new Map();
    doneKey = null;
  } else if (curKey !== key) {
    curKey = key; // 같은 checkedAt에 다른 값: 나중에 등록된 값을 채택(값별 횟수·진행 중 쓰기는 따로 유지)
  }
  // (나) 쓸 필요 판단
  if (opts.skip === "newer") { await idle(); return "skipped"; }
  // 같은 값의 쓰기가 이미 예약·실행 중이면 생략하지 않고 그 쓰기에 합류한다(두 요청이 같은 결과를 받음).
  if (opts.skip === "same" && !inflight.has(key) && sameSkipOk(r)) { await idle(); return "skipped"; }
  // (다) 같은 값 재사용·합류·상한
  const issued = lastIssued();
  if (doneKey === key && !running && issued && lastOk() === true && tOf(issued) === t && keyOf(issued) === key) return "reused";
  const ex = inflight.get(key);
  if (ex) {
    if (opts.skip !== "same") ex.allSame = false;
    return ex.p;
  }
  if ((attempts.get(key) ?? 0) >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 쓰기 예약: chain 뒤에 줄 선다
  attempts.set(key, (attempts.get(key) ?? 0) + 1);
  const g = gen;
  const current = () => gen === g && curT === t && curKey === key;
  const uncount = () => {
    if (gen !== g) return;
    const n = (attempts.get(key) ?? 1) - 1;
    if (n > 0) attempts.set(key, n); else attempts.delete(key);
  };
  const entry: Entry = { allSame: opts.skip === "same", p: Promise.resolve("failed" as WeekMemoSyncOutcome) };
  const exec = async (): Promise<WeekMemoSyncOutcome> => {
    if (!current()) { uncount(); return "stale"; }
    // skip="same" 요청만 모인 예약: 앞선 쓰기가 실제로는 메모를 바꾸지 않고 끝났다면 이제 생략해도 된다.
    if (entry.allSame && sameSkipOk(r)) { uncount(); return "skipped"; }
    running = r;
    let res: WeekMemoWriteResult;
    try {
      res = normalize(await write(r, { stillCurrent: current }));
    } catch {
      res = "failed";
    } finally {
      running = null;
    }
    if (res === "skipped") { uncount(); return current() ? "skipped" : "stale"; } // 실제 쓰기 기록·횟수·done 그대로
    lastDone = { r, ok: res === "written" };
    if (res === "written" && current()) doneKey = key;
    return res;
  };
  const run = async (): Promise<WeekMemoSyncOutcome> => {
    try { return await exec(); } finally { if (gen === g && inflight.get(key) === entry) inflight.delete(key); }
  };
  entry.p = chain.then(run, run);
  chain = entry.p.catch(() => undefined);
  inflight.set(key, entry);
  pending.add(entry);
  void entry.p.then(() => { pending.delete(entry); }, () => { pending.delete(entry); });
  return entry.p;
}

/** 지금 이미 시작·대기 중인 모든 메모 쓰기가 끝날 때까지(성공·실패 상관없이, reject 없음). 새 쓰기는 시작하지 않는다. */
export function awaitWeekMemoIdle(): Promise<void> {
  return idle();
}

/** 테스트용: 지금 상태 한 장(값 복사). */
export function weekMemoSyncStateForTest(): { checkedAt: string | null; key: string | null; attempts: Record<string, number>; done: string | null; lastIssued: WeekReading | null; lastOk: boolean | null } {
  return {
    checkedAt: curT === null ? null : new Date(curT).toISOString(),
    key: curKey,
    attempts: Object.fromEntries(attempts),
    done: doneKey,
    lastIssued: lastIssued(),
    lastOk: lastOk(),
  };
}

export function resetWeekMemoSyncForTest(): void {
  gen++;
  curT = null;
  curKey = null;
  attempts = new Map();
  inflight = new Map();
  doneKey = null;
  running = null;
  lastDone = null;
  chain = Promise.resolve();
  pending.clear();
}
