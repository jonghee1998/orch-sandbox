'use client';

import { useEffect } from 'react';
import { trackKeyboardModality } from '../lib/input-modality';

// Tab으로 움직이는 중이면 <html data-kbd>를 붙여요(lib/input-modality.ts). 화면에는 아무것도 그리지 않아요.
// 터치 기기에 외부 키보드를 단 사람도 건너뛰기 링크를 볼 수 있게 해요(globals.css .skip).

export function KeyboardModality() {
  useEffect(() => trackKeyboardModality(document, window, document.documentElement), []);
  return null;
}
