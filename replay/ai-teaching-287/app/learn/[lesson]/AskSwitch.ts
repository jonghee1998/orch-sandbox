'use client';

// 부탁 바꿔 보기(askswitch, 클라이언트). 고른 자리와 스크린 리더 알림 글만 들고, 그림은 AskSwitchView가 그려요.
// 고른 값은 저장하지 않아요(새로 열면 첫 선택지). 처음 그릴 때는 알림 글이 비어 있어서 읽지 않고, 바꿨을 때만 알려요.

import { createElement as h, useId, useState, type ReactNode } from 'react';
import type { AskSwitchBlock } from '../../../lib/curriculum.ts';
import { AskSwitchView, askSwitchLive } from './AskSwitchView.ts';

export function AskSwitch({ block }: { block: AskSwitchBlock }): ReactNode {
  const [selected, setSelected] = useState(0);
  const [live, setLive] = useState('');
  const id = useId();
  return h(AskSwitchView, {
    block,
    selected,
    live,
    id,
    onSelect: (i: number) => {
      setSelected(i);
      setLive(askSwitchLive(block, i));
    },
  });
}
