// AI별 요금제 목록·내 AI 구성(Profile) 검사·실습 가능 판정. 순수 TypeScript(파일 읽기 없음).
// 요금제 목록은 content/providers.json을 호출하는 쪽이 읽어 인자로 넘긴다.
// 형식·화면 판정 규칙: docs/LESSON_FORMAT.md 'providers.json'·'Profile' 절

import { AI_IDS, type AiId, type Practice, type RealAiId } from './curriculum.ts';

/** desc: 초보용 한 줄 설명(해요체, 가격 숫자 없음). 확실하지 않으면 'TODO(확인 필요)'를 붙여요. */
export type ProviderPlan = { id: string; label: string; paid: boolean; desc: string };
export type Provider = { ai: AiId; plans: ProviderPlan[] };
export type Providers = Provider[];

export type ProfileEntry = { ai: RealAiId; plan: string } | { ai: 'none' };
export type Profile = { ais: ProfileEntry[] };

const REAL_AI_IDS: readonly RealAiId[] = ['chatgpt', 'claude', 'gemini'];
/** 실제 AI마다 꼭 있어야 하고 paid:false여야 하는 요금제 */
const REQUIRED_FREE_PLANS = ['free', 'unknown'] as const;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isFilled = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const oneOf = <T extends string>(list: readonly T[], x: unknown): x is T =>
  typeof x === 'string' && (list as readonly string[]).includes(x);
const show = (x: unknown): string => {
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return String(x);
  }
};

// ---------- providers.json ----------
export function validateProviders(x: unknown): string[] {
  if (!Array.isArray(x)) return ['요금제 목록은 배열이어야 합니다'];
  const errs: string[] = [];
  const count = new Map<string, number>();
  x.forEach((p, i) => {
    const at = `providers[${i}]`;
    if (!isObj(p)) return void errs.push(`${at}: 객체가 아닙니다`);
    if (!oneOf(AI_IDS, p.ai)) return void errs.push(`${at}: 모르는 ai ${show(p.ai)}`);
    const ai = p.ai;
    count.set(ai, (count.get(ai) ?? 0) + 1);
    if (!Array.isArray(p.plans)) return void errs.push(`${at}(${ai}): plans는 배열이어야 합니다`);
    if (ai === 'none') {
      if (p.plans.length > 0) errs.push(`${at}(none): '안 써봄'은 요금제를 묻지 않으므로 plans가 비어 있어야 합니다`);
      return;
    }
    const ids = new Set<string>();
    p.plans.forEach((pl, j) => {
      const pp = `${at}(${ai}).plans[${j}]`;
      if (!isObj(pl)) return void errs.push(`${pp}: 객체가 아닙니다`);
      if (!isFilled(pl.id)) errs.push(`${pp}.id가 비어 있습니다`);
      else {
        if (ids.has(pl.id)) errs.push(`${pp}: plan id '${pl.id}' 중복`);
        ids.add(pl.id);
      }
      if (!isFilled(pl.label)) errs.push(`${pp}.label이 비어 있습니다`);
      if (!isFilled(pl.desc)) errs.push(`${pp}.desc(한 줄 설명)가 비어 있습니다`);
      if (typeof pl.paid !== 'boolean') errs.push(`${pp}.paid는 true/false여야 합니다(지금 ${show(pl.paid)})`);
      else if (oneOf(REQUIRED_FREE_PLANS, pl.id) && pl.paid !== false)
        errs.push(`${pp}: '${pl.id}'는 paid:false여야 합니다`);
    });
    for (const need of REQUIRED_FREE_PLANS)
      if (!ids.has(need)) errs.push(`${at}(${ai}): '${need}' 요금제가 없습니다`);
  });
  for (const ai of AI_IDS) {
    const n = count.get(ai) ?? 0;
    if (n !== 1) errs.push(`AI '${ai}'는 정확히 한 번 있어야 합니다(지금 ${n}번)`);
  }
  return errs;
}

// ---------- Profile ----------
export function validateProfile(x: unknown, providers: unknown): string[] {
  const errs: string[] = [];
  const providersOk = validateProviders(providers).length === 0;
  if (!providersOk) errs.push('요금제 목록(providers)이 올바르지 않습니다');
  if (!isObj(x)) return [...errs, '구성은 객체여야 합니다'];
  const ais: unknown = x.ais;
  if (!Array.isArray(ais)) return [...errs, 'ais는 배열이어야 합니다'];
  if (ais.length === 0) errs.push('AI를 하나 이상 골라야 합니다');
  const seen = new Set<string>();
  ais.forEach((e, i) => {
    const at = `ais[${i}]`;
    if (!isObj(e)) return void errs.push(`${at}: 객체가 아닙니다`);
    if (!oneOf(AI_IDS, e.ai)) return void errs.push(`${at}: 모르는 ai ${show(e.ai)}`);
    const ai = e.ai;
    if (seen.has(ai)) errs.push(`${at}: ai '${ai}' 중복`);
    seen.add(ai);
    if (ai === 'none') {
      if (ais.length !== 1) errs.push(`${at}: 'none'(안 써봄)은 다른 AI와 함께 고를 수 없습니다`);
      if ('plan' in e) errs.push(`${at}: 'none'(안 써봄)에는 plan이 없어야 합니다`);
      return;
    }
    if (!isFilled(e.plan)) return void errs.push(`${at}(${ai}): plan이 필요합니다`);
    if (!providersOk) return;
    const plans = (providers as Providers).find((p) => p.ai === ai)?.plans ?? [];
    if (!plans.some((pl) => pl.id === e.plan)) errs.push(`${at}(${ai}): 요금제 목록에 없는 plan '${e.plan}'`);
  });
  return errs;
}

// ---------- 실습 판정 ----------
/** 실습 안내 블록을 보여 줄 AI 목록. profile에 적힌 순서 그대로. 잘못된 입력이면 빈 배열. */
export function practiceAis(profile: unknown, providers: unknown): AiId[] {
  if (validateProfile(profile, providers).length > 0) return [];
  return (profile as Profile).ais.map((e) => e.ai);
}

/** 이 실습 본문을 내 구성(profile)의 이 AI로 그대로 할 수 있나. 무료/유료 두 단계만 본다. */
export function canDo(profile: unknown, practice: Practice, ai: AiId, providers: unknown): boolean {
  if (validateProfile(profile, providers).length > 0) return false;
  const entry = (profile as Profile).ais.find((e) => e.ai === ai);
  if (!entry) return false;
  const pr: unknown = practice;
  const minPlan = isObj(pr) ? pr.minPlan : undefined;
  const byAi = isObj(pr) && isObj(pr.byAi) ? (pr.byAi as Partial<Record<AiId, unknown>>) : {};
  const blockPaidOnly = (id: AiId) => {
    const b = byAi[id];
    return isObj(b) && b.paidOnly === true;
  };

  if (entry.ai === 'none') {
    // '안 써봄': 가입 안내가 가리키는 AI(via)의 무료 요금제로 그대로 되는가
    const none = byAi.none;
    const via = isObj(none) ? none.via : undefined;
    // 새 형식(공통 steps가 있는 실습)은 none.via를 생략할 수 있어요: 그때는 어느 AI 블록도 paidOnly가 아닌 무료 실습이면 돼요.
    if (via === undefined && isObj(pr) && Array.isArray(pr.steps))
      return minPlan === 'free' && AI_IDS.every((id) => !blockPaidOnly(id));
    return (
      minPlan === 'free' &&
      !blockPaidOnly('none') &&
      oneOf(REAL_AI_IDS, via) &&
      !blockPaidOnly(via)
    );
  }

  const plan = (providers as Providers)
    .find((p) => p.ai === entry.ai)
    ?.plans.find((pl) => pl.id === entry.plan);
  if (!plan) return false;
  if (plan.paid) return true;
  return !(minPlan === 'paid' || blockPaidOnly(entry.ai));
}
