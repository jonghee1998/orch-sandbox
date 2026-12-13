// 가입·로그인·복구·비밀번호 변경·탈퇴 시도 제한(서버 전용).
// 같은 키로 10분에 10회까지 통과, 넘으면 429. 키는 'id:<아이디>'와 'ip:<주소>' 두 가지.
// scrypt(password.ts)보다 먼저 판정해 비싼 해시 계산 남용을 막는다.
//
// 주소 신뢰 경계: clientAddress는 x-forwarded-for 첫 값을 그대로 믿는다. 이 사이트가 지원하는 배포는
// Vercel뿐이고, Vercel이 이 헤더를 실제 접속 주소로 채워 준다는 전제에서만 맞다(다른 프록시 뒤에서
// 직접 운영하는 것은 지원하지 않음). 헤더가 위조되더라도 주소 키만 무력해질 뿐 아이디 키 제한은
// 그대로 남는다. 헤더가 없거나 비면 주소 키는 기록·판정 모두 건너뛴다('unknown' 같은 공용 대체값을
// 쓰면 모든 사람이 한 키를 나눠 써서 서로를 막기 때문).
// next/headers는 쓰지 않는다 — 호출하는 쪽이 요청 headers를 넘긴다.
import { query as dbQuery, transaction } from '../db.ts';
import type { DbClient } from '../db.ts';

export const RATE_LIMIT = Object.freeze({
  windowMinutes: 10,
  max: 10,
  retentionHours: 24,
  status: 429,
});
const MAX_ADDRESS_LENGTH = 64;

type HeaderSource = { get(name: string): string | null | undefined };

/** 요청 headers에서 접속 주소를 뽑는다(x-forwarded-for 첫 값, trim). 없거나 비면 null. */
export function clientAddress(headers: HeaderSource | null | undefined): string | null {
  const raw = headers?.get('x-forwarded-for');
  if (typeof raw !== 'string') return null;
  const first = raw.split(',')[0].trim();
  if (!first) return null;
  return first.slice(0, MAX_ADDRESS_LENGTH);
}

export function idKey(loginId: string): string {
  return `id:${loginId}`;
}

export function ipKey(address: string): string {
  return `ip:${address}`;
}

/** 판정에 쓸 키 목록. 주소가 null이면 아이디 키만. */
export function attemptKeys(loginId: string, address: string | null): string[] {
  const keys = [idKey(loginId)];
  if (address) keys.push(ipKey(address));
  return keys;
}

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; status: 429; retryAfterSec: number };

/**
 * 판정과 기록을 한 트랜잭션에서 원자적으로 한다.
 * 키를 정렬해 pg_advisory_xact_lock으로 차례로 잠근 뒤(교착 없이), 24시간 지난 행을 지우고,
 * 각 키의 최근 10분 기록이 하나라도 10개 이상이면 기록 없이 거부, 아니면 모든 키에 한 행씩 기록한다.
 * 그래서 같은 키에 동시에 들어온 요청도 10개까지만 통과한다.
 */
export async function checkAndRecord(keys: string[]): Promise<RateLimitResult> {
  const sorted = [...new Set(keys.filter((k) => typeof k === 'string' && k))].sort();
  if (!sorted.length) throw new Error('checkAndRecord: 키가 하나 이상 필요해요.');
  return transaction(async (client) => {
    for (const key of sorted) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
    }
    // 오래된 기록 정리(cron 없음). 다른 요청이 같은 행을 지우는 중이면 기다리지 않고 건너뛴다.
    await client.query(
      `DELETE FROM login_attempts WHERE ctid IN (
         SELECT ctid FROM login_attempts
          WHERE at < now() - make_interval(hours => $1) FOR UPDATE SKIP LOCKED)`,
      [RATE_LIMIT.retentionHours],
    );
    const { rows } = await client.query(
      `SELECT key, count(*)::int AS n,
              GREATEST(1, CEIL(EXTRACT(EPOCH FROM (min(at) + make_interval(mins => $2) - clock_timestamp()))))::int AS retry
         FROM login_attempts
        WHERE key = ANY($1) AND at > now() - make_interval(mins => $2)
        GROUP BY key`,
      [sorted, RATE_LIMIT.windowMinutes],
    );
    const blocked = rows.filter((r) => r.n >= RATE_LIMIT.max);
    if (blocked.length) {
      const retryAfterSec = Math.max(...blocked.map((r) => Number(r.retry) || 1));
      return { allowed: false, status: RATE_LIMIT.status, retryAfterSec } as const;
    }
    await client.query(
      'INSERT INTO login_attempts (key, at) SELECT k, now() FROM unnest($1::text[]) AS k',
      [sorted],
    );
    return { allowed: true } as const;
  });
}

/** 탈퇴할 때 그 아이디 키의 시도 기록을 지운다(같은 아이디로 다시 가입할 수 있게). */
export async function clearIdAttempts(loginId: string, client?: DbClient): Promise<number> {
  const text = 'DELETE FROM login_attempts WHERE key = $1';
  const params = [idKey(loginId)];
  if (client) return (await client.query(text, params)).rowCount ?? 0;
  return (await dbQuery(text, params)).rowCount;
}
