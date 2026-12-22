// POST /api/admin/users/[id]/reset-password — 관리자가 일반 사용자의 비밀번호를 임시 비밀번호로 초기화한다.
// 순서: guardMutation(같은 출처 403 → JSON 415 → 크기·본문 413·400) → requireAdminRequest(관리자가 아니면 404, DB 쓰기 없음)
// → resetUserPassword(lib/admin-reset.ts: 대상 없음 404, 관리자 대상 403, 한 트랜잭션에서 password_hash 갱신 + 세션 모두 삭제)
// → 커밋 뒤에만 200 { temporaryPassword }(Cache-Control: no-store)를 이 응답에 한 번. 평문은 DB·로그·재조회 API 어디에도 없어요.
// ADMIN_ROUTES(lib/admin.ts)의 POST 항목이에요.
import { adminNotFoundResponse, requireAdminRequest } from '../../../../../../lib/admin.ts';
import { RESET_MESSAGES, resetUserPassword } from '../../../../../../lib/admin-reset.ts';
import { errorResponse, guardMutation, handler, json } from '../../../../../../lib/auth/http.ts';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx): Promise<Response> {
  return handler('admin-reset-password', async (r) => {
    const guard = await guardMutation(r);
    if ('response' in guard) return guard.response;
    const admin = await requireAdminRequest(r);
    if ('response' in admin) return admin.response;

    const { id } = await ctx.params;
    const outcome = await resetUserPassword(String(id ?? ''));
    if (!outcome.ok) {
      return outcome.reason === 'admin_target' ? errorResponse(403, RESET_MESSAGES.adminTarget) : adminNotFoundResponse();
    }
    return json(200, { temporaryPassword: outcome.temporaryPassword });
  })(req);
}
