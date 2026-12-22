// 내 수준·내 AI 구성의 적용 순서와 '내 AI' 시트 편집 상태. 순수 TypeScript(JSX·파일 읽기·브라우저 API 없음).
// 적용 순서(필드별): 주소의 유효한 ?level·?ai(공유 링크) > 저장값(브라우저 'ait:profile' 또는 계정) > 기본값.
// 무효한 쿼리는 없는 것처럼 무시해요. 헤더(알약)와 레슨 본문은 이 결과 하나를 같이 읽어요(components/useLearnerSettings).

import { AI_IDS, LEVELS, type AiId, type Level, type RealAiId } from './curriculum.ts';
import type { LearnerProfile } from './learner-validate.ts';
import { DEFAULT_LEVEL, parseAiQuery } from './lesson-view.ts';
import { validateProfile, type Profile, type ProfileEntry, type Providers } from './providers.ts';

export type SettingSource = 'query' | 'saved' | 'default';

export type ResolvedSettings = {
  level: Level;
  /** null이면 AI 미선택(기본값) */
  profile: Profile | null;
  from: { level: SettingSource; ai: SettingSource };
};

export type SettingsQuery = { level?: string | null; ai?: string | null };

const isLevel = (x: unknown): x is Level => typeof x === 'string' && (LEVELS as readonly string[]).includes(x);

/** 주소 쿼리(유효한 것만) > 저장값 > 기본값. 필드마다 따로 골라요. */
export function resolveLearnerSettings(
  query: SettingsQuery,
  saved: LearnerProfile | null,
  providers: unknown,
): ResolvedSettings {
  let level: Level = DEFAULT_LEVEL;
  let levelFrom: SettingSource = 'default';
  if (isLevel(query.level)) {
    level = query.level;
    levelFrom = 'query';
  } else if (saved && isLevel(saved.level)) {
    level = saved.level;
    levelFrom = 'saved';
  }

  let profile: Profile | null = null;
  let aiFrom: SettingSource = 'default';
  const fromQuery = parseAiQuery(query.ai, providers);
  if (fromQuery) {
    profile = fromQuery;
    aiFrom = 'query';
  } else if (saved && validateProfile({ ais: saved.ais }, providers).length === 0) {
    profile = { ais: saved.ais.map((e) => ({ ...e })) };
    aiFrom = 'saved';
  }
  return { level, profile, from: { level: levelFrom, ai: aiFrom } };
}

/** 주소에서 level·ai만 지운 검색 문자열('?…' 또는 ''). 다른 쿼리는 그대로 둬요. */
export function withoutSettingsQuery(search: string | URLSearchParams | null | undefined): string {
  const params = new URLSearchParams(search ?? undefined);
  params.delete('level');
  params.delete('ai');
  const q = params.toString();
  return q ? `?${q}` : '';
}

/** 주소에 level이나 ai 쿼리가 있나(값이 무효여도 있으면 true — 저장 뒤 지워요). */
export function hasSettingsQuery(search: string | URLSearchParams | null | undefined): boolean {
  const params = new URLSearchParams(search ?? undefined);
  return params.has('level') || params.has('ai');
}

// ---------- 시트 편집 상태 ----------

/** 시트에서 고치는 값. ais는 고른 순서, plans는 실제 AI마다 고른 요금제. */
export type SheetDraft = {
  level: Level;
  ais: AiId[];
  plans: Partial<Record<RealAiId, string>>;
};

/** 지금 적용 중인 값으로 시트를 채워요. */
export function draftFrom(settings: Pick<ResolvedSettings, 'level' | 'profile'>): SheetDraft {
  const ais: AiId[] = [];
  const plans: Partial<Record<RealAiId, string>> = {};
  for (const e of settings.profile?.ais ?? []) {
    ais.push(e.ai);
    if (e.ai !== 'none') plans[e.ai] = e.plan;
  }
  return { level: settings.level, ais, plans };
}

/** AI를 더해요. '안 써봄'은 단독이라 더하면 다른 AI가 빠지고, 다른 AI를 더하면 '안 써봄'이 빠져요. 고른 순서는 지켜요. */
export function addDraftAi(d: SheetDraft, ai: AiId): SheetDraft {
  if (d.ais.includes(ai)) return d;
  const ais = ai === 'none' ? ['none' as AiId] : [...d.ais.filter((x) => x !== 'none'), ai];
  return { ...d, ais };
}

/** AI를 빼요(골라 둔 요금제도 같이 잊어요). */
export function removeDraftAi(d: SheetDraft, ai: AiId): SheetDraft {
  const plans = { ...d.plans };
  if (ai !== 'none') delete plans[ai];
  return { ...d, ais: d.ais.filter((x) => x !== ai), plans };
}

export function setDraftPlan(d: SheetDraft, ai: RealAiId, plan: string): SheetDraft {
  return { ...d, plans: { ...d.plans, [ai]: plan } };
}

export function setDraftLevel(d: SheetDraft, level: Level): SheetDraft {
  return { ...d, level };
}

/** 아직 더하지 않은 AI(AI_IDS 순서). */
export function addableAis(d: SheetDraft): AiId[] {
  return AI_IDS.filter((a) => !d.ais.includes(a));
}

export type DraftProblem = 'no-ai' | 'no-plan';

/** 저장할 수 있으면 프로필, 아니면 무엇이 빠졌는지. */
export function draftToProfile(
  d: SheetDraft,
  providers: Providers,
  at: string = new Date().toISOString(),
): { ok: true; profile: LearnerProfile } | { ok: false; problem: DraftProblem } {
  if (d.ais.length === 0) return { ok: false, problem: 'no-ai' };
  const entries: ProfileEntry[] = [];
  for (const ai of d.ais) {
    if (ai === 'none') entries.push({ ai: 'none' });
    else {
      const plan = d.plans[ai];
      if (!plan) return { ok: false, problem: 'no-plan' };
      entries.push({ ai, plan });
    }
  }
  if (validateProfile({ ais: entries }, providers).length > 0) return { ok: false, problem: 'no-plan' };
  return { ok: true, profile: { level: d.level, ais: entries, updatedAt: at } };
}

// ---------- 포커스 가두기 ----------

/**
 * 시트 안에서 Tab을 눌렀을 때 옮겨 갈 칸의 번호. 끝에서 앞으로·처음에서 뒤로 돌려요.
 * 포커스가 시트 밖(-1)이면 Tab은 처음, Shift+Tab은 끝. 옮길 필요가 없으면(브라우저 기본 이동) null.
 */
export function trapFocusIndex(count: number, current: number, shift: boolean): number | null {
  if (count <= 0) return null;
  if (current < 0) return shift ? count - 1 : 0;
  if (shift && current === 0) return count - 1;
  if (!shift && current === count - 1) return 0;
  return null;
}
