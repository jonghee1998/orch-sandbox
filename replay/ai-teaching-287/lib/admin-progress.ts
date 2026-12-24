// 관리 화면 가입자 목록·진도 상세 조회(서버 전용, 읽기만).
//
// 이 파일의 함수는 관리자 가드를 통과한 뒤에만 불려요(lib/admin-pages.ts loadForAdmin → 여기).
// - SELECT만 해요(INSERT·UPDATE·DELETE 없음).
// - users에서는 화면에 쓰는 열(id·login_id·display_name·created_at)만 고르고, password_hash·recovery_hash는
//   SELECT하지 않아요(`*`도 쓰지 않음 — tests/admin-progress.test.mjs가 확인).
// 집계 규칙은 lib/admin-progress-calc.ts(순수 함수)에 있고, 목록의 SQL은 같은 규칙을 그대로 옮긴 것이에요
// (CI db 테스트가 두 결과가 같은지 확인).
import { query } from './db.ts';
import { LEVELS, type Level } from './curriculum.ts';
import { summarizeProgress, type ProgressRow, type ProgressSummary, type QuizRow } from './admin-progress-calc.ts';

export type AdminUserSummary = {
  /** users.id(문자열) — 상세 주소 /admin/users/[id]에 써요. */
  id: string;
  displayName: string;
  loginId: string;
  /** 가입 시각(ISO). */
  createdAt: string;
  /** profiles.level. 고른 적 없으면 null. */
  level: Level | null;
  /** 마지막 본 레슨(seen_at이 가장 늦은 레슨, 같으면 lesson_id 순). 없으면 null. */
  lastSeen: { lessonId: string; seenAt: string } | null;
  /** done_at이 있는 레슨 수. */
  doneCount: number;
};

export type AdminUserDetail = {
  user: Omit<AdminUserSummary, 'lastSeen' | 'doneCount'>;
  progress: ProgressSummary;
};

const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string | Date).toISOString());
const levelOf = (v: unknown): Level | null => (typeof v === 'string' && (LEVELS as readonly string[]).includes(v) ? (v as Level) : null);

/** 상세 주소의 id로 받을 수 있는 값(bigserial 양의 정수). */
export const ADMIN_USER_ID_RE = /^[1-9]\d{0,17}$/;

/** 가입자 목록(가입일 최신순, 같으면 id 큰 쪽 먼저). */
export async function listAdminUsers(): Promise<AdminUserSummary[]> {
  const { rows } = await query(
    `SELECT u.id, u.login_id, u.display_name, u.created_at, p.level,
            ls.lesson_id AS last_lesson_id, ls.seen_at AS last_seen_at,
            COALESCE(dc.n, 0) AS done_count
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       LEFT JOIN LATERAL (
         SELECT g.lesson_id, g.seen_at FROM progress g
          WHERE g.user_id = u.id AND g.seen_at IS NOT NULL
          ORDER BY g.seen_at DESC, g.lesson_id COLLATE "C" ASC
          LIMIT 1
       ) ls ON true
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS n FROM progress d WHERE d.user_id = u.id AND d.done_at IS NOT NULL
       ) dc ON true
      ORDER BY u.created_at DESC, u.id DESC`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    displayName: String(r.display_name),
    loginId: String(r.login_id),
    createdAt: iso(r.created_at) as string,
    level: levelOf(r.level),
    lastSeen: r.last_lesson_id ? { lessonId: String(r.last_lesson_id), seenAt: iso(r.last_seen_at) as string } : null,
    doneCount: Number(r.done_count),
  }));
}

/** 가입자 한 명의 진도 상세. id 형식이 틀리거나 없는 사용자면 null. */
export async function getAdminUserDetail(id: unknown): Promise<AdminUserDetail | null> {
  if (typeof id !== 'string' || !ADMIN_USER_ID_RE.test(id)) return null;
  const { rows } = await query(
    `SELECT u.id, u.login_id, u.display_name, u.created_at, p.level
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id
      WHERE u.id = $1`,
    [id],
  );
  const u = rows[0];
  if (!u) return null;
  const [progress, quiz] = await Promise.all([
    query('SELECT lesson_id, seen_at, done_at FROM progress WHERE user_id = $1', [id]),
    query('SELECT lesson_id, correct, total, at, client_id FROM quiz_results WHERE user_id = $1', [id]),
  ]);
  const progressRows: ProgressRow[] = progress.rows.map((r) => ({
    lessonId: String(r.lesson_id),
    seenAt: iso(r.seen_at),
    doneAt: iso(r.done_at),
  }));
  const quizRows: QuizRow[] = quiz.rows.map((r) => ({
    lessonId: String(r.lesson_id),
    correct: Number(r.correct),
    total: Number(r.total),
    at: iso(r.at) as string,
    clientId: r.client_id == null ? null : String(r.client_id),
  }));
  return {
    user: {
      id: String(u.id),
      displayName: String(u.display_name),
      loginId: String(u.login_id),
      createdAt: iso(u.created_at) as string,
      level: levelOf(u.level),
    },
    progress: summarizeProgress(progressRows, quizRows),
  };
}
