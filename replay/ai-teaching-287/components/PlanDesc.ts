// 요금제 칩 아래 한 줄: 지금 고른 요금제의 설명(content/providers.json의 desc).
// '내 AI' 시트(AiSheet)와 첫 설문(StartSurvey)이 같이 써요. 칩마다 긴 글을 붙이지 않고, 고른 것 하나만 보여 줘요.
// 아직 안 골랐으면 '요금제를 누르면 설명이 나와요', 확인 안 된 설명이면 표시를 지우고 '확인 중' 안내를 붙여요.
// JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요(tests/plan-desc.test.mjs).

import { createElement as h, type ReactElement } from 'react';
import type { AiId } from '../lib/curriculum.ts';
import type { Providers } from '../lib/providers.ts';
import { planDescription } from '../lib/survey.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

/** 요금제 묶음(radiogroup)의 aria-describedby로 쓸 id */
export const planDescId = (prefix: string, ai: AiId): string => `${prefix}-plan-desc-${ai}`;

export function PlanDesc({
  providers,
  ai,
  planId,
  id,
  className,
}: {
  providers: Providers;
  ai: AiId;
  planId: string | undefined;
  id: string;
  className: string;
}): ReactElement {
  const d = planDescription(providers, ai, planId);
  const text = d === null ? UI_TEXT.planDesc.empty : [d.text, d.unverified ? UI_TEXT.planDesc.pending : ''].filter(Boolean).join(' ');
  return h(
    'p',
    {
      id,
      className: `${className} plan-desc`,
      'data-plan-desc': ai,
      'data-plan-desc-state': d === null ? 'empty' : d.unverified ? 'pending' : 'ok',
    },
    text,
  );
}
