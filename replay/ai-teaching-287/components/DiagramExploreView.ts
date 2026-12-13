// 아이콘 도식 칸 detail(누르면 펼쳐지는 자세한 설명)의 그림·상태 규칙(훅 없음). 상태는 DiagramExplore(클라이언트)가 들어요.
// npm test는 이 함수들을 바로 렌더해 확인해요(tests/diagram-detail-view.test.mjs).
//
// 첫 렌더(mounted=false, 서버 HTML과 같음): 도식 아래에 '칸 이름 — detail' 목록(<dl>)을 모두 보여요 → JS가 꺼져도 읽혀요.
// mounted 뒤: detail 있는 칸이 <button>이 되고, 목록 대신 안내 한 줄 + 설명 칸(aria-live=polite)을 보여요.
//   한 번에 하나만 열려요. 다른 칸을 누르면 그 칸으로 바뀌고, 같은 칸을 다시 누르면 닫혀요.
// 이 파일은 서버 Diagram.tsx도 불러요(detailItems). 그래서 createContext 같은 클라이언트 전용 API는 쓰지 않아요.
// 아이콘(components/Icon.tsx, node:fs)은 불러오지 않아요. 칸 그림은 서버가 그려서 children으로 넘겨요.

import { Fragment, createElement as h, type ReactNode } from 'react';
import type { DiagramNode, IconDiagram } from '../lib/curriculum.ts';
import { compareLayout, diagramMode, flowNodes, listNodes } from '../lib/diagram-layout.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

const T = UI_TEXT.diagram;

/** detail이 있는 칸 하나. key는 diagram.nodes 안 순서(0부터)예요. */
export type DetailItem = { key: number; label: string; detail: string };

/** 화면에 보이는 순서로 detail 있는 칸만 골라요(compare는 열→행, flow는 col, layers·cycle은 행→col). */
export function detailItems(d: IconDiagram): DetailItem[] {
  const mode = diagramMode(d.kind);
  const order: DiagramNode[] =
    mode === 'compare'
      ? compareLayout(d).columns.flatMap((c) => c.cells.filter((n): n is DiagramNode => Boolean(n)))
      : mode === 'flow'
        ? flowNodes(d)
        : listNodes(d);
  return order.flatMap((n) => (n.detail ? [{ key: d.nodes.indexOf(n), label: n.label, detail: n.detail }] : []));
}

/** 칸을 눌렀을 때 다음 열린 칸: 같은 칸이면 닫고(null), 아니면 그 칸으로 바꿔요. */
export function toggleDetail(open: number | null, key: number): number | null {
  return open === key ? null : key;
}

/** 칸마다 펼쳐졌는지(items 순서). 열린 칸은 많아야 하나예요. */
export function detailExpanded(open: number | null, items: readonly DetailItem[]): boolean[] {
  return items.map((it) => it.key === open);
}

export type DetailState = {
  /** 브라우저에서 한 번 그려진 뒤인지(처음 렌더·서버에서는 false) */
  mounted: boolean;
  /** 열린 칸 key(없으면 null) */
  open: number | null;
  /** 설명 칸 id(aria-controls가 가리켜요) */
  panelId: string;
  items: DetailItem[];
  /** 칸을 눌렀을 때(정적 렌더에서는 없어도 돼요) */
  onPick?: (key: number) => void;
};

/** 칸 하나. mounted 전이거나 detail이 없는 칸이면 받은 그림 그대로, 뒤에는 버튼으로 감싸요. */
export function DiagramCellView({ state, index, children }: { state: DetailState | null; index: number; children?: ReactNode }): ReactNode {
  const item = state?.items.find((it) => it.key === index);
  if (!state || !state.mounted || !item) return children ?? null;
  const expanded = state.open === index;
  return h(
    'button',
    {
      type: 'button',
      className: expanded ? 'dg-cell-btn is-open' : 'dg-cell-btn',
      'aria-label': item.label,
      'aria-expanded': expanded,
      'aria-controls': state.panelId,
      onClick: state.onPick ? () => state.onPick?.(index) : undefined,
    },
    children,
  );
}

/** 도식 그림(children) + 그 아래 목록(첫 렌더) 또는 안내 한 줄 + 설명 칸(mounted 뒤) */
export function DiagramExploreView({ state, children }: { state: DetailState; children?: ReactNode }): ReactNode {
  const { mounted, items, open, panelId } = state;
  if (!mounted) {
    return h(
      Fragment,
      null,
      children,
      h(
        'dl',
        { className: 'dg-dl' },
        ...items.map((it) => h('div', { key: it.key }, h('dt', null, it.label), h('dd', null, it.detail))),
      ),
    );
  }
  const current = items.find((it) => it.key === open);
  return h(
    Fragment,
    null,
    children,
    h('p', { className: 'dg-hint' }, T.detailHint),
    h(
      'div',
      { id: panelId, className: 'dg-detail', 'aria-live': 'polite' },
      current ? h('p', null, h('b', null, current.label), ' ', current.detail) : null,
    ),
  );
}
