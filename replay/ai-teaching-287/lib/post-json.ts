// 계정 화면이 계정 API에 JSON을 보내는 도우미(브라우저 전용).
// fetch는 같은 출처라 Origin이 붙고, 본문은 application/json — 3단계 API의 같은 출처·JSON 규칙을 만족해요.

export type PostResult = { status: number; body: Record<string, unknown> | null };

export async function postJson(url: string, payload: Record<string, unknown>): Promise<PostResult> {
  return sendJson('POST', url, payload);
}

/** POST·PATCH·DELETE 공용(내 정보 화면의 이름·비밀번호 바꾸기, 탈퇴). */
export async function sendJson(method: 'POST' | 'PATCH' | 'DELETE', url: string, payload: Record<string, unknown>): Promise<PostResult> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    body = null;
  }
  return { status: res.status, body };
}
