'use client';

import { useEffect, useRef, useState } from 'react';
import { useProgress } from '../../../components/useProgress';
import { USER_INPUT_EVENTS, createDoneWatcher, isDone } from '../../../lib/learning-progress';
import type { RecordResult } from '../../../lib/progress-store';
import { UI_TEXT } from '../../../lib/ui-text';

// 레슨 진도 기록(실제 레슨 = LessonFromQuery 안에서만 그려요. Suspense fallback에는 없어요).
// - seen: LessonFromQuery의 useLessonVisit이 마운트 뒤 레슨당 한 번, 마운트 때 만든 visitId와 함께 보내요.
// - done: '다 봤어요' 버튼, 또는 마운트 뒤 사용자 입력(휠·터치·키·스크롤바 누르기)이 있은 다음에
//   끝 표시(이 칸)가 화면에 새로 들어올 때(첫 렌더·뒤로 가기 스크롤 복원·짧은 화면만으로는 기록 안 함).
// 저장 실패('failed')·버려짐('dropped')이면 버튼을 다시 누를 수 있어요.

const t = UI_TEXT.lesson;

export function LessonTracker({ lessonId }: { lessonId: string }) {
  const { snapshot, store } = useProgress();
  const done = isDone(snapshot.progress[lessonId]);
  const doneRef = useRef(done);
  doneRef.current = done;

  const [state, setState] = useState<{ lessonId: string; value: 'idle' | 'saving' | 'failed' }>({ lessonId, value: 'idle' });
  const status = state.lessonId === lessonId ? state.value : 'idle';

  async function markDone(): Promise<RecordResult> {
    setState({ lessonId, value: 'saving' });
    let r: RecordResult;
    try {
      r = await store.markDone(lessonId);
    } catch {
      r = 'failed';
    }
    setState({ lessonId, value: r === 'saved' ? 'idle' : 'failed' });
    return r;
  }

  // done 자동 판정: 입력 뒤 끝 표시가 새로 보일 때
  const endRef = useRef<HTMLDivElement>(null);
  const markRef = useRef(markDone);
  markRef.current = markDone;
  useEffect(() => {
    const el = endRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const watcher = createDoneWatcher();
    const onInput = () => watcher.onUserInput();
    for (const ev of USER_INPUT_EVENTS) window.addEventListener(ev, onInput, { passive: true, capture: true });
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!watcher.onEndVisible(e.isIntersecting) || doneRef.current) continue;
        void markRef.current().then((r) => {
          if (r !== 'saved') watcher.reset();
        });
      }
    });
    io.observe(el);
    return () => {
      for (const ev of USER_INPUT_EVENTS) window.removeEventListener(ev, onInput, { capture: true });
      io.disconnect();
    };
  }, [lessonId]);

  return (
    <div className="lesson-end" ref={endRef} data-lesson-end={lessonId} data-done={done ? 'true' : undefined}>
      {done ? (
        <p className="lesson-end-ok" role="status">
          {t.doneSaved}
        </p>
      ) : (
        <>
          <div className="lesson-end-txt">
            <b>{t.endTitle}</b>
            <p>{t.endLede}</p>
          </div>
          <button
            type="button"
            className="btn outline"
            onClick={() => void markDone()}
            disabled={status === 'saving'}
            aria-busy={status === 'saving' || undefined}
          >
            {status === 'saving' ? t.doneSaving : t.done}
          </button>
          {status === 'failed' ? (
            <p className="lesson-end-err" role="alert">
              {t.doneFailed}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
