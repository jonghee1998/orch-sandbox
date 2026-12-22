// 레슨 도식(Diagram)을 화면 배치로 바꾸는 순수 함수. JSX·파일 읽기 없음.
// 그리기는 components/Diagram.tsx. 시안: docs/design/comp-lesson-diagram.html

import type { DiagramKind, DiagramNode, IconDiagram as Diagram, ScreenArea, ScreenDiagram } from './curriculum.ts';
import { UI_TEXT } from './ui-text.ts';

/** compare·flow·screen은 전용 배치가 있고, layers·cycle은 목록으로 나열해요(대체 표시). */
export type DiagramMode = 'compare' | 'flow' | 'list' | 'screen';

export function diagramMode(kind: DiagramKind): DiagramMode {
  return kind === 'compare' || kind === 'flow' || kind === 'screen' ? kind : 'list';
}

export type CompareColumn = {
  /** 행 순서대로의 칸. 비어 있으면 null */
  cells: (DiagramNode | null)[];
  /** 칸 하나라도 emphasis면 열 전체를 강조 */
  emphasis: boolean;
};

export type CompareLayout = {
  rowLabels: string[];
  columns: CompareColumn[];
};

/** compare 도식을 열(col) 단위 표로. 행 수는 rows 길이와 node.row 최댓값+1 중 큰 쪽. */
export function compareLayout(d: Pick<Diagram, 'rows' | 'nodes'>): CompareLayout {
  const rowsFromNodes = d.nodes.reduce((m, n) => Math.max(m, (n.row ?? 0) + 1), 0);
  const rowCount = Math.max(d.rows?.length ?? 0, rowsFromNodes, 1);
  const colCount = d.nodes.reduce((m, n) => Math.max(m, n.col + 1), 0);
  const rowLabels = Array.from({ length: rowCount }, (_, i) => d.rows?.[i] ?? '');
  const columns: CompareColumn[] = Array.from({ length: colCount }, () => ({
    cells: Array.from({ length: rowCount }, () => null as DiagramNode | null),
    emphasis: false,
  }));
  for (const n of d.nodes) {
    const col = columns[n.col];
    const r = n.row ?? 0;
    if (!col || col.cells[r]) continue; // 같은 자리에 두 번째 노드는 버려요(형식 검사가 막는 경우)
    col.cells[r] = n;
    if (n.emphasis) col.emphasis = true;
  }
  return { rowLabels, columns: columns.filter((c) => c.cells.some(Boolean)) };
}

/** flow 도식 노드를 col 순서로(같은 col이면 원래 순서) */
export function flowNodes(d: Pick<Diagram, 'nodes'>): DiagramNode[] {
  return d.nodes.map((n, i) => ({ n, i })).sort((a, b) => a.n.col - b.n.col || a.i - b.i).map((x) => x.n);
}

/** 대체 표시용: row → col 순서로 나열 */
export function listNodes(d: Pick<Diagram, 'nodes'>): DiagramNode[] {
  return d.nodes
    .map((n, i) => ({ n, i }))
    .sort((a, b) => (a.n.row ?? 0) - (b.n.row ?? 0) || a.n.col - b.n.col || a.i - b.i)
    .map((x) => x.n);
}

/** 격자 트랙 문자열. 예: (3,'1fr','40px') → '1fr 40px 1fr 40px 1fr' */
export function trackTemplate(count: number, track: string, gap: string): string {
  return Array.from({ length: Math.max(count, 1) }, () => track).join(` ${gap} `);
}

/** 캡션 앞 이름. 예: '1-3' → '도식 1.3', 없으면 '도식' */
export function diagramLabel(lessonId?: string): string {
  return lessonId ? `${UI_TEXT.diagram.label} ${lessonId.replace(/-/g, '.')}` : UI_TEXT.diagram.label;
}

/** screen 도식 칸 하나의 자리. mark는 화면 틀 번호이자 아래 설명 목록 번호(areas 순서, 1부터)예요. */
export type ScreenSlot = {
  mark: number;
  area: ScreenArea;
  /** CSS grid-column·grid-row 값. 예: '2 / span 2' */
  gridColumn: string;
  gridRow: string;
};

export type ScreenLayout = {
  cols: number;
  rows: number;
  /** grid-template-columns 값. cols 비율이 있으면 그 비율(fr), 없으면 같은 너비 */
  colTemplate: string;
  slots: ScreenSlot[];
};

/** screen 도식을 격자 자리로. 열·행 수는 칸이 쓰는 가장 먼 자리까지예요. */
export function screenLayout(d: Pick<ScreenDiagram, 'cols' | 'areas'>): ScreenLayout {
  const span = (n: number | undefined) => Math.max(n ?? 1, 1);
  const cols = Math.max(1, ...d.areas.map((a) => a.col + span(a.colSpan)));
  const rows = Math.max(1, ...d.areas.map((a) => a.row + span(a.rowSpan)));
  const weights = d.cols && d.cols.length === cols ? d.cols : Array.from({ length: cols }, () => 1);
  return {
    cols,
    rows,
    colTemplate: weights.map((w) => `minmax(0, ${w}fr)`).join(' '),
    slots: d.areas.map((area, i) => ({
      mark: i + 1,
      area,
      gridColumn: `${area.col + 1} / span ${span(area.colSpan)}`,
      gridRow: `${area.row + 1} / span ${span(area.rowSpan)}`,
    })),
  };
}
