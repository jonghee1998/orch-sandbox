'use client';

import { ProgressLoginNoteView } from './ProgressLoginNoteView';
import { useProgress } from './useProgress';

// 내 진도의 '로그인하면 다른 기기에서도…' 한 줄(클라이언트). 진도 저장소가 아는 로그인 여부(auth)만 봐요(서버 세션을 읽지 않음).
export function ProgressLoginNote() {
  const { snapshot } = useProgress();
  return <ProgressLoginNoteView auth={snapshot.auth} />;
}
