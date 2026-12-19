'use client';

// 아이콘 도식 칸 detail 펼치기(클라이언트). 열린 칸·mounted 상태만 들고, 그림은 DiagramExploreView가 그려요.
// 서버 Diagram.tsx가 칸 그림(아이콘 포함)을 다 그린 뒤 children으로 넘기고, 여기에는 label·detail 글만 넘어와요.
// components/Icon.tsx(node:fs, 서버 전용)·Diagram.tsx의 Cell은 불러오지 않아요(tests/diagram-detail-view.test.mjs가 소스로 확인).
// 첫 렌더는 mounted=false라 서버 HTML과 같고(하이드레이션 일치), useEffect 뒤에만 버튼·설명 칸으로 바뀌어요.

import { createContext, createElement as h, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { DiagramCellView, DiagramExploreView, toggleDetail, type DetailItem, type DetailState } from './DiagramExploreView.ts';

/** 도식 안 칸(DiagramCell)이 열린 칸·mounted를 읽는 통로 */
export const DetailContext = createContext<DetailState | null>(null);

/** 상태를 받아 그리기만 해요(훅 없음, 테스트가 mounted=true로 바로 렌더해요). */
export function DiagramExploreFrame({ state, children }: { state: DetailState; children?: ReactNode }): ReactNode {
  return h(DetailContext.Provider, { value: state }, h(DiagramExploreView, { state, children }));
}

export function DiagramExplore({ items, children }: { items: DetailItem[]; children?: ReactNode }): ReactNode {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const id = useId();
  useEffect(() => setMounted(true), []);
  return h(DiagramExploreFrame, {
    state: { mounted, open, items, panelId: `${id}-detail`, onPick: (key: number) => setOpen((o) => toggleDetail(o, key)) },
    children,
  });
}

/** detail 있는 칸 하나(서버가 그린 칸 그림을 children으로 받아요). index는 diagram.nodes 안 순서예요. */
export function DiagramCell({ index, children }: { index: number; children?: ReactNode }): ReactNode {
  return h(DiagramCellView, { state: useContext(DetailContext), index, children });
}
