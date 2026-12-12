'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AccountField } from '../../components/AccountField';
import { RecoveryCodePanel } from '../../components/RecoveryCodePanel';
import {
  ACCOUNT_FLOW_TEXT,
  SIGNUP_CHECK_TEXT,
  acknowledge,
  formErrorMessage,
  initialFlow,
  onSuccess,
  redirectTarget,
  type CodeFlow,
} from '../../lib/account-flow';
import { finishAuth } from '../../lib/learner-actions';
import { postJson } from '../../lib/post-json';
import { withNext } from '../../lib/safe-next';
import { UI_TEXT } from '../../lib/ui-text';

// 복구 화면: 아이디·복구 코드·새 비밀번호 → POST /api/auth/recover.
// 성공하면 API가 새 세션과 새 복구 코드를 주므로, 가입과 같은 RecoveryCodePanel로 새 코드를 크게 보여 주고
// '이전 코드는 이제 못 써요'를 알린 뒤 '확인했어요'를 눌러야만 next로 이동해요.

export function RecoverForm({ next }: { next: string }) {
  const t = UI_TEXT.account;
  const [flow, setFlow] = useState<CodeFlow>(initialFlow);
  const [loginId, setLoginId] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pwError, setPwError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);

  // 이관은 응답을 받자마자 뒤에서 시작하고(복구 코드 화면은 그대로), '확인했어요' 뒤 이동할 때 남은 시간만큼만 기다려요.
  const importing = useRef<Promise<unknown>>(Promise.resolve());
  const target = redirectTarget(flow);
  useEffect(() => {
    if (!target) return;
    void importing.current.then(() => window.location.assign(target));
  }, [target]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (password.length < 8 || password.length > 128) {
      setPwError(SIGNUP_CHECK_TEXT.password);
      setError('');
      document.getElementById('recover-password')?.focus();
      return;
    }
    setPwError('');
    setBusy(true);
    setError('');
    try {
      const res = await postJson('/api/auth/recover', { loginId, recoveryCode: code, newPassword: password });
      if (res.status === 200) {
        importing.current = finishAuth(res.body);
        setCode('');
        setPassword('');
        setFlow((f) => onSuccess(f, res.body?.recoveryCode, next));
        return;
      }
      setError(formErrorMessage(res.status, res.body));
    } catch {
      setError(ACCOUNT_FLOW_TEXT.network);
    } finally {
      setBusy(false);
    }
  }

  if (flow.step !== 'form') {
    if (flow.step === 'code') return <RecoveryCodePanel code={flow.code} kind="recover" onConfirm={() => setFlow(acknowledge)} />;
    return <p role="status">{t.loading}</p>;
  }

  return (
    <>
      <h1>{t.recoverTitle}</h1>
      <p className="lede">{t.recoverLede}</p>
      <form onSubmit={submit} noValidate aria-describedby={error ? 'recover-form-error' : undefined}>
        <AccountField
          id="recover-id"
          label={t.idLabel}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={64}
          required
          value={loginId}
          onChange={(e) => setLoginId(e.target.value)}
        />
        <AccountField
          id="recover-code"
          label={t.codeLabel}
          placeholder={t.codePlaceholder}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={64}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <AccountField
          id="recover-password"
          label={t.newPwLabel}
          error={pwError || undefined}
          type="password"
          placeholder={t.pwPlaceholder}
          autoComplete="new-password"
          maxLength={128}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <p className="hint">{t.recoverNoCode}</p>
        <p id="recover-form-error" className="form-msg err" role="alert" tabIndex={-1} ref={errorRef}>
          {error}
        </p>
        <button className="btn wide" type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? t.loading : t.recoverSubmit}
        </button>
      </form>
      <p className="alt">
        <Link href={withNext('/login', next)}>{t.login}</Link> · <Link href={withNext('/signup', next)}>{t.signupLink}</Link>
      </p>
    </>
  );
}
