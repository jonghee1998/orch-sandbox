import type { CSSProperties } from 'react';
import type { Diagram as AnyDiagram, DiagramNode, IconDiagram as DiagramData, ScreenDiagram } from '../lib/curriculum';
import {
  compareLayout,
  diagramLabel,
  diagramMode,
  flowNodes,
  listNodes,
  screenLayout,
  trackTemplate,
} from '../lib/diagram-layout';
import { DiagramCell, DiagramExplore } from './DiagramExplore';
import { detailItems } from './DiagramExploreView';
import { Icon } from './Icon';

// 레슨 도식(아이콘 설명 장표). 서버 컴포넌트, JS 없음.
// 시안: docs/design/comp-lesson-diagram.html — 데스크톱은 가로 표, 1023px 이하는 세로(CSS 미디어쿼리).
// 아이콘은 @phosphor-icons/core duotone만(Icon이 빌드 때 인라인). 아이콘은 장식이라 aria-hidden, 뜻은 글자 라벨로.
// compare·flow만 전용 배치가 있고, layers·cycle은 캡션 + 노드 목록으로 단순 나열해요.
// screen(안내 도식)은 아이콘 없이 가짜 화면 틀(위쪽 바 + 회색 칸 + 굵은 이름표 + 번호)과 그 아래 번호 설명 목록이에요.
// 화면 틀은 그림이라 aria-hidden이고, 뜻은 아래 <ol> 목록(이름표 + 설명)으로 전해요.
// 아이콘 도식 칸에 detail이 있으면 그 칸만 DiagramCell(클라이언트)로 감싸고, 도식 전체를 DiagramExplore(클라이언트)로 감싸요.
//   칸 그림(아이콘 포함)은 여기서 그려 children으로 넘기고, 클라이언트에는 label·detail 글만 넘어가요.
//   detail이 하나도 없는 도식·screen 도식은 예전 그대로 서버에서만 그려요(tests/fixtures/diagram-baseline.json과 같은 HTML).

type Props = {
  diagram: AnyDiagram;
  /** 레슨 id(예: '1-3'). 캡션 앞에 '도식 1.3'으로 붙어요. */
  lessonId?: string;
};

type Vars = CSSProperties & Record<`--${string}`, string>;

function Tile({ icon, soft }: { icon: string; soft?: boolean }) {
  return (
    <span className={soft ? 'dg-ic soft' : 'dg-ic'}>
      <Icon name={icon} weight="duotone" />
    </span>
  );
}

function Cell({ node, soft, nodes }: { node: DiagramNode; soft?: boolean; nodes: DiagramNode[] }) {
  const inner = (
    <>
      <Tile icon={node.icon} soft={soft} />
      <span className="dg-txt">
        <b>{node.label}</b>
        {node.note ? <small>{node.note}</small> : null}
      </span>
    </>
  );
  if (!node.detail) return <div className="dg-cell">{inner}</div>;
  // 누를 수 있는 칸: 브라우저에서 <button> 안에 들어가니 span으로(버튼 안에는 글 요소만)
  return (
    <DiagramCell index={nodes.indexOf(node)}>
      <span className="dg-cell">{inner}</span>
    </DiagramCell>
  );
}

function Arrow() {
  return (
    <div className="dg-arr" aria-hidden="true">
      <Icon name="arrow-right" weight="light" />
    </div>
  );
}

function Caption({ diagram, lessonId }: Props) {
  return (
    <figcaption className="cap">
      <b>{diagramLabel(lessonId)}</b>
      {diagram.caption}
    </figcaption>
  );
}

function Compare({ diagram }: { diagram: DiagramData }) {
  const { rowLabels, columns } = compareLayout(diagram);
  const rows = rowLabels.length;
  // 행이 둘 이상이면 첫 행은 비유 쪽(미색 타일), 나머지는 실제 개념(옅은 코발트).
  const softRow = rows > 1 ? 0 : -1;
  const hasLabels = rowLabels.some(Boolean);
  const vars: Vars = {
    '--dg-cols': `repeat(${Math.max(columns.length, 1)}, minmax(0, 1fr))`,
    '--dg-rows': trackTemplate(rows, '1fr', '32px'),
    '--dg-mcols': trackTemplate(rows, 'minmax(0, 1fr)', '24px'),
  };
  return (
    <div className={hasLabels ? 'dg dg-compare' : 'dg dg-compare no-rows'} style={vars}>
      {hasLabels ? (
        <>
          <div className="dg-rows" aria-hidden="true">
            {rowLabels.map((label, r) => (
              <span key={r} style={{ gridRow: r * 2 + 1 }}>
                {label}
              </span>
            ))}
          </div>
          <div className="dg-mhead" aria-hidden="true">
            {rowLabels.map((label, r) => (
              <span key={r} style={{ gridColumn: r * 2 + 1 }}>
                {label}
              </span>
            ))}
          </div>
        </>
      ) : null}
      <div className="dg-grid">
        {columns.map((col, c) => (
          <div key={c} className={col.emphasis ? 'dg-col em' : 'dg-col'}>
            {col.cells.map((node, r) => (
              <div key={r} className="dg-slot" style={{ '--dg-at': String(r * 2 + 1) } as Vars}>
                {hasLabels ? <span className="dg-sr">{rowLabels[r]}: </span> : null}
                {node ? <Cell node={node} soft={r === softRow} nodes={diagram.nodes} /> : null}
              </div>
            ))}
            {col.cells.slice(1).map((_, i) => (
              <div key={`eq${i}`} className="dg-eq" aria-hidden="true" style={{ '--dg-at': String(i * 2 + 2) } as Vars}>
                =
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Flow({ diagram }: { diagram: DiagramData }) {
  const nodes = flowNodes(diagram);
  const vars: Vars = { '--dg-cols': `repeat(${Math.max(nodes.length, 1)}, minmax(0, 1fr))` };
  return (
    <div className="dg dg-flow" style={vars}>
      <ol className="dg-grid">
        {nodes.map((node, i) => (
          <li key={i} className="dg-step">
            {i > 0 ? <Arrow /> : null}
            <div className={node.emphasis ? 'dg-col em' : 'dg-col'}>
              <Cell node={node} nodes={diagram.nodes} />
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Screen({ diagram }: { diagram: ScreenDiagram }) {
  const { colTemplate, slots } = screenLayout(diagram);
  return (
    <div className="dg dg-screen">
      <div className="scr" aria-hidden="true">
        <div className="scr-bar">
          <b>{diagram.title}</b>
        </div>
        <div className="scr-grid" style={{ '--scr-cols': colTemplate } as Vars}>
          {slots.map((s) => (
            <div key={s.mark} className="scr-area" style={{ gridColumn: s.gridColumn, gridRow: s.gridRow }}>
              <span className="scr-num">{s.mark}</span>
              <b>{s.area.label}</b>
            </div>
          ))}
        </div>
      </div>
      <ol className="scr-list">
        {slots.map((s) => (
          <li key={s.mark}>
            <span className="scr-num" aria-hidden="true">
              {s.mark}
            </span>
            <span className="scr-txt">
              <b>{s.area.label}</b> {s.area.note}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function List({ diagram }: { diagram: DiagramData }) {
  return (
    <div className="dg dg-list">
      <ul>
        {listNodes(diagram).map((node, i) => (
          <li key={i} className={node.emphasis ? 'em' : undefined}>
            <Cell node={node} nodes={diagram.nodes} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Body({ diagram }: { diagram: AnyDiagram }) {
  if (diagram.kind === 'screen') return <Screen diagram={diagram} />;
  const mode = diagramMode(diagram.kind);
  const body =
    mode === 'compare' ? <Compare diagram={diagram} /> : mode === 'flow' ? <Flow diagram={diagram} /> : <List diagram={diagram} />;
  const items = detailItems(diagram);
  return items.length ? <DiagramExplore items={items}>{body}</DiagramExplore> : body;
}

export function Diagram({ diagram, lessonId }: Props) {
  return (
    <figure className={diagram.kind === 'screen' ? 'dg-fig dg-fig-screen' : 'dg-fig'}>
      <Body diagram={diagram} />
      <Caption diagram={diagram} lessonId={lessonId} />
    </figure>
  );
}
