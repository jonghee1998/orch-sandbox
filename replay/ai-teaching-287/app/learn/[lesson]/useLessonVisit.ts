'use client';

import { useEffect, useRef, useState } from 'react';
import { useProgress } from '../../../components/useProgress';
import { createVisitTracker } from '../../../lib/learning-progress';
import { newUuid } from '../../../lib/learner-store';
import { createVisitBaseline } from '../../../lib/lesson-updates';
import type { VisitBaseline } from '../../../lib/progress-store';

// 레슨 방문 기록(seen)과 이 방문의 판정값(내용 변경 표시 기준).
// - visitId: 마운트할 때 ref의 방문 추적기가 레슨당 하나 정해요(재렌더·재시도에도 같은 값).
// - seen: 레슨당 한 번(재렌더·Strict 모드 재실행에도 한 번) 그 visitId와 함께 보내요.
// - 판정값: 처음 받은 값을 ref에 고정해요. 같은 방문의 값은 다시 받아도 바꾸지 않고, 레슨이 바뀌면 새 방문이에요.
//   저장소도 방문 id별 첫 값을 돌려줘요(서버 progress_visits, 브라우저 'ait:visits').

export function useLessonVisit(lessonId: string): VisitBaseline | null {
  const { store } = useProgress();
  const visits = useRef<ReturnType<typeof createVisitTracker> | null>(null);
  if (!visits.current) visits.current = createVisitTracker(newUuid);
  const baseline = useRef<ReturnType<typeof createVisitBaseline<VisitBaseline>> | null>(null);
  if (!baseline.current) baseline.current = createVisitBaseline<VisitBaseline>();
  const [, setFixed] = useState<string | null>(null);

  useEffect(() => {
    const v = visits.current!;
    if (!v.takeSeen(lessonId)) return;
    const visitId = v.visitFor(lessonId);
    void store
      .markSeenVisit(lessonId, visitId)
      .then((r) => {
        if (!r.visit) return;
        baseline.current!.fix(visitId, r.visit);
        setFixed(visitId);
      })
      .catch(() => undefined);
  }, [lessonId, store]);

  return baseline.current.get(visits.current.visitFor(lessonId)) ?? null;
}
