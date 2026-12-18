// 첫 진입 게이트(순수 함수, 외부 import 없음 — scripts/screens/run.mjs가 node로 직접 import해요).
// 기억이 없는 탭이 홈·레슨 같은 화면에 처음 들어오면 로그인 화면(/login?next=…)으로 보내요.
// - 기억은 sessionStorage(ENTRY_PASS_KEY) 하나: 'guest'(게스트로 이용 누름) 또는 'member'(이 탭에서 로그인 확인됨).
//   탭을 새로 열면 다시 물어요(localStorage가 아님).
// - 판정은 fail-open: /api/auth/me가 200 {user:null}일 때만 보내고, 오류·시간 초과는 그대로 보여 줘요.
// - <head> 인라인 스크립트(entryGateScript)는 같은 상수로 만들어 판정이 어긋나지 않아요.

export const ENTRY_PASS_KEY = 'ait:entry-pass';
export const ENTRY_GATE_ATTR = 'data-entry-gate';
export const ENTRY_GATE_TIMEOUT_MS = 1500;

export type EntryPass = 'guest' | 'member';

export type SessionLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/** 게이트 대상: 이 경로 그대로이거나 접두어로 시작하는 경로. 나머지(/login·/signup·/recover·/terms·/privacy·/admin·/api 등)는 대상 아님. */
export const GATE_EXACT: readonly string[] = ['/', '/glossary', '/progress', '/me', '/start', '/about'];
export const GATE_PREFIXES: readonly string[] = ['/learn/'];

/** 브라우저 sessionStorage(접근이 막히면 null). */
export function browserSession(): SessionLike | null {
  try {
    const s = (globalThis as { sessionStorage?: SessionLike }).sessionStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

export function readEntryPass(storage: SessionLike | null = browserSession()): EntryPass | null {
  try {
    const v = storage ? storage.getItem(ENTRY_PASS_KEY) : null;
    return v === 'guest' || v === 'member' ? v : null;
  } catch {
    return null;
  }
}

/** 기억을 써요. 쓰지 못하면 false(그래도 이동은 해요 — 다음 진입에서 다시 물을 뿐이에요). */
export function writeEntryPass(storage: SessionLike | null, value: EntryPass): boolean {
  try {
    if (!storage) return false;
    storage.setItem(ENTRY_PASS_KEY, value);
    return true;
  } catch {
    return false;
  }
}

export function clearEntryPass(storage: SessionLike | null = browserSession()): void {
  try {
    storage?.removeItem(ENTRY_PASS_KEY);
  } catch {
    /* 지우지 못해도 그대로 */
  }
}

export function isGatedPath(pathname: string): boolean {
  if (typeof pathname !== 'string') return false;
  return GATE_EXACT.includes(pathname) || GATE_PREFIXES.some((p) => pathname.startsWith(p));
}

export function shouldGate(pathname: string, state: { loggedIn: boolean; passed: boolean }): boolean {
  return isGatedPath(pathname) && !state.loggedIn && !state.passed;
}

/** GET /api/auth/me 결과. 응답 본문이 JSON이 아니면 json: false. */
export type MeResult =
  | { type: 'response'; status: number; json: true; body: unknown }
  | { type: 'response'; status: number; json: false }
  | { type: 'network' }
  | { type: 'timeout' };

function userOf(r: MeResult): { known: boolean; user: unknown } {
  if (r.type !== 'response' || r.status !== 200 || !r.json) return { known: false, user: undefined };
  const body = r.body;
  if (!body || typeof body !== 'object' || !('user' in body)) return { known: false, user: undefined };
  return { known: true, user: (body as { user: unknown }).user };
}

/** 200이고 user가 로그인 사용자(객체)면 true — 이때 'member' 기억을 써요. */
export function isMemberResult(r: MeResult): boolean {
  const u = userOf(r);
  return u.known && !!u.user && typeof u.user === 'object';
}

/**
 * /api/auth/me 결과를 'gate'|'pass'로 바꿔요. 200 {user:null}일 때만 shouldGate를 따르고,
 * 로그인 사용자·네트워크 오류·4xx·5xx·깨진 JSON·시간 초과는 모두 pass(fail-open).
 */
export function gateDecision(r: MeResult, ctx: { pathname: string; passed: boolean }): 'gate' | 'pass' {
  const u = userOf(r);
  if (!u.known || u.user !== null) return 'pass';
  return shouldGate(ctx.pathname, { loggedIn: false, passed: ctx.passed }) ? 'gate' : 'pass';
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** GET /api/auth/me를 timeoutMs까지만 기다려 MeResult로 돌려줘요(예외를 던지지 않아요). */
export function readMe(fetchFn: FetchFn, timeoutMs: number = ENTRY_GATE_TIMEOUT_MS): Promise<MeResult> {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<MeResult>((res) => {
    timer = setTimeout(() => {
      ctrl?.abort();
      res({ type: 'timeout' });
    }, timeoutMs);
  });
  const run = (async (): Promise<MeResult> => {
    let res: Response;
    try {
      res = await fetchFn('/api/auth/me', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        signal: ctrl?.signal,
      });
    } catch {
      return { type: 'network' };
    }
    try {
      return { type: 'response', status: res.status, json: true, body: await res.json() };
    } catch {
      return { type: 'response', status: res.status, json: false };
    }
  })();
  return Promise.race([run, timeout]).finally(() => clearTimeout(timer));
}

/**
 * <head> 인라인 스크립트. 게이트 대상 경로이고 sessionStorage 기억이 없을 때만 <html>에 data-entry-gate="pending"을
 * 붙여요(globals.css가 body를 숨김). 모든 예외는 삼켜 속성을 붙이지 않아요(fail-open).
 */
export function entryGateScript(): string {
  const exact = JSON.stringify(GATE_EXACT);
  const prefixes = JSON.stringify(GATE_PREFIXES);
  const key = JSON.stringify(ENTRY_PASS_KEY);
  const attr = JSON.stringify(ENTRY_GATE_ATTR);
  return (
    `(function(){try{var p=location.pathname,x=${prefixes},g=${exact}.indexOf(p)>=0;` +
    `for(var i=0;!g&&i<x.length;i++)if(p.indexOf(x[i])===0)g=true;if(!g)return;` +
    `var v=window.sessionStorage.getItem(${key});if(v==='guest'||v==='member')return;` +
    `document.documentElement.setAttribute(${attr},'pending')}catch(e){}})();`
  );
}
