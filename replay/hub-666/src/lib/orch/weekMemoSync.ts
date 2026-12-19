// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(서버 프로세스마다 따로).
//   - 쓰기가 실패하면 다음 요청이 올 때 다시 쓴다(타이머 없음). 같은 checkedAt·같은 값은 첫 시도 포함 최대 WEEK_MEMO_MAX_ATTEMPTS번.
//     같은 checkedAt 안에서는 값(pct·resetsAt)마다 횟수를 따로 두고(번갈아 넣어도 상한을 넘지 않게), 더 새 checkedAt이 오면 모두 새로 센다.
//   - 구조: 쓰는 일꾼 하나(pump, running) + 다음에 쓸 값 한 칸(next). Promise를 손으로 잇지 않는다. 한 번에 하나만 실제로 쓴다 —
//     라벨 PATCH는 취소할 수 없으니 낡은 값이 늦게 끝나 새 값을 덮지 않게 실행 순서로 막는다. 더 새 값이 오면 한 칸의 낡은 예약은
//     쓰지 않고 'stale'로 끝난다.
//   - '지금도 가장 새로 등록된 값인가'를 실행 직전과, 쓰기 함수가 허브를 다시 읽은 뒤 PATCH 바로 앞(ctx.proceed, 사이에 await 없음)에서 다시 본다.
//   - '실제 쓰기'는 바깥 호출(PATCH·POST)을 보낸 순간부터다(ctx.onSend). 다시 읽고 안 쓴 것(skipped)·보내기 전 실패는
//     성공(written·reused)도 쓰기 기록(lastIssued·lastOk)도 아니다. 보존(skipped)·취소(stale)는 시도 횟수에서도 뺀다.
//   - 생략(skipped)은 성공이 아니다(done을 만들지 않음). skip="newer"(더 새 허브 메모)는 절대 덮어쓰지 않는다.
//     skip="same"은 이 프로세스가 쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다.
// 보장 범위: 이 프로세스 안의 순서·중복만 막는다. 엔진(Actions)이나 다른 서버 인스턴스의 쓰기와는 원자적이지 않다 —
//   쓰기 직전에 허브를 다시 읽어 더 새 값이면 보존하지만, 다시 읽은 뒤 PATCH가 닿기 전 짧은 틈에 엔진이 쓴 값은 덮을 수 있다.
import { weekMemo, type WeekReading } from "./weeklyLock";

/** 한 checkedAt·한 값에 대해 첫 시도를 포함한 총 쓰기 시도 상한. */
export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";

/**
 * 쓰기 함수가 돌려주는 값(안쪽 구분). true/false(예전 방식)도 받는다 — 그런 함수는 부른 순간 바깥 호출을 보낸 것으로 본다.
 *   written   : 실제로 씀
 *   skipped   : 다시 읽어 보니 더 새(또는 글자까지 같은) 허브 메모라 안 씀 — 성공도 쓰기 기록도 아님
 *   failed    : 실패(보내기 전 실패면 쓰기 기록 그대로)
 *   cancelled : PATCH 직전 ctx.proceed()가 false라 안 씀(그새 더 새 값이 등록됨)
 */
export type WeekMemoWriteResult = "written" | "skipped" | "failed" | "cancelled";
export interface WeekMemoWriteCtx {
  /** PATCH 바로 앞에서 부른다(사이에 await 없음): false면 그새 더 새 값이 등록된 것 → 쓰지 말고 "cancelled". */
  proceed?: () => boolean;
  /** 바깥 쓰기 호출(PATCH)을 보내기 바로 앞에서 부른다(이 순간부터 '실제 쓰기'). */
  onSend?: () => void;
  /** 첫 await 전에 부르면 '보내는 순간을 onSend로 알리겠다'는 뜻. 안 부르는 쓰기는 부른 순간 보낸 것으로 본다. */
  deferSend?: () => void;
  /**
   * 이 프로세스가 실제로 보내 허브에 남아 있을 수 있는 값들: 마지막으로 성공한 쓰기, 마지막으로 보낸 쓰기, 그리고 지금 확인 시각에
   * 보낸 모든 값(실패·응답 유실이어도 닿았을 수 있음). 같은 확인 시각의 허브 메모가 내 것인지 가리는 데 쓴다 — 뒤의 실패한 쓰기가
   * 앞에 보낸(성공했거나 응답이 유실된) 기록을 가리지 않게.
   */
  ownSent?: readonly WeekReading[];
}
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<boolean | WeekMemoWriteResult>;

type Job = {
  r: WeekReading;
  t: number;
  key: string;
  epoch: number;
  write: WeekMemoWrite;
  /** 취소가 정해짐(합류 대상 아님). */
  cancelled: boolean;
  /** 결과가 정해짐(running에서 아직 안 빠졌어도 합류 대상 아님). */
  finished: boolean;
  /** 시도 횟수를 이미 돌려줌(취소가 정해진 순간 한 번만 돌려준다). */
  gaveBack: boolean;
  promise: Promise<WeekMemoSyncOutcome>;
  resolve: (o: WeekMemoSyncOutcome) => void;
};
/** 이 프로세스가 실제로 보낸 마지막 쓰기(lastIssued)와 그 결과(ok = lastOk: 진행 중 null, 끝나면 성공 여부). */
type Issued = { r: WeekReading; t: number; key: string; ok: boolean | null };

let epoch = 0; // resetWeekMemoSyncForTest 이전 쓰기가 새 상태를 건드리지 않게
let cur: number | null = null; // 지금 다루는 가장 새 실시간 값의 checkedAt(ms)
let curVal: WeekReading | null = null; // cur 시각에서 가장 나중에 등록된 값(같은 시각 다른 값이면 나중 것을 채택)
let attempts = new Map<string, number>(); // cur 시각의 값별 시도 횟수
let lastIssued: Issued | null = null;
let lastWritten: WeekReading | null = null; // 마지막으로 성공한 실제 쓰기(뒤의 실패한 쓰기가 lastIssued를 바꿔도 남는다)
// cur 시각에 이 프로세스가 실제로 보낸 값 전부(성공·실패·응답 유실 상관없이 — 실패로 돌아와도 허브에 닿았을 수 있다).
// 마지막 성공·마지막 보낸 쓰기만 기억하면, 응답이 유실된 A 뒤에 B가 실패했을 때 허브의 A를 남의 기록으로 오인한다.
let sentAtCur = new Map<string, WeekReading>();
let running: Job | null = null; // 일꾼이 지금 실행 중인 쓰기
let next: Job | null = null; // 다음에 쓸 값 한 칸
let idleWaiters: (() => void)[] = [];

const valueKey = (r: WeekReading) => `${Number(r.pct)}|${Date.parse(r.resetsAt)}`;
const isCurrent = (j: Job) => j.epoch === epoch && !j.cancelled && cur === j.t && curVal !== null && valueKey(curVal) === j.key;

/**
 * m(읽어 둔 메모)이 이 프로세스가 실제로 보낸 값인가: 마지막으로 성공한 쓰기, 마지막으로 보낸 쓰기, 지금 확인 시각에 보낸 모든 값
 * (실패·응답 유실이어도 허브에 닿았을 수 있음) 중 pct·resetsAt·checkedAt(숫자)이 모두 같은 것이 있으면 true.
 * 상태를 바꾸지 않는다. GET의 사전 판단(liveMemoDecision)이 쓰기 직전 재조회(ctx.ownSent)와 같은 기록으로 같은 시각 충돌을 가리게.
 */
export function isOwnWeekMemo(m: WeekReading): boolean {
  if (!Number.isFinite(Date.parse(m.checkedAt))) return false;
  // 쓰기 직전 재조회(github.ts writeWeekMemo)와 같은 비교: 정규화한 메모 글자(pct 소수 한 자리 반올림·ISO 시각)가 같은가.
  const want = weekMemo(m);
  const sent = [lastWritten, lastIssued?.r ?? null, ...sentAtCur.values()];
  return sent.some((x) => !!x && weekMemo(x) === want);
}

/** 지금 실행 중인 쓰기와 한 칸에 대기 중인 쓰기가 모두 끝날 때까지(성공·실패 상관없이) 기다린다. reject 없음, 쓰기를 새로 시작하지 않음. */
export function awaitWeekMemoIdle(): Promise<void> {
  if (!running && !next) return Promise.resolve();
  return new Promise<void>((res) => { idleWaiters.push(res); });
}

/** 지금 실행 중이거나 한 칸에 대기 중인 쓰기가 있는가(동기). 기다린 뒤 다음 일 바로 앞에서 다시 확인하는 데 쓴다. */
export function weekMemoBusy(): boolean {
  return running !== null || next !== null;
}

function flushIdle(): void {
  const ws = idleWaiters;
  idleWaiters = [];
  for (const w of ws) w();
}

/** 실제로 쓰지 않고 끝난 쓰기(보존·취소)는 이 값의 시도 횟수에서 뺀다(그사이 더 새 시각이 왔으면 이미 새로 셌으니 건드리지 않음). */
function giveBackAttempt(j: Job): void {
  if (j.gaveBack) return;
  j.gaveBack = true;
  if (j.epoch !== epoch || cur !== j.t) return;
  const n = attempts.get(j.key) ?? 0;
  if (n > 0) attempts.set(j.key, n - 1);
}

/** 취소된 쓰기는 'stale' — 다른 낡은 호출처럼, 이미 시작·대기 중인 더 새 쓰기가 끝난 뒤에 알린다. */
function settleStale(j: Job): void {
  void awaitWeekMemoIdle().then(() => j.resolve("stale"));
}

function cancelSlot(): void {
  const j = next;
  if (!j) return;
  next = null;
  j.cancelled = true;
  giveBackAttempt(j);
  settleStale(j);
}

async function execute(j: Job): Promise<WeekMemoSyncOutcome> {
  if (!isCurrent(j)) { // 실행 직전 다시 확인: 그새 더 새 값이 등록됐으면 쓰지 않는다
    j.cancelled = true;
    giveBackAttempt(j);
    return "stale";
  }
  let mine: Issued | null = null;
  const prevIssued = lastIssued; // 보낸 줄 알았지만 결과가 skipped·cancelled(실제로 안 보냄)면 되돌릴 값
  let addedSent: Map<string, WeekReading> | null = null; // markSent가 sentAtCur에 새로 넣었으면 그 Map(되돌릴 때 씀)
  const markSent = () => {
    if (mine || j.epoch !== epoch) return;
    mine = { r: j.r, t: j.t, key: j.key, ok: null };
    lastIssued = mine; // 요청별 기록: 이 쓰기의 결과는 이 객체에만 적힌다(다른 쓰기의 결과로 남지 않게)
    if (cur === j.t && !sentAtCur.has(j.key)) { sentAtCur.set(j.key, j.r); addedSent = sentAtCur; }
  };
  let deferred = false;
  // proceed()가 false를 주는 순간 취소를 정하고 시도 횟수도 그때 한 번 돌려준다: 쓰기 함수가 끝나 running에서 빠지기 전
  // 한 박자에 같은 값이 다시 와도 이 작업에 합류하지 않고, 취소된 시도에 막히지 않고 새로 예약하게.
  const proceed = () => { const ok = isCurrent(j); if (!ok) { j.cancelled = true; giveBackAttempt(j); } return ok; };
  // 쓰기는 한 번에 하나라 이 시점의 기록이 이 쓰기가 다시 읽을 때도 그대로 맞다.
  const ownSent = [lastWritten, lastIssued?.r ?? null, ...sentAtCur.values()].filter((x): x is WeekReading => !!x);
  const ctx: WeekMemoWriteCtx = { proceed, onSend: markSent, deferSend: () => { deferred = true; }, ownSent };
  let res: boolean | WeekMemoWriteResult;
  try {
    const p = j.write(j.r, ctx); // 첫 await 전까지는 동기로 돈다: deferSend를 부르지 않은 쓰기는 지금 보낸 것으로 본다
    if (!deferred) markSent();
    res = await p;
  } catch { res = false; }
  // 결과가 정해진 이 순간 끝남을 표시한다: 일꾼이 running을 비우기 전 한 박자에 같은 값이 와도 끝난 작업에 붙어
  // 이미 정해진 결과(예: failed)를 받지 않고 규칙(reused·횟수 안에서 다시 쓰기)대로 가게.
  j.finished = true;
  if (res === true || res === "written") markSent();
  const settle = (ok: boolean) => { if (mine) (mine as Issued).ok = ok; };
  if (res === true || res === "written") {
    settle(true);
    if (j.epoch === epoch) lastWritten = j.r;
    return "written";
  }
  if (res === "skipped" || res === "cancelled") {
    // 실제로 보내지 않았다: deferSend를 안 부른 쓰기가 부른 순간 남긴 기록은 지운다(쓰기는 한 번에 하나라 앞 기록이 그대로 맞다).
    if (mine && lastIssued === mine) lastIssued = prevIssued;
    if (addedSent) (addedSent as Map<string, WeekReading>).delete(j.key);
    giveBackAttempt(j);
    if (res === "cancelled") { j.cancelled = true; return "stale"; }
    return "skipped";
  }
  settle(false); // false·"failed"·알 수 없는 값 — 성공으로 치지 않는다
  return "failed";
}

/** 쓰는 일꾼: 한 칸(next)에 값이 있는 동안 하나씩 꺼내 실행한다. 이미 돌고 있으면 아무것도 하지 않는다(그 일꾼이 한 칸을 꺼낸다). */
async function pump(): Promise<void> {
  if (running) return;
  const myEpoch = epoch;
  while (next && epoch === myEpoch) {
    const j = next;
    next = null;
    running = j;
    const outcome = await execute(j);
    if (epoch !== myEpoch) { j.resolve(outcome); return; }
    running = null;
    if (outcome === "stale") settleStale(j);
    else j.resolve(outcome);
  }
  if (epoch === myEpoch && !running && !next) flushIdle();
}

/**
 * r = 호출자가 본 유효한 실시간 값. opts.skip: 없음 = 써야 함, "same" = 읽어 둔 메모가 r과 pct·resetsAt이 같음,
 * "newer" = 읽어 둔 메모가 r보다 확인 시각이 같거나 새롭고 값이 다르거나 더 새 시각. 쓸 필요와 상관없이 모든 유효한 값의
 * checkedAt을 최신으로 등록한다. checkedAt 비교는 Date.parse 숫자로.
 */
export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  // (가) 낡은 값(또는 시각을 알 수 없는 값)은 쓰지 않되, 이미 시작·대기 중인 더 새 쓰기가 끝날 때까지 기다린다.
  if (!Number.isFinite(t) || (cur !== null && t < cur)) {
    await awaitWeekMemoIdle();
    return "stale";
  }
  if (cur === null || t > cur) {
    cur = t;
    attempts = new Map();
    sentAtCur = new Map(); // 앞 시각에 보낸 값은 더 옛 시각이라 같은 시각 판단에 쓰이지 않는다
  }
  curVal = r; // 같은 시각 다른 값이면 나중에 등록된 값을 채택
  if (next && !isCurrent(next)) cancelSlot(); // 한 칸의 낡은 예약은 쓰지 않는다(실행 중 쓰기는 PATCH 직전 proceed로 멈춤)
  // (나) 쓸 필요 판단
  if (opts.skip === "newer") { // 더 새 허브 메모는 lastIssued·lastOk와 상관없이 절대 덮어쓰지 않는다
    await awaitWeekMemoIdle();
    return "skipped";
  }
  const key = valueKey(r);
  // 같은 값의 앞 작업이 예약·다시 읽기·쓰기 중이면(취소·끝남이 정해진 것 말고) 붙어서 그 결과를 같이 받는다(skip="same"이어도).
  const active = [running, next].find((j) => j && j.epoch === epoch && !j.cancelled && !j.finished && j.t === t && j.key === key);
  if (active) return active.promise;
  // 건너뛸지는 부른 때의 상태로 정한다: 진행 중(lastOk=null)·실패(false)한 쓰기나 다른 값의 쓰기는 성공으로 치지 않는다.
  if (opts.skip === "same" && (!lastIssued || (lastIssued.ok === true && lastIssued.key === key))) {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  // (다) 같은 checkedAt·같은 값이 이미 성공(그 뒤 다른 실제 쓰기 없음) → 다시 쓰지 않음
  if (lastIssued && lastIssued.ok === true && lastIssued.t === t && lastIssued.key === key) return "reused";
  const n = attempts.get(key) ?? 0;
  if (n >= WEEK_MEMO_MAX_ATTEMPTS) return "failed"; // 무제한 재시도 금지(다음 더 새 checkedAt에서 다시 3번)
  // (라) 한 칸에 넣고 일꾼을 깨운다
  attempts.set(key, n + 1);
  let resolve!: (o: WeekMemoSyncOutcome) => void;
  const promise = new Promise<WeekMemoSyncOutcome>((res) => { resolve = res; });
  const job: Job = { r, t, key, epoch, write, cancelled: false, finished: false, gaveBack: false, promise, resolve };
  cancelSlot(); // 남아 있다면 다른 값(같은 값이면 위에서 붙었다)
  next = job;
  void pump();
  return promise;
}

/** 테스트용: 모든 상태(lastIssued·lastOk 포함)·일꾼·한 칸 초기화. 대기 중이던 예약은 'stale'로, 기다리던 쪽은 풀어 준다. */
export function resetWeekMemoSyncForTest(): void {
  epoch++;
  cur = null;
  curVal = null;
  attempts = new Map();
  lastIssued = null;
  lastWritten = null;
  sentAtCur = new Map();
  running = null;
  const j = next;
  next = null;
  if (j) { j.cancelled = true; j.resolve("stale"); }
  flushIdle();
}
