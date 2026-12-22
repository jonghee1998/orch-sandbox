// 내 설정·진도·퀴즈 서버 저장(서버 전용). /api/me/** 라우트가 함께 쓴다.
//
// 잠금 계약: 진도·퀴즈·이관 쓰기는 모두 withProgressLock 안에서 한 트랜잭션으로
//   ① 빈 프로필 행 보장 ② SELECT progress_epoch … FOR UPDATE ③ 본문 epoch와 비교(다르면 쓰지 않음) ④ 쓰기 ⑤ 커밋.
// 그래서 같은 사용자의 쓰기는 이 행 잠금으로 줄을 서고, 초기화(epoch 증가)와 겹쳐도 옛 기록이 살아나지 않는다.
// 프로필 빈 행은 updated_at을 1970('epoch')으로 둔다 — 빈 행이 브라우저 프로필을 이기지 않게.
import { query, transaction, type DbClient } from './db.ts';
import { MESSAGES, errorResponse, json } from './auth/http.ts';
import { readSession, type SessionInfo } from './auth/session.ts';
import { ACCOUNT_MISMATCH, ticketMatches } from './auth/ticket.ts';
import {
  VISITS_PER_LESSON,
  type ImportBatch,
  type LearnerProfile,
  type Progress,
  type QuizResult,
} from './learner-validate.ts';

type Row = Record<string, unknown>;

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string | Date).toISOString());

/** 세션 소유자만. 없으면 401 응답. */
export async function requireSession(req: Request): Promise<{ session: SessionInfo } | { response: Response }> {
  const session = await readSession(req.headers.get('cookie'));
  if (!session) return { response: errorResponse(401, MESSAGES.loginRequired) };
  return { session };
}

/** 본문 ticket이 지금 세션의 티켓과 다르면(없어도) 409 account_mismatch. 같으면 null. */
export function ticketMismatch(body: Record<string, unknown>, session: SessionInfo): Response | null {
  return ticketMatches(body.ticket, session.tokenHash) ? null : errorResponse(409, ACCOUNT_MISMATCH);
}

/** 빈 프로필 행을 만든다(이미 있으면 그대로). */
export async function ensureProfileRow(client: DbClient, userId: string): Promise<void> {
  await client.query(
    `INSERT INTO profiles (user_id, level, updated_at) VALUES ($1, NULL, 'epoch') ON CONFLICT DO NOTHING`,
    [userId],
  );
}

export type ProfileState = {
  profile: LearnerProfile | null;
  progressEpoch: number;
  startedAt: string | null;
};

function profileFromRow(row: Row | undefined): ProfileState {
  if (!row) return { profile: null, progressEpoch: 0, startedAt: null };
  const profile =
    row.level === null || row.level === undefined
      ? null
      : ({ level: row.level, ais: row.ais, updatedAt: iso(row.updated_at) } as LearnerProfile);
  return { profile, progressEpoch: Number(row.progress_epoch), startedAt: iso(row.started_at) };
}

const PROFILE_COLS = 'level, ais, updated_at, progress_epoch, started_at';

/** 행이 없으면 {profile:null, progressEpoch:0, startedAt:null}. level이 NULL이면 profile만 null. */
export async function readProfileState(userId: string, client?: DbClient): Promise<ProfileState> {
  const sql = `SELECT ${PROFILE_COLS} FROM profiles WHERE user_id = $1`;
  const { rows } = client ? await client.query(sql, [userId]) : await query(sql, [userId]);
  return profileFromRow(rows[0]);
}

/** 새 updatedAt이 서버 값보다 늦을 때만 바꾼다(같거나 오래되면 그대로 — 동률은 서버 유지). started_at은 건드리지 않는다. */
export async function applyProfile(client: DbClient, userId: string, p: LearnerProfile): Promise<boolean> {
  await ensureProfileRow(client, userId);
  const { rowCount } = await client.query(
    `UPDATE profiles SET level = $2, ais = $3::jsonb, updated_at = $4
      WHERE user_id = $1 AND updated_at < $4::timestamptz`,
    [userId, p.level, JSON.stringify(p.ais), p.updatedAt],
  );
  return (rowCount ?? 0) > 0;
}

/** profile PUT: 한 트랜잭션에서 조건부 갱신 후 지금 값을 돌려준다. */
export async function putProfile(userId: string, p: LearnerProfile): Promise<ProfileState & { applied: boolean }> {
  return transaction(async (client) => {
    const applied = await applyProfile(client, userId, p);
    return { ...(await readProfileState(userId, client)), applied };
  });
}

export const EPOCH_MISMATCH = 'epoch_mismatch';

export class EpochMismatch {
  readonly progressEpoch: number;
  constructor(progressEpoch: number) {
    this.progressEpoch = progressEpoch;
  }
}

/**
 * 잠금 계약을 지키는 공용 함수. epoch가 다르면 아무것도 쓰지 않고 EpochMismatch를 돌려준다.
 * fn은 같은 client(같은 트랜잭션·같은 잠금)로 써야 한다.
 */
export async function withProgressLock<T>(
  userId: string,
  epoch: number,
  fn: (client: DbClient, now: string) => Promise<T>,
): Promise<T | EpochMismatch> {
  return transaction(async (client) => {
    await ensureProfileRow(client, userId);
    const { rows } = await client.query(
      'SELECT progress_epoch, clock_timestamp() AS now FROM profiles WHERE user_id = $1 FOR UPDATE',
      [userId],
    );
    const current = Number(rows[0].progress_epoch);
    if (current !== epoch) return new EpochMismatch(current);
    return fn(client, iso(rows[0].now) as string);
  });
}

/** 초기화 중간에 끼워 넣는 확인용 고리(테스트 전용: 잠금을 잡은 채 멈추기·중간 실패 흉내). 라우트는 넘기지 않는다. */
export type ResetHooks = {
  afterLock?: (client: DbClient) => Promise<void>;
  afterDelete?: (client: DbClient) => Promise<void>;
};

/**
 * 진도 처음부터 다시(POST /api/me/progress/reset). 잠금 계약과 같은 순서로 한 트랜잭션에서
 * ① 빈 프로필 행 보장(프로필 없는 계정도 epoch 0에서 시작) ② profiles 행 FOR UPDATE
 * ③ 이 사용자의 progress·quiz_results·progress_visits 삭제 ④ progress_epoch+1, started_at := NULL ⑤ 커밋.
 * 겹친 옛 쓰기는 ②의 잠금에서 기다렸다가 커밋 뒤 새 epoch와 비교해 409가 된다. 프로필(level·ais)·이관 영수증은 그대로.
 */
export async function resetProgress(userId: string, hooks: ResetHooks = {}): Promise<{ progressEpoch: number }> {
  return transaction(async (client) => {
    await ensureProfileRow(client, userId);
    await client.query('SELECT progress_epoch FROM profiles WHERE user_id = $1 FOR UPDATE', [userId]);
    if (hooks.afterLock) await hooks.afterLock(client);
    await client.query('DELETE FROM progress WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM quiz_results WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM progress_visits WHERE user_id = $1', [userId]);
    if (hooks.afterDelete) await hooks.afterDelete(client);
    const { rows } = await client.query(
      'UPDATE profiles SET progress_epoch = progress_epoch + 1, started_at = NULL WHERE user_id = $1 RETURNING progress_epoch',
      [userId],
    );
    return { progressEpoch: Number(rows[0].progress_epoch) };
  });
}

/** 409 epoch 불일치 응답 */
export function epochMismatchResponse(m: EpochMismatch): Response {
  return json(409, { error: EPOCH_MISMATCH, progressEpoch: m.progressEpoch });
}

// ---------- 진도 ----------

export async function readProgress(userId: string): Promise<Progress> {
  const { rows } = await query('SELECT lesson_id, seen_at, done_at FROM progress WHERE user_id = $1 ORDER BY lesson_id', [userId]);
  const out: Progress = {};
  for (const r of rows) out[String(r.lesson_id)] = { seenAt: iso(r.seen_at), doneAt: iso(r.done_at) };
  return out;
}

async function progressRow(client: DbClient, userId: string, lessonId: string) {
  const { rows } = await client.query('SELECT seen_at, done_at FROM progress WHERE user_id = $1 AND lesson_id = $2', [userId, lessonId]);
  return { seenAt: iso(rows[0]?.seen_at), doneAt: iso(rows[0]?.done_at) };
}

export type SeenResult = {
  previousSeenAt: string | null;
  progress: { seenAt: string | null; doneAt: string | null };
  startedAt: string | null;
};

/**
 * 레슨을 봤다(잠금 안에서 부른다). 갱신 전 seen_at을 이 방문(visitId)의 첫 판정값으로 남기고(이미 있으면 그대로),
 * 그 방문의 값을 돌려준다. seen_at은 GREATEST로만 바뀌고, started_at은 처음 한 번만 정한다.
 */
export async function markSeen(client: DbClient, userId: string, lessonId: string, visitId: string, now: string): Promise<SeenResult> {
  const before = await progressRow(client, userId, lessonId);
  await client.query(
    `INSERT INTO progress (user_id, lesson_id, seen_at) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, lesson_id) DO UPDATE SET seen_at = GREATEST(progress.seen_at, EXCLUDED.seen_at)`,
    [userId, lessonId, now],
  );
  await client.query(
    `INSERT INTO progress_visits (user_id, lesson_id, visit_id, prev_seen_at, created_at)
     VALUES ($1, $2, $3, $4, clock_timestamp()) ON CONFLICT DO NOTHING`,
    [userId, lessonId, visitId, before.seenAt],
  );
  const { rows } = await client.query(
    'SELECT prev_seen_at FROM progress_visits WHERE user_id = $1 AND lesson_id = $2 AND visit_id = $3',
    [userId, lessonId, visitId],
  );
  await client.query(
    `DELETE FROM progress_visits WHERE user_id = $1 AND lesson_id = $2 AND visit_id NOT IN (
       SELECT visit_id FROM progress_visits WHERE user_id = $1 AND lesson_id = $2
        ORDER BY created_at DESC, visit_id DESC LIMIT $3)`,
    [userId, lessonId, VISITS_PER_LESSON],
  );
  const started = await client.query(
    'UPDATE profiles SET started_at = COALESCE(started_at, $2) WHERE user_id = $1 RETURNING started_at',
    [userId, now],
  );
  return {
    previousSeenAt: iso(rows[0]?.prev_seen_at),
    progress: await progressRow(client, userId, lessonId),
    startedAt: iso(started.rows[0]?.started_at),
  };
}

/** 레슨을 끝냈다(잠금 안에서). done_at은 먼저 끝낸 값을 지킨다(되돌리지 않음). */
export async function markDone(client: DbClient, userId: string, lessonId: string, now: string) {
  await client.query(
    `INSERT INTO progress (user_id, lesson_id, done_at) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, lesson_id) DO UPDATE SET done_at = COALESCE(LEAST(progress.done_at, EXCLUDED.done_at), EXCLUDED.done_at)`,
    [userId, lessonId, now],
  );
  return { progress: await progressRow(client, userId, lessonId) };
}

// ---------- 퀴즈 ----------

export async function readQuiz(userId: string): Promise<QuizResult[]> {
  const { rows } = await query(
    `SELECT client_id, lesson_id, level, correct, total, at FROM quiz_results
      WHERE user_id = $1 AND client_id IS NOT NULL ORDER BY at, client_id`,
    [userId],
  );
  return rows.map((r) => ({
    clientId: String(r.client_id),
    lessonId: String(r.lesson_id),
    level: r.level as QuizResult['level'],
    correct: Number(r.correct),
    total: Number(r.total),
    at: iso(r.at) as string,
  }));
}

/** 퀴즈 결과를 넣는다(잠금 안에서). 같은 clientId는 한 번만(DO NOTHING). 새로 들어간 개수를 돌려준다. */
export async function insertQuiz(client: DbClient, userId: string, items: QuizResult[]): Promise<number> {
  if (items.length === 0) return 0;
  const { rowCount } = await client.query(
    `INSERT INTO quiz_results (user_id, client_id, lesson_id, level, correct, total, at)
     SELECT $1::bigint, * FROM unnest($2::text[], $3::text[], $4::text[], $5::int[], $6::int[], $7::timestamptz[])
     ON CONFLICT (user_id, client_id) DO NOTHING`,
    [
      userId,
      items.map((q) => q.clientId),
      items.map((q) => q.lessonId),
      items.map((q) => q.level),
      items.map((q) => q.correct),
      items.map((q) => q.total),
      items.map((q) => q.at),
    ],
  );
  return rowCount ?? 0;
}

// ---------- 이관 ----------

export type ImportResult = {
  batchId: string;
  profileApplied: boolean;
  progress: number;
  quizAdded: number;
  startedAt: string | null;
};

/**
 * 이관 묶음 하나를 적용한다(잠금 안에서). 같은 batchId 영수증이 있으면 저장된 결과를 그대로 돌려주고 다시 적용하지 않는다.
 * 미래 시각 자르기는 검사 단계에서 끝났고, 첫 처리 결과만 남는다.
 */
export async function applyImport(client: DbClient, userId: string, batch: ImportBatch): Promise<ImportResult> {
  const prior = await client.query('SELECT result FROM import_receipts WHERE user_id = $1 AND batch_id = $2', [userId, batch.batchId]);
  if (prior.rows[0]) return prior.rows[0].result as ImportResult;

  const profileApplied = batch.profile ? await applyProfile(client, userId, batch.profile) : false;
  let startedAt: string | null = null;
  if (batch.startedAt) {
    const { rows } = await client.query(
      `UPDATE profiles SET started_at = LEAST(COALESCE(started_at, $2::timestamptz), $2::timestamptz)
        WHERE user_id = $1 RETURNING started_at`,
      [userId, batch.startedAt],
    );
    startedAt = iso(rows[0]?.started_at);
  } else {
    startedAt = (await readProfileState(userId, client)).startedAt;
  }
  if (batch.progress.length > 0) {
    await client.query(
      `INSERT INTO progress (user_id, lesson_id, seen_at, done_at)
       SELECT $1::bigint, * FROM unnest($2::text[], $3::timestamptz[], $4::timestamptz[])
       ON CONFLICT (user_id, lesson_id) DO UPDATE SET
         seen_at = GREATEST(progress.seen_at, EXCLUDED.seen_at),
         done_at = LEAST(progress.done_at, EXCLUDED.done_at)`,
      [userId, batch.progress.map((p) => p.lessonId), batch.progress.map((p) => p.seenAt), batch.progress.map((p) => p.doneAt)],
    );
  }
  const quizAdded = await insertQuiz(client, userId, batch.quiz);
  const result: ImportResult = { batchId: batch.batchId, profileApplied, progress: batch.progress.length, quizAdded, startedAt };
  await client.query('INSERT INTO import_receipts (user_id, batch_id, result) VALUES ($1, $2, $3::jsonb)', [
    userId,
    batch.batchId,
    JSON.stringify(result),
  ]);
  return result;
}
