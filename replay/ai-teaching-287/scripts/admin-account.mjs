// 관리자 계정 발급 스크립트(운영자가 자기 컴퓨터에서만 실행).
//
// 사용법(운영자 터미널, 값은 저장소·로그·이슈에 남기지 않음):
//   DATABASE_URL=... ADMIN_LOGIN_IDS=... npm run admin-account -- <아이디>          # 처음 발급
//   DATABASE_URL=... ADMIN_LOGIN_IDS=... npm run admin-account -- <아이디> --reset  # 발급된 관리자 비밀번호·복구 코드 다시 만들기
//
// 규칙
// - 아이디는 ADMIN_LOGIN_IDS에 있어야 해요(정규화 후 비교).
// - 계정이 없으면 만들고 admin_issued_at=now(). 무작위 비밀번호·복구 코드는 scrypt 해시만 저장하고,
//   평문은 운영자 터미널에 한 번만 출력해요.
// - 같은 아이디의 계정이 있는데 admin_issued_at이 비어 있으면(공개 가입으로 먼저 만들어진 일반 계정)
//   아무것도 바꾸지 않고 거부해요. 일반 계정을 관리자로 올리는 옵션은 없어요 — 새 아이디를 골라요.
// - 발급된 관리자 계정은 --reset일 때만 비밀번호·복구 코드를 새로 만들고 세션을 모두 지워요(한 트랜잭션).
// - 탈퇴로 지워진 관리자 아이디는 공개 가입으로 다시 만들 수 없고(가입 예약), 이 스크립트로만 다시 발급해요.
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { closeDb, transaction } from '../lib/db.ts';
import { isAdminLoginId } from '../lib/admin.ts';
import { LOGIN_ID_RE, normalizeLoginId } from '../lib/auth/validate.ts';
import { hashSecret } from '../lib/auth/password.ts';
import { generateRecoveryCode, hashRecoveryCode } from '../lib/auth/recovery.ts';
import { destroyAllSessions } from '../lib/auth/session.ts';

export const ADMIN_DISPLAY_NAME = '관리자';

export const ISSUE_MESSAGES = Object.freeze({
  usage: '사용법: npm run admin-account -- <아이디> [--reset]',
  invalid: '아이디는 영문 소문자와 숫자로 4~20자예요.',
  notConfigured: '이 아이디는 ADMIN_LOGIN_IDS에 없어요. ADMIN_LOGIN_IDS에 넣은 뒤 다시 실행하세요.',
  regularAccount: '이 아이디는 일반 계정이 쓰고 있어요. ADMIN_LOGIN_IDS에서 빼고 새 아이디를 골라 발급하세요.',
  alreadyIssued: '이미 발급된 관리자 계정이에요. 비밀번호·복구 코드를 새로 만들려면 --reset을 붙여 다시 실행하세요.',
  raced: '같은 아이디가 방금 만들어졌어요. 상태를 확인하고 다시 실행하세요.',
});

/** 발급을 거부할 때 던지는 오류. code로 이유를 구분해요(메시지에 비밀값 없음). */
export class AdminIssueError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AdminIssueError';
    this.code = code;
  }
}

/** 무작위 임시 비밀번호(24자, base64url). */
export function generateAdminPassword() {
  return randomBytes(18).toString('base64url');
}

/**
 * 관리자 계정을 발급하거나(--reset이면) 다시 만든다.
 * 돌려주는 값: { status: 'created' | 'reset', loginId, password, recoveryCode, sessionsRemoved }
 * password·recoveryCode 평문은 호출한 쪽이 운영자 터미널에 한 번만 보여 주고 버려요.
 */
export async function issueAdminAccount({ loginId: rawId, reset = false } = {}) {
  const loginId = normalizeLoginId(rawId);
  if (!LOGIN_ID_RE.test(loginId)) throw new AdminIssueError('invalid', ISSUE_MESSAGES.invalid);
  if (!isAdminLoginId(loginId)) throw new AdminIssueError('not_configured', ISSUE_MESSAGES.notConfigured);

  // 해시는 트랜잭션 밖에서 미리 만든다(연결을 오래 잡지 않게).
  const password = generateAdminPassword();
  const recoveryCode = generateRecoveryCode();
  const [passwordHash, recoveryHash] = await Promise.all([hashSecret(password), hashRecoveryCode(recoveryCode)]);

  const outcome = await transaction(async (client) => {
    const { rows } = await client.query(
      'SELECT id, admin_issued_at FROM users WHERE login_id = $1 FOR UPDATE',
      [loginId],
    );
    const row = rows[0];
    if (!row) {
      const ins = await client.query(
        `INSERT INTO users (login_id, display_name, password_hash, recovery_hash, terms_agreed_at, admin_issued_at)
         VALUES ($1, $2, $3, $4, now(), now())
         ON CONFLICT (login_id) DO NOTHING
         RETURNING id`,
        [loginId, ADMIN_DISPLAY_NAME, passwordHash, recoveryHash],
      );
      if (!ins.rows[0]) throw new AdminIssueError('raced', ISSUE_MESSAGES.raced);
      return { status: 'created', sessionsRemoved: 0 };
    }
    if (row.admin_issued_at === null) throw new AdminIssueError('regular_account', ISSUE_MESSAGES.regularAccount);
    if (!reset) throw new AdminIssueError('already_issued', ISSUE_MESSAGES.alreadyIssued);
    await client.query('UPDATE users SET password_hash = $2, recovery_hash = $3 WHERE id = $1', [
      row.id,
      passwordHash,
      recoveryHash,
    ]);
    const sessionsRemoved = await destroyAllSessions(String(row.id), client);
    return { status: 'reset', sessionsRemoved };
  });

  return { ...outcome, loginId, password, recoveryCode };
}

/** 명령줄 인자 → { loginId, reset }. 형식이 틀리면 null. */
export function parseArgs(argv) {
  const rest = argv.filter((a) => a !== '--reset');
  const reset = rest.length !== argv.length;
  if (rest.length !== 1 || rest[0].startsWith('-')) return null;
  return { loginId: rest[0], reset };
}

/**
 * 명령줄 실행. out·err는 줄을 받는 함수(기본은 터미널). 종료 코드를 돌려줘요.
 * 평문 비밀번호·복구 코드는 out으로 한 번만 보내요(err·로그에는 안 보냄).
 */
export async function main(argv, { out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`) } = {}) {
  const args = parseArgs(argv);
  if (!args) {
    err(ISSUE_MESSAGES.usage);
    return 2;
  }
  try {
    const r = await issueAdminAccount(args);
    out(r.status === 'created' ? '관리자 계정을 만들었어요.' : `관리자 비밀번호·복구 코드를 새로 만들었어요. 끊은 세션: ${r.sessionsRemoved}개`);
    out(`아이디: ${r.loginId}`);
    out(`비밀번호: ${r.password}`);
    out(`복구 코드: ${r.recoveryCode}`);
    out('이 화면에서만 한 번 보여 줘요. 안전한 곳에 옮겨 적고 터미널 기록을 지우세요. 로그인 뒤 /me에서 비밀번호를 바꾸세요.');
    return 0;
  } catch (e) {
    if (e instanceof AdminIssueError) {
      err(e.message);
      return 1;
    }
    err(`발급에 실패했어요: ${e instanceof Error ? e.name : 'unknown'}`);
    return 1;
  } finally {
    await closeDb();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
