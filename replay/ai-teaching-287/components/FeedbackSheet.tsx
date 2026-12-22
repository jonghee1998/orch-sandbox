'use client';

import { useEffect, useReducer, useRef, type KeyboardEvent, type ReactNode } from 'react';
import {
  feedbackReducer,
  initialFeedbackForm,
  sheetKeyAction,
  submitFeedback,
  attachmentRows,
  type FeedbackAttachment,
} from '../lib/feedback-sheet';
import type { FeedbackKind } from '../lib/feedback';
import { trapFocusIndex } from '../lib/learner-settings';
import { postJson } from '../lib/post-json';
import { FeedbackSheetView } from './FeedbackSheetView';

// 의견 보내기 시트(상태·포커스). 그림은 FeedbackSheetView, 계산은 lib/feedback-sheet.ts.
// 열리면 제목으로 포커스, Tab은 시트 안에서만 돌고 Esc·닫기·취소·바깥 누르기로 닫혀요
// (닫힌 뒤 연 버튼으로 포커스를 돌려주는 일은 저장소 close()가 해요).
// 보내는 중에는 버튼이 비활성, 실패하면 입력을 그대로 두고 오류 문구와 '다시 보내기'를 보여요.

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

function tabbables(root: HTMLElement): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
  return all.filter((el) => {
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      const group = all.filter((x): x is HTMLInputElement => x instanceof HTMLInputElement && x.type === 'radio' && x.name === el.name);
      const checked = group.find((x) => x.checked);
      return checked ? checked === el : group[0] === el;
    }
    return true;
  });
}

export function FeedbackSheet({
  kind,
  attachment,
  onClose,
  closeIcon,
}: {
  kind: FeedbackKind | null;
  attachment: FeedbackAttachment;
  onClose: () => void;
  closeIcon: ReactNode;
}) {
  const [state, dispatch] = useReducer(feedbackReducer, kind, initialFeedbackForm);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    titleRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      alive.current = false;
      document.body.style.overflow = prev;
    };
  }, []);

  // 보내기를 마치면(성공) 제목('고마워요!')으로 포커스를 옮겨 바로 읽히게 해요.
  useEffect(() => {
    // 실패하면 비활성이던 보내기 버튼('다시 보내기')으로 포커스를 돌려줘요(보내는 동안 포커스가 사라지지 않게).
    if (state.status === 'sent') titleRef.current?.focus();
    else if (state.status === 'error') panelRef.current?.querySelector<HTMLElement>('[data-feedback-send]')?.focus();
  }, [state.status]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (sheetKeyAction(e.key) === 'close') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !panelRef.current) return;
    const list = tabbables(panelRef.current);
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = trapFocusIndex(list.length, at, e.shiftKey);
    if (to !== null) {
      e.preventDefault();
      list[to]?.focus();
    }
  }

  function submit() {
    void submitFeedback(state, attachment, (a) => alive.current && dispatch(a), postJson);
  }

  return (
    <FeedbackSheetView
      state={state}
      rows={attachmentRows(attachment)}
      closeIcon={closeIcon}
      panelRef={panelRef}
      titleRef={titleRef}
      onKeyDown={onKeyDown}
      onClose={onClose}
      onKind={(k) => dispatch({ type: 'kind', kind: k })}
      onBody={(b) => dispatch({ type: 'body', body: b })}
      onSubmit={submit}
    />
  );
}
