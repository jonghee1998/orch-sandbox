// 계정 화면(/login·/signup·/recover·/me)에서만 쓰는 서버 세션 읽기.
// 레슨·홈·시작 페이지와 공용 SiteHeader/PageFrame은 이 파일을 import하지 않아요(정적 생성 유지,
// tests/static-pages.test.mjs가 확인). 쿠키가 없거나 형식이 틀리면 DB에 닿지 않아요(readSession).
import { cookies } from 'next/headers';
import { readSession, SESSION_COOKIE } from './auth/session.ts';

export type CurrentUser = { loginId: string; displayName: string };

export async function currentUser(): Promise<CurrentUser | null> {
  const jar = await cookies();
  const sid = jar.get(SESSION_COOKIE)?.value;
  if (!sid) return null;
  try {
    const s = await readSession(`${SESSION_COOKIE}=${sid}`);
    return s ? { loginId: s.loginId, displayName: s.displayName } : null;
  } catch {
    // DB 문제로 계정 화면 자체가 깨지지 않게, 로그인 안 한 것으로 봐요.
    return null;
  }
}
