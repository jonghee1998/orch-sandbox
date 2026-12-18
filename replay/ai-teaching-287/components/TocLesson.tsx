'use client';

import type { ReactNode } from 'react';
import { isDone } from '../lib/learning-progress';
import { UI_TEXT } from '../lib/ui-text';
import { useProgress } from './useProgress';

// 레슨 왼쪽 목차(모바일은 본문 안 접는 목록)의 한 줄. 끝까지 본 레슨이면 'done'(번호 코발트·글자 흐리게)과
// 체크 표시(mark, 서버에서 그린 아이콘), 화면 읽기 프로그램용 '(다 봤어요)'를 붙여요.
// 진도를 읽기 전(정적 HTML)에는 표시가 없어요.

export function TocLesson({
  lessonId,
  current,
  mark,
  children,
}: {
  lessonId: string;
  current: boolean;
  mark?: ReactNode;
  children: ReactNode;
}) {
  const { snapshot } = useProgress();
  const done = isDone(snapshot.progress[lessonId]);
  const cls = [current ? 'now' : '', done ? 'done' : ''].filter(Boolean).join(' ');
  return (
    <li className={cls || undefined} data-done={done ? 'true' : undefined}>
      {children}
      {done ? (
        <>
          {mark ? <span className="tick">{mark}</span> : null}
          <span className="sr-only">{UI_TEXT.lesson.tocDone}</span>
        </>
      ) : null}
    </li>
  );
}
