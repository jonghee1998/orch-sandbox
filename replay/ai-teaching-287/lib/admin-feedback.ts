// 관리 화면 피드백 모아보기·처리 완료(서버 전용).
//
// 이 파일의 함수는 관리자 가드를 통과한 뒤에만 불려요:
//   - 목록·레슨 선택지·순위: lib/admin-pages.ts loadForAdmin(findAdminSession 통과) → 여기(SELECT만)
//   - 처리 완료: POST /api/admin/feedback/[id]/handled가 guardMutation → requireAdminRequest를 통과한 뒤 markFeedbackHandled
// 처리 완료는 handled_at = COALESCE(handled_at, now())로 그 행의 handled_at만 바꿔요(다시 눌러도 처음 시각 유지,
// 다른 열·다른 행은 그대로). 필터 값은 모두 SQL 매개변수로만 넘겨요.
// feedback.user_id로 누가 보냈는지는 화면에 보여 주지 않아요(로그인한 채 보냈는지만).
import { query } from './db.ts';
import {
  FEEDBACK_ID_RE,
  FEEDBACK_PAGE_SIZE,
  FEEDBACK_RANK_DAYS,
  FEEDBACK_RANK_LIMIT,
  feedbackPageCount,
  sortLessonIds,
  type AdminFeedbackFilter,
  type AdminFeedbackItem,
  type AdminFeedbackList,
  type ConfusedRank,
} from './admin-feedback-calc.ts';

/** 처리 완료 API 오류 문구(관리 화면에 보여요, 해요체). */
export const FEEDBACK_HANDLED_MESSAGES = Object.freeze({
  notFound: '이 의견을 찾을 수 없어요. 새로고침한 뒤 다시 해 주세요.',
});

const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string | Date).toISOString());
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));

/** 필터 조건(WHERE). $1 종류·$2 레슨·$3 처리 여부. */
const WHERE = `WHERE ($1::text IS NULL OR kind = $1::text)
   AND ($2::text IS NULL OR lesson_id = $2::text)
   AND ($3::text = 'all'
        OR ($3::text = 'open' AND handled_at IS NULL)
        OR ($3::text = 'handled' AND handled_at IS NOT NULL))`;

/**
 * 필터에 맞는 의견 목록 한 쪽(최신순: created_at 내림차순, 같으면 id 내림차순).
 * 쪽 번호가 마지막 쪽을 넘으면 마지막 쪽으로 맞춰요.
 */
export async function listAdminFeedback(
  filter: AdminFeedbackFilter,
  size: number = FEEDBACK_PAGE_SIZE,
): Promise<{ filter: AdminFeedbackFilter; items: AdminFeedbackItem[]; total: number; pageCount: number }> {
  const args = [filter.kind, filter.lesson, filter.status];
  const counted = await query(`SELECT count(*)::int AS n FROM feedback ${WHERE}`, args);
  const total = Number(counted.rows[0]?.n ?? 0);
  const pageCount = feedbackPageCount(total, size);
  const page = Math.min(Math.max(1, filter.page), pageCount);
  const { rows } = await query(
    `SELECT id, kind, body, page, lesson_id, level, ai, (user_id IS NOT NULL) AS signed_in, created_at, handled_at
       FROM feedback ${WHERE}
      ORDER BY created_at DESC, id DESC
      LIMIT $4 OFFSET $5`,
    [...args, size, (page - 1) * size],
  );
  return {
    filter: { ...filter, page },
    total,
    pageCount,
    items: rows.map((r) => ({
      id: String(r.id),
      kind: String(r.kind),
      body: String(r.body),
      page: String(r.page),
      lessonId: strOrNull(r.lesson_id),
      level: strOrNull(r.level),
      ai: strOrNull(r.ai),
      signedIn: r.signed_in === true,
      createdAt: iso(r.created_at) as string,
      handledAt: iso(r.handled_at),
    })),
  };
}

/** 레슨 필터 선택지: 의견에 한 번이라도 나온 레슨 id(보기 좋은 순서). */
export async function feedbackLessonOptions(): Promise<string[]> {
  const { rows } = await query('SELECT DISTINCT lesson_id FROM feedback WHERE lesson_id IS NOT NULL');
  return sortLessonIds(rows.map((r) => String(r.lesson_id)));
}

/**
 * 레슨별 '이해 안 돼요' 순위(월 점검용): 최근 30일, 미처리만 세어 많은 순(같으면 lesson_id 순).
 * lesson_id 없는 의견은 빼요.
 */
export async function confusedRanking(limit: number = FEEDBACK_RANK_LIMIT): Promise<ConfusedRank[]> {
  const { rows } = await query(
    `SELECT lesson_id, count(*)::int AS n
       FROM feedback
      WHERE kind = 'confused'
        AND handled_at IS NULL
        AND lesson_id IS NOT NULL
        AND created_at >= now() - make_interval(days => $1::int)
      GROUP BY lesson_id
      ORDER BY n DESC, lesson_id COLLATE "C" ASC
      LIMIT $2`,
    [FEEDBACK_RANK_DAYS, limit],
  );
  return rows.map((r) => ({ lessonId: String(r.lesson_id), count: Number(r.n) }));
}

/** 피드백 탭 데이터 전부(목록 한 쪽 + 레슨 선택지 + 순위). */
export async function getAdminFeedbackList(filter: AdminFeedbackFilter): Promise<AdminFeedbackList> {
  const [list, lessons, ranking] = await Promise.all([listAdminFeedback(filter), feedbackLessonOptions(), confusedRanking()]);
  // 고른 레슨이 선택지에 없어도(의견이 없는 레슨) 선택이 풀리지 않게 넣어 둬요.
  const options = filter.lesson && !lessons.includes(filter.lesson) ? sortLessonIds([...lessons, filter.lesson]) : lessons;
  return { ...list, lessons: options, ranking };
}

/**
 * 의견 하나를 처리 완료로 표시해요. 이미 처리됐으면 처음 시각을 그대로 둬요.
 * 바꾸는 건 그 행의 handled_at 하나뿐이에요. id 모양이 틀리거나 없는 의견이면 null.
 */
export async function markFeedbackHandled(id: unknown): Promise<{ id: string; handledAt: string } | null> {
  if (typeof id !== 'string' || !FEEDBACK_ID_RE.test(id)) return null;
  const { rows } = await query(
    'UPDATE feedback SET handled_at = COALESCE(handled_at, now()) WHERE id = $1 RETURNING id, handled_at',
    [id],
  );
  const r = rows[0];
  return r ? { id: String(r.id), handledAt: iso(r.handled_at) as string } : null;
}
