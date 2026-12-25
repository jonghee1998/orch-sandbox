// /api/auth/me — 내 정보.
//  GET    : 쿠키가 없으면 DB에 닿지 않고 200 { user: null }. 무효·만료 세션이면 200 { user: null } + 쿠키 삭제.
//           세션이 맞으면 { user, admin } — admin은 발급된 관리자(lib/admin.ts isAdminSession)만 true, 그 밖은 false.
//  PATCH  : 이름 바꾸기(displayName) / 비밀번호 바꾸기(currentPassword + newPassword).
//           비밀번호를 바꾸면 'password_hash = 읽은 값'일 때만 갱신하고, 같은 트랜잭션에서
//           지금 세션을 뺀 다른 세션을 모두 지운다(다른 기기는 로그아웃, 지금 기기는 유지).
//  DELETE : 탈퇴(password 확인). 한 트랜잭션에서 users 행 삭제(세션·진도·퀴즈·프로필은 cascade,
//           의견은 작성자 연결만 끊김)와 'id:<아이디>' 시도 기록 삭제. 응답은 쿠키 삭제.
import { query, transaction } from '../../../../lib/db.ts';
import { MESSAGES, errorResponse, guardMutation, handler, json, str } from '../../../../lib/auth/http.ts';
import {
  ACCOUNT_MESSAGES as M,
  StaleSecretError,
  enforceRateLimit,
  findUserById,
  publicUser,
} from '../../../../lib/auth/account.ts';
import { PASSWORD_MAX, validateDisplayName, validatePassword } from '../../../../lib/auth/validate.ts';
import { hashSecret, verifySecret } from '../../../../lib/auth/password.ts';
import { clearIdAttempts } from '../../../../lib/auth/rate-limit.ts';
import { clearSessionCookieHeader, destroyOtherSessions, readSession, readSessionToken } from '../../../../lib/auth/session.ts';
import { isAdminLoginId, isAdminSession, readAdminSession } from '../../../../lib/admin.ts';

export const dynamic = 'force-dynamic';

export const GET = handler('me', async (req) => {
  const cookie = req.headers.get('cookie');
  if (!readSessionToken(cookie)) return json(200, { user: null });
  const session = await readSession(cookie);
  if (!session) return json(200, { user: null }, { 'Set-Cookie': clearSessionCookieHeader() });
  return json(200, { user: publicUser(session), admin: await isAdminViewer(session.loginId, cookie) });
});

/**
 * 상단 바 '관리' 링크용 판정. 설정 목록(ADMIN_LOGIN_IDS)에 없는 아이디는 DB에 더 묻지 않고 false,
 * 목록에 있으면 읽기 전용 관리자 세션 조회 + isAdminSession(발급 표시 admin_issued_at까지)으로 정해요.
 */
async function isAdminViewer(loginId: string, cookie: string | null): Promise<boolean> {
  if (!isAdminLoginId(loginId)) return false;
  return isAdminSession(await readAdminSession(cookie));
}

/** 비밀번호 입력 형식 검사(확인용 — 길이 하한은 보지 않음). */
function checkGivenPassword(v: unknown, emptyMessage: string): { ok: true; value: string } | { ok: false; res: Response } {
  const s = str(v);
  if (!s) return { ok: false, res: errorResponse(400, emptyMessage) };
  if (s.length > PASSWORD_MAX) return { ok: false, res: errorResponse(400, M.passwordTooLong) };
  return { ok: true, value: s };
}

export const PATCH = handler('me.patch', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const { body } = guard;
  const session = await readSession(req.headers.get('cookie'));
  if (!session) return errorResponse(401, MESSAGES.loginRequired);

  const wantsName = body.displayName !== undefined;
  const wantsPassword = body.newPassword !== undefined;
  if (!wantsName && !wantsPassword) return errorResponse(400, M.nothingToChange);

  let newName: string | null = null;
  if (wantsName) {
    const name = validateDisplayName(body.displayName);
    if (!name.ok) return errorResponse(400, name.error);
    newName = name.value;
  }

  if (!wantsPassword) {
    await query('UPDATE users SET display_name = $2 WHERE id = $1', [session.userId, newName]);
    return json(200, { user: publicUser({ loginId: session.loginId, displayName: newName as string }) });
  }

  const pw = validatePassword(body.newPassword);
  if (!pw.ok) return errorResponse(400, pw.error);
  const current = checkGivenPassword(body.currentPassword, M.currentPasswordEmpty);
  if (!current.ok) return current.res;

  const limited = await enforceRateLimit(req, session.loginId);
  if (limited) return limited;

  const user = await findUserById(session.userId);
  if (!user) return errorResponse(401, MESSAGES.loginRequired);
  if (!(await verifySecret(current.value, user.passwordHash))) return errorResponse(401, M.currentPasswordWrong);

  const passwordHash = await hashSecret(pw.value);
  try {
    await transaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE users SET password_hash = $2, display_name = COALESCE($4, display_name)
          WHERE id = $1 AND password_hash = $3 RETURNING id`,
        [user.id, passwordHash, user.passwordHash, newName],
      );
      if (!rows[0]) throw new StaleSecretError(); // 그사이 다른 요청이 비밀번호를 바꿨다 → ROLLBACK
      await destroyOtherSessions(user.id, session.tokenHash, client);
    });
  } catch (err) {
    if (err instanceof StaleSecretError) return errorResponse(401, M.currentPasswordWrong);
    throw err;
  }
  return json(200, { user: publicUser({ loginId: user.loginId, displayName: newName ?? user.displayName }) });
});

export const DELETE = handler('me.delete', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const session = await readSession(req.headers.get('cookie'));
  if (!session) return errorResponse(401, MESSAGES.loginRequired);
  const given = checkGivenPassword(guard.body.password, M.passwordEmpty);
  if (!given.ok) return given.res;

  const limited = await enforceRateLimit(req, session.loginId);
  if (limited) return limited;

  const user = await findUserById(session.userId);
  if (!user) return errorResponse(401, MESSAGES.loginRequired);
  if (!(await verifySecret(given.value, user.passwordHash))) return errorResponse(401, M.passwordWrong);

  try {
    await transaction(async (client) => {
      const { rows } = await client.query(
        'DELETE FROM users WHERE id = $1 AND password_hash = $2 RETURNING id',
        [user.id, user.passwordHash],
      );
      if (!rows[0]) throw new StaleSecretError();
      await clearIdAttempts(user.loginId, client);
    });
  } catch (err) {
    if (err instanceof StaleSecretError) return errorResponse(401, M.passwordWrong);
    throw err;
  }
  return json(200, { ok: true }, { 'Set-Cookie': clearSessionCookieHeader() });
});
