'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AccountField } from './AccountField';
import { ACCOUNT_CHANGED_EVENT, ACCOUNT_FLOW_TEXT } from '../lib/account-flow';
import {
  ME_LOGIN_REDIRECT,
  ME_TEXT,
  accountRows,
  checkNameChange,
  checkPasswordChange,
  closeEdit,
  editSaved,
  initialEdit,
  isSessionGone,
  meErrorMessage,
  savedDisplayName,
  toggleEdit,
  type EditState,
  type PasswordChangeField,
} from '../lib/me-account';
import { sendJson } from '../lib/post-json';

// 내 정보 화면의 '계정' 칸(시안 comp-account-me-d.png .block .row).
// 세션·DB를 모르고 props(이름·아이디)만 받아 그려요. 바꾸기는 브라우저에서 PATCH /api/auth/me로 보내요.
// 문구와 폼 상태 판단은 lib/me-account.ts(순수 함수)에 있어요.

export function AccountSection({ displayName, loginId }: { displayName: string; loginId: string }) {
  const [name, setName] = useState(displayName);
  const [edit, setEdit] = useState<EditState>(initialEdit);
  const rows = accountRows({ displayName: name, loginId });

  function saved(key: 'name' | 'password', newName?: string) {
    if (newName !== undefined) {
      setName(newName);
      window.dispatchEvent(new CustomEvent(ACCOUNT_CHANGED_EVENT, { detail: { displayName: newName } }));
    }
    setEdit((s) => editSaved(s, key));
  }

  return (
    <section className="acct-block" aria-labelledby="acct-account-title">
      <h2 id="acct-account-title">{ME_TEXT.accountTitle}</h2>
      <dl className="acct-rows">
        {rows.map((row) => {
          const editKey = row.key === 'name' ? 'name' : row.key === 'password' ? 'password' : null;
          const open = editKey !== null && edit.open === editKey;
          const panelId = `acct-edit-${row.key}`;
          return (
            <div key={row.key} className="acct-row-wrap">
              <div className="acct-row">
                <dt>{row.label}</dt>
                <dd className={row.key === 'password' ? 'mask' : undefined}>
                  {row.key === 'password' ? <span aria-label={row.label}>{row.value}</span> : row.value}
                </dd>
                {editKey ? (
                  <button
                    type="button"
                    className="textbtn"
                    aria-expanded={open}
                    aria-controls={open ? panelId : undefined}
                    onClick={() => setEdit((s) => toggleEdit(s, editKey))}
                  >
                    {open ? ME_TEXT.cancel : ME_TEXT.change}
                    <span className="sr-only"> {row.label}</span>
                  </button>
                ) : (
                  <span aria-hidden="true" />
                )}
              </div>
              {open && editKey === 'name' ? (
                <NameForm id={panelId} current={name} onSaved={(n) => saved('name', n)} onCancel={() => setEdit(closeEdit)} />
              ) : null}
              {open && editKey === 'password' ? (
                <PasswordForm id={panelId} onSaved={() => saved('password')} onCancel={() => setEdit(closeEdit)} />
              ) : null}
            </div>
          );
        })}
      </dl>
      <p className="acct-notice" role="status">
        {edit.notice}
      </p>
    </section>
  );
}

function useFocusOnError(error: string) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) ref.current?.focus();
  }, [error]);
  return ref;
}

async function send(method: 'PATCH', payload: Record<string, unknown>) {
  try {
    const res = await sendJson(method, '/api/auth/me', payload);
    if (isSessionGone(res.status, res.body)) {
      window.location.assign(ME_LOGIN_REDIRECT);
    }
    return res;
  } catch {
    return null;
  }
}

function NameForm({ id, current, onSaved, onCancel }: { id: string; current: string; onSaved: (name: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(current);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const errorRef = useFocusOnError(formError);
  const focusInput = () => document.getElementById('me-displayName')?.focus();

  useEffect(() => {
    focusInput();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const found = checkNameChange(value, current);
    setError(found);
    setFormError('');
    if (found) {
      focusInput();
      return;
    }
    setBusy(true);
    const res = await send('PATCH', { displayName: value });
    setBusy(false);
    if (!res) return setFormError(ACCOUNT_FLOW_TEXT.network);
    if (res.status === 200) return onSaved(savedDisplayName(res.body, value.trim()));
    setFormError(meErrorMessage(res.status, res.body));
  }

  return (
    <form id={id} className="acct-edit" onSubmit={submit} noValidate>
      <AccountField
        id="me-displayName"
        label={ME_TEXT.newName}
        hint={ME_TEXT.nameHint}
        error={error || undefined}
        autoComplete="nickname"
        maxLength={40}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <p className="form-msg err" role="alert" tabIndex={-1} ref={errorRef}>
        {formError}
      </p>
      <div className="acct-edit-actions">
        <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? ME_TEXT.saving : ME_TEXT.save}
        </button>
        <button className="btn outline" type="button" onClick={onCancel}>
          {ME_TEXT.cancel}
        </button>
      </div>
    </form>
  );
}

function PasswordForm({ id, onSaved, onCancel }: { id: string; onSaved: () => void; onCancel: () => void }) {
  const [values, setValues] = useState({ currentPassword: '', newPassword: '', newPasswordConfirm: '' });
  const [errors, setErrors] = useState<Partial<Record<PasswordChangeField, string>>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const errorRef = useFocusOnError(formError);

  useEffect(() => {
    document.getElementById('me-currentPassword')?.focus();
  }, []);

  function set(key: PasswordChangeField, v: string) {
    setValues((s) => ({ ...s, [key]: v }));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const found = checkPasswordChange(values);
    setErrors(found);
    setFormError('');
    const first = Object.keys(found)[0];
    if (first) {
      document.getElementById(`me-${first}`)?.focus();
      return;
    }
    setBusy(true);
    const res = await send('PATCH', { currentPassword: values.currentPassword, newPassword: values.newPassword });
    setBusy(false);
    if (!res) return setFormError(ACCOUNT_FLOW_TEXT.network);
    if (res.status === 200) return onSaved();
    setValues((s) => ({ ...s, currentPassword: '' }));
    setFormError(meErrorMessage(res.status, res.body));
  }

  return (
    <form id={id} className="acct-edit" onSubmit={submit} noValidate>
      <p className="acct-warn">{ME_TEXT.otherDevices}</p>
      <AccountField
        id="me-currentPassword"
        label={ME_TEXT.currentPw}
        type="password"
        autoComplete="current-password"
        maxLength={128}
        error={errors.currentPassword}
        value={values.currentPassword}
        onChange={(e) => set('currentPassword', e.target.value)}
      />
      <AccountField
        id="me-newPassword"
        label={ME_TEXT.newPw}
        hint={ME_TEXT.newPwHint}
        type="password"
        autoComplete="new-password"
        maxLength={128}
        error={errors.newPassword}
        value={values.newPassword}
        onChange={(e) => set('newPassword', e.target.value)}
      />
      <AccountField
        id="me-newPasswordConfirm"
        label={ME_TEXT.newPwConfirm}
        type="password"
        autoComplete="new-password"
        maxLength={128}
        error={errors.newPasswordConfirm}
        value={values.newPasswordConfirm}
        onChange={(e) => set('newPasswordConfirm', e.target.value)}
      />
      <p className="form-msg err" role="alert" tabIndex={-1} ref={errorRef}>
        {formError}
      </p>
      <div className="acct-edit-actions">
        <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? ME_TEXT.saving : ME_TEXT.save}
        </button>
        <button className="btn outline" type="button" onClick={onCancel}>
          {ME_TEXT.cancel}
        </button>
      </div>
    </form>
  );
}
