import type { ReactNode } from 'react';
import { SiteHeader } from '../../components/SiteHeader';
import { UI_TEXT } from '../../lib/ui-text';

// 관리 화면 페이지 공통 틀: 건너뛰기 링크 + 상단 바 + 내 정보 화면과 같은 가운데 열(.acct-page).
// 데이터는 받지 않아요 — 페이지가 가드·로더를 거친 뒤 안쪽(AdminView)을 넘겨요.
export function AdminFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">
        {UI_TEXT.frame.skip}
      </a>
      <SiteHeader />
      <main id="main" className="acct-page">
        {children}
      </main>
    </>
  );
}
