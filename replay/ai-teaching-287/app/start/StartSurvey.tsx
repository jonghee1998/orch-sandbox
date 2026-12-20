'use client';

import Link from 'next/link';
import { useEffect, useState, type MouseEvent } from 'react';
import type { AiId, Level, RealAiId } from '../../lib/curriculum';
import { emptyPicks, surveyLevel, type DiagnosisItem } from '../../lib/diagnosis';
import { AI_OPTIONS, LEVEL_OPTIONS, UNSURE_LEVEL } from '../../lib/lesson-view';
import { saveSurveyProfile, surveyLearnerProfile } from '../../lib/learner-actions';
import type { Providers } from '../../lib/providers';
import { aiHasUnverifiedPlan, planDisplayLabel, plansFor, surveyDoneHref, surveyProfile, toggleAi } from '../../lib/survey';
import { UI_TEXT } from '../../lib/ui-text';
import { PlanDesc, planDescId } from '../../components/PlanDesc';
import { DiagnosisPanel } from './DiagnosisPanel';

// 첫 설문: ① 내 수준 ② 쓰는 AI(여러 개, 안 써봄은 단독) ③ 고른 AI마다 요금제.
// 완료 주소는 surveyDoneHref(→ surveyHref·formatAiQuery)로 만들어요(공유 링크용 쿼리는 그대로).
// ?next=(가입 직후 원래 가려던 곳)는 정적 페이지라 마운트 뒤 브라우저 주소에서 읽어요(Next 검색 매개변수 훅은 안 써요 — 정적 렌더에 Suspense 경계를 새로 만들지 않으려고).
// '이대로 시작해요'를 누르면 결과를 저장하고(로그인 상태면 계정 — 세션 티켓을 붙여서, 아니면 이 브라우저)
// 첫 레슨(1-1)으로 이동해요(?next=가 있으면 그곳으로).
// '잘 모르겠어요'를 고르면 수준 진단 5문제(DiagnosisPanel)가 열리고, 추천을 보고 확정한 수준이 설문의 수준이 돼요(확정 전엔 시작 못 함). 저장 결과가 정해진 뒤에 이동해요(실패해도 이동, 주소의 쿼리로 레슨은 맞게 보여요).

type LevelChoice = Level | 'unsure';
const UNSURE = 'unsure' as const;

export function StartSurvey({ providers, diagnosis }: { providers: Providers; diagnosis: DiagnosisItem[] }) {
  const t = UI_TEXT.survey;
  const [levelChoice, setLevelChoice] = useState<LevelChoice | null>(null);
  const [ais, setAis] = useState<AiId[]>([]);
  const [plans, setPlans] = useState<Partial<Record<RealAiId, string>>>({});
  const [saving, setSaving] = useState(false);
  // 수준 진단: 고른 답과 확정한 수준(다른 수준을 골랐다가 돌아와도 남아요)
  const [diagPicks, setDiagPicks] = useState<(number | null)[]>(() => emptyPicks(diagnosis.length));
  const [diagLevel, setDiagLevel] = useState<Level | null>(null);
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    setNext(new URLSearchParams(window.location.search).get('next'));
  }, []);

  const level: Level | null = surveyLevel(levelChoice, diagLevel);
  const profile = surveyProfile(ais, plans, providers);
  const href = level && profile ? surveyDoneHref(level, profile, next) : null;
  const realAis = ais.filter((a): a is RealAiId => a !== 'none');

  function start(e: MouseEvent<HTMLAnchorElement>) {
    if (!href || !level || !profile) return;
    if (saving) {
      e.preventDefault();
      return;
    }
    const saved = saveSurveyProfile(surveyLearnerProfile(level, profile.ais)).catch(() => 'failed' as const);
    // 새 탭으로 여는 클릭은 막지 않아요(저장은 뒤에서 계속).
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    setSaving(true);
    // 저장 결과(계정·브라우저·실패)가 정해질 때까지 이 페이지를 열어 둬요. 시간 제한으로 먼저 이동하면
    // 진행 중인 요청이 끊겨 설문 결과가 어디에도 남지 않아요(로그인 이관과 달리 다시 시도할 스냅샷이 없음).
    void saved.then(() => window.location.assign(href));
  }

  const levelChoices: { key: LevelChoice; label: string; who: string }[] = [
    ...LEVEL_OPTIONS.map((o) => ({ key: o.value as LevelChoice, label: o.label, who: o.who })),
    { key: UNSURE, label: UNSURE_LEVEL.label, who: UNSURE_LEVEL.who },
  ];

  return (
    <form className="survey" onSubmit={(e) => e.preventDefault()}>
      <fieldset className="block">
        <legend>
          <span className="step">1</span>
          {t.levelTitle}
        </legend>
        <p className="hint">{t.levelHint}</p>
        <div className="choices">
          {levelChoices.map((c) => (
            <label key={c.key} className={`choice${c.key === UNSURE ? ' unsure' : ''}`}>
              <input
                type="radio"
                name="level"
                value={c.key}
                checked={levelChoice === c.key}
                onChange={() => setLevelChoice(c.key)}
              />
              <span className="mark" aria-hidden="true" />
              <span className="txt">
                <b>{c.label}</b>
                <small>{c.who}</small>
              </span>
            </label>
          ))}
        </div>
        {levelChoice === UNSURE ? (
          <DiagnosisPanel
            questions={diagnosis}
            picks={diagPicks}
            onPicks={setDiagPicks}
            confirmed={diagLevel}
            onConfirm={setDiagLevel}
          />
        ) : null}
      </fieldset>

      <fieldset className="block">
        <legend>
          <span className="step">2</span>
          {t.aiTitle}
        </legend>
        <p className="hint">{t.aiHint}</p>
        <div className="seg">
          {AI_OPTIONS.map((o) => (
            <label key={o.value}>
              <input
                type="checkbox"
                name="ai"
                value={o.value}
                checked={ais.includes(o.value)}
                onChange={() => setAis((cur) => toggleAi(cur, o.value))}
              />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="block">
        <legend>
          <span className="step">3</span>
          {t.planTitle}
        </legend>
        {realAis.length > 0 ? (
          <>
            <p className="hint">{t.planHint}</p>
            {realAis.map((ai) => {
              const label = AI_OPTIONS.find((o) => o.value === ai)?.label ?? ai;
              return (
                <div
                  key={ai}
                  className="ai"
                  role="radiogroup"
                  aria-label={`${label} ${t.planTitle}`}
                  aria-describedby={planDescId('survey', ai)}
                >
                  <b>{label}</b>
                  <div className="seg">
                    {plansFor(providers, ai).map((pl) => (
                      <label key={pl.id}>
                        <input
                          type="radio"
                          name={`plan-${ai}`}
                          value={pl.id}
                          checked={plans[ai] === pl.id}
                          onChange={() => setPlans((cur) => ({ ...cur, [ai]: pl.id }))}
                        />
                        <span>{planDisplayLabel(pl.label).text}</span>
                      </label>
                    ))}
                  </div>
                  <PlanDesc
                    providers={providers}
                    ai={ai}
                    planId={plans[ai]}
                    id={planDescId('survey', ai)}
                    className="hint"
                  />
                  {aiHasUnverifiedPlan(providers, ai) ? (
                    <p className="hint plan-pending" data-plan-pending={ai}>
                      {t.planPendingNote}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </>
        ) : (
          <p className="hint">{ais.includes('none') ? t.planNone : t.planEmpty}</p>
        )}
      </fieldset>

      <div className="end">
        {href ? (
          <Link className="btn" href={href} onClick={start} aria-busy={saving || undefined}>
            {saving ? t.saving : t.done}
          </Link>
        ) : (
          <button className="btn" type="button" disabled aria-describedby="survey-need">
            {t.done}
          </button>
        )}
        <p id="survey-need" className="end-note">
          {href ? t.saveLater : levelChoice === UNSURE && !diagLevel ? t.diagnosis.needConfirm : t.needMore}
        </p>
      </div>
    </form>
  );
}
