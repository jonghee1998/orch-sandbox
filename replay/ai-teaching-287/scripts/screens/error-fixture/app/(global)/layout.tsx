'use client';

import { useEffect, useState, type ReactNode } from 'react';

// [전역 오류 그룹] 이 그룹의 루트 layout. 첫 렌더는 정상이고, 마운트된 뒤에만 렌더 중에 깨져요
// → 루트 layout이 깨졌으니 app/global-error.tsx(= 루트 app/global-error.tsx, html·body를 직접 그림)가 떠요.
// 그래서 오류 화면의 body에는 이 data-fixture-root 표시가 없어요. 빌드(next build)는 깨지지 않아요.
export default function GlobalGroupLayout({ children }: { children: ReactNode }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(true), []);
  if (broken) throw new Error('fixture: layout boom');
  return (
    <html lang="ko">
      <body data-fixture-root="global">{children}</body>
    </html>
  );
}
