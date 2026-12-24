// /api/me/quiz — 퀴즈 결과.
//  GET  : { quiz: QuizResult[], progressEpoch }
//  POST : { ticket, epoch, clientId(UUID), lessonId, level, correct, total, at }. 잠금 계약 안에서 넣고,
//         같은 clientId가 이미 있으면 아무것도 하지 않고 200(재시도 멱등). epoch가 다르면 409.
import { errorResponse, guardMutation, handler, json } from '../../../../lib/auth/http.ts';
import {
  EpochMismatch,
  epochMismatchResponse,
  insertQuiz,
  readProfileState,
  readQuiz,
  requireSession,
  ticketMismatch,
  withProgressLock,
} from '../../../../lib/learner-db.ts';
import { checkEpoch, checkQuizResult } from '../../../../lib/learner-validate.ts';
import { lessonCatalog } from '../../../../lib/lesson-catalog.ts';

export const dynamic = 'force-dynamic';

export const GET = handler('me.quiz', async (req) => {
  const auth = await requireSession(req);
  if ('response' in auth) return auth.response;
  const userId = auth.session.userId;
  const [quiz, state] = await Promise.all([readQuiz(userId), readProfileState(userId)]);
  return json(200, { quiz, progressEpoch: state.progressEpoch });
});

export const POST = handler('me.quiz.post', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const auth = await requireSession(req);
  if ('response' in auth) return auth.response;
  const mismatch = ticketMismatch(guard.body, auth.session);
  if (mismatch) return mismatch;
  const epoch = checkEpoch(guard.body.epoch);
  if (!epoch.ok) return errorResponse(400, epoch.error);
  const result = checkQuizResult(guard.body, lessonCatalog(), Date.now());
  if (!result.ok) return errorResponse(400, result.error);
  const userId = auth.session.userId;
  const out = await withProgressLock(userId, epoch.value, (client) => insertQuiz(client, userId, [result.value]));
  if (out instanceof EpochMismatch) return epochMismatchResponse(out);
  return json(200, { ok: true, added: out > 0, clientId: result.value.clientId });
});
