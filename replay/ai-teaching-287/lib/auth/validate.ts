// 가입·로그인 입력 검사(순수 함수). 오류 문구는 학습자에게 보이므로 해요체.
// 입력값 자체는 오류 문구에 넣지 않는다(비밀번호가 응답·로그에 남지 않게).
import { MAX_SECRET_LENGTH } from './password.ts';

export const LOGIN_ID_RE = /^[a-z0-9]{4,20}$/;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = MAX_SECRET_LENGTH; // 128
export const DISPLAY_NAME_MAX = 20;

/** 아이디로 쓸 수 없는 말(정확히 같은 것). 'admin'으로 시작하는 아이디도 막는다. */
export const RESERVED_LOGIN_IDS: ReadonlySet<string> = new Set([
  'admin', 'administrator', 'root', 'system', 'sysadmin', 'superuser', 'operator', 'manager',
  'moderator', 'staff', 'support', 'help', 'official', 'owner', 'master', 'webmaster',
  'api', 'auth', 'login', 'logout', 'signup', 'register', 'account', 'accounts', 'settings',
  'user', 'users', 'guest', 'anonymous', 'null', 'undefined', 'none', 'test', 'claude',
  'chatgpt', 'openai', 'gemini', 'google', 'anthropic',
]);
const RESERVED_PREFIXES = ['admin', 'root', 'system'];

// 제어 문자·폭 없는 문자·방향 바꾸는 문자(화면을 속이는 데 쓰일 수 있음)
const FORBIDDEN_NAME_CHARS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2066-\\u2069]');

export type Check = { ok: true; value: string } | { ok: false; error: string };

/** 아이디 앞뒤 공백을 지우고 소문자로 맞춘다(로그인·가입 모두 같은 규칙). */
export function normalizeLoginId(input: unknown): string {
  return typeof input === 'string' ? input.trim().toLowerCase() : '';
}

export function isReservedLoginId(id: string): boolean {
  return RESERVED_LOGIN_IDS.has(id) || RESERVED_PREFIXES.some((p) => id.startsWith(p));
}

/** 예약 아이디 거부 문구(금칙어·관리자 아이디 모두 같은 문구 — 어느 쪽인지 드러내지 않음). */
export const RESERVED_LOGIN_ID_MESSAGE = '이 아이디는 쓸 수 없어요. 다른 아이디를 골라 주세요.';

export function validateLoginId(input: unknown): Check {
  const id = normalizeLoginId(input);
  if (!id) return { ok: false, error: '아이디를 입력해 주세요.' };
  if (!LOGIN_ID_RE.test(id)) return { ok: false, error: '아이디는 영문 소문자와 숫자로 4~20자예요.' };
  if (isReservedLoginId(id)) return { ok: false, error: RESERVED_LOGIN_ID_MESSAGE };
  return { ok: true, value: id };
}

/** 비밀번호는 다듬지 않는다(공백도 그대로). 8자 이상 128자 이하. */
export function validatePassword(input: unknown): Check {
  if (typeof input !== 'string' || !input) return { ok: false, error: '비밀번호를 입력해 주세요.' };
  if (input.length < PASSWORD_MIN) return { ok: false, error: `비밀번호는 ${PASSWORD_MIN}자 이상이어야 해요.` };
  if (input.length > PASSWORD_MAX) return { ok: false, error: `비밀번호는 ${PASSWORD_MAX}자까지 쓸 수 있어요.` };
  return { ok: true, value: input };
}

/** 이름(화면에 보일 이름): 앞뒤 공백 제거 후 1~20자, 제어 문자 금지. */
export function validateDisplayName(input: unknown): Check {
  const name = typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
  if (!name) return { ok: false, error: '이름을 입력해 주세요.' };
  if ([...name].length > DISPLAY_NAME_MAX) return { ok: false, error: `이름은 ${DISPLAY_NAME_MAX}자까지 쓸 수 있어요.` };
  if (FORBIDDEN_NAME_CHARS.test(name))
    return { ok: false, error: '이름에 쓸 수 없는 글자가 있어요.' };
  return { ok: true, value: name };
}
