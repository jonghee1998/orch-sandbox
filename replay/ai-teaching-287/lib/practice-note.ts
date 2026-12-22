// 실습 블록 맨 아래 '확인 중' 안내를 붙일지, 왜 붙이는지 판단하는 순수 함수.
import type { PracticeItem } from './lesson-view.ts';
import { displayUnverified } from './unverified.ts';

export type NoteReason = 'content' | 'plan';

/** 블록 안 문자열(단계·프롬프트·무료 대안)에 TODO가 있으면 'content', 제목 요금제가 확인 안 됐으면 'plan' */
export function practiceNoteReasons(item: Pick<PracticeItem, 'block' | 'freeAlt'>, titleUnverified: boolean): NoteReason[] {
  const strings = [...item.block.steps, item.block.prompt ?? '', item.block.note ?? '', item.freeAlt ?? ''];
  const reasons: NoteReason[] = [];
  if (strings.some((s) => displayUnverified(s).unverified)) reasons.push('content');
  if (titleUnverified) reasons.push('plan');
  return reasons;
}

/** 새 형식 실습의 공통 단계·프롬프트(모든 AI에 한 번만 그림)에 TODO가 있는가 — 있으면 공통 칸에 안내를 한 번 붙여요. */
export function sharedPracticeUnverified(steps: readonly string[], prompt?: string): boolean {
  return [...steps, prompt ?? ''].some((s) => displayUnverified(s).unverified);
}

export function practiceNeedsNote(item: Pick<PracticeItem, 'block' | 'freeAlt'>, titleUnverified: boolean): boolean {
  return practiceNoteReasons(item, titleUnverified).length > 0;
}
