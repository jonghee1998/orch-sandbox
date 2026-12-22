// 첫 설문(수준·AI·요금제) 상태 계산과 완료 주소. 순수 TypeScript(JSX·파일 읽기 없음).
// 선택지는 lib/lesson-view.ts의 LEVEL_OPTIONS·UNSURE_LEVEL·AI_OPTIONS, 요금제는 content/providers.json.

import { AI_IDS, type AiId, type Level, type RealAiId } from './curriculum.ts';
import { formatAiQuery } from './lesson-view.ts';
import { displayUnverified } from './unverified.ts';
import { safeNext } from './safe-next.ts';
import { validateProfile, type Profile, type ProfileEntry, type ProviderPlan, type Providers } from './providers.ts';

/** 설문을 마치면 처음 여는 레슨 */
export const FIRST_LESSON_ID = '1-1';

/**
 * AI 선택을 켜고 끄기. '안 써봄'(none)은 단독이라 고르면 다른 AI가 모두 빠지고,
 * 다른 AI를 고르면 '안 써봄'이 빠져요. 결과 순서는 AI_IDS 순서.
 */
export function toggleAi(selected: readonly AiId[], ai: AiId): AiId[] {
  if (selected.includes(ai)) return selected.filter((x) => x !== ai);
  const next = ai === 'none' ? ['none' as AiId] : [...selected.filter((x) => x !== 'none'), ai];
  return AI_IDS.filter((x) => next.includes(x));
}

/** AI 하나의 요금제 목록(안 써봄·모르는 AI는 빈 목록) */
export function plansFor(providers: Providers, ai: AiId): ProviderPlan[] {
  return providers.find((p) => p.ai === ai)?.plans ?? [];
}

/**
 * 화면에 보이는 요금제 이름. 공백을 정리하고 데이터의 'TODO(확인 필요)' 표시는 지워요.
 * 표시가 있었으면 unverified가 true라서 화면이 '확인 중' 안내를 대신 보여 줘요.
 * 요금제 id·선택값은 이 함수와 상관없이 그대로예요.
 */
export function planDisplayLabel(label: string): { text: string; unverified: boolean } {
  const { text, unverified } = displayUnverified(label.replace(/\s+/g, ' ').trim());
  return { text: text.replace(/\s+/g, ' ').trim(), unverified };
}

/** 이 AI의 요금제 중 이름이 확인 안 된 것이 있는지 */
export function aiHasUnverifiedPlan(providers: Providers, ai: AiId): boolean {
  return plansFor(providers, ai).some((pl) => planDisplayLabel(pl.label).unverified);
}

/**
 * 지금 고른 요금제의 한 줄 설명(providers.json의 desc). 아직 안 골랐거나 목록에 없으면 null.
 * desc의 'TODO(확인 필요)' 표시는 지우고, 있었으면 unverified가 true예요(화면이 '확인 중' 안내를 붙여요).
 */
export function planDescription(
  providers: Providers,
  ai: AiId,
  planId: string | undefined,
): { text: string; unverified: boolean } | null {
  if (!planId) return null;
  const plan = plansFor(providers, ai).find((pl) => pl.id === planId);
  if (!plan || typeof plan.desc !== 'string') return null;
  return planDisplayLabel(plan.desc);
}

/**
 * 고른 AI와 요금제로 Profile을 만들어요. AI가 없거나, 요금제를 안 고른 AI가 있거나,
 * validateProfile을 통과하지 못하면 null.
 */
export function surveyProfile(
  ais: readonly AiId[],
  plans: Partial<Record<RealAiId, string>>,
  providers: unknown,
): Profile | null {
  if (ais.length === 0) return null;
  const entries: ProfileEntry[] = [];
  for (const ai of ais) {
    if (ai === 'none') entries.push({ ai: 'none' });
    else {
      const plan = plans[ai];
      if (!plan) return null;
      entries.push({ ai, plan });
    }
  }
  const profile: Profile = { ais: entries };
  return validateProfile(profile, providers).length === 0 ? profile : null;
}

/** 설문 완료 주소: /learn/1-1?level=…&ai=… (ai 값은 formatAiQuery 결과) */
export function surveyHref(level: Level, profile: Profile, lessonId: string = FIRST_LESSON_ID): string {
  const q = new URLSearchParams({ level, ai: formatAiQuery(profile) });
  return `/learn/${lessonId}?${q.toString()}`;
}

/**
 * 설문을 마친 뒤 갈 주소. next(원래 가려던 곳)가 없거나 '/'·/start·위험한 값이면 surveyHref 그대로.
 * /learn/…이면 그 주소의 level·ai 쿼리를 설문 값으로 덮어써요(레슨이 쿼리로 수준·AI를 골라요).
 * 그 밖의 경로는 그대로 돌려줘요(설정은 이미 저장돼 있어요).
 */
export function surveyDoneHref(level: Level, profile: Profile, next: unknown): string {
  const safe = safeNext(next);
  if (safe === '/' || safe.startsWith('/start')) return surveyHref(level, profile);
  if (!safe.startsWith('/learn/')) return safe;
  const url = new URL(safe, 'https://survey.invalid');
  url.searchParams.set('level', level);
  url.searchParams.set('ai', formatAiQuery(profile));
  return url.pathname + url.search + url.hash;
}
