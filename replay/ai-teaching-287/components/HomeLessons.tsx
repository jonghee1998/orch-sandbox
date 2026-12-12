'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { homeLessonMarks, type HomeLesson } from '../lib/home';
import { HomeLessonsView } from './HomeLessonsView';
import { useProgress, useSavedSettings } from './useProgress';

// 홈 '배울 순서' 장 하나의 레슨 목록(클라이언트). 펼침은 이 화면에서만 기억해요(저장 안 함).
// 진도 표시(본 레슨 흐리게·이어서 할 레슨 굵게)는 저장값이 있고 진도를 읽었을 때만 — 정적 HTML에는 목록만 들어가요.

export function HomeLessons({
  module,
  lessons,
  lessonIds,
  caretDown,
  caretUp,
}: {
  module: number;
  lessons: HomeLesson[];
  lessonIds: string[];
  caretDown?: ReactNode;
  caretUp?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const settings = useSavedSettings();
  const { snapshot } = useProgress();
  const marks = homeLessonMarks(!!settings.saved, snapshot.status === 'ready' ? snapshot.progress : null, lessonIds);
  return (
    <HomeLessonsView
      module={module}
      lessons={lessons}
      expanded={expanded}
      onToggle={() => setExpanded((v) => !v)}
      marks={marks}
      // 레슨 링크는 미리 받지 않아요(레슨 하나가 64KB쯤 — docs/QUALITY.md).
      renderLink={(href, props, children) => (
        <Link href={href} prefetch={false} {...props}>
          {children}
        </Link>
      )}
      caretDown={caretDown}
      caretUp={caretUp}
    />
  );
}
