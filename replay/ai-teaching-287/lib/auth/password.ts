// 비밀번호·복구 코드 해시(서버 전용). 평문은 저장·로그·응답에 남기지 않는다.
//
// 정책은 SCRYPT_POLICY 상수 하나 — 신규 해시·검증·더미 검증이 모두 이것만 쓴다.
// OWASP Password Storage Cheat Sheet의 scrypt 권장 조합 중 메모리가 가장 작은 것
// (N=2^14, r=8, p=5 → 한 번에 128·N·r ≈ 16MiB).
//
// 동시 실행 비용: 비동기 crypto.scrypt는 libuv 스레드풀(기본 4개)에서 돌아 이벤트 루프를 막지 않고,
// 동시에 최대 4개 × 16MiB ≈ 64MiB를 쓰며 나머지는 줄을 선다. 그래서 시도 제한(rate-limit.ts)을
// scrypt보다 먼저 판정해 남용을 막는다.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const SCRYPT_POLICY = Object.freeze({
  N: 16384,
  r: 8,
  p: 5,
  keylen: 64,
  maxmem: 64 * 1024 * 1024,
});

/** 해시할 수 있는 입력의 최대 길이(글자 수). 넘으면 scrypt 전에 거부한다. */
export const MAX_SECRET_LENGTH = 128;
const SALT_BYTES = 16;
const B64URL = /^[A-Za-z0-9_-]+$/;

/** 128자를 넘는 입력을 해시하려 할 때 던진다(입력값은 메시지에 넣지 않음). */
export class SecretTooLongError extends Error {
  constructor() {
    super(`secret is too long: ${MAX_SECRET_LENGTH}자 이하만 받아요.`);
    this.name = 'SecretTooLongError';
  }
}

function derive(secret: string, salt: Buffer): Promise<Buffer> {
  const { N, r, p, keylen, maxmem } = SCRYPT_POLICY;
  return new Promise((resolve, reject) => {
    scrypt(secret.normalize('NFC'), salt, keylen, { N, r, p, maxmem }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** 'scrypt$N$r$p$salt$hash' 형식 해시를 만든다(salt 16바이트 무작위, base64url). */
export async function hashSecret(secret: string): Promise<string> {
  if (typeof secret !== 'string') throw new TypeError('secret must be a string');
  if (secret.length > MAX_SECRET_LENGTH) throw new SecretTooLongError();
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(secret, salt);
  const { N, r, p } = SCRYPT_POLICY;
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

/**
 * 저장된 문자열을 현재 정책으로 읽는다. 형식이 틀리거나 N·r·p가 현재 정책과 하나라도 다르면 null.
 * (조작된 큰 N·r·p로 비용 폭탄을 만들지 못하게, 저장값의 매개변수는 절대 scrypt에 넘기지 않는다)
 */
export function parseHash(stored: unknown): { salt: Buffer; key: Buffer } | null {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 6) return null;
  const [alg, n, r, p, salt, key] = parts;
  const { N, r: R, p: P, keylen } = SCRYPT_POLICY;
  if (alg !== 'scrypt' || n !== String(N) || r !== String(R) || p !== String(P)) return null;
  if (!B64URL.test(salt) || !B64URL.test(key)) return null;
  const saltBuf = Buffer.from(salt, 'base64url');
  const keyBuf = Buffer.from(key, 'base64url');
  if (saltBuf.length !== SALT_BYTES || keyBuf.length !== keylen) return null;
  return { salt: saltBuf, key: keyBuf };
}

/** 입력이 저장된 해시와 맞으면 true. 128자 초과·형식 오류·정책 불일치는 scrypt 없이 false. */
export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  if (typeof secret !== 'string' || secret.length > MAX_SECRET_LENGTH) return false;
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const key = await derive(secret, parsed.salt);
  return timingSafeEqual(key, parsed.key);
}

let dummyHash: Promise<string> | null = null;

/** 더미 검증에 쓰는 해시(처음 쓸 때 한 번 같은 정책으로 만들어 재사용). */
export function getDummyHash(): Promise<string> {
  if (!dummyHash) {
    dummyHash = hashSecret(randomBytes(24).toString('base64url'));
    dummyHash.catch(() => {
      dummyHash = null; // 실패하면 다음에 다시 만든다
    });
  }
  return dummyHash;
}

/**
 * 없는 사용자일 때 부른다: 실제 검증과 같은 정책·같은 비용으로 scrypt를 돌리고 항상 false.
 * (응답 시간으로 아이디가 있는지 알아내지 못하게)
 */
export async function verifyDummy(secret: string): Promise<false> {
  const stored = await getDummyHash();
  const s = typeof secret === 'string' && secret.length <= MAX_SECRET_LENGTH ? secret : '';
  await verifySecret(s, stored);
  return false;
}
