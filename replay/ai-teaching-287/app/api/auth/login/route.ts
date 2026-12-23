// POST /api/auth/login — 아이디·비밀번호로 로그인한다.
// 아이디가 없거나 비밀번호가 틀려도 같은 문구(아이디 존재 여부를 숨김). 없는 아이디도 더미 검증으로 scrypt를 한 번 돌린다.
import { errorResponse, guardMutation, handler, json, str } from '../../../../lib/auth/http.ts';
import {
  ACCOUNT_MESSAGES as M,
  createSessionIfPasswordUnchanged,
  enforceRateLimit,
  findUserByLoginId,
  limitLoginId,
  publicUser,
} from '../../../../lib/auth/account.ts';
import { LOGIN_ID_RE, PASSWORD_MAX } from '../../../../lib/auth/validate.ts';
import { verifyDummy, verifySecret } from '../../../../lib/auth/password.ts';
import { sessionCookieHeader } from '../../../../lib/auth/session.ts';

export const dynamic = 'force-dynamic';

export const POST = handler('login', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const loginId = limitLoginId(guard.body.loginId);
  const password = str(guard.body.password);
  if (!loginId || !password) return errorResponse(400, M.loginEmpty);
  if (password.length > PASSWORD_MAX) return errorResponse(400, M.passwordTooLong);

  const limited = await enforceRateLimit(req, loginId);
  if (limited) return limited;

  const user = LOGIN_ID_RE.test(loginId) ? await findUserByLoginId(loginId) : null;
  const ok = user ? await verifySecret(password, user.passwordHash) : await verifyDummy(password);
  if (!user || !ok) return errorResponse(401, M.loginFailed);

  // 확인한 해시가 그대로일 때만 세션을 만든다 — 진행 중인 복구·비밀번호 변경이 세션 폐기를 건너뛰지 못하게.
  const session = await createSessionIfPasswordUnchanged(user.id, user.passwordHash);
  if (!session) return errorResponse(401, M.loginFailed);
  return json(200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookieHeader(session.token) });
});
