// 관리자 판정과 공통 관리자 가드(서버 전용).
//
// 관리자는 두 조건을 모두 만족할 때만이에요:
//   (1) 환경변수 ADMIN_LOGIN_IDS(쉼표 구분)에 든 아이디 — normalizeLoginId로 맞춘 뒤 LOGIN_ID_RE에 맞는 값만 인정,
//       없거나 비면 아무도 관리자가 아님
//   (2) 그 계정이 운영자 발급 스크립트(scripts/admin-account.mjs)로 만들어져 users.admin_issued_at이 채워져 있음
// 그래서 공개 가입으로 먼저 만들어진 일반 계정의 아이디를 ADMIN_LOGIN_IDS에 넣어도 관리자가 되지 않아요.
//
// 가드는 어떤 경우에도 DB에 쓰지 않아요(SELECT만). 만료 세션 행을 지우는 readSession(lib/auth/session.ts)은
// 쓰지 않고 readAdminSession(읽기 전용)을 써요 — 만료 행 정리는 기존 계정 경로(/api/auth/me 등)가 계속 맡아요.
// 익명·일반·만료 세션, 설정에만 들고 발급 표시가 없는 계정은 모두 같은 404예요.
// 관리자 화면·응답에 비밀번호·복구 코드 해시를 넣지 않아요(이 파일의 세션 정보에도 해시가 없음).
//
// next/headers·next/navigation은 requireAdminPage 안에서만 동적으로 불러요
// (node 테스트가 이 파일을 직접 import하고, API 핸들러는 표준 Request만 쓰게).
import { query } from './db.ts';
import { readSessionToken, hashSessionToken, SESSION_COOKIE } from './auth/session.ts';
import { LOGIN_ID_RE, normalizeLoginId } from './auth/validate.ts';
import { json } from './auth/http.ts';

/** 관리자가 아닐 때 돌려주는 문구(없는 경로와 같은 모양). */
export const ADMIN_NOT_FOUND_MESSAGE = '찾을 수 없어요.';

/** ADMIN_LOGIN_IDS를 읽어 관리자 아이디 집합을 만든다(매번 환경변수를 다시 읽음). 없거나 비면 빈 집합. */
export function adminLoginIds(raw: string | undefined = process.env.ADMIN_LOGIN_IDS): ReadonlySet<string> {
  const out = new Set<string>();
  if (typeof raw !== 'string') return out;
  for (const part of raw.split(',')) {
    const id = normalizeLoginId(part);
    if (id && LOGIN_ID_RE.test(id)) out.add(id);
  }
  return out;
}

/** 아이디가 관리자 설정 목록에 있는지(정규화 후 비교). 공개 가입 예약·초기화 대상 거부에 써요 — 권한 판정에는 isAdminSession만. */
export function isAdminLoginId(loginId: unknown): boolean {
  const id = normalizeLoginId(loginId);
  if (!id) return false;
  return adminLoginIds().has(id);
}

export type AdminSessionInfo = {
  userId: string;
  loginId: string;
  displayName: string;
  tokenHash: string;
  expiresAt: Date;
  /** 발급 스크립트가 채운 시각. 공개 가입 계정은 null. */
  adminIssuedAt: Date | null;
};

/**
 * cookie 헤더로 살아 있는 세션을 읽기 전용으로 찾는다(SELECT만, 만료 행을 지우지 않음).
 * 쿠키가 없거나 형식이 틀리면 DB에 닿지 않고 null. 만료(expires_at <= now())면 null.
 */
export async function readAdminSession(cookieHeader: string | null | undefined): Promise<AdminSessionInfo | null> {
  const token = readSessionToken(cookieHeader);
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const { rows } = await query(
    `SELECT s.user_id, s.expires_at, u.login_id, u.display_name, u.admin_issued_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    userId: String(row.user_id),
    loginId: String(row.login_id),
    displayName: String(row.display_name),
    tokenHash,
    expiresAt: new Date(row.expires_at as string | Date),
    adminIssuedAt: row.admin_issued_at ? new Date(row.admin_issued_at as string | Date) : null,
  };
}

/** 권한 판정은 이것만 써요: 설정 목록에 있고 admin_issued_at이 채워진 세션만 true. */
export function isAdminSession(session: AdminSessionInfo | null | undefined): session is AdminSessionInfo {
  if (!session) return false;
  if (!(session.adminIssuedAt instanceof Date) || Number.isNaN(session.adminIssuedAt.getTime())) return false;
  return adminLoginIds().has(normalizeLoginId(session.loginId));
}

/** cookie 헤더로 관리자 세션을 찾는다. 관리자가 아니면 null(DB 쓰기 없음). */
export async function findAdminSession(cookieHeader: string | null | undefined): Promise<AdminSessionInfo | null> {
  // 설정이 비어 있으면 아무도 관리자가 아니니 DB에 묻지 않는다.
  if (adminLoginIds().size === 0) return null;
  const session = await readAdminSession(cookieHeader);
  return isAdminSession(session) ? session : null;
}

/** 관리자 아님 응답(404, no-store). */
export function adminNotFoundResponse(): Response {
  return json(404, { error: ADMIN_NOT_FOUND_MESSAGE });
}

/**
 * 관리자 API 공통 가드. 관리자 기능의 DB 쓰기 전에 매 요청 불러요.
 * 관리자면 { admin }, 아니면 { response: 404 }.
 */
export async function requireAdminRequest(
  req: Request,
): Promise<{ admin: AdminSessionInfo } | { response: Response }> {
  const admin = await findAdminSession(req.headers.get('cookie'));
  return admin ? { admin } : { response: adminNotFoundResponse() };
}

/**
 * /admin 페이지 공통 가드. 데이터 조회 전에 매 요청 불러요.
 * 관리자가 아니면 notFound()(404 화면), 맞으면 관리자 세션을 돌려줘요.
 */
export async function requireAdminPage(): Promise<AdminSessionInfo> {
  const [{ cookies }, { notFound }] = await Promise.all([import('next/headers'), import('next/navigation')]);
  const jar = await cookies();
  const sid = jar.get(SESSION_COOKIE)?.value;
  const admin = sid ? await findAdminSession(`${SESSION_COOKIE}=${sid}`) : null;
  if (!admin) return notFound();
  return admin;
}

// ---------- 관리자 경로 목록 ----------
// CI db 테스트와 검증 환경(Vercel Preview + 별도 Neon 브랜치, 가짜 데이터만)의 실제 HTTP 접근 검사가 이 목록 하나를 써요.
// 관리자 페이지·API를 더하는 스텝은 여기에 항목을 더해요.

export type AdminRequestFormat = {
  /** 'same-origin'이면 Origin 헤더를 사이트 주소와 같게 보내요. null이면 보내지 않아요. */
  origin: 'same-origin' | null;
  contentType: 'application/json' | null;
  /** 보낼 본문(문자열). GET은 null. */
  body: string | null;
};

/** GET 요청 형식: 헤더·본문 없음(쿠키만). */
export const ADMIN_GET_REQUEST: Readonly<AdminRequestFormat> = Object.freeze({ origin: null, contentType: null, body: null });
/** POST 요청 형식: 같은 출처 Origin + application/json + 본문 {}. */
export const ADMIN_POST_REQUEST: Readonly<AdminRequestFormat> = Object.freeze({
  origin: 'same-origin',
  contentType: 'application/json',
  body: '{}',
});

/** 관리자가 아닌 요청(익명·일반·만료·설정만 된 일반 계정)의 기대 결과 — 모든 항목에 공통. */
export const ADMIN_DENIED_EXPECT = Object.freeze({ status: 404, change: '없음(DB 쓰기 없음, 만료 세션 행도 그대로)' });

export type AdminRoute = {
  method: 'GET' | 'POST';
  /** 경로 패턴. 경로 변수는 [이름](예: /api/admin/users/[id]/reset-password). */
  path: string;
  kind: 'page' | 'api';
  /** 경로 변수마다 무엇을 넣는지(가짜 대상 사용자 id·가짜 의견 id 등). 변수가 없으면 {}. */
  params: Readonly<Record<string, string>>;
  request: Readonly<AdminRequestFormat>;
  /** 관리자 요청의 기대 결과: 상태 코드와 기대 변화. */
  expect: Readonly<{ status: number; change: string }>;
};

export const ADMIN_ROUTES: readonly AdminRoute[] = Object.freeze([
  // 관리자 화면(app/admin/**/page.tsx). 페이지마다 requireAdminPage() → 페이지 전용 로더(lib/admin-pages.ts) 순서.
  Object.freeze({
    method: 'GET',
    path: '/admin',
    kind: 'page',
    params: Object.freeze({}),
    request: ADMIN_GET_REQUEST,
    expect: Object.freeze({ status: 200, change: '없음(읽기만) — 관리 화면 가입자 탭(가입자 목록, 없으면 빈 상태 안내)' }),
  }),
  Object.freeze({
    method: 'GET',
    path: '/admin/users/[id]',
    kind: 'page',
    params: Object.freeze({ id: '가짜 대상 사용자 id(검증 환경에 공개 가입으로 만든 가짜 일반 사용자의 users.id)' }),
    request: ADMIN_GET_REQUEST,
    expect: Object.freeze({ status: 200, change: '없음(읽기만) — 그 가입자의 레슨별 진도·퀴즈 정답률·멈춘 레슨' }),
  }),
  Object.freeze({
    method: 'GET',
    path: '/admin/feedback',
    kind: 'page',
    params: Object.freeze({}),
    request: ADMIN_GET_REQUEST,
    expect: Object.freeze({
      status: 200,
      change:
        '없음(읽기만) — 관리 화면 피드백 탭: 의견 최신순 목록(기본 미처리, 주소 쿼리 ?kind=·?lesson=·?status=open|handled|all·?page=로 거르기·쪽 나눔)과 최근 30일 미처리 \'이해 안 돼요\' 레슨 순위(의견이 없으면 빈 상태 안내)',
    }),
  }),
  // 관리자 API(app/api/admin/**/route.ts). 핸들러마다 guardMutation → requireAdminRequest 순서.
  Object.freeze({
    method: 'POST',
    path: '/api/admin/users/[id]/reset-password',
    kind: 'api',
    params: Object.freeze({ id: '가짜 대상 사용자 id(검증 환경에 공개 가입으로 만든 가짜 일반 사용자의 users.id — 관리자 아이디는 거부돼요)' }),
    request: ADMIN_POST_REQUEST,
    expect: Object.freeze({
      status: 200,
      change:
        '대상의 기존 세션 모두 삭제·기존 비밀번호 로그인 불가(복구 코드는 그대로) — 응답의 임시 비밀번호(temporaryPassword, Cache-Control no-store)는 로그인되는지만 확인하고 어디에도 기록하지 않아요',
    }),
  }),
  Object.freeze({
    method: 'POST',
    path: '/api/admin/feedback/[id]/handled',
    kind: 'api',
    params: Object.freeze({ id: '가짜 의견 id(검증 DB에 의견 보내기로 넣은 가짜 의견의 feedback.id)' }),
    request: ADMIN_POST_REQUEST,
    expect: Object.freeze({
      status: 200,
      change:
        '그 의견의 handled_at 채워짐(응답 { id, handledAt }) — 다시 보내도 처음 시각 그대로, 그 의견의 다른 열과 다른 의견은 그대로',
    }),
  }),
] satisfies AdminRoute[]);

/** 항목 모양 검사(테스트·검증용). 문제 목록을 돌려주고, 문제가 없으면 빈 배열. */
export function adminRouteProblems(route: AdminRoute): string[] {
  const p: string[] = [];
  const r = route as Partial<AdminRoute> | null | undefined;
  if (!r || typeof r !== 'object') return ['항목이 객체가 아님'];
  if (r.method !== 'GET' && r.method !== 'POST') p.push('method는 GET 또는 POST');
  if (typeof r.path !== 'string' || !/^\/(admin|api\/admin)(\/|$)/.test(r.path)) p.push('path는 /admin 또는 /api/admin으로 시작');
  if (r.kind !== 'page' && r.kind !== 'api') p.push('kind는 page 또는 api');
  if (r.kind === 'page' && r.method !== 'GET') p.push('페이지는 GET');
  if (r.kind === 'api' && typeof r.path === 'string' && !r.path.startsWith('/api/admin')) p.push('API 경로는 /api/admin');
  if (r.kind === 'page' && typeof r.path === 'string' && !r.path.startsWith('/admin')) p.push('페이지 경로는 /admin');
  const vars = typeof r.path === 'string' ? [...r.path.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]) : [];
  if (!r.params || typeof r.params !== 'object') p.push('params(경로 변수 설명)가 없음');
  else {
    for (const v of vars) if (typeof r.params[v] !== 'string' || !r.params[v].trim()) p.push(`경로 변수 ${v} 설명이 없음`);
    for (const k of Object.keys(r.params)) if (!vars.includes(k)) p.push(`경로에 없는 변수 ${k}`);
  }
  const q = r.request;
  if (!q || typeof q !== 'object') p.push('request(요청 형식)가 없음');
  else if (r.method === 'POST') {
    if (q.origin !== 'same-origin') p.push('POST는 같은 출처 Origin');
    if (q.contentType !== 'application/json') p.push('POST는 Content-Type application/json');
    if (q.body !== '{}') p.push('POST 본문은 {}');
  } else if (r.method === 'GET' && q.body !== null) p.push('GET은 본문 없음');
  const e = r.expect;
  if (!e || typeof e !== 'object') p.push('expect(기대 결과)가 없음');
  else {
    if (!Number.isInteger(e.status) || e.status < 200 || e.status > 599) p.push('expect.status는 HTTP 상태 코드');
    if (typeof e.change !== 'string' || !e.change.trim()) p.push('expect.change(기대 변화)가 없음');
  }
  return p;
}
