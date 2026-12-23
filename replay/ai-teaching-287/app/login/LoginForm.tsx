'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AccountField } from '../../components/AccountField';
import { ACCOUNT_FLOW_TEXT, loginErrorMessage } from '../../lib/account-flow';
import { finishAuth } from '../../lib/learner-actions';
import { postJson } from '../../lib/post-json';
import { safeNext, withNext } from '../../lib/safe-next';
import { UI_TEXT } from '../../lib/ui-text';

// 로그인 화면: 아이디·비밀번호 → POST /api/auth/login → 성공하면 next(safeNext 결과)로 이동.
// 실패는 이유를 가리지 않고 같은 문구, 429는 '잠시 뒤 다시 해 주세요'.
// 200을 받으면 어떤 await보다 먼저 finishAuth(응답)로 브라우저 기록의 소유자를 고정하고 이관을 시작해요.
// 이관은 정해진 짧은 시간까지만 기다리고, 끝나지 않아도 그대로 이동해요(다음 페이지 로드에서 다시 시도).

export function LoginForm({ next }: { next: string }) {
  const t = UI_TEXT.account;
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (!loginId.trim() || !password) {
      setError(ACCOUNT_FLOW_TEXT.loginEmpty);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await postJson('/api/auth/login', { loginId, password });
      if (res.status === 200) {
        await finishAuth(res.body);
        window.location.assign(safeNext(next));
        return;
      }
      setPassword('');
      setError(loginErrorMessage(res.status, res.body));
    } catch {
      setError(ACCOUNT_FLOW_TEXT.network);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>{t.loginTitle}</h1>
      <p className="lede">{t.loginLede}</p>
      <form onSubmit={submit} noValidate aria-describedby={error ? 'login-form-error' : undefined}>
        <AccountField
          id="login-id"
          label={t.idLabel}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={64}
          required
          aria-invalid={error ? true : undefined}
          value={loginId}
          onChange={(e) => setLoginId(e.target.value)}
        />
        <AccountField
          id="login-password"
          label={t.pwLabel}
          type="password"
          autoComplete="current-password"
          maxLength={128}
          required
          aria-invalid={error ? true : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <p id="login-form-error" className="form-msg err" role="alert" tabIndex={-1} ref={errorRef}>
          {error}
        </p>
        <button className="btn wide" type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? t.loading : t.loginSubmit}
        </button>
      </form>
      <p className="alt">
        <Link href={withNext('/recover', next)}>{t.forgot}</Link> · <Link href={withNext('/signup', next)}>{t.signupLink}</Link>
      </p>
    </>
  );
}
