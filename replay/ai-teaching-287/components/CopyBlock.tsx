'use client';

import { useEffect, useRef, useState } from 'react';
import { UI_TEXT } from '../lib/ui-text';

// 복사해 붙여 넣는 글 상자(프롬프트·예시 자료). navigator.clipboard로 복사하고,
// 안 되면(권한·오래된 브라우저) '길게 눌러 선택해 복사해요'를 보여 주고 글을 통째로 고르기 쉽게 해요.

type State = 'idle' | 'copied' | 'failed';

export function CopyBlock({ text, label, kind = 'prompt' }: { text: string; label: string; kind?: 'prompt' | 'material' }) {
  const t = UI_TEXT.lesson;
  const [state, setState] = useState<State>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setState('copied');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setState('idle'), 2400);
    } catch {
      setState('failed');
    }
  }

  return (
    <div className={`copy ${kind}${state === 'failed' ? ' failed' : ''}`}>
      <p className="copy-txt">{text}</p>
      <button type="button" onClick={copy} aria-label={`${label} ${t.copy}`}>
        {state === 'copied' ? t.copied : t.copy}
      </button>
      <p className="copy-msg" role="status" aria-live="polite">
        {state === 'failed' ? t.copyFail : ''}
      </p>
    </div>
  );
}
