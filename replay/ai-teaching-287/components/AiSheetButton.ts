'use client';

// '내 AI' 시트를 여는 버튼(클라이언트, 주소 쿼리를 읽지 않아 Suspense가 필요 없어요).
// 누르면 같은 저장소(lib/ai-sheet.ts sharedAiSheet)로 시트를 열고, 닫히면 누른 버튼으로 포커스가 돌아와요.
// 시트 자체는 상단 바의 AiSheetHost가 한 번만 그려요.
// JSX 없이 createElement로 써서 npm test(node)가 렌더해 확인해요(tests/ai-sheet-entry.test.mjs).
//
// 진입점: 레슨 실습 칸 위 한 줄(entry 'practice'), /me '내 AI 구성' 칸(entry 'me').

import { createElement as h, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { AI_SHEET_CLOSED, AI_SHEET_ID, sharedAiSheet } from '../lib/ai-sheet.ts';

function useAiSheetOpen(): boolean {
  const store = sharedAiSheet();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().open,
    () => AI_SHEET_CLOSED.open,
  );
}

export type AiSheetButtonProps = {
  className?: string;
  children?: ReactNode;
  /** 화면 검사·테스트가 진입점을 찾는 표시 */
  entry: 'practice' | 'me';
  /** 버튼 앞 문장과 이어 읽히게 붙이는 설명(id) */
  describedBy?: string;
};

export function AiSheetButton({ className = 'textbtn', children, entry, describedBy }: AiSheetButtonProps) {
  const open = useAiSheetOpen();
  return h(
    'button',
    {
      type: 'button',
      className,
      'aria-haspopup': 'dialog',
      'aria-expanded': open,
      'aria-controls': open ? AI_SHEET_ID : undefined,
      'aria-describedby': describedBy,
      'data-ai-sheet-entry': entry,
      onClick: (e: MouseEvent<HTMLButtonElement>) => sharedAiSheet().open(e.currentTarget),
    },
    children,
  );
}
