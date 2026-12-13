// 화면이 부르는 학습 기록 동작(브라우저 전용, 서버 전용 파일을 import하지 않아요).
// - finishAuth: 로그인·가입·복구 응답을 받은 자리에서 이관을 시작(소유자 고정은 첫 await 전)하고 정해진 시간까지만 기다려요.
// - saveSurveyProfile: 첫 설문 결과 저장. 로그인 상태면 서버(세션 티켓을 붙여), 아니면 브라우저.
// - clearAfterSignOut: 로그아웃·탈퇴가 200으로 끝난 뒤에만 브라우저 학습 기록을 지워요.
// - confirmAndResetProgress: 내 정보 '진도 처음부터 다시'(확인 → 대기 쓰기 중지 → reset → 브라우저 기록 지움 → 다시 읽기).

import type { Level } from './curriculum.ts';
import type { ProfileEntry } from './providers.ts';
import type { ResetResult } from './progress-store.ts';
import { browserSession, clearEntryPass, type SessionLike } from './entry-gate.ts';
import {
  IMPORT_WAIT_MS,
  browserStorage,
  clearLearnerBrowserData,
  createBrowserStore,
  createServerStore,
  importAfterAuth,
  waitAtMost,
  type FetchLike,
  type ImportStatus,
  type KeyValueStorage,
  type LearnerProfile,
  type ServerStore,
  type SessionOwner,
} from './learner-store.ts';

export type AuthDeps = { storage?: KeyValueStorage | null; fetch?: FetchLike };

/**
 * 로그인·가입·복구 성공 응답을 받은 바로 그 자리에서 불러요(이 함수 안에서 소유자 고정 스냅샷이 await 전에 저장돼요).
 * 돌려준 약속은 이관이 끝나거나 waitMs가 지나면 풀려요(이관 실패는 로그인 실패가 아니에요).
 */
export function finishAuth(
  responseBody: unknown,
  deps: AuthDeps & { waitMs?: number } = {},
): Promise<ImportStatus | 'timeout'> {
  let started: Promise<ImportStatus>;
  try {
    started = importAfterAuth(responseBody, { storage: deps.storage, fetch: deps.fetch });
  } catch {
    started = Promise.resolve('retry-later');
  }
  return waitAtMost(started, deps.waitMs ?? IMPORT_WAIT_MS);
}

export type SurveySaveResult =
  | 'server' // 계정에 저장
  | 'browser' // 로그인 전: 이 브라우저에 저장
  | 'dropped' // 쓰는 사이 계정이 바뀜(401·409 account_mismatch): 버리고 브라우저로도 옮기지 않음
  | 'failed'; // 로그인 상태인데 저장 실패(다른 계정 기록이 섞이지 않게 브라우저에 쓰지 않음)

/** 설문 결과로 저장할 프로필 */
export function surveyLearnerProfile(level: Level, ais: ProfileEntry[], at: string = new Date().toISOString()): LearnerProfile {
  return { level, ais, updatedAt: at };
}

/**
 * 첫 설문 결과를 저장해요. profile GET이 로그인 상태를 알려 주면 서버에(세션 티켓을 붙여) PUT하고,
 * 로그인 전(401·연결 실패)이면 브라우저('ait:profile')에 써요.
 */
export async function saveSurveyProfile(
  profile: LearnerProfile,
  deps: AuthDeps & { server?: ServerStore } = {},
): Promise<SurveySaveResult> {
  const storage = deps.storage === undefined ? browserStorage() : deps.storage;
  const server = deps.server ?? createServerStore({ fetch: deps.fetch });
  const session = await server.load();
  if (!session) {
    createBrowserStore(storage).writeProfile(profile);
    return 'browser';
  }
  const r = await server.putProfile(profile);
  if (r.ok) return 'server';
  if (r.reason === 'account' || r.reason === 'dropped') return 'dropped';
  return 'failed';
}

/**
 * 내 정보 '진도 처음부터 다시' 순서: ① 확인(취소면 아무 요청도 보내지 않고 'cancelled') ② 대기 중 쓰기 중지와
 * POST /api/me/progress/reset(store.resetProgress — 세션 티켓을 붙임) ③ 200이면 브라우저 진도·퀴즈·startedAt·방문·
 * import-pending 지움 ④ 새 epoch로 다시 읽기. store는 lib/progress-store.ts의 진도 저장소예요.
 * owner는 확인 전에 화면에 보인 진도의 주인(meProgressState의 owner)이에요. 확인하는 순간 세션을 새로 읽지 않아요 —
 * 그사이 다른 탭에서 계정이 바뀌었으면 서버가 409 account_mismatch로 막아요. owner를 모르면 요청 없이 'failed'.
 */
export async function confirmAndResetProgress(
  confirm: () => boolean | Promise<boolean>,
  store: { resetProgress(owner: SessionOwner): Promise<ResetResult> },
  owner: SessionOwner | null,
): Promise<ResetResult> {
  let ok = false;
  try {
    ok = await confirm();
  } catch {
    ok = false;
  }
  if (!ok) return 'cancelled';
  if (!owner) return 'failed';
  return store.resetProgress(owner);
}

/**
 * 로그아웃·탈퇴 응답을 받은 뒤 불러요. 200일 때만 브라우저 학습 기록과 이 탭의 첫 진입 기억(sessionStorage)을 지우고 true
 * (실패 응답이면 그대로 남겨요).
 */
export function clearAfterSignOut(
  status: number,
  storage: KeyValueStorage | null = browserStorage(),
  session: SessionLike | null = browserSession(),
): boolean {
  if (status !== 200) return false;
  clearLearnerBrowserData(storage);
  clearEntryPass(session);
  return true;
}
