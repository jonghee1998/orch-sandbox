// 관리 화면 가입자 진도 계산(순수 TypeScript — DB·파일·세션 없음).
// 서버 조회(lib/admin-progress.ts)가 읽은 행을 여기서 묶고, 화면(components/AdminView.ts)은 표시 도우미만 써요.
//
// 저장 규칙(04b 학습 기록 계층, lib/learner-db.ts)을 그대로 따라요:
// - progress: (user_id, lesson_id)마다 한 행. seen_at은 '마지막으로 본 시각'(서버 시각, GREATEST로만 늘어남),
//   done_at은 '처음 끝낸 시각'(먼저 끝낸 값을 지킴, 되돌리지 않음). 둘 다 비어 있을 수 있어요.
// - quiz_results: 응시마다 한 행을 더해요(재응시도 덮어쓰지 않고 새 행). at은 브라우저가 보낸 푼 시각을
//   서버 시각으로 상한을 둔 값이에요. 그래서 '가장 최근 시도'는 at이 가장 늦은 행이고, 같으면 client_id 큰 쪽(정해진 순서).
// 진도 초기화(POST /api/me/progress/reset)는 progress·quiz_results 행을 지우므로, 여기서는 남은 행만 봐요.
import { sortLessonIds, lessonNumber, lessonKey } from './lesson-page.ts';

export type ProgressRow = { lessonId: string; seenAt: string | null; doneAt: string | null };
export type QuizRow = { lessonId: string; correct: number; total: number; at: string; clientId: string | null };

/** 마지막 본 레슨: seen_at이 가장 늦은 레슨, 같으면 lesson_id 순(문자열 오름차순)으로 앞선 것. 본 레슨이 없으면 null. */
export function lastSeenLesson(rows: readonly ProgressRow[]): { lessonId: string; seenAt: string } | null {
  let best: { lessonId: string; seenAt: string; t: number } | null = null;
  for (const r of rows) {
    if (!r.seenAt) continue;
    const t = Date.parse(r.seenAt);
    if (Number.isNaN(t)) continue;
    if (!best || t > best.t || (t === best.t && cmpText(r.lessonId, best.lessonId) < 0)) best = { lessonId: r.lessonId, seenAt: r.seenAt, t };
  }
  return best ? { lessonId: best.lessonId, seenAt: best.seenAt } : null;
}

/** 완료 수: done_at이 있는 레슨 수. */
export function doneCount(rows: readonly ProgressRow[]): number {
  return rows.filter((r) => r.doneAt).length;
}

/**
 * 멈춘 레슨: 본 적은 있는데(seen_at) 아직 끝내지 않은(done_at 없음) 레슨 중 본 지 가장 오래된 것.
 * 같으면 lesson_id 순으로 앞선 것. 없으면 null.
 * ('가장 오래 머문 레슨'은 체류 시간이 기록에 없어 보류 — 계산하지 않아요.)
 */
export function stalledLesson(rows: readonly ProgressRow[]): { lessonId: string; seenAt: string } | null {
  let best: { lessonId: string; seenAt: string; t: number } | null = null;
  for (const r of rows) {
    if (!r.seenAt || r.doneAt) continue;
    const t = Date.parse(r.seenAt);
    if (Number.isNaN(t)) continue;
    if (!best || t < best.t || (t === best.t && cmpText(r.lessonId, best.lessonId) < 0)) best = { lessonId: r.lessonId, seenAt: r.seenAt, t };
  }
  return best ? { lessonId: best.lessonId, seenAt: best.seenAt } : null;
}

export type LessonQuiz = { correct: number; total: number; at: string; attempts: number };

/** 레슨마다 가장 최근 시도(at이 가장 늦은 것, 같으면 client_id 큰 쪽)와 시도 횟수. */
export function latestQuizByLesson(rows: readonly QuizRow[]): Map<string, LessonQuiz> {
  const out = new Map<string, LessonQuiz & { t: number; clientId: string }>();
  for (const r of rows) {
    const t = Date.parse(r.at);
    const cid = r.clientId ?? '';
    const prev = out.get(r.lessonId);
    if (!prev) {
      out.set(r.lessonId, { correct: r.correct, total: r.total, at: r.at, attempts: 1, t, clientId: cid });
      continue;
    }
    prev.attempts += 1;
    if (t > prev.t || (t === prev.t && cmpText(cid, prev.clientId) > 0)) {
      Object.assign(prev, { correct: r.correct, total: r.total, at: r.at, t, clientId: cid });
    }
  }
  const clean = new Map<string, LessonQuiz>();
  for (const [k, v] of out) clean.set(k, { correct: v.correct, total: v.total, at: v.at, attempts: v.attempts });
  return clean;
}

export type QuizTotal = { correct: number; total: number; attempts: number };

/** 전체 정답률 재료: 레슨별 최근 시도의 correct·total 합, 시도 횟수 합. */
export function quizTotal(latest: ReadonlyMap<string, LessonQuiz>): QuizTotal {
  let correct = 0;
  let total = 0;
  let attempts = 0;
  for (const q of latest.values()) {
    correct += q.correct;
    total += q.total;
    attempts += q.attempts;
  }
  return { correct, total, attempts };
}

export type LessonProgress = {
  lessonId: string;
  seenAt: string | null;
  doneAt: string | null;
  /** 최근 시도 기준 퀴즈 결과. 푼 적 없으면 null. */
  quiz: LessonQuiz | null;
};

export type ProgressSummary = {
  lessons: LessonProgress[];
  lastSeen: { lessonId: string; seenAt: string } | null;
  doneCount: number;
  seenCount: number;
  quiz: QuizTotal;
  stalled: { lessonId: string; seenAt: string } | null;
};

/** 한 가입자의 진도·퀴즈 행을 상세 화면 값으로 묶어요. 레슨은 모듈·순번 순서(형식이 틀린 id는 뒤에 문자열 순). */
export function summarizeProgress(progress: readonly ProgressRow[], quiz: readonly QuizRow[]): ProgressSummary {
  const latest = latestQuizByLesson(quiz);
  const byId = new Map<string, ProgressRow>();
  for (const r of progress) byId.set(r.lessonId, r);
  const ids = [...new Set([...byId.keys(), ...latest.keys()])];
  const ordered = [...sortLessonIds(ids), ...ids.filter((id) => lessonKey(id) === null).sort(cmpText)];
  return {
    lessons: ordered.map((lessonId) => ({
      lessonId,
      seenAt: byId.get(lessonId)?.seenAt ?? null,
      doneAt: byId.get(lessonId)?.doneAt ?? null,
      quiz: latest.get(lessonId) ?? null,
    })),
    lastSeen: lastSeenLesson(progress),
    doneCount: doneCount(progress),
    seenCount: progress.filter((r) => r.seenAt).length,
    quiz: quizTotal(latest),
    stalled: stalledLesson(progress),
  };
}

// ---------- 화면 표시 도우미 ----------

/** 기록이 없을 때 보이는 표시. */
export const EMPTY_MARK = '-';

/** ISO 시각 → 한국 시간 'YYYY.MM.DD HH:mm'. 없거나 틀리면 '-'. (서버 시간대와 상관없이 같은 결과) */
export function formatKst(iso: string | null | undefined): string {
  if (!iso) return EMPTY_MARK;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return EMPTY_MARK;
  const d = new Date(t + 9 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** ISO 시각 → 한국 날짜 'YYYY.MM.DD'. */
export function formatKstDate(iso: string | null | undefined): string {
  const s = formatKst(iso);
  return s === EMPTY_MARK ? s : s.slice(0, 10);
}

/** 레슨 id → '레슨 1.2'. 없으면 '-'. */
export function lessonLabel(lessonId: string | null | undefined): string {
  return lessonId ? `레슨 ${lessonNumber(lessonId)}` : EMPTY_MARK;
}

/** 정답률 → '3/5 (60%)'. 문제 수가 0이면 '-'. */
export function rateText(correct: number, total: number): string {
  if (!(total > 0)) return EMPTY_MARK;
  return `${correct}/${total} (${Math.round((correct / total) * 100)}%)`;
}

/** 문자열 비교(로캘과 상관없이 코드 포인트 순 — SQL의 COLLATE "C"와 같은 순서). */
function cmpText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
