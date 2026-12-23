// 관리 화면(/admin) 안쪽 그림(훅·fetch·세션 읽기 없음). JSX 없이 createElement로 써서 npm test(node)가 가짜 데이터로 바로 렌더해 확인해요.
// 데이터는 페이지가 requireAdminPage() → lib/admin-pages.ts 로더 순서로 읽어 넘겨요.
// 기존 내 정보 화면(.acct-page·.acct-block)의 틀을 그대로 쓰고, 탭은 알약(.admin-tabs)이에요.
// 표(.admin-table)는 넓은 화면에서 표, 좁은 화면(720px 이하)에서 줄마다 카드로 접혀요(칸 이름은 data-label).

import { Fragment, createElement as h, type ReactElement, type ReactNode } from 'react';
import type { AdminFeedbackTabData, AdminTab, AdminTabData, AdminUserPageData, AdminUserSummary, AdminViewer } from '../lib/admin-pages.ts';
import { EMPTY_MARK, formatKst, formatKstDate, lessonLabel, rateText } from '../lib/admin-progress-calc.ts';
import {
  DEFAULT_FEEDBACK_FILTER,
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  feedbackFilterHref,
  type AdminFeedbackFilter,
  type AdminFeedbackItem,
} from '../lib/admin-feedback-calc.ts';
import { FEEDBACK_KIND_LABELS, isFeedbackKind } from '../lib/feedback.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { LEVELS, type Level } from '../lib/curriculum.ts';

/** 관리 화면 탭 순서와 주소. ADMIN_ROUTES(lib/admin.ts)의 페이지 항목과 같아야 해요(tests/admin-pages.test.mjs). */
export const ADMIN_TABS: readonly { key: AdminTab; href: string }[] = Object.freeze([
  Object.freeze({ key: 'users' as const, href: '/admin' }),
  Object.freeze({ key: 'feedback' as const, href: '/admin/feedback' }),
]);

/** 가입자 상세 주소. id는 users.id(숫자 문자열). */
export const adminUserHref = (id: string): string => `/admin/users/${encodeURIComponent(id)}`;

const levelText = (level: Level | null): string => (level ? UI_TEXT.survey.levels[level].label : EMPTY_MARK);

/** 제목·안내·탭 알약(모든 관리 화면 공통). current는 지금 탭(상세 화면은 그 탭을 지금 탭으로). */
function AdminHead({ viewer, current, currentIsPage }: { viewer: AdminViewer; current: AdminTab; currentIsPage: boolean }) {
  const t = UI_TEXT.admin;
  return h(
    Fragment,
    null,
    h('h1', null, t.title),
    h('p', { className: 'lede' }, `${t.lede} `, h('b', null, viewer.displayName), ` ${t.viewerTail}`),
    h(
      'nav',
      { className: 'admin-tabs', 'aria-label': t.tabsLabel },
      h(
        'ul',
        null,
        ...ADMIN_TABS.map((tab) =>
          h(
            'li',
            { key: tab.key },
            h(
              'a',
              { href: tab.href, 'aria-current': tab.key === current ? (currentIsPage ? 'page' : 'true') : undefined },
              t.tabs[tab.key],
            ),
          ),
        ),
      ),
    ),
  );
}

type Col = { key: string; label: string; className?: string };

/** 표 하나. 칸마다 data-label을 달아 좁은 화면 카드에서 칸 이름으로 보여요. */
function AdminTable({ name, cols, rows }: { name: string; cols: readonly Col[]; rows: readonly { key: string; cells: readonly ReactNode[] }[] }) {
  return h(
    'table',
    { className: `admin-table admin-table-${name}` },
    h('thead', null, h('tr', null, ...cols.map((c) => h('th', { key: c.key, scope: 'col', className: c.className }, c.label)))),
    h(
      'tbody',
      null,
      ...rows.map((r) =>
        h(
          'tr',
          { key: r.key },
          ...r.cells.map((cell, i) =>
            i === 0
              ? h('th', { key: cols[i].key, scope: 'row', className: cols[i].className }, cell)
              : // 카드(좁은 화면)에서 칸 이름(::before)과 값 두 칸이 되게 값을 한 덩어리로 감싸요.
                h('td', { key: cols[i].key, 'data-label': cols[i].label, className: cols[i].className }, h('span', null, cell)),
          ),
        ),
      ),
    ),
  );
}

function UsersTable({ items }: { items: readonly AdminUserSummary[] }) {
  const t = UI_TEXT.admin.users;
  const cols: Col[] = [
    { key: 'name', label: t.cols.name },
    { key: 'loginId', label: t.cols.loginId },
    { key: 'createdAt', label: t.cols.createdAt, className: 'num' },
    { key: 'level', label: t.cols.level, className: 'nw' },
    { key: 'lastSeen', label: t.cols.lastSeen },
    { key: 'done', label: t.cols.done, className: 'num' },
  ];
  return h(AdminTable, {
    name: 'users',
    cols,
    rows: items.map((u) => ({
      key: u.id,
      cells: [
        h('a', { href: adminUserHref(u.id) }, u.displayName),
        u.loginId,
        formatKstDate(u.createdAt),
        u.level ? levelText(u.level) : h('span', { className: 'admin-dim' }, EMPTY_MARK),
        u.lastSeen
          ? h(Fragment, null, lessonLabel(u.lastSeen.lessonId), h('small', null, formatKst(u.lastSeen.seenAt)))
          : h('span', { className: 'admin-dim' }, EMPTY_MARK),
        t.doneUnit(u.doneCount),
      ],
    })),
  });
}

/** 피드백 탭에서 미처리 의견마다 '처리 완료' 칸을 그리는 함수. 페이지는 클라이언트 칸(AdminFeedbackHandled)을 넣어요. */
export type RenderHandled = (item: AdminFeedbackItem) => ReactNode;

export function AdminView({ data, renderHandled }: { data: AdminTabData; renderHandled?: RenderHandled }): ReactElement {
  if (data.tab === 'feedback') return h(AdminFeedbackView, { data, renderHandled });
  const section = UI_TEXT.admin.users;
  const users = data.items;
  return h(
    Fragment,
    null,
    h(AdminHead, { viewer: data.viewer, current: data.tab, currentIsPage: true }),
    h(
      'section',
      { className: 'acct-block admin-sec', 'data-admin-tab': data.tab, 'aria-labelledby': `admin-${data.tab}-h` },
      h('h2', { id: `admin-${data.tab}-h` }, section.heading),
      users.length === 0 ? h('p', { className: 'admin-empty', 'data-admin-empty': data.tab }, section.empty) : null,
      users.length > 0
        ? h(
            Fragment,
            null,
            h('p', { className: 'admin-note' }, `${UI_TEXT.admin.users.count(users.length)} ${UI_TEXT.admin.users.note}`),
            h(UsersTable, { items: users }),
          )
        : null,
    ),
  );
}

// ---------- 피드백 탭(/admin/feedback) ----------
// 본문은 React 글자 노드로만 넣어요(HTML로 해석하지 않음 — dangerouslySetInnerHTML 금지). 줄바꿈은 CSS(pre-wrap)로만 살려요.

const kindLabel = (kind: string): string => (isFeedbackKind(kind) ? FEEDBACK_KIND_LABELS[kind] : kind);
const feedbackLevelText = (level: string | null): string =>
  level && (LEVELS as readonly string[]).includes(level) ? UI_TEXT.survey.levels[level as Level].label : EMPTY_MARK;
function aiText(ai: string | null): string {
  if (!ai) return EMPTY_MARK;
  const names = UI_TEXT.survey.ais as Readonly<Record<string, string>>;
  return ai
    .split(',')
    .filter(Boolean)
    .map((id) => names[id] ?? id)
    .join(', ');
}
const isDefaultFilter = (f: AdminFeedbackFilter): boolean =>
  f.kind === DEFAULT_FEEDBACK_FILTER.kind && f.lesson === DEFAULT_FEEDBACK_FILTER.lesson && f.status === DEFAULT_FEEDBACK_FILTER.status;

/** 처리 상태 칸(서버 렌더 기본값 겸 클라이언트 칸 AdminFeedbackHandled의 그림). */
export type AdminHandledViewProps = {
  handledAt: string | null;
  busy?: boolean;
  message?: { kind: 'ok' | 'err'; text: string } | null;
  onMark?: () => void;
};

/** 처리 완료 API 응답 → 다음 상태. 200이면 처리 시각, 그 밖은 안내 문구. */
export function adminHandledResult(
  status: number,
  body: Record<string, unknown> | null,
): { kind: 'done'; handledAt: string } | { kind: 'err'; text: string } {
  const t = UI_TEXT.admin.feedback;
  const at = body?.handledAt;
  if (status === 200 && typeof at === 'string' && at) return { kind: 'done', handledAt: at };
  if (status === 404) return { kind: 'err', text: t.errNotFound };
  return { kind: 'err', text: t.errFailed };
}

export function AdminHandledView(p: AdminHandledViewProps): ReactElement {
  const t = UI_TEXT.admin.feedback;
  const msg = p.message
    ? h('span', { className: p.message.kind === 'ok' ? 'acct-notice' : 'form-msg err', role: p.message.kind === 'ok' ? 'status' : 'alert' }, p.message.text)
    : null;
  if (p.handledAt) {
    return h(
      'div',
      { className: 'admin-fb-act', 'data-handled': 'true' },
      h('span', { className: 'admin-fb-state done' }, t.handledAt(formatKst(p.handledAt))),
      msg,
    );
  }
  return h(
    'div',
    { className: 'admin-fb-act', 'data-handled': 'false' },
    h('span', { className: 'admin-fb-state' }, t.open),
    h(
      'button',
      { type: 'button', className: 'btn outline', onClick: p.onMark, disabled: p.busy, 'aria-busy': p.busy || undefined },
      p.busy ? t.busy : t.mark,
    ),
    msg,
  );
}

function FeedbackFilterForm({ filter, lessons }: { filter: AdminFeedbackFilter; lessons: readonly string[] }) {
  const t = UI_TEXT.admin.feedback;
  const select = (name: string, label: string, value: string, options: readonly (readonly [string, string])[]) =>
    h(
      'div',
      { className: 'admin-fb-field' },
      h('label', { htmlFor: `fb-${name}` }, label),
      h('select', { id: `fb-${name}`, name, defaultValue: value }, ...options.map(([v, text]) => h('option', { key: v, value: v }, text))),
    );
  return h(
    'form',
    { className: 'admin-fb-filter', method: 'get', action: '/admin/feedback', role: 'search', 'aria-label': t.filter.label },
    select('kind', t.filter.kind, filter.kind ?? '', [['', t.filter.allKinds], ...FEEDBACK_KINDS.map((k) => [k, FEEDBACK_KIND_LABELS[k]] as const)]),
    select('lesson', t.filter.lesson, filter.lesson ?? '', [['', t.filter.allLessons], ...lessons.map((l) => [l, lessonLabel(l)] as const)]),
    select('status', t.filter.status, filter.status, FEEDBACK_STATUSES.map((s) => [s, t.status[s]] as const)),
    h(
      'div',
      { className: 'admin-fb-filter-act' },
      h('button', { type: 'submit', className: 'btn' }, t.filter.submit),
      isDefaultFilter(filter) ? null : h('a', { href: feedbackFilterHref({}) }, t.filter.reset),
    ),
  );
}

function FeedbackItemView({ item, renderHandled }: { item: AdminFeedbackItem; renderHandled?: RenderHandled }) {
  const t = UI_TEXT.admin.feedback;
  const meta: [string, string, string][] = [
    ['page', t.meta.page, item.page],
    ['lesson', t.meta.lesson, lessonLabel(item.lessonId)],
    ['level', t.meta.level, feedbackLevelText(item.level)],
    ['ai', t.meta.ai, aiText(item.ai)],
    ['who', t.meta.who, item.signedIn ? t.meta.signedIn : t.meta.anonymous],
  ];
  return h(
    'li',
    { className: 'admin-fb', 'data-feedback-id': item.id },
    h(
      'div',
      { className: 'admin-fb-head' },
      h('span', { className: 'admin-fb-kind', 'data-kind': item.kind }, kindLabel(item.kind)),
      h('time', { dateTime: item.createdAt }, formatKst(item.createdAt)),
    ),
    h('p', { className: 'admin-fb-body' }, item.body),
    h(
      'dl',
      { className: 'admin-fb-meta' },
      ...meta.map(([key, label, value]) => h('div', { key }, h('dt', null, label), h('dd', { 'data-fb-meta': key }, value))),
    ),
    item.handledAt || !renderHandled ? h(AdminHandledView, { handledAt: item.handledAt }) : renderHandled(item),
  );
}

function FeedbackPager({ filter, pageCount }: { filter: AdminFeedbackFilter; pageCount: number }) {
  const t = UI_TEXT.admin.feedback.pager;
  if (pageCount <= 1) return null;
  const link = (page: number, text: string, rel: string) =>
    page >= 1 && page <= pageCount
      ? h('a', { href: feedbackFilterHref({ ...filter, page }), rel }, text)
      : h('span', { 'aria-disabled': 'true' }, text);
  return h(
    'nav',
    { className: 'admin-pager', 'aria-label': t.label },
    link(filter.page - 1, t.prev, 'prev'),
    h('span', { className: 'admin-pager-at' }, t.at(filter.page, pageCount)),
    link(filter.page + 1, t.next, 'next'),
  );
}

function ConfusedRanking({ ranking }: { ranking: AdminFeedbackTabData['ranking'] }) {
  const t = UI_TEXT.admin.feedback.rank;
  return h(
    'section',
    { className: 'acct-block admin-sec admin-rank', 'aria-labelledby': 'admin-rank-h' },
    h('h2', { id: 'admin-rank-h' }, t.heading),
    h('p', { className: 'admin-note' }, t.note),
    ranking.length === 0
      ? h('p', { className: 'admin-empty', 'data-admin-empty': 'rank' }, t.empty)
      : h(
          'ol',
          { className: 'admin-rank-list' },
          ...ranking.map((r) =>
            h(
              'li',
              { key: r.lessonId, 'data-rank-lesson': r.lessonId },
              h(
                'a',
                { href: feedbackFilterHref({ kind: 'confused', lesson: r.lessonId, status: 'open' }), 'aria-label': t.view(lessonLabel(r.lessonId)) },
                lessonLabel(r.lessonId),
              ),
              h('span', { className: 'admin-rank-n' }, t.count(r.count)),
            ),
          ),
        ),
  );
}

/** 피드백 탭: '이해 안 돼요' 순위 칸 + 의견 목록 칸(거르기·목록·쪽 넘기기). */
export function AdminFeedbackView({ data, renderHandled }: { data: AdminFeedbackTabData; renderHandled?: RenderHandled }): ReactElement {
  const t = UI_TEXT.admin.feedback;
  const { filter, items, total, pageCount } = data;
  return h(
    Fragment,
    null,
    h(AdminHead, { viewer: data.viewer, current: 'feedback', currentIsPage: true }),
    h(ConfusedRanking, { ranking: data.ranking }),
    h(
      'section',
      { className: 'acct-block admin-sec', 'data-admin-tab': 'feedback', 'aria-labelledby': 'admin-feedback-h' },
      h('h2', { id: 'admin-feedback-h' }, t.heading),
      h(FeedbackFilterForm, { filter, lessons: data.lessons }),
      items.length === 0
        ? h('p', { className: 'admin-empty', 'data-admin-empty': 'feedback' }, total === 0 && isDefaultFilter(filter) ? t.empty : t.emptyFiltered)
        : h(
            Fragment,
            null,
            h('p', { className: 'admin-note' }, `${t.count(total, filter.page, pageCount)} ${t.note}`),
            h('ol', { className: 'admin-fb-list', 'aria-label': t.listLabel }, ...items.map((item) => h(FeedbackItemView, { key: item.id, item, renderHandled }))),
            h(FeedbackPager, { filter, pageCount }),
          ),
    ),
  );
}

/** 가입자 진도 상세(/admin/users/[id]). 진도는 읽기만 하고, reset 칸(비밀번호 초기화, 클라이언트)은 페이지가 넣어요. */
export function AdminUserView({ data, reset }: { data: AdminUserPageData; reset?: ReactNode }): ReactElement {
  const t = UI_TEXT.admin.user;
  const { user, progress } = data.detail;
  const p = progress;
  const rows: [string, string, ReactNode][] = [
    ['loginId', t.rows.loginId, user.loginId],
    ['createdAt', t.rows.createdAt, formatKst(user.createdAt)],
    ['level', t.rows.level, levelText(user.level)],
    ['lastSeen', t.rows.lastSeen, p.lastSeen ? `${lessonLabel(p.lastSeen.lessonId)} · ${formatKst(p.lastSeen.seenAt)}` : EMPTY_MARK],
    ['done', t.rows.done, t.doneText(p.doneCount, p.seenCount)],
    ['quiz', t.rows.quiz, t.quizText(rateText(p.quiz.correct, p.quiz.total), p.quiz.attempts)],
    ['stalled', t.rows.stalled, p.stalled ? t.stalledText(lessonLabel(p.stalled.lessonId), formatKst(p.stalled.seenAt)) : EMPTY_MARK],
  ];
  const cols: Col[] = [
    { key: 'lesson', label: t.cols.lesson },
    { key: 'seenAt', label: t.cols.seenAt, className: 'num' },
    { key: 'doneAt', label: t.cols.doneAt, className: 'num' },
    { key: 'quiz', label: t.cols.quiz, className: 'num' },
    { key: 'attempts', label: t.cols.attempts, className: 'num' },
  ];
  return h(
    Fragment,
    null,
    h(AdminHead, { viewer: data.viewer, current: 'users', currentIsPage: false }),
    h('p', { className: 'admin-back' }, h('a', { href: '/admin' }, t.back)),
    h(
      'section',
      { className: 'acct-block admin-sec', 'data-admin-user': user.id, 'aria-labelledby': 'admin-user-h' },
      h('h2', { id: 'admin-user-h' }, t.heading(user.displayName)),
      h(
        'dl',
        { className: 'acct-rows admin-rows', 'aria-label': t.summaryLabel },
        ...rows.map(([key, label, value]) =>
          h('div', { key, className: 'acct-row-wrap' }, h('div', { className: 'acct-row' }, h('dt', null, label), h('dd', { 'data-admin-row': key }, value))),
        ),
      ),
    ),
    h(
      'section',
      { className: 'acct-block admin-sec', 'aria-labelledby': 'admin-lessons-h' },
      h('h2', { id: 'admin-lessons-h' }, t.lessonsHeading),
      p.lessons.length === 0
        ? h('p', { className: 'admin-empty', 'data-admin-empty': 'lessons' }, t.lessonsEmpty)
        : h(AdminTable, {
            name: 'lessons',
            cols,
            rows: p.lessons.map((l) => ({
              key: l.lessonId,
              cells: [
                lessonLabel(l.lessonId),
                formatKst(l.seenAt),
                formatKst(l.doneAt),
                l.quiz ? rateText(l.quiz.correct, l.quiz.total) : EMPTY_MARK,
                t.attemptsUnit(l.quiz?.attempts ?? 0),
              ],
            })),
          }),
      h('p', { className: 'admin-note' }, t.note),
    ),
    reset ?? null,
  );
}

// ---------- 비밀번호 초기화 칸(상세 화면 아래) ----------
// 상태: 닫힘(idle) → 확인 묻는 중(confirm) → 보내는 중(busy) → 임시 비밀번호 한 번 표시(done) → 닫기(idle + 닫았다는 안내).
// 평문은 done 상태의 props로만 들어오고, 닫으면 부모(components/AdminResetPassword.tsx)가 버려요.

export type AdminResetPhase = 'idle' | 'confirm' | 'busy' | 'done';
export type AdminResetCopy = 'idle' | 'copied' | 'failed';
export type AdminResetViewProps = {
  displayName: string;
  phase: AdminResetPhase;
  /** done일 때만. */
  temporaryPassword?: string | null;
  message?: { kind: 'ok' | 'err'; text: string } | null;
  copy?: AdminResetCopy;
  onOpen?: () => void;
  onCancel?: () => void;
  onConfirm?: () => void;
  onCopy?: () => void;
  onClose?: () => void;
  /** done 제목에 초점을 옮기려고 부모가 넘기는 ref 콜백. */
  doneHeadingRef?: (el: HTMLHeadingElement | null) => void;
};

/**
 * 초기화 API 응답 → 다음 상태. 200이면 임시 비밀번호, 그 밖은 안내 문구(403은 서버 문구).
 * 4xx는 서버가 쓰기 전에 거절한 것(같은 출처·JSON·관리자 가드·대상 확인)이라 '비밀번호는 그대로'라고 말해요.
 * 연결 실패(0)·5xx·임시 비밀번호 없는 200은 커밋됐는지 알 수 없으니 '이미 됐을 수도 있어요'(errUnknown)로 안내해요.
 */
export function adminResetResult(
  status: number,
  body: Record<string, unknown> | null,
): { kind: 'done'; temporaryPassword: string } | { kind: 'err'; text: string } {
  const t = UI_TEXT.admin.user.reset;
  const pw = body?.temporaryPassword;
  if (status === 200 && typeof pw === 'string' && pw) return { kind: 'done', temporaryPassword: pw };
  if (status === 403 && typeof body?.error === 'string') return { kind: 'err', text: body.error };
  if (status === 404) return { kind: 'err', text: t.errNotFound };
  if (status >= 400 && status < 500) return { kind: 'err', text: t.errFailed };
  return { kind: 'err', text: t.errUnknown };
}

export function AdminResetView(p: AdminResetViewProps): ReactElement {
  const t = UI_TEXT.admin.user.reset;
  const msg = p.message
    ? h('p', { className: p.message.kind === 'ok' ? 'acct-notice' : 'form-msg err', role: p.message.kind === 'ok' ? 'status' : 'alert' }, p.message.text)
    : null;
  let inner: ReactElement;
  if (p.phase === 'done' && p.temporaryPassword) {
    inner = h(
      'div',
      { className: 'admin-reset-done', role: 'group', 'aria-labelledby': 'admin-reset-done-h', 'data-reset-phase': 'done' },
      h('h3', { id: 'admin-reset-done-h', tabIndex: -1, ref: p.doneHeadingRef }, t.doneTitle),
      h('p', { className: 'admin-reset-once' }, h('b', null, t.once)),
      h('p', { className: 'code', 'aria-label': t.codeRegion }, h('code', { translate: 'no', 'data-temp-password': '' }, p.temporaryPassword)),
      h('p', null, t.handOver),
      h(
        'div',
        { className: 'acct-edit-actions' },
        h('button', { type: 'button', className: 'btn outline', onClick: p.onCopy }, p.copy === 'copied' ? t.copied : t.copy),
        h('button', { type: 'button', className: 'btn', onClick: p.onClose }, t.close),
      ),
      h('p', { className: 'form-msg err', role: 'status', 'aria-live': 'polite' }, p.copy === 'failed' ? t.copyFail : ''),
    );
  } else if (p.phase === 'confirm' || p.phase === 'busy') {
    const busy = p.phase === 'busy';
    inner = h(
      'div',
      { className: 'acct-reset-box', role: 'group', 'aria-labelledby': 'admin-reset-confirm-h', 'data-reset-phase': p.phase },
      h('h3', { id: 'admin-reset-confirm-h' }, t.confirmTitle(p.displayName)),
      h('ul', { className: 'admin-reset-notes' }, ...t.confirmNotes.map((n, i) => h('li', { key: i }, n))),
      msg,
      h(
        'div',
        { className: 'acct-edit-actions' },
        h(
          'button',
          { type: 'button', className: 'btn danger', onClick: p.onConfirm, disabled: busy, 'aria-busy': busy || undefined },
          busy ? t.busy : t.confirm,
        ),
        h('button', { type: 'button', className: 'btn outline', onClick: p.onCancel, disabled: busy }, t.cancel),
      ),
    );
  } else {
    inner = h(
      'div',
      { 'data-reset-phase': 'idle' },
      msg,
      h('button', { type: 'button', className: 'btn outline', onClick: p.onOpen }, t.open),
    );
  }
  return h(
    'section',
    { className: 'acct-block admin-sec admin-reset', 'aria-labelledby': 'admin-reset-h', 'data-admin-reset': p.phase },
    h('h2', { id: 'admin-reset-h' }, t.heading),
    h('p', null, t.lede),
    inner,
  );
}
