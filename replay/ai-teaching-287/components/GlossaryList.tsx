'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ALL_MODULES, type GlossaryEntry } from '../lib/glossary-page';
import { GlossaryView } from './GlossaryView';

// 용어 화면의 거르기 상태(클라이언트). 장 거르기·글자 검색은 브라우저에서만 해요(서버 호출 없음).
// 레슨 링크는 미리 받지 않아요(용어가 100개쯤이라 레슨을 미리 받으면 화면이 무거워져요 — 홈 목차와 같은 이유).

export function GlossaryList({ entries, modules }: { entries: GlossaryEntry[]; modules: number[] }) {
  const [module, setModule] = useState(ALL_MODULES);
  const [query, setQuery] = useState('');
  return (
    <GlossaryView
      entries={entries}
      modules={modules}
      filter={{ module, query }}
      onModule={setModule}
      onQuery={setQuery}
      renderLink={(href, children) => (
        <Link href={href} prefetch={false}>
          {children}
        </Link>
      )}
    />
  );
}
