'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { resolveLearnerSettings, type ResolvedSettings } from '../lib/learner-settings';
import { sharedSettingsStore, type SettingsSnapshot, type SettingsStore } from '../lib/learner-settings-store';
import type { Providers } from '../lib/providers';

// 헤더 알약·시트와 레슨 본문이 같이 쓰는 훅 하나. 적용 순서: 주소의 유효한 ?level·?ai > 저장값 > 기본값(필드별).
// useSearchParams를 쓰므로 반드시 <Suspense> 안에서 불러요(정적 HTML에는 fallback이 들어가요).
// 서버 세션을 읽지 않아요 — 로그인 여부·계정 저장값은 브라우저가 /api/auth/me·/api/me/profile로 알아요.

export type LearnerSettings = ResolvedSettings & { snapshot: SettingsSnapshot; store: SettingsStore };

export function useLearnerSettings(providers: Providers): LearnerSettings {
  const params = useSearchParams();
  const store = sharedSettingsStore();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);

  useEffect(() => {
    void store.load();
  }, [store]);

  const level = params.get('level');
  const ai = params.get('ai');
  const resolved = useMemo(
    () => resolveLearnerSettings({ level, ai }, snapshot.saved, providers),
    [level, ai, snapshot.saved, providers],
  );
  return { ...resolved, snapshot, store };
}
