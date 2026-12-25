// 시트를 닫은 뒤 포커스를 돌려줄 곳 고르기(순수 TypeScript — DOM 타입 없이 필요한 모양만 봐요).
// 원래 연 버튼이 첫 후보예요. 그 버튼이 사라졌거나(화면 크기가 바뀌어 숨겨짐 등) 건너뛰기 링크(.skip)면
// 다음 후보(같은 시트를 여는 다른 버튼)로 가요. 고를 곳이 없으면 null — 그때는 아무 데도 보내지 않아요.
// 건너뛰기 링크로는 절대 보내지 않아요(포커스만으로 칩이 보이면 안 돼요).

export type FocusCandidate = {
  focus(): void;
  isConnected?: boolean;
  classList?: { contains(name: string): boolean };
  getClientRects?: () => { length: number };
};

export function isSkipLink(el: FocusCandidate): boolean {
  return !!el.classList?.contains('skip');
}

/** 화면에 붙어 있고 보이는(상자가 있는) 후보인지. 모르는 값은 통과시켜요(테스트용 가짜 버튼 등). */
function usable(el: FocusCandidate): boolean {
  if (isSkipLink(el)) return false;
  if (el.isConnected === false) return false;
  if (el.getClientRects && el.getClientRects().length === 0) return false;
  return true;
}

export function pickFocusReturn(candidates: ReadonlyArray<FocusCandidate | null | undefined>): FocusCandidate | null {
  for (const el of candidates) {
    if (el && usable(el)) return el;
  }
  return null;
}

/** 고른 곳으로 포커스를 돌려줘요. 돌려준 곳(없으면 null)을 돌려줘요. */
export function returnFocus(candidates: ReadonlyArray<FocusCandidate | null | undefined>): FocusCandidate | null {
  const to = pickFocusReturn(candidates);
  try {
    to?.focus();
  } catch {
    /* 버튼이 사라졌으면 그대로 둬요 */
  }
  return to;
}
