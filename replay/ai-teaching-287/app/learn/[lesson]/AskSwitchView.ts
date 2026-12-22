// 부탁 바꿔 보기(askswitch) 그림(훅 없음). 상태는 AskSwitch(클라이언트)가 들고, npm test는 이 함수를 바로 렌더해 확인해요.
// 화면 기준: docs/design/README.md '레슨 본문 v3'(가는 선·옅은 면, 카드·아이콘 상자·eyebrow 없음)
//
// 구성(위에서 아래로)
//   제목(선택) → 세그먼트 버튼(aria-pressed, 버튼 묶음 이름은 제목이나 '부탁 고르기')
//   → 무대: 선택지마다 '보낸 부탁'(옅은 면 한 줄) + 'AI 답 예시'(가는 선 상자, 짧은 목록·굵게만) + 작은 설명(선택)
//     모든 선택지를 같은 칸(grid 한 칸)에 겹쳐 두고 고른 것만 보여요 — 가장 긴 답 높이로 잡혀서 바꿔도 높이가 튀지 않아요.
//     안 보이는 선택지는 visibility:hidden + aria-hidden이라 스크린 리더도 읽지 않아요.
//   → 작은 회색 글씨 '실제 답은 AI·요금제마다 달라요' → 스크린 리더 알림 줄(aria-live=polite, 바꿨을 때만 글이 생겨요)
// 미리 쓴 고정 글만 보여 줘요. AI를 부르거나 저장하거나 밖으로 요청하지 않아요.

import { createElement as h, type ReactNode } from 'react';
import { parseAnswer, type AnswerInline } from '../../../lib/askswitch.ts';
import type { AskSwitchBlock } from '../../../lib/curriculum.ts';
import { UI_TEXT } from '../../../lib/ui-text.ts';
import { displayUnverified } from '../../../lib/unverified.ts';

const T = UI_TEXT.lessonV3.askswitch;
const u = (s: string) => displayUnverified(s).text;

export type AskSwitchViewProps = {
  block: AskSwitchBlock;
  /** 고른 선택지 자리 */
  selected: number;
  /** 버튼을 눌렀을 때(정적 렌더에서는 없어도 돼요) */
  onSelect?: (index: number) => void;
  /** 스크린 리더 알림 줄 글(처음에는 빈 글) */
  live?: string;
  /** 이 블록 안 id 앞부분(useId) */
  id: string;
};

const inline = (parts: AnswerInline[]) => parts.map((p, i) => (p.strong ? h('strong', { key: i }, p.text) : p.text));

/** AI 답 예시 글: 문단·점 목록·번호 목록 */
function answerView(text: string): ReactNode[] {
  return parseAnswer(u(text)).map((b, i) =>
    b.kind === 'p'
      ? h('p', { key: i }, ...inline(b.parts))
      : h(b.kind, { key: i }, ...b.items.map((it, j) => h('li', { key: j }, ...inline(it)))),
  );
}

/** 바꿨을 때 스크린 리더에 알릴 한 줄 */
export function askSwitchLive(block: AskSwitchBlock, index: number): string {
  const o = block.options[index];
  return o ? T.live(u(o.label), u(o.prompt)) : '';
}

export function AskSwitchView({ block, selected, onSelect, live = '', id }: AskSwitchViewProps): ReactNode {
  const titleId = `${id}-t`;
  const pick = Math.min(Math.max(selected, 0), block.options.length - 1);
  return h(
    'div',
    { className: 'v3-sw' },
    block.title ? h('p', { className: 'v3-sw-t', id: titleId }, u(block.title)) : null,
    h(
      'div',
      { className: 'v3-sw-seg', role: 'group', ...(block.title ? { 'aria-labelledby': titleId } : { 'aria-label': T.group }) },
      ...block.options.map((o, i) =>
        h(
          'button',
          {
            key: i,
            type: 'button',
            'aria-pressed': i === pick,
            'aria-controls': `${id}-p${i}`,
            onClick: onSelect ? () => onSelect(i) : undefined,
          },
          u(o.label),
        ),
      ),
    ),
    h(
      'div',
      { className: 'v3-sw-stage' },
      ...block.options.map((o, i) =>
        h(
          'div',
          {
            key: i,
            id: `${id}-p${i}`,
            className: i === pick ? 'v3-sw-panel is-on' : 'v3-sw-panel',
            ...(i === pick ? {} : { 'aria-hidden': true }),
          },
          h('p', { className: 'v3-sw-k' }, T.prompt),
          h('p', { className: 'v3-sw-q' }, u(o.prompt)),
          h('p', { className: 'v3-sw-k' }, T.answer),
          h('div', { className: 'v3-sw-a' }, ...answerView(o.answer)),
          o.note ? h('p', { className: 'v3-sw-note' }, u(o.note)) : null,
        ),
      ),
    ),
    h('p', { className: 'v3-sw-foot' }, T.foot),
    h('p', { className: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' }, live),
  );
}
