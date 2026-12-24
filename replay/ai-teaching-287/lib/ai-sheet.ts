// '내 AI' 시트 열고 닫기(순수 TypeScript — JSX·DOM 없음). 모든 진입점이 같은 저장소를 써요.
// 진입점: 데스크톱 위쪽 바 '내 AI' 알약·'바꾸기'(components/AiPill.ts, 모바일에서는 숨김),
// 레슨 실습 칸 위 '바꾸기'·'고르기'(components/PracticeAiBasis), /me '내 AI 구성' 칸 '바꾸기'.
// 시트는 상단 바의 AiSheetHost(클라이언트, Suspense)가 한 번만 그려요.
// 닫으면 연 버튼으로 포커스를 돌려줘요(사라졌거나 건너뛰기 링크면 아무 데도 보내지 않아요 — lib/focus-return.ts).

import { returnFocus, type FocusCandidate } from './focus-return.ts';

export const AI_SHEET_ID = 'my-ai-sheet';

export type AiSheetSnapshot = {
  open: boolean;
  /** 열 때마다 늘어나요(시트를 새로 그리는 key) */
  seq: number;
};

export type AiSheetStore = {
  subscribe(fn: () => void): () => void;
  getSnapshot(): AiSheetSnapshot;
  open(opener?: FocusCandidate | null): void;
  /** 닫아요. refocus가 true(기본)면 연 버튼으로 포커스를 돌려줘요. */
  close(refocus?: boolean): void;
};

const CLOSED: AiSheetSnapshot = { open: false, seq: 0 };

export function createAiSheetStore(): AiSheetStore {
  let snap: AiSheetSnapshot = CLOSED;
  let opener: FocusCandidate | null = null;
  const subs = new Set<() => void>();
  const set = (next: AiSheetSnapshot) => {
    snap = next;
    for (const fn of [...subs]) fn();
  };
  return {
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    getSnapshot: () => snap,
    open(from = null) {
      opener = from;
      set({ open: true, seq: snap.seq + 1 });
    },
    close(refocus = true) {
      if (!snap.open) return;
      const back = opener;
      opener = null;
      set({ ...snap, open: false });
      if (refocus) returnFocus([back]);
    },
  };
}

let shared: AiSheetStore | null = null;
/** 한 화면의 모든 '내 AI' 진입점이 같이 쓰는 저장소 */
export function sharedAiSheet(): AiSheetStore {
  if (!shared) shared = createAiSheetStore();
  return shared;
}

/**
 * 저장 뒤 남은 진입점으로 포커스를 보내야 하는지.
 * 저장을 기다리는 중(pending)이고, 시트가 닫혔고, 포커스가 아무 데도 없을 때(body·null)만 true예요.
 * 시트가 닫힌 뒤 화면을 그릴 때마다(닫힘·저장값 변화) 다시 확인해요 — 저장값이 닫기보다 먼저 반영돼
 * 연 버튼이 이미 사라졌어도, 닫힌 뒤 한 번 더 확인하니 포커스가 body에 남지 않아요.
 */
export function needsFallbackFocus(state: { pending: boolean; open: boolean; activeIsNowhere: boolean }): boolean {
  return state.pending && !state.open && state.activeIsNowhere;
}

/** 서버 렌더·정적 HTML에서 쓰는 닫힌 상태 */
export const AI_SHEET_CLOSED: AiSheetSnapshot = CLOSED;
