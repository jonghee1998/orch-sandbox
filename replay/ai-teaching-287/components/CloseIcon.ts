// 닫기(x) 아이콘 — Phosphor `x` regular(@phosphor-icons/core, MIT)의 path를 그대로 옮긴 상수.
// components/Icon.tsx는 node:fs로 SVG를 읽는 서버 전용이라, 클라이언트에서만 그리는 오류 화면 시트(StatusFeedbackHost)는 이것을 써요.
// path가 패키지 파일과 같은지는 tests/status-pages.test.mjs가 확인해요.

import { createElement as h } from 'react';

export const X_ICON_PATH =
  'M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z';

export function CloseIcon() {
  return h(
    'svg',
    { viewBox: '0 0 256 256', fill: 'currentColor', 'aria-hidden': 'true', focusable: 'false' },
    h('path', { d: X_ICON_PATH }),
  );
}
