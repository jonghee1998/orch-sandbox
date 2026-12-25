// 관리자가 일반 사용자의 비밀번호를 임시 비밀번호로 초기화(서버 전용).
// POST /api/admin/users/[id]/reset-password가 guardMutation → requireAdminRequest를 통과한 뒤에만 불러요.
//
// 순서(app/api/auth/recover/route.ts와 같은 모양):
//   ① 대상 읽기(없거나 id 모양이 틀리면 'not_found') · 관리자 아이디(isAdminLoginId 또는 admin_issued_at)면 'admin_target'
//   ② 임시 비밀번호를 crypto 무작위로 만들고 hashSecret으로 트랜잭션 밖에서 해시
//   ③ 한 트랜잭션: users 행 FOR UPDATE → 관리자 여부 다시 확인 → password_hash 갱신 + destroyAllSessions(대상)
//      어느 하나라도 실패하면 ROLLBACK(비밀번호 그대로, 세션 그대로)
//   ④ 커밋 뒤에만 평문을 돌려줘요. 호출한 쪽은 그 응답에 한 번만 넣고 DB·로그·재조회 어디에도 남기지 않아요.
// 동시 로그인: 로그인은 createSessionIfPasswordUnchanged(lib/auth/account.ts)로 같은 행을 FOR UPDATE로 잠그고
// 해시를 다시 비교하므로, 초기화가 먼저 커밋되면 그 로그인은 세션을 못 만들고, 로그인이 먼저면 여기서 그 세션이 지워져요.
// 정책: 임시 비밀번호는 만료 없음(사용자가 /me에서 바꿈), 복구 코드(recovery_hash)는 그대로 둬요.
import { randomBytes } from 'node:crypto';
import { query, transaction, type DbClient } from './db.ts';
import { isAdminLoginId } from './admin.ts';
import { ADMIN_USER_ID_RE } from './admin-progress.ts';
import { hashSecret } from './auth/password.ts';
import { RECOVERY_ALPHABET } from './auth/recovery.ts';
import { destroyAllSessions } from './auth/session.ts';

/** 임시 비밀번호 길이. 복구 코드와 같은 헷갈리지 않는 32글자(0·O·1·I 없음)에서 16자(80비트). */
export const TEMP_PASSWORD_LENGTH = 16;
export const TEMP_PASSWORD_RE = new RegExp(`^[${RECOVERY_ALPHABET}]{${TEMP_PASSWORD_LENGTH}}$`);

/** 무작위 임시 비밀번호 16자(하이픈 없음 — 로그인 칸에 그대로 넣어요). 32글자라 바이트 하위 5비트를 편향 없이 써요. */
export function generateTemporaryPassword(): string {
  const bytes = randomBytes(TEMP_PASSWORD_LENGTH);
  let out = '';
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i++) out += RECOVERY_ALPHABET[bytes[i] & 31];
  return out;
}

export type ResetOutcome =
  | { ok: true; temporaryPassword: string; sessionsRemoved: number }
  | { ok: false; reason: 'not_found' | 'admin_target' };

/** 트랜잭션 안에서 세션을 지우는 함수(테스트가 실패를 일으켜 롤백을 확인하려고 바꿔 끼워요). */
export type DestroySessions = (userId: string, client: DbClient) => Promise<number>;

/** 초기화 API 오류 문구(관리자 화면에 보여요, 해요체). */
export const RESET_MESSAGES = Object.freeze({
  adminTarget: '관리자 계정은 여기서 초기화할 수 없어요. 운영자가 발급 스크립트(--reset)로 다시 만들어요.',
});

/** 트랜잭션 안에서 대상이 관리자로 바뀐 걸 알았을 때 되돌리려고 던지는 표시용 오류. */
class AdminTargetError extends Error {
  constructor() {
    super('admin target');
    this.name = 'AdminTargetError';
  }
}

const isAdminTarget = (row: Record<string, unknown>): boolean =>
  row.admin_issued_at != null || isAdminLoginId(row.login_id);

/**
 * 대상 사용자의 비밀번호를 임시 비밀번호로 바꾸고 그 사용자의 세션을 모두 지워요(한 트랜잭션).
 * 관리자 가드를 통과한 요청에서만 불러요. 평문은 돌려주는 값에만 있어요.
 */
export async function resetUserPassword(
  targetId: string,
  opts: { destroySessions?: DestroySessions } = {},
): Promise<ResetOutcome> {
  if (typeof targetId !== 'string' || !ADMIN_USER_ID_RE.test(targetId)) return { ok: false, reason: 'not_found' };
  const { rows } = await query('SELECT id, login_id, admin_issued_at FROM users WHERE id = $1', [targetId]);
  const target = rows[0];
  if (!target) return { ok: false, reason: 'not_found' };
  // 관리자 계정은 여기서 초기화하지 않아요(발급 스크립트 --reset으로만).
  if (isAdminTarget(target)) return { ok: false, reason: 'admin_target' };

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashSecret(temporaryPassword); // 연결을 오래 잡지 않게 트랜잭션 밖에서
  const destroy = opts.destroySessions ?? ((id: string, client: DbClient) => destroyAllSessions(id, client));

  try {
    const removed = await transaction(async (client) => {
      const locked = await client.query('SELECT id, login_id, admin_issued_at FROM users WHERE id = $1 FOR UPDATE', [targetId]);
      const row = locked.rows[0];
      if (!row) return null; // 그사이 탈퇴 — 바꿀 것 없음
      if (isAdminTarget(row)) throw new AdminTargetError();
      await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [targetId, passwordHash]);
      return destroy(targetId, client);
    });
    if (removed === null) return { ok: false, reason: 'not_found' };
    return { ok: true, temporaryPassword, sessionsRemoved: removed };
  } catch (err) {
    if (err instanceof AdminTargetError) return { ok: false, reason: 'admin_target' };
    throw err;
  }
}
