'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AccountField } from '../../components/AccountField';
import { RecoveryCodePanel } from '../../components/RecoveryCodePanel';
import {
  acknowledge,
  afterSignupTarget,
  checkSignup,
  formErrorMessage,
  initialFlow,
  onSuccess,
  redirectTarget,
  ACCOUNT_FLOW_TEXT,
  type CodeFlow,
  type SignupField,
} from '../../lib/account-flow';
import { finishAuth } from '../../lib/learner-actions';
import { postJson } from '../../lib/post-json';
import { withNext } from '../../lib/safe-next';
import { UI_TEXT } from '../../lib/ui-text';

// 가입 화면: 이름·아이디·비밀번호·확인·동의 → POST /api/auth/signup →
// 복구 코드를 크게 한 번 보여 주고 '확인했어요'를 누른 뒤에만 첫 설문(/start, next는 설문 뒤 갈 곳으로 넘김)으로 이동해요.

export function SignupForm({ next }: { next: string }) {
  const t = UI_TEXT.account;
  const [flow, setFlow] = useState<CodeFlow>(initialFlow);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<SignupField, string>>>({});
  const [formError, setFormError] = useState('');
  const formErrorRef = useRef<HTMLParagraphElement>(null);
  const [values, setValues] = useState({ displayName: '', loginId: '', password: '', passwordConfirm: '', agree: false });

  // 이관은 응답을 받자마자 뒤에서 시작하고(복구 코드 화면은 그대로), '확인했어요' 뒤 이동할 때 남은 시간만큼만 기다려요.
  const importing = useRef<Promise<unknown>>(Promise.resolve());
  const target = redirectTarget(flow);
  useEffect(() => {
    if (!target) return;
    void importing.current.then(() => window.location.assign(target));
  }, [target]);

  function set<K extends keyof typeof values>(key: K, value: (typeof values)[K]) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const found = checkSignup(values);
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      setFormError('');
      document.getElementById(`signup-${first}`)?.focus();
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const res = await postJson('/api/auth/signup', {
        displayName: values.displayName,
        loginId: values.loginId,
        password: values.password,
        agreeTerms: values.agree,
      });
      if (res.status === 201) {
        importing.current = finishAuth(res.body);
        setValues((v) => ({ ...v, password: '', passwordConfirm: '' }));
        setFlow((f) => onSuccess(f, res.body?.recoveryCode, afterSignupTarget(next)));
        return;
      }
      setFormError(formErrorMessage(res.status, res.body));
    } catch {
      setFormError(ACCOUNT_FLOW_TEXT.network);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (formError) formErrorRef.current?.focus();
  }, [formError]);

  if (flow.step !== 'form') {
    if (flow.step === 'code') return <RecoveryCodePanel code={flow.code} kind="signup" onConfirm={() => setFlow(acknowledge)} />;
    return <p role="status">{t.loading}</p>;
  }

  return (
    <>
      <h1>{t.signupTitle}</h1>
      <p className="lede">{t.signupLede}</p>
      <form onSubmit={submit} noValidate aria-describedby={formError ? 'signup-form-error' : undefined}>
        <AccountField
          id="signup-displayName"
          label={t.nameLabel}
          hint={t.nameHint}
          error={errors.displayName}
          autoComplete="nickname"
          maxLength={20}
          required
          value={values.displayName}
          onChange={(e) => set('displayName', e.target.value)}
        />
        <AccountField
          id="signup-loginId"
          label={t.idLabel}
          error={errors.loginId}
          placeholder={t.idPlaceholder}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          required
          value={values.loginId}
          onChange={(e) => set('loginId', e.target.value)}
        />
        <AccountField
          id="signup-password"
          label={t.pwLabel}
          error={errors.password}
          type="password"
          placeholder={t.pwPlaceholder}
          autoComplete="new-password"
          maxLength={128}
          required
          value={values.password}
          onChange={(e) => set('password', e.target.value)}
        />
        <AccountField
          id="signup-passwordConfirm"
          label={t.pwConfirmLabel}
          error={errors.passwordConfirm}
          type="password"
          autoComplete="new-password"
          maxLength={128}
          required
          value={values.passwordConfirm}
          onChange={(e) => set('passwordConfirm', e.target.value)}
        />
        <div className={`agree${errors.agree ? ' invalid' : ''}`}>
          <input
            id="signup-agree"
            type="checkbox"
            checked={values.agree}
            aria-invalid={errors.agree ? true : undefined}
            aria-describedby={errors.agree ? 'signup-agree-error' : undefined}
            onChange={(e) => set('agree', e.target.checked)}
          />
          <label htmlFor="signup-agree">
            <a href="/terms" target="_blank" rel="noopener">
              {t.terms}
              <span className="sr-only">{t.newTab}</span>
            </a>
            {t.and}
            <a href="/privacy" target="_blank" rel="noopener">
              {t.privacy}
              <span className="sr-only">{t.newTab}</span>
            </a>
            {t.agreeAfter}
          </label>
          {errors.agree ? (
            <small id="signup-agree-error" className="err">
              {errors.agree}
            </small>
          ) : null}
        </div>
        <p className="hint">
          {t.signupHintBefore}
          <b>{t.signupHintStrong}</b>
          {t.signupHintAfter}
        </p>
        <p id="signup-form-error" className="form-msg err" role="alert" tabIndex={-1} ref={formErrorRef}>
          {formError}
        </p>
        <button className="btn wide" type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? t.loading : t.signupSubmit}
        </button>
      </form>
      <p className="alt">
        {t.haveAccount} · <Link href={withNext('/login', next)}>{t.login}</Link>
      </p>
    </>
  );
}
