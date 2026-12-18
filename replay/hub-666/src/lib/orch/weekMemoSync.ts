// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(서버 프로세스마다 따로).
//   - 쓰기가 실패하면 다음 요청이 올 때 다시 쓴다. 같은 checkedAt 안에서 값(pct·resetsAt)마다 첫 시도 포함 최대
//     WEEK_MEMO_MAX_ATTEMPTS번(타이머 없음). 더 새 checkedAt이 오면 모든 횟수를 0부터.
//   - 이 프로세스의 모든 쓰기는 한 줄(chain)로 순서대로 실행한다 — 라벨 PATCH는 취소할 수 없으니 낡은 값이 늦게 끝나 새 값을 덮지 않게.
//   - '최신 등록'(가장 새 checkedAt, 같은 checkedAt이면 나중에 등록된 값)이 아닌 쓰기는 줄 차례에서, 그리고 write가 실제
//     PATCH 직전에 부르는 beforeWrite()에서 다시 확인해 쓰지 않는다('stale'). 같은 checkedAt의 다른 값은 서로 합류하지 않는다.
//   - 생략(skipped)은 성공이 아니다(done을 만들지 않음). skip="newer"(더 새 허브 메모)는 절대 덮어쓰지 않는다.
//     skip="same"은 이 프로세스가 실제로 쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다 —
//     앞선 쓰기가 줄에 남아 있으면 판단을 그 쓰기들이 끝난 차례로 미룬다(실제로 시작한 쓰기만 기록에 남으므로).
//   - write가 "skipped"(쓰기 직전 다시 읽은 허브 메모가 더 새로워 보존)를 돌려주면 done·마지막 실제 쓰기·시도 횟수는 그대로.
//   - 생략 판단을 줄 차례로 미룬 skip="same" 쓰기에 '써야 하는' 같은 값 요청(skip 없음)이 합류하면 미룬 생략을 취소해 실제로 쓴다
//     (요청 순서와 상관없이 그 값을 한 번 기록). 생략·stale로 이미 결정된 쓰기에는 합류하지 않는다.
//   - write에 isOwn(m)을 넘긴다: 허브에서 다시 읽은 메모 m이 이 프로세스가 **마지막으로 성공한 실제 쓰기 한 건**과
//     checkedAt·pct·resetsAt이 모두 같은지. writeWeekMemo는 같은 확인 시각의 다른 값이 자기 값일 때만 덮고, 외부 값이면 보존한다.
//     실패·예외·시간 초과·생략·취소한 쓰기의 값, 그리고 성공했지만 그 뒤 다른 성공 쓰기로 교체된 과거 값은 자기 값이 아니다
//     (그 값과 같은 메모는 엔진·다른 서버가 쓴 것일 수 있으니 보존). lastIssued(진행 중·실패 포함)는 skip="same" 복구·재시도
//     판단에만 쓰고, 덮어쓰기 허용 여부는 lastGood만 본다.
//     한계: 엔진이 마지막 성공 값과 글자까지 같은 메모를 다시 쓰면 메모 형식만으로는 작성자를 구별할 수 없다.
// 보장 범위: 한 서버 프로세스 안의 순서만 지킨다. 다른 인스턴스·엔진의 쓰기와는 원자적이지 않다(github.ts writeWeekMemo 참고).
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** write 결과: boolean(성공 여부) 또는 writeWeekMemo의 세 값. */
export type WeekMemoWriteResult = boolean | "written" | "skipped" | "failed";
/** write에 넘기는 도구: 실제 PATCH 직전에 beforeWrite()를 부르고 false면 쓰지 않는다. */
export type WeekMemoWriteCtx = { beforeWrite: () => boolean; isOwn: (m: WeekReading) => boolean };
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<WeekMemoWriteResult>;

/** defer: 줄 차례에 skip="same" 생략 여부를 다시 판단할지(써야 하는 요청이 합류하면 false). */
type Job = { defer: boolean };
type Entry = { attempts: number; inflight: Promise<WeekMemoSyncOutcome> | null; job: Job | null };
/** 이 프로세스가 실제로 시작한 마지막 쓰기: ok는 진행 중이면 null, 끝나면 성공 여부(= lastIssued·lastOk). */
type Issued = { r: WeekReading; t: number; key: string; ok: boolean | null };

let cur: number | null = null; // 지금 다루는 가장 새 실시간 값의 checkedAt(ms)
let curKey: string | null = null; // cur에서 나중에 등록된(채택된) 값
let entries = new Map<string, Entry>(); // cur 안에서 값별 시도 횟수·진행 중 쓰기
let lastIssued: Issued | null = null;
let lastGood: string | null = null; // 이 프로세스가 마지막으로 성공한 실제 쓰기의 `${checkedAt}|${값}`(성공이 확정될 때만 교체)
let pending = 0; // 줄에 들어갔지만 아직 끝나지 않은 쓰기 수
let chain: Promise<unknown> = Promise.resolve();
let epoch = 0; // resetWeekMemoSyncForTest 이전 쓰기가 새 상태를 건드리지 않게

const keyOf = (r: WeekReading) => `${r.pct}|${Date.parse(r.resetsAt)}`;
const sameValue = (a: WeekReading, b: WeekReading) => keyOf(a) === keyOf(b);
const ownKey = (r: WeekReading) => `${Date.parse(r.checkedAt)}|${keyOf(r)}`;
const isOwn = (m: WeekReading) => lastGood !== null && lastGood === ownKey(m);
/** skip="same" 생략 조건: 실제로 쓴 적 없음, 또는 마지막 실제 쓰기가 같은 값으로 성공. */
const sameSatisfied = (r: WeekReading) => !lastIssued || (lastIssued.ok === true && sameValue(lastIssued.r, r));

/** 지금 chain(이미 시작·대기 중인 모든 메모 쓰기)이 성공이든 실패든 끝날 때까지 기다린다. reject 없음, 쓰기를 새로 시작하지 않음. */
export async function awaitWeekMemoIdle(): Promise<void> {
  // 기다리는 동안 줄에 더 들어오면(chain이 바뀜) 그것도 끝날 때까지.
  for (let c = chain; ; c = chain) {
    await c.then(() => undefined, () => undefined);
    if (c === chain) return;
  }
}

export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  // (가) 최신 확인 시각 등록. 낡은 값은 쓰지 않되, 이미 시작·대기 중인 더 새 값의 쓰기가 끝날 때까지 기다린다.
  if (!Number.isFinite(t) || (cur !== null && t < cur)) {
    await awaitWeekMemoIdle();
    return "stale";
  }
  if (cur === null || t > cur) {
    cur = t;
    entries = new Map(); // 이전 값의 쓰기는 chain에 남아 순서대로 끝난다(차례에서 stale)
  }
  const key = keyOf(r);
  curKey = key; // 같은 checkedAt에서 다른 값이면 나중에 등록된 값을 채택
  let e = entries.get(key);
  if (!e) { e = { attempts: 0, inflight: null, job: null }; entries.set(key, e); }
  // (나) 쓸 필요 판단
  if (opts.skip === "newer") {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  const deferSame = opts.skip === "same";
  if (deferSame && pending === 0 && sameSatisfied(r)) {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  // (다) 같은 checkedAt·같은 값의 쓰기 규칙
  if (e.inflight) {
    if (!opts.skip && e.job) e.job.defer = false; // 써야 하는 요청이 합류: 미룬 생략을 취소
    return e.inflight;
  }
  if (lastIssued && lastIssued.ok === true && lastIssued.t === t && lastIssued.key === key) return "reused";
  if (e.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  // (라) 쓰기 실행(한 줄로)
  const entry = e;
  entry.attempts++;
  pending++;
  const myEpoch = epoch;
  const isCurrent = () => myEpoch === epoch && cur === t && curKey === key;
  const undoAttempt = () => { if (myEpoch === epoch && entry.attempts > 0) entry.attempts--; };
  const job: Job = { defer: deferSame };
  // 쓰지 않기로 결정한 순간 합류 대상에서 뺀다 — 그 뒤 들어온 요청은 끝난 생략·stale에 합류하지 않고 새로 판단한다.
  const detach = () => { if (myEpoch === epoch && entry.inflight === run) { entry.inflight = null; entry.job = null; } };
  const run: Promise<WeekMemoSyncOutcome> = chain.then(async (): Promise<WeekMemoSyncOutcome> => {
    if (!isCurrent()) { detach(); undoAttempt(); return "stale"; }
    if (job.defer && sameSatisfied(r)) { detach(); undoAttempt(); return "skipped"; } // 앞선 쓰기들이 끝난 뒤 다시 판단
    job.defer = false;
    let rec: Issued | null = null;
    let cancelled = false;
    const beforeWrite = () => {
      if (rec) return true;
      if (!isCurrent()) { cancelled = true; return false; }
      rec = { r, t, key, ok: null };
      lastIssued = rec;
      return true;
    };
    let res: WeekMemoWriteResult;
    try { res = await write(r, { beforeWrite, isOwn }); } catch { res = false; }
    if (cancelled && !rec) { undoAttempt(); return "stale"; }
    if (res === "skipped") { undoAttempt(); return "skipped"; } // 더 새 허브 메모 보존: 기록·횟수·done 그대로
    const ok = res === true || res === "written";
    // beforeWrite를 부르지 않는 write(테스트의 가짜 등): boolean·"written"이면 실제로 시작한 쓰기로 친다.
    if (!rec && (typeof res === "boolean" || res === "written") && myEpoch === epoch) {
      rec = { r, t, key, ok: null };
      lastIssued = rec;
    }
    if (rec) (rec as Issued).ok = ok;
    if (rec && ok && myEpoch === epoch) lastGood = ownKey(r); // 성공이 확정된 쓰기만 자기 메모 기록을 교체
    return ok ? "written" : "failed";
  }).finally(() => {
    if (myEpoch !== epoch) return;
    pending--;
    if (entry.inflight === run) { entry.inflight = null; entry.job = null; }
  });
  entry.inflight = run;
  entry.job = job;
  chain = run.catch(() => undefined);
  return run;
}

/** 테스트용 상태 보기: 지금 등록된 값, 값별 시도 횟수, done(마지막 실제 쓰기가 지금 값으로 성공), 마지막 실제 쓰기. */
export function weekMemoSyncStateForTest(): { cur: string | null; attempts: Record<string, number>; done: boolean; lastIssued: (WeekReading & { ok: boolean | null }) | null; pending: number } {
  const attempts: Record<string, number> = {};
  for (const [k, v] of entries) attempts[k] = v.attempts;
  return {
    cur: cur === null ? null : new Date(cur).toISOString(),
    attempts,
    done: !!lastIssued && lastIssued.ok === true && lastIssued.t === cur && lastIssued.key === curKey,
    lastIssued: lastIssued ? { ...lastIssued.r, ok: lastIssued.ok } : null,
    pending,
  };
}

export function resetWeekMemoSyncForTest(): void {
  epoch++;
  cur = null;
  curKey = null;
  entries = new Map();
  lastIssued = null;
  lastGood = null;
  pending = 0;
  chain = Promise.resolve();
}
