// 진도·퀴즈 화면 계산(순수 TypeScript — 브라우저·DB 없이 npm test로 확인해요).
// - 이어서 하기 대상, 모듈별 진도('n/전체'), 홈 단추 상태
// - 레슨 방문(seen 한 번·visitId 고정)과 '끝까지 봤다'(done) 판정
// - 확인 문제 답 상태·채점·저장 시점

import type { Level, QuizItem } from './curriculum.ts';
import { earlierTime, laterTime, type Progress, type ProgressEntry, type QuizResult } from './learner-validate.ts';
import { lessonKey, sortLessonIds } from './lesson-page.ts';

// ---------- 진도 계산 ----------

/** 레슨 id의 모듈 번호(형식이 틀리면 null) */
export function moduleOf(id: string): number | null {
  return lessonKey(id)?.[0] ?? null;
}

/** 이 레슨을 열어 봤는지(seenAt 또는 doneAt이 있으면 봤어요). */
export function isSeen(entry: ProgressEntry | undefined | null): boolean {
  return !!entry && (!!entry.seenAt || !!entry.doneAt);
}

/** 이 레슨을 끝까지 봤는지 */
export function isDone(entry: ProgressEntry | undefined | null): boolean {
  return !!entry && !!entry.doneAt;
}

/**
 * 이어서 할 레슨: 있는 레슨 가운데 seenAt이 가장 최근인 레슨. 하나도 안 봤으면 첫 레슨.
 * (seenAt이 같으면 커리큘럼에서 뒤에 있는 레슨). 레슨이 없으면 null.
 */
export function continueLessonId(progress: Progress, lessonIds: readonly string[]): string | null {
  const ordered = sortLessonIds(lessonIds);
  if (ordered.length === 0) return null;
  let best: string | null = null;
  let bestAt = -Infinity;
  for (const id of ordered) {
    const at = Date.parse(progress[id]?.seenAt ?? '');
    if (Number.isFinite(at) && at >= bestAt) {
      best = id;
      bestAt = at;
    }
  }
  return best ?? ordered[0];
}

export type ModuleCount = { module: number; seen: number; done: number; total: number };

/** 모듈마다 본 레슨 수·끝낸 레슨 수·전체 레슨 수(레슨이 있는 모듈만, 모듈 순서). */
export function moduleProgress(progress: Progress, lessonIds: readonly string[]): ModuleCount[] {
  const byModule = new Map<number, ModuleCount>();
  for (const id of sortLessonIds(lessonIds)) {
    const mod = moduleOf(id) as number;
    const c = byModule.get(mod) ?? { module: mod, seen: 0, done: 0, total: 0 };
    c.total += 1;
    if (isSeen(progress[id])) c.seen += 1;
    if (isDone(progress[id])) c.done += 1;
    byModule.set(mod, c);
  }
  return [...byModule.values()];
}

/** 진도 글자 'n/전체' */
export function countText(c: Pick<ModuleCount, 'seen' | 'total'>): string {
  return `${c.seen}/${c.total}`;
}

export type HomeAction =
  | { kind: 'start'; href: '/start' }
  | { kind: 'continue'; href: string; lessonId: string; counts: ModuleCount[] | null };

/**
 * 홈 단추: 저장된 수준·AI가 없으면 '시작하기'(/start).
 * 있으면 '이어서 하기' — 진도를 읽었으면 가장 최근에 본 레슨(안 봤으면 첫 레슨)과 모듈별 진도,
 * 진도를 아직 못 읽었으면(읽는 중·일시 실패) 첫 레슨과 진도 없음(null).
 */
export function homeAction(hasSettings: boolean, progress: Progress | null, lessonIds: readonly string[]): HomeAction {
  if (!hasSettings) return { kind: 'start', href: '/start' };
  const id = continueLessonId(progress ?? {}, lessonIds);
  if (!id) return { kind: 'start', href: '/start' };
  return { kind: 'continue', href: `/learn/${id}`, lessonId: id, counts: progress ? moduleProgress(progress, lessonIds) : null };
}

/** 진도 값 두 개 합치기(같은 사람·같은 세대 안): seenAt은 늦은 값, doneAt은 먼저 끝낸 값. */
export function mergeEntry(a: ProgressEntry | undefined, b: ProgressEntry | undefined): ProgressEntry {
  return { seenAt: laterTime(a?.seenAt, b?.seenAt), doneAt: earlierTime(a?.doneAt, b?.doneAt) };
}

export function mergeProgress(a: Progress, b: Progress): Progress {
  const out: Progress = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) out[id] = mergeEntry(a[id], b[id]);
  return out;
}

// ---------- 레슨 방문(seen)과 끝(done) ----------

/**
 * 레슨 방문 추적(마운트한 컴포넌트가 ref에 하나 들고 있어요).
 * - visitFor(lessonId): 그 레슨의 이번 방문 id. 같은 레슨이면 재렌더·재시도에도 같은 값, 레슨이 바뀌면 새 값.
 * - takeSeen(lessonId): 이번 방문에서 seen을 처음 기록할 때만 true(레슨당 한 번).
 */
export function createVisitTracker(newId: () => string) {
  let lessonId: string | null = null;
  let visitId = '';
  let seenSent = false;
  const switchTo = (id: string) => {
    if (id !== lessonId) {
      lessonId = id;
      visitId = newId();
      seenSent = false;
    }
  };
  return {
    visitFor(id: string): string {
      switchTo(id);
      return visitId;
    },
    takeSeen(id: string): boolean {
      switchTo(id);
      if (seenSent) return false;
      seenSent = true;
      return true;
    },
  };
}

/** 사용자가 직접 한 입력으로 보는 이벤트(scroll 자체는 뒤로 가기 복원에서도 생겨서 넣지 않아요). */
export const USER_INPUT_EVENTS = ['wheel', 'touchstart', 'touchmove', 'keydown', 'pointerdown'] as const;

/**
 * '끝까지 봤다' 자동 판정. 마운트 뒤 사용자 입력(휠·터치·키·스크롤바 누르기)이 있고,
 * 그 다음에 끝 표시가 화면에 '새로 들어올 때'만 true를 한 번 돌려줘요.
 * - 첫 렌더에 이미 보임(짧은 화면)·뒤로 가기 스크롤 복원으로 보임 → 입력 전이라 기록 안 함
 * - 입력 전부터 보이던 끝 표시가 계속 보이고 있으면 기록 안 함(한 번 벗어났다 다시 들어오면 기록)
 */
export function createDoneWatcher() {
  let input = false;
  let visible = false;
  let fired = false;
  return {
    onUserInput(): void {
      input = true;
    },
    /** 끝 표시가 보이는지 바뀔 때 불러요. 지금 done을 기록해야 하면 true. */
    onEndVisible(now: boolean): boolean {
      const entered = now && !visible;
      visible = now;
      if (entered && input && !fired) {
        fired = true;
        return true;
      }
      return false;
    },
    /** 기록이 실패했으면 다음 진입에서 다시 시도할 수 있게 되돌려요. */
    reset(): void {
      fired = false;
    },
    get fired(): boolean {
      return fired;
    },
  };
}

// ---------- 확인 문제 ----------

export type QuizAttempt = {
  /** 레슨·수준(바뀌면 답을 처음부터) */
  key: string;
  /** 문제마다 고른 보기(안 골랐으면 null). 한 번 고르면 바꾸지 않아요. */
  picks: (number | null)[];
};

export const quizKey = (lessonId: string, level: Level) => `${lessonId}:${level}`;

export function newQuizAttempt(key: string, count: number): QuizAttempt {
  return { key, picks: Array.from({ length: count }, () => null) };
}

/** 레슨·수준이 바뀌었으면 새 시도, 같으면 그대로 */
export function syncQuizAttempt(a: QuizAttempt | null, key: string, count: number): QuizAttempt {
  return a && a.key === key && a.picks.length === count ? a : newQuizAttempt(key, count);
}

/** 보기를 골라요. 이미 답한 문제·없는 보기는 그대로 둬요. */
export function pickAnswer(a: QuizAttempt, qi: number, choice: number, quiz: readonly QuizItem[]): QuizAttempt {
  const q = quiz[qi];
  if (!q || a.picks[qi] !== null) return a;
  if (!Number.isInteger(choice) || choice < 0 || choice >= q.choices.length) return a;
  const picks = a.picks.slice();
  picks[qi] = choice;
  return { ...a, picks };
}

export function quizComplete(a: QuizAttempt): boolean {
  return a.picks.length > 0 && a.picks.every((p) => p !== null);
}

export function quizScore(a: QuizAttempt, quiz: readonly QuizItem[]): { correct: number; total: number } {
  let correct = 0;
  a.picks.forEach((p, i) => {
    if (p !== null && quiz[i] && p === quiz[i].answer) correct += 1;
  });
  return { correct, total: quiz.length };
}

/** 모든 문제에 답했을 때만 저장할 결과(아니면 null). clientId는 그 시도에 고정된 값. */
export function quizResultToSave(
  a: QuizAttempt,
  quiz: readonly QuizItem[],
  info: { clientId: string; lessonId: string; level: Level; at: string },
): QuizResult | null {
  if (!quizComplete(a) || a.picks.length !== quiz.length) return null;
  const { correct, total } = quizScore(a, quiz);
  return { clientId: info.clientId, lessonId: info.lessonId, level: info.level, correct, total, at: info.at };
}
