// POST /api/admin/feedback/[id]/handled — 관리자가 의견 하나를 '처리 완료'로 표시한다.
// 순서: guardMutation(같은 출처 403 → JSON 415 → 크기·본문 413·400) → requireAdminRequest(관리자가 아니면 404, DB 쓰기 없음)
// → markFeedbackHandled(lib/admin-feedback.ts: handled_at = COALESCE(handled_at, now()) — 다시 눌러도 처음 시각 유지,
//    그 행의 handled_at만 바꾸고 다른 열·다른 행은 그대로) → 200 { id, handledAt }(no-store). 없는 의견·틀린 id는 404.
// ADMIN_ROUTES(lib/admin.ts)의 POST 항목이에요.
import { requireAdminRequest } from '../../../../../../lib/admin.ts';
import { FEEDBACK_HANDLED_MESSAGES, markFeedbackHandled } from '../../../../../../lib/admin-feedback.ts';
import { errorResponse, guardMutation, handler, json } from '../../../../../../lib/auth/http.ts';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx): Promise<Response> {
  return handler('admin-feedback-handled', async (r) => {
    const guard = await guardMutation(r);
    if ('response' in guard) return guard.response;
    const admin = await requireAdminRequest(r);
    if ('response' in admin) return admin.response;

    const { id } = await ctx.params;
    const done = await markFeedbackHandled(String(id ?? ''));
    if (!done) return errorResponse(404, FEEDBACK_HANDLED_MESSAGES.notFound);
    return json(200, done);
  })(req);
}
