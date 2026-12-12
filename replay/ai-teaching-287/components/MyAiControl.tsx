'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { AI_SHEET_CLOSED, AI_SHEET_ID, sharedAiSheet } from '../lib/ai-sheet';
import { aiPillLabel } from '../lib/lesson-page';
import type { Providers } from '../lib/providers';
import { AiChangeButton, AiPill } from './AiPill';
import { useLearnerSettings } from './useLearnerSettings';

// 데스크톱 위쪽 바 '내 AI' 알약 + '바꾸기'. 반드시 <Suspense>로 감싸 써요(훅이 주소 쿼리를 읽어요).
// 알약 글자는 주소의 ?level·?ai > 저장값 > 기본값 순서로 정해요(useLearnerSettings).
// 둘 다 같은 '내 AI' 시트를 열어요 — 시트는 상단 바의 AiSheetHost가 한 번만 그려요(같은 저장소 lib/ai-sheet.ts).
// 저장 뒤 ?level·?ai 지우기·저장 알림·포커스 복귀도 AiSheetHost·저장소가 해요.
// 1023px 이하에서는 CSS로 숨겨요(app/globals.css) — 모바일은 레슨 실습 칸 위·/me 버튼으로 열어요.

export function MyAiControl({ providers, caret }: { providers: Providers; caret: ReactNode }) {
  const settings = useLearnerSettings(providers);
  const store = sharedAiSheet();
  const open = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().open,
    () => AI_SHEET_CLOSED.open,
  );
  const label = aiPillLabel(settings.profile, providers);
  const controls = open ? AI_SHEET_ID : undefined;
  return (
    <>
      <AiPill label={label?.short} full={label?.full} caret={caret} expanded={open} controls={controls} />
      <AiChangeButton expanded={open} controls={controls} />
    </>
  );
}
