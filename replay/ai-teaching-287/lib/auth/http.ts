// 계정 API(app/api/auth/**) 공용 HTTP 도우미(서버 전용).
// 표준 Request/Response만 쓴다 — next/headers·NextResponse 전용 기능은 쓰지 않는다
// (node --experimental-strip-types로 route handler를 직접 import해 테스트할 수 있게).
//
// 1) 같은 출처 검사: 상태를 바꾸는 요청(POST·PATCH·DELETE)은 Origin이 요청 URL의 origin과 같아야 한다.
//    Origin이 없으면 Sec-Fetch-Site: same-origin일 때만 허용. 그 밖은 403 — DB·scrypt 전에 거부한다.
// 2) 본문은 application/json만(아니면 415). JSON 객체가 아니면 400.
// 3) 모든 응답(오류 포함)에 Cache-Control: no-store.
// 응답·로그에 비밀번호·복구 코드·토큰 평문을 넣지 않는다(가입·복구 응답의 새 복구 코드 한 번만 예외).

export const NO_STORE = 'no-store';
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** 본문 크기 상한(바이트). 계정 API 본문은 짧다. */
export const MAX_BODY_BYTES = 8 * 1024;

export const MESSAGES = Object.freeze({
  forbidden: '이 요청은 받을 수 없어요. 사이트 화면에서 다시 해 주세요.',
  unsupportedType: '요청 형식이 맞지 않아요.',
  badJson: '요청 내용을 읽을 수 없어요.',
  tooLarge: '요청 내용이 너무 길어요.',
  tooMany: '시도가 너무 많아요. 10분쯤 뒤에 다시 해 주세요.',
  loginRequired: '로그인이 필요해요.',
  server: '잠시 문제가 생겼어요. 조금 뒤에 다시 해 주세요.',
});

type HeaderInit = Record<string, string> | [string, string][];

/** JSON 응답. 항상 Cache-Control: no-store를 붙인다. */
export function json(status: number, body: unknown, headers?: HeaderInit): Response {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json; charset=utf-8');
  h.set('Cache-Control', NO_STORE);
  return new Response(JSON.stringify(body), { status, headers: h });
}

export function errorResponse(status: number, error: string, headers?: HeaderInit): Response {
  return json(status, { error }, headers);
}

/** 같은 출처 요청인지. GET 같은 안전한 메서드는 항상 true. */
export function isSameOrigin(req: Request): boolean {
  if (!MUTATING.has(req.method.toUpperCase())) return true;
  let expected: string;
  try {
    expected = new URL(req.url).origin;
  } catch {
    return false;
  }
  const origin = req.headers.get('origin');
  if (origin !== null) return origin === expected;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

/** Content-Type이 application/json(매개변수 허용)인지. */
export function isJsonContentType(req: Request): boolean {
  const type = req.headers.get('content-type');
  if (!type) return false;
  return type.split(';')[0].trim().toLowerCase() === 'application/json';
}

export type JsonBody = Record<string, unknown>;

export type GuardOptions = { maxBytes?: number };

/**
 * 본문을 상한(maxBytes)까지만 읽는다.
 * Content-Length가 상한보다 크면 읽지 않고 'tooLarge'. 아니면(헤더가 없어도) 스트림을 읽으며 누적 바이트를 세다가
 * 상한을 넘는 순간 reader.cancel() 하고 'tooLarge'(그 뒤로는 더 당기지 않음). 읽기 오류는 'error'.
 */
async function readBodyLimited(req: Request, maxBytes: number): Promise<string | 'tooLarge' | 'error'> {
  const declared = req.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared.trim()) > maxBytes) return 'tooLarge';
  const stream = req.body;
  if (!stream) return '';
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new TextEncoder().encode(String(value));
      total += chunk.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // 취소 실패는 무시(이미 413으로 끝냄)
        }
        return 'tooLarge';
      }
      chunks.push(chunk);
    }
  } catch {
    return 'error';
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(all);
  } catch {
    return 'error';
  }
}

/**
 * 상태를 바꾸는 요청의 공통 관문: 출처(403) → 형식(415) → 본문 읽기(413·400) → JSON 파싱(400).
 * opts.maxBytes가 없으면 MAX_BODY_BYTES(8 KiB). 통과하면 본문 객체, 아니면 바로 돌려줄 Response.
 */
export async function guardMutation(
  req: Request,
  opts?: GuardOptions,
): Promise<{ body: JsonBody } | { response: Response }> {
  if (!isSameOrigin(req)) return { response: errorResponse(403, MESSAGES.forbidden) };
  if (!isJsonContentType(req)) return { response: errorResponse(415, MESSAGES.unsupportedType) };
  const maxBytes = opts?.maxBytes ?? MAX_BODY_BYTES;
  const text = await readBodyLimited(req, maxBytes);
  if (text === 'tooLarge') return { response: errorResponse(413, MESSAGES.tooLarge) };
  if (text === 'error') return { response: errorResponse(400, MESSAGES.badJson) };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { response: errorResponse(400, MESSAGES.badJson) };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { response: errorResponse(400, MESSAGES.badJson) };
  }
  return { body: parsed as JsonBody };
}

/** 시도 초과(429) 응답. */
export function tooManyResponse(retryAfterSec: number): Response {
  return errorResponse(429, MESSAGES.tooMany, { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSec))) });
}

/**
 * 핸들러를 감싸 예상 못 한 오류도 no-store 500으로 바꾼다.
 * 로그에는 오류 이름만 남긴다(요청 본문·쿠키·메시지는 남기지 않음).
 */
export function handler(name: string, fn: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    try {
      const res = await fn(req);
      if (res.headers.get('Cache-Control') !== NO_STORE) res.headers.set('Cache-Control', NO_STORE);
      return res;
    } catch (err) {
      console.error(`[auth] ${name} failed:`, err instanceof Error ? err.name : 'unknown');
      return errorResponse(500, MESSAGES.server);
    }
  };
}

/** 문자열 입력만 받는다(아니면 ''). */
export function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
