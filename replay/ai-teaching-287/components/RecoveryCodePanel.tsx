'use client';

import { useEffect, useRef, useState } from 'react';
import { UI_TEXT } from '../lib/ui-text';

// 복구 코드를 크게 한 번 보여 주는 칸(가입·복구 공용).
// '확인했어요'를 누르기 전에는 이동하지 않아요 — 이동은 부모가 onConfirm 뒤에 해요(lib/account-flow.ts).

type CopyState = 'idle' | 'copied' | 'failed';

export function RecoveryCodePanel({
  code,
  kind,
  onConfirm,
}: {
  code: string;
  kind: 'signup' | 'recover';
  onConfirm: () => void;
}) {
  const t = UI_TEXT.account;
  const [copy, setCopy] = useState<CopyState>('idle');
  const heading = useRef<HTMLHeadingElement>(null);

  // 화면이 바뀌었음을 화면 읽기 프로그램·키보드 사용자에게 알리려고 제목으로 초점을 옮겨요.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function copyCode() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(code);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  return (
    <section className="codebox" aria-labelledby="code-title">
      <h1 id="code-title" ref={heading} tabIndex={-1}>
        {kind === 'signup' ? t.codeTitleSignup : t.codeTitleRecover}
      </h1>
      <p className="lede">{kind === 'signup' ? t.codeLedeSignup : t.codeLedeRecover}</p>
      <p className="code" aria-label={t.codeRegion}>
        <code translate="no">{code}</code>
      </p>
      <p className="hint">
        <b>{t.codePhoto}</b>
        {kind === 'recover' ? <> {t.codeOldInvalid}</> : null}
      </p>
      <button type="button" className="btn outline" onClick={copyCode}>
        {copy === 'copied' ? t.codeCopied : t.codeCopy}
      </button>
      <p className="form-msg" role="status" aria-live="polite">
        {copy === 'failed' ? t.codeCopyFail : ''}
      </p>
      <button type="button" className="btn" onClick={onConfirm}>
        {t.codeConfirm}
      </button>
    </section>
  );
}
