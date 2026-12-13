'use client';

// '의견 보내기' 진입점 버튼들(클라이언트, 주소 쿼리를 읽지 않아 Suspense가 필요 없어요).
// 누르면 같은 저장소(lib/feedback-sheet.ts sharedFeedbackSheet)로 시트를 열고, 닫히면 누른 버튼으로 포커스가 돌아와요.
// 시트 자체는 상단 바의 FeedbackHost가 한 번만 그려요.
// JSX 없이 createElement로 써서 npm test(node)가 렌더해 확인해요(tests/feedback-sheet.test.mjs).
//
// 진입점(한 화면에 크기별로 하나씩만 보여요):
//  - 데스크톱(1024px 이상): 상단 바 '의견 보내기' 글자 버튼(.me .feedback)
//  - 모바일 + 하단 탭 있는 화면(PageFrame: 홈·레슨): 하단 탭 넷째 칸 버튼(BottomTabs .tab-feedback, 다른 탭과 같은 아이콘+글자 모양)
//  - 모바일 + 하단 탭 없는 화면(계정·내 정보·약관·시작): 상단 바 아이콘 버튼(.fb-mobile, 접근 이름 '의견 보내기')
//  - 본문 글자 버튼(빈·오류·저장 준비 중·소개, entry inline — 상단 바·하단 탭 진입점 수에 세지 않음)

import { Fragment, createElement as h, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import type { FeedbackKind } from '../lib/feedback.ts';
import { sharedFeedbackSheet, type PageContext } from '../lib/feedback-sheet.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

const SHEET_ID = 'feedback-sheet';

function useSheetOpen(): boolean {
  const store = sharedFeedbackSheet();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().open,
    () => false,
  );
}

export type FeedbackButtonProps = {
  className?: string;
  /** 보이는 글자(없으면 아이콘만 — 그때는 label이 접근 이름) */
  children?: ReactNode;
  label?: string;
  kind?: FeedbackKind | null;
  context?: PageContext | null;
  /** 화면 검사가 진입점을 찾는 표시 */
  entry: 'header' | 'header-mobile' | 'tabs' | 'lesson' | 'inline';
};

export function FeedbackButton({ className, children, label, kind = null, context = null, entry }: FeedbackButtonProps) {
  const open = useSheetOpen();
  return h(
    'button',
    {
      type: 'button',
      className,
      'aria-haspopup': 'dialog',
      'aria-expanded': open,
      'aria-controls': open ? SHEET_ID : undefined,
      'aria-label': label,
      'data-feedback-entry': entry,
      onClick: (e: MouseEvent<HTMLButtonElement>) => sharedFeedbackSheet().open({ opener: e.currentTarget, kind, context }),
    },
    children,
  );
}

/**
 * 상단 바 진입점: 데스크톱 글자 버튼 + (하단 탭이 없는 화면만) 모바일 아이콘 버튼.
 * hasBottomTabs는 PageFrame만 true로 넘겨요 — 그래서 모바일 진입점은 한 화면에 하나예요.
 */
export function HeaderFeedback({ hasBottomTabs = false, icon }: { hasBottomTabs?: boolean; icon?: ReactNode }) {
  const t = UI_TEXT.feedback;
  return h(
    Fragment,
    null,
    h(FeedbackButton, { className: 'feedback', entry: 'header' }, t.open),
    hasBottomTabs ? null : h(FeedbackButton, { className: 'fb-mobile', entry: 'header-mobile', label: t.open }, icon ?? null),
  );
}
