// 연습용 터미널(terminal) 그림(훅 없음). 상태는 Terminal(클라이언트)이 들고, npm test는 이 함수를 바로 렌더해 확인해요.
// 화면 기준: docs/design/README.md '레슨 본문 v3'(가는 선·옅은 면, 카드·아이콘 상자·eyebrow 없음) · DESIGN.md '연습용 터미널'
//
// 구성
//   소개(intro, 있을 때만)
//   → 두 칸: 터미널(왼쪽) · 할 일 목록(오른쪽). 767px 이하는 할 일이 위, 터미널이 아래(DOM도 할 일이 먼저라 스크린 리더가 목표부터 읽어요)
//     터미널 = 아주 진한 남색 면 + 고정폭 글꼴: 지난 줄들(로그) → 맨 아래 입력 줄('~/코드연습 $' + 입력 칸 + 실행 버튼)
//     할 일 = '할 일 N/M' + 번호 목록(끝나면 코발트 체크 상자, 스크린 리더에는 '끝남'·'아직')
//   → 아래 줄: 작은 회색 '브라우저 안의 연습용 터미널이에요…' + '처음부터' 버튼
//   → 스크린 리더 알림 줄(aria-live=polite): 결과·끝낸 할 일
// 명령 해석은 lib/terminal.ts. 실제 명령 실행·저장·바깥 요청 없음.

import { createElement as h, type ReactNode, type Ref } from 'react';
import { displayPath, TERMINAL_PROMPT, type TerminalBlock, type TerminalLine, type TerminalState } from '../../../lib/terminal.ts';
import { UI_TEXT } from '../../../lib/ui-text.ts';

const T = UI_TEXT.lessonV3.terminal;

/** Phosphor check bold(@phosphor-icons/core, MIT) path — 끝낸 할 일 상자 안 표시 */
export const CHECK_BOLD_PATH =
  'M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z';

export type TerminalViewProps = {
  block: TerminalBlock;
  state: Pick<TerminalState, 'cwd' | 'lines' | 'done'>;
  /** 이 블록 안 id 앞부분(useId) */
  id: string;
  /** 입력 칸 글 */
  value?: string;
  /** 스크린 리더 알림 줄 */
  live?: string;
  onValue?: (v: string) => void;
  onKey?: (e: { key: string; preventDefault: () => void }) => void;
  onSubmit?: () => void;
  onReset?: () => void;
  onFocusInput?: () => void;
  inputRef?: Ref<HTMLInputElement>;
  logRef?: Ref<HTMLDivElement>;
};

function line(l: TerminalLine, i: number, prompt: string): ReactNode {
  if (l.kind === 'cmd')
    return h(
      'div',
      { key: i, className: 'v3-term-l v3-term-cmd' },
      h('span', { className: 'v3-term-where' }, `${l.where} ${prompt}`),
      l.text ? ` ${l.text}` : null,
    );
  return h('div', { key: i, className: l.kind === 'err' ? 'v3-term-l v3-term-err' : 'v3-term-l' }, l.text || ' ');
}

export function TerminalView({ block, state, id, value = '', live = '', onValue, onKey, onSubmit, onReset, onFocusInput, inputRef, logRef }: TerminalViewProps): ReactNode {
  const prompt = block.prompt ?? TERMINAL_PROMPT;
  const inputId = `${id}-in`;
  const tasksId = `${id}-tk`;
  const doneCount = state.done.filter(Boolean).length;
  const all = block.tasks.length;
  const where = `${displayPath(state.cwd)} ${prompt}`;
  return h(
    'div',
    { className: 'v3-term', role: 'group', 'aria-label': T.region },
    block.intro ? h('p', { className: 'v3-term-intro' }, block.intro) : null,
    h(
      'div',
      { className: 'v3-term-grid' },
      h(
        'div',
        { className: 'v3-term-tasks' },
        h(
          'p',
          { className: 'v3-term-th', id: tasksId },
          T.tasks,
          ' ',
          h('span', { className: 'v3-term-pc' }, T.progress(doneCount, all)),
        ),
        h(
          'ol',
          { 'aria-labelledby': tasksId },
          ...block.tasks.map((t, i) =>
            h(
              'li',
              { key: i, className: state.done[i] ? 'is-done' : undefined },
              h(
                'span',
                { className: 'v3-term-box', 'aria-hidden': 'true' },
                state.done[i]
                  ? h('svg', { viewBox: '0 0 256 256', fill: 'currentColor', focusable: 'false' }, h('path', { d: CHECK_BOLD_PATH }))
                  : null,
              ),
              h('span', null, t.text, h('span', { className: 'sr-only' }, ` (${state.done[i] ? T.taskDone : T.taskTodo})`)),
            ),
          ),
        ),
        doneCount === all ? h('p', { className: 'v3-term-all' }, T.allDone) : null,
      ),
      h(
        'div',
        { className: 'v3-term-scr' },
        h(
          'div',
          {
            className: 'v3-term-log',
            ref: logRef,
            role: 'log',
            'aria-live': 'off',
            'aria-label': T.region,
            tabIndex: 0,
          },
          ...state.lines.map((l, i) => line(l, i, prompt)),
        ),
        h(
          'form',
          {
            className: 'v3-term-form',
            onSubmit: (e: { preventDefault: () => void }) => {
              e.preventDefault();
              onSubmit?.();
            },
          },
          h('label', { className: 'sr-only', htmlFor: inputId }, `${T.input} (${where})`),
          h('span', { className: 'v3-term-where', 'aria-hidden': 'true' }, where),
          h('input', {
            id: inputId,
            ref: inputRef,
            className: 'v3-term-in',
            type: 'text',
            value,
            autoComplete: 'off',
            autoCorrect: 'off',
            autoCapitalize: 'off',
            spellCheck: false,
            enterKeyHint: 'send',
            'aria-describedby': `${id}-hint`,
            onChange: onValue ? (e: { target: { value: string } }) => onValue(e.target.value) : undefined,
            readOnly: onValue ? undefined : true,
            onKeyDown: onKey,
            onFocus: onFocusInput,
          }),
          h('button', { type: 'submit', className: 'v3-term-run' }, T.run),
        ),
        h('p', { className: 'v3-term-hint', id: `${id}-hint` }, T.hint),
      ),
    ),
    h(
      'div',
      { className: 'v3-term-foot' },
      h('p', null, T.note),
      h('button', { type: 'button', className: 'v3-term-reset', onClick: onReset }, T.reset),
    ),
    h('p', { className: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' }, live),
  );
}

/** 명령을 친 뒤 스크린 리더에 알릴 글: 끝낸 할 일 → 결과(길면 줄여요) */
export function terminalLive(block: TerminalBlock, output: TerminalLine[], newlyDone: number[], cleared = false): string {
  const parts: string[] = [];
  if (cleared) parts.push(T.liveClear);
  else {
    const text = output.map((l) => l.text).join(' / ');
    parts.push(text ? T.liveOutput(text.length > 300 ? `${text.slice(0, 300)}…` : text) : T.liveNoOutput);
  }
  for (const i of newlyDone) parts.push(T.liveDone(block.tasks[i].text));
  return parts.join(' ');
}
