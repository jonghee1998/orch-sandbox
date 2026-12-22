'use client';

import { useEffect, useState } from 'react';

// 가짜 페이지. 사전 렌더링·첫 렌더는 정상이고, 브라우저에서 마운트된 뒤에만 렌더 중에 깨져요
// → app/(main)/error.tsx가 받아요. 빌드(next build)는 깨지지 않아요.
export default function BoomPage() {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(true), []);
  if (broken) throw new Error('fixture: page boom');
  return <main>가짜 페이지예요.</main>;
}
