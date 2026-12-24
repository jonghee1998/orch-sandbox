// 용어사전 형식과 검사기. 순수 TypeScript(파일 읽기 없음).
// 용어 목록은 content/glossary.json을 호출하는 쪽이 읽어 인자로 넘긴다.

export type Term = {
  /** 소문자 영문·숫자와 하이픈(예: context-window). 레슨의 terms가 이 id를 가리킨다 */
  id: string;
  /** 화면에 보이는 용어(예: 컨텍스트 창) */
  word: string;
  /** 한 줄 쉬운 설명 */
  short: string;
  /** 일상 비유 한 줄 */
  analogy: string;
  /** 처음 나오는 모듈(1~10) */
  module: number;
};
export type Glossary = Term[];

export const TERM_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TEXT_FIELDS = ['word', 'short', 'analogy'] as const;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isFilled = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const show = (x: unknown): string => {
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return String(x);
  }
};

/** 어떤 입력에도 예외 없이 오류 문장 배열을 돌려준다(빈 배열 = 통과). */
export function validateGlossary(x: unknown): string[] {
  if (!Array.isArray(x)) return ['용어사전은 배열이어야 합니다'];
  const errs: string[] = [];
  const seen = new Set<string>();
  x.forEach((t, i) => {
    const at = `glossary[${i}]`;
    if (!isObj(t)) return void errs.push(`${at}: 객체가 아닙니다`);
    if (!isFilled(t.id)) errs.push(`${at}.id가 비어 있습니다`);
    else {
      if (!TERM_ID_RE.test(t.id)) errs.push(`${at}: id ${show(t.id)} 형식이 틀렸습니다(소문자 영문·숫자와 하이픈만)`);
      if (seen.has(t.id)) errs.push(`${at}: id '${t.id}' 중복`);
      seen.add(t.id);
    }
    for (const f of TEXT_FIELDS) if (!isFilled(t[f])) errs.push(`${at}.${f}가 비어 있습니다`);
    if (typeof t.module !== 'number' || !Number.isInteger(t.module) || t.module < 1 || t.module > 10)
      errs.push(`${at}.module은 1~10 정수여야 합니다(지금 ${show(t.module)})`);
  });
  return errs;
}

/** 검사를 통과한 용어사전에서 id 집합을 만든다(validateLesson의 glossaryIds 인자용). */
export const glossaryIds = (g: Glossary): Set<string> => new Set(g.map((t) => t.id));
