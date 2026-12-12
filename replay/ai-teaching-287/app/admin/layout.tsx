import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SITE_NAME } from '../../lib/site';
import { UI_TEXT } from '../../lib/ui-text';

// 관리 화면 틀. 매 요청 서버에서 그려요(정적 생성 안 함). 레이아웃은 데이터를 읽지 않고,
// 권한 확인은 각 페이지가 requireAdminPage()로 먼저 해요(레이아웃만 믿지 않음 — tests/admin-pages.test.mjs).
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: `${UI_TEXT.admin.title} · ${SITE_NAME}`,
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return children;
}
