// 세션 티켓(서버 전용). 지금 세션의 token_hash에서 'ticket:' 접두로 SHA-256해 만든다.
// 세션마다 다르고 DB에 저장하지 않는다. /api/me/profile GET이 돌려주고, /api/me의 모든 쓰기는 본문에 이 값을 담아 보낸다.
// 서버는 지금 쿠키의 세션으로 다시 만들어 비교한다 — 공유 쿠키가 다른 계정(또는 다른 세션)으로 바뀐
// 오래된 탭의 쓰기가 새 세션의 계정으로 들어가지 않게(다르면 409 account_mismatch, 아무것도 쓰지 않음).
import { createHash, timingSafeEqual } from 'node:crypto';

export const ACCOUNT_MISMATCH = 'account_mismatch';

/** token_hash(세션 토큰의 SHA-256 hex)로 세션 티켓(64자 hex)을 만든다. */
export function sessionTicket(tokenHash: string): string {
  return createHash('sha256').update(`ticket:${tokenHash}`).digest('hex');
}

/** 본문에서 받은 티켓이 지금 세션의 티켓과 같은지(문자열이 아니거나 비어 있으면 false). */
export function ticketMatches(given: unknown, tokenHash: string): boolean {
  if (typeof given !== 'string' || given.length !== 64) return false;
  const want = Buffer.from(sessionTicket(tokenHash), 'utf8');
  const got = Buffer.from(given, 'utf8');
  return got.length === want.length && timingSafeEqual(got, want);
}
