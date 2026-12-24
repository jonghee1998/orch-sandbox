// POST /api/me/progress/reset — 내 정보 '진도 처음부터 다시'. 회원 탈퇴(DELETE /api/auth/me)와 별개 계약.
// 본문: { confirm:true, ticket }. 같은 출처·JSON만·no-store(lib/auth/http.ts). 사용자는 세션 쿠키로만 정한다.
// ticket이 지금 세션과 다르면 409 account_mismatch(아무것도 지우지 않음). confirm이 true가 아니면 400.
// 한 트랜잭션에서 잠금 계약 순서로 이 사용자의 progress·quiz_results·progress_visits를 지우고
// progress_epoch+1, started_at := NULL(lib/learner-db.ts resetProgress). 응답: 200 { progressEpoch, startedAt:null }.
import { errorResponse, guardMutation, handler, json } from '../../../../../lib/auth/http.ts';
import { requireSession, resetProgress, ticketMismatch } from '../../../../../lib/learner-db.ts';
import { LEARNER_MESSAGES } from '../../../../../lib/learner-validate.ts';

export const dynamic = 'force-dynamic';

export const POST = handler('me.progress.reset', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const auth = await requireSession(req);
  if ('response' in auth) return auth.response;
  const mismatch = ticketMismatch(guard.body, auth.session);
  if (mismatch) return mismatch;
  if (guard.body.confirm !== true) return errorResponse(400, LEARNER_MESSAGES.badReset);
  const out = await resetProgress(auth.session.userId);
  return json(200, { progressEpoch: out.progressEpoch, startedAt: null });
});
