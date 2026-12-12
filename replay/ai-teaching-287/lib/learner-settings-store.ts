// 저장된 내 수준·내 AI 구성을 브라우저에서 한 곳에 들고 있는 작은 저장소(브라우저 전용, 서버 전용 파일을 import하지 않아요).
// - 처음 값: 이 브라우저의 'ait:profile'(로그인 전 저장값).
// - load(): GET /api/auth/me로 로그인했는지 먼저 봐요(로그인 전이면 200 user:null이라 /api/me/* 401 없이 끝나요).
//   로그인했으면 GET /api/me/profile(401이면 로그인 전으로 봐요)의 계정 profile이 저장값이에요(비었으면 브라우저 값).
// - save(): lib/learner-actions saveSurveyProfile과 같은 규칙 — profile GET으로 로그인 여부를 다시 확인하고,
//   로그인 상태면 세션 티켓을 붙여 PUT, 아니면 브라우저에 써요. 409 account_mismatch면 버리고 다시 읽어요.
// 헤더 알약·시트·레슨 본문이 같은 저장소를 구독하므로 저장하면 한꺼번에 바뀌어요.

import { saveSurveyProfile, type SurveySaveResult } from './learner-actions.ts';
import {
  browserStorage,
  createBrowserStore,
  createServerStore,
  type FetchLike,
  type KeyValueStorage,
  type LearnerProfile,
  type ServerStore,
} from './learner-store.ts';

export type SettingsSnapshot = {
  /** 'ready'가 되기 전에는 브라우저 저장값만 알아요. */
  status: 'idle' | 'loading' | 'ready';
  /** null: 아직 모름(또는 확인 실패) */
  loggedIn: boolean | null;
  saved: LearnerProfile | null;
};

export const INITIAL_SETTINGS: SettingsSnapshot = Object.freeze({ status: 'idle', loggedIn: null, saved: null });

export type SettingsStoreDeps = { storage?: KeyValueStorage | null; fetch?: FetchLike; server?: ServerStore };

const defaultFetch: FetchLike = (url, init) => fetch(url, init);

async function authUser(fetchImpl: FetchLike): Promise<boolean | null> {
  try {
    const res = await fetchImpl('/api/auth/me', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { user?: unknown } | null;
    return Boolean(body && typeof body.user === 'object' && body.user !== null);
  } catch {
    return null;
  }
}

export function createSettingsStore(deps: SettingsStoreDeps = {}) {
  const storage = deps.storage === undefined ? browserStorage() : deps.storage;
  const fetchImpl = deps.fetch ?? defaultFetch;
  const server = deps.server ?? createServerStore({ fetch: fetchImpl });
  const local = () => createBrowserStore(storage).readProfile();
  const listeners = new Set<() => void>();
  let snap: SettingsSnapshot = { ...INITIAL_SETTINGS, saved: local() };
  let inflight: Promise<SettingsSnapshot> | null = null;
  // 저장이 끝나거나(성공·계정 바뀜) 할 때마다 올려요. 읽기를 시작할 때의 번호와 다르면 그 읽기 결과는 버려요
  // (저장 전에 시작한 느린 GET이 방금 저장한 값을 옛 값으로 되돌리지 않게).
  let generation = 0;

  function set(next: SettingsSnapshot) {
    snap = next;
    for (const l of [...listeners]) l();
  }

  async function doLoad(gen: number): Promise<SettingsSnapshot> {
    const apply = (next: SettingsSnapshot) => {
      if (gen === generation) set(next);
      return snap;
    };
    if (snap.status !== 'ready') set({ ...snap, status: 'loading' });
    const user = await authUser(fetchImpl);
    if (user !== true) return apply({ status: 'ready', loggedIn: user === false ? false : null, saved: local() });
    const session = await server.load();
    if (!session) return apply({ status: 'ready', loggedIn: false, saved: local() });
    return apply({ status: 'ready', loggedIn: true, saved: session.profile ?? local() });
  }

  function load(): Promise<SettingsSnapshot> {
    if (!inflight) {
      const gen = generation;
      const p: Promise<SettingsSnapshot> = doLoad(gen)
        .catch(() => {
          if (gen === generation) set({ status: 'ready', loggedIn: null, saved: local() });
          return snap;
        })
        .finally(() => {
          if (inflight === p) inflight = null;
        });
      inflight = p;
    }
    return inflight;
  }

  /** 지금 읽는 중인 결과를 무효로 하고, 다음 load()는 새로 읽게 해요. */
  function invalidate() {
    generation++;
    inflight = null;
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot(): SettingsSnapshot {
      return snap;
    },
    getServerSnapshot(): SettingsSnapshot {
      return INITIAL_SETTINGS;
    },
    /** 저장값을 다시 읽어요. 이미 읽는 중이면 그 결과를 같이 기다려요(화면 여러 곳이 불러도 요청은 한 번). */
    load,
    /** 시트에서 저장. 'server'·'browser'면 바로 저장값을 바꿔요. 'dropped'(계정이 바뀜)면 다시 읽어요. */
    async save(profile: LearnerProfile): Promise<SurveySaveResult> {
      let result: SurveySaveResult;
      try {
        result = await saveSurveyProfile(profile, { storage, server });
      } catch {
        result = 'failed';
      }
      if (result === 'server' || result === 'browser') {
        invalidate();
        set({ status: 'ready', loggedIn: result === 'server', saved: profile });
      } else if (result === 'dropped') {
        invalidate();
        void load();
      }
      return result;
    },
  };
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;

let shared: SettingsStore | null = null;

/** 브라우저에서 하나만 쓰는 저장소(헤더·레슨 본문이 같이 구독). */
export function sharedSettingsStore(): SettingsStore {
  if (!shared) shared = createSettingsStore();
  return shared;
}
