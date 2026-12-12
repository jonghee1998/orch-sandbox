import type { ReactNode } from 'react';
import '../../../../../app/globals.css';

// [정상 그룹] 이 그룹의 루트 layout(맨 위 app/layout.tsx가 없어 그룹마다 따로 html·body를 가져요).
// 여기 안의 페이지가 깨지면 app/(main)/error.tsx(= 루트 app/error.tsx)가 이 body 안에 떠요 — body 표시가 남아요.
export default function MainLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body data-fixture-root="main">{children}</body>
    </html>
  );
}
