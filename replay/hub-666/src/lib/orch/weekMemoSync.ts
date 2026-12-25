// 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다 (2.104.6). Server-only, module memory.
//
//   - 쓰기는 모듈 사슬(chain)로 한 번에 하나씩, 들어온 순서대로 한다. 쓸지 말지는 모두 차례가 왔을 때 정하므로
//     그 사이의 새 등록과 앞선 쓰기의 실제 결과가 반영된다.
//   - 가장 새 확인 시각만 인정한다. 같은 확인 시각에 값이 다르면 나중에 등록된 값을 쓴다.
//   - 실패한 값은 다음 요청이 올 때 다시 쓴다(타이머 없음). 값마다 첫 시도 포함 3번, 더 새 확인 시각이 오면 다시 3번.
//
// 보장 범위: 상태는 서버 프로세스마다 따로다. 다른 쪽(엔진·다른 프로세스)이 쓴 더 새 메모는 쓰기 직전 재조회로 보존하지만,
// GitHub 라벨에는 조건부 쓰기가 없어 재조회와 PATCH 사이의 외부 쓰기나 제한 시간 뒤 늦게 반영된 PATCH까지 막지는 못한다.
import { weekMemo, type WeekReading } from "./weeklyLock";

/** 한 값(확인 시각 + pct·resetsAt)에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 방금 씀(진행 중이던 같은 값 쓰기에 합류한 경우 포함) · reused: 앞서 이미 써서 다시 쓰지 않음 ·
 * failed: 쓰기 실패·상한 도달 · stale: 더 새 값이 등록돼 쓰지 않음 · skipped: 쓸 필요가 없거나 더 새 허브 메모를 보존함
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 실제 쓰기 한 번의 결과. skipped 는 쓰기 직전 관문이 막아 쓰지 않은 것 — 시도 횟수·쓰기 기록에 남기지 않는다. */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";

/** 쓰기 직전(PATCH 바로 앞)에 다시 읽은 유효한 허브 메모(없으면 null)를 넘겨 써도 되는지 묻는 관문. */
export type WeekMemoGate = (hub: WeekReading | null) => boolean;

type Write = (r: WeekReading, mayWrite: WeekMemoGate) => Promise<boolean | WeekMemoWriteResult>;
/** must: 이 차례를 기다리는 요청 중 '써야 한다'가 하나라도 있음 */
type Slot = { attempts: number; must: boolean; inflight: Promise<WeekMemoSyncOutcome> | null };

/** 지금 다루는 가장 새 확인 시각과 그중 마지막에 등록된 값. */
let cur: { at: number; key: string } | null = null;
/** cur.at 에서 본 값별 상태. 더 새 확인 시각이 오면 새로 시작한다. */
let slots = new Map<string, Slot>();
/** 끝난 마지막 실제 쓰기. 대기 중이거나 취소·생략된 쓰기는 여기에 남지 않는다. */
let last: { at: number; key: string; ok: boolean } | null = null;
let chain: Promise<void> = Promise.resolve();

/** 메모에 적히는 형식으로 맞춘 pct·resetsAt (확인 시각 제외). */
const valueKey = (r: WeekReading) => weekMemo({ ...r, checkedAt: "1970-01-01T00:00:00Z" });
const isCurrent = (at: number, key: string) => cur?.at === at && cur.key === key;

async function runSlot(r: WeekReading, at: number, key: string, slot: Slot, write: Write): Promise<WeekMemoSyncOutcome> {
  if (!isCurrent(at, key)) return "stale";
  // 호출자가 읽은 메모와 같은 값이고, 이 프로세스의 마지막 쓰기도 그 메모를 바꾸지 않았다.
  if (!slot.must && (!last || (last.ok && last.key === key))) return "skipped";
  if (last?.ok && last.at === at && last.key === key) return "reused";
  if (slot.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";
  const mayWrite: WeekMemoGate = (hub) => {
    if (!isCurrent(at, key)) return false;
    const hubAt = hub ? Date.parse(hub.checkedAt) : -Infinity;
    if (!hub || hubAt < at) return true;
    // 확인 시각까지 같으면 같은 값이거나 이 프로세스가 쓴 값일 때만 바꾼다.
    return hubAt === at && (valueKey(hub) === key || (slots.get(valueKey(hub))?.attempts ?? 0) > 0);
  };
  slot.attempts++;
  let result: boolean | WeekMemoWriteResult;
  try { result = await write(r, mayWrite); } catch { result = "failed"; }
  if (result === "skipped") {
    slot.attempts--;
    return isCurrent(at, key) ? "skipped" : "stale";
  }
  const ok = result === true || result === "written";
  last = { at, key, ok };
  return ok ? "written" : "failed";
}

/**
 * 호출자가 본 유효한 실시간 값 r 을 최신 값으로 등록하고, 필요하면 메모에 쓴다. reject 하지 않는다.
 * skip — "same": 호출자가 읽은 메모가 r 과 같은 값(이 프로세스가 그 뒤 다른 값을 썼거나 마지막 쓰기가 실패했으면 그래도 쓴다) ·
 *        "newer": 읽은 메모가 r 보다 새로움(절대 쓰지 않음).
 */
export async function syncWeekMemo(r: WeekReading, write: Write, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const at = Date.parse(r.checkedAt);
  if (!Number.isFinite(at)) return "failed"; // 순서를 알 수 없는 값은 등록하지 않는다
  const key = valueKey(r);
  if (cur && at < cur.at) { await chain; return "stale"; }
  if (!cur || at > cur.at) slots = new Map();
  cur = { at, key };
  if (opts.skip === "newer") { await chain; return "skipped"; }
  for (;;) {
    let slot = slots.get(key);
    if (!slot) slots.set(key, (slot = { attempts: 0, must: false, inflight: null }));
    if (opts.skip !== "same") slot.must = true;
    if (!slot.inflight) {
      const s = slot;
      s.inflight = chain.then(async () => {
        try { return await runSlot(r, at, key, s, write); } finally { s.inflight = null; s.must = false; }
      });
      chain = s.inflight.then(() => undefined, () => undefined);
    }
    const out = await slot.inflight;
    // 취소가 정해진 뒤 같은 값이 다시 등록됐으면 그 값을 새로 쓴다.
    if (out !== "stale" || !isCurrent(at, key)) return out;
  }
}

/** 이미 시작했거나 대기 중인 메모 쓰기가 모두 끝날 때까지 기다린다. 기다리는 사이 더해진 쓰기도 포함한다. */
export async function awaitWeekMemoIdle(): Promise<void> {
  for (;;) {
    const seen = chain;
    await seen;
    if (seen === chain) return;
  }
}

export function resetWeekMemoSyncForTest(): void {
  cur = null;
  slots = new Map();
  last = null;
  chain = Promise.resolve();
}
