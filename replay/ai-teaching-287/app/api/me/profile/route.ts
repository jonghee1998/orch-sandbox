// /api/me/profile — 내 설정(수준·내 AI 구성)과 진도 세대·학습 시작 시각, 세션 티켓.
//  GET : { profile, progressEpoch, startedAt, loginId, sessionTicket }. 로그인 전이면 401.
//        profile은 행이 없거나 level이 NULL이면 null. progressEpoch는 행이 있으면 그 값(없으면 0).
//  PUT : { ticket, profile:{level, ais, updatedAt} }. 새 updatedAt이 서버 값보다 늦을 때만 바꾸고(동률은 서버 유지)
//        지금 값을 돌려준다. started_at은 건드리지 않는다. ticket이 지금 세션과 다르면 409 account_mismatch.
import { errorResponse, guardMutation, handler, json } from '../../../../lib/auth/http.ts';
import { sessionTicket } from '../../../../lib/auth/ticket.ts';
import { putProfile, readProfileState, requireSession, ticketMismatch } from '../../../../lib/learner-db.ts';
import { checkLearnerProfile } from '../../../../lib/learner-validate.ts';
import { providerList } from '../../../../lib/lesson-catalog.ts';

export const dynamic = 'force-dynamic';

export const GET = handler('me.profile', async (req) => {
  const auth = await requireSession(req);
  if ('response' in auth) return auth.response;
  const { session } = auth;
  const state = await readProfileState(session.userId);
  return json(200, { ...state, loginId: session.loginId, sessionTicket: sessionTicket(session.tokenHash) });
});

export const PUT = handler('me.profile.put', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const auth = await requireSession(req);
  if ('response' in auth) return auth.response;
  const mismatch = ticketMismatch(guard.body, auth.session);
  if (mismatch) return mismatch;
  const p = checkLearnerProfile(guard.body.profile, providerList(), Date.now());
  if (!p.ok) return errorResponse(400, p.error);
  const state = await putProfile(auth.session.userId, p.value);
  return json(200, state);
});
