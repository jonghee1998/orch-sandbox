'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { AiSheetButton } from '../../../components/AiSheetButton';
import { CopyBlock } from '../../../components/CopyBlock';
import { PracticeBasis, practiceBasisLine } from '../../../components/PracticeBasis';
import type { Practice, RealAiId } from '../../../lib/curriculum';
import { practiceChoice } from '../../../lib/lesson-view';
import { STORAGE_KEYS, browserStorage } from '../../../lib/learner-store';
import type { Profile, Providers } from '../../../lib/providers';
import { UI_TEXT } from '../../../lib/ui-text';
import { PracticeSectionView } from './PracticeSectionView';

// 실습 칸(클라이언트). 순서·표시 횟수는 PracticeSectionView(npm test가 렌더해 확인)가 정하고,
// 여기서는 AI 고르기 탭에서 고른 AI를 이 브라우저('ait:practice-ai')에 기억해요.
// 처음(기억한 값이 없거나 지금 고른 AI 목록에 없으면)은 사용자가 처음 고른 AI를 열어요.
// 기억한 값은 그린 뒤(useEffect)에 읽어요 — 정적 HTML·첫 렌더와 어긋나지 않게요.

function readPicked(): string | null {
  try {
    return browserStorage()?.getItem(STORAGE_KEYS.practiceAi) ?? null;
  } catch {
    return null;
  }
}

function savePicked(ai: RealAiId): void {
  try {
    browserStorage()?.setItem(STORAGE_KEYS.practiceAi, ai);
  } catch {
    /* 저장이 막혀도 이번 화면에서는 바뀌어요 */
  }
}

export function PracticeSection({
  practice,
  profile,
  providers,
  title,
  extra,
}: {
  practice: Practice;
  profile: Profile | null;
  providers: Providers;
  /** 칸 제목(없으면 기본 '내 AI로 실습') */
  title?: string;
  /** 공통 단계 뒤에 둘 칸(형식 3 따라 하기) */
  extra?: ReactNode;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(readPicked()), []);
  // 탭이 없을 때 실습 칸 위에 한 줄을 둬요: 고른 AI가 하나면 '지금 ○○ 기준이에요 · 바꾸기', 미선택이면 '아직 쓰는 AI를 안 골랐어요 · 고르기'.
  // 고른 AI가 둘 이상이면 PracticeSectionView가 탭을 그리고 이 한 줄은 쓰지 않아요.
  const choice = practiceChoice(practice, profile, providers, picked);
  const basis = (
    <PracticeBasis line={profile && !choice.noAi ? practiceBasisLine(profile, providers, choice.item.ai) : practiceBasisLine(null, providers, null)} />
  );
  return (
    <PracticeSectionView
      practice={practice}
      profile={profile}
      providers={providers}
      title={title}
      extra={extra}
      picked={picked}
      onPick={(ai) => {
        setPicked(ai);
        savePicked(ai);
      }}
      copy={(text, label, kind) => <CopyBlock text={text} label={label} kind={kind} />}
      basis={basis}
      noAiLink={
        <AiSheetButton className="textlink" entry="practice">
          {UI_TEXT.lesson.noAiLink}
        </AiSheetButton>
      }
    />
  );
}
