// 계정 화면(가입·로그인·복구)과 상단 바 로그인 표시가 쓰는 순수 함수. 브라우저·DB 없이 테스트해요.
// 서버 전용 코드(lib/db·lib/auth/**)를 import하지 않아요 — 클라이언트 컴포넌트가 씁니다.
import { safeNext } from './safe-next.ts';

/** 화면 문구(해요체). tests/tone.test.mjs가 UI_TEXT와 함께 검사해요. */
export const ACCOUNT_FLOW_TEXT = Object.freeze({
  loginFailed: '아이디 또는 비밀번호가 맞지 않아요.',
  loginEmpty: '아이디와 비밀번호를 입력해 주세요.',
  tooMany: '시도가 많았어요. 잠시 뒤 다시 해 주세요.',
  network: '연결이 잠시 끊겼어요. 잠시 뒤 다시 해 주세요.',
  server: '잠시 문제가 생겼어요. 조금 뒤에 다시 해 주세요.',
});

// ── 복구 코드 표시 흐름(가입·복구 공용) ──
// form → (API 성공) → code(복구 코드를 크게 보여 줌) → ('확인했어요') → done(이때만 이동)

export type CodeFlow =
  | { step: 'form' }
  | { step: 'code'; code: string; next: string }
  | { step: 'done'; next: string };

export function initialFlow(): CodeFlow {
  return { step: 'form' };
}

/**
 * API가 성공했을 때. 새 복구 코드가 있으면 그 코드를 보여 주는 단계로 가고(아직 이동하지 않음),
 * 코드가 없으면(이상한 응답) 보여 줄 게 없으니 바로 이동 단계로 가요.
 */
export function onSuccess(state: CodeFlow, recoveryCode: unknown, next: unknown): CodeFlow {
  if (state.step !== 'form') return state;
  const to = safeNext(next);
  if (typeof recoveryCode === 'string' && recoveryCode.trim()) return { step: 'code', code: recoveryCode, next: to };
  return { step: 'done', next: to };
}

/** '확인했어요'를 눌렀을 때. 코드 표시 단계에서만 이동 단계로 넘어가요. */
export function acknowledge(state: CodeFlow): CodeFlow {
  if (state.step !== 'code') return state;
  return { step: 'done', next: state.next };
}

/** 지금 이동해야 할 주소. 'done' 단계에서만 값이 있고, 그 전엔 null(이동하지 않음). */
export function redirectTarget(state: CodeFlow): string | null {
  return state.step === 'done' ? safeNext(state.next) : null;
}

/**
 * 가입 직후 이동할 곳: 첫 설문(/start). 원래 가려던 곳(next)이 있으면 설문이 끝난 뒤 그리로 가도록
 * /start?next=…로 붙여요. next가 '/'(빈 값·위험한 값 포함)이거나 이미 /start면 그냥 /start.
 */
export function afterSignupTarget(next: unknown): string {
  const safe = safeNext(next);
  if (safe === '/' || /^\/start(?:[/?#]|$)/.test(safe)) return '/start';
  return `/start?next=${encodeURIComponent(safe)}`;
}

// ── API 오류 → 화면 문구 ──

type ApiBody = { error?: unknown } | null | undefined;

function bodyError(body: ApiBody): string | null {
  return body && typeof body.error === 'string' && body.error.trim() ? body.error : null;
}

/** 로그인 실패 문구. 401은 이유를 가리지 않고 같은 문구, 429는 '잠시 뒤 다시 해 주세요'. */
export function loginErrorMessage(status: number, body?: ApiBody): string {
  if (status === 429) return ACCOUNT_FLOW_TEXT.tooMany;
  if (status === 401) return ACCOUNT_FLOW_TEXT.loginFailed;
  if (status === 400) return bodyError(body) ?? ACCOUNT_FLOW_TEXT.loginFailed;
  return ACCOUNT_FLOW_TEXT.server;
}

/** 가입·복구 실패 문구. 429는 같은 안내, 400·401·409는 서버 문구, 그 밖은 일반 문구. */
export function formErrorMessage(status: number, body?: ApiBody): string {
  if (status === 429) return ACCOUNT_FLOW_TEXT.tooMany;
  if (status === 400 || status === 401 || status === 409) return bodyError(body) ?? ACCOUNT_FLOW_TEXT.server;
  return ACCOUNT_FLOW_TEXT.server;
}

// ── 가입 화면 입력 확인(서버가 최종 검사, 여기는 바로 알려 주기용) ──

export type SignupInput = {
  displayName: string;
  loginId: string;
  password: string;
  passwordConfirm: string;
  agree: boolean;
};

export type SignupField = keyof SignupInput;

export const SIGNUP_CHECK_TEXT = Object.freeze({
  displayName: '이름을 입력해 주세요.',
  loginId: '아이디는 영문 소문자와 숫자로 4~20자예요.',
  password: '비밀번호는 8자 이상 128자 이하로 정해 주세요.',
  passwordConfirm: '두 비밀번호가 같지 않아요. 다시 입력해 주세요.',
  agree: '이용약관과 개인정보 처리방침에 동의해 주세요.',
});

/** 비어 있지 않은 오류만 담아 돌려줘요(없으면 빈 객체). */
export function checkSignup(input: SignupInput): Partial<Record<SignupField, string>> {
  const errors: Partial<Record<SignupField, string>> = {};
  if (!input.displayName.trim()) errors.displayName = SIGNUP_CHECK_TEXT.displayName;
  if (!/^[a-z0-9]{4,20}$/.test(input.loginId.trim().toLowerCase())) errors.loginId = SIGNUP_CHECK_TEXT.loginId;
  if (input.password.length < 8 || input.password.length > 128) errors.password = SIGNUP_CHECK_TEXT.password;
  if (input.password !== input.passwordConfirm) errors.passwordConfirm = SIGNUP_CHECK_TEXT.passwordConfirm;
  if (!input.agree) errors.agree = SIGNUP_CHECK_TEXT.agree;
  return errors;
}

// ── 상단 바 로그인 표시 ──

/** 내 정보 화면에서 이름을 바꾼 뒤 상단 바가 다시 그리도록 보내는 브라우저 이벤트 이름(detail: { displayName }). */
export const ACCOUNT_CHANGED_EVENT = 'account:changed';

export type AccountLinkView = { href: string; label: string; loggedIn: boolean };

/**
 * GET /api/auth/me 응답으로 상단 바 링크를 정해요.
 * 로그인 전·불러오는 중·실패(data가 null)는 '로그인' 링크, 로그인 뒤엔 'OO 님'(→ /me).
 * here는 지금 주소(로그인 뒤 돌아올 곳). safeNext로 좁혀서 붙여요.
 */
export function accountLinkView(data: unknown, here?: string): AccountLinkView {
  const user = data && typeof data === 'object' ? (data as { user?: unknown }).user : null;
  const name = user && typeof user === 'object' ? (user as { displayName?: unknown }).displayName : null;
  if (typeof name === 'string' && name.trim()) return { href: '/me', label: `${name.trim()} 님`, loggedIn: true };
  const next = safeNext(here);
  const onAccountPage = /^\/(login|signup|recover)(?:[/?#]|$)/.test(next);
  const href = next === '/' || onAccountPage ? '/login' : `/login?next=${encodeURIComponent(next)}`;
  return { href, label: '로그인', loggedIn: false };
}

/** 상단 바 '관리' 링크 글자와 주소. */
export const ADMIN_LINK = Object.freeze({ href: '/admin', label: '관리' });

/**
 * GET /api/auth/me 응답으로 상단 바 '관리' 링크를 보일지 정해요.
 * 로그인한 사용자(user가 객체)이고 서버가 admin: true라고 했을 때만 링크, 그 밖(user: null·admin 없음·false·이상한 값)은 null.
 * 권한 판정은 서버(/admin 페이지·관리자 API의 가드)가 매 요청 다시 해요 — 이 링크는 보여 주기만 해요.
 */
export function adminLinkView(data: unknown): { href: string; label: string } | null {
  if (!data || typeof data !== 'object') return null;
  const { user, admin } = data as { user?: unknown; admin?: unknown };
  if (!user || typeof user !== 'object') return null;
  return admin === true ? { href: ADMIN_LINK.href, label: ADMIN_LINK.label } : null;
}
