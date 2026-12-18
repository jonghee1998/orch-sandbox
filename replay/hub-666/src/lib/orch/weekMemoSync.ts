// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다 — 서버 인스턴스(프로세스)마다 따로.
//   - 쓰기는 이 프로세스 안에서 한 줄(chain)로 하나씩 순서대로 실행한다. 라벨 PATCH는 취소할 수 없으므로, 먼저 시작한 낡은
//     값의 쓰기가 최신 값보다 늦게 끝나 메모를 덮어쓰는 일을 실행 순서로 막는다.
//   - 등록된 가장 새 확인 시각(cur)보다 오래된 값은 쓰지 않는다(stale). 같은 확인 시각에 값이 다르면 나중에 등록된 값을 채택한다.
//   - 같은 확인 시각 안에서 값(pct·resetsAt)마다 첫 시도 포함 최대 WEEK_MEMO_MAX_ATTEMPTS번. 시간 타이머 없이 다음 요청이 올 때만
//     다시 쓴다. 더 새 확인 시각이 오면 모두 새로 센다.
//   - 생략(skipped)은 성공(done)을 만들지 않는다. skip="newer"는 절대 쓰지 않는다(엔진이 쓴 더 새 메모 보존).
//     skip="same"은 이 프로세스가 아직 실제로 쓴 적이 없거나, 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다 —
//     판단은 줄 차례가 왔을 때(앞 쓰기 결과가 정해진 뒤) 한다.
// 보장 범위: 같은 프로세스 안의 순서만 보장한다. 엔진(GitHub Actions)이나 다른 인스턴스의 쓰기와는 원자적이지 않다 —
// write(writeWeekMemo)가 쓰기 직전에 허브를 다시 읽어 더 새 값이면 보존하지만, 다시 읽은 뒤 PATCH 사이에 엔진이 쓴 값은
// 덮일 수 있다(엔진은 다음 기록 때 다시 고친다). 제한 시간으로 끊은 PATCH가 GitHub에서는 늦게 반영될 수도 있다.
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** write 결과: true/"written" = 실제로 씀, "skipped" = 쓰기 직전 다시 읽어 더 새 허브 값을 보존(쓰지 않음), false/"failed" = 실패. */
export type WeekMemoWriteResult = boolean | "written" | "skipped" | "failed";
export type WeekMemoWrite = (r: WeekReading, ctx: { current: () => boolean }) => Promise<WeekMemoWriteResult>;

type Slot = { attempts: number; inflight: Promise<WeekMemoSyncOutcome> | null };

let cur = Number.NEGATIVE_INFINITY; // 등록된 가장 새 checkedAt(ms)
let curKey: string | null = null; // 그 checkedAt에서 마지막으로 등록된 값
let slots = new Map<string, Slot>(); // cur 안에서 값별 시도 횟수·진행 중 쓰기
let doneKey: string | null = null; // cur 안에서 이 프로세스가 마지막으로 성공한 값(오직 실제 쓰기 성공으로만)
let lastWrite: { reading: WeekReading; ok: boolean | null } | null = null; // 마지막으로 실제 시작한 쓰기와 결과(null = 진행 중)
let chain: Promise<unknown> = Promise.resolve();

const keyOf = (r: WeekReading) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;
const sameValue = (a: WeekReading, b: WeekReading) => keyOf(a) === keyOf(b);
const slotFor = (key: string): Slot => {
  let s = slots.get(key);
  if (!s) slots.set(key, (s = { attempts: 0, inflight: null }));
  return s;
};

export function awaitWeekMemoIdle(): Promise<void> {
  return chain.then(() => undefined, () => undefined);
}

export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  if (!Number.isFinite(t) || !Number.isFinite(Date.parse(r.resetsAt)) || !Number.isFinite(Number(r.pct))) return "failed";
  if (t < cur) { await awaitWeekMemoIdle(); return "stale"; }
  if (t > cur) { cur = t; slots = new Map(); doneKey = null; }
  const key = keyOf(r);
  curKey = key; // 같은 checkedAt에 다른 값이면 나중 값 채택(앞 값의 대기 중 쓰기는 차례가 와도 쓰지 않음)
  const current = () => cur === t && curKey === key;

  if (opts.skip === "newer") { await awaitWeekMemoIdle(); return "skipped"; }
  const slot = slotFor(key);
  if (slot.inflight) return slot.inflight; // 같은 값(같은 checkedAt)의 예약·진행 중 쓰기에 합류
  const mode = opts.skip === "same" ? "same" : "write";
  if (mode === "write") {
    if (doneKey === key) return "reused";
    if (slot.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  }

  let p: Promise<WeekMemoSyncOutcome> | null = null;
  const run = async (): Promise<WeekMemoSyncOutcome> => {
    try { return await attempt(); } finally { if (slot.inflight === p) slot.inflight = null; }
  };
  const attempt = async (): Promise<WeekMemoSyncOutcome> => {
    if (!current()) return "stale";
    if (doneKey === key) return mode === "same" ? "skipped" : "reused";
    if (mode === "same" && (lastWrite === null || (lastWrite.ok === true && sameValue(lastWrite.reading, r)))) return "skipped";
    if (slot.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
    const prev = lastWrite;
    const mine = { reading: r, ok: null as boolean | null };
    lastWrite = mine;
    slot.attempts++;
    let res: WeekMemoWriteResult;
    try { res = await write(r, { current }); } catch { res = false; }
    if (res === "skipped") {
      // 더 새 허브 값을 보존했거나(재조회) 그새 더 새 값이 등록돼 쓰지 않음 — 실제 쓰기 기록·시도 횟수·done 그대로.
      if (lastWrite === mine) lastWrite = prev;
      slot.attempts--;
      return current() ? "skipped" : "stale";
    }
    const ok = res === true || res === "written";
    mine.ok = ok;
    if (t === cur) doneKey = ok && curKey === key ? key : null; // 실패는 메모 상태를 모름 → 어떤 값도 성공으로 치지 않음
    return ok ? "written" : "failed";
  };

  p = chain.then(run).catch((): WeekMemoSyncOutcome => "failed");
  chain = p;
  if (mode === "write") slot.inflight = p;
  return p;
}

/** 테스트용: 지금 상태(값별 시도 횟수 등)를 읽기 전용 사본으로. */
export function weekMemoSyncStateForTest(): { cur: number; curKey: string | null; doneKey: string | null; attempts: Record<string, number>; lastWrite: { reading: WeekReading; ok: boolean | null } | null } {
  return { cur, curKey, doneKey, attempts: Object.fromEntries([...slots].map(([k, s]) => [k, s.attempts])), lastWrite: lastWrite && { ...lastWrite } };
}

export function resetWeekMemoSyncForTest(): void {
  cur = Number.NEGATIVE_INFINITY;
  curKey = null;
  slots = new Map();
  doneKey = null;
  lastWrite = null;
  chain = Promise.resolve();
}
