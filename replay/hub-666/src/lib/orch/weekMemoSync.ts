// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다. Server-only, 모듈 메모리.
//
// 규칙(서버 인스턴스마다 따로):
//   - 모든 유효한 실시간 값의 확인 시각(checkedAt)을 '최신'으로 등록한다. 더 새 확인 시각이 오면 상태를 새로 시작하고,
//     그보다 이전 값은 쓰지 않는다('stale').
//   - 같은 확인 시각에 값(pct·resetsAt)이 다르면 나중에 등록된 값을 채택한다. 값마다 시도 횟수·성공 표시·진행 중 쓰기를
//     따로 두고(다른 값의 진행 중 쓰기에 합류하지 않고, 다른 값의 성공을 재사용하지 않음), 더 새 확인 시각이 올 때만 초기화한다.
//   - 한 값에 대해 첫 시도 포함 최대 WEEK_MEMO_MAX_ATTEMPTS번 쓴다. 타이머 없이 다음 요청이 올 때만 다시 쓴다.
//   - 같은 프로세스의 쓰기는 모듈 수준 Promise 사슬(chain)로 한 번에 하나씩 순서대로 실행한다. 실제 라벨 PATCH는 취소할 수 없으므로
//     먼저 시작한 낡은 값 쓰기가 새 값보다 늦게 끝나 메모를 덮는 일을 실행 순서로 막는다.
//   - 쓰기 차례가 오면 실행 직전에, 그리고 쓰기 함수가 비동기 재조회를 마친 뒤 실제 PATCH 직전(gate.begin)에 다시
//     '아직 최신 등록 값인가'를 확인한다. 아니면 쓰지 않고 'stale'(시도 횟수에 세지 않음).
//   - 생략(skip)은 성공(done)을 만들지 않는다. skip="newer"(호출자가 읽은 허브 메모가 더 새로움)는 절대 쓰지 않는다.
//     skip="same"은 같은 값의 예약이 없고, 이 프로세스가 실제로 쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 허용한다.
//     (아직 실제로 쓰지 않은 다른 값·이전 확인 시각의 예약은 이 등록 때문에 반드시 취소되므로 생략을 막지 않는다.)
//   - 쓰기 함수가 'skipped'를 돌려주면 인자 개수와 무관하게 'skipped'이고 실제 쓰기 기록·시도 횟수·done을 바꾸지 않는다.
//   - 실제 쓰기 기록(lastIssued·lastOk)은 쓰기가 '실제로 시작할 때'(gate.begin) 붙인다. 재조회 실패·토큰 없음·시간 초과처럼
//     실제 쓰기 전에 끝난 시도는 기록을 바꾸지 않는다.
//
// 보장 범위(한계): 엔진(GitHub Actions)의 쓰기와는 잠금을 나누지 않는다. 쓰기 직전 허브 메모를 다시 읽어 더 새 값이면
// 보존하지만, 그 재조회와 PATCH 사이 아주 짧은 틈에 엔진이 쓴 값은 덮을 수 있다(GitHub 라벨에는 조건부 쓰기가 없다).
// 그 경우에도 엔진은 다음 Claude 실행 때 다시 기록한다. 서버 인스턴스가 여러 개면 인스턴스끼리도 줄을 세우지 않는다.
import type { WeekReading } from "./weeklyLock";

/** 한 확인 시각·한 값에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

/**
 * written: 이 프로세스가 이 값을 방금 썼다(자기 쓰기 또는 같은 값 진행 중 쓰기에 합류해 성공)
 * reused : 이전 요청에서 이미 성공해 쓰기 없이 돌려줌
 * failed : 쓰기 실패·throw·시도 상한 도달·확인 불능
 * stale  : 더 새 값을 다루고 있어 쓰지 않음
 * skipped: 쓸 필요 없음(호출자가 알림, 또는 쓰기 직전 재조회에서 더 새 허브 값을 보존) — done을 만들지 않음
 */
export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/** 쓰기 함수의 결과. skipped = 쓰기 직전 다시 읽어 더 새 허브 값을 보존(실제 쓰기 없음). */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";

/**
 * 실제 PATCH 직전에 쓰기 함수가 부른다. false면 그새 더 새 값이 등록된 것이니 쓰지 말고 끝낸다.
 * true를 돌려준 순간 이 쓰기를 '실제로 시작한 쓰기'로 기록한다(lastIssued=r, lastOk=null).
 */
export interface WeekMemoWriteGate { begin: () => boolean }

/**
 * 쓰기 함수. 인자를 둘 받는 함수(gate를 받는 함수)는 비동기 재조회 뒤 실제 쓰기 직전에 gate.begin()을 불러야 한다.
 * 인자를 하나만 받는 함수(gate를 모르는 함수)는 호출 동안 진행 중 기록을 임시로 붙이고, 실패면 실패로 기록한다.
 * 어느 쪽이든 'skipped'를 돌려주면(실제 쓰기 없음) 기록·시도 횟수·done을 되돌리고, begin이 거절되면 'stale'.
 */
export type WeekMemoWrite = (r: WeekReading, gate: WeekMemoWriteGate) => Promise<boolean | WeekMemoWriteResult>;

type Ticket = { promise: Promise<WeekMemoSyncOutcome> | null };
type Entry = { attempts: number; done: boolean; inflight: Ticket | null };

const FUTURE_MAX_MS = 5 * 60_000; // pickWeekReading 과 같은 허용(확인 시각이 이보다 미래면 등록하지 않음)

/** 지금 다루는 가장 새 확인 시각(t)과 그 시각에서 채택한 값(key). */
let cur: { t: number; key: string } | null = null;
/** cur.t 안에서 값(key)별 상태. 더 새 확인 시각이 오면 새 Map. */
let entries = new Map<string, Entry>();
/** 이 프로세스가 마지막으로 실제 쓰기를 시작한 값과 그 결과(null = 진행 중). */
let lastIssued: WeekReading | null = null;
let lastOk: boolean | null = null;
/** 사슬에 올라 아직 끝나지 않은 쓰기 수(대기 + 진행). */
let pending = 0;
let chain: Promise<void> = Promise.resolve();
/** resetWeekMemoSyncForTest 세대: 초기화 전에 시작한 쓰기가 새 상태를 건드리지 않게. */
let gen = 0;

const keyOf = (r: WeekReading) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;
const settle = (p: Promise<unknown>) => p.then(() => undefined, () => undefined);

function entryFor(key: string): Entry {
  let e = entries.get(key);
  if (!e) { e = { attempts: 0, done: false, inflight: null }; entries.set(key, e); }
  return e;
}

export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite | ((r: WeekReading) => Promise<boolean | WeekMemoWriteResult>), opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(String(r?.checkedAt ?? ""));
  if (!Number.isFinite(t) || t > Date.now() + FUTURE_MAX_MS || !Number.isFinite(Date.parse(String(r?.resetsAt ?? ""))) || !Number.isFinite(Number(r?.pct))) return "failed";
  const key = keyOf(r);

  // (가) 등록
  if (cur && t < cur.t) { await settle(chain); return "stale"; }
  if (!cur || t > cur.t) {
    cur = { t, key };
    entries = new Map(); // 이전 확인 시각의 대기 중 쓰기는 실행 직전 검사에서 'stale'로 빠진다(진행 중이면 끝까지 감)
  } else if (cur.key !== key) {
    // 같은 확인 시각에 다른 값: 나중에 등록된 값을 채택. 다른 값의 대기 중 예약은 실행 직전 검사에서 'stale'로 빠지고
    // (그 검사와 inflight 비우기가 같은 순간이라 빠지기로 정해진 예약에는 아무도 합류하지 못함), 그 값이 다시 채택되면 그대로 실행된다.
    cur = { t, key };
  }

  // (나) 쓸 필요 판단 — 부른 때의 상태로 정한다
  if (opts.skip === "newer") { await settle(chain); return "skipped"; }
  // same: 대기 중이거나 재조회 중인(아직 실제로 쓰지 않은) 다른 값·이전 확인 시각의 예약은 방금 등록한 이 값 때문에
  // 실행 직전·PATCH 직전 검사에서 반드시 취소되므로 메모를 바꾸지 못한다 → 생략 판단에 넣지 않는다.
  // 메모를 바꿀 수 있는 것은 이미 실제로 시작한 쓰기뿐이고, 그것은 lastIssued·lastOk(null = 진행 중)에 드러난다.
  // 같은 값의 예약이 진행 중이면 생략하지 않고 그 쓰기에 합류한다.
  if (opts.skip === "same" && !entries.get(key)?.inflight && (lastIssued === null || (lastOk === true && keyOf(lastIssued) === key))) {
    await settle(chain);
    return "skipped";
  }

  // (다) 같은 확인 시각·같은 값
  const entry = entryFor(key);
  if (entry.done) return "reused";
  if (entry.inflight) return entry.inflight.promise!;
  if (entry.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";

  // (라) 쓰기 실행
  entry.attempts++;
  const ticket: Ticket = { promise: null };
  const myGen = gen;
  const isCurrent = () => myGen === gen && cur !== null && cur.t === t && cur.key === key && entries.get(key) === entry;
  const run = async (): Promise<WeekMemoSyncOutcome> => {
    try {
      if (!isCurrent()) {
        // 실행 직전 취소: 시도 횟수에 세지 않는다. 쓰기 기록은 건드린 적 없다. inflight는 finally에서 같은 순간에 비운다.
        entry.attempts = Math.max(0, entry.attempts - 1);
        return "stale";
      }
      let begun = false;
      let refused = false;
      // 실제 쓰기 기록을 붙이기 직전 상태. 생략('skipped')·begin 거절이면 이 값으로 되돌린다(쓰기는 한 줄이라 그 사이 다른 쓰기가 기록을 바꾸지 않음).
      let snap: { lastIssued: WeekReading | null; lastOk: boolean | null; cleared: Entry[] } | null = null;
      const record = () => {
        snap = { lastIssued, lastOk, cleared: [] };
        lastIssued = r;
        lastOk = null;
        // 메모가 이 값으로 바뀌니 다른 값의 성공은 더는 유효하지 않음
        for (const [k, e] of entries) if (k !== key && e.done) { e.done = false; snap.cleared.push(e); }
      };
      const undo = () => {
        const s = snap;
        snap = null;
        if (!s || myGen !== gen) return;
        if (lastIssued === r) { lastIssued = s.lastIssued; lastOk = s.lastOk; }
        for (const e of s.cleared) e.done = true;
      };
      const begin = (): boolean => {
        if (refused) return false;
        if (begun) return true;
        if (!isCurrent()) {
          // 취소가 정해진 그 순간에 진행 중 목록에서 뺀다(쓰기 함수가 끝나기까지의 박자 사이에 같은 값이 와도 이 예약에 합류하지 않게).
          // 시도 횟수에 세지 않고, 임시로 붙인 기록이 있으면 되돌린다.
          refused = true;
          entry.attempts = Math.max(0, entry.attempts - 1);
          if (entry.inflight === ticket) entry.inflight = null;
          undo();
          return false;
        }
        begun = true;
        if (!snap) record();
        return true;
      };
      // gate 인자를 선언하지 않은 쓰기 함수(인자 개수로 판단 — ...args·기본값 함수는 여기로 옴)는 호출 자체가 실제 쓰기일 수 있으므로
      // 진행 중 기록을 임시로 붙여 둔다(그동안 same 생략 판단이 '진행 중'을 보게). 결과가 생략이거나 begin이 거절되면 되돌린다.
      const provisional = write.length < 2;
      if (provisional) record();
      let res: boolean | WeekMemoWriteResult;
      try { res = await (write as WeekMemoWrite)(r, { begin }); } catch { res = false; }
      if (refused) return "stale";
      if (res === "skipped") {
        // 더 새 허브 값 보존(실제 쓰기 없음): 인자 개수·begin 호출 여부와 무관하게 done·기록·시도 횟수를 그대로 둔다.
        entry.attempts = Math.max(0, entry.attempts - 1);
        undo();
        return "skipped";
      }
      const wrote = res === true || res === "written";
      if (wrote) {
        if (!snap) record(); // 계약 위반(begin 없이 씀)이어도 실제로 썼으면 기록
        if (myGen === gen) lastOk = true;
        entry.done = true;
        return "written";
      }
      // 실패: 실제 쓰기를 시작했을 수 있으면(begin 통과 또는 gate를 모르는 함수) 실패로 기록, 아니면(재조회 실패·토큰 없음) 기록 그대로
      if (snap && myGen === gen) lastOk = false;
      return "failed";
    } finally {
      if (myGen === gen) pending--;
      if (entry.inflight === ticket) entry.inflight = null;
    }
  };
  pending++;
  const p = chain.then(run, run);
  chain = p.then(() => undefined, () => undefined);
  ticket.promise = p;
  entry.inflight = ticket;
  return p;
}

/** 지금까지 시작·대기 중인 모든 메모 쓰기(기다리는 동안 새로 들어온 쓰기 포함)가 끝날 때까지 기다린다. reject 없음, 쓰기를 시작하지 않음. */
export async function awaitWeekMemoIdle(): Promise<void> {
  for (;;) {
    const c = chain;
    await c;
    if (c === chain) return;
  }
}

/** 지금 이 순간 대기·진행 중인 메모 쓰기가 있는가(동기). await 없이 바로 이어서 일해야 '확인~다음 일' 사이에 새 쓰기가 끼지 못한다. */
export function weekMemoBusy(): boolean {
  return pending > 0;
}

/** 테스트용 상태 보기(값별 시도 횟수 등). */
export function weekMemoSyncStateForTest(): { cur: { t: number; key: string } | null; entries: Record<string, { attempts: number; done: boolean; inflight: boolean }>; lastIssued: WeekReading | null; lastOk: boolean | null; pending: number } {
  const out: Record<string, { attempts: number; done: boolean; inflight: boolean }> = {};
  for (const [k, e] of entries) out[k] = { attempts: e.attempts, done: e.done, inflight: e.inflight !== null };
  return { cur: cur && { ...cur }, entries: out, lastIssued, lastOk, pending };
}

export function resetWeekMemoSyncForTest(): void {
  cur = null;
  entries = new Map();
  lastIssued = null;
  lastOk = null;
  pending = 0;
  chain = Promise.resolve();
  gen++;
}
