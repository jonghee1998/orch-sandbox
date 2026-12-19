// 레슨 화면 계산(번호·진도·목차·태그·내 AI 알약 이름·쿼리 유지). 순수 TypeScript(JSX·파일 읽기 없음).
// 쿼리 해석·수준별 내용·실습 판정은 lib/lesson-view.ts가 맡아요.

import type { AiId, Load, Plan } from './curriculum.ts';
import type { Profile, Providers } from './providers.ts';
import { UI_TEXT } from './ui-text.ts';
import { displayUnverified } from './unverified.ts';

/** '1-10' → [1, 10]. 형식이 틀리면 null */
export function lessonKey(id: string): [number, number] | null {
  const m = /^(\d+)-(\d+)$/.exec(id);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** 레슨 id를 모듈·순번 숫자 순서로 정렬(형식이 틀린 id는 빠져요) */
export function sortLessonIds(ids: readonly string[]): string[] {
  return ids
    .filter((id) => lessonKey(id) !== null)
    .sort((a, b) => {
      const [am, an] = lessonKey(a)!;
      const [bm, bn] = lessonKey(b)!;
      return am - bm || an - bn;
    });
}

/** 화면에 보이는 레슨 번호. '1-3' → '1.3' */
export function lessonNumber(id: string): string {
  return id.replace('-', '.');
}

export type ChapterPosition = {
  /** 이 장의 레슨 id(순서대로) */
  ids: string[];
  /** 지금 레슨의 0부터 센 자리. 없으면 -1 */
  index: number;
  total: number;
};

/** 장 진도 막대용: 같은 모듈 레슨 목록과 지금 자리 */
export function chapterPosition(allIds: readonly string[], id: string): ChapterPosition {
  const k = lessonKey(id);
  const ids = k ? sortLessonIds(allIds).filter((x) => lessonKey(x)![0] === k[0]) : [];
  return { ids, index: ids.indexOf(id), total: ids.length };
}

/** 진도 막대의 스크린 리더 문구. 예: '4개 중 3번째' */
export function positionLabel(index: number, total: number): string {
  return `${total}개 중 ${index + 1}번째`;
}

export type PracticeTag = { text: string; tone: 'ok' | 'plain' };

/** 실습 머리 태그: 요금제 조건 + 사용량 */
export function practiceTags(minPlan: Plan, load: Load): PracticeTag[] {
  const t = UI_TEXT.lesson.practiceTags;
  return [
    minPlan === 'free' ? { text: t.free, tone: 'ok' } : { text: t.paid, tone: 'plain' },
    { text: t.load[load], tone: 'plain' },
  ];
}

/** 요금제 id → 화면 이름(목록에 없으면 id 그대로). 'TODO(확인 필요)' 표시는 지워요. */
export function planLabel(providers: Providers, ai: AiId, plan: string): string {
  const raw = providers.find((p) => p.ai === ai)?.plans.find((pl) => pl.id === plan)?.label ?? plan;
  return displayUnverified(raw).text;
}

/** 이 AI의 고른 요금제 이름이 확인 안 됐는지(안 써봄·고르지 않은 AI는 false) */
export function aiPlanUnverified(profile: Profile, providers: Providers, ai: AiId): boolean {
  const e = profile.ais.find((x) => x.ai === ai);
  if (!e || e.ai === 'none') return false;
  const raw = providers.find((p) => p.ai === e.ai)?.plans.find((pl) => pl.id === e.plan)?.label ?? '';
  return displayUnverified(raw).unverified;
}

/** AI 이름(설문 선택지와 같은 이름) */
export function aiName(ai: AiId): string {
  return UI_TEXT.survey.ais[ai];
}

/** 실습 블록 머리에 쓰는 'AI 이름 + 요금제' (안 써봄은 이름만) */
export function aiWithPlan(profile: Profile, providers: Providers, ai: AiId): string {
  const e = profile.ais.find((x) => x.ai === ai);
  if (!e || e.ai === 'none') return aiName(ai);
  return `${aiName(ai)} ${planLabel(providers, e.ai, e.plan)}`;
}

/**
 * 상단 '내 AI' 알약 글자. short는 알약에(AI 하나면 이름+요금제, 여럿이면 이름만 ' · '로),
 * full은 스크린 리더·툴팁에(모두 이름+요금제). profile이 null이면 null(미선택).
 */
export function aiPillLabel(profile: Profile | null, providers: Providers): { short: string; full: string } | null {
  if (!profile || profile.ais.length === 0) return null;
  const names = profile.ais.map((e) => aiWithPlan(profile, providers, e.ai)).join(', ');
  const short = profile.ais.length === 1 ? names : profile.ais.map((e) => aiName(e.ai)).join(' · ');
  const pending = profile.ais.some((e) => aiPlanUnverified(profile, providers, e.ai));
  const full = pending ? `${names} ${UI_TEXT.lesson.planPending}` : names;
  return { short, full };
}

/** 레슨 사이를 옮길 때 지금 주소의 level·ai만 그대로 붙여요(다른 쿼리는 버려요). */
export function withQuery(href: string, search: string | URLSearchParams | null | undefined): string {
  const from = new URLSearchParams(search ?? undefined);
  const keep = new URLSearchParams();
  for (const k of ['level', 'ai']) {
    const v = from.get(k);
    if (v) keep.set(k, v);
  }
  const q = keep.toString();
  return q ? `${href}?${q}` : href;
}

/** 확인 문제 보기 앞 글자. 0 → 'A' */
export function choiceLetter(i: number): string {
  return String.fromCharCode(65 + i);
}
