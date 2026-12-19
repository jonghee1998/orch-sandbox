import type { ReactNode } from 'react';
import { UI_TEXT } from '../lib/ui-text';
import { SiteHeader } from './SiteHeader';

// 계정 화면(가입·로그인·복구) 틀: 상단 머리 + 가운데 카드(시안 comp-account-signup .center·.card).
export function AccountShell({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">
        {UI_TEXT.frame.skip}
      </a>
      <SiteHeader />
      <main id="main" className="center">
        <div className="card">{children}</div>
      </main>
    </>
  );
}
