'use client';

import { useEffect, useRef, useState } from 'react';
import type { Level, QuizItem } from '../../../lib/curriculum';
import {
  pickAnswer,
  quizComplete,
  quizKey,
  quizResultToSave,
  quizScore,
  syncQuizAttempt,
  type QuizAttempt,
} from '../../../lib/learning-progress';
import { newUuid } from '../../../lib/learner-store';
import { choiceLetter } from '../../../lib/lesson-page';
import type { RecordResult } from '../../../lib/progress-store';
import { sharedProgressStore } from '../../../lib/progress-store';
import { UI_TEXT, quizCountText, quizScoreText } from '../../../lib/ui-text';
import { displayUnverified } from '../../../lib/unverified';

// 확인 문제(채점). 보기를 고르면 바로 맞았는지·정답·해설(why)을 보여 줘요(한 번 고르면 바꾸지 않아요).
// 답 상태는 레슨·수준(quizKey)이 바뀌면 처음부터예요.
// record가 켜져 있을 때(실제 레슨 = LessonFromQuery)만, 모든 문제에 답한 순간 결과를 한 번 저장해요.
// 그 시도의 clientId·시각은 ref에 고정해서 재렌더·'다시 저장하기'에도 같은 값으로 보내요(서버는 같은 clientId를 한 번만 넣어요).

const t = UI_TEXT.lesson;
const u = (s: string) => displayUnverified(s).text;

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

export function QuizSection({
  lessonId,
  level,
  quiz,
  record = false,
  title = t.quiz,
}: {
  lessonId: string;
  level: Level;
  quiz: QuizItem[];
  record?: boolean;
  /** 칸 제목(기본 '확인 문제', 형식 3은 '체크') */
  title?: string;
}) {
  const key = quizKey(lessonId, level);
  const [stored, setStored] = useState<QuizAttempt | null>(null);
  const attempt = syncQuizAttempt(stored, key, quiz.length);
  // 시도마다 고정: clientId·시각, 저장 상태
  const fixed = useRef<{ key: string; clientId: string; at: string | null } | null>(null);
  if (!fixed.current || fixed.current.key !== key) fixed.current = { key, clientId: newUuid(), at: null };
  const [save, setSave] = useState<{ key: string; state: SaveState }>({ key, state: 'idle' });
  const saveState: SaveState = save.key === key ? save.state : 'idle';
  const complete = quizComplete(attempt);

  function choose(qi: number, ci: number) {
    setStored(pickAnswer(attempt, qi, ci, quiz));
  }

  async function send() {
    const f = fixed.current;
    if (!f || f.key !== key) return;
    if (!f.at) f.at = new Date().toISOString();
    const result = quizResultToSave(attempt, quiz, { clientId: f.clientId, lessonId, level, at: f.at });
    if (!result) return;
    setSave({ key, state: 'saving' });
    let r: RecordResult;
    try {
      r = await sharedProgressStore().addQuiz(result);
    } catch {
      r = 'failed';
    }
    if (fixed.current?.key !== key) return; // 그사이 레슨·수준이 바뀌었으면 화면에 반영하지 않아요
    setSave({ key, state: r === 'saved' ? 'saved' : 'failed' });
  }

  // 모든 문제에 답했을 때만, 그 시도에서 한 번
  const sentFor = useRef<string | null>(null);
  useEffect(() => {
    if (!record || !complete || sentFor.current === key) return;
    sentFor.current = key;
    void send();
    // send는 이 렌더의 attempt를 써요(완료된 시도는 더 바뀌지 않아요).
  }, [record, complete, key]);

  const score = quizScore(attempt, quiz);

  return (
    <section className="quiz" aria-labelledby="quiz-title">
      <div className="sec">
        <h2 id="quiz-title">{title}</h2>
        <small>{quizCountText(quiz.length)}</small>
      </div>
      <p className="pr-hint">{t.quizHint}</p>
      {quiz.map((q, qi) => {
        const picked = attempt.picks[qi] ?? null;
        const answered = picked !== null;
        const right = answered && picked === q.answer;
        return (
          <div key={qi} className={`qz${answered ? (right ? ' is-right' : ' is-wrong') : ''}`}>
            <p className="qz-q" id={`qz-${qi}`}>
              <b>{qi + 1}</b>
              {u(q.q)}
            </p>
            <ol aria-labelledby={`qz-${qi}`}>
              {q.choices.map((c, ci) => {
                const cls = answered ? (ci === q.answer ? 'ans' : ci === picked ? 'miss' : 'rest') : undefined;
                return (
                  <li key={ci}>
                    <button
                      type="button"
                      className={cls ? `qz-c ${cls}` : 'qz-c'}
                      aria-pressed={answered ? ci === picked : false}
                      aria-disabled={answered || undefined}
                      onClick={() => (answered ? undefined : choose(qi, ci))}
                    >
                      <span className="qz-l" aria-hidden="true">
                        {choiceLetter(ci)}
                      </span>
                      <span className="qz-t">{u(c)}</span>
                      {answered && ci === picked ? <span className="sr-only">{` ${t.quizPicked}`}</span> : null}
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="qz-why" aria-live="polite">
              {answered ? (
                <p>
                  <b>
                    {right ? t.quizRight : t.quizWrong}{' '}
                    {`${t.quizAnswer} ${choiceLetter(q.answer)}. ${u(q.choices[q.answer] ?? '')}`}
                  </b>
                  {u(q.why)}
                </p>
              ) : null}
            </div>
          </div>
        );
      })}
      {complete ? (
        <div className="qz-done" role="status">
          <b>{quizScoreText(score.correct, score.total)}</b>
          {record && saveState === 'saving' ? <span>{t.quizSaving}</span> : null}
          {record && saveState === 'saved' ? <span>{t.quizSaved}</span> : null}
          {record && saveState === 'failed' ? (
            <>
              <span className="err">{t.quizSaveFailed}</span>
              <button type="button" className="btn outline small" onClick={() => void send()}>
                {t.quizRetry}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
