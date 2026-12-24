// /api/feedback — 의견 보내기(로그인 없이 가능).
//  POST : { kind, body, page, lessonId?, level?, ai? }
//         같은 출처·JSON·크기 검사(guardMutation) → 값 검사(lib/feedback.ts, 틀리면 400)
//         → 세션 확인(있으면 user_id, 없거나 만료면 null) → 피드백 전용 시도 제한(10분 10회, 넘으면 429)
//         → feedback 행 저장. 응답은 201 { ok: true }만(본문을 되돌려 주지 않음), no-store.
// 로그에는 본문을 남기지 않는다(handler는 오류 이름만 남김).
import { query } from '../../../lib/db.ts';
import { errorResponse, guardMutation, handler, json, tooManyResponse } from '../../../lib/auth/http.ts';
import { checkAndRecord, clientAddress } from '../../../lib/auth/rate-limit.ts';
import { readSession, readSessionToken } from '../../../lib/auth/session.ts';
import { FEEDBACK_MAX_BYTES, checkFeedback, feedbackAttemptKeys } from '../../../lib/feedback.ts';
import { lessonCatalog, providerList } from '../../../lib/lesson-catalog.ts';

export const dynamic = 'force-dynamic';

function aiIds(): string[] {
  const list = providerList();
  if (!Array.isArray(list)) return [];
  return list.map((p) => (p && typeof p === 'object' ? (p as { ai?: unknown }).ai : null)).filter((x): x is string => typeof x === 'string');
}

export const POST = handler('feedback.post', async (req) => {
  const guard = await guardMutation(req, { maxBytes: FEEDBACK_MAX_BYTES });
  if ('response' in guard) return guard.response;
  const checked = checkFeedback(guard.body, { lessonIds: lessonCatalog(), aiIds: aiIds() });
  if (!checked.ok) return errorResponse(400, checked.error);

  const cookie = req.headers.get('cookie');
  const session = readSessionToken(cookie) ? await readSession(cookie) : null;
  const userId = session ? session.userId : null;

  const limited = await checkAndRecord(feedbackAttemptKeys(clientAddress(req.headers), userId));
  if (!limited.allowed) return tooManyResponse(limited.retryAfterSec);

  const f = checked.value;
  await query(
    `INSERT INTO feedback (user_id, kind, body, page, lesson_id, level, ai)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [userId, f.kind, f.body, f.page, f.lessonId, f.level, f.ai],
  );
  return json(201, { ok: true });
});
