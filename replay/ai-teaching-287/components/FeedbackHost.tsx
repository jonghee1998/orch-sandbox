'use client';

import { usePathname } from 'next/navigation';
import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { feedbackAttachment, pickContext, sharedFeedbackSheet } from '../lib/feedback-sheet';
import type { Providers } from '../lib/providers';
import { FeedbackSheet } from './FeedbackSheet';
import { useLearnerSettings } from './useLearnerSettings';

// 의견 보내기 시트를 그리는 곳(상단 바에 하나, 반드시 <Suspense> 안 — 훅이 주소 쿼리를 읽어요).
// 진입점 버튼(FeedbackButton)들이 같은 저장소로 열면 여기서 body에 그려요(.mast의 backdrop-filter 밖).
// 첨부 수준·AI: 연 버튼이 넘긴 값(레슨 '이해 안 돼요') > 레슨 화면이 알려 준 값(LessonFromQuery) >
// 이 화면의 공용 값(레슨·알약과 같은 useLearnerSettings — 유효한 ?level·?ai > 저장값 > 기본값). 시트는 쿼리를 따로 읽지 않아요.

export function FeedbackHost({ providers, closeIcon }: { providers: Providers; closeIcon: ReactNode }) {
  const store = sharedFeedbackSheet();
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const settings = useLearnerSettings(providers);
  const pathname = usePathname();
  if (!snap.open) return null;
  const ctx = pickContext(snap, { lessonId: null, level: settings.level, profile: settings.profile });
  const attachment = feedbackAttachment({ page: pathname || '/', lessonId: ctx.lessonId, level: ctx.level, profile: ctx.profile });
  return createPortal(
    <FeedbackSheet key={snap.seq} kind={snap.kind} attachment={attachment} onClose={() => store.close()} closeIcon={closeIcon} />,
    document.body,
  );
}
