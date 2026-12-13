'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AccountField } from '../../components/AccountField';
import { ACCOUNT_FLOW_TEXT } from '../../lib/account-flow';
import { clearAfterSignOut } from '../../lib/learner-actions';
import { ME_LOGIN_REDIRECT, ME_TEXT, checkDelete, isSessionGone, meErrorMessage } from '../../lib/me-account';
import { postJson, sendJson } from '../../lib/post-json';

// 내 정보 화면 아래쪽: 로그아웃 버튼과 회원 탈퇴(비밀번호 다시 확인).
// 로그아웃·탈퇴가 끝나면 처음 화면으로 가요(쿠키는 API가 지워요).
// 200을 받은 뒤에만 이 브라우저의 학습 기록(진도·퀴즈·이관 대기)을 지우고 이동해요. 실패·연결 오류면 그대로 남겨요.

export function MeActions() {
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError('');
    try {
      const res = await postJson('/api/auth/logout', {});
      if (res.status === 200) {
        clearAfterSignOut(res.status);
        window.location.assign('/');
        return;
      }
      setLogoutError(ACCOUNT_FLOW_TEXT.server);
    } catch {
      setLogoutError(ACCOUNT_FLOW_TEXT.network);
    }
    setLoggingOut(false);
  }

  return (
    <>
      <div className="acct-end">
        <button className="btn outline" type="button" onClick={logout} disabled={loggingOut} aria-busy={loggingOut || undefined}>
          {loggingOut ? ME_TEXT.loggingOut : ME_TEXT.logout}
        </button>
        <button
          type="button"
          className="acct-danger-link"
          aria-expanded={deleteOpen}
          aria-controls={deleteOpen ? 'acct-delete' : undefined}
          onClick={() => setDeleteOpen((v) => !v)}
        >
          {deleteOpen ? ME_TEXT.cancel : ME_TEXT.deleteOpen}
        </button>
      </div>
      <p className="form-msg err acct-end-msg" role="alert">
        {logoutError}
      </p>
      {deleteOpen ? <DeleteForm onCancel={() => setDeleteOpen(false)} /> : null}
    </>
  );
}

function DeleteForm({ onCancel }: { onCancel: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    if (formError) errorRef.current?.focus();
  }, [formError]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const found = checkDelete(password);
    setError(found);
    setFormError('');
    if (found) {
      document.getElementById('me-deletePassword')?.focus();
      return;
    }
    setBusy(true);
    try {
      const res = await sendJson('DELETE', '/api/auth/me', { password });
      if (res.status === 200) {
        clearAfterSignOut(res.status);
        window.location.assign('/');
        return;
      }
      if (isSessionGone(res.status, res.body)) {
        window.location.assign(ME_LOGIN_REDIRECT);
        return;
      }
      setPassword('');
      setFormError(meErrorMessage(res.status, res.body));
    } catch {
      setFormError(ACCOUNT_FLOW_TEXT.network);
    }
    setBusy(false);
  }

  return (
    <section id="acct-delete" className="acct-block acct-delete" aria-labelledby="acct-delete-title">
      <h2 id="acct-delete-title" tabIndex={-1} ref={headingRef}>
        {ME_TEXT.deleteTitle}
      </h2>
      <ul className="acct-delete-notes">
        <li>{ME_TEXT.deleteIrreversible}</li>
        <li>{ME_TEXT.deleteFeedback}</li>
      </ul>
      <form onSubmit={submit} noValidate>
        <AccountField
          id="me-deletePassword"
          label={ME_TEXT.deletePw}
          hint={ME_TEXT.deletePwHint}
          type="password"
          autoComplete="current-password"
          maxLength={128}
          error={error || undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <p className="form-msg err" role="alert" tabIndex={-1} ref={errorRef}>
          {formError}
        </p>
        <div className="acct-edit-actions">
          <button className="btn danger" type="submit" disabled={busy} aria-busy={busy || undefined}>
            {busy ? ME_TEXT.deleting : ME_TEXT.deleteSubmit}
          </button>
          <button className="btn outline" type="button" onClick={onCancel}>
            {ME_TEXT.cancel}
          </button>
        </div>
      </form>
    </section>
  );
}
