// 내 정보(/me) '내 AI 구성' 칸의 그림(훅·fetch 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요.
// 데이터 읽기는 MeAiConfig.tsx(클라이언트)가 GET /api/me/profile로 해요.
// 칸 아래 '바꾸기'(다 읽었는데 고른 AI가 없으면 '고르기') 버튼이 '내 AI' 시트를 열어요(AiSheetButton, entry 'me').

import { createElement as h, type ReactElement } from 'react';
import { ME_TEXT } from '../lib/me-account.ts';
import type { LearnerProfile } from '../lib/learner-validate.ts';
import { AI_OPTIONS, LEVEL_OPTIONS } from '../lib/lesson-view.ts';
import type { Providers } from '../lib/providers.ts';
import { planDisplayLabel, plansFor } from '../lib/survey.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { AiSheetButton } from './AiSheetButton.ts';

export type MeAiState =
  | { status: 'loading' }
  | { status: 'ready'; profile: LearnerProfile | null }
  | { status: 'error' }
  | { status: 'logged-out' };

/**
 * '내 AI' 시트(공유 설정 저장소)가 바뀐 뒤 이 칸을 다시 읽을지. 저장값(saved)이 다른 값으로 바뀌었고
 * 저장소가 다 읽은(ready) 상태면 true — 시트에서 저장하면 이 칸도 계정 profile을 새로 읽어요.
 */
export function shouldRefreshAi(
  prev: { status: string; saved: LearnerProfile | null },
  next: { status: string; saved: LearnerProfile | null },
): boolean {
  return next.status === 'ready' && next.saved !== prev.saved;
}

export type MeAiRow = { ai: string; name: string; plan: string | null; planPending: boolean };

/** 계정 프로필 → 화면 줄(AI 이름·요금제 이름). 'none'은 '아직 안 써 봤어요' 한 줄이에요. */
export function meAiRows(profile: LearnerProfile | null, providers: Providers): MeAiRow[] {
  if (!profile) return [];
  return profile.ais.map((e) => {
    if (e.ai === 'none') return { ai: 'none', name: ME_TEXT.aiNone, plan: null, planPending: false };
    const name = AI_OPTIONS.find((o) => o.value === e.ai)?.label ?? e.ai;
    const plan = plansFor(providers, e.ai).find((p) => p.id === e.plan);
    const shown = plan ? planDisplayLabel(plan.label) : { text: e.plan, unverified: false };
    return { ai: e.ai, name, plan: shown.text, planPending: shown.unverified };
  });
}

export function meLevelLabel(profile: LearnerProfile | null): string | null {
  if (!profile) return null;
  return LEVEL_OPTIONS.find((o) => o.value === profile.level)?.label ?? null;
}

export type MeAiConfigViewProps = { state: MeAiState; providers: Providers; onRetry?: () => void };

function body({ state, providers, onRetry }: MeAiConfigViewProps): ReactElement {
  if (state.status === 'loading') return h('p', { role: 'status', className: 'acct-ai-msg' }, ME_TEXT.aiLoading);
  if (state.status === 'logged-out') return h('p', { role: 'alert', className: 'acct-ai-msg err' }, ME_TEXT.sessionGone);
  if (state.status === 'error') {
    return h(
      'div',
      { className: 'acct-progress-err' },
      h('p', { role: 'alert' }, ME_TEXT.aiError),
      h('button', { type: 'button', className: 'btn outline', onClick: onRetry }, ME_TEXT.progressRetry),
    );
  }
  const rows = meAiRows(state.profile, providers);
  const level = meLevelLabel(state.profile);
  if (rows.length === 0) return h('p', { className: 'acct-ai-msg' }, ME_TEXT.aiEmpty);
  return h(
    'dl',
    { className: 'acct-rows acct-ai' },
    h(
      'div',
      { className: 'acct-row-wrap' },
      h('div', { className: 'acct-row' }, h('dt', null, ME_TEXT.aiLevelLabel), h('dd', { 'data-me-level': state.profile?.level }, level ?? '')),
    ),
    h(
      'div',
      { className: 'acct-row-wrap' },
      h(
        'div',
        { className: 'acct-row' },
        h('dt', null, ME_TEXT.aiListLabel),
        h(
          'dd',
          null,
          h(
            'ul',
            { className: 'acct-ai-list' },
            ...rows.map((r) =>
              h(
                'li',
                { key: r.ai, 'data-me-ai': r.ai },
                h('b', null, r.name),
                r.plan ? h('span', null, ` · ${r.plan}`) : null,
                r.planPending ? h('small', null, ` ${UI_TEXT.lesson.planPending}`) : null,
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/**
 * '내 AI' 시트를 여는 버튼. 다 읽었는데 고른 AI가 없으면 '고르기', 그 밖에는 '바꾸기'.
 * 시트에서 저장하면 이 칸을 다시 읽어요(loading) — 그동안에도 버튼을 그대로 둬야 포커스가 사라지지 않아요.
 * 로그인이 풀렸으면(logged-out) 그리지 않아요.
 */
function changeButton({ state, providers }: MeAiConfigViewProps): ReactElement | null {
  if (state.status === 'logged-out') return null;
  const empty = state.status === 'ready' && meAiRows(state.profile, providers).length === 0;
  return h(
    'p',
    { className: 'acct-ai-change' },
    h(AiSheetButton, { entry: 'me', className: 'btn outline', describedBy: 'acct-ai-title' }, empty ? ME_TEXT.aiPick : ME_TEXT.aiChange),
  );
}

export function MeAiConfigView(props: MeAiConfigViewProps): ReactElement {
  return h(
    'section',
    { className: 'acct-block', 'aria-labelledby': 'acct-ai-title', 'data-ai-status': props.state.status },
    h('h2', { id: 'acct-ai-title' }, ME_TEXT.aiTitle),
    h('p', null, ME_TEXT.aiLede),
    body(props),
    changeButton(props),
  );
}
