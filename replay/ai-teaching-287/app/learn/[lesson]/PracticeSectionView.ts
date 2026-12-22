// 레슨 '실습' 칸의 그림(훅 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 순서·표시 횟수를 확인해요.
// 복사 상자(CopyBlock, 클라이언트)와 'AI 고르러 가기' 링크(next/link)는 LessonBody.tsx가 넘기고,
// 탭에서 고른 AI(picked)와 고르기 함수(onPick)는 PracticeSection.tsx(클라이언트, 브라우저에 기억)가 넘겨요.
//
// 실습은 AI 하나만 그려요(practiceChoice). 같은 실습을 AI마다 늘어놓지 않아요.
// - 고른 실제 AI가 하나: 그 AI 블록만
// - 둘 이상: 실습 칸 맨 위에 AI 고르기 탭(.seg 라디오) → 고른 AI 블록 하나
// - 미선택·'안 써봄': 'AI 고르기' 안내(미선택일 때만) → '안 써봄' 블록(via 무료 가입 경로) 하나
//   탭이 없을 때만 basis 칸(지금 어느 AI 기준인지 알려 주는 한 줄)을 그려요 — 탭이 있으면 탭이 그 역할을 해요.
//
// 그리는 순서
// - 옛 형식: 태그 → (탭) → 실습 소개 → 예시 자료 → 고른 AI 블록(단계·프롬프트) → 확인할 것
// - 새 형식(format 2): 태그 → (탭) → 실습 소개 → 예시 자료 → 고른 AI 준비 블록(가입·기능 고르기 등 차이) → 공통 단계 → 공통 프롬프트 → 확인할 것
//   형식 3 따라 하기(extra)는 공통 프롬프트 뒤·확인할 것 앞이에요.
//   AI별 준비가 먼저 와야 위에서 아래로 따라 할 때 계정을 만들기 전에 프롬프트부터 보내지 않아요. 공통 단계·프롬프트는 한 번만 그려요.

import { createElement as h, Fragment, type ReactNode } from 'react';
import { isPracticeV2, type Practice } from '../../../lib/curriculum.ts';
import { aiName, aiPlanUnverified, aiWithPlan, practiceTags } from '../../../lib/lesson-page.ts';
import { practiceChoice, type PracticeItem } from '../../../lib/lesson-view.ts';
import type { RealAiId } from '../../../lib/curriculum.ts';
import type { Profile, Providers } from '../../../lib/providers.ts';
import { practiceNoteReasons, sharedPracticeUnverified } from '../../../lib/practice-note.ts';
import { UI_TEXT } from '../../../lib/ui-text.ts';
import { displayUnverified } from '../../../lib/unverified.ts';

const t = UI_TEXT.lesson;
/** 그릴 때만 TODO 표시를 지워요(원본은 그대로). */
const u = (s: string) => displayUnverified(s).text;

export type RenderCopy = (text: string, label: string, kind?: 'prompt' | 'material') => ReactNode;

export type PracticeSectionViewProps = {
  practice: Practice;
  profile: Profile | null;
  providers: Providers;
  /** 복사 상자 그리기(화면은 CopyBlock) */
  copy: RenderCopy;
  /** AI를 안 골랐을 때 '고르러 가기' 링크(화면은 next/link) */
  noAiLink: ReactNode;
  /** 탭에서 고른 AI(브라우저에 기억한 값). 고른 AI 목록에 없으면 처음 고른 AI를 열어요. */
  picked?: string | null;
  /** 탭을 눌렀을 때(없으면 탭은 그려도 바뀌지 않아요 — 테스트·정적 HTML) */
  onPick?: (ai: RealAiId) => void;
  /** 탭이 없을 때 실습 칸 위에 둘 '지금 ○○ 기준' 한 줄 자리(없으면 그리지 않아요) */
  basis?: ReactNode;
  /** 칸 제목(기본 '내 AI로 실습', 형식 3은 '실습') */
  title?: string;
  /** 공통 단계 뒤·'확인할 것' 앞에 둘 칸(형식 3 따라 하기 walkthrough). 없으면 그리지 않아요. */
  extra?: ReactNode;
};

function stepList(steps: string[]): ReactNode {
  const shown = steps.map(u).filter((x) => x !== '');
  if (shown.length === 0) return null;
  return h('ol', { className: 'steps' }, ...shown.map((s, i) => h('li', { key: i }, s)));
}

function unverifiedNote(reason: string): ReactNode {
  return h('p', { className: 'pr-hint pr-unverified', 'data-unverified': reason }, t.unverifiedNote);
}

function AiPractice(item: PracticeItem, profile: Profile, providers: Providers, copy: RenderCopy): ReactNode {
  const { ai, block } = item;
  const title = u(aiWithPlan(profile, providers, ai));
  const reasons = practiceNoteReasons(item, aiPlanUnverified(profile, providers, ai));
  const freeAlt = !item.canDo && item.freeAlt ? u(item.freeAlt) : '';
  const prompt = block.prompt ? u(block.prompt) : '';
  const note = block.note ? u(block.note) : '';
  return h(
    'div',
    { className: 'pr-ai', key: ai },
    h('h3', null, title, ai === 'none' && block.via ? h('small', null, `${aiName(block.via)} ${t.via}`) : null),
    freeAlt ? h('div', { className: 'note alt' }, h('b', null, t.freeAltTitle), `${t.freeAltLead} ${freeAlt}`) : null,
    note ? h('p', null, note) : null,
    stepList(block.steps),
    prompt ? copy(prompt, `${title} ${t.promptLabel}`) : null,
    reasons.length > 0 ? unverifiedNote(reasons.join(' ')) : null,
  );
}

/** 실습 칸 맨 위 AI 고르기 탭(설문·설정과 같은 .seg 알약 라디오). 키보드 화살표로도 옮겨요. */
function PickTabs(tabs: RealAiId[], current: string, onPick?: (ai: RealAiId) => void): ReactNode {
  return h(
    'div',
    { className: 'seg pr-pick', role: 'radiogroup', 'aria-label': t.practicePick },
    ...tabs.map((ai) =>
      h(
        'label',
        { key: ai },
        h('input', {
          type: 'radio',
          name: 'practice-ai',
          value: ai,
          checked: ai === current,
          onChange: () => onPick?.(ai),
        }),
        h('span', null, aiName(ai)),
      ),
    ),
  );
}

/** 새 형식 실습의 공통 단계·프롬프트(모든 AI에 한 번만). AI별 준비 블록 뒤에 와요. */
function CommonSteps(steps: string[], prompt: string | undefined, copy: RenderCopy): ReactNode {
  // 표시를 지우기 전에 원본에서 TODO를 확인해요(AI별 블록 안내는 공통 문자열을 보지 않아요).
  const unverified = sharedPracticeUnverified(steps, prompt);
  const text = prompt ? u(prompt) : '';
  return h(
    'div',
    { className: 'pr-common' },
    stepList(steps),
    text ? copy(text, t.promptLabel) : null,
    unverified ? unverifiedNote('content') : null,
  );
}

export function PracticeSectionView({ practice, profile, providers, copy, noAiLink, picked, onPick, basis, title = t.practice, extra }: PracticeSectionViewProps): ReactNode {
  // 실습 블록 선택은 practiceChoice(→ practiceView: practiceAis 순서 · canDo 판정)만 거쳐요.
  const choice = practiceChoice(practice, profile, providers, picked);
  const selfCheck = practice.selfCheck && practice.selfCheck.length > 0 ? practice.selfCheck : null;
  return h(
    'section',
    { className: 'practice', 'aria-labelledby': 'practice-title' },
    h('div', { className: 'sec' }, h('h2', { id: 'practice-title' }, title)),
    h(
      'div',
      { className: 'tags' },
      ...practiceTags(practice.minPlan, practice.load).map((tag) => h('span', { key: tag.text, className: tag.tone }, tag.text)),
    ),
    choice.tabs.length > 0 ? PickTabs(choice.tabs, choice.item.ai, onPick) : (basis ?? null),
    // basis 한 줄('아직 쓰는 AI를 안 골랐어요 · 고르기')이 있으면 제목·링크를 겹쳐 그리지 않아요.
    choice.noAi ? h('div', { className: 'pr-empty' }, basis ? null : h('b', null, t.noAiTitle), h('p', null, t.noAiBody), basis ? null : noAiLink) : null,
    practice.common ? h('p', null, u(practice.common)) : null,
    practice.material
      ? h(
          'div',
          { className: 'pr-material' },
          h('h3', null, t.material),
          h('p', { className: 'pr-hint' }, t.materialNote),
          copy(u(practice.material), t.material, 'material'),
        )
      : null,
    AiPractice(choice.item, choice.profile, providers, copy),
    isPracticeV2(practice) ? CommonSteps(practice.steps, practice.prompt, copy) : null,
    extra ?? null,
    h(
      'div',
      { className: 'pr-check' },
      h('h3', null, t.check),
      h('p', null, u(practice.check)),
      selfCheck
        ? h(Fragment, null, h('h3', null, t.selfCheck), h('ul', null, ...selfCheck.map((s, i) => h('li', { key: i }, u(s)))))
        : null,
    ),
  );
}
