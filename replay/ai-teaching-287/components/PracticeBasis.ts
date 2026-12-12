// 레슨 실습 칸 위 한 줄: '지금 ChatGPT Plus 기준이에요 · 바꾸기' / '아직 쓰는 AI를 안 골랐어요 · 고르기'.
// 버튼은 '내 AI' 시트를 열어요(AiSheetButton → 상단 바의 AiSheetHost). 위쪽 바에는 '내 AI' 버튼이 없어요.
// 여러 AI를 골랐으면 칸마다 그 칸이 쓰는 AI를 보여 줘요. 훅 없음 — LessonBody(서버 fallback·클라이언트 둘 다)가 써요.
// JSX 없이 createElement로 써서 npm test(node)가 렌더해 확인해요(tests/ai-sheet-entry.test.mjs).

import { createElement as h, type ReactElement } from 'react';
import type { AiId } from '../lib/curriculum.ts';
import { aiName, aiWithPlan } from '../lib/lesson-page.ts';
import type { Profile, Providers } from '../lib/providers.ts';
import { UI_TEXT, practiceBasisText } from '../lib/ui-text.ts';
import { displayUnverified } from '../lib/unverified.ts';
import { AiSheetButton } from './AiSheetButton.ts';

export type PracticeBasisLine = {
  /** AI id, 안 골랐으면 'empty' */
  id: string;
  text: string;
  action: string;
};

/** 이 실습 칸의 기준 한 줄. profile이 없으면(또는 ai가 없으면) '아직 안 골랐어요 · 고르기'. */
export function practiceBasisLine(profile: Profile | null, providers: Providers, ai: AiId | null): PracticeBasisLine {
  const t = UI_TEXT.lesson;
  if (!profile || !ai) return { id: 'empty', text: t.noAiTitle, action: t.basisPick };
  // 요금제를 '잘 모르겠음'으로 골랐으면 AI 이름만 보여요('지금 ChatGPT 기준이에요').
  const plan = profile.ais.find((e) => e.ai === ai);
  const name =
    ai === 'none'
      ? t.basisNoneAi
      : plan && plan.ai !== 'none' && plan.plan === 'unknown'
        ? aiName(ai)
        : displayUnverified(aiWithPlan(profile, providers, ai)).text;
  return { id: ai, text: practiceBasisText(name), action: t.basisChange };
}

export function PracticeBasis({ line }: { line: PracticeBasisLine }): ReactElement {
  const textId = `pr-basis-${line.id}`;
  return h(
    'p',
    { className: 'pr-basis', 'data-practice-basis': line.id },
    h('span', { id: textId }, line.text),
    h('span', { className: 'pr-basis-dot', 'aria-hidden': 'true' }, '·'),
    h(AiSheetButton, { entry: 'practice', describedBy: textId }, line.action),
  );
}
