// 2.104.6 상황판이 본 Claude 실시간 주간 사용량을 허브 메모(orch:claude-week)에 확실히 남긴다(서버 프로세스마다 따로).
//   - 쓰기가 실패하면 다음 요청이 올 때 다시 쓴다. 같은 checkedAt 안에서 값(pct·resetsAt)마다 첫 시도 포함 최대
//     WEEK_MEMO_MAX_ATTEMPTS번(타이머 없음). 더 새 checkedAt 이 오면 모든 값의 횟수·성공 표시를 새로 시작한다.
//   - 이 프로세스의 모든 쓰기는 한 줄(chain)로 순서대로 실행한다 — 라벨 PATCH 는 취소할 수 없으니 낡은 값이 늦게 끝나
//     새 값을 덮지 않게. 실행 직전·허브 재조회 뒤 PATCH 직전(isCurrent)에 '지금 채택된 값'인지 다시 본다.
//   - 채택된 값 = 가장 새 checkedAt 중 가장 나중에 등록된 값. 같은 checkedAt 의 다른 값은 진행 중 쓰기에 합류하지 않고,
//     성공으로 재사용하지도 않는다(reused 는 이 프로세스의 마지막 실제 쓰기가 바로 이 값으로 성공했고, 그 뒤 다른 값의
//     쓰기가 시작되지 않았을 때만 — 다른 값이 진행·실패·성공했으면 그 뒤에 다시 맞춘다).
//   - 허브 재조회에서 같은 시각·다른 값이 보여도 이 프로세스가 쓴 값이면(isOwn) 외부 메모가 아니므로 바꾼다.
//   - 생략(skipped)은 성공(done)이 아니다. skip="newer"(더 새 허브 메모)는 절대 덮어쓰지 않는다.
//     skip="same" 은 이 프로세스가 실제로 쓴 적이 없거나 마지막 실제 쓰기가 같은 값으로 성공했을 때만 생략한다
//     (진행 중·대기 중 쓰기가 있으면 줄에서 차례가 왔을 때 그 시점의 실제 결과로 다시 판단).
//   - write 결과 "skipped"(writeWeekMemo 가 쓰기 직전 허브를 다시 읽어 더 새 값을 보존)는 done·시도 횟수·실제 쓰기 기록을 바꾸지 않는다.
//   - 실제 쓰기 기록(own·lastDone)과 다른 값의 done 은 write 가 ctx.onSend()(PATCH 직전)를 부른 뒤에만 바꾼다. 전송 전 실패
//     (토큰 없음·재조회 실패·시간 초과·확인 불능)는 시도 횟수만 센다. 전송 뒤 실패는 반영됐을 수 있어 자기 쓰기로 남긴다.
// 보장 범위: 같은 프로세스 안의 쓰기 순서만 보장한다. 엔진(GitHub Actions)이나 다른 서버 인스턴스의 쓰기와는 원자적이지 않다 —
// 재조회와 PATCH 사이(수백 ms)에 엔진이 쓴 값은 덮을 수 있고, 다음 엔진 순찰·다음 GET 이 다시 맞춘다.
import type { WeekReading } from "./weeklyLock";

export const WEEK_MEMO_MAX_ATTEMPTS = 3;

export type WeekMemoSyncOutcome = "written" | "reused" | "failed" | "stale" | "skipped";
/** write 함수의 결과: true/"written" = 실제로 씀, "skipped" = 쓰기 직전 확인으로 쓰지 않음, false/"failed"/throw = 실패. */
export type WeekMemoWriteResult = "written" | "skipped" | "failed";
/**
 * write 에 넘기는 확인 함수. isCurrent = r 이 아직 채택된 값인가(PATCH 직전 검사).
 * isOwn = 허브에서 읽은 메모가 이 프로세스가 지금 확인 시각에서 실제로 쓰기 시작한 값인가(같은 시각·다른 값이라도 자기 값이면
 * 외부 메모가 아니니 나중에 등록된 값으로 바꿔도 된다).
 */
export type WeekMemoWriteCtx = {
  isCurrent: () => boolean;
  isOwn: (hub: WeekReading) => boolean;
  /** 실제 쓰기 요청(PATCH)을 보내기 직전에 부른다. 이때부터만 '자기 쓰기'로 기록하고 다른 값의 성공 표시를 지운다. */
  onSend: () => void;
};
export type WeekMemoWrite = (r: WeekReading, ctx: WeekMemoWriteCtx) => Promise<boolean | WeekMemoWriteResult>;

type Job = { skipSame: boolean };
type ValueState = { attempts: number; done: boolean; inflight: Promise<WeekMemoSyncOutcome> | null; job: Job | null };
/** 실제로 시작한 쓰기 하나: ok 는 진행 중이면 null, 끝나면 성공 여부. */
type Actual = { r: WeekReading; ok: boolean | null };

let epoch = 0; // resetWeekMemoSyncForTest 이전 쓰기가 새 상태를 건드리지 않게
let cur: number | null = null; // 지금 다루는 가장 새 실시간 값의 checkedAt(ms)
let curKey: string | null = null; // cur 에서 가장 나중에 등록된 값(채택된 값)
let values = new Map<string, ValueState>(); // cur 안의 값별 상태
let pending = 0; // 줄에서 기다리는(아직 시작 전) 쓰기 수
let running: Actual | null = null; // 지금 실행 중인 쓰기
let lastDone: Actual | null = null; // 마지막으로 끝난 실제 쓰기(written 또는 failed — failed 도 반영됐을 수 있음)
let own = new Set<string>(); // cur 에서 이 프로세스가 실제로 쓰기 요청을 보낸 값들(보낸 뒤 실패한 쓰기도 반영됐을 수 있어 포함)
let chain: Promise<unknown> = Promise.resolve(); // 모든 쓰기를 한 줄로(실패해도 끊기지 않음)

const keyOf = (r: WeekReading) => `${r.pct}@${new Date(Date.parse(r.resetsAt)).toISOString()}`;
const sameValue = (a: WeekReading, b: WeekReading) => keyOf(a) === keyOf(b);
const sameReading = (a: WeekReading, b: WeekReading) => sameValue(a, b) && Date.parse(a.checkedAt) === Date.parse(b.checkedAt);
const readingKey = (r: WeekReading) => `${keyOf(r)}#${Date.parse(r.checkedAt)}`;

/**
 * 이 메모(허브에서 읽은 값)가 이 프로세스가 지금 다루는 확인 시각에서 실제로 쓰기 시작한 값인가. 엔진·다른 서버가 쓴
 * 같은 시각·다른 값(외부)과 구분해, 자기 앞 값만 나중에 등록된 값으로 바꾸게 한다. 확인 시각이 다르면 false.
 */
export function isOwnWeekMemo(r: WeekReading): boolean {
  const t = Date.parse(r.checkedAt);
  return cur !== null && t === cur && Number.isFinite(Date.parse(r.resetsAt)) && own.has(readingKey(r));
}
/** skip="same" 을 믿어도 되는가: 이 프로세스의 실제 쓰기가 없거나, 마지막 실제 쓰기가 같은 값으로 성공. */
const sameIsSafe = (r: WeekReading) => !lastDone || (lastDone.ok === true && sameValue(lastDone.r, r));

/** 지금 chain(이미 시작·대기 중인 모든 메모 쓰기)이 성공이든 실패든 끝날 때까지 기다린다. reject 없음, 새 쓰기를 시작하지 않음. */
export async function awaitWeekMemoIdle(): Promise<void> {
  // 기다리는 사이 줄에 새 쓰기가 들어오면(chain 이 바뀜) 그것까지 끝날 때까지 되풀이한다.
  for (let c = chain; ; c = chain) {
    await c.then(() => undefined, () => undefined);
    if (c === chain) return;
  }
}

export async function syncWeekMemo(r: WeekReading, write: WeekMemoWrite, opts: { skip?: "same" | "newer" } = {}): Promise<WeekMemoSyncOutcome> {
  const t = Date.parse(r.checkedAt);
  if (!Number.isFinite(t) || !Number.isFinite(Date.parse(r.resetsAt))) return "failed"; // 호출자가 보장하지만, 모르면 실패 쪽
  // (가) 최신 확인 시각 등록. 낡은 값은 쓰지 않되, 이미 시작·대기 중인 더 새 값의 쓰기가 끝날 때까지 기다린다.
  if (cur !== null && t < cur) {
    await awaitWeekMemoIdle();
    return "stale";
  }
  if (cur === null || t > cur) {
    cur = t;
    values = new Map(); // 이전 값들의 쓰기는 chain 에 남아 차례가 오면 stale 로 끝난다
    own = new Set();
  }
  const key = keyOf(r);
  curKey = key; // 같은 checkedAt 이면 나중에 등록된 값을 채택
  let st = values.get(key);
  if (!st) values.set(key, (st = { attempts: 0, done: false, inflight: null, job: null }));
  const state = st;

  // (나) 쓸 필요 판단 — 생략은 done 을 건드리지 않는다.
  if (opts.skip === "newer") {
    await awaitWeekMemoIdle();
    return "skipped";
  }
  if (opts.skip === "same" && !running && pending === 0 && sameIsSafe(r)) {
    await awaitWeekMemoIdle();
    return "skipped";
  }

  // (다) 같은 checkedAt·같은 값의 쓰기 규칙
  // 다른 값의 쓰기가 진행 중이면(재조회 중이든 전송 중이든) 그 결과가 정해질 때까지 재사용하지 않고 그 뒤에 다시 맞춘다.
  if (state.done && lastDone?.ok === true && sameReading(lastDone.r, r) && !(running && !sameValue(running.r, r))) return "reused";
  if (state.inflight) {
    if (opts.skip !== "same" && state.job) state.job.skipSame = false; // 꼭 써야 하는 요청이 합류하면 나중 생략 판단을 끈다
    return state.inflight;
  }
  if (state.attempts >= WEEK_MEMO_MAX_ATTEMPTS) return "failed";

  // (라) 쓰기 실행(한 줄로)
  state.attempts++;
  const job: Job = { skipSame: opts.skip === "same" };
  state.job = job;
  pending++;
  const myEpoch = epoch;
  const adopted = () => myEpoch === epoch && cur === t && curKey === key;
  const release = () => {
    if (state.inflight === run) state.inflight = null;
    if (state.job === job) state.job = null;
  };
  /** 실제 쓰기 없이 끝남: 이 값의 횟수에 세지 않는다(cur 가 바뀌었으면 state 는 이미 버려진 객체라 무해). */
  const undo = () => {
    if (state.attempts > 0) state.attempts--;
    release();
  };
  const run: Promise<WeekMemoSyncOutcome> = chain.then(async (): Promise<WeekMemoSyncOutcome> => {
    if (myEpoch !== epoch) return "stale";
    pending--;
    if (!adopted()) { undo(); return "stale"; }
    // 기다리는 동안 앞 쓰기가 끝났으니 그 시점의 실제 결과로 skip="same" 을 다시 판단한다.
    if (job.skipSame && sameIsSafe(r)) { undo(); return "skipped"; }
    // 단계: 예약(pending) → 시작(running, 다른 값의 성공 재사용만 막음) → 재조회 → 실제 전송(onSend) → 결과 확정.
    // 실제 쓰기 기록(own·lastDone)과 다른 값의 성공 표시(done)는 '실제 전송'부터만 바꾼다 — 전송 전에 끝난 쓰기
    // (토큰 없음·재조회 실패·시간 초과·확인 불능·재조회 보존·PATCH 직전 취소)는 허브를 바꾸지 않았으니 기록을 건드리지 않는다.
    const me: Actual = { r, ok: null };
    running = me;
    let sent = false;
    const onSend = () => {
      if (sent || myEpoch !== epoch) return;
      sent = true;
      if (cur !== t) return; // 더 새 확인 시각이 이미 등록됨: 새 상태는 건드리지 않음
      // 이 전송이 허브를 바꾸니, 같은 확인 시각의 다른 값들이 앞서 받은 성공(done)은 더는 '메모 = 그 값'을 뜻하지 않는다.
      for (const [k, v] of values) if (k !== key) v.done = false;
      own.add(readingKey(r)); // 실패(시간 초과 등)해도 허브에 반영됐을 수 있으니 전송할 때 기록
    };
    let res: WeekMemoWriteResult;
    try {
      const v = await write(r, {
        isCurrent: adopted,
        isOwn: (hub) => myEpoch === epoch && isOwnWeekMemo(hub),
        onSend,
      });
      res = v === true || v === "written" ? "written" : v === "skipped" ? "skipped" : "failed";
    } catch {
      res = "failed";
    }
    if (myEpoch !== epoch) return res;
    running = null;
    if (res === "skipped" && sent) res = "failed"; // 보낸 뒤의 '생략'은 있을 수 없음 — 반영됐을 수 있으니 실패로
    if (res === "skipped") {
      // 허브를 건드리지 않음: 실제 쓰기 기록(own·lastDone)·done·횟수 그대로.
      const still = adopted();
      undo();
      return still ? "skipped" : "stale";
    }
    if (res === "failed" && !sent) {
      // 전송 전 실패: 시도 횟수만 반영(상한), 실제 쓰기 기록·다른 값의 done 그대로.
      release();
      return "failed";
    }
    if (!sent) onSend(); // onSend 를 모르는 write 가 성공을 알림 = 보냈음
    me.ok = res === "written";
    lastDone = me;
    if (me.ok && cur === t) state.done = true;
    release();
    return res;
  });
  state.inflight = run;
  chain = run.catch(() => undefined);
  return run;
}

/** 테스트용: 지금 상태를 들여다본다(값 키 = "pct@resetsAt ISO"). */
export function weekMemoSyncStateForTest(): {
  cur: string | null;
  curKey: string | null;
  values: Record<string, { attempts: number; done: boolean }>;
  last: { pct: number; checkedAt: string; ok: boolean | null } | null;
} {
  return {
    cur: cur === null ? null : new Date(cur).toISOString(),
    curKey,
    values: Object.fromEntries([...values].map(([k, v]) => [k, { attempts: v.attempts, done: v.done }])),
    last: lastDone ? { pct: lastDone.r.pct, checkedAt: lastDone.r.checkedAt, ok: lastDone.ok } : null,
  };
}

export function resetWeekMemoSyncForTest(): void {
  epoch++;
  cur = null;
  curKey = null;
  values = new Map();
  pending = 0;
  running = null;
  lastDone = null;
  own = new Set();
  chain = Promise.resolve();
}
