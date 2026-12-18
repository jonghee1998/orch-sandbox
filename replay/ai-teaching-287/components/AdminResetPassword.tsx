'use client';

import { useCallback, useState } from 'react';
import { postJson } from '../lib/post-json';
import { UI_TEXT } from '../lib/ui-text';
import { AdminResetView, adminResetResult, type AdminResetCopy, type AdminResetViewProps } from './AdminView';

// 가입자 상세(/admin/users/[id])의 '비밀번호 초기화' 칸(클라이언트).
// 버튼 → 확인 칸 → (확인) POST /api/admin/users/[id]/reset-password(같은 출처·JSON·본문 {}) → 임시 비밀번호를 한 번 보여 줘요.
// 평문은 이 컴포넌트 상태에만 있고 저장(localStorage 등)·로그하지 않아요. 닫으면 상태에서 지워 다시 볼 수 없어요.
// 취소면 요청을 보내지 않아요. 그림은 AdminResetView(npm test가 가짜 데이터로 렌더)예요.

export function AdminResetPassword({ userId, displayName }: { userId: string; displayName: string }) {
  const [phase, setPhase] = useState<AdminResetViewProps['phase']>('idle');
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const [message, setMessage] = useState<AdminResetViewProps['message']>(null);
  const [copy, setCopy] = useState<AdminResetCopy>('idle');
  // 결과가 보이면 제목으로 초점을 옮겨 화면 읽기 프로그램·키보드 사용자에게 알려요.
  const focusDone = useCallback((el: HTMLHeadingElement | null) => el?.focus(), []);

  async function confirm() {
    if (phase === 'busy') return;
    setPhase('busy');
    setMessage(null);
    let next: ReturnType<typeof adminResetResult>;
    try {
      const res = await postJson(`/api/admin/users/${encodeURIComponent(userId)}/reset-password`, {});
      next = adminResetResult(res.status, res.body);
    } catch {
      next = adminResetResult(0, null);
    }
    if (next.kind === 'done') {
      setCopy('idle');
      setTemporaryPassword(next.temporaryPassword);
      setPhase('done');
      return;
    }
    setMessage({ kind: 'err', text: next.text });
    setPhase('confirm');
  }

  async function copyPassword() {
    try {
      if (!temporaryPassword || !navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(temporaryPassword);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  return (
    <AdminResetView
      displayName={displayName}
      phase={phase}
      temporaryPassword={temporaryPassword}
      message={message}
      copy={copy}
      doneHeadingRef={focusDone}
      onOpen={() => {
        setMessage(null);
        setPhase('confirm');
      }}
      onCancel={() => {
        setMessage(null);
        setPhase('idle');
      }}
      onConfirm={() => void confirm()}
      onCopy={() => void copyPassword()}
      onClose={() => {
        setTemporaryPassword(null); // 평문을 버려요 — 다시 볼 수 없어요
        setCopy('idle');
        setMessage({ kind: 'ok', text: UI_TEXT.admin.user.reset.closed });
        setPhase('idle');
      }}
    />
  );
}
