'use client';

import { useState } from 'react';
import type { Level } from '../../lib/curriculum';
import { diagnosisResult, pickDiagnosis, type DiagnosisItem, type DiagnosisPicks } from '../../lib/diagnosis';
import { choiceLetter } from '../../lib/lesson-page';
import { LEVEL_OPTIONS } from '../../lib/lesson-view';
import { UI_TEXT, quizScoreText } from '../../lib/ui-text';

// 수준 진단 5문제(첫 설문에서 '잘 모르겠어요'를 고르면 열려요).
// 보기를 고르면 바로 잠기고 정답·해설이 나와요(레슨 확인 문제와 같은 모양 .qz).
// 다 풀면 맞힌 수와 추천 수준을 보여 주고, 수준 알약(추천이 미리 골라져 있음)에서 골라 '이 수준으로 정해요'로 확정해요.
// 확정 값은 onConfirm으로 StartSurvey에 올라가고, 저장은 설문의 기존 경로(saveSurveyProfile)가 해요.
// 답·확정 상태는 StartSurvey가 들고 있어서 다른 수준을 골랐다가 돌아와도 남아요.

const t = UI_TEXT.survey.diagnosis;
const lt = UI_TEXT.lesson;
const labelOf = (lv: Level) => LEVEL_OPTIONS.find((o) => o.value === lv)?.label ?? lv;

export function DiagnosisPanel({
  questions,
  picks,
  onPicks,
  confirmed,
  onConfirm,
}: {
  questions: DiagnosisItem[];
  picks: DiagnosisPicks;
  onPicks: (next: (number | null)[]) => void;
  confirmed: Level | null;
  onConfirm: (level: Level | null) => void;
}) {
  const result = diagnosisResult(picks, questions);
  const [chosen, setChosen] = useState<Level | null>(null);
  const selected: Level | null = chosen ?? confirmed ?? result.recommended;

  function retry() {
    onPicks(questions.map(() => null));
    setChosen(null);
    onConfirm(null);
  }

  return (
    <div className="dx" role="group" aria-labelledby="dx-title">
      <h3 id="dx-title">{t.title}</h3>
      <p className="hint">{t.hint}</p>
      {questions.map((q, qi) => {
        const picked = picks[qi] ?? null;
        const answered = picked !== null;
        const right = answered && picked === q.answer;
        return (
          <div key={qi} className={`qz${answered ? (right ? ' is-right' : ' is-wrong') : ''}`} data-dx-q={qi}>
            <p className="qz-q" id={`dx-q-${qi}`}>
              <b>{qi + 1}</b>
              {q.q}
            </p>
            <ol aria-labelledby={`dx-q-${qi}`}>
              {q.choices.map((c, ci) => {
                const cls = answered ? (ci === q.answer ? 'ans' : ci === picked ? 'miss' : 'rest') : undefined;
                return (
                  <li key={ci}>
                    <button
                      type="button"
                      className={cls ? `qz-c ${cls}` : 'qz-c'}
                      aria-pressed={answered ? ci === picked : false}
                      aria-disabled={answered || undefined}
                      onClick={() => (answered ? undefined : onPicks(pickDiagnosis(picks, qi, ci, questions)))}
                    >
                      <span className="qz-l" aria-hidden="true">
                        {choiceLetter(ci)}
                      </span>
                      <span className="qz-t">{c}</span>
                      {answered && ci === picked ? <span className="sr-only">{` ${lt.quizPicked}`}</span> : null}
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="qz-why" aria-live="polite">
              {answered ? (
                <p>
                  <b>
                    {right ? lt.quizRight : lt.quizWrong} {`${lt.quizAnswer} ${choiceLetter(q.answer)}. ${q.choices[q.answer] ?? ''}`}
                  </b>
                  {q.why}
                </p>
              ) : null}
            </div>
          </div>
        );
      })}

      {result.complete && result.recommended ? (
        <div className="dx-result" role="status" data-dx-recommended={result.recommended}>
          <p className="dx-score">
            <b>{quizScoreText(result.correct, result.total)}</b> {t.recommendLead} <b>{labelOf(result.recommended)}</b>
            {t.recommendTail}
          </p>
          <p className="hint">{t.pickHint}</p>
          <div className="seg" role="radiogroup" aria-label={t.title}>
            {LEVEL_OPTIONS.map((o) => (
              <label key={o.value}>
                <input
                  type="radio"
                  name="dx-level"
                  value={o.value}
                  checked={selected === o.value}
                  onChange={() => setChosen(o.value)}
                />
                <span>
                  {o.label}
                  {o.value === result.recommended ? ` · ${t.recommendTag}` : ''}
                </span>
              </label>
            ))}
          </div>
          <div className="dx-actions">
            {confirmed && confirmed === selected ? (
              <p className="dx-ok">{t.confirmed}</p>
            ) : (
              <button type="button" className="btn small" onClick={() => onConfirm(selected)}>
                {t.confirm}
              </button>
            )}
            <button type="button" className="dx-retry" onClick={retry}>
              {t.retry}
            </button>
          </div>
        </div>
      ) : (
        <p className="hint dx-progress">{`${t.progress} (${result.answered}/${result.total})`}</p>
      )}
    </div>
  );
}
