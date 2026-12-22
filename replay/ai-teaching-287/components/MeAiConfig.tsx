'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { meProfileState } from '../lib/learner-store';
import { sharedSettingsStore } from '../lib/learner-settings-store';
import type { Providers } from '../lib/providers';
import { MeAiConfigView, shouldRefreshAi, type MeAiState } from './MeAiConfigView';

// 내 정보(/me) '내 AI 구성' 칸(클라이언트). GET /api/me/profile을 읽어 내 수준과 AI·요금제를 보여 줘요.
// '내 AI' 시트가 공유 설정 저장소(sharedSettingsStore)에 저장하면 그 알림을 받아 다시 읽어요(shouldRefreshAi).
// 일시 실패(연결·5xx)면 '다시 불러오기', 401이면 로그인이 풀렸다고 알려요.
// 바꾸기: 칸 안 '바꾸기' 버튼(MeAiConfigView → AiSheetButton)이 상단 바의 AiSheetHost가 그리는 '내 AI' 시트를 열어요.
// /me는 CI 화면 검사에서 찍히지 않아요 — 렌더는 npm test가 MeAiConfigView로 확인해요.

export function MeAiConfig({ providers }: { providers: Providers }) {
  const [state, setState] = useState<MeAiState>({ status: 'loading' });
  const seq = useRef(0);
  const read = useCallback(() => {
    const mine = ++seq.current;
    setState({ status: 'loading' });
    void meProfileState().then((s) => {
      if (mine === seq.current) setState(s); // 나중에 시작한 읽기만 반영해요
    });
  }, []);
  useEffect(() => {
    read();
    return () => {
      seq.current += 1;
    };
  }, [read]);
  useEffect(() => {
    const store = sharedSettingsStore();
    let last = store.getSnapshot();
    return store.subscribe(() => {
      const next = store.getSnapshot();
      if (shouldRefreshAi(last, next)) read();
      last = next;
    });
  }, [read]);
  return <MeAiConfigView state={state} providers={providers} onRetry={read} />;
}
