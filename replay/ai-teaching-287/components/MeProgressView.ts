// 내 정보(/me) '진도' 칸의 그림(훅·fetch 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요.
// 데이터 읽기는 MeProgress.tsx(클라이언트)가 GET /api/me/progress로 해요.

import { createElement as h, type ReactElement } from 'react';
import { countText, moduleProgress } from '../lib/learning-progress.ts';
import { ME_TEXT, progressSummary } from '../lib/me-account.ts';
import type { Progress } from '../lib/learner-validate.ts';
import type { SessionOwner } from '../lib/learner-store.ts';
import type { ResetResult } from '../lib/progress-store.ts';
import { chapterLabel, moduleCountLabel } from '../lib/ui-text.ts';

export type MeProgressState =
  | { status: 'loading' }
  | { status: 'ready'; progress: Progress; owner?: SessionOwner }
  | { status: 'error' }
  | { status: 'logged-out' };

/** '진도 처음부터 다시' 칸 상태: 닫힘 / 확인 묻는 중 / 지우는 중. message는 결과 안내(성공·실패). */
export type MeResetPhase = 'idle' | 'confirm' | 'busy';
export type MeResetProps = {
  phase: MeResetPhase;
  message?: { kind: 'ok' | 'err'; text: string } | null;
  onOpen?: () => void;
  onCancel?: () => void;
  onConfirm?: () => void;
};

export type MeProgressViewProps = {
  state: MeProgressState;
  modules: { id: number; title: string }[];
  lessonIds: string[];
  onRetry?: () => void;
  /** 넘기면 진도를 읽은 뒤 '진도 처음부터 다시'를 보여 줘요. */
  reset?: MeResetProps;
};

/** 초기화 결과 → 안내 문구(취소면 없음) */
export function resetMessage(result: ResetResult): MeResetProps['message'] {
  if (result === 'reset') return { kind: 'ok', text: ME_TEXT.resetDone };
  if (result === 'logged-out') return { kind: 'err', text: ME_TEXT.sessionGone };
  if (result === 'account-changed') return { kind: 'err', text: ME_TEXT.resetAccountChanged };
  if (result === 'failed') return { kind: 'err', text: ME_TEXT.resetFailed };
  return null;
}

function resetPart(r: MeResetProps): ReactElement {
  const msg = r.message
    ? h('p', { className: r.message.kind === 'ok' ? 'acct-notice' : 'form-msg err', role: r.message.kind === 'ok' ? 'status' : 'alert' }, r.message.text)
    : null;
  if (r.phase === 'idle') {
    return h(
      'div',
      { className: 'acct-reset', 'data-reset-phase': 'idle' },
      msg,
      h('button', { type: 'button', className: 'acct-danger-link', onClick: r.onOpen }, ME_TEXT.resetOpen),
    );
  }
  const busy = r.phase === 'busy';
  return h(
    'div',
    {
      id: 'acct-reset-confirm',
      className: 'acct-reset acct-reset-box',
      role: 'group',
      'aria-labelledby': 'acct-reset-title',
      'data-reset-phase': r.phase,
    },
    h('h3', { id: 'acct-reset-title' }, ME_TEXT.resetTitle),
    h('p', null, ME_TEXT.resetNote),
    msg,
    h(
      'div',
      { className: 'acct-edit-actions' },
      h(
        'button',
        { type: 'button', className: 'btn danger', onClick: r.onConfirm, disabled: busy, 'aria-busy': busy || undefined },
        busy ? ME_TEXT.resetting : ME_TEXT.resetConfirm,
      ),
      h('button', { type: 'button', className: 'btn outline', onClick: r.onCancel, disabled: busy }, ME_TEXT.cancel),
    ),
  );
}

function body(props: MeProgressViewProps): ReactElement {
  const { state, modules, lessonIds, onRetry } = props;
  if (state.status === 'loading') return h('p', { role: 'status' }, ME_TEXT.progressLoading);
  if (state.status === 'logged-out') return h('p', { role: 'alert' }, ME_TEXT.sessionGone);
  if (state.status === 'error') {
    return h(
      'div',
      { className: 'acct-progress-err' },
      h('p', { role: 'alert' }, ME_TEXT.progressError),
      h('button', { type: 'button', className: 'btn outline', onClick: onRetry }, ME_TEXT.progressRetry),
    );
  }
  const counts = moduleProgress(state.progress, lessonIds);
  const seen = counts.reduce((n, c) => n + c.seen, 0);
  const done = counts.reduce((n, c) => n + c.done, 0);
  const total = counts.reduce((n, c) => n + c.total, 0);
  const titleOf = new Map(modules.map((m) => [m.id, m.title]));
  return h(
    'div',
    null,
    h('p', { className: 'acct-progress-sum' }, progressSummary(seen, done, total)),
    h(
      'ol',
      { className: 'acct-progress' },
      ...counts.map((c) =>
        h(
          'li',
          { key: c.module },
          h('span', { className: 'acct-progress-name' }, `${chapterLabel(c.module)} ${titleOf.get(c.module) ?? ''}`.trim()),
          h(
            'span',
            { className: 'mcount-bar', 'aria-hidden': 'true' },
            h('i', { style: { width: `${Math.round((c.seen / c.total) * 100)}%` } }),
          ),
          h('b', { 'data-module-progress': c.module, 'aria-hidden': 'true' }, countText(c)),
          h('span', { className: 'sr-only' }, moduleCountLabel(chapterLabel(c.module), c.seen, c.total)),
        ),
      ),
    ),
    props.reset ? resetPart(props.reset) : null,
  );
}

export function MeProgressView(props: MeProgressViewProps): ReactElement {
  return h(
    'section',
    { className: 'acct-block', 'aria-labelledby': 'acct-progress-title', 'data-progress-status': props.state.status },
    h('h2', { id: 'acct-progress-title' }, ME_TEXT.progressTitle),
    h('p', null, ME_TEXT.progressLede),
    body(props),
  );
}
