// 수준 진단(첫 설문의 '잘 모르겠어요'): content/diagnosis.json 형식·검사기와 채점·추천 수준.
// 순수 TypeScript(JSX·파일 읽기 없음). 문제 하나의 모양은 레슨 확인 문제(QuizItem)와 같아요.
// 추천 수준: 정답 수 0~1 왕초보 · 2 초보 · 3~4 보통 · 5 숙련자. 추천은 참고이고, 사용자가 확정한 값만 저장해요.

import { WHY_MIN_LENGTH, type Level, type QuizItem, type QuizKind } from './curriculum.ts';

/** 진단 문제 수 */
export const DIAGNOSIS_COUNT = 5;

export type DiagnosisItem = QuizItem;
export type Diagnosis = { questions: DiagnosisItem[] };

const KINDS: readonly QuizKind[] = ['situation', 'misconception', 'apply'];
const BANNED = ['모두 정답', '정답 없음'];

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isFilled = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

/**
 * content/diagnosis.json 검사. 문제가 없으면 빈 배열.
 * - 문제는 정확히 5개, kind는 situation·misconception·apply 중 하나이고 세 종류가 모두 1개 이상(정의 암기 문제 금지)
 * - 보기 3~4개, 빈 보기·중복 보기·'모두 정답/정답 없음' 금지, answer는 보기 인덱스(0부터)
 * - why는 WHY_MIN_LENGTH자 이상(정답 이유 + 매력적인 오답이 틀린 이유)
 * - 정답 자리가 모두 같으면 안 돼요(자리로 정답이 티 나지 않게)
 */
export function validateDiagnosis(data: unknown): string[] {
  const errs: string[] = [];
  if (!isObj(data)) return ['diagnosis: 객체여야 해요'];
  const qs = data.questions;
  if (!Array.isArray(qs)) return ['diagnosis.questions는 배열이어야 해요'];
  if (qs.length !== DIAGNOSIS_COUNT) errs.push(`diagnosis.questions는 정확히 ${DIAGNOSIS_COUNT}개여야 해요(지금 ${qs.length}개)`);
  const kinds: unknown[] = [];
  const answers: number[] = [];
  qs.forEach((q, i) => {
    const p = `diagnosis.questions[${i}]`;
    if (!isObj(q)) return void errs.push(`${p}: 객체가 아니에요`);
    kinds.push(q.kind);
    if (!KINDS.includes(q.kind as QuizKind)) errs.push(`${p}.kind는 situation·misconception·apply 중 하나여야 해요`);
    if (!isFilled(q.q)) errs.push(`${p}.q가 비어 있어요`);
    const ch = q.choices;
    if (!Array.isArray(ch) || !ch.every((c) => typeof c === 'string')) {
      errs.push(`${p}.choices는 문자열 배열이어야 해요`);
    } else {
      if (ch.length < 3 || ch.length > 4) errs.push(`${p}: 보기는 3~4개여야 해요(지금 ${ch.length}개)`);
      if (!ch.every(isFilled)) errs.push(`${p}: 빈 보기가 있어요`);
      const norm = (ch as string[]).map((s) => s.trim());
      if (new Set(norm).size !== norm.length) errs.push(`${p}: 중복 보기가 있어요`);
      for (const ban of BANNED)
        if (norm.some((s) => s.replace(/\s/g, '').includes(ban.replace(/\s/g, '')))) errs.push(`${p}: '${ban}' 보기는 쓸 수 없어요`);
      if (!isInt(q.answer) || q.answer < 0 || q.answer >= ch.length)
        errs.push(`${p}.answer는 0 이상 ${ch.length} 미만 정수여야 해요(0부터 셈)`);
      else answers.push(q.answer);
    }
    if (typeof q.why !== 'string' || q.why.trim().length < WHY_MIN_LENGTH)
      errs.push(`${p}.why는 ${WHY_MIN_LENGTH}자 이상이어야 해요(정답 이유 + 매력적인 오답이 틀린 이유)`);
  });
  for (const k of KINDS)
    if (!kinds.includes(k)) errs.push(`diagnosis: kind '${k}' 문제가 하나 이상 있어야 해요`);
  if (answers.length === DIAGNOSIS_COUNT && new Set(answers).size === 1)
    errs.push('diagnosis: 모든 문제의 정답 자리가 같아요(자리를 섞어 주세요)');
  return errs;
}

/** 정답 수 → 추천 수준. 0~1 왕초보 · 2 초보 · 3~4 보통 · 5 숙련자. 0~5 정수가 아니면 RangeError. */
export function levelForCorrect(correct: number): Level {
  if (!isInt(correct) || correct < 0 || correct > DIAGNOSIS_COUNT) throw new RangeError(`정답 수는 0~${DIAGNOSIS_COUNT} 정수여야 해요: ${correct}`);
  if (correct <= 1) return 'beginner0';
  if (correct === 2) return 'beginner';
  if (correct <= 4) return 'intermediate';
  return 'advanced';
}

/** 문제마다 고른 보기(안 골랐으면 null) */
export type DiagnosisPicks = readonly (number | null)[];

export function emptyPicks(total: number = DIAGNOSIS_COUNT): (number | null)[] {
  return Array.from({ length: total }, () => null);
}

/**
 * qi번 문제에서 ci번 보기를 골라요. 한 번 고른 문제는 바꾸지 않고(잠김), 범위 밖 값이면 그대로 돌려줘요.
 * 항상 새 배열을 돌려줘요(바뀐 게 없으면 같은 내용).
 */
export function pickDiagnosis(picks: DiagnosisPicks, qi: number, ci: number, questions: readonly DiagnosisItem[]): (number | null)[] {
  const next = questions.map((_, i) => picks[i] ?? null);
  const q = questions[qi];
  if (!q || !isInt(ci) || ci < 0 || ci >= q.choices.length) return next;
  if (next[qi] !== null) return next;
  next[qi] = ci;
  return next;
}

export type DiagnosisResult = {
  total: number;
  answered: number;
  correct: number;
  /** 모든 문제를 답했는지 */
  complete: boolean;
  /** 다 답했을 때만 추천 수준, 아니면 null */
  recommended: Level | null;
};

/** 채점: 맞힌 수와(다 답했으면) 추천 수준 */
export function diagnosisResult(picks: DiagnosisPicks, questions: readonly DiagnosisItem[]): DiagnosisResult {
  let answered = 0;
  let correct = 0;
  questions.forEach((q, i) => {
    const p = picks[i];
    if (p === null || p === undefined) return;
    answered += 1;
    if (p === q.answer) correct += 1;
  });
  const total = questions.length;
  const complete = total === DIAGNOSIS_COUNT && answered === total;
  return { total, answered, correct, complete, recommended: complete ? levelForCorrect(correct) : null };
}

/** 설문의 수준 값: '잘 모르겠어요'면 진단으로 확정한 수준(확정 전엔 null), 아니면 고른 수준 */
export function surveyLevel(choice: Level | 'unsure' | null, diagnosed: Level | null): Level | null {
  if (choice === 'unsure') return diagnosed;
  return choice;
}
