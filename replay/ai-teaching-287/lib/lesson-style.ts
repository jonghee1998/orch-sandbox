// 새 작성 기준(docs/CONTENT_GUIDE.md '분량'·'유치함 금지') 기계 검사. 순수 TypeScript(파일 읽기 없음).
// 새 형식(format 2)·형식 3(format 3) 레슨에만 적용해요. 옛 형식(3~10장)은 개편 때 이 검사 대상으로 옮겨요.

import { LESSON_FORMAT_V2, LESSON_FORMAT_V3, LEVELS } from './curriculum.ts';

/** explain 문단 수 상한 */
export const EXPLAIN_MAX_PARAGRAPHS = 4;
/** explain 문단당 문장 수 상한 */
export const PARAGRAPH_MAX_SENTENCES = 2;
/** 느낌표 상한(prompt·material 제외 학습자용 문장 전체) */
export const EXCLAMATION_MAX = 0;
/** '~해 볼까요?' 같은 권유 의문문 상한(수준마다) */
export const SUGGESTION_MAX = 1;

/** 형식 3: '이 레슨에서 알게 되는 것' 상한 */
export const V3_LEARN_MAX = 4;
/** 형식 3: 수준마다 보이는 소제목 상한 */
export const V3_SECTIONS_MAX = 4;
/** 형식 3: 문단(왜 중요한가요·소제목 문단·강조 한 줄·실수 설명)당 문장 상한 */
export const V3_PARAGRAPH_MAX_SENTENCES = 3;
/** 형식 3: 한 소제목 안에서 이어지는 문단 상한(줄글만 이어지지 않게) */
export const V3_MAX_CONSECUTIVE_PARAGRAPHS = 2;
/** 형식 3: 레슨 소제목 본문 전체의 문단 외 요소(list·steps·table·callout·diagram) 하한 */
export const V3_MIN_NON_PARAGRAPH = 2;

/** 본문 v3(docs/CONTENT_GUIDE.md '본문 v3'): 본문 문단·강조 한 줄·덧붙임의 글자 상한(공백 포함, **굵게** 표시 제외) */
export const V3_BODY_PARAGRAPH_MAX_CHARS = 120;
/** 본문 v3: 본문 문단·강조 한 줄·덧붙임의 문장 상한(3문장 이상 금지) */
export const V3_BODY_PARAGRAPH_MAX_SENTENCES = 2;
/**
 * 본문 v3 규칙으로 다시 쓴 레슨. 이 레슨들은 v3BodyWarnings가 오류(lessonStyleProblems)가 되고,
 * 나머지 형식 3 레슨은 경고로만 보여요(`npm run content:v3-warnings`). 장별 개편 때 id를 더해요.
 */
export const V3_BODY_LESSONS: readonly string[] = ['8-1'];

/** 유치한 비유 단어. 비유가 필요하면 어른이 실제로 겪는 상황(회사 공유 폴더, 은행 앱 등)으로 들어요. */
export const BANNED_METAPHORS: readonly string[] = [
  '서랍장',
  '장난감',
  '동화',
  '요정',
  '마법',
  '레고',
  '소꿉',
  '보물상자',
  '로봇 친구',
  '꼬마',
];

/** 감탄·과한 칭찬·격려 표현 */
export const BANNED_PRAISE: readonly string[] = [
  '짜잔',
  '우와',
  '와우',
  '대단해요',
  '멋져요',
  '훌륭해요',
  '최고예요',
  '참 잘했어요',
  '잘했어요',
  '축하해요',
  '신나는',
];

/**
 * 금지 단어를 품고 있지만 뜻이 다른 낱말(한국어는 붙여 쓰므로 단순 부분 문자열 검사로는 걸려요).
 * 검사 전에 이 낱말들을 지우고 금지 단어를 찾아요. 예: '자동화'의 '동화', '필요 정보'를 붙여 쓴 '필요정보'의 '요정'.
 */
export const BANNED_WORD_EXCEPTIONS: readonly string[] = [
  '자동화',
  '수동화',
  '이동화',
  '운동화',
  '행동화',
  '활동화',
  '필요정보',
  '중요정보',
];

/** 문자열 안에 든 금지 표현 목록(예외 낱말 안의 일치는 빼요) */
export function bannedWordsIn(s: string): string[] {
  let text = s;
  for (const ex of BANNED_WORD_EXCEPTIONS) text = text.split(ex).join(' ');
  return [...BANNED_METAPHORS, ...BANNED_PRAISE].filter((w) => text.includes(w));
}

const EMOJI =/\p{Extended_Pictographic}/u;
const SUGGESTION = /볼까요\?/g;

/** 문단을 문장으로 나눠요(. ? ! 뒤 공백 기준). 따옴표 안 마침표처럼 공백이 없으면 나누지 않아요. */
export function splitSentences(paragraph: string): string[] {
  return paragraph
    .trim()
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

/** [경로, 문자열] 목록. skipKeys에 든 키 아래는 건너뜀 */
function strings(node: unknown, path: string, skipKeys: readonly string[], out: [string, string][]): void {
  if (typeof node === 'string') out.push([path, node]);
  else if (Array.isArray(node)) node.forEach((v, i) => strings(v, `${path}[${i}]`, skipKeys, out));
  else if (isObj(node))
    for (const [k, v] of Object.entries(node)) {
      if (skipKeys.includes(k)) continue;
      strings(v, path ? `${path}.${k}` : k, skipKeys, out);
    }
}

/** 레슨의 학습자용 문자열(id·updates·아이콘 이름 등 제외). terms는 용어사전 id(영문)거나 형식 3 소제목의 용어 풀이라 검사에 넣어요. */
function learnerStrings(lesson: Obj, skipKeys: readonly string[]): [string, string][] {
  const out: [string, string][] = [];
  const skip = ['id', 'updates', 'icon', 'kind', 'minPlan', 'load', 'via', 'levels', 'type', 'tone', ...skipKeys];
  strings(lesson, '', skip, out);
  return out;
}

/** 새 형식 레슨인가 */
export function isV2Lesson(x: unknown): boolean {
  return isObj(x) && x.format === LESSON_FORMAT_V2;
}

/** 형식 3 레슨인가 */
export function isV3Lesson(x: unknown): boolean {
  return isObj(x) && x.format === LESSON_FORMAT_V3;
}

/** 블록 종류(문자열은 문단 p). 모르는 모양은 null */
function blockKind(b: unknown): string | null {
  if (typeof b === 'string') return 'p';
  return isObj(b) && typeof b.type === 'string' ? b.type : null;
}

/**
 * 형식 3 본문 구조 검사(줄글만 이어지지 않게):
 * - 소제목마다 이어지는 문단(문자열·p 블록) ≤ V3_MAX_CONSECUTIVE_PARAGRAPHS
 * - 레슨 소제목 본문 전체의 문단 외 요소(list·steps·table·callout·pair·flow·proscons·walkthrough·checklist·secret·도식) ≥ V3_MIN_NON_PARAGRAPH.
 *   소제목 diagram은 자리 블록이 없어도 요소 하나로 세요. 알게 되는 것·자주 하는 실수 목록은 세지 않아요(본문이 아님).
 */
export function v3StructureProblems(lesson: Obj): string[] {
  const out: string[] = [];
  let extra = 0;
  objs(lesson.sections).forEach((s, i) => {
    const blocks: unknown[] = Array.isArray(s.paragraphs) ? s.paragraphs : [];
    let run = 0;
    let worst = 0;
    for (const b of blocks) {
      const k = blockKind(b);
      if (k === 'p') worst = Math.max(worst, ++run);
      else {
        run = 0;
        if (k !== null) extra++;
      }
    }
    if (worst > V3_MAX_CONSECUTIVE_PARAGRAPHS)
      out.push(`sections[${i}]: 문단 ${worst}개가 이어져요(최대 ${V3_MAX_CONSECUTIVE_PARAGRAPHS}개 — 비교·순서·여러 항목은 list·steps·table, 꼭 기억할 한 줄은 callout)`);
    if (isObj(s.diagram) && !blocks.some((b) => blockKind(b) === 'diagram')) extra++;
  });
  if (extra < V3_MIN_NON_PARAGRAPH)
    out.push(`본문의 문단 외 요소(list·steps·table·callout·pair·flow·proscons·walkthrough·checklist·secret·도식) ${extra}개(레슨당 최소 ${V3_MIN_NON_PARAGRAPH}개)`);
  return out;
}

/** 소제목 블록 중 문장 수를 세는 글(문단·강조 한 줄)과 경로 */
function sectionProse(s: Obj, i: number): [string, string][] {
  const blocks: unknown[] = Array.isArray(s.paragraphs) ? s.paragraphs : [];
  return blocks.flatMap((b, j): [string, string][] => {
    const path = `sections[${i}].paragraphs[${j}]`;
    if (typeof b === 'string') return [[path, b]];
    if (isObj(b) && (b.type === 'p' || b.type === 'callout') && typeof b.text === 'string') return [[path, b.text]];
    return [];
  });
}

/**
 * 본문 v3 문단 규칙(문단 120자 이하·3문장 이상 금지) 위반 목록. 형식 3이 아니면 빈 배열.
 * 대상: 소제목 문단(문자열·p)·강조 한 줄(callout)·덧붙임(aside). 도입 문단(why)은 도입 규칙(1~2문단, 문단당 3문장까지)을 따로 받아서 빼요.
 */
export function v3BodyWarnings(x: unknown): string[] {
  if (!isV3Lesson(x)) return [];
  const lesson = x as Obj;
  const at = typeof lesson.id === 'string' ? lesson.id : '?';
  const targets: [string, string][] = [
    ...(typeof lesson.aside === 'string' ? [['aside', lesson.aside] as [string, string]] : []),
    ...objs(lesson.sections).flatMap((s, i) => sectionProse(s, i)),
  ];
  const out: string[] = [];
  for (const [path, p] of targets) {
    const chars = [...p.replace(/\*\*/g, '').trim()].length;
    if (chars > V3_BODY_PARAGRAPH_MAX_CHARS) out.push(`${path}: ${chars}자(문단당 최대 ${V3_BODY_PARAGRAPH_MAX_CHARS}자)`);
    const n = splitSentences(p).length;
    if (n > V3_BODY_PARAGRAPH_MAX_SENTENCES) out.push(`${path}: 문장 ${n}개(본문 v3 문단당 최대 ${V3_BODY_PARAGRAPH_MAX_SENTENCES}개)`);
  }
  return out.map((e) => `[${at}] ${e}`);
}

/** 본문 v3 규칙으로 다시 쓴 레슨인가(V3_BODY_LESSONS) */
export function isV3BodyLesson(x: unknown): boolean {
  return isV3Lesson(x) && V3_BODY_LESSONS.includes(String((x as Obj).id));
}

const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((p): p is string => typeof p === 'string') : []);
const objs = (x: unknown): Obj[] => (Array.isArray(x) ? x.filter(isObj) : []);

/** 형식 3 분량: 알게 되는 것 ≤ 4, 수준마다 보이는 소제목 ≤ 4, 문단당 문장 ≤ 3, '볼까요?' 레슨당 ≤ 1 */
function v3VolumeProblems(lesson: Obj): string[] {
  const out: string[] = [];
  const learn = strs(lesson.learn);
  if (learn.length > V3_LEARN_MAX) out.push(`learn: ${learn.length}개(최대 ${V3_LEARN_MAX}개)`);
  const sections = objs(lesson.sections);
  for (const lv of LEVELS) {
    const n = sections.filter((s) => !Array.isArray(s.levels) || s.levels.includes(lv)).length;
    if (n > V3_SECTIONS_MAX) out.push(`${lv}: 소제목 ${n}개(수준마다 최대 ${V3_SECTIONS_MAX}개)`);
  }
  const paragraphs: [string, string][] = [
    ...strs(lesson.why).map((p, i): [string, string] => [`why[${i}]`, p]),
    ...(typeof lesson.aside === 'string' ? [['aside', lesson.aside] as [string, string]] : []),
    ...sections.flatMap((s, i) => sectionProse(s, i)),
    ...objs(lesson.mistakes).flatMap((m, i): [string, string][] => (typeof m.body === 'string' ? [[`mistakes[${i}].body`, m.body]] : [])),
  ];
  for (const [path, p] of paragraphs) {
    const n = splitSentences(p).length;
    if (n > V3_PARAGRAPH_MAX_SENTENCES) out.push(`${path}: 문장 ${n}개(문단당 최대 ${V3_PARAGRAPH_MAX_SENTENCES}개)`);
  }
  out.push(...v3StructureProblems(lesson));
  const text = learnerStrings(lesson, ['prompt'])
    .map(([, s]) => s)
    .join('\n');
  const suggestions = text.match(SUGGESTION)?.length ?? 0;
  if (suggestions > SUGGESTION_MAX) out.push(`'볼까요?' ${suggestions}번(최대 ${SUGGESTION_MAX}번)`);
  return out;
}

/**
 * 새 형식·형식 3 레슨의 분량·금지 표현 문제 목록(빈 배열 = 통과). 옛 형식이면 검사하지 않고 빈 배열.
 * 새 형식 검사: explain 문단 수·문단당 문장 수, '볼까요?' 수준당 남발.
 * 형식 3 검사: 알게 되는 것 수, 수준마다 보이는 소제목 수, 문단당 문장 수, 소제목 안 연속 문단 ≤ 2·본문 문단 외 요소 ≥ 2, '볼까요?' 남발.
 *   본문 v3 레슨(V3_BODY_LESSONS)은 본문 문단 120자 이하·2문장까지(v3BodyWarnings)도 오류로 봐요.
 * 둘 다: 이모지, '!' 개수, 금지 비유·칭찬 표현.
 */
export function lessonStyleProblems(x: unknown): string[] {
  const v3 = isV3Lesson(x);
  if (!isV2Lesson(x) && !v3) return [];
  const lesson = x as Obj;
  const at = typeof lesson.id === 'string' ? lesson.id : '?';
  const out: string[] = v3 ? v3VolumeProblems(lesson) : [];
  const byLevel = !v3 && isObj(lesson.byLevel) ? lesson.byLevel : {};

  for (const lv of v3 ? [] : LEVELS) {
    const c = byLevel[lv];
    if (!isObj(c)) continue;
    const explain = Array.isArray(c.explain) ? c.explain.filter((p): p is string => typeof p === 'string') : [];
    if (explain.length > EXPLAIN_MAX_PARAGRAPHS)
      out.push(`${lv}.explain: 문단 ${explain.length}개(최대 ${EXPLAIN_MAX_PARAGRAPHS}개)`);
    explain.forEach((p, i) => {
      const n = splitSentences(p).length;
      if (n > PARAGRAPH_MAX_SENTENCES) out.push(`${lv}.explain[${i}]: 문장 ${n}개(문단당 최대 ${PARAGRAPH_MAX_SENTENCES}개)`);
    });
    const levelText = learnerStrings(c, ['prompt'])
      .map(([, s]) => s)
      .join('\n');
    const suggestions = levelText.match(SUGGESTION)?.length ?? 0;
    if (suggestions > SUGGESTION_MAX) out.push(`${lv}: '볼까요?' ${suggestions}번(최대 ${SUGGESTION_MAX}번)`);
  }

  // 이모지·금지 표현: 프롬프트·예시 자료까지 전부
  for (const [path, s] of learnerStrings(lesson, [])) {
    if (EMOJI.test(s)) out.push(`${path}: 이모지`);
    for (const w of bannedWordsIn(s)) out.push(`${path}: 금지 표현 '${w}'`);
  }

  // 느낌표: 프롬프트·예시 자료(지어낸 자료 원문)는 빼고 셈
  const bangs = learnerStrings(lesson, ['prompt', 'material']).flatMap(([path, s]) =>
    [...s].filter((ch) => ch === '!' || ch === '！').map(() => path),
  );
  if (bangs.length > EXCLAMATION_MAX)
    out.push(`'!' ${bangs.length}개(최대 ${EXCLAMATION_MAX}개): ${[...new Set(bangs)].join(', ')}`);

  // 본문 v3로 다시 쓴 레슨은 문단 120자·3문장 금지도 오류로 봐요(나머지는 v3BodyWarnings 경고)
  return [...out.map((e) => `[${at}] ${e}`), ...(isV3BodyLesson(x) ? v3BodyWarnings(x) : [])];
}
