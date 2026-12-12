'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AI_SHEET_ID } from '../lib/ai-sheet';
import type { AiId, Level, RealAiId } from '../lib/curriculum';
import type { SurveySaveResult } from '../lib/learner-actions';
import {
  addDraftAi,
  addableAis,
  draftFrom,
  draftToProfile,
  removeDraftAi,
  setDraftLevel,
  setDraftPlan,
  trapFocusIndex,
  type ResolvedSettings,
  type SheetDraft,
} from '../lib/learner-settings';
import type { LearnerProfile } from '../lib/learner-store';
import { AI_OPTIONS, LEVEL_OPTIONS } from '../lib/lesson-view';
import type { Providers } from '../lib/providers';
import { aiHasUnverifiedPlan, planDisplayLabel, plansFor } from '../lib/survey';
import { UI_TEXT } from '../lib/ui-text';
import { PlanDesc, planDescId } from './PlanDesc';

// '내 AI' 시트(docs/design/comp-account-sheet-d.png): 데스크톱은 오른쪽, 모바일은 아래에서 올라와요.
// AI 더하기·빼기·요금제 고르기와 내 수준 바꾸기를 한 번에 저장해요.
// 열리면 시트 안으로 포커스를 옮기고, Tab은 시트 안에서만 돌아요. Esc·닫기·취소·바깥 누르기로 닫혀요
// (닫힌 뒤 원래 버튼으로 포커스를 돌려주는 일은 AiSheetHost·lib/ai-sheet.ts가 해요).

export const SHEET_ID = AI_SHEET_ID;
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

const t = UI_TEXT.sheet;
const aiLabel = (ai: AiId) => AI_OPTIONS.find((o) => o.value === ai)?.label ?? ai;

/** 지금 포커스를 받을 수 있는 칸(라디오 묶음은 체크된 것 또는 첫 칸만 Tab 순서에 들어가요). */
function tabbables(root: HTMLElement): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
  return all.filter((el) => {
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      const group = all.filter((x): x is HTMLInputElement => x instanceof HTMLInputElement && x.type === 'radio' && x.name === el.name);
      const checked = group.find((x) => x.checked);
      return checked ? checked === el : group[0] === el;
    }
    return true;
  });
}

export function AiSheet({
  settings,
  ready,
  providers,
  save,
  onClose,
  onSaved,
  closeIcon,
  addIcon,
}: {
  settings: Pick<ResolvedSettings, 'level' | 'profile' | 'from'>;
  /** 저장값 읽기가 끝났는지(설정 저장소 status === 'ready') */
  ready: boolean;
  providers: Providers;
  save: (profile: LearnerProfile) => Promise<SurveySaveResult>;
  onClose: () => void;
  onSaved: (result: 'server' | 'browser') => void;
  closeIcon: ReactNode;
  addIcon: ReactNode;
}) {
  // 저장값(로그인했으면 계정 profile)을 다 읽기 전에는 편집 칸을 만들지 않아요.
  // 브라우저 값·기본값으로 먼저 채우면 계정 값이 도착해도 시트가 옛 값을 보여 주고, 저장하면 계정 값을 덮어써요.
  const [draft, setDraft] = useState<SheetDraft | null>(() => (ready ? draftFrom(settings) : null));
  useEffect(() => {
    if (ready && draft === null) setDraft(draftFrom(settings));
  }, [ready, draft, settings]);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [focusAfter, setFocusAfter] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shared = settings.from.level === 'query' || settings.from.ai === 'query';

  // 열리면 제목으로 포커스(스크린 리더가 시트 이름부터 읽어요), 뒤 화면 스크롤은 멈춰요.
  useEffect(() => {
    titleRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // AI를 더하거나 뺀 뒤 포커스가 사라지지 않게 정해 둔 칸으로 옮겨요.
  useEffect(() => {
    if (!focusAfter || !panelRef.current) return;
    panelRef.current.querySelector<HTMLElement>(focusAfter)?.focus();
    setFocusAfter(null);
  }, [focusAfter, draft, adding]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !panelRef.current) return;
    const list = tabbables(panelRef.current);
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = trapFocusIndex(list.length, at, e.shiftKey);
    if (to !== null) {
      e.preventDefault();
      list[to]?.focus();
    }
  }

  function add(ai: AiId) {
    setDraft((d) => (d ? addDraftAi(d, ai) : d));
    setAdding(false);
    setMsg('');
    setFocusAfter(ai === 'none' ? '[data-ai="none"] button' : `[data-ai="${ai}"] input`);
  }

  function remove(ai: AiId) {
    setDraft((d) => (d ? removeDraftAi(d, ai) : d));
    setMsg('');
    setFocusAfter('button.sheet-add');
  }

  async function submit() {
    if (saving || !draft) return;
    const r = draftToProfile(draft, providers);
    if (!r.ok) {
      setMsg(r.problem === 'no-ai' ? t.needAi : t.needPlan);
      return;
    }
    setSaving(true);
    setMsg('');
    const result = await save(r.profile);
    setSaving(false);
    if (result === 'server' || result === 'browser') onSaved(result);
    else setMsg(result === 'dropped' ? t.dropped : t.failed);
  }

  const addable = draft ? addableAis(draft) : [];
  const levelWho = draft ? (LEVEL_OPTIONS.find((o) => o.value === draft.level)?.who ?? '') : '';

  return (
    <div className="aisheet-layer">
      <div className="aisheet-scrim" aria-hidden="true" onClick={onClose} />
      <div
        ref={panelRef}
        id={SHEET_ID}
        className="aisheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aisheet-title"
        onKeyDown={onKeyDown}
      >
        <button type="button" className="aisheet-close" aria-label={t.close} onClick={onClose}>
          {closeIcon}
        </button>
        <h2 id="aisheet-title" ref={titleRef} tabIndex={-1}>
          {t.title}
        </h2>
        <p className="aisheet-lede">{t.lede}</p>
        {shared ? <p className="aisheet-shared">{t.sharedNote}</p> : null}

        {draft === null ? (
          <p className="aisheet-hint aisheet-loading" role="status">
            {t.loading}
          </p>
        ) : (
        <>
        <div className="aisheet-ais">
          {draft.ais.length === 0 ? <p className="aisheet-empty">{t.empty}</p> : null}
          {draft.ais.map((ai) => {
            const name = aiLabel(ai);
            if (ai === 'none') {
              return (
                <div key={ai} className="aisheet-ai" data-ai="none">
                  <div className="top">
                    <b>{name}</b>
                    <button type="button" className="aisheet-x" aria-label={`${name} ${t.removeLabel}`} onClick={() => remove(ai)}>
                      {t.remove}
                    </button>
                  </div>
                  <p className="aisheet-hint">{t.noneNote}</p>
                </div>
              );
            }
            const real = ai as RealAiId;
            return (
              <div key={ai} className="aisheet-ai" data-ai={ai}>
                <div className="top">
                  <b id={`aisheet-ai-${ai}`}>{name}</b>
                  <button type="button" className="aisheet-x" aria-label={`${name} ${t.removeLabel}`} onClick={() => remove(ai)}>
                    {t.remove}
                  </button>
                </div>
                <div
                  className="seg"
                  role="radiogroup"
                  aria-labelledby={`aisheet-ai-${ai}`}
                  aria-describedby={planDescId('aisheet', ai)}
                >
                  {plansFor(providers, ai).map((pl) => (
                    <label key={pl.id}>
                      <input
                        type="radio"
                        name={`sheet-plan-${ai}`}
                        value={pl.id}
                        checked={draft.plans[real] === pl.id}
                        onChange={() => {
                          setDraft((d) => (d ? setDraftPlan(d, real, pl.id) : d));
                          setMsg('');
                        }}
                      />
                      <span>{planDisplayLabel(pl.label).text}</span>
                    </label>
                  ))}
                </div>
                <PlanDesc
                  providers={providers}
                  ai={ai}
                  planId={draft.plans[real]}
                  id={planDescId('aisheet', ai)}
                  className="aisheet-hint"
                />
                {aiHasUnverifiedPlan(providers, ai) ? (
                  <p className="aisheet-hint" data-plan-pending={ai}>
                    {t.planPending}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        {addable.length > 0 ? (
          <div className="aisheet-adder">
            <button
              type="button"
              className="sheet-add"
              aria-expanded={adding}
              aria-controls="aisheet-addlist"
              onClick={() => setAdding((v) => !v)}
            >
              {addIcon}
              {t.add}
            </button>
            {adding ? (
              <div id="aisheet-addlist" className="aisheet-addlist" role="group" aria-label={t.addTitle}>
                <div className="seg">
                  {addable.map((ai) => (
                    <button key={ai} type="button" data-add={ai} onClick={() => add(ai)}>
                      {aiLabel(ai)}
                    </button>
                  ))}
                </div>
                {addable.includes('none') && draft.ais.length > 0 ? <p className="aisheet-hint">{t.addNoneNote}</p> : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <fieldset className="aisheet-level">
          <legend>{t.levelTitle}</legend>
          <p className="aisheet-hint">{t.levelLede}</p>
          <div className="seg">
            {LEVEL_OPTIONS.map((o) => (
              <label key={o.value}>
                <input
                  type="radio"
                  name="sheet-level"
                  value={o.value}
                  checked={draft.level === o.value}
                  onChange={() => setDraft((d) => (d ? setDraftLevel(d, o.value as Level) : d))}
                />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
          <p className="aisheet-who">{levelWho}</p>
        </fieldset>
        </>
        )}

        <p className="aisheet-msg" role="alert">
          {msg}
        </p>
        <div className="aisheet-foot">
          <button
            type="button"
            className="btn"
            onClick={() => void submit()}
            disabled={draft === null}
            aria-busy={saving || undefined}
          >
            {saving ? t.saving : t.save}
          </button>
          <button type="button" className="btn outline" onClick={onClose}>
            {t.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
