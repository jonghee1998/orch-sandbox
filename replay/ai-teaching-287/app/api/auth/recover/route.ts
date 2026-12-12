// POST /api/auth/recover — 아이디·복구 코드·새 비밀번호로 비밀번호를 다시 정한다.
// 순서: 시도 제한 → 사용자 읽기·복구 코드 검증(없는 아이디는 더미 검증) → 새 해시 두 개를 트랜잭션 밖에서 생성 →
// 한 트랜잭션에서 'recovery_hash = 읽은 값'일 때만 갱신(0행이면 ROLLBACK, 같은 실패 문구 — 같은 코드는 한 번만 소비)
// + 그 사용자의 세션 모두 삭제 + 새 세션 행 생성 → 커밋 뒤 Set-Cookie 발급, 새 복구 코드 평문을 이 응답에 한 번만.
import { transaction } from '../../../../lib/db.ts';
import { errorResponse, guardMutation, handler, json, str } from '../../../../lib/auth/http.ts';
import {
  ACCOUNT_MESSAGES as M,
  StaleSecretError,
  enforceRateLimit,
  findUserByLoginId,
  limitLoginId,
  publicUser,
} from '../../../../lib/auth/account.ts';
import { LOGIN_ID_RE, validatePassword } from '../../../../lib/auth/validate.ts';
import { hashSecret, verifyDummy } from '../../../../lib/auth/password.ts';
import {
  generateRecoveryCode,
  hashRecoveryCode,
  normalizeRecoveryCode,
  verifyRecoveryCode,
} from '../../../../lib/auth/recovery.ts';
import { createSession, destroyAllSessions, sessionCookieHeader } from '../../../../lib/auth/session.ts';

export const dynamic = 'force-dynamic';

export const POST = handler('recover', async (req) => {
  const guard = await guardMutation(req);
  if ('response' in guard) return guard.response;
  const { body } = guard;
  const loginId = limitLoginId(body.loginId);
  const code = str(body.recoveryCode);
  if (!loginId || !code.trim()) return errorResponse(400, M.recoverEmpty);
  const pw = validatePassword(body.newPassword);
  if (!pw.ok) return errorResponse(400, pw.error);

  const limited = await enforceRateLimit(req, loginId);
  if (limited) return limited;

  const user = LOGIN_ID_RE.test(loginId) ? await findUserByLoginId(loginId) : null;
  // 코드 모양이 틀린 경우도 더미 검증으로 scrypt를 한 번 돌린다(응답 시간으로 아이디 존재를 알 수 없게).
  const normalized = normalizeRecoveryCode(code);
  const ok = user && normalized ? await verifyRecoveryCode(normalized, user.recoveryHash) : await verifyDummy(code);
  if (!user || !ok) return errorResponse(401, M.recoverFailed);

  const newRecoveryCode = generateRecoveryCode();
  const [passwordHash, recoveryHash] = await Promise.all([hashSecret(pw.value), hashRecoveryCode(newRecoveryCode)]);

  let session;
  try {
    session = await transaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE users SET password_hash = $2, recovery_hash = $3
          WHERE id = $1 AND recovery_hash = $4 RETURNING id`,
        [user.id, passwordHash, recoveryHash, user.recoveryHash],
      );
      if (!rows[0]) throw new StaleSecretError(); // 다른 요청이 이미 이 코드를 썼다 → ROLLBACK
      await destroyAllSessions(user.id, client);
      // 새 세션도 같은 트랜잭션(행 잠금 중)에서 만든다 — 뒤따르는 복구·변경의 세션 폐기와 순서가 꼬이지 않게.
      return createSession(user.id, client);
    });
  } catch (err) {
    if (err instanceof StaleSecretError) return errorResponse(401, M.recoverFailed);
    throw err;
  }

  return json(
    200,
    { user: publicUser(user), recoveryCode: newRecoveryCode },
    { 'Set-Cookie': sessionCookieHeader(session.token) },
  );
});
