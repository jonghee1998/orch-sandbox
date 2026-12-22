// 의견 보내기 시트의 그림(훅·fetch 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요.
// 상태·보내기는 components/FeedbackSheet.tsx(클라이언트)가, 계산은 lib/feedback-sheet.ts가 맡아요.
// 모양은 '내 AI' 시트(AiSheet)의 틀(.aisheet-layer·.aisheet·닫기·.aisheet-foot)을 그대로 써요.

import { createElement as h, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import {
  FEEDBACK_BODY_MAX,
  FEEDBACK_KINDS,
  FEEDBACK_KIND_LABELS,
  remainingChars,
  type AttachmentRow,
  type FeedbackFormState,
} from '../lib/feedback-sheet.ts';
import type { FeedbackKind } from '../lib/feedback.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

export const FEEDBACK_SHEET_ID = 'feedback-sheet';
const t = UI_TEXT.feedback;

export type FeedbackSheetViewProps = {
  state: FeedbackFormState;
  rows: AttachmentRow[];
  closeIcon?: ReactNode;
  panelRef?: Ref<HTMLDivElement>;
  titleRef?: Ref<HTMLHeadingElement>;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  onClose?: () => void;
  onKind?: (kind: FeedbackKind) => void;
  onBody?: (body: string) => void;
  onSubmit?: () => void;
};

export function FeedbackSheetView({
  state,
  rows,
  closeIcon,
  panelRef,
  titleRef,
  onKeyDown,
  onClose,
  onKind,
  onBody,
  onSubmit,
}: FeedbackSheetViewProps) {
  const sending = state.status === 'sending';
  const sent = state.status === 'sent';
  const left = remainingChars(state.body);

  const head = [
    h(
      'button',
      { key: 'x', type: 'button', className: 'aisheet-close', 'aria-label': t.close, onClick: onClose },
      closeIcon ?? null,
    ),
    h('h2', { key: 'h', id: 'fbsheet-title', ref: titleRef, tabIndex: -1 }, sent ? t.sentTitle : t.title),
  ];

  const body = sent
    ? [
        h('p', { key: 'ok', className: 'fbsheet-sent', role: 'status', 'data-feedback-sent': '' }, t.sentBody),
        h(
          'div',
          { key: 'foot', className: 'aisheet-foot' },
          h('button', { type: 'button', className: 'btn', onClick: onClose }, t.close),
        ),
      ]
    : [
        h('p', { key: 'lede', className: 'aisheet-lede' }, t.lede),
        h(
          'fieldset',
          { key: 'kind', className: 'fbsheet-kind', disabled: sending || undefined },
          h('legend', null, t.kindTitle),
          h(
            'div',
            { className: 'seg' },
            FEEDBACK_KINDS.map((k) =>
              h(
                'label',
                { key: k },
                h('input', {
                  type: 'radio',
                  name: 'feedback-kind',
                  value: k,
                  checked: state.kind === k,
                  onChange: () => onKind?.(k),
                }),
                h('span', null, FEEDBACK_KIND_LABELS[k]),
              ),
            ),
          ),
        ),
        h(
          'div',
          { key: 'body', className: 'fbsheet-body' },
          h('label', { htmlFor: 'feedback-body' }, t.bodyLabel),
          h('textarea', {
            id: 'feedback-body',
            name: 'feedback-body',
            rows: 5,
            value: state.body,
            readOnly: sending || undefined,
            'aria-describedby': 'feedback-body-hint feedback-body-left',
            onChange: (e: { target: { value: string } }) => onBody?.(e.target.value),
          }),
          h(
            'div',
            { className: 'fbsheet-count' },
            h('span', { id: 'feedback-body-hint' }, t.bodyHint),
            h(
              'span',
              { id: 'feedback-body-left', 'data-feedback-left': String(left) },
              `${t.remaining} ${left}/${FEEDBACK_BODY_MAX}`,
            ),
          ),
        ),
        h(
          'div',
          { key: 'attach', className: 'fbsheet-attach' },
          h('p', { className: 'fbsheet-attach-title', id: 'fbsheet-attach-title' }, t.attachTitle),
          h(
            'dl',
            { 'aria-labelledby': 'fbsheet-attach-title' },
            rows.map((r) =>
              h('div', { key: r.key, 'data-attach': r.key }, h('dt', null, r.label), h('dd', null, r.value)),
            ),
          ),
        ),
        h('p', { key: 'msg', className: 'aisheet-msg', role: 'alert' }, state.error),
        h(
          'div',
          { key: 'foot', className: 'aisheet-foot' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn',
              'data-feedback-send': '',
              disabled: sending || undefined,
              'aria-busy': sending || undefined,
              onClick: onSubmit,
            },
            sending ? t.sending : state.status === 'error' ? t.retry : t.send,
          ),
          h('button', { type: 'button', className: 'btn outline', onClick: onClose }, t.cancel),
        ),
      ];

  return h(
    'div',
    { className: 'aisheet-layer' },
    h('div', { className: 'aisheet-scrim', 'aria-hidden': 'true', onClick: onClose }),
    h(
      'div',
      {
        ref: panelRef,
        id: FEEDBACK_SHEET_ID,
        className: 'aisheet fbsheet',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'fbsheet-title',
        onKeyDown,
      },
      ...head,
      ...body,
    ),
  );
}
