'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { sharedProgressStore, type ProgressSnapshot, type ProgressStore } from '../lib/progress-store';
import { sharedSettingsStore, type SettingsSnapshot } from '../lib/learner-settings-store';

// 진도 저장소(lib/progress-store.ts)를 구독하는 훅. 마운트할 때마다 다시 읽어요(화면 이동 때 로그인 여부를 다시 확인).
// 서버 세션을 읽지 않으므로 정적 페이지(홈·레슨)에서 써도 정적 생성이 그대로예요.

export function useProgress(): { snapshot: ProgressSnapshot; store: ProgressStore } {
  const store = sharedProgressStore();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  useEffect(() => {
    void store.load();
  }, [store]);
  return { snapshot, store };
}

/** 저장된 내 수준·AI(쿼리 없이 저장값만). 홈처럼 주소 쿼리를 쓰지 않는 화면용. */
export function useSavedSettings(): SettingsSnapshot {
  const store = sharedSettingsStore();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  useEffect(() => {
    void store.load();
  }, [store]);
  return snapshot;
}
