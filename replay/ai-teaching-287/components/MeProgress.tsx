'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmAndResetProgress } from '../lib/learner-actions';
import { meProgressState, sharedProgressStore } from '../lib/progress-store';
import { MeProgressView, resetMessage, type MeProgressState, type MeResetProps } from './MeProgressView';

// 내 정보(/me) '진도' 칸(클라이언트). GET /api/me/progress를 읽어 모듈마다 'n/전체'를 보여 줘요.
// 일시 실패(연결·5xx)면 빈 진도로 두지 않고 '다시 불러오기'를 보여 줘요. 401이면 로그인이 풀렸다고 알려요.
// '진도 처음부터 다시': 확인 칸 → (확인) 대기 쓰기 중지 → 보이는 진도의 주인 티켓으로 POST /api/me/progress/reset → 브라우저 진도·퀴즈·startedAt·
// 방문·import-pending 지움 → 진도 다시 읽기(새 epoch). 취소면 요청을 보내지 않아요(lib/learner-actions.ts confirmAndResetProgress).
// /me는 서버에서 로그인을 확인하는 페이지라 CI 화면 검사에서는 찍히지 않아요 — 렌더는 npm test가 MeProgressView로 확인해요.

export function MeProgress({ modules, lessonIds }: { modules: { id: number; title: string }[]; lessonIds: string[] }) {
  const [state, setState] = useState<MeProgressState>({ status: 'loading' });
  const [phase, setPhase] = useState<MeResetProps['phase']>('idle');
  const [message, setMessage] = useState<MeResetProps['message']>(null);
  const seq = useRef(0);
  const read = useCallback(() => {
    const mine = ++seq.current;
    setState({ status: 'loading' });
    void meProgressState().then((s) => {
      if (mine === seq.current) setState(s); // 나중에 시작한 읽기만 반영해요
    });
  }, []);
  useEffect(() => {
    read();
    return () => {
      seq.current += 1;
    };
  }, [read]);

  async function confirmReset() {
    if (phase === 'busy') return;
    setPhase('busy');
    setMessage(null);
    // 확인 전에 화면에 보인 진도의 주인(읽을 때 받은 티켓)으로만 지워요 — 지금 세션을 새로 읽지 않아요.
    const owner = state.status === 'ready' ? (state.owner ?? null) : null;
    const result = await confirmAndResetProgress(() => true, sharedProgressStore(), owner);
    setMessage(resetMessage(result));
    if (result === 'reset') {
      setPhase('idle');
      read();
      return;
    }
    setPhase(result === 'failed' ? 'confirm' : 'idle');
    if (result === 'logged-out' || result === 'account-changed') read();
  }

  const reset: MeResetProps = {
    phase,
    message,
    onOpen: () => {
      setMessage(null);
      setPhase('confirm');
    },
    onCancel: () => setPhase('idle'), // 취소: 아무 요청도 보내지 않아요
    onConfirm: () => void confirmReset(),
  };
  return <MeProgressView state={state} modules={modules} lessonIds={lessonIds} onRetry={read} reset={reset} />;
}
