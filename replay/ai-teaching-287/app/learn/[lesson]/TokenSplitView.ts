// 토큰 쪼개 보기(tokens) 그림(훅 없음). 상태는 TokenSplit(클라이언트)이 들고, npm test는 이 함수를 바로 렌더해 확인해요.
// 화면 기준: docs/design/README.md '레슨 본문 v3'(가는 선·옅은 면, 카드·아이콘 상자·eyebrow 없음)
//
// 구성(위에서 아래로)
//   입력 칸 이름(label) + 입력 칸(textarea) → 예시 버튼 두 개('한국어 문장'·'영어 문장', 누르면 입력 칸 글이 바뀜)
//   → '토큰으로 나눈 모습': 조각마다 옅은 색 두 가지를 번갈아 칠한 목록(가는 선 상자 안)
//   → '글자 N자 → 토큰 약 M개'(대략 계산이면 뒤에 '· 대략 계산')
//   → windowSize가 있을 때만: 컨텍스트 창 막대(role=meter) + 'N% 찼어요' + 넘치면 한 줄 + '실제 창은 훨씬 커요'
//   → 작은 회색 글씨 'OpenAI 모델 기준이에요…'(불러오는 중·실패면 앞에 한 줄 더) → 스크린 리더 알림 줄(aria-live=polite)
// 계산은 lib/tokens.ts, 토크나이저 불러오기는 TokenSplit.ts. 저장하거나 밖으로 요청하지 않아요.

import { createElement as h, type ReactNode } from 'react';
import { TOKENS_INPUT_MAX, type TokensBlock } from '../../../lib/curriculum.ts';
import { charCount, formatCount, windowFill, type TokenSplitResult } from '../../../lib/tokens.ts';
import { UI_TEXT } from '../../../lib/ui-text.ts';

const T = UI_TEXT.lessonV3.tokens;

/** 토크나이저 상태: 불러오는 중 · 불러옴(정확한 계산) · 못 불러옴(대략 계산) */
export type TokenStatus = 'loading' | 'ready' | 'failed';

export type TokenSplitViewProps = {
  block: TokensBlock;
  /** 입력 칸 글 */
  text: string;
  /** text를 나눈 결과 */
  split: TokenSplitResult;
  status: TokenStatus;
  /** 이 블록 안 id 앞부분(useId) */
  id: string;
  /** 스크린 리더 알림 줄 글(처음에는 빈 글) */
  live?: string;
  /** 입력 칸 글이 바뀔 때·예시 버튼을 눌렀을 때(정적 렌더에서는 없어도 돼요) */
  onText?: (text: string, from: 'input' | 'example') => void;
};

/** 조각 글: 줄바꿈은 ↵ 표시를 붙여 보여요(빈칸은 그대로, CSS pre-wrap) */
const pieceText = (s: string) => s.replace(/\n/g, '↵\n');

/** 스크린 리더에 알릴 한 줄(글자·토큰 수, 창이 있으면 찬 정도) */
export function tokenSplitLive(block: TokensBlock, text: string, split: TokenSplitResult): string {
  const fill = block.windowSize ? windowFill(split.count, block.windowSize) : null;
  return T.live(formatCount(charCount(text)), formatCount(split.count), fill ? T.fill(fill.percent) : '');
}

export function TokenSplitView({ block, text, split, status, id, live = '', onText }: TokenSplitViewProps): ReactNode {
  const inputId = `${id}-in`;
  const exact = split.exact;
  const fill = block.windowSize ? windowFill(split.count, block.windowSize) : null;
  const size = block.windowSize ? formatCount(block.windowSize) : '';
  const examples = [T.exampleKo, T.exampleEn];
  return h(
    'div',
    { className: 'v3-tk' },
    h('label', { className: 'v3-tk-k', htmlFor: inputId }, T.input),
    h('textarea', {
      id: inputId,
      className: 'v3-tk-in',
      rows: 3,
      maxLength: TOKENS_INPUT_MAX,
      spellCheck: false,
      value: text,
      onChange: onText ? (e: { target: { value: string } }) => onText(e.target.value, 'input') : undefined,
      readOnly: onText ? undefined : true,
    }),
    h(
      'div',
      { className: 'v3-tk-ex', role: 'group', 'aria-label': T.examples },
      ...examples.map((ex, i) =>
        h(
          'button',
          {
            key: i,
            type: 'button',
            'aria-controls': inputId,
            onClick: onText ? () => onText(ex.text, 'example') : undefined,
          },
          ex.label,
        ),
      ),
    ),
    h('p', { className: 'v3-tk-k', id: `${id}-pk` }, T.pieces),
    split.pieces.length
      ? h(
          'ol',
          { className: 'v3-tk-pieces', 'aria-labelledby': `${id}-pk` },
          ...split.pieces.map((p, i) => h('li', { key: i, ...(p.tokens > 1 ? { 'data-tokens': p.tokens } : {}) }, pieceText(p.text))),
        )
      : h('p', { className: 'v3-tk-pieces v3-tk-empty' }, T.empty),
    h(
      'p',
      { className: 'v3-tk-count' },
      T.count(formatCount(charCount(text)), formatCount(split.count)),
      exact ? null : h('span', { className: 'v3-tk-approx' }, ` · ${T.approx}`),
    ),
    fill
      ? h(
          'div',
          { className: fill.over ? 'v3-tk-win is-over' : 'v3-tk-win' },
          h(
            'p',
            { className: 'v3-tk-wl' },
            h('span', { id: `${id}-wk` }, T.window(size)),
            h('span', { className: 'v3-tk-pc' }, T.fill(fill.percent)),
          ),
          h(
            'div',
            {
              className: 'v3-tk-track',
              role: 'meter',
              'aria-labelledby': `${id}-wk`,
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': fill.percent,
              'aria-valuetext': T.meterText(formatCount(split.count), size, fill.percent),
            },
            h('span', { className: 'v3-tk-fill', style: { width: `${fill.percent}%` } }),
          ),
          fill.over ? h('p', { className: 'v3-tk-over' }, T.over) : null,
          h('p', { className: 'v3-tk-note' }, T.real),
        )
      : null,
    h(
      'p',
      { className: 'v3-tk-foot' },
      status === 'loading' ? h('span', { className: 'v3-tk-st' }, T.loading) : null,
      status === 'failed' ? h('span', { className: 'v3-tk-st' }, T.failed) : null,
      T.foot,
    ),
    h('p', { className: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' }, live),
  );
}
