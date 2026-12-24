// 로그인 세션(서버 전용). DB에는 무작위 토큰의 SHA-256 해시만, 쿠키에는 원문 토큰을 둔다.
// next/headers는 쓰지 않는다 — 호출하는 쪽이 cookie 헤더 문자열을 넘긴다.
// 토큰 원문은 응답 본문·로그에 남기지 않는다(Set-Cookie 헤더에만).
import { createHash, randomBytes } from 'node:crypto';
import { query as dbQuery } from '../db.ts';
import type { DbClient } from '../db.ts';

export const SESSION_COOKIE = 'sid';
export const SESSION_DAYS = 30;
export const SESSION_MAX_AGE_SEC = SESSION_DAYS * 24 * 60 * 60;
const TOKEN_BYTES = 32;
/** randomBytes(32)의 base64url = 43자. 다른 모양은 DB에 묻지 않고 버린다. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

type Rows = { rows: Record<string, unknown>[]; rowCount: number };

/** client가 있으면 그 client(=그 트랜잭션)로, 없으면 풀로 질의한다. */
async function run(client: DbClient | undefined, text: string, params: unknown[]): Promise<Rows> {
  if (!client) return dbQuery(text, params);
  const res = await client.query(text, params);
  return { rows: res.rows, rowCount: res.rowCount ?? 0 };
}

export function generateSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isSessionTokenShape(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_RE.test(token);
}

/**
 * cookie 헤더 문자열에서 세션 토큰을 꺼낸다(순수 함수, DB 안 씀).
 * 쿠키가 없거나 형식이 틀리면 null.
 */
export function readSessionToken(cookieHeader: string | null | undefined): string | null {
  if (typeof cookieHeader !== 'string' || !cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return isSessionTokenShape(value) ? value : null;
  }
  return null;
}

export type CreatedSession = { token: string; tokenHash: string; expiresAt: Date };

/** 새 세션을 만든다. 만들 때마다 만료 지난 세션을 지운다(cron 없음). */
export async function createSession(userId: number | string, client?: DbClient): Promise<CreatedSession> {
  // 다른 요청이 같은 행을 지우는 중이면 기다리지 않고 건너뛴다(교착 방지).
  await run(
    client,
    `DELETE FROM sessions WHERE token_hash IN (
       SELECT token_hash FROM sessions WHERE expires_at <= now() FOR UPDATE SKIP LOCKED)`,
    [],
  );
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const { rows } = await run(
    client,
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3)) RETURNING expires_at`,
    [tokenHash, userId, SESSION_DAYS],
  );
  return { token, tokenHash, expiresAt: new Date(rows[0].expires_at as string | Date) };
}

export type SessionInfo = {
  userId: string;
  loginId: string;
  displayName: string;
  tokenHash: string;
  expiresAt: Date;
};

/**
 * cookie 헤더로 현재 세션을 찾는다. 쿠키가 없거나 형식이 틀리면 DB에 닿지 않고 null.
 * 만료된 세션은 null이고 그 행은 지운다.
 */
export async function readSession(cookieHeader: string | null | undefined): Promise<SessionInfo | null> {
  const token = readSessionToken(cookieHeader);
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const { rows } = await dbQuery(
    `SELECT s.user_id, s.expires_at, s.expires_at > now() AS live, u.login_id, u.display_name
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1`,
    [tokenHash],
  );
  const row = rows[0];
  if (!row) return null;
  if (!row.live) {
    await dbQuery('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    return null;
  }
  return {
    userId: String(row.user_id),
    loginId: String(row.login_id),
    displayName: String(row.display_name),
    tokenHash,
    expiresAt: new Date(row.expires_at as string | Date),
  };
}

/** 토큰 원문 하나의 세션을 지운다(로그아웃). 형식이 틀리면 DB에 닿지 않는다. */
export async function destroySession(token: string | null | undefined, client?: DbClient): Promise<void> {
  if (!isSessionTokenShape(token)) return;
  await run(client, 'DELETE FROM sessions WHERE token_hash = $1', [hashSessionToken(token)]);
}

/** 사용자의 모든 세션을 지운다(탈퇴·복구). 지운 개수를 돌려준다. */
export async function destroyAllSessions(userId: number | string, client?: DbClient): Promise<number> {
  const { rowCount } = await run(client, 'DELETE FROM sessions WHERE user_id = $1', [userId]);
  return rowCount;
}

/** 지금 세션(keepTokenHash)만 남기고 사용자의 다른 세션을 지운다(비밀번호 변경). */
export async function destroyOtherSessions(
  userId: number | string,
  keepTokenHash: string,
  client?: DbClient,
): Promise<number> {
  const { rowCount } = await run(
    client,
    'DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2',
    [userId, keepTokenHash],
  );
  return rowCount;
}

export type CookieOptions = { secure?: boolean };

/** 운영(NODE_ENV=production)에서는 Secure를 붙인다. */
function secureFlag(opts?: CookieOptions): string {
  const secure = opts?.secure ?? process.env.NODE_ENV === 'production';
  return secure ? '; Secure' : '';
}

/** 세션 쿠키 Set-Cookie 값(httpOnly·SameSite=Lax·Path=/·30일). */
export function sessionCookieHeader(token: string, opts?: CookieOptions): string {
  if (!isSessionTokenShape(token)) throw new Error('invalid session token shape');
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SEC}${secureFlag(opts)}`;
}

/** 세션 쿠키를 지우는 Set-Cookie 값. */
export function clearSessionCookieHeader(opts?: CookieOptions): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secureFlag(opts)}`;
}
