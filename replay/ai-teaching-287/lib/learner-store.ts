// 내 설정·진도·퀴즈 저장 계층(브라우저 전용 코드, 서버 전용 파일을 import하지 않아요).
// - 브라우저 저장(createBrowserStore): 로그인 전. localStorage 키는 'ait:'로 시작하고, 모든 접근을 try/catch로 감싸서
//   저장이 막혀도 화면은 그대로 동작해요(값을 못 읽으면 빈 값).
// - 서버 저장(createServerStore): 로그인 뒤. /api/me/* 를 불러요. profile GET으로 받은 loginId·sessionTicket을
//   메모리에 두고 모든 쓰기에 붙여요. 쓰기가 401이나 409 account_mismatch면 그 쓰기와 대기 중 쓰기를 버리고 다시 읽어요.
// - mergeOnLogin(local, server): 순수 병합 함수(규칙은 아래 주석).
// - 이관(beginImport → runImport): 로그인·가입·복구 응답을 받은 자리에서 스냅샷을 동기적으로 만들고, 묶음을 차례로 보내요.
//   방문 기록(Visits)은 옮기지 않아요(방문 판정은 그 방문이 쓴 저장소 안에서만 써요).

import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_PROGRESS,
  IMPORT_MAX_QUIZ,
  VISITS_PER_LESSON,
  earlierTime,
  isIsoTime,
  laterTime,
  type LearnerProfile,
  type Progress,
  type ProgressEntry,
  type ProgressItem,
  type QuizResult,
} from './learner-validate.ts';

export type { LearnerProfile, Progress, ProgressEntry, ProgressItem, QuizResult };
export { IMPORT_MAX_BYTES, IMPORT_MAX_PROGRESS, IMPORT_MAX_QUIZ, VISITS_PER_LESSON };

/** lessonId → (visitId → 그 방문 전 seenAt). 레슨당 최근 20개까지(넣은 순서). */
export type Visits = Record<string, Record<string, string | null>>;

/** 브라우저·서버가 같은 모양으로 갖는 학습 기록 */
export type LearnerData = {
  profile: LearnerProfile | null;
  progress: Progress;
  startedAt: string | null;
  quiz: QuizResult[];
};

export const STORAGE_KEYS = Object.freeze({
  profile: 'ait:profile',
  progress: 'ait:progress',
  startedAt: 'ait:started-at',
  visits: 'ait:visits',
  quiz: 'ait:quiz',
  importPending: 'ait:import-pending',
  /** 실습 칸 AI 고르기 탭에서 마지막으로 고른 AI(이 브라우저에만, 계정에 옮기지 않아요) */
  practiceAi: 'ait:practice-ai',
});

export type KeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

// ---------- 작은 도우미 ----------

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const nowIso = () => new Date().toISOString();

/** 브라우저 localStorage(없거나 막혀 있으면 null). */
export function browserStorage(): KeyValueStorage | null {
  try {
    const s = (globalThis as { localStorage?: KeyValueStorage }).localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

function readJson(storage: KeyValueStorage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

function writeJson(storage: KeyValueStorage | null, key: string, value: unknown): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function removeKey(storage: KeyValueStorage | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // 지우지 못해도 화면은 계속 동작
  }
}

const timeOrNull = (x: unknown): string | null => (isIsoTime(x) ? x : null);

function cleanProgress(x: unknown): Progress {
  const out: Progress = {};
  if (!isObj(x)) return out;
  for (const [id, e] of Object.entries(x)) {
    if (!isObj(e)) continue;
    const seenAt = timeOrNull(e.seenAt);
    const doneAt = timeOrNull(e.doneAt);
    if (seenAt || doneAt) out[id] = { seenAt, doneAt };
  }
  return out;
}

function cleanProfile(x: unknown): LearnerProfile | null {
  if (!isObj(x) || typeof x.level !== 'string' || !Array.isArray(x.ais) || !isIsoTime(x.updatedAt)) return null;
  return x as unknown as LearnerProfile;
}

function cleanQuiz(x: unknown): QuizResult[] {
  if (!Array.isArray(x)) return [];
  return x.filter(
    (q): q is QuizResult =>
      isObj(q) &&
      typeof q.clientId === 'string' &&
      typeof q.lessonId === 'string' &&
      typeof q.level === 'string' &&
      typeof q.correct === 'number' &&
      typeof q.total === 'number' &&
      isIsoTime(q.at),
  );
}

function cleanVisits(x: unknown): Visits {
  const out: Visits = {};
  if (!isObj(x)) return out;
  for (const [id, v] of Object.entries(x)) {
    if (!isObj(v)) continue;
    const m: Record<string, string | null> = {};
    for (const [visitId, prev] of Object.entries(v)) m[visitId] = timeOrNull(prev);
    out[id] = m;
  }
  return out;
}

/** UUID v4(crypto.randomUUID가 없으면 getRandomValues로). */
export function newUuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---------- 병합 ----------

const sameProgress = (a: ProgressEntry | undefined, b: ProgressEntry) =>
  !!a && a.seenAt === b.seenAt && a.doneAt === b.doneAt;
const sameQuiz = (a: QuizResult, b: QuizResult) =>
  a.clientId === b.clientId &&
  a.lessonId === b.lessonId &&
  a.level === b.level &&
  a.correct === b.correct &&
  a.total === b.total &&
  a.at === b.at;
const sameProfile = (a: LearnerProfile | null, b: LearnerProfile | null | undefined) =>
  !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/**
 * 로그인할 때 브라우저 기록(local)과 계정 기록(server)을 합쳐요(순수 함수).
 * - 프로필: updatedAt이 더 늦은 쪽, 같으면 서버.
 * - 진도: 레슨 합집합. seenAt은 더 늦은 값, doneAt은 먼저 끝낸 값(한쪽만 있으면 그 값 — 끝냄은 되돌리지 않음).
 * - startedAt: 더 이른 값(한쪽만 있으면 그 값).
 * - 퀴즈: clientId 기준 합집합(같은 clientId는 서버 값).
 */
export function mergeOnLogin(local: LearnerData, server: LearnerData): LearnerData {
  let profile: LearnerProfile | null;
  if (local.profile && server.profile) {
    profile = Date.parse(local.profile.updatedAt) > Date.parse(server.profile.updatedAt) ? local.profile : server.profile;
  } else profile = server.profile ?? local.profile ?? null;

  const progress: Progress = {};
  for (const id of new Set([...Object.keys(server.progress), ...Object.keys(local.progress)])) {
    const s = server.progress[id];
    const l = local.progress[id];
    progress[id] = {
      seenAt: laterTime(s?.seenAt, l?.seenAt),
      doneAt: earlierTime(s?.doneAt, l?.doneAt),
    };
  }

  const ids = new Set(server.quiz.map((q) => q.clientId));
  const quiz = [...server.quiz, ...local.quiz.filter((q) => !ids.has(q.clientId))];

  return { profile, progress, startedAt: earlierTime(server.startedAt, local.startedAt), quiz };
}

// ---------- 브라우저 저장 ----------

export type SeenOutcome = { previousSeenAt: string | null };

export function createBrowserStore(storage: KeyValueStorage | null = browserStorage()) {
  const readProgress = () => cleanProgress(readJson(storage, STORAGE_KEYS.progress));
  const readVisits = () => cleanVisits(readJson(storage, STORAGE_KEYS.visits));
  const readStartedAt = () => timeOrNull(readJson(storage, STORAGE_KEYS.startedAt));
  const readProfile = () => cleanProfile(readJson(storage, STORAGE_KEYS.profile));
  const readQuiz = () => cleanQuiz(readJson(storage, STORAGE_KEYS.quiz));
  const ensureStarted = (at: string) => {
    if (!readStartedAt()) writeJson(storage, STORAGE_KEYS.startedAt, at);
  };

  return {
    readProfile,
    readProgress,
    readVisits,
    readStartedAt,
    readQuiz,
    read(): LearnerData {
      return { profile: readProfile(), progress: readProgress(), startedAt: readStartedAt(), quiz: readQuiz() };
    },
    writeProfile(profile: LearnerProfile): boolean {
      return writeJson(storage, STORAGE_KEYS.profile, profile);
    },
    /**
     * 레슨을 봤어요. 이 방문(visitId)이 이미 있으면 그 첫 값을 그대로 돌려주고 seenAt만 늦은 값으로 바꿔요.
     * 없으면 쓰기 전 seenAt을 이 방문의 값으로 남기고(레슨당 최근 20개) seenAt을 바꾼 뒤 그 값을 돌려줘요.
     * startedAt이 없으면 이 시각으로 한 번 정해요.
     */
    markSeen(lessonId: string, visitId: string, at: string = nowIso()): SeenOutcome {
      const progress = readProgress();
      const visits = readVisits();
      const entry = progress[lessonId] ?? { seenAt: null, doneAt: null };
      const lv = visits[lessonId] ?? {};
      let previousSeenAt: string | null;
      if (Object.prototype.hasOwnProperty.call(lv, visitId)) {
        previousSeenAt = lv[visitId];
      } else {
        previousSeenAt = entry.seenAt;
        lv[visitId] = previousSeenAt;
        const keys = Object.keys(lv);
        for (const k of keys.slice(0, Math.max(0, keys.length - VISITS_PER_LESSON))) delete lv[k];
        visits[lessonId] = lv;
        writeJson(storage, STORAGE_KEYS.visits, visits);
      }
      progress[lessonId] = { seenAt: laterTime(entry.seenAt, at), doneAt: entry.doneAt };
      writeJson(storage, STORAGE_KEYS.progress, progress);
      ensureStarted(at);
      return { previousSeenAt };
    },
    /** 레슨을 끝냈어요. 먼저 끝낸 시각을 지켜요(되돌리지 않음). */
    markDone(lessonId: string, at: string = nowIso()): ProgressEntry {
      const progress = readProgress();
      const entry = progress[lessonId] ?? { seenAt: null, doneAt: null };
      progress[lessonId] = { seenAt: entry.seenAt, doneAt: earlierTime(entry.doneAt, at) };
      writeJson(storage, STORAGE_KEYS.progress, progress);
      return progress[lessonId];
    },
    /** 퀴즈 결과를 더해요(같은 clientId는 한 번만). */
    addQuiz(result: QuizResult): boolean {
      const quiz = readQuiz();
      if (quiz.some((q) => q.clientId === result.clientId)) return true;
      quiz.push(result);
      return writeJson(storage, STORAGE_KEYS.quiz, quiz);
    },
  };
}

export type BrowserStore = ReturnType<typeof createBrowserStore>;

/** 브라우저의 진도·퀴즈·startedAt·방문 기록·이관 대기(import-pending)를 지워요. 프로필은 남겨요. */
export function clearLearnerBrowserData(storage: KeyValueStorage | null = browserStorage()): void {
  for (const k of [STORAGE_KEYS.progress, STORAGE_KEYS.quiz, STORAGE_KEYS.startedAt, STORAGE_KEYS.visits, STORAGE_KEYS.importPending]) {
    removeKey(storage, k);
  }
}

// ---------- 서버 저장 ----------

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export type JsonResult = { status: number; body: Obj | null };

async function requestJson(fetchImpl: FetchLike, method: string, url: string, payload?: unknown): Promise<JsonResult> {
  const init: RequestInit = {
    method,
    headers: payload === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
  };
  if (payload !== undefined) init.body = JSON.stringify(payload);
  const res = await fetchImpl(url, init);
  let body: Obj | null = null;
  try {
    const parsed: unknown = await res.json();
    if (isObj(parsed)) body = parsed;
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

const defaultFetch: FetchLike = (url, init) => fetch(url, init);

export type ServerSession = {
  loginId: string;
  sessionTicket: string;
  progressEpoch: number;
  profile: LearnerProfile | null;
  startedAt: string | null;
};

export type WriteOutcome =
  | { ok: true; body: Obj }
  | { ok: false; reason: 'account' | 'epoch' | 'dropped' | 'network' | 'error'; status?: number };

export const ACCOUNT_MISMATCH = 'account_mismatch';
export const EPOCH_MISMATCH = 'epoch_mismatch';

/** profile GET 응답을 읽어요. 401·형식 오류면 null. */
function parseSession(r: JsonResult): ServerSession | null {
  const b = r.body;
  if (r.status !== 200 || !b || typeof b.loginId !== 'string' || typeof b.sessionTicket !== 'string') return null;
  return {
    loginId: b.loginId,
    sessionTicket: b.sessionTicket,
    progressEpoch: typeof b.progressEpoch === 'number' ? b.progressEpoch : 0,
    profile: cleanProfile(b.profile),
    startedAt: timeOrNull(b.startedAt),
  };
}

export function createServerStore(opts: { fetch?: FetchLike } = {}) {
  const fetchImpl = opts.fetch ?? defaultFetch;
  let session: ServerSession | null = null;
  let generation = 0;
  let chain: Promise<unknown> = Promise.resolve();
  // 마지막 profile GET의 결과: 상태 코드 또는 'network'(연결 실패). 401(로그인 전)과 일시 실패를 나눌 때 써요.
  let lastLoadStatus: number | 'network' | null = null;

  async function load(): Promise<ServerSession | null> {
    const prev = session;
    let next: ServerSession | null;
    try {
      const r = await requestJson(fetchImpl, 'GET', '/api/me/profile');
      lastLoadStatus = r.status;
      next = parseSession(r);
    } catch {
      lastLoadStatus = 'network';
      next = null;
    }
    // 세션(계정·ticket)이 바뀌면 그전에 줄 선 쓰기는 모두 무효예요(다른 계정으로 들어가지 않게).
    if (prev && (!next || next.loginId !== prev.loginId || next.sessionTicket !== prev.sessionTicket)) generation++;
    session = next;
    return session;
  }

  /**
   * 쓰기를 줄 세워 보내요. 줄 설 때의 세션(ticket·epoch)을 붙여 보내고, 그사이 세션이나 epoch가 바뀌었으면 버려요.
   * 계정이 바뀌면(401·account_mismatch) 이 쓰기와 대기 중 쓰기를 버리고 다시 읽어요.
   */
  function enqueue(method: string, url: string, build: (s: ServerSession) => Obj, usesEpoch: boolean): Promise<WriteOutcome> {
    const gen = generation;
    const origin = session ? { ...session } : null;
    const run = async (): Promise<WriteOutcome> => {
      if (gen !== generation || !origin || !session) return { ok: false, reason: 'dropped' };
      if (session.loginId !== origin.loginId || session.sessionTicket !== origin.sessionTicket) return { ok: false, reason: 'dropped' };
      // 초기화(epoch 변경) 전에 줄 선 진도·퀴즈 쓰기는 새 epoch로 바꿔 보내지 않고 버려요.
      if (usesEpoch && session.progressEpoch !== origin.progressEpoch) return { ok: false, reason: 'dropped' };
      let r: JsonResult;
      try {
        r = await requestJson(fetchImpl, method, url, { ...build(origin), ticket: origin.sessionTicket });
      } catch {
        return { ok: false, reason: 'network' };
      }
      if (r.status === 401 || (r.status === 409 && r.body?.error === ACCOUNT_MISMATCH)) {
        generation++;
        session = null;
        await load();
        return { ok: false, reason: 'account', status: r.status };
      }
      if (r.status === 409 && r.body?.error === EPOCH_MISMATCH) {
        if (session && typeof r.body.progressEpoch === 'number') session.progressEpoch = r.body.progressEpoch;
        return { ok: false, reason: 'epoch', status: 409 };
      }
      if (r.status !== 200 || !r.body) return { ok: false, reason: 'error', status: r.status };
      return { ok: true, body: r.body };
    };
    const p = chain.then(run, run);
    chain = p.catch(() => undefined);
    return p;
  }

  return {
    load,
    get session(): ServerSession | null {
      return session;
    },
    /** 마지막 profile GET 결과(상태 코드, 연결 실패면 'network', 아직 안 읽었으면 null) */
    get lastLoadStatus(): number | 'network' | null {
      return lastLoadStatus;
    },
    putProfile(profile: LearnerProfile) {
      return enqueue('PUT', '/api/me/profile', () => ({ profile }), false);
    },
    markSeen(lessonId: string, visitId: string) {
      return enqueue('POST', '/api/me/progress', (s) => ({ lessonId, seen: true, visitId, epoch: s.progressEpoch }), true);
    },
    markDone(lessonId: string) {
      return enqueue('POST', '/api/me/progress', (s) => ({ lessonId, done: true, epoch: s.progressEpoch }), true);
    },
    addQuiz(result: QuizResult) {
      return enqueue('POST', '/api/me/quiz', (s) => ({ ...result, epoch: s.progressEpoch }), true);
    },
    /**
     * 진도 처음부터 다시(POST /api/me/progress/reset). owner는 화면이 확인 전에 보여 준 계정(loginId·sessionTicket)이에요 —
     * 확인하는 순간 세션을 새로 읽어 티켓을 얻지 않아요(그사이 다른 탭에서 계정이 바뀌었으면 그 계정 진도를 지우게 되므로).
     * 먼저 세대를 올려 줄 서 있던 쓰기를 모두 버리고(보내지 않음), owner의 티켓을 붙여 보내요. 서버 쿠키가 다른 계정이면
     * 409 account_mismatch로 아무것도 지우지 않아요. 200이면 같은 세션의 메모리 epoch를 새 값으로 바꾸고 startedAt을 비워요.
     */
    resetProgress(owner: SessionOwner): Promise<WriteOutcome> {
      generation++;
      const run = async (): Promise<WriteOutcome> => {
        let r: JsonResult;
        try {
          r = await requestJson(fetchImpl, 'POST', '/api/me/progress/reset', { confirm: true, ticket: owner.sessionTicket });
        } catch {
          return { ok: false, reason: 'network' };
        }
        if (r.status === 401 || (r.status === 409 && r.body?.error === ACCOUNT_MISMATCH)) {
          generation++;
          session = null;
          await load();
          return { ok: false, reason: 'account', status: r.status };
        }
        if (r.status !== 200 || !r.body) return { ok: false, reason: 'error', status: r.status };
        if (session && session.loginId === owner.loginId && session.sessionTicket === owner.sessionTicket) {
          if (typeof r.body.progressEpoch === 'number') session.progressEpoch = r.body.progressEpoch;
          session.startedAt = null;
        } else if (session) {
          // 메모리 세션이 화면의 계정과 다르면 믿지 않고 다음 load()에서 다시 읽어요.
          generation++;
          session = null;
        }
        return { ok: true, body: r.body };
      };
      const p = chain.then(run, run);
      chain = p.catch(() => undefined);
      return p;
    },
  };
}

export type ServerStore = ReturnType<typeof createServerStore>;

/** 화면에 보이는 기록의 주인(profile GET의 loginId·sessionTicket). 계정 쓰기를 이 계정에 묶을 때 써요. */
export type SessionOwner = { loginId: string; sessionTicket: string };

/** GET /api/me/profile 한 번: 200 → 주인(loginId·sessionTicket)과 profile, 401 → logged-out, 그 밖(연결·5xx·형식) → error */
export async function readSessionOwner(
  fetchImpl: FetchLike = defaultFetch,
): Promise<{ kind: 'ok'; owner: SessionOwner; profile: LearnerProfile | null } | { kind: 'logged-out' } | { kind: 'error' }> {
  try {
    const r = await requestJson(fetchImpl, 'GET', '/api/me/profile');
    if (r.status === 401) return { kind: 'logged-out' };
    const s = parseSession(r);
    if (!s) return { kind: 'error' };
    return { kind: 'ok', owner: { loginId: s.loginId, sessionTicket: s.sessionTicket }, profile: s.profile };
  } catch {
    return { kind: 'error' };
  }
}

export const isSameOwner = (a: SessionOwner, b: SessionOwner): boolean =>
  a.loginId === b.loginId && a.sessionTicket === b.sessionTicket;

/** 내 정보 '내 AI 구성' 칸이 쓰는 상태: GET /api/me/profile 200 → ready(profile 또는 null), 401 → logged-out, 그 밖 → error */
export async function meProfileState(
  fetchImpl: FetchLike = defaultFetch,
): Promise<{ status: 'ready'; profile: LearnerProfile | null } | { status: 'error' } | { status: 'logged-out' }> {
  const r = await readSessionOwner(fetchImpl);
  if (r.kind === 'ok') return { status: 'ready', profile: r.profile };
  return { status: r.kind };
}

// ---------- 이관 ----------

export type PendingBatch = {
  batchId: string;
  profile?: LearnerProfile;
  startedAt?: string;
  progress: ProgressItem[];
  quiz: QuizResult[];
};

export type ImportPending = {
  owner: { loginId: string; ticket: string | null };
  /** 처음 받은 progressEpoch로 한 번 채우고 이후 재시도에서 바꾸지 않아요. */
  epoch: number | null;
  batches: PendingBatch[];
};

export type SplitOptions = { maxBytes?: number; maxProgress?: number; maxQuiz?: number; newId?: () => string };

const encoder = new TextEncoder();
const byteLength = (s: string) => encoder.encode(s).byteLength;
/** 크기 계산용 자리 표시(실제 ticket은 64자 hex, epoch는 int 최대 자리) */
const SIZE_PROBE = { ticket: 'f'.repeat(64), epoch: 2147483647 };

/** 보낼 본문의 바이트 수(ticket·epoch 자리를 넉넉히 넣어 셈) */
export function batchBodyBytes(batch: PendingBatch): number {
  return byteLength(JSON.stringify({ ...SIZE_PROBE, ...batch }));
}

/**
 * 브라우저 기록을 이관 묶음으로 나눠요. 각 묶음의 본문은 maxBytes(64 KiB) 안, 진도·퀴즈는 각 200개 안.
 * 프로필·startedAt은 첫 묶음에만 넣어요. 옮길 것이 없으면 빈 배열.
 */
export function splitIntoBatches(data: LearnerData, opts: SplitOptions = {}): PendingBatch[] {
  const maxBytes = opts.maxBytes ?? IMPORT_MAX_BYTES;
  const maxProgress = opts.maxProgress ?? IMPORT_MAX_PROGRESS;
  const maxQuiz = opts.maxQuiz ?? IMPORT_MAX_QUIZ;
  const newId = opts.newId ?? newUuid;

  const fresh = (first: boolean): PendingBatch => {
    const b: PendingBatch = { batchId: newId(), progress: [], quiz: [] };
    if (first && data.profile) b.profile = data.profile;
    if (first && data.startedAt) b.startedAt = data.startedAt;
    return b;
  };
  const hasContent = (b: PendingBatch) => !!b.profile || !!b.startedAt || b.progress.length > 0 || b.quiz.length > 0;

  const out: PendingBatch[] = [];
  let cur = fresh(true);
  let size = batchBodyBytes(cur);
  const add = (kind: 'progress' | 'quiz', item: ProgressItem | QuizResult) => {
    const list = cur[kind] as unknown[];
    const limit = kind === 'progress' ? maxProgress : maxQuiz;
    const extra = byteLength(JSON.stringify(item)) + (list.length > 0 ? 1 : 0);
    if (list.length < limit && size + extra <= maxBytes) {
      list.push(item);
      size += extra;
      return;
    }
    if (hasContent(cur)) out.push(cur);
    cur = fresh(false);
    size = batchBodyBytes(cur);
    const alone = byteLength(JSON.stringify(item));
    if (size + alone > maxBytes) return; // 항목 하나가 상한보다 크면 옮기지 않아요(정상 기록에서는 생기지 않음)
    (cur[kind] as unknown[]).push(item);
    size += alone;
  };
  for (const [lessonId, e] of Object.entries(data.progress)) add('progress', { lessonId, seenAt: e.seenAt, doneAt: e.doneAt });
  for (const q of data.quiz) add('quiz', q);
  if (hasContent(cur)) out.push(cur);
  return out;
}

function cleanPending(x: unknown): ImportPending | null {
  if (!isObj(x) || !isObj(x.owner) || typeof x.owner.loginId !== 'string' || !Array.isArray(x.batches)) return null;
  const ticket = typeof x.owner.ticket === 'string' ? x.owner.ticket : null;
  const epoch = typeof x.epoch === 'number' ? x.epoch : null;
  const batches = x.batches.filter(
    (b): b is PendingBatch => isObj(b) && typeof b.batchId === 'string' && Array.isArray(b.progress) && Array.isArray(b.quiz),
  );
  return { owner: { loginId: x.owner.loginId, ticket }, epoch, batches };
}

export function readImportPending(storage: KeyValueStorage | null = browserStorage()): ImportPending | null {
  return cleanPending(readJson(storage, STORAGE_KEYS.importPending));
}

/** 이미 대기 중인 묶음에 같은 값으로 들어 있는 항목은 빼요(새로 생긴 기록만 새 묶음으로). */
function withoutPending(data: LearnerData, pending: ImportPending | null): LearnerData {
  if (!pending) return data;
  const progress: Progress = { ...data.progress };
  let quiz = data.quiz;
  let profile = data.profile;
  let startedAt = data.startedAt;
  for (const b of pending.batches) {
    for (const p of b.progress) if (sameProgress(progress[p.lessonId], p)) delete progress[p.lessonId];
    quiz = quiz.filter((q) => !b.quiz.some((x) => sameQuiz(q, x)));
    if (sameProfile(profile, b.profile)) profile = null;
    if (startedAt && b.startedAt === startedAt) startedAt = null;
  }
  return { profile, progress, startedAt, quiz };
}

/**
 * 다른 계정 소유의 대기 스냅샷을 버려요: 스냅샷에 담긴(아직 안 옮긴) 프로필과 같은 브라우저 프로필도 지우고,
 * clearLearnerBrowserData()로 진도·퀴즈·startedAt·방문·import-pending을 지워요. 다른 계정의 기록을 이어받지 않게.
 */
export function discardForeignPending(storage: KeyValueStorage | null = browserStorage()): void {
  const pending = readImportPending(storage);
  const browserProfile = createBrowserStore(storage).readProfile();
  if (pending && browserProfile && pending.batches.some((b) => sameProfile(browserProfile, b.profile))) {
    removeKey(storage, STORAGE_KEYS.profile);
  }
  clearLearnerBrowserData(storage);
}

/**
 * 로그인·가입·복구 응답을 받은 그 자리에서(어떤 await보다 먼저) 부르는 동기 함수. 소유자 고정 순서:
 * ① 'ait:import-pending'이 있고 owner.loginId가 이 loginId와 다르면 discardForeignPending()으로 남은 미이관 기록과
 *    pending을 지우고 끝내요(다른 계정의 기록을 이어받지 않음, 새 계정으로 이관 요청도 보내지 않음).
 * ② 같은 소유자의 대기 스냅샷이 있으면 새로 생긴 기록만 새 묶음으로 더하고, 없으면 owner={loginId, ticket:null}로 새로 만들어요.
 * ticket·epoch는 runImport가 profile GET 뒤 채워요.
 */
export function beginImport(
  loginId: string,
  opts: { storage?: KeyValueStorage | null; newId?: () => string } = {},
): ImportPending | null {
  const storage = opts.storage === undefined ? browserStorage() : opts.storage;
  const existing = readImportPending(storage);
  if (existing && existing.owner.loginId !== loginId) {
    discardForeignPending(storage);
    return null;
  }
  const data = withoutPending(createBrowserStore(storage).read(), existing);
  const fresh = splitIntoBatches(data, { newId: opts.newId });
  const pending: ImportPending = existing ?? { owner: { loginId, ticket: null }, epoch: null, batches: [] };
  pending.batches = [...pending.batches, ...fresh];
  if (pending.batches.length === 0) {
    if (existing) removeKey(storage, STORAGE_KEYS.importPending);
    return null;
  }
  writeJson(storage, STORAGE_KEYS.importPending, pending);
  return pending;
}

/** 묶음에 든 값과 같은 브라우저 항목만 지워요(그사이 다른 탭이 바꾼 항목은 남겨요). */
function removeMatching(storage: KeyValueStorage | null, batch: PendingBatch, withProfile: boolean): void {
  const store = createBrowserStore(storage);
  if (withProfile && batch.profile && sameProfile(store.readProfile(), batch.profile)) removeKey(storage, STORAGE_KEYS.profile);
  if (batch.startedAt && store.readStartedAt() === batch.startedAt) removeKey(storage, STORAGE_KEYS.startedAt);
  if (batch.progress.length > 0) {
    const progress = store.readProgress();
    let changed = false;
    for (const p of batch.progress) {
      if (sameProgress(progress[p.lessonId], p)) {
        delete progress[p.lessonId];
        changed = true;
      }
    }
    if (changed) writeJson(storage, STORAGE_KEYS.progress, progress);
  }
  if (batch.quiz.length > 0) {
    const quiz = store.readQuiz();
    const left = quiz.filter((q) => !batch.quiz.some((x) => sameQuiz(q, x)));
    if (left.length !== quiz.length) writeJson(storage, STORAGE_KEYS.quiz, left);
  }
}

function dropBatch(storage: KeyValueStorage | null, batchId: string): void {
  const now = readImportPending(storage);
  if (!now) return;
  now.batches = now.batches.filter((b) => b.batchId !== batchId);
  if (now.batches.length === 0) removeKey(storage, STORAGE_KEYS.importPending);
  else writeJson(storage, STORAGE_KEYS.importPending, now);
}

export type ImportStatus =
  | 'done' // 옮길 것이 없거나 모두 옮김
  | 'logged-out' // 로그인 상태가 아님(그대로 남김)
  | 'owner-mismatch' // 스냅샷 소유자와 지금 로그인한 계정이 다름 → 남은 미이관 기록과 pending을 지움
  | 'owner-changed' // 보내는 사이 pending의 소유자(loginId·ticket)가 바뀜 → 아무것도 지우지 않고 멈춤
  | 'account-mismatch' // 409 account_mismatch(아무것도 지우지 않고 멈춤)
  | 'epoch-reset' // 409 epoch 불일치: 초기화 전 기록이라 대기 묶음과 그 진도·퀴즈 항목을 버림
  | 'retry-later'; // 실패·응답 유실: 지우지 않고 다음에 같은 batchId·같은 내용으로 다시

export type ImportDeps = { storage?: KeyValueStorage | null; fetch?: FetchLike; server?: ServerStore };

type Owner = ImportPending['owner'];
const sameOwner = (p: ImportPending | null, o: Owner) => !!p && p.owner.loginId === o.loginId && p.owner.ticket === o.ticket;

/**
 * 대기 중인 이관 묶음을 차례로 보내요(로그인 직후와 다음 페이지 로드의 재시도 모두).
 * profile GET의 loginId가 owner.loginId와 같으면 그 응답의 sessionTicket으로 owner.ticket만 갈아 끼우고
 * (epoch는 비어 있을 때만 채움, batchId·내용은 그대로) 보내요. loginId가 다르면 남은 미이관 기록과 pending을 지워요.
 * 지우기 직전에는 pending의 owner가 보낸 owner(loginId·ticket)와 아직 같은지 다시 봐요(다르면 아무것도 안 지움).
 * profile GET 응답을 받은 뒤에도 먼저 pending owner가 GET 전과 같은지 봐요(다르면 'owner-changed', 아무것도 안 지움).
 */
export async function runImport(deps: ImportDeps = {}): Promise<ImportStatus> {
  const storage = deps.storage === undefined ? browserStorage() : deps.storage;
  const fetchImpl = deps.fetch ?? defaultFetch;
  const first = readImportPending(storage);
  if (!first || first.batches.length === 0) {
    removeKey(storage, STORAGE_KEYS.importPending);
    return 'done';
  }
  const before: Owner = { ...first.owner };
  const server = deps.server ?? createServerStore({ fetch: fetchImpl });
  const s = await server.load();
  if (!s) return 'logged-out';

  // profile GET이 늦게 오는 사이 다른 탭(다른 계정)이 새 pending을 만들었으면, 이 응답으로 그 기록을 지우지 않아요.
  if (!sameOwner(readImportPending(storage), before)) return 'owner-changed';
  const pending = readImportPending(storage);
  if (!pending || pending.batches.length === 0) return 'done';
  if (s.loginId !== pending.owner.loginId) {
    discardForeignPending(storage);
    return 'owner-mismatch';
  }
  pending.owner.ticket = s.sessionTicket;
  if (pending.epoch === null) pending.epoch = s.progressEpoch;
  writeJson(storage, STORAGE_KEYS.importPending, pending);
  const owner: Owner = { ...pending.owner };
  const epoch = pending.epoch;

  for (const batch of pending.batches) {
    if (!sameOwner(readImportPending(storage), owner)) return 'owner-changed';
    let r: JsonResult;
    try {
      r = await requestJson(fetchImpl, 'POST', '/api/me/import', { ...batch, ticket: owner.ticket, epoch });
    } catch {
      return 'retry-later';
    }
    if (r.status === 409 && r.body?.error === ACCOUNT_MISMATCH) return 'account-mismatch';
    // 응답이 늦게 와도, 그사이 다른 계정이 pending을 새로 만들었으면 그 기록을 지우지 않아요.
    if (!sameOwner(readImportPending(storage), owner)) return 'owner-changed';
    if (r.status === 200) {
      removeMatching(storage, batch, true);
      dropBatch(storage, batch.batchId);
      continue;
    }
    if (r.status === 409 && r.body?.error === EPOCH_MISMATCH) {
      const left = readImportPending(storage);
      for (const b of left?.batches ?? []) removeMatching(storage, b, false);
      removeKey(storage, STORAGE_KEYS.importPending);
      return 'epoch-reset';
    }
    return 'retry-later';
  }
  return 'done';
}

/** 다음 페이지 로드에서 부르는 재시도: 대기 스냅샷이 없으면 아무 요청도 보내지 않아요. */
export function resumePendingImport(deps: ImportDeps = {}): Promise<ImportStatus> {
  const storage = deps.storage === undefined ? browserStorage() : deps.storage;
  if (!readImportPending(storage)) return Promise.resolve('done');
  return runImport({ ...deps, storage });
}

/** 이관을 정해진 시간까지만 기다려요. 이관 실패·지연은 로그인 실패가 아니라서 시간이 지나면 그대로 이동해요. */
export const IMPORT_WAIT_MS = 3000;

export function waitAtMost<T>(p: Promise<T>, ms: number = IMPORT_WAIT_MS): Promise<T | 'timeout'> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('timeout'), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve('timeout');
      },
    );
  });
}

/**
 * 로그인·가입·복구 응답({user:{loginId}})을 받은 자리에서 불러요.
 * 스냅샷(소유자 고정)은 이 함수 안에서 첫 await보다 먼저 저장되고, 그다음 이관을 시작해요.
 */
export function importAfterAuth(responseBody: unknown, deps: ImportDeps = {}): Promise<ImportStatus> {
  const user = isObj(responseBody) && isObj(responseBody.user) ? responseBody.user : null;
  const loginId = user && typeof user.loginId === 'string' ? user.loginId : null;
  if (!loginId) return Promise.resolve('logged-out');
  beginImport(loginId, { storage: deps.storage });
  return runImport(deps);
}
