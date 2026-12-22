'use client';

import { useState } from 'react';
import { postJson } from '../lib/post-json';
import { UI_TEXT } from '../lib/ui-text';
import { AdminHandledView, adminHandledResult, type AdminHandledViewProps } from './AdminView';

// 피드백 탭(/admin/feedback)에서 미처리 의견 하나의 '처리 완료' 칸(클라이언트).
// 버튼 → POST /api/admin/feedback/[id]/handled(같은 출처·JSON·본문 {}) → 처리 시각을 보여 줘요.
// 서버가 COALESCE로 처음 시각을 지키므로 두 번 눌러도 안전해요. 그림은 AdminHandledView(npm test가 렌더)예요.

export function AdminFeedbackHandled({ id }: { id: string }) {
  const [handledAt, setHandledAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<AdminHandledViewProps['message']>(null);

  async function mark() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    let next: ReturnType<typeof adminHandledResult>;
    try {
      const res = await postJson(`/api/admin/feedback/${encodeURIComponent(id)}/handled`, {});
      next = adminHandledResult(res.status, res.body);
    } catch {
      next = adminHandledResult(0, null);
    }
    setBusy(false);
    if (next.kind === 'done') {
      setHandledAt(next.handledAt);
      setMessage({ kind: 'ok', text: UI_TEXT.admin.feedback.marked });
      return;
    }
    setMessage({ kind: 'err', text: next.text });
  }

  return <AdminHandledView handledAt={handledAt} busy={busy} message={message} onMark={() => void mark()} />;
}
