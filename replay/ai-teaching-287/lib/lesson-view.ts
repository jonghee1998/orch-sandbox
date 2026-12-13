// 레슨 화면에서 쓰는 쿼리 해석·보기 계산. 순수 TypeScript(JSX·파일 읽기 없음).
// ?level=beginner0|beginner|intermediate|advanced, ?ai=chatgpt:free,claude:pro 또는 ai=none
// 실습 판정 규칙: docs/LESSON_FORMAT.md '화면 판정 규칙'

import {
  AI_IDS,
  blockTexts,
  isPracticeV2,
  LEVELS,
  type AiBlock,
  type AiId,
  type LessonClassic,
  type LessonSection,
  type LessonV3,
  type Level,
  type Practice,
  type QuizItem,
  type RealAiId,
} from './curriculum.ts';
import { canDo, practiceAis, validateProfile, type Profile, type ProfileEntry } from './providers.ts';
import { UI_TEXT } from './ui-text.ts';

export const DEFAULT_LEVEL: Level = 'beginner0';

// ---------- 쿼리 ----------
/** LEVELS 값이면 그대로, 없거나 모르는 값이면 'beginner0' */
export function parseLevel(x: unknown): Level {
  return typeof x === 'string' && (LEVELS as readonly string[]).includes(x) ? (x as Level) : DEFAULT_LEVEL;
}

/** 'chatgpt:free,claude:pro'·'none'을 Profile로. 형식이 틀리거나 validateProfile 오류가 있으면 null */
export function parseAiQuery(s: unknown, providers: unknown): Profile | null {
  if (typeof s !== 'string' || s.trim() === '') return null;
  const ais: unknown[] = [];
  for (const part of s.split(',')) {
    const bits = part.trim().split(':');
    if (bits.length === 1) ais.push({ ai: bits[0] });
    else if (bits.length === 2) ais.push({ ai: bits[0], plan: bits[1] });
    else return null;
  }
  const profile = { ais };
  return validateProfile(profile, providers).length === 0 ? (profile as Profile) : null;
}

/** Profile을 쿼리 문자열로(parseAiQuery의 반대) */
export function formatAiQuery(profile: Profile): string {
  return profile.ais.map((e: ProfileEntry) => (e.ai === 'none' ? 'none' : `${e.ai}:${e.plan}`)).join(',');
}

// ---------- 레슨 보기 ----------
export type LevelView = {
  /** 시안의 '핵심 한 문장' 자리(explain[0]) */
  lede: string;
  /** explain의 나머지 문단 */
  body: string[];
  misconception: string;
  quiz: QuizItem[];
  practice: Practice;
};

/** 옛 형식·새 형식(format 2) 레슨의 수준별 보기. 형식 3은 v3Sections를 써요. */
export function levelView(lesson: LessonClassic, level: Level): LevelView {
  const c = lesson.byLevel[level];
  return {
    lede: c.explain[0] ?? '',
    body: c.explain.slice(1),
    misconception: c.misconception,
    quiz: c.quiz,
    practice: c.practice,
  };
}

/** 형식 3에서 용어 풀이 한 줄을 보여 주는 수준(왕초보만) */
export const V3_TERM_LEVELS: readonly Level[] = ['beginner0'];

/** 형식 3 화면에 그릴 소제목 하나. index는 lesson.sections 안 원래 자리(도식 자리를 찾을 때 써요). */
export type V3SectionView = { index: number; section: LessonSection };

/**
 * 형식 3 레슨에서 이 수준에 보일 소제목들(순서 유지).
 * levels가 없으면 모든 수준, 있으면 그 수준만. 용어 풀이(terms)는 왕초보에게만 남기고 다른 수준에서는 지워요.
 */
export function v3Sections(lesson: LessonV3, level: Level): V3SectionView[] {
  const showTerms = V3_TERM_LEVELS.includes(level);
  const out: V3SectionView[] = [];
  lesson.sections.forEach((section, index) => {
    if (section.levels && !section.levels.includes(level)) return;
    if (showTerms || !section.terms) return void out.push({ index, section });
    const { terms: _hidden, ...rest } = section;
    out.push({ index, section: rest });
  });
  return out;
}

// ---------- 형식 3 메타 줄·글자 강조 ----------
/** 읽는 시간 계산: 분당 글자 수(공백 제외)와 최소 분 */
export const READ_CHARS_PER_MIN = 500;
export const READ_MIN_MINUTES = 2;

/** 굵게 표시(**글**)를 지운 글자 */
export const stripEmphasis = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1');

/** 형식 3 본문 글자(읽는 시간 계산용): 도입 문단·부탁 비교·덧붙임·소제목(모든 수준)·용어 풀이·자주 하는 실수. 실습·체크는 빼요. */
export function v3BodyTexts(lesson: LessonV3): string[] {
  return [
    ...lesson.why,
    ...(lesson.lead_compare?.rows ?? []).flatMap((r) => [r.label, r.note, r.text]),
    ...(lesson.aside ? [lesson.aside] : []),
    ...lesson.sections.flatMap((s) => [s.title, ...s.paragraphs.flatMap(blockTexts), ...(s.terms ?? []).flatMap((t) => [t.word, t.plain])]),
    ...lesson.mistakes.flatMap((m) => [m.title, m.body]),
  ];
}

/** 읽는 데 걸리는 분: 본문 글자 수(공백·굵게 표시 제외) ÷ 500을 올림, 최소 2분 */
export function v3ReadingMinutes(lesson: LessonV3): number {
  const chars = v3BodyTexts(lesson)
    .map((t) => stripEmphasis(t).replace(/\s+/g, ''))
    .join('').length;
  return Math.max(READ_MIN_MINUTES, Math.ceil(chars / READ_CHARS_PER_MIN));
}

/** 제목 아래 메타 한 줄: '<장 제목> · 읽는 데 N분 · 실습 있음|없음' */
export function v3MetaLine(lesson: LessonV3, chapter: string): string {
  const t = UI_TEXT.lessonV3;
  return [chapter, t.readMinutes(v3ReadingMinutes(lesson)), lesson.practice ? t.practiceYes : t.practiceNo].join(' · ');
}

/** 글 한 조각: strong이면 굵게 */
export type EmphasisPart = { text: string; strong: boolean };

/**
 * 첫 문장 굵게. 글 안에 **굵게** 표시가 있으면 그 표시만 따라요(첫 문장 자동 굵게는 하지 않아요).
 * 표시가 없으면 첫 문장('.?!' 뒤 공백까지)을 굵게 해요. 한 문장뿐이면 whole이 true일 때만 전체를 굵게
 * (문단은 한 문장짜리를 굵게 하지 않아요 — 시안의 비교 뒤 한 줄. 강조 한 줄·덧붙임은 전체를 굵게).
 */
export function emphasizeFirst(text: string, whole = false): EmphasisPart[] {
  if (/\*\*(.+?)\*\*/.test(text)) {
    const parts: EmphasisPart[] = [];
    text.split(/\*\*(.+?)\*\*/).forEach((t, i) => {
      if (t !== '') parts.push({ text: t, strong: i % 2 === 1 });
    });
    return parts;
  }
  const m = /^([\s\S]*?[.?!])(\s+)(\S[\s\S]*)$/.exec(text);
  if (m) return [{ text: m[1], strong: true }, { text: `${m[2]}${m[3]}`, strong: false }];
  return [{ text, strong: whole }];
}

/**
 * 형식 3 실습을 화면에 넘길 모양으로: 실습 소개·예시 자료·selfCheck 칸은 그리지 않아요(파일에 있어도 지워요).
 * 따라 하기(walkthrough)·연습용 터미널(terminal)도 빼요 — LessonBody가 LessonV3View의 walkthroughView로 그려 실습 칸 안(공통 단계 뒤)에 넣어요.
 */
export function v3Practice(practice: LessonV3['practice']): Practice {
  const { common: _c, material: _m, selfCheck: _s, walkthrough: _w, terminal: _t, ...rest } = practice as Practice & {
    common?: unknown;
    material?: unknown;
    selfCheck?: unknown;
    walkthrough?: unknown;
    terminal?: unknown;
  };
  return rest as Practice;
}

export type PracticeItem = {
  ai: AiId;
  block: AiBlock;
  canDo: boolean;
  /** canDo가 false일 때만 있음 */
  freeAlt?: string;
};

/** AI별 안내 블록. 새 형식은 차이 블록(없으면 빈 블록)을 AiBlock 모양으로 — 공통 단계·프롬프트는 화면이 따로 한 번 그려요. */
export function aiBlockOf(practice: Practice, ai: AiId): AiBlock {
  if (!isPracticeV2(practice)) return practice.byAi[ai];
  const d = practice.byAi?.[ai];
  const block: AiBlock = { steps: d?.steps ?? [] };
  if (d?.note !== undefined) block.note = d.note;
  if (d?.paidOnly !== undefined) block.paidOnly = d.paidOnly;
  if (d?.via !== undefined) block.via = d.via;
  return block;
}

/** practiceAis 순서대로 AI별 안내 블록과 판정. profile이 null(AI 미선택)이면 빈 목록 */
export function practiceView(practice: Practice, profile: Profile | null, providers: unknown): PracticeItem[] {
  if (!profile) return [];
  return practiceAis(profile, providers).map((ai) => {
    const ok = canDo(profile, practice, ai, providers);
    const item: PracticeItem = { ai, block: aiBlockOf(practice, ai), canDo: ok };
    if (!ok) item.freeAlt = practice.freeAlt;
    return item;
  });
}

/** AI를 안 골랐을 때 실습 칸이 쓰는 구성('안 써봄'과 같은 via 경로) */
export const NO_AI_PROFILE: Profile = Object.freeze({ ais: Object.freeze([{ ai: 'none' }]) as ProfileEntry[] });

export type PracticeChoice = {
  /** 실습 칸 맨 위 AI 고르기 탭. 고른 실제 AI가 둘 이상일 때만(profile 순서), 아니면 빈 배열 */
  tabs: RealAiId[];
  /** 보여 줄 실습 하나(고른 AI, 아니면 '안 써봄' via 경로) */
  item: PracticeItem;
  /** item의 제목·판정에 쓴 구성(AI 미선택이면 NO_AI_PROFILE) */
  profile: Profile;
  /** AI를 아예 안 골랐는지(profile null 또는 잘못된 값) */
  noAi: boolean;
};

const isRealAi = (ai: AiId): ai is RealAiId => ai !== 'none';

/**
 * 실습 칸에 보여 줄 AI 하나를 골라요. 규칙: docs/LESSON_FORMAT.md '화면 판정 규칙'
 * - 고른 실제 AI가 하나면 그 AI, 둘 이상이면 picked(탭에서 고른 값)가 그중 하나일 때 그것, 아니면 처음 고른 AI
 * - 실제 AI가 없으면(미선택·'안 써봄') '안 써봄' 블록(via 무료 가입 경로)
 */
export function practiceChoice(practice: Practice, profile: Profile | null, providers: unknown, picked?: string | null): PracticeChoice {
  const items = practiceView(practice, profile, providers);
  const real = items.map((i) => i.ai).filter(isRealAi);
  if (profile && real.length > 0) {
    const ai = real.find((x) => x === picked) ?? real[0];
    return { tabs: real.length > 1 ? real : [], item: items.find((i) => i.ai === ai)!, profile, noAi: false };
  }
  const noAi = items.length === 0;
  const used = noAi ? NO_AI_PROFILE : (profile as Profile);
  const item = practiceView(practice, used, providers)[0] ?? { ai: 'none', block: aiBlockOf(practice, 'none'), canDo: false };
  return { tabs: [], item, profile: used, noAi };
}

/** 이전·다음 레슨 id. 없거나 목록에 없는 id면 null */
export function lessonNeighbors(ids: readonly string[], id: string): { prev: string | null; next: string | null } {
  const i = ids.indexOf(id);
  if (i < 0) return { prev: null, next: null };
  return { prev: i > 0 ? ids[i - 1] : null, next: i < ids.length - 1 ? ids[i + 1] : null };
}

// ---------- 설문 선택지 ----------
export type LevelOption = { value: Level; label: string; who: string };
export const LEVEL_OPTIONS: readonly LevelOption[] = LEVELS.map((value) => ({
  value,
  ...UI_TEXT.survey.levels[value],
}));

/** '잘 모르겠어요' 선택지. 고르면 수준 진단(lib/diagnosis.ts)으로 수준을 정해요. value는 진단 전 기본값(왕초보). */
export const UNSURE_LEVEL: LevelOption = { value: DEFAULT_LEVEL, ...UI_TEXT.survey.unsure };

export type AiOption = { value: AiId; label: string };
export const AI_OPTIONS: readonly AiOption[] = AI_IDS.map((value) => ({
  value,
  label: UI_TEXT.survey.ais[value],
}));
