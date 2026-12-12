// 키보드로 움직이는 중인지 표시하기(순수 TypeScript — DOM 타입 없이 필요한 모양만 봐요).
// Tab을 누르면 <html>에 data-kbd를 붙이고, 손가락·펜·마우스로 누르면(pointerdown) 떼요.
// 뒤로 가기로 페이지가 되살아나면(bfcache, pageshow persisted) 다시 떼요 — 다음 Tab에서 또 붙어요.
// globals.css는 이 표시가 있을 때만 터치 기기에서도 건너뛰기 링크(.skip)를 보여 줘요.
// 그래서 외부 키보드를 단 태블릿에서 Tab으로 움직이는 사람은 칩을 보고, iOS Safari가
// 페이지 로드·뒤로 가기·프로그램 포커스로 주는 :focus-visible만으로는 칩이 나오지 않아요.

export const KBD_ATTR = 'data-kbd';

type Listener = (e: { key?: string; persisted?: boolean }) => void;

export type ModalityDoc = {
  addEventListener(type: string, fn: Listener, capture?: boolean): void;
  removeEventListener(type: string, fn: Listener, capture?: boolean): void;
};

export type ModalityRoot = {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
};

/** 듣기를 시작하고, 멈추는 함수를 돌려줘요. */
export function trackKeyboardModality(doc: ModalityDoc, win: ModalityDoc, root: ModalityRoot): () => void {
  const onKey: Listener = (e) => {
    if (e.key === 'Tab') root.setAttribute(KBD_ATTR, '');
  };
  const clear: Listener = () => root.removeAttribute(KBD_ATTR);
  const onShow: Listener = (e) => {
    if (e.persisted) root.removeAttribute(KBD_ATTR);
  };
  // 캡처 단계라 포커스가 옮겨 가기 전에 표시가 붙어요.
  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('pointerdown', clear, true);
  win.addEventListener('pageshow', onShow);
  return () => {
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointerdown', clear, true);
    win.removeEventListener('pageshow', onShow);
  };
}
