'use client';

// 데스크톱 위쪽 바 '내 AI' 알약 + '바꾸기'(훅·파일 읽기 없음). 1023px 이하에서는 CSS로 숨겨요(app/globals.css).
// 서버 머리의 fallback과 클라이언트 MyAiControl이 같이 써요. 둘 다 같은 저장소(lib/ai-sheet.ts sharedAiSheet)로
// AiSheetHost의 '내 AI' 시트를 열어요 — 시트를 따로 만들지 않아요. 닫히면 누른 버튼으로 포커스가 돌아와요.
// caret은 서버에서 그린 아이콘을 받아요(Icon은 빌드 때 파일을 읽는 서버 컴포넌트라서).
// JSX 없이 createElement로 써서 npm test(node)가 렌더·클릭해 확인해요(tests/ai-sheet-entry.test.mjs).
// 진입점 표시(data-ai-sheet-entry)는 붙이지 않아요: 저장 뒤 연 버튼이 사라졌을 때의 대신 갈 곳은 지금처럼 실습 칸 위·/me 버튼이에요.

import { createElement as h, type MouseEvent, type ReactNode } from 'react';
import { sharedAiSheet } from '../lib/ai-sheet.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

/** 누른 버튼에서 '내 AI' 시트를 열어요(닫히면 그 버튼으로 포커스 복귀). */
export function openAiSheetFrom(e: MouseEvent<HTMLButtonElement>): void {
  sharedAiSheet().open(e.currentTarget);
}

export function AiPill({
  label,
  full,
  caret,
  expanded,
  controls,
}: {
  label?: string;
  full?: string;
  caret: ReactNode;
  expanded?: boolean;
  controls?: string;
}) {
  const t = UI_TEXT.header;
  const shown = label ?? t.myAiEmpty;
  return h(
    'button',
    {
      type: 'button',
      className: 'pill',
      'aria-haspopup': 'dialog',
      'aria-expanded': expanded,
      'aria-controls': controls,
      'aria-label': `${t.myAiOpen}: ${full ?? shown}`,
      title: full ?? shown,
      onClick: openAiSheetFrom,
    },
    h('i', { className: label ? undefined : 'empty' }),
    h('span', { className: 'pill-txt' }, shown),
    caret,
  );
}

/** 알약 옆 '바꾸기' 글자 버튼(같은 시트를 열어요) */
export function AiChangeButton({ expanded, controls }: { expanded?: boolean; controls?: string }) {
  const t = UI_TEXT.header;
  return h(
    'button',
    {
      type: 'button',
      className: 'textbtn change',
      'aria-haspopup': 'dialog',
      'aria-expanded': expanded,
      'aria-controls': controls,
      'aria-label': t.changeLabel,
      onClick: openAiSheetFrom,
    },
    t.change,
  );
}
