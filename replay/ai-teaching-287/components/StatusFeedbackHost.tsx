'use client';

import { Suspense } from 'react';
import providersJson from '../content/providers.json';
import type { Providers } from '../lib/providers';
import { CloseIcon } from './CloseIcon';
import { FeedbackHost } from './FeedbackHost';

// 오류 화면(app/error·global-error)의 의견 시트 호스트. 공용 SiteHeader(서버에서 content 파일을 읽음)를 못 쓰는 화면이라
// 요금제 목록은 content/providers.json을 정적 import하고(loadProviders도 같은 파일을 검증 없이 읽어요),
// 닫기 아이콘은 서버 전용 Icon 대신 CloseIcon(Phosphor x 상수)을 써요. StatusShell만 그려요 — 한 화면에 호스트 하나.
const providers = providersJson as Providers;

export function StatusFeedbackHost() {
  return (
    <Suspense fallback={null}>
      <FeedbackHost providers={providers} closeIcon={<CloseIcon />} />
    </Suspense>
  );
}
