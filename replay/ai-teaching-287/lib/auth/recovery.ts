// 복구 코드: 사람이 읽고 옮겨 적기 쉬운 16자(4자씩 하이픈). 저장은 password.ts의 scrypt 해시만.
// 헷갈리는 0·O·1·I는 쓰지 않는다. 남은 32자라 무작위 바이트를 편향 없이 쓴다(16자 × 5비트 = 80비트).
import { randomBytes } from 'node:crypto';
import { hashSecret, verifySecret } from './password.ts';

export const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const RECOVERY_LENGTH = 16;
const VALID = new RegExp(`^[${RECOVERY_ALPHABET}]{${RECOVERY_LENGTH}}$`);

/** 'ABCD-EFGH-JKLM-NPQR' 모양의 새 복구 코드. */
export function generateRecoveryCode(): string {
  const bytes = randomBytes(RECOVERY_LENGTH);
  let out = '';
  for (let i = 0; i < RECOVERY_LENGTH; i++) {
    if (i && i % 4 === 0) out += '-';
    out += RECOVERY_ALPHABET[bytes[i] & 31];
  }
  return out;
}

/** 대소문자·하이픈·공백을 정리해 16자로 만든다. 쓸 수 없는 글자가 있거나 길이가 다르면 null. */
export function normalizeRecoveryCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 64) return null;
  const s = input.replace(/[\s\-‐-―]/g, '').toUpperCase();
  return VALID.test(s) ? s : null;
}

/** 정규화한 코드를 해시한다. 형식이 틀리면 던진다. */
export async function hashRecoveryCode(code: string): Promise<string> {
  const n = normalizeRecoveryCode(code);
  if (!n) throw new Error('invalid recovery code shape');
  return hashSecret(n);
}

/** 입력한 코드가 저장된 해시와 맞는지. 형식이 틀리면 scrypt 없이 false. */
export async function verifyRecoveryCode(input: unknown, stored: string): Promise<boolean> {
  const n = normalizeRecoveryCode(input);
  if (!n) return false;
  return verifySecret(n, stored);
}
