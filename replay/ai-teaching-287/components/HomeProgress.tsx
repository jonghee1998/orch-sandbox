'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { countText, homeAction, isSeen } from '../lib/learning-progress';
import { lessonNumber } from '../lib/lesson-page';
import { UI_TEXT, chapterLabel, continueNote, moduleCountLabel } from '../lib/ui-text';
import { useProgress, useSavedSettings } from './useProgress';

// 홈의 진도 부분(클라이언트). 정적 HTML에는 '시작하기'가 들어가고, 브라우저가 저장값을 읽은 뒤 바꿔요.
// - 저장된 수준·AI가 없으면 '시작하기'(/start)
// - 있으면 '이어서 하기': 가장 최근에 본 레슨(하나도 안 봤으면 첫 레슨)
// - 모듈마다 'n/전체'(본 레슨 수/레슨 수): 저장값이 있고 진도를 읽었을 때만
// 로그인 여부·저장값은 /api/auth/me·/api/me/*(로그인 뒤)나 브라우저 저장('ait:')으로 알아요(서버 세션을 읽지 않아요).

const t = UI_TEXT.home;

export function HomeStart({ lessonIds, titles, arrow }: { lessonIds: string[]; titles: Record<string, string>; arrow?: ReactNode }) {
  const settings = useSavedSettings();
  const { snapshot } = useProgress();
  const progress = snapshot.status === 'ready' ? snapshot.progress : null;
  const action = homeAction(!!settings.saved, progress, lessonIds);
  if (action.kind === 'start') {
    return (
      <div className="start">
        <Link className="btn" href={action.href} data-home-action="start">
          {t.start}
          {arrow}
        </Link>
        {/* 아직 AI를 안 골랐어요: 쓰는 AI는 설문에서 고른다는 걸 한 줄 더 알려요(위쪽 바에는 '내 AI' 버튼이 없어요). */}
        <div className="start-notes">
          <p>{t.startNote}</p>
          <p data-home-ai-note>{t.startAiNote}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="start">
      <Link className="btn" href={action.href} data-home-action="continue">
        {t.continue}
        {arrow}
      </Link>
      <p>{continueNote(lessonNumber(action.lessonId), titles[action.lessonId] ?? '', isSeen(progress?.[action.lessonId]))}</p>
    </div>
  );
}

/** 모듈 줄의 'n/전체'. 저장값이 없거나 진도를 아직 못 읽었으면 아무것도 안 그려요. */
export function ModuleCount({ module, lessonIds }: { module: number; lessonIds: string[] }) {
  const settings = useSavedSettings();
  const { snapshot } = useProgress();
  if (!settings.saved || snapshot.status !== 'ready') return null;
  const action = homeAction(true, snapshot.progress, lessonIds);
  const c = action.kind === 'continue' ? action.counts?.find((x) => x.module === module) : undefined;
  if (!c) return null;
  return (
    <p className="mcount">
      <span className="mcount-bar" aria-hidden="true">
        <i style={{ width: `${Math.round((c.seen / c.total) * 100)}%` }} />
      </span>
      <span aria-hidden="true">
        <b data-module-progress={module}>{countText(c)}</b> {t.seenSuffix}
      </span>
      <span className="sr-only">{moduleCountLabel(chapterLabel(module), c.seen, c.total)}</span>
    </p>
  );
}
