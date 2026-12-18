// 계정 API가 함께 쓰는 작은 도우미(서버 전용). next/headers는 쓰지 않는다.
import { query, transaction } from '../db.ts';
import { createSession } from './session.ts';
import type { CreatedSession } from './session.ts';
import { attemptKeys, checkAndRecord, clientAddress } from './rate-limit.ts';
import { tooManyResponse } from './http.ts';
import { normalizeLoginId } from './validate.ts';

/** 계정 API 오류 문구(학습자에게 보이므로 해요체). 존재 여부를 숨기려고 실패 문구는 하나로 둔다. */
export const ACCOUNT_MESSAGES = Object.freeze({
  termsRequired: '이용약관과 개인정보 처리방침에 동의해 주세요.',
  loginIdTaken: '이미 쓰고 있는 아이디예요. 다른 아이디를 골라 주세요.',
  loginEmpty: '아이디와 비밀번호를 입력해 주세요.',
  loginFailed: '아이디 또는 비밀번호가 맞지 않아요.',
  recoverEmpty: '아이디와 복구 코드를 입력해 주세요.',
  recoverFailed: '아이디 또는 복구 코드가 맞지 않아요.',
  currentPasswordEmpty: '지금 비밀번호를 입력해 주세요.',
  currentPasswordWrong: '지금 비밀번호가 맞지 않아요.',
  passwordEmpty: '비밀번호를 입력해 주세요.',
  passwordWrong: '비밀번호가 맞지 않아요.',
  passwordTooLong: '비밀번호는 128자까지 쓸 수 있어요.',
  nothingToChange: '바꿀 내용을 넣어 주세요.',
});

/** 시도 제한 키에 쓰는 아이디(정규화, 길이 제한 — 이상한 입력으로 큰 키를 만들지 못하게). */
export function limitLoginId(input: unknown): string {
  return normalizeLoginId(input).slice(0, 64);
}

/**
 * 아이디 키 + 주소 키(x-forwarded-for 첫 값, 없으면 생략)로 시도 제한을 판정·기록한다.
 * 막히면 429 Response, 통과하면 null. scrypt보다 먼저 부른다.
 */
export async function enforceRateLimit(req: Request, loginId: string): Promise<Response | null> {
  const result = await checkAndRecord(attemptKeys(loginId, clientAddress(req.headers)));
  return result.allowed ? null : tooManyResponse(result.retryAfterSec);
}

export type UserSecrets = {
  id: string;
  loginId: string;
  displayName: string;
  passwordHash: string;
  recoveryHash: string;
};

/** 아이디로 사용자 행을 읽는다(해시 포함 — 응답에 넣지 않는다). */
export async function findUserByLoginId(loginId: string): Promise<UserSecrets | null> {
  const { rows } = await query(
    'SELECT id, login_id, display_name, password_hash, recovery_hash FROM users WHERE login_id = $1',
    [loginId],
  );
  return rows[0] ? toSecrets(rows[0]) : null;
}

export async function findUserById(id: string): Promise<UserSecrets | null> {
  const { rows } = await query(
    'SELECT id, login_id, display_name, password_hash, recovery_hash FROM users WHERE id = $1',
    [id],
  );
  return rows[0] ? toSecrets(rows[0]) : null;
}

function toSecrets(row: Record<string, unknown>): UserSecrets {
  return {
    id: String(row.id),
    loginId: String(row.login_id),
    displayName: String(row.display_name),
    passwordHash: String(row.password_hash),
    recoveryHash: String(row.recovery_hash),
  };
}

/** 응답에 넣는 사용자 정보(해시·토큰·내부 번호 없음). */
export function publicUser(u: { loginId: string; displayName: string }): { loginId: string; displayName: string } {
  return { loginId: u.loginId, displayName: u.displayName };
}

/**
 * 로그인 세션을 '확인한 비밀번호 해시가 아직 그대로일 때만' 만든다.
 * 한 트랜잭션에서 users 행을 FOR UPDATE로 잠그고 password_hash를 다시 읽어 비교한 뒤 세션을 넣는다.
 * 복구·비밀번호 변경은 같은 행을 UPDATE하므로(행 잠금) 둘은 순서대로만 일어난다:
 * - 복구·변경이 먼저 커밋 → 여기서 해시가 달라 null(세션 없음).
 * - 로그인이 먼저 커밋 → 복구·변경 트랜잭션의 세션 삭제가 이 세션도 지운다.
 * 사용자가 사라졌으면(탈퇴) null.
 */
export async function createSessionIfPasswordUnchanged(
  userId: string,
  readPasswordHash: string,
): Promise<CreatedSession | null> {
  return transaction(async (client) => {
    const { rows } = await client.query('SELECT password_hash FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (!rows[0] || String(rows[0].password_hash) !== readPasswordHash) return null;
    return createSession(userId, client);
  });
}

/** 조건부 갱신이 0행일 때 트랜잭션을 되돌리려고 던지는 표시용 오류. */
export class StaleSecretError extends Error {
  constructor() {
    super('stale secret');
    this.name = 'StaleSecretError';
  }
}
