'use client';

import { useEffect } from 'react';
import { resumePendingImport } from '../lib/learner-store';

// 페이지를 열 때마다 남은 이관('ait:import-pending')이 있으면 다시 시도해요(없으면 아무 요청도 보내지 않아요).
// GET /api/me/profile의 loginId가 스냅샷 소유자와 같으면 새 세션 티켓으로 갈아 끼워 보내고,
// 다르면(다른 계정 로그인) 남은 미이관 브라우저 기록과 스냅샷을 지워요. 화면에는 아무것도 그리지 않아요.
// 서버 세션을 읽지 않으므로 정적 페이지(홈·설문·레슨)에 넣어도 정적 생성이 그대로예요.

export function ImportResume() {
  useEffect(() => {
    void resumePendingImport().catch(() => undefined);
  }, []);
  return null;
}
