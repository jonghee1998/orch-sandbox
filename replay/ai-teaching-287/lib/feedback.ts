// 의견 보내기(POST /api/feedback) 검사 규칙과 피드백 전용 시도 제한 키(순수 TypeScript, 파일 읽기·DB 없음).
// 레슨 ID 목록과 AI 목록은 호출하는 쪽이 넘긴다(서버: lib/lesson-catalog.ts의 lessonCatalog·providerList).
// 계정용 시도 제한 키(lib/auth/rate-limit.ts attemptKeys: 'id:'·'ip:')와 섞이지 않게 'fb:' 접두어만 쓴다.
import { LEVELS, type Level } from './curriculum.ts';

export const FEEDBACK_KINDS = ['confused', 'wrong', 'bug', 'idea', 'other'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** 화면에 보이는 종류 이름 */
export const FEEDBACK_KIND_LABELS: Readonly<Record<FeedbackKind, string>> = Object.freeze({
  confused: '이해 안 돼요',
  wrong: '틀린 내용',
  bug: '오류',
  idea: '제안',
  other: '기타',
});

/** 본문 최대 길이(코드 포인트 기준) */
export const FEEDBACK_BODY_MAX = 1000;
/** 화면 경로 최대 길이 */
export const FEEDBACK_PAGE_MAX = 200;
/** 의견 요청 본문 상한(바이트). 1000자를 \u 이스케이프로 보내도 들어가게 넉넉히 둔다. */
export const FEEDBACK_MAX_BYTES = 16 * 1024;

export const FEEDBACK_MESSAGES = Object.freeze({
  badKind: '의견 종류를 골라 주세요.',
  emptyBody: '의견 내용을 적어 주세요.',
  longBody: `의견은 ${FEEDBACK_BODY_MAX}자까지 쓸 수 있어요.`,
  badPage: '어느 화면에서 보낸 의견인지 알 수 없어요. 화면을 새로 고친 뒤 다시 보내 주세요.',
});

export type FeedbackInput = {
  kind: FeedbackKind;
  body: string;
  page: string;
  lessonId: string | null;
  level: Level | null;
  ai: string | null;
};

export type FeedbackContext = {
  /** 실제 레슨 ID 목록 */
  lessonIds: { has(id: string): boolean };
  /** content/providers.json의 AI id 목록 */
  aiIds: readonly string[];
};

export type FeedbackCheck = { ok: true; value: FeedbackInput } | { ok: false; error: string };

// 줄바꿈(\n)·탭(\t)은 남기고 그 밖의 제어 문자(C0·DEL·C1)는 지운다.
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

export function isFeedbackKind(x: unknown): x is FeedbackKind {
  return typeof x === 'string' && (FEEDBACK_KINDS as readonly string[]).includes(x);
}

/** 본문: 제어 문자 제거 → 앞뒤 공백 제거 → 1~1000자(코드 포인트). */
export function checkFeedbackBody(x: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof x !== 'string') return { ok: false, error: FEEDBACK_MESSAGES.emptyBody };
  const cleaned = x.replace(/\r\n?/g, '\n').replace(CONTROL_RE, '').trim();
  const length = [...cleaned].length;
  if (length === 0) return { ok: false, error: FEEDBACK_MESSAGES.emptyBody };
  if (length > FEEDBACK_BODY_MAX) return { ok: false, error: FEEDBACK_MESSAGES.longBody };
  return { ok: true, value: cleaned };
}

const PAGE_BASE = 'https://feedback.invalid';

/**
 * 화면 경로: '/'로 시작하는 같은 사이트 경로만. 쿼리·해시는 떼고, 200자 이내.
 * '//'·'/\'(다른 사이트로 해석될 수 있음)·제어 문자·외부 URL은 null.
 */
export function normalizeFeedbackPage(x: unknown): string | null {
  if (typeof x !== 'string') return null;
  if (!x.startsWith('/') || x.startsWith('//') || x.startsWith('/\\')) return null;
  if (/[\u0000-\u001F\u007F\\]/.test(x)) return null;
  const raw = x.split(/[?#]/, 1)[0];
  let url: URL;
  try {
    url = new URL(raw, PAGE_BASE);
  } catch {
    return null;
  }
  if (url.origin !== PAGE_BASE) return null;
  const path = url.pathname;
  if (!path.startsWith('/') || path.startsWith('//') || path.length > FEEDBACK_PAGE_MAX) return null;
  return path;
}

export function normalizeFeedbackLesson(x: unknown, lessonIds: FeedbackContext['lessonIds']): string | null {
  return typeof x === 'string' && x.length > 0 && x.length <= 100 && lessonIds.has(x) ? x : null;
}

export function normalizeFeedbackLevel(x: unknown): Level | null {
  return typeof x === 'string' && (LEVELS as readonly string[]).includes(x) ? (x as Level) : null;
}

/**
 * AI: 배열 또는 쉼표로 이은 문자열. 아는 id만 남겨 중복 제거·정렬 후 쉼표로 잇는다(예: 'chatgpt,claude').
 * 남는 것이 없으면 null.
 */
export function normalizeFeedbackAi(x: unknown, aiIds: readonly string[]): string | null {
  let parts: unknown[];
  if (Array.isArray(x)) parts = x.slice(0, 20);
  else if (typeof x === 'string') parts = x.slice(0, 200).split(',');
  else return null;
  const known = new Set(aiIds);
  const picked = new Set<string>();
  for (const p of parts) {
    if (typeof p !== 'string') continue;
    const id = p.trim();
    if (known.has(id)) picked.add(id);
  }
  if (!picked.size) return null;
  return [...picked].sort().join(',');
}

/** 요청 본문 전체 검사. kind·body·page가 틀리면 오류(400), lessonId·level·ai는 모르면 null. */
export function checkFeedback(x: Record<string, unknown>, ctx: FeedbackContext): FeedbackCheck {
  if (!isFeedbackKind(x.kind)) return { ok: false, error: FEEDBACK_MESSAGES.badKind };
  const body = checkFeedbackBody(x.body);
  if (!body.ok) return body;
  const page = normalizeFeedbackPage(x.page);
  if (page === null) return { ok: false, error: FEEDBACK_MESSAGES.badPage };
  return {
    ok: true,
    value: {
      kind: x.kind,
      body: body.value,
      page,
      lessonId: normalizeFeedbackLesson(x.lessonId, ctx.lessonIds),
      level: normalizeFeedbackLevel(x.level),
      ai: normalizeFeedbackAi(x.ai, ctx.aiIds),
    },
  };
}

// ---------- 피드백 전용 시도 제한 키 ----------
export const FEEDBACK_NOADDR_KEY = 'fb:noaddr';

export function feedbackIpKey(address: string): string {
  return `fb:ip:${address}`;
}

export function feedbackUserKey(userId: string | number): string {
  return `fb:user:${userId}`;
}

/**
 * 의견 보내기 시도 제한 키. 주소가 있으면 'fb:ip:<주소>', 로그인했으면 'fb:user:<id>'도 함께.
 * 주소를 못 얻은 익명 요청은 공용 'fb:noaddr'(남용을 막는 쪽을 택함).
 */
export function feedbackAttemptKeys(address: string | null, userId: string | number | null): string[] {
  const keys: string[] = [];
  if (address) keys.push(feedbackIpKey(address));
  if (userId !== null && userId !== undefined && String(userId)) keys.push(feedbackUserKey(userId));
  if (!keys.length) keys.push(FEEDBACK_NOADDR_KEY);
  return keys;
}
