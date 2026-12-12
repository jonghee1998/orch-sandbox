'use client';

import { useEffect } from 'react';
import { useLearnerSettings } from '../../../components/useLearnerSettings';
import { sharedFeedbackSheet } from '../../../lib/feedback-sheet';
import { LessonNoticeView } from '../../../components/UpdatesView';
import { lessonNotice } from '../../../lib/lesson-updates';
import { LessonBody, type LessonBodyProps } from './LessonBody';
import { LessonTracker } from './LessonTracker';
import { useLessonVisit } from './useLessonVisit';

// 내 수준·내 AI 구성에 맞춰 레슨 본문을 그려요. 값은 헤더 알약과 같은 훅(useLearnerSettings)에서 읽어요:
// 주소의 유효한 ?level·?ai(공유 링크) > 저장값 > 기본값.
// page에서 반드시 <Suspense>로 감싸요(fallback은 같은 LessonBody를 beginner0·AI 미선택으로 그린 것이라 정적 HTML에도 본문이 들어가요).
// 진도 기록(seen·done·퀴즈 저장)은 여기(실제 레슨)에서만 켜요 — fallback LessonBody는 기록하지 않아요.
// 의견 보내기: 적용한 수준·AI와 레슨 id를 시트 저장소(setPage)에 알려요 — 시트는 쿼리를 따로 읽지 않아요.
// 내용 변경 표시: 이 방문의 판정값(직전 방문 시각·이 방문 전에 끝냈는지 — 처음 받은 값 고정)과 레슨 updates로 판정해요.

export function LessonFromQuery(props: Omit<LessonBodyProps, 'level' | 'profile' | 'record'>) {
  const { level, profile } = useLearnerSettings(props.providers);
  const visit = useLessonVisit(props.lesson.id);
  // 상단 바·하단 메뉴에서 의견 시트를 열어도 이 레슨 id와 레슨이 적용한 수준·AI가 붙게 알려 줘요.
  useEffect(() => {
    const store = sharedFeedbackSheet();
    store.setPage({ lessonId: props.lesson.id, level, profile });
    return () => store.setPage(null);
  }, [props.lesson.id, level, profile]);
  const notice = lessonNotice(props.lesson.updates, visit?.previousSeenAt ?? null, visit?.doneBefore ?? false);
  return (
    <>
      <LessonNoticeView notice={notice} />
      <LessonBody {...props} level={level} profile={profile} record />
      <LessonTracker lessonId={props.lesson.id} />
    </>
  );
}
