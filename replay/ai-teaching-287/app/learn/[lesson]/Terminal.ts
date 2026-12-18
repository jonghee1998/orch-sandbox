'use client';

// 연습용 터미널(terminal, 클라이언트). 가짜 폴더·파일·지난 줄·명령 기록·끝낸 할 일을 들고, 그림은 TerminalView가 그려요.
// 명령 해석은 lib/terminal.ts(실제 명령 실행 없음). 상태는 저장하지 않아요 — 새로 열거나 '처음부터'를 누르면 처음 상태예요.
// 모바일: 입력 칸에 들어가면 화면 키보드가 올라온 뒤 입력 줄이 가운데 오게 옮기고, 명령을 칠 때마다 지난 줄 상자를 맨 아래로 내려요.

import { createElement as h, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createTerminal, historyStep, runCommand, type TerminalBlock } from '../../../lib/terminal.ts';
import { UI_TEXT } from '../../../lib/ui-text.ts';
import { TerminalView, terminalLive } from './TerminalView.ts';

const T = UI_TEXT.lessonV3.terminal;
/** 화면 키보드가 다 올라올 때까지 기다리는 시간 */
const KEYBOARD_DELAY = 300;

export function Terminal({ block }: { block: TerminalBlock }): ReactNode {
  const [state, setState] = useState(() => createTerminal(block));
  const [value, setValue] = useState('');
  const [pos, setPos] = useState(0);
  const [draft, setDraft] = useState('');
  const [live, setLive] = useState('');
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [state.lines]);

  return h(TerminalView, {
    block,
    state,
    id,
    value,
    live,
    inputRef,
    logRef,
    onValue: (v: string) => {
      setValue(v);
      setDraft(v);
      setPos(state.history.length);
    },
    onKey: (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const cur = pos > state.history.length ? state.history.length : pos;
      const r = historyStep(state.history, cur, e.key === 'ArrowUp' ? 'up' : 'down', draft);
      setPos(r.pos);
      setValue(r.value);
    },
    onSubmit: () => {
      const r = runCommand(state, block, value);
      setState(r.state);
      setValue('');
      setDraft('');
      setPos(r.state.history.length);
      setLive(value.trim() === '' ? '' : terminalLive(block, r.output, r.newlyDone, r.state.lines.length === 0));
    },
    onReset: () => {
      const s = createTerminal(block);
      setState(s);
      setValue('');
      setDraft('');
      setPos(0);
      setLive(T.liveReset);
    },
    onFocusInput: () => {
      // 좁은 화면에서만: 키보드가 올라온 뒤 입력 줄이 가려지지 않게
      if (typeof window === 'undefined' || !window.matchMedia('(max-width: 767px)').matches) return;
      setTimeout(() => inputRef.current?.scrollIntoView({ block: 'center' }), KEYBOARD_DELAY);
    },
  });
}
