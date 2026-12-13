// 관리 화면 피드백 탭의 규칙(순수 TypeScript, DB·파일 없음 — 화면 컴포넌트와 npm test가 바로 불러요).
// - 주소 쿼리(?kind=&lesson=&status=&page=) → 필터. 모르는 값은 기본값으로(오류 없음).
// - 필터 → 주소(기본값은 빼요).
// - 목록 항목·'이해 안 돼요' 순위 모양.
// 실제 조회 SQL은 lib/admin-feedback.ts(서버 전용)에 있어요.
import { FEEDBACK_KINDS, isFeedbackKind, type FeedbackKind } from './feedback.ts';

/** 처리 여부 필터: 미처리(handled_at 없음)·처리됨(있음)·전체. 기본은 미처리(할 일 목록). */
export const FEEDBACK_STATUSES = ['open', 'handled', 'all'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export type AdminFeedbackFilter = {
  kind: FeedbackKind | null;
  lesson: string | null;
  status: FeedbackStatus;
  /** 1부터. */
  page: number;
};

export const DEFAULT_FEEDBACK_FILTER: Readonly<AdminFeedbackFilter> = Object.freeze({ kind: null, lesson: null, status: 'open', page: 1 });

/** 한 쪽에 보이는 의견 수. */
export const FEEDBACK_PAGE_SIZE = 20;
/** '이해 안 돼요' 순위: 최근 며칠. */
export const FEEDBACK_RANK_DAYS = 30;
/** '이해 안 돼요' 순위: 몇 개까지 보여 줄지. */
export const FEEDBACK_RANK_LIMIT = 10;
/** 쪽 번호 상한(OFFSET이 터무니없이 커지지 않게). */
export const FEEDBACK_PAGE_MAX = 100000;

/** 의견 id(bigserial 양의 정수). */
export const FEEDBACK_ID_RE = /^[1-9]\d{0,17}$/;
/** 레슨 필터 값으로 받는 모양(레슨 id: 영문·숫자·-·_ 100자 이내). 값은 SQL 매개변수로만 써요. */
export const FEEDBACK_LESSON_PARAM_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

export type SearchParams = Readonly<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** 주소 쿼리 → 필터. 모르는 값·틀린 모양은 기본값(전체 종류·전체 레슨·미처리·1쪽). */
export function parseFeedbackFilter(sp: SearchParams | null | undefined): AdminFeedbackFilter {
  const q = sp ?? {};
  const kind = first(q.kind);
  const lesson = first(q.lesson);
  const status = first(q.status);
  const pageRaw = first(q.page);
  const page = typeof pageRaw === 'string' && /^[1-9]\d{0,5}$/.test(pageRaw) ? Math.min(Number(pageRaw), FEEDBACK_PAGE_MAX) : 1;
  return {
    kind: isFeedbackKind(kind) ? kind : null,
    lesson: typeof lesson === 'string' && FEEDBACK_LESSON_PARAM_RE.test(lesson) ? lesson : null,
    status: (FEEDBACK_STATUSES as readonly string[]).includes(status ?? '') ? (status as FeedbackStatus) : 'open',
    page,
  };
}

/** 필터 → '/admin/feedback?…'. 기본값(종류·레슨 없음, 미처리, 1쪽)은 빼요. */
export function feedbackFilterHref(filter: Partial<AdminFeedbackFilter>): string {
  const p = new URLSearchParams();
  if (filter.kind) p.set('kind', filter.kind);
  if (filter.lesson) p.set('lesson', filter.lesson);
  if (filter.status && filter.status !== 'open') p.set('status', filter.status);
  if (filter.page && filter.page > 1) p.set('page', String(filter.page));
  const s = p.toString();
  return s ? `/admin/feedback?${s}` : '/admin/feedback';
}

/** 전체 개수 → 쪽 수(없으면 1쪽). */
export function feedbackPageCount(total: number, size: number = FEEDBACK_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / size));
}

export type AdminFeedbackItem = {
  /** feedback.id(문자열). */
  id: string;
  /** 저장된 종류(보낼 때 검사돼 FEEDBACK_KINDS 중 하나). */
  kind: string;
  /** 본문 — 화면은 일반 텍스트로만(줄바꿈만 유지) 그려요. */
  body: string;
  /** 보낸 화면 경로. */
  page: string;
  lessonId: string | null;
  level: string | null;
  /** 쉼표로 이은 AI id(예: 'chatgpt,claude'). */
  ai: string | null;
  /** 로그인한 채 보냈는지(누가 보냈는지는 화면에 없음). */
  signedIn: boolean;
  /** ISO. */
  createdAt: string;
  /** 처리 완료 시각(ISO). 미처리면 null. */
  handledAt: string | null;
};

/** '이해 안 돼요' 순위 한 줄. */
export type ConfusedRank = { lessonId: string; count: number };

export type AdminFeedbackList = {
  filter: AdminFeedbackFilter;
  items: readonly AdminFeedbackItem[];
  /** 필터에 맞는 전체 의견 수. */
  total: number;
  pageCount: number;
  /** 레슨 필터 선택지(의견에 나온 레슨 id). */
  lessons: readonly string[];
  /** 최근 30일 미처리 '이해 안 돼요' 순위(많은 순, 같으면 lesson_id 순). */
  ranking: readonly ConfusedRank[];
};

/** 레슨 id 보기 좋은 순서(숫자는 숫자로: 1-2 < 1-10 < 2-1). 순위 동률 순서와는 별개예요. */
export function sortLessonIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export { FEEDBACK_KINDS };
