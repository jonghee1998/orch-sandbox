// 로그인·가입·복구 뒤 이동할 주소(?next=)를 같은 사이트 안 경로로만 좁히는 순수 함수.
// 원문 ?next= 값을 그대로 쓰지 않고, 이 함수의 반환값으로만 이동한다(열린 리다이렉트 방지).

const BASE = 'https://safe-next.invalid';
const BASE_ORIGIN = new URL(BASE).origin;
// 제어문자(\u0000-\u001F, \u007F)와 역슬래시
const FORBIDDEN = /[\u0000-\u001F\u007F\\]/;

export function safeNext(value: unknown): string {
  // (1) 문자열이 아니거나 빈 값
  if (typeof value !== 'string' || value === '') return '/';
  // (2) 제어문자·역슬래시
  if (FORBIDDEN.test(value)) return '/';
  // (3) '/'로 시작하지 않거나 '//'로 시작
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  // (4) 고정 기준으로 파싱해 origin이 그대로인지
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return '/';
  }
  if (url.origin !== BASE_ORIGIN) return '/';
  // (5) 정규화 결과가 '//'로 시작하면(예: '/..//evil' → '//evil') 거부
  const out = url.pathname + url.search + url.hash;
  if (out.startsWith('//')) return '/';
  return out;
}

/** searchParams 값(문자열·배열·없음)에서 첫 값을 골라 safeNext로 좁힌다. */
export function safeNextParam(value: string | string[] | undefined): string {
  return safeNext(Array.isArray(value) ? value[0] : value);
}

/** 계정 화면 사이 링크(로그인 ↔ 가입 ↔ 복구)에 안전한 next를 붙인다. '/'면 붙이지 않는다. */
export function withNext(path: string, next: string): string {
  const safe = safeNext(next);
  return safe === '/' ? path : `${path}?next=${encodeURIComponent(safe)}`;
}
