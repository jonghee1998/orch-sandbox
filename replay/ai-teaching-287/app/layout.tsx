import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import { EntryGate } from '../components/EntryGate';
import { ImportResume } from '../components/ImportResume';
import { ENTRY_GATE_ATTR, entryGateScript } from '../lib/entry-gate';
import { KeyboardModality } from '../components/KeyboardModality';
import { SITE_DESCRIPTION, TITLE_TEMPLATE, siteOrigin } from '../lib/seo';
import { SITE_NAME } from '../lib/site';
import './globals.css';

// 글꼴은 npm 패키지(wanted-sans, pretendard)의 가변 글꼴을 자체 호스팅합니다(외부 CDN 없음).
const wanted = localFont({
  src: '../node_modules/wanted-sans/fonts/webfonts/variable/complete/woff2/WantedSansVariable.woff2',
  variable: '--font-wanted',
  weight: '400 1000',
  display: 'swap',
  preload: false,
});

const pretendard = localFont({
  src: '../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2',
  variable: '--font-pretendard',
  weight: '45 920',
  display: 'swap',
  preload: false,
});

// 하위 페이지는 제목만 주면 '제목 · 사이트 이름'이 돼요(TITLE_TEMPLATE). 공유 미리보기 그림은 app/opengraph-image.tsx.
export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  title: { default: SITE_NAME, template: TITLE_TEMPLATE },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    type: 'website',
    locale: 'ko_KR',
    siteName: SITE_NAME,
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
  },
  twitter: { card: 'summary_large_image', title: SITE_NAME, description: SITE_DESCRIPTION },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // iOS에서 env(safe-area-inset-*)가 실제 값을 갖게 해요 — 하단 탭·시트 버튼 줄이 홈 표시줄·Safari 막대 위로 올라와요(globals.css --safe-b).
  viewportFit: 'cover',
  themeColor: '#f3f4f6',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // suppressHydrationWarning: 아래 인라인 스크립트가 하이드레이션 전에 <html data-entry-gate>를 붙일 수 있어요.
    <html lang="ko" className={`${wanted.variable} ${pretendard.variable}`} suppressHydrationWarning>
      <head>
        {/* 첫 진입 게이트(lib/entry-gate.ts): 대상 경로이고 이 탭에 기억이 없을 때만 판정 전까지 본문을 숨겨요. JS가 꺼져 있으면 그대로 보여요. */}
        <style>{`html[${ENTRY_GATE_ATTR}=pending] body{visibility:hidden}`}</style>
        <script dangerouslySetInnerHTML={{ __html: entryGateScript() }} />
      </head>
      <body>
        {children}
        <ImportResume />
        <KeyboardModality />
        <EntryGate />
      </body>
    </html>
  );
}
