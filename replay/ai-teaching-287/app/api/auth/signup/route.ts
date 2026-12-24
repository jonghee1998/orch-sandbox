// POST /api/auth/signup — 이름·아이디·비밀번호·약관 동의로 계정을 만든다.
// 응답: 201 { user, recoveryCode } + 세션 쿠키. 복구 코드 평문은 이 응답에 딱 한 번만 담는다.
import { transaction } from '../../../../lib/db.ts';
import { errorResponse, guardMutation, handler, json } from '../../../../lib/auth/http.ts';
import { ACCOUNT_MESSAGES as M, enforceRateLimit, publicUser } from '../../../../lib/auth/account.ts';
import {
  RESERVED_LOGIN_ID_MESSAGE,
  validateDisplayName,
  validateLoginId,
  validatePassword,
} from '../../../../lib/auth/validate.ts';
import { isAdminLoginId } from '../../../../lib/admin.ts';
import { hashSecret } from '../../../../lib/auth/password.ts';
import { generateRecoveryCode, hashRecoveryCode } from '../../../../lib/auth/recovery.ts';
import { createSession, sessionCookieHeader } from '../../../../lib/auth/session.ts';

export const dynamic = 'force-dynamic';

export const POST = handler('signup', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const { body } = guard;

  const name = validateDisplayName(body.displayName);
  if (!name.ok) return errorResponse(400, name.error);
  const id = validateLoginId(body.loginId);
  if (!id.ok) return errorResponse(400, id.error);
  // 관리자 아이디(ADMIN_LOGIN_IDS)는 공개 가입으로 만들 수 없다 — 운영자 발급 스크립트로만(scripts/admin-account.mjs).
  // 정규화한 아이디로 비교하고, 금칙어와 같은 문구로 거부한다(DB·시도 제한 전에).
  if (isAdminLoginId(id.value)) return errorResponse(400, RESERVED_LOGIN_ID_MESSAGE);
  const pw = validatePassword(body.password);
  if (!pw.ok) return errorResponse(400, pw.error);
  if (body.agreeTerms !== true) return errorResponse(400, M.termsRequired);

  const limited = await enforceRateLimit(req, id.value);
  if (limited) return limited;

  // 해시는 트랜잭션 밖에서 미리 만든다(연결을 오래 잡지 않게).
  const recoveryCode = generateRecoveryCode();
  const [passwordHash, recoveryHash] = await Promise.all([hashSecret(pw.value), hashRecoveryCode(recoveryCode)]);

  const created = await transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO users (login_id, display_name, password_hash, recovery_hash, terms_agreed_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (login_id) DO NOTHING
       RETURNING id`,
      [id.value, name.value, passwordHash, recoveryHash],
    );
    if (!rows[0]) return null;
    return createSession(String(rows[0].id), client);
  });
  if (!created) return errorResponse(409, M.loginIdTaken);

  return json(
    201,
    { user: publicUser({ loginId: id.value, displayName: name.value }), recoveryCode },
    { 'Set-Cookie': sessionCookieHeader(created.token) },
  );
});
