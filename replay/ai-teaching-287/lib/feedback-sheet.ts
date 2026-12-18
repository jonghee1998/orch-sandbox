// 의견 보내기 시트의 상태·첨부 정보·보내기 결과·열고 닫기(순수 TypeScript — JSX·fetch·DOM 없음).
// 화면(components/FeedbackSheet.tsx)과 테스트(tests/feedback-sheet.test.mjs)가 같은 함수를 써요.
// 첨부 정보(화면 경로·레슨·수준·AI)는 '함께 보내는 정보' 표시와 POST 본문을 같은 값(FeedbackAttachment)에서 만들어요.
// 수준·AI는 시트가 주소 쿼리를 따로 읽지 않아요 — 화면이 실제로 적용한 값(lib/learner-settings.ts resolveLearnerSettings,
// components/useLearnerSettings 훅: 유효한 ?level·?ai > 저장값 > 기본값)을 받아요.

import type { Level } from './curriculum.ts';
import {
  FEEDBACK_BODY_MAX,
  FEEDBACK_KINDS,
  FEEDBACK_KIND_LABELS,
  FEEDBACK_MESSAGES,
  checkFeedbackBody,
  isFeedbackKind,
  normalizeFeedbackPage,
  type FeedbackKind,
} from './feedback.ts';
import { returnFocus } from './focus-return.ts';
import { lessonNumber } from './lesson-page.ts';
import type { Profile } from './providers.ts';
import { UI_TEXT } from './ui-text.ts';

export { FEEDBACK_BODY_MAX, FEEDBACK_KINDS, FEEDBACK_KIND_LABELS };

const t = UI_TEXT.feedback;

// ---------- 글자 수 ----------

/** 코드 포인트 기준 글자 수(서버 lib/feedback.ts와 같은 셈). */
export function feedbackLength(s: string): number {
  return [...s].length;
}

/** 1000자(코드 포인트)를 넘는 입력은 잘라요 — 그 이상은 입력이 막혀요. */
export function clampFeedbackBody(s: string): string {
  const chars = [...s];
  return chars.length > FEEDBACK_BODY_MAX ? chars.slice(0, FEEDBACK_BODY_MAX).join('') : s;
}

export function remainingChars(s: string): number {
  return Math.max(0, FEEDBACK_BODY_MAX - feedbackLength(s));
}

// ---------- 첨부 정보 ----------

/** 화면이 넘기는 맥락. level·profile은 화면이 실제로 적용한 값이에요. */
export type FeedbackContextInput = {
  page: string;
  lessonId?: string | null;
  level: Level;
  profile: Profile | null;
};

/** POST 본문에 들어가는 첨부 필드(표시도 이 값에서 만들어요). */
export type FeedbackAttachment = {
  page: string;
  lessonId: string | null;
  level: Level;
  /** AI id를 중복 없이 정렬해 쉼표로 이은 값(서버 normalizeFeedbackAi와 같은 모양). 안 골랐으면 null */
  ai: string | null;
};

export function feedbackAttachment(ctx: FeedbackContextInput): FeedbackAttachment {
  const ids = [...new Set((ctx.profile?.ais ?? []).map((e) => e.ai))].sort();
  return {
    page: normalizeFeedbackPage(ctx.page) ?? '/',
    lessonId: ctx.lessonId ? ctx.lessonId : null,
    level: ctx.level,
    ai: ids.length ? ids.join(',') : null,
  };
}

export type AttachmentRow = { key: 'page' | 'lesson' | 'level' | 'ai'; label: string; value: string };

/** '함께 보내는 정보' 줄. 첨부 값 하나에서만 만들어요. */
export function attachmentRows(a: FeedbackAttachment): AttachmentRow[] {
  const levelLabel = UI_TEXT.survey.levels[a.level]?.label ?? a.level;
  const aiNames = a.ai
    ? a.ai
        .split(',')
        .map((id) => (UI_TEXT.survey.ais as Record<string, string>)[id] ?? id)
        .join(', ')
    : t.attachNoAi;
  const rows: AttachmentRow[] = [{ key: 'page', label: t.attachPage, value: a.page }];
  if (a.lessonId) rows.push({ key: 'lesson', label: t.attachLesson, value: `${UI_TEXT.lesson.label} ${lessonNumber(a.lessonId)}` });
  rows.push({ key: 'level', label: t.attachLevel, value: levelLabel });
  rows.push({ key: 'ai', label: t.attachAi, value: aiNames });
  return rows;
}

export type FeedbackPayload = {
  kind: FeedbackKind;
  body: string;
  page: string;
  lessonId: string | null;
  level: Level;
  ai: string | null;
};

export function feedbackPayload(kind: FeedbackKind, body: string, a: FeedbackAttachment): FeedbackPayload {
  return { kind, body, page: a.page, lessonId: a.lessonId, level: a.level, ai: a.ai };
}

// ---------- 시트 상태 ----------

export type FeedbackStatus = 'editing' | 'sending' | 'error' | 'sent';

export type FeedbackFormState = {
  kind: FeedbackKind | null;
  body: string;
  status: FeedbackStatus;
  /** 오류 문구(해요체). 없으면 '' */
  error: string;
};

export function initialFeedbackForm(kind: FeedbackKind | null = null): FeedbackFormState {
  return { kind, body: '', status: 'editing', error: '' };
}

export type FeedbackAction =
  | { type: 'kind'; kind: FeedbackKind }
  | { type: 'body'; body: string }
  | { type: 'send' }
  | { type: 'invalid'; error: string }
  | { type: 'failed'; error: string }
  | { type: 'sent' };

export function feedbackReducer(s: FeedbackFormState, a: FeedbackAction): FeedbackFormState {
  switch (a.type) {
    case 'kind':
      if (s.status === 'sending' || s.status === 'sent' || !isFeedbackKind(a.kind)) return s;
      return { ...s, kind: a.kind, error: s.status === 'editing' ? '' : s.error };
    case 'body':
      if (s.status === 'sending' || s.status === 'sent') return s;
      return { ...s, body: clampFeedbackBody(a.body) };
    case 'send':
      if (s.status === 'sending' || s.status === 'sent') return s;
      return { ...s, status: 'sending', error: '' };
    case 'invalid':
      return { ...s, status: 'editing', error: a.error };
    case 'failed':
      // 입력(kind·body)은 그대로 두고 오류와 '다시 보내기'만 보여요.
      return { ...s, status: 'error', error: a.error };
    case 'sent':
      return { ...s, status: 'sent', error: '' };
    default:
      return s;
  }
}

/** 보내기 전 화면에서 거르는 검사. 통과하면 null, 아니면 해요체 문구. */
export function precheckFeedback(s: Pick<FeedbackFormState, 'kind' | 'body'>): string | null {
  if (!s.kind) return FEEDBACK_MESSAGES.badKind;
  const b = checkFeedbackBody(s.body);
  return b.ok ? null : b.error;
}

// ---------- 보내기 ----------

export type PostFn = (url: string, payload: Record<string, unknown>) => Promise<{ status: number; body: Record<string, unknown> | null }>;

export type SendOutcome = { ok: true } | { ok: false; reason: 'network' | 'invalid' | 'limited' | 'failed'; error: string };

/** 응답 상태 → 결과. 400이면 서버가 준 해요체 문구(없으면 기본 문구). */
export function sendOutcome(status: number, body: Record<string, unknown> | null): SendOutcome {
  if (status === 201 || status === 200) return { ok: true };
  if (status === 400) {
    const msg = body && typeof body.error === 'string' && body.error ? body.error : t.errInvalid;
    return { ok: false, reason: 'invalid', error: msg };
  }
  if (status === 429) return { ok: false, reason: 'limited', error: t.errLimited };
  return { ok: false, reason: 'failed', error: t.errFailed };
}

export const FEEDBACK_URL = '/api/feedback';

export async function sendFeedback(post: PostFn, payload: FeedbackPayload): Promise<SendOutcome> {
  try {
    const r = await post(FEEDBACK_URL, payload as unknown as Record<string, unknown>);
    return sendOutcome(r.status, r.body);
  } catch {
    return { ok: false, reason: 'network', error: t.errNetwork };
  }
}

/**
 * 보내기 한 번: 미리 검사 → sending → 결과(sent / failed). 실패해도 입력은 남아요.
 * getState·dispatch는 화면(useReducer)이나 테스트가 넘겨요.
 */
export async function submitFeedback(
  state: FeedbackFormState,
  attachment: FeedbackAttachment,
  dispatch: (a: FeedbackAction) => void,
  post: PostFn,
): Promise<SendOutcome | null> {
  if (state.status === 'sending' || state.status === 'sent') return null;
  const problem = precheckFeedback(state);
  if (problem) {
    dispatch({ type: 'invalid', error: problem });
    return null;
  }
  dispatch({ type: 'send' });
  const out = await sendFeedback(post, feedbackPayload(state.kind as FeedbackKind, state.body, attachment));
  dispatch(out.ok ? { type: 'sent' } : { type: 'failed', error: out.error });
  return out;
}

// ---------- 열고 닫기(모든 진입점이 같이 쓰는 저장소) ----------

export type Focusable = { focus(): void };

/** 레슨 화면이 알려 주는 맥락(헤더·하단 메뉴에서 열어도 레슨 id와 레슨이 적용한 수준·AI가 붙어요). */
export type PageContext = { lessonId: string | null; level: Level; profile: Profile | null };

export type OpenOptions = {
  /** 닫은 뒤 포커스를 돌려줄 버튼 */
  opener?: Focusable | null;
  /** 미리 고를 종류(레슨 '이해 안 돼요'는 'confused') */
  kind?: FeedbackKind | null;
  /** 연 화면이 직접 넘기는 맥락(레슨 버튼) */
  context?: PageContext | null;
};

export type FeedbackSheetSnapshot = {
  open: boolean;
  /** 열 때마다 늘어나요(시트를 새로 그리는 key) */
  seq: number;
  kind: FeedbackKind | null;
  context: PageContext | null;
  page: PageContext | null;
};

export type FeedbackSheetStore = {
  subscribe(fn: () => void): () => void;
  getSnapshot(): FeedbackSheetSnapshot;
  open(opts?: OpenOptions): void;
  /** 닫고 연 버튼으로 포커스를 돌려줘요. */
  close(): void;
  setPage(ctx: PageContext | null): void;
};

export function createFeedbackSheetStore(): FeedbackSheetStore {
  let snap: FeedbackSheetSnapshot = { open: false, seq: 0, kind: null, context: null, page: null };
  let opener: Focusable | null = null;
  const subs = new Set<() => void>();
  const set = (next: FeedbackSheetSnapshot) => {
    snap = next;
    for (const fn of [...subs]) fn();
  };
  return {
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    getSnapshot: () => snap,
    open(opts = {}) {
      opener = opts.opener ?? null;
      set({ ...snap, open: true, seq: snap.seq + 1, kind: opts.kind ?? null, context: opts.context ?? null });
    },
    close() {
      if (!snap.open) return;
      const back = opener;
      opener = null;
      set({ ...snap, open: false, kind: null, context: null });
      // 연 버튼으로만 돌려줘요(사라졌거나 건너뛰기 링크면 아무 데도 보내지 않아요).
      returnFocus([back]);
    },
    setPage(ctx) {
      set({ ...snap, page: ctx });
    },
  };
}

let shared: FeedbackSheetStore | null = null;
/** 한 화면의 모든 진입점(상단 바·모바일 버튼·하단 메뉴·레슨 버튼)이 같이 쓰는 저장소 */
export function sharedFeedbackSheet(): FeedbackSheetStore {
  if (!shared) shared = createFeedbackSheetStore();
  return shared;
}

/**
 * 시트가 쓸 맥락: 연 버튼이 넘긴 값 > 레슨 화면이 알려 준 값 > 화면 공용 값(같은 훅으로 정한 수준·AI, 레슨 없음).
 */
export function pickContext(snap: Pick<FeedbackSheetSnapshot, 'context' | 'page'>, fallback: PageContext): PageContext {
  return snap.context ?? snap.page ?? fallback;
}

/** 시트 안 키 처리: Esc면 닫기 */
export function sheetKeyAction(key: string): 'close' | null {
  return key === 'Escape' || key === 'Esc' ? 'close' : null;
}
