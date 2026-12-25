// 내 설정·진도·퀴즈 값의 모양과 검사(순수 TypeScript, 파일 읽기·DB 없음).
// 브라우저 저장(lib/learner-store.ts)과 서버 API(app/api/me/**)가 같은 모양·같은 상한을 쓴다.
// 서버 검사: level은 수준 목록(LEVELS — lib/lesson-view가 쓰는 목록), ais는 validateProfile(content/providers.json),
// lessonId는 실제 레슨 ID, 0 ≤ correct ≤ total ≤ 그 레슨·수준의 퀴즈 수, 시각은 ISO.

import { LEVELS, type Level } from './curriculum.ts';
import { validateProfile, type ProfileEntry } from './providers.ts';

/** 이관(import) 본문 상한(바이트). 다른 /api/me 쓰기는 기본 8 KiB(lib/auth/http.ts MAX_BODY_BYTES). */
export const IMPORT_MAX_BYTES = 64 * 1024;
/** 이관 묶음 하나에 담는 진도·퀴즈 항목 수 상한 */
export const IMPORT_MAX_PROGRESS = 200;
export const IMPORT_MAX_QUIZ = 200;
/** 레슨마다 남기는 방문 기록 수 */
export const VISITS_PER_LESSON = 20;

export type LearnerProfile = { level: Level; ais: ProfileEntry[]; updatedAt: string };
export type ProgressEntry = { seenAt: string | null; doneAt: string | null };
/** lessonId → { seenAt, doneAt } */
export type Progress = Record<string, ProgressEntry>;
export type ProgressItem = { lessonId: string } & ProgressEntry;
export type QuizResult = {
  clientId: string;
  lessonId: string;
  level: Level;
  correct: number;
  total: number;
  at: string;
};

/** lessonId → 수준별 퀴즈 수 상한(지금 문제 수, 문제를 줄인 레슨은 예전 수 — lib/lesson-catalog.ts PAST_QUIZ_COUNTS) */
export type LessonCatalog = ReadonlyMap<string, Readonly<Record<Level, number>>>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export function isUuid(x: unknown): x is string {
  return typeof x === 'string' && UUID_RE.test(x);
}

export function isIsoTime(x: unknown): x is string {
  return typeof x === 'string' && ISO_RE.test(x) && Number.isFinite(Date.parse(x));
}

export function isLevel(x: unknown): x is Level {
  return typeof x === 'string' && (LEVELS as readonly string[]).includes(x);
}

/** ISO 시각을 정규화(toISOString)하고 미래 값은 now로 자른다. */
export function clampTime(iso: string, nowMs: number): string {
  const t = Date.parse(iso);
  return new Date(Math.min(t, nowMs)).toISOString();
}

/** 두 ISO 시각(null 가능) 중 늦은 값 */
export function laterTime(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/** 두 ISO 시각(null 가능) 중 이른 값 */
export function earlierTime(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(b) < Date.parse(a) ? b : a;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0;

export const LEARNER_MESSAGES = Object.freeze({
  badProfile: '내 AI 구성이나 수준 값이 맞지 않아요.',
  badLesson: '없는 레슨이에요.',
  badProgress: '진도 값이 맞지 않아요.',
  badQuiz: '퀴즈 결과 값이 맞지 않아요.',
  badVisit: '방문 값이 맞지 않아요.',
  badEpoch: '진도 세대 값이 맞지 않아요.',
  badBatch: '옮길 기록 묶음이 맞지 않아요.',
  tooManyItems: '한 번에 옮길 기록이 너무 많아요.',
  badReset: '진도를 지우려면 한 번 더 확인해 주세요.',
});

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** {level, ais, updatedAt}. updatedAt은 미래면 now로 자른다. */
export function checkLearnerProfile(x: unknown, providers: unknown, nowMs: number): Checked<LearnerProfile> {
  if (!isObj(x)) return fail(LEARNER_MESSAGES.badProfile);
  if (!isLevel(x.level)) return fail(LEARNER_MESSAGES.badProfile);
  if (!Array.isArray(x.ais) || validateProfile({ ais: x.ais }, providers).length > 0) return fail(LEARNER_MESSAGES.badProfile);
  if (!isIsoTime(x.updatedAt)) return fail(LEARNER_MESSAGES.badProfile);
  const ais = (x.ais as ProfileEntry[]).map((e) => (e.ai === 'none' ? { ai: 'none' as const } : { ai: e.ai, plan: e.plan }));
  return { ok: true, value: { level: x.level, ais, updatedAt: clampTime(x.updatedAt, nowMs) } };
}

export function checkLessonId(x: unknown, catalog: LessonCatalog): Checked<string> {
  return typeof x === 'string' && catalog.has(x) ? { ok: true, value: x } : fail(LEARNER_MESSAGES.badLesson);
}

export function checkEpoch(x: unknown): Checked<number> {
  return isCount(x) && x <= 2147483647 ? { ok: true, value: x } : fail(LEARNER_MESSAGES.badEpoch);
}

/** 퀴즈 결과 하나. at은 미래면 now로 자른다. */
export function checkQuizResult(x: unknown, catalog: LessonCatalog, nowMs: number): Checked<QuizResult> {
  if (!isObj(x)) return fail(LEARNER_MESSAGES.badQuiz);
  if (!isUuid(x.clientId)) return fail(LEARNER_MESSAGES.badQuiz);
  const lesson = checkLessonId(x.lessonId, catalog);
  if (!lesson.ok) return lesson;
  if (!isLevel(x.level)) return fail(LEARNER_MESSAGES.badQuiz);
  const max = catalog.get(lesson.value)?.[x.level] ?? 0;
  if (!isCount(x.correct) || !isCount(x.total)) return fail(LEARNER_MESSAGES.badQuiz);
  if (!(x.correct <= x.total && x.total <= max)) return fail(LEARNER_MESSAGES.badQuiz);
  if (!isIsoTime(x.at)) return fail(LEARNER_MESSAGES.badQuiz);
  return {
    ok: true,
    value: {
      clientId: x.clientId.toLowerCase(),
      lessonId: lesson.value,
      level: x.level,
      correct: x.correct,
      total: x.total,
      at: clampTime(x.at, nowMs),
    },
  };
}

/** 이관용 진도 항목 {lessonId, seenAt, doneAt}. 둘 다 없으면 틀린 값. 미래 시각은 now로 자른다. */
export function checkProgressItem(x: unknown, catalog: LessonCatalog, nowMs: number): Checked<ProgressItem> {
  if (!isObj(x)) return fail(LEARNER_MESSAGES.badProgress);
  const lesson = checkLessonId(x.lessonId, catalog);
  if (!lesson.ok) return lesson;
  const time = (v: unknown): string | null | undefined => {
    if (v === null || v === undefined) return null;
    return isIsoTime(v) ? clampTime(v, nowMs) : undefined;
  };
  const seenAt = time(x.seenAt);
  const doneAt = time(x.doneAt);
  if (seenAt === undefined || doneAt === undefined) return fail(LEARNER_MESSAGES.badProgress);
  if (seenAt === null && doneAt === null) return fail(LEARNER_MESSAGES.badProgress);
  return { ok: true, value: { lessonId: lesson.value, seenAt, doneAt } };
}

export type ImportBatch = {
  batchId: string;
  epoch: number;
  profile: LearnerProfile | null;
  startedAt: string | null;
  progress: ProgressItem[];
  quiz: QuizResult[];
};

/** 이관 묶음 본문(ticket 제외) 검사. 항목 수 상한을 넘으면 tooMany:true. */
export function checkImportBatch(
  body: Obj,
  catalog: LessonCatalog,
  providers: unknown,
  nowMs: number,
): Checked<ImportBatch> & { tooMany?: boolean } {
  if (!isUuid(body.batchId)) return fail(LEARNER_MESSAGES.badBatch);
  const epoch = checkEpoch(body.epoch);
  if (!epoch.ok) return epoch;
  const progressIn = body.progress ?? [];
  const quizIn = body.quiz ?? [];
  if (!Array.isArray(progressIn) || !Array.isArray(quizIn)) return fail(LEARNER_MESSAGES.badBatch);
  if (progressIn.length > IMPORT_MAX_PROGRESS || quizIn.length > IMPORT_MAX_QUIZ) {
    return { ...fail(LEARNER_MESSAGES.tooManyItems), tooMany: true };
  }
  let profile: LearnerProfile | null = null;
  if (body.profile !== undefined && body.profile !== null) {
    const p = checkLearnerProfile(body.profile, providers, nowMs);
    if (!p.ok) return p;
    profile = p.value;
  }
  let startedAt: string | null = null;
  if (body.startedAt !== undefined && body.startedAt !== null) {
    if (!isIsoTime(body.startedAt)) return fail(LEARNER_MESSAGES.badBatch);
    startedAt = clampTime(body.startedAt, nowMs);
  }
  const progress: ProgressItem[] = [];
  const lessons = new Set<string>();
  for (const item of progressIn) {
    const c = checkProgressItem(item, catalog, nowMs);
    if (!c.ok) return c;
    if (lessons.has(c.value.lessonId)) return fail(LEARNER_MESSAGES.badBatch);
    lessons.add(c.value.lessonId);
    progress.push(c.value);
  }
  const quiz: QuizResult[] = [];
  for (const item of quizIn) {
    const c = checkQuizResult(item, catalog, nowMs);
    if (!c.ok) return c;
    quiz.push(c.value);
  }
  return {
    ok: true,
    value: { batchId: (body.batchId as string).toLowerCase(), epoch: epoch.value, profile, startedAt, progress, quiz },
  };
}
