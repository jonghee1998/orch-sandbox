// 레슨 내용 변경 표시 판정(순수 TypeScript — 브라우저·DB 없이 npm test로 확인해요).
// 규칙: docs/LESSON_FORMAT.md 'updates' 절, docs/PROJECT_PLAN.md '운영'.
//
// 날짜 경계: updates[].date('YYYY-MM-DD')는 한국 시간(Asia/Seoul) 그날 0시로 봐요.
// 비교는 '한국 날짜'끼리만 해요(같은 날 변경은 안 보임).
//
// 레슨 화면(lessonNotice): 기준은 '이 방문 직전의 방문 시각'(서버 progress POST의 previousSeenAt 또는 브라우저 markSeen의 값).
// - 기준이 없으면(처음 보는 레슨) 표시 없음.
// - 기준 날짜보다 늦은 날짜의 변경만 보고, 여러 개면 가장 높은 등급 하나로 표시해요(minor < added < major).
// - major이고 이 방문 전에 끝낸(doneAt 있는) 레슨 → '다시 보기 권장'과 바뀐 점 요약(최신순).
// - 그 밖(minor·added, 끝내지 않은 레슨의 major) → '업데이트됨' 작은 표시.
//
// 홈 '새 소식'(homeNews): 기준은 학습 시작 시각 startedAt(재방문으로 밀리지 않음).
// - startedAt이 없으면(아무 레슨도 안 봄) 새 소식 없음.
// - added 날짜가 startedAt의 한국 날짜보다 늦고, 그 레슨을 아직 안 봤을 때만 카드로 보여요(최신순).

import type { UpdateLevel } from './curriculum.ts';

export type LessonUpdate = { date: string; level: UpdateLevel; note: string; summary?: string[] };

export const UPDATE_RANK: Readonly<Record<UpdateLevel, number>> = Object.freeze({ minor: 1, added: 2, major: 3 });

const KST_OFFSET_MS = 9 * 60 * 60 * 1000; // 한국은 일광 절약 시간이 없어요.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** ISO 시각의 한국 날짜('YYYY-MM-DD'). 읽을 수 없으면 null. */
export function kstDate(iso: string | null | undefined): string | null {
  if (typeof iso !== 'string') return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' → '2026년 12월 4일'(형식이 틀리면 그대로). */
export function koDate(date: string): string {
  const m = DATE_RE.exec(date) ? date.split('-').map(Number) : null;
  return m ? `${m[0]}년 ${m[1]}월 ${m[2]}일` : date;
}

/** 기준 한국 날짜보다 늦은 날짜의 변경만(원래 순서 유지). */
export function updatesAfter(updates: readonly LessonUpdate[] | undefined, sinceIso: string | null | undefined): LessonUpdate[] {
  const since = kstDate(sinceIso);
  if (!since || !updates) return [];
  return updates.filter((u) => typeof u.date === 'string' && DATE_RE.test(u.date) && u.date > since);
}

/** 날짜 최신순(같은 날짜는 파일에서 뒤에 쓴 것이 먼저). */
function newestFirst(list: LessonUpdate[]): LessonUpdate[] {
  return list
    .map((u, i) => ({ u, i }))
    .sort((a, b) => (a.u.date === b.u.date ? b.i - a.i : a.u.date < b.u.date ? 1 : -1))
    .map((x) => x.u);
}

export type LessonNotice =
  | { kind: 'none' }
  /** 작은 '업데이트됨' 표시. date는 가장 최근 변경 날짜. */
  | { kind: 'updated'; level: UpdateLevel; date: string }
  /** '다시 보기 권장'. changes는 중요 변경만 최신순. */
  | { kind: 'review'; date: string; changes: { date: string; note: string; summary: string[] }[] };

export const NO_NOTICE: LessonNotice = Object.freeze({ kind: 'none' });

/**
 * 레슨 화면 표시.
 * @param previousSeenAt 이 방문 직전의 방문 시각(처음 보는 레슨이면 null)
 * @param doneBefore 이 방문 전에 끝낸 레슨인지(doneAt 있음)
 */
export function lessonNotice(
  updates: readonly LessonUpdate[] | undefined,
  previousSeenAt: string | null | undefined,
  doneBefore: boolean,
): LessonNotice {
  const newer = updatesAfter(updates, previousSeenAt);
  if (newer.length === 0) return NO_NOTICE;
  const top = newer.reduce((a, b) => (UPDATE_RANK[b.level] > UPDATE_RANK[a.level] ? b : a)).level;
  const ordered = newestFirst(newer);
  if (top === 'major' && doneBefore) {
    const changes = ordered
      .filter((u) => u.level === 'major')
      .map((u) => ({ date: u.date, note: u.note, summary: Array.isArray(u.summary) ? u.summary.slice(0, 3) : [] }));
    return { kind: 'review', date: changes[0].date, changes };
  }
  return { kind: 'updated', level: top, date: ordered[0].date };
}

export type NewsItem = { lessonId: string; date: string; note: string };

/**
 * 홈 '새 소식' 카드(최신순, 같은 날짜는 레슨 순서).
 * @param lessons 레슨 id와 updates(레슨 순서대로)
 * @param progress 레슨별 seenAt·doneAt
 * @param startedAt 학습 시작 시각(없으면 새 소식 없음)
 */
export function homeNews(
  lessons: readonly { id: string; updates?: readonly LessonUpdate[] }[],
  progress: Readonly<Record<string, { seenAt: string | null; doneAt: string | null } | undefined>>,
  startedAt: string | null | undefined,
): NewsItem[] {
  if (!kstDate(startedAt)) return [];
  const out: (NewsItem & { order: number })[] = [];
  lessons.forEach((l, order) => {
    const p = progress[l.id];
    if (p && (p.seenAt || p.doneAt)) return; // 이미 본 레슨은 레슨 화면 규칙만 따라요.
    const added = updatesAfter(l.updates, startedAt).filter((u) => u.level === 'added');
    if (added.length === 0) return;
    const latest = newestFirst(added)[0];
    out.push({ lessonId: l.id, date: latest.date, note: latest.note, order });
  });
  out.sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? 1 : -1));
  return out.map(({ lessonId, date, note }) => ({ lessonId, date, note }));
}

/**
 * 한 방문의 판정값을 처음 받은 값으로 고정해요(컴포넌트가 ref에 하나 들고 있어요).
 * - fix(visitId, value): 그 방문의 첫 값만 받아들이고, 이후 같은 방문의 값(재전송 응답 등)은 무시해요.
 *   방문이 바뀌면(다른 visitId) 새 값을 받아요.
 * - get(visitId): 그 방문의 고정된 값(아직 없으면 undefined).
 */
export function createVisitBaseline<T>() {
  let visitId: string | null = null;
  let value: T | undefined;
  return {
    fix(id: string, v: T): T {
      if (visitId !== id) {
        visitId = id;
        value = v;
      }
      return value as T;
    },
    get(id: string): T | undefined {
      return visitId === id ? value : undefined;
    },
  };
}
