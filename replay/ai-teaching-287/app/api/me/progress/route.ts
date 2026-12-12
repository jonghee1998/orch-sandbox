// /api/me/progress — 레슨 진도.
//  GET  : { progress: { lessonId: {seenAt, doneAt} }, progressEpoch, startedAt }
//  POST : { ticket, lessonId, seen:true, visitId(UUID), epoch } 또는 { ticket, lessonId, done:true, epoch }. 시각은 서버 시각.
//         잠금 계약(lib/learner-db.ts withProgressLock) 안에서 쓴다. epoch가 다르면 409 {error:'epoch_mismatch', progressEpoch}.
//         seen: seen_at은 GREATEST, 이 방문(visitId)의 첫 판정값을 previousSeenAt으로 돌려준다(재시도도 같은 값).
//         done: done_at은 먼저 끝낸 값을 지킨다.
import { errorResponse, guardMutation, handler, json } from '../../../../lib/auth/http.ts';
import {
  EpochMismatch,
  epochMismatchResponse,
  markDone,
  markSeen,
  readProfileState,
  readProgress,
  requireSession,
  ticketMismatch,
  withProgressLock,
} from '../../../../lib/learner-db.ts';
import { LEARNER_MESSAGES, checkEpoch, checkLessonId, isUuid } from '../../../../lib/learner-validate.ts';
import { lessonCatalog } from '../../../../lib/lesson-catalog.ts';

export const dynamic = 'force-dynamic';

export const GET = handler('me.progress', async (req) => {
  const auth = await requireSession(req);
  if ('response' in auth) return auth.response;
  const userId = auth.session.userId;
  const [progress, state] = await Promise.all([readProgress(userId), readProfileState(userId)]);
  return json(200, { progress, progressEpoch: state.progressEpoch, startedAt: state.startedAt });
});

export const POST = handler('me.progress.post', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const auth = await requireSession(req);
  if ('response' in auth) return auth.response;
  const mismatch = ticketMismatch(guard.body, auth.session);
  if (mismatch) return mismatch;
  const { body } = guard;
  const lesson = checkLessonId(body.lessonId, lessonCatalog());
  if (!lesson.ok) return errorResponse(400, lesson.error);
  const epoch = checkEpoch(body.epoch);
  if (!epoch.ok) return errorResponse(400, epoch.error);
  const seen = body.seen === true;
  const done = body.done === true;
  if (seen === done) return errorResponse(400, LEARNER_MESSAGES.badProgress);
  if (seen && !isUuid(body.visitId)) return errorResponse(400, LEARNER_MESSAGES.badVisit);
  const visitId = seen ? (body.visitId as string).toLowerCase() : '';
  const userId = auth.session.userId;

  const out = await withProgressLock(userId, epoch.value, (client, now) =>
    seen ? markSeen(client, userId, lesson.value, visitId, now) : markDone(client, userId, lesson.value, now),
  );
  if (out instanceof EpochMismatch) return epochMismatchResponse(out);
  return json(200, { lessonId: lesson.value, ...out });
});
