// 커리큘럼·레슨 파일 형식과 검사기. 순수 TypeScript(외부 의존성·파일 읽기 없음).
// 형식 설명: docs/LESSON_FORMAT.md

import { checkTaskKeys, validFilePath, type TerminalBlock } from './terminal.ts';
export type { TerminalBlock } from './terminal.ts';

export type AiId = 'chatgpt' | 'claude' | 'gemini' | 'none';
export const AI_IDS: readonly AiId[] = ['chatgpt', 'claude', 'gemini', 'none'];

/** 실제로 가입해 쓸 수 있는 AI('안 써봄' 학습자의 via 후보) */
export type RealAiId = Exclude<AiId, 'none'>;
const REAL_AI_IDS: readonly RealAiId[] = ['chatgpt', 'claude', 'gemini'];

/** 왕초보·초보·보통·숙련자 */
export type Level = 'beginner0' | 'beginner' | 'intermediate' | 'advanced';
export const LEVELS: readonly Level[] = ['beginner0', 'beginner', 'intermediate', 'advanced'];

/**
 * 장 하나. summary는 주제 목록(데이터·문서용, 화면에 안 보여요),
 * promise는 '이 장을 마치면 할 수 있는 것' 해요체 한 문장(홈·내 진도 장 소개).
 */
export type Module = { id: number; title: string; summary: string; promise: string };

/** promise 한 문장 규칙: 쉼표 수 상한, 길이 범위(40자 안팎) */
export const PROMISE_LIMITS = { commas: 2, chars: [20, 60] } as const;

/** 장 소개 한 문장(promise) 검사: 해요체 한 문장, 쉼표 2개 이하, 굵게 표시 없음 */
export function promiseErrors(s: unknown): string[] {
  if (!isFilled(s)) return ['promise가 비어 있습니다'];
  const errs: string[] = [];
  const t = s.trim();
  const commas = (t.match(/[,，]/g) ?? []).length;
  if (commas > PROMISE_LIMITS.commas) errs.push(`promise 쉼표는 ${PROMISE_LIMITS.commas}개 이하여야 합니다(지금 ${commas}개)`);
  if (t.length < PROMISE_LIMITS.chars[0] || t.length > PROMISE_LIMITS.chars[1])
    errs.push(`promise는 ${PROMISE_LIMITS.chars[0]}~${PROMISE_LIMITS.chars[1]}자여야 합니다(지금 ${t.length}자)`);
  if (!/요\.$/.test(t)) errs.push('promise는 해요체로 끝나야 합니다(…요.)');
  if (/니다|습니까/.test(t)) errs.push("promise에 '합니다'체를 쓰지 않습니다");
  if (/[.!?](\s|$)/.test(t.slice(0, -1))) errs.push('promise는 한 문장이어야 합니다');
  if (t.includes('**')) errs.push('promise에 굵게 표시(**)를 쓰지 않습니다');
  return errs;
}

/** 아이콘 도식 종류(노드 = Phosphor 아이콘 + 이름) */
export type IconDiagramKind = 'compare' | 'flow' | 'layers' | 'cycle';
/** 도식 종류. screen은 아이콘 없이 가짜 화면 틀로 그리는 '안내 도식'이에요. */
export type DiagramKind = IconDiagramKind | 'screen';
const DIAGRAM_KINDS: readonly DiagramKind[] = ['compare', 'flow', 'layers', 'cycle', 'screen'];

export type DiagramNode = {
  icon: string;
  label: string;
  note?: string;
  row?: number;
  col: number;
  emphasis?: boolean;
  /** 누르면 펼쳐지는 자세한 설명(선택, 1~2문장 해요체, DIAGRAM_DETAIL_MAX자 이하). 없으면 누를 수 없는 칸이에요. */
  detail?: string;
};

/** 아이콘 도식 칸 detail(누르면 보이는 자세한 설명) 글자 상한(공백 포함) */
export const DIAGRAM_DETAIL_MAX = 120;

export type IconDiagram = {
  kind: IconDiagramKind;
  caption: string;
  rows?: string[];
  nodes: DiagramNode[];
};

/**
 * screen 도식의 칸 하나: 가짜 화면 틀 안 회색 상자(굵은 이름표 + 번호) + 아래 설명 목록 한 줄.
 * 번호는 areas 순서(1부터)예요. col·row는 0부터, colSpan·rowSpan은 1 이상(없으면 1).
 */
export type ScreenArea = {
  label: string;
  note: string;
  col: number;
  row: number;
  colSpan?: number;
  rowSpan?: number;
};

/**
 * 안내 도식(screen): 실제 화면 캡처·로고 대신 화면 구조를 단순화한 틀.
 * title은 상단 바 글자(서비스 이름은 글자만), cols는 열 너비 비율(선택, 열 수만큼 1~6 정수).
 */
export type ScreenDiagram = {
  kind: 'screen';
  caption: string;
  title: string;
  cols?: number[];
  areas: ScreenArea[];
};

export type Diagram = IconDiagram | ScreenDiagram;

/** screen 도식 칸 수·격자 크기·이름표 길이 상한(390 화면에서도 읽히게) */
export const SCREEN_LIMITS = { areas: [2, 6], cols: 4, rows: 5, labelMax: 12, colWeight: [1, 6] } as const;

export function isScreenDiagram(d: Diagram): d is ScreenDiagram {
  return d.kind === 'screen';
}

/** 옛 형식: AI마다 실습 전체(단계·프롬프트). 새 형식은 practiceView가 차이 블록을 이 모양으로 바꿔 넘겨요. */
export type AiBlock = {
  steps: string[];
  prompt?: string;
  /** 새 형식 차이 블록의 한 줄 설명(앱·기능 이름, 요금제 차이) */
  note?: string;
  paidOnly?: boolean;
  via?: RealAiId;
};

/** 새 형식(format 2): 그 AI에서만 다른 점. 공통 단계·프롬프트·확인할 것은 practice에 한 번만 써요. */
export type AiDiff = {
  note?: string;
  steps?: string[];
  paidOnly?: boolean;
  via?: RealAiId;
};

export type Plan = 'free' | 'paid';
export type Load = 'light' | 'medium' | 'heavy';

/** 옛 형식 실습(2~10장, 개편 때 없앰): common 필수, 네 AI 블록에 실습 전체를 씀 */
export type LegacyPractice = {
  common: string;
  check: string;
  selfCheck?: string[];
  material?: string;
  minPlan: Plan;
  load: Load;
  byAi: Record<AiId, AiBlock>;
  freeAlt?: string;
};

/** 새 형식 실습(format 2): 공통 steps·prompt·check는 한 번만, byAi는 AI별 차이만(선택) */
export type PracticeV2 = {
  /** 실습 소개 한 줄(선택) */
  common?: string;
  steps: string[];
  prompt?: string;
  check: string;
  selfCheck?: string[];
  material?: string;
  minPlan: Plan;
  load: Load;
  byAi?: Partial<Record<AiId, AiDiff>>;
  freeAlt?: string;
};

export type Practice = LegacyPractice | PracticeV2;

/** 새 형식 실습인가(공통 steps 배열이 practice 바로 아래에 있음) */
export function isPracticeV2(p: Practice): p is PracticeV2 {
  return Array.isArray((p as { steps?: unknown }).steps);
}

export type QuizKind = 'situation' | 'misconception' | 'apply';
const QUIZ_KINDS: readonly QuizKind[] = ['situation', 'misconception', 'apply'];

export type QuizItem = {
  kind: QuizKind;
  q: string;
  choices: string[];
  /** 0부터 시작하는 choices 인덱스 */
  answer: number;
  why: string;
};

export type LevelContent = {
  explain: string[];
  practice: Practice;
  quiz: QuizItem[];
  misconception: string;
};

export type UpdateLevel = 'minor' | 'added' | 'major';
const UPDATE_LEVELS: readonly UpdateLevel[] = ['minor', 'added', 'major'];

/** 새 작성 기준(docs/CONTENT_GUIDE.md) 레슨 표시. 없으면 옛 형식 */
export const LESSON_FORMAT_V2 = 2;
/** 레슨 형식 3(docs/content/LESSON_V3_EXEMPLAR.md 확정 구성): 공통 본문 하나 + 수준별 차이만 */
export const LESSON_FORMAT_V3 = 3;

export type LessonUpdate = { date: string; level: UpdateLevel; note: string; summary?: string[] };

/** 옛 형식(format 없음)·새 형식(format 2): 수준마다 설명·실습·퀴즈를 따로 써요. */
export type LessonClassic = {
  /** 2 = 새 형식(실습은 PracticeV2). 없으면 옛 형식 */
  format?: typeof LESSON_FORMAT_V2;
  id: string;
  module: number;
  title: string;
  summary: string[];
  diagram?: Diagram;
  byLevel: Record<Level, LevelContent>;
  terms: string[];
  updates?: LessonUpdate[];
};

/** 형식 3 소제목 안 용어 풀이 한 줄(왕초보에게만 보여요) */
export type SectionTerm = { word: string; plain: string };

/** 형식 3 점 목록 한 줄: 글자만, 또는 굵은 머리말 + 설명 */
export type ListItem = string | { head: string; text: string };

/** 형식 3 강조 한 줄의 종류: 기억할 것·주의 */
export type CalloutTone = 'remember' | 'caution';
export const CALLOUT_TONES: readonly CalloutTone[] = ['remember', 'caution'];

/** 형식 3 표: 머리행 칸 수 범위(2~5열 — 5열은 '방법 + 비교 기준 4개' 같은 비교표, 5-5) */
export const TABLE_COLS = [2, 5] as const;

/** 형식 3 두 칸 비교(pair) 한 칸: 작은 머리말 · 굵은 제목 · 항목 목록 */
export type PairSide = { label: string; title: string; items: string[] };
/** 두 칸 비교 한 칸의 항목 수 범위 */
export const PAIR_ITEMS = [1, 5] as const;
/** 흐름(flow) 단계 수 범위 */
export const FLOW_STEPS = [2, 5] as const;

/** 장단점(proscons) 한 항목: 굵은 한 줄 + 짧은 설명 */
export type ProsConsItem = { title: string; body: string };
/** 장단점 아래 한 줄 표의 칸: 항목 이름(토큰·대기 시간·요금 등) + 값 */
export type CostItem = { label: string; value: string };
/** 장단점(proscons): 두 칸 '좋은 점·조심할 점' + 아래 한 줄 표(cost, 선택) */
export type ProsCons = { pros: ProsConsItem[]; cons: ProsConsItem[]; cost?: CostItem[] };
/** 장단점 한 칸 항목 수·한 줄 표 칸 수 범위 */
export const PROSCONS_ITEMS = [1, 4] as const;
export const COST_ITEMS = [1, 4] as const;

/** 따라 하기(walkthrough) 한 단계: 할 일 · 이렇게 보이면 성공(선택) · 막히면(선택) */
export type WalkStep = { do: string; see?: string; ifStuck?: string };
/** 따라 하기: 목표 한 줄 → 준비물 → 번호 단계 → 끝난 모습. 본문 블록이나 실습(practice.walkthrough)에 둬요. */
export type Walkthrough = { goal: string; need: string[]; steps: WalkStep[]; done: string };
/** 따라 하기 준비물 수·단계 수 범위 */
export const WALK_NEED = [1, 8] as const;
export const WALK_STEPS = [2, 10] as const;

/** 준비물 목록(checklist) 한 줄: 글자 + 작은 회색 설명(선택). 체크 상자 모양이지만 저장하지 않아요. */
export type ChecklistItem = { text: string; note?: string };
export const CHECKLIST_ITEMS = [2, 10] as const;

/** 시크릿 키(secret): 키 이름 하나 + 넣는 곳 · 넣으면 안 되는 곳 두 칸 */
export type SecretBlock = { name: string; where: string[]; never: string[] };
export const SECRET_ITEMS = [1, 5] as const;

/** 부탁 바꿔 보기(askswitch) 선택지 하나: 세그먼트 버튼 이름 · 보낸 부탁 · AI 답 예시(미리 쓴 고정 글) · 작은 회색 설명(선택) */
export type AskSwitchOption = { label: string; prompt: string; answer: string; note?: string };
/** 부탁 바꿔 보기: 위 세그먼트 버튼으로 부탁을 고르면 아래 '보낸 부탁'·'AI 답 예시'가 바뀌어요. 브라우저 안에서만 동작해요. */
export type AskSwitchBlock = { title?: string; options: AskSwitchOption[] };
/** 부탁 바꿔 보기 선택지 수 범위 */
export const ASKSWITCH_OPTIONS = [2, 3] as const;

/**
 * 토큰 쪼개 보기(tokens): 입력 칸(처음 글 = sample)의 글을 토큰 조각으로 나눠 보여 줘요.
 * windowSize가 있으면 '그 크기의 컨텍스트 창이 몇 % 찼는지' 막대를 함께 그려요(설명용 작은 값).
 * 토크나이저(js-tiktoken o200k_base)는 이 블록이 화면에 나올 때만 브라우저에서 불러와요. 바깥 요청·저장 없음.
 */
export type TokensBlock = { sample: string; windowSize?: number };
/** 토큰 쪼개 보기 처음 글(sample)·입력 칸 글자 수 상한 */
export const TOKENS_SAMPLE_MAX = 300;
export const TOKENS_INPUT_MAX = 1000;
/** 토큰 쪼개 보기 설명용 창 크기(windowSize) 범위 — 정수 */
export const TOKENS_WINDOW = [100, 10000] as const;

/** 연습용 터미널(terminal): 파일 수·할 일 수·파일 내용 글자 수 상한. 모양·명령은 lib/terminal.ts */
export const TERMINAL_FILES_MAX = 20;
export const TERMINAL_TASKS = [1, 5] as const;
export const TERMINAL_FILE_MAX = 2000;

/**
 * 형식 3 소제목 본문 블록. 문자열은 문단(p)으로 읽어요.
 * - p: 문단 · list: 점 목록 · steps: 번호 단계 · table: 머리행 + 2~5열 · callout: 강조 한 줄(기억할 것·주의)
 * - pair: 두 칸 비교(왼쪽 = 빼는 쪽, 오른쪽 = 남기는 쪽) · flow: 단계 이름 2~5개를 화살표로 잇는 흐름
 * - proscons: 두 칸 '좋은 점·조심할 점' + 아래 한 줄 표(cost) · walkthrough: 따라 하기(준비물 → 단계 → 끝난 모습)
 * - checklist: 준비물·가입할 곳 목록(체크 상자 모양, 저장 안 함) · secret: 시크릿 키를 넣는 곳·넣으면 안 되는 곳
 * - askswitch: 부탁 바꿔 보기(세그먼트 버튼으로 부탁을 고르면 보낸 부탁·AI 답 예시가 바뀜. answer는 짧은 목록·**굵게**만)
 * - tokens: 토큰 쪼개 보기(입력 칸의 글을 토큰 조각·개수로 보여 주고, windowSize가 있으면 컨텍스트 창 막대)
 * - terminal: 연습용 터미널(브라우저 안 가짜 터미널 + 할 일 목록. 실제 명령 실행 없음). 실습 칸(practice.terminal)에도 둘 수 있어요
 * - diagram: 이 소제목 diagram을 그릴 자리(없으면 블록들 아래에 그려요)
 * 문단(문자열·p)은 화면에서 첫 문장이 굵게 보여요. 글 안에 **굵게** 표시가 있으면 그 표시를 따라요.
 */
export type SectionBlock =
  | string
  | { type: 'p'; text: string }
  | { type: 'list'; items: ListItem[] }
  | { type: 'steps'; items: string[] }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'callout'; tone: CalloutTone; text: string }
  | { type: 'pair'; left: PairSide; right: PairSide }
  | { type: 'flow'; steps: string[] }
  | ({ type: 'proscons' } & ProsCons)
  | ({ type: 'walkthrough' } & Walkthrough)
  | { type: 'checklist'; title: string; items: ChecklistItem[] }
  | ({ type: 'secret' } & SecretBlock)
  | ({ type: 'askswitch' } & AskSwitchBlock)
  | ({ type: 'tokens' } & TokensBlock)
  | ({ type: 'terminal' } & TerminalBlock)
  | { type: 'diagram' };

export const SECTION_BLOCK_TYPES = [
  'p',
  'list',
  'steps',
  'table',
  'callout',
  'pair',
  'flow',
  'proscons',
  'walkthrough',
  'checklist',
  'secret',
  'askswitch',
  'tokens',
  'terminal',
  'diagram',
] as const;
export type SectionBlockType = (typeof SECTION_BLOCK_TYPES)[number];

/** 블록 종류(문자열은 p) */
export function blockType(b: SectionBlock): SectionBlockType {
  return typeof b === 'string' ? 'p' : b.type;
}

/** 블록에 든 학습자용 글자(검사·문서 비교용). diagram 자리는 빈 목록이에요. */
export function blockTexts(b: SectionBlock): string[] {
  if (typeof b === 'string') return [b];
  switch (b.type) {
    case 'p':
    case 'callout':
      return [b.text];
    case 'list':
      return b.items.flatMap((it) => (typeof it === 'string' ? [it] : [it.head, it.text]));
    case 'steps':
      return [...b.items];
    case 'table':
      return [...b.head, ...b.rows.flat()];
    case 'pair':
      return [b.left, b.right].flatMap((side) => [side.label, side.title, ...side.items]);
    case 'flow':
      return [...b.steps];
    case 'proscons':
      return [...[...b.pros, ...b.cons].flatMap((it) => [it.title, it.body]), ...(b.cost ?? []).flatMap((c) => [c.label, c.value])];
    case 'walkthrough':
      return walkthroughTexts(b);
    case 'checklist':
      return [b.title, ...b.items.flatMap((it) => [it.text, ...(it.note ? [it.note] : [])])];
    case 'secret':
      return [b.name, ...b.where, ...b.never];
    case 'askswitch':
      return [...(b.title ? [b.title] : []), ...b.options.flatMap((o) => [o.label, o.prompt, o.answer, ...(o.note ? [o.note] : [])])];
    case 'tokens':
      return [b.sample];
    case 'terminal':
      return terminalTexts(b);
    default:
      return [];
  }
}

/** 연습용 터미널의 학습자용 글자(소개·할 일). 파일 내용·출력은 코드라 빼요. */
export function terminalTexts(t: TerminalBlock): string[] {
  return [...(t.intro ? [t.intro] : []), ...t.tasks.map((k) => k.text)];
}

/** 따라 하기에 든 학습자용 글자(목표·준비물·단계·끝난 모습) */
export function walkthroughTexts(w: Walkthrough): string[] {
  return [w.goal, ...w.need, ...w.steps.flatMap((s) => [s.do, ...(s.see ? [s.see] : []), ...(s.ifStuck ? [s.ifStuck] : [])]), w.done];
}

/** 형식 3 부탁 비교(lead_compare) 한 줄의 바탕: plain = 흰 바탕, good = 옅은 코발트 */
export type LeadCompareTone = 'plain' | 'good';
export const LEAD_COMPARE_TONES: readonly LeadCompareTone[] = ['plain', 'good'];
/** 부탁 비교 한 줄: 작은 머리말(label) · 오른쪽 작은 회색 설명(note) · 실제로 AI에 보낼 문장(text) */
export type LeadCompareRow = { label: string; note: string; text: string; tone: LeadCompareTone };
/** 부탁 비교 줄 수 범위 */
export const LEAD_COMPARE_ROWS = [2, 3] as const;

/** 형식 3 본문 소제목 하나: 상황 → 이유 → 할 일 순서의 블록들 */
export type LessonSection = {
  title: string;
  /** 본문 블록 목록(이름은 예전 그대로 paragraphs — 문자열은 문단) */
  paragraphs: SectionBlock[];
  /** 구조·흐름을 설명할 때만. 이 소제목 안에 그려요(자리는 { type: 'diagram' } 블록, 없으면 블록들 아래) */
  diagram?: Diagram;
  /** 이 수준들에서만 보여요(없으면 모든 수준). 예: 보통·숙련자용 '조금 더' 소제목 */
  levels?: Level[];
  /** 왕초보(beginner0)에게만 보이는 용어 풀이 한 줄 */
  terms?: SectionTerm[];
};

/** 형식 3 '자주 하는 실수': 굵은 한 줄 + 짧은 설명 */
export type Mistake = { title: string; body: string };

/** 형식 3 본문 블록 하나(문자열은 문단) */
function checkBlock(b: unknown, p: string, errs: string[]): void {
  if (isStr(b)) return void (isFilled(b) || errs.push(`${p}: 빈 문단입니다`));
  if (!isObj(b) || !oneOf(SECTION_BLOCK_TYPES, b.type))
    return void errs.push(`${p}: 문자열(문단)이거나 type이 ${SECTION_BLOCK_TYPES.join('·')} 중 하나인 객체여야 합니다`);
  const allowed: Record<SectionBlockType, string[]> = {
    p: ['text'],
    list: ['items'],
    steps: ['items'],
    table: ['head', 'rows'],
    callout: ['tone', 'text'],
    pair: ['left', 'right'],
    flow: ['steps'],
    proscons: ['pros', 'cons', 'cost'],
    walkthrough: ['goal', 'need', 'steps', 'done'],
    checklist: ['title', 'items'],
    secret: ['name', 'where', 'never'],
    askswitch: ['title', 'options'],
    tokens: ['sample', 'windowSize'],
    terminal: ['intro', 'files', 'tasks', 'prompt'],
    diagram: [],
  };
  for (const key of Object.keys(b))
    if (key !== 'type' && !allowed[b.type].includes(key)) errs.push(`${p}.${key}: ${b.type} 블록에 모르는 필드예요`);
  switch (b.type) {
    case 'p':
      if (!isFilled(b.text)) errs.push(`${p}.text(문단)가 비어 있습니다`);
      break;
    case 'callout':
      if (!oneOf(CALLOUT_TONES, b.tone)) errs.push(`${p}.tone은 remember(기억할 것)·caution(주의) 중 하나여야 합니다`);
      if (!isFilled(b.text)) errs.push(`${p}.text(강조 한 줄)가 비어 있습니다`);
      break;
    case 'list':
      if (!Array.isArray(b.items) || b.items.length < 2)
        errs.push(`${p}.items(점 목록)는 2개 이상이어야 합니다`);
      else
        b.items.forEach((it, k) => {
          if (isFilled(it)) return;
          if (!isObj(it) || !isFilled(it.head) || !isFilled(it.text) || Object.keys(it).some((key) => key !== 'head' && key !== 'text'))
            errs.push(`${p}.items[${k}]는 글자이거나 { head(굵은 머리말), text(설명) }여야 합니다`);
        });
      break;
    case 'steps':
      if (!isStrArr(b.items) || b.items.length < 2 || !b.items.every(isFilled))
        errs.push(`${p}.items(번호 단계)는 비어 있지 않은 글자 2개 이상이어야 합니다`);
      break;
    case 'table': {
      const cols = isStrArr(b.head) ? b.head.length : 0;
      if (!isStrArr(b.head) || !b.head.every(isFilled) || !inRange(cols, TABLE_COLS))
        errs.push(`${p}.head(머리행)는 비어 있지 않은 글자 ${TABLE_COLS[0]}~${TABLE_COLS[1]}칸이어야 합니다`);
      if (!Array.isArray(b.rows) || b.rows.length === 0) errs.push(`${p}.rows(표 줄)는 1줄 이상이어야 합니다`);
      else
        b.rows.forEach((r, k) => {
          if (!isStrArr(r) || r.length !== cols || !r.every(isFilled))
            errs.push(`${p}.rows[${k}]는 머리행과 같은 ${cols}칸의 비어 있지 않은 글자여야 합니다`);
        });
      break;
    }
    case 'pair':
      for (const side of ['left', 'right'] as const) {
        const v = b[side];
        if (
          !isObj(v) ||
          !isFilled(v.label) ||
          !isFilled(v.title) ||
          !isStrArr(v.items) ||
          !v.items.every(isFilled) ||
          !inRange(v.items.length, PAIR_ITEMS) ||
          Object.keys(v).some((key) => !['label', 'title', 'items'].includes(key))
        )
          errs.push(`${p}.${side}는 { label(작은 머리말), title(굵은 제목), items(비어 있지 않은 글자 ${PAIR_ITEMS[0]}~${PAIR_ITEMS[1]}개) }여야 합니다`);
      }
      break;
    case 'flow':
      if (!isStrArr(b.steps) || !b.steps.every(isFilled) || !inRange(b.steps.length, FLOW_STEPS))
        errs.push(`${p}.steps(흐름 단계)는 비어 있지 않은 글자 ${FLOW_STEPS[0]}~${FLOW_STEPS[1]}개여야 합니다`);
      break;
    case 'proscons':
      for (const side of ['pros', 'cons'] as const) {
        const v = b[side];
        if (!Array.isArray(v) || !inRange(v.length, PROSCONS_ITEMS))
          errs.push(`${p}.${side}(${side === 'pros' ? '좋은 점' : '조심할 점'})는 ${PROSCONS_ITEMS[0]}~${PROSCONS_ITEMS[1]}개 배열이어야 합니다`);
        else
          v.forEach((it, k) => {
            if (!isObj(it) || !isFilled(it.title) || !isFilled(it.body) || !onlyKeys(it, ['title', 'body']))
              errs.push(`${p}.${side}[${k}]는 { title(굵은 한 줄), body(짧은 설명) }이어야 합니다`);
          });
      }
      if (b.cost !== undefined) {
        if (!Array.isArray(b.cost) || !inRange(b.cost.length, COST_ITEMS))
          errs.push(`${p}.cost(한 줄 표)는 쓰려면 ${COST_ITEMS[0]}~${COST_ITEMS[1]}칸 배열이어야 합니다`);
        else
          b.cost.forEach((c, k) => {
            if (!isObj(c) || !isFilled(c.label) || !isFilled(c.value) || !onlyKeys(c, ['label', 'value']))
              errs.push(`${p}.cost[${k}]는 { label(항목 이름), value(값) }이어야 합니다`);
          });
      }
      break;
    case 'walkthrough':
      checkWalkthrough(b, p, errs);
      break;
    case 'checklist':
      if (!isFilled(b.title)) errs.push(`${p}.title(목록 제목)이 비어 있습니다`);
      if (!Array.isArray(b.items) || !inRange(b.items.length, CHECKLIST_ITEMS))
        errs.push(`${p}.items(목록)는 ${CHECKLIST_ITEMS[0]}~${CHECKLIST_ITEMS[1]}개 배열이어야 합니다`);
      else
        b.items.forEach((it, k) => {
          if (!isObj(it) || !isFilled(it.text) || (it.note !== undefined && !isFilled(it.note)) || !onlyKeys(it, ['text', 'note']))
            errs.push(`${p}.items[${k}]는 { text, note?(작은 설명) }이어야 합니다`);
        });
      break;
    case 'secret':
      if (!isFilled(b.name)) errs.push(`${p}.name(키 이름)이 비어 있습니다`);
      for (const side of ['where', 'never'] as const) {
        const v = b[side];
        if (!isStrArr(v) || !v.every(isFilled) || !inRange(v.length, SECRET_ITEMS))
          errs.push(`${p}.${side}(${side === 'where' ? '넣는 곳' : '넣으면 안 되는 곳'})는 비어 있지 않은 글자 ${SECRET_ITEMS[0]}~${SECRET_ITEMS[1]}개여야 합니다`);
      }
      break;
    case 'askswitch':
      if (b.title !== undefined && !isFilled(b.title)) errs.push(`${p}.title(제목)은 쓰려면 비어 있지 않은 글자여야 합니다`);
      if (!Array.isArray(b.options) || !inRange(b.options.length, ASKSWITCH_OPTIONS))
        errs.push(`${p}.options(고를 부탁)는 ${ASKSWITCH_OPTIONS[0]}~${ASKSWITCH_OPTIONS[1]}개 배열이어야 합니다`);
      else {
        b.options.forEach((o, k) => {
          if (
            !isObj(o) ||
            !isFilled(o.label) ||
            !isFilled(o.prompt) ||
            !isFilled(o.answer) ||
            (o.note !== undefined && !isFilled(o.note)) ||
            !onlyKeys(o, ['label', 'prompt', 'answer', 'note'])
          )
            errs.push(`${p}.options[${k}]는 { label(버튼 이름), prompt(보낸 부탁), answer(AI 답 예시), note?(작은 설명) }이어야 합니다`);
        });
        const labels = b.options.map((o) => (isObj(o) ? o.label : undefined));
        if (new Set(labels).size !== labels.length) errs.push(`${p}.options: 버튼 이름(label)이 겹쳐요`);
      }
      break;
    case 'tokens':
      if (!isFilled(b.sample) || b.sample.length > TOKENS_SAMPLE_MAX)
        errs.push(`${p}.sample(처음 글)은 비어 있지 않은 ${TOKENS_SAMPLE_MAX}자 이하 글자여야 합니다`);
      if (
        b.windowSize !== undefined &&
        !(isInt(b.windowSize) && inRange(b.windowSize, TOKENS_WINDOW))
      )
        errs.push(`${p}.windowSize(설명용 창 크기)는 ${TOKENS_WINDOW[0]}~${TOKENS_WINDOW[1]} 정수여야 합니다`);
      break;
    case 'terminal':
      checkTerminal(b, p, errs);
      break;
    default:
      break;
  }
}

const onlyKeys = (o: Obj, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));

/** 연습용 터미널(본문 블록·practice.terminal 공통): intro?·files·tasks·prompt? */
function checkTerminal(t: Obj, p: string, errs: string[]): void {
  if (t.intro !== undefined && !isFilled(t.intro)) errs.push(`${p}.intro(소개)는 비어 있지 않은 글자여야 합니다`);
  if (t.prompt !== undefined && !(isFilled(t.prompt) && t.prompt.length <= 4 && !/\s/.test(t.prompt)))
    errs.push(`${p}.prompt(입력 줄 앞 기호)는 빈칸 없는 4자 이하 글자여야 합니다`);
  if (!isObj(t.files)) errs.push(`${p}.files는 { 경로: 내용 } 객체여야 합니다`);
  else {
    const entries = Object.entries(t.files);
    if (entries.length > TERMINAL_FILES_MAX) errs.push(`${p}.files는 ${TERMINAL_FILES_MAX}개까지예요`);
    for (const [path, v] of entries) {
      if (!validFilePath(path)) errs.push(`${p}.files['${path}']: 경로는 처음 위치 기준 상대 경로여야 해요(/·~·.·..·빈칸 없이, /로 끝나면 빈 폴더)`);
      const okFile =
        path.endsWith('/')
          ? v === ''
          : (isStr(v) && v.length <= TERMINAL_FILE_MAX) ||
            (isObj(v) &&
              onlyKeys(v, ['content', 'output']) &&
              (v.content === undefined || (isStr(v.content) && v.content.length <= TERMINAL_FILE_MAX)) &&
              (v.output === undefined || (isStr(v.output) && v.output.length <= TERMINAL_FILE_MAX)));
      if (!okFile)
        errs.push(`${p}.files['${path}']: 파일은 내용 글자이거나 { content?, output? }(${TERMINAL_FILE_MAX}자 이하), 폴더(/로 끝남)는 빈 글자여야 합니다`);
    }
  }
  if (!Array.isArray(t.tasks) || !inRange(t.tasks.length, TERMINAL_TASKS))
    errs.push(`${p}.tasks(할 일)는 ${TERMINAL_TASKS[0]}~${TERMINAL_TASKS[1]}개 배열이어야 합니다`);
  else
    t.tasks.forEach((k, i) => {
      const at = `${p}.tasks[${i}]`;
      if (!isObj(k) || !isFilled(k.text) || !onlyKeys(k, ['text', 'check']) || !isObj(k.check))
        return void errs.push(`${at}는 { text(할 일), check(조건) }이어야 합니다`);
      for (const e of checkTaskKeys(k.check)) errs.push(`${at}.check: ${e}`);
    });
}

/** 따라 하기(본문 블록·practice.walkthrough 공통): goal·need·steps·done */
function checkWalkthrough(w: Obj, p: string, errs: string[]): void {
  if (!isFilled(w.goal)) errs.push(`${p}.goal(목표 한 줄)이 비어 있습니다`);
  if (!isStrArr(w.need) || !w.need.every(isFilled) || !inRange(w.need.length, WALK_NEED))
    errs.push(`${p}.need(준비물)는 비어 있지 않은 글자 ${WALK_NEED[0]}~${WALK_NEED[1]}개여야 합니다`);
  if (!Array.isArray(w.steps) || !inRange(w.steps.length, WALK_STEPS))
    errs.push(`${p}.steps(단계)는 ${WALK_STEPS[0]}~${WALK_STEPS[1]}개 배열이어야 합니다`);
  else
    w.steps.forEach((s, k) => {
      if (
        !isObj(s) ||
        !isFilled(s.do) ||
        (s.see !== undefined && !isFilled(s.see)) ||
        (s.ifStuck !== undefined && !isFilled(s.ifStuck)) ||
        !onlyKeys(s, ['do', 'see', 'ifStuck'])
      )
        errs.push(`${p}.steps[${k}]는 { do(할 일), see?(이렇게 보이면 성공), ifStuck?(막히면) }이어야 합니다`);
    });
  if (!isFilled(w.done)) errs.push(`${p}.done(끝난 모습)이 비어 있습니다`);
}

/**
 * 형식 3 실습: 공통 steps 2~3개·prompt·check, 선택 byAi 차이 블록. 실습 소개·예시 자료·selfCheck는 쓰지 않아요.
 * walkthrough(선택)는 공통 단계 뒤에 그리는 자세한 따라 하기(준비물 → 단계 → 끝난 모습)예요.
 * terminal(선택)은 따라 하기 앞에 두는 연습용 터미널('먼저 여기서 연습해요')이에요. 그러면 따라 하기는 '내 컴퓨터에서 해 보기' 제목을 달아요.
 */
export type PracticeV3 = Omit<PracticeV2, 'common' | 'material' | 'selfCheck'> & { walkthrough?: Walkthrough; terminal?: TerminalBlock };

export type LessonV3 = {
  format: typeof LESSON_FORMAT_V3;
  id: string;
  module: number;
  title: string;
  /** 이 레슨에서 알게 되는 것 2~4개 */
  learn: string[];
  /** 왜 중요한가요 문단 1~2개. 화면에서는 이름표 없이 제목 바로 아래 도입 문단(첫 문장 굵게)으로 그려요 */
  why: string[];
  /** 부탁 비교(선택): 도입 문단 바로 뒤 두세 줄(넓은 부탁/좁은 부탁처럼 실제로 AI에 보낼 문장) */
  lead_compare?: { rows: LeadCompareRow[] };
  /** 덧붙임(선택): 목차 아래 한 줄. 첫 문장은 진하게, 나머지는 작은 회색 */
  aside?: string;
  sections: LessonSection[];
  /** 자주 하는 실수 0~3개. 0개면 '자주 하는 실수' 칸을 그리지 않아요 */
  mistakes: Mistake[];
  /** 실습(선택): 직접 해 봐야 이해되거나 바로 쓸모가 생길 때만. 없으면 '실습' 칸을 그리지 않아요 */
  practice?: PracticeV3;
  /** 체크(모든 수준 공통) 0~3개. 0개면 '체크' 칸을 그리지 않아요(진도는 끝까지 보면 완료) */
  quiz: QuizItem[];
  terms: string[];
  updates?: LessonUpdate[];
};

export type Lesson = LessonClassic | LessonV3;

/** 형식 3 레슨인가 */
export function isLessonV3(l: Lesson): l is LessonV3 {
  return l.format === LESSON_FORMAT_V3;
}

/** 형식 3 개수 범위 [최소, 최대]. 소제목 수 상한(수준마다 보이는 것 ≤ 4)은 lib/lesson-style.ts가 봐요. */
export const V3_LIMITS = {
  learn: [2, 4],
  why: [1, 2],
  sections: [1, 8],
  mistakes: [0, 3],
  steps: [2, 3],
  quiz: [0, 3],
} as const satisfies Record<string, readonly [number, number]>;

/** major 변경의 summary(바뀐 점 요약) 줄 수 범위 */
export const UPDATE_SUMMARY_MAX = 3;

export const WHY_MIN_LENGTH = 40;
const BANNED_CHOICES = ['모두 정답', '정답 없음'];

// ---------- 작은 도우미 ----------
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const isFilled = (x: unknown): x is string => isStr(x) && x.trim().length > 0;
const isStrArr = (x: unknown): x is string[] => Array.isArray(x) && x.every(isStr);
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
const oneOf = <T extends string>(list: readonly T[], x: unknown): x is T =>
  isStr(x) && (list as readonly string[]).includes(x);

// ---------- 커리큘럼(모듈 목록) ----------
export function validateCurriculum(x: unknown): string[] {
  const errs: string[] = [];
  if (!Array.isArray(x)) return ['커리큘럼은 모듈 배열이어야 합니다'];
  if (x.length !== 10) errs.push(`모듈은 10개여야 합니다(지금 ${x.length}개)`);
  const seen = new Set<number>();
  x.forEach((m, i) => {
    const at = `모듈[${i}]`;
    if (!isObj(m)) {
      errs.push(`${at}: 객체가 아닙니다`);
      return;
    }
    if (!isInt(m.id) || m.id < 1 || m.id > 10) errs.push(`${at}: id는 1~10 정수여야 합니다`);
    else {
      if (seen.has(m.id)) errs.push(`${at}: id ${m.id} 중복`);
      seen.add(m.id);
      if (m.id !== i + 1) errs.push(`${at}: id는 1부터 연속이어야 합니다(기대 ${i + 1}, 실제 ${m.id})`);
    }
    if (!isFilled(m.title)) errs.push(`${at}: title이 비어 있습니다`);
    if (!isFilled(m.summary)) errs.push(`${at}: summary가 비어 있습니다`);
    for (const e of promiseErrors(m.promise)) errs.push(`${at}: ${e}`);
  });
  return errs;
}

// ---------- 레슨 ----------
export function validateLesson(
  x: unknown,
  glossaryIds: Set<string>,
  iconNames?: Set<string>,
): string[] {
  const errs: string[] = [];
  if (!isObj(x)) return ['레슨은 객체여야 합니다'];

  // id·module
  const idMatch = isStr(x.id) ? /^(\d+)-(\d+)$/.exec(x.id) : null;
  if (!idMatch) errs.push("id는 '모듈-번호' 형식(예 '1-1')이어야 합니다");
  if (!isInt(x.module) || x.module < 1 || x.module > 10) errs.push('module은 1~10 정수여야 합니다');
  else if (idMatch && Number(idMatch[1]) !== x.module)
    errs.push(`id '${String(x.id)}'의 앞 숫자가 module(${x.module})과 다릅니다`);
  const at = isStr(x.id) ? x.id : '?';

  if (x.format !== undefined && x.format !== LESSON_FORMAT_V2 && x.format !== LESSON_FORMAT_V3)
    errs.push(`format은 ${LESSON_FORMAT_V2}(새 형식)·${LESSON_FORMAT_V3}(형식 3)이거나 없어야(옛 형식) 합니다`);
  const v2 = x.format === LESSON_FORMAT_V2;
  const v3 = x.format === LESSON_FORMAT_V3;

  if (!isFilled(x.title)) errs.push('title이 비어 있습니다');
  if (v3) checkLessonV3(x, iconNames, errs);
  else {
    if (!isStrArr(x.summary) || x.summary.length !== 3 || !x.summary.every(isFilled))
      errs.push('summary는 비어 있지 않은 문자열 정확히 3줄이어야 합니다');
    if (x.diagram !== undefined) checkDiagram(x.diagram, iconNames, errs);
  }

  // terms
  if (!isStrArr(x.terms)) errs.push('terms는 문자열 배열이어야 합니다');
  else
    for (const t of x.terms)
      if (!glossaryIds.has(t)) errs.push(`terms: 용어사전에 없는 용어 '${t}'`);

  // updates
  if (x.updates !== undefined) {
    if (!Array.isArray(x.updates)) errs.push('updates는 배열이어야 합니다');
    else
      x.updates.forEach((u, i) => {
        if (!isObj(u)) return void errs.push(`updates[${i}]: 객체가 아닙니다`);
        if (!isStr(u.date) || !/^\d{4}-\d{2}-\d{2}$/.test(u.date))
          errs.push(`updates[${i}].date는 'YYYY-MM-DD' 형식이어야 합니다`);
        if (!oneOf(UPDATE_LEVELS, u.level)) errs.push(`updates[${i}].level은 minor·added·major 중 하나여야 합니다`);
        if (!isFilled(u.note)) errs.push(`updates[${i}].note가 비어 있습니다`);
        if (u.level === 'major') {
          if (!isStrArr(u.summary) || u.summary.length < 1 || u.summary.length > UPDATE_SUMMARY_MAX || !u.summary.every(isFilled))
            errs.push(`updates[${i}].summary는 major일 때 비어 있지 않은 문자열 1~${UPDATE_SUMMARY_MAX}줄이어야 합니다`);
        } else if (u.summary !== undefined) errs.push(`updates[${i}].summary는 major에만 씁니다`);
      });
  }

  // byLevel(형식 3은 checkLessonV3가 공통 본문을 봐요)
  if (v3) {
    /* 형식 3에는 byLevel이 없어요 */
  } else if (!isObj(x.byLevel)) errs.push('byLevel이 없거나 객체가 아닙니다');
  else
    for (const lv of LEVELS) {
      const c = x.byLevel[lv];
      if (c === undefined) errs.push(`byLevel.${lv}: 수준 내용이 없습니다`);
      else checkLevel(c, lv, v2, errs);
    }

  return errs.map((e) => `[${at}] ${e}`);
}

const inRange = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max;

/** 형식 3: learn·why·sections·mistakes·practice·quiz. 옛 필드(summary·diagram·byLevel)는 쓰지 않아요. */
function checkLessonV3(x: Obj, iconNames: Set<string> | undefined, errs: string[]): void {
  for (const key of ['summary', 'diagram', 'byLevel'])
    if (x[key] !== undefined)
      errs.push(`${key}: format ${LESSON_FORMAT_V3} 레슨에는 쓰지 않습니다(요약 대신 learn, 도식은 sections 안, 수준 차이는 sections[].levels)`);
  const L = V3_LIMITS;
  const strList = (v: unknown, name: string, range: readonly [number, number], what: string) => {
    if (!isStrArr(v) || !v.every(isFilled) || !inRange(v.length, range))
      errs.push(`${name}(${what})는 비어 있지 않은 문자열 ${range[0]}~${range[1]}개여야 합니다`);
  };
  strList(x.learn, 'learn', L.learn, '이 레슨에서 알게 되는 것');
  strList(x.why, 'why', L.why, '왜 중요한가요 문단');
  if (x.lead_compare !== undefined) checkLeadCompare(x.lead_compare, errs);
  if (x.aside !== undefined && !isFilled(x.aside)) errs.push('aside(덧붙임 한 줄)는 쓰려면 비어 있지 않은 글자여야 합니다');

  if (!Array.isArray(x.sections) || !inRange(x.sections.length, L.sections))
    errs.push(`sections(소제목 본문)는 ${L.sections[0]}~${L.sections[1]}개 배열이어야 합니다`);
  else x.sections.forEach((sec, i) => checkSection(sec, `sections[${i}]`, iconNames, errs));

  if (!Array.isArray(x.mistakes) || !inRange(x.mistakes.length, L.mistakes))
    errs.push(`mistakes(자주 하는 실수)는 ${L.mistakes[0]}~${L.mistakes[1]}개 배열이어야 합니다`);
  else
    x.mistakes.forEach((m, i) => {
      if (!isObj(m) || !isFilled(m.title) || !isFilled(m.body))
        errs.push(`mistakes[${i}]는 { title(굵은 한 줄), body(짧은 설명) }이어야 합니다`);
    });

  if (x.practice !== undefined) checkPracticeV3(x.practice, errs);
  checkQuiz(x.quiz, '', 'v3', errs);
}

/** 형식 3 부탁 비교: rows 2~3줄, 줄마다 label·note·text(비어 있지 않은 글자)·tone(plain·good) */
function checkLeadCompare(v: unknown, errs: string[]): void {
  const p = 'lead_compare';
  if (!isObj(v) || Object.keys(v).some((key) => key !== 'rows')) return void errs.push(`${p}는 { rows: [...] }여야 합니다`);
  if (!Array.isArray(v.rows) || !inRange(v.rows.length, LEAD_COMPARE_ROWS))
    return void errs.push(`${p}.rows는 ${LEAD_COMPARE_ROWS[0]}~${LEAD_COMPARE_ROWS[1]}줄이어야 합니다`);
  v.rows.forEach((r, i) => {
    if (
      !isObj(r) ||
      !isFilled(r.label) ||
      !isFilled(r.note) ||
      !isFilled(r.text) ||
      !oneOf(LEAD_COMPARE_TONES, r.tone) ||
      Object.keys(r).some((key) => !['label', 'note', 'text', 'tone'].includes(key))
    )
      errs.push(`${p}.rows[${i}]는 { label, note, text(비어 있지 않은 글자), tone(plain·good) }이어야 합니다`);
  });
}

function checkSection(sec: unknown, p: string, iconNames: Set<string> | undefined, errs: string[]): void {
  if (!isObj(sec)) return void errs.push(`${p}: 객체가 아닙니다`);
  if (!isFilled(sec.title)) errs.push(`${p}.title(소제목)이 비어 있습니다`);
  if (!Array.isArray(sec.paragraphs) || sec.paragraphs.length === 0)
    errs.push(`${p}.paragraphs는 비어 있지 않은 블록(문단) 배열이어야 합니다`);
  else {
    sec.paragraphs.forEach((b, j) => checkBlock(b, `${p}.paragraphs[${j}]`, errs));
    const marks = sec.paragraphs.filter((b) => isObj(b) && b.type === 'diagram').length;
    if (marks > 1) errs.push(`${p}.paragraphs: 도식 자리({ type: 'diagram' })는 하나만 둡니다(지금 ${marks}개)`);
    if (marks > 0 && sec.diagram === undefined) errs.push(`${p}.paragraphs: 도식 자리가 있는데 ${p}.diagram이 없습니다`);
    if (sec.paragraphs.every((b) => isObj(b) && b.type === 'diagram')) errs.push(`${p}.paragraphs: 도식 자리만 있고 글이 없습니다`);
  }
  if (sec.diagram !== undefined) {
    const mine: string[] = [];
    checkDiagram(sec.diagram, iconNames, mine);
    for (const e of mine) errs.push(`${p}.${e}`);
  }
  if (sec.levels !== undefined) {
    if (!Array.isArray(sec.levels) || sec.levels.length === 0 || !sec.levels.every((lv) => oneOf(LEVELS, lv)))
      errs.push(`${p}.levels는 beginner0·beginner·intermediate·advanced 중 하나 이상이어야 합니다`);
    else if (new Set(sec.levels).size !== sec.levels.length) errs.push(`${p}.levels에 중복이 있습니다`);
  }
  if (sec.terms !== undefined) {
    if (!Array.isArray(sec.terms) || sec.terms.length === 0) errs.push(`${p}.terms는 쓰려면 비어 있지 않은 배열이어야 합니다`);
    else
      sec.terms.forEach((t, j) => {
        if (!isObj(t) || !isFilled(t.word) || !isFilled(t.plain))
          errs.push(`${p}.terms[${j}]는 { word, plain }(용어와 풀이 한 줄)이어야 합니다`);
      });
  }
  for (const key of Object.keys(sec))
    if (!['title', 'paragraphs', 'diagram', 'levels', 'terms'].includes(key)) errs.push(`${p}.${key}: 모르는 필드예요`);
}

/** 형식 3 실습: 공통 steps 2~3개·prompt·check, byAi 차이 블록(선택). common·material·selfCheck는 쓰지 않아요. */
function checkPracticeV3(pr: unknown, errs: string[]): void {
  const p = 'practice';
  if (!isObj(pr)) return void errs.push(`${p}: 객체가 아닙니다`);
  for (const key of ['common', 'material', 'selfCheck'])
    if (pr[key] !== undefined)
      errs.push(`${p}.${key}: format ${LESSON_FORMAT_V3} 실습에는 쓰지 않습니다(공통 단계·프롬프트·확인할 것만)`);
  const steps = pr.steps;
  if (isStrArr(steps) && steps.length > 0 && !inRange(steps.length, V3_LIMITS.steps))
    errs.push(`${p}.steps(공통 단계)는 ${V3_LIMITS.steps[0]}~${V3_LIMITS.steps[1]}개여야 합니다(지금 ${steps.length}개)`);
  if (pr.walkthrough !== undefined) {
    if (!isObj(pr.walkthrough)) errs.push(`${p}.walkthrough는 { goal, need, steps, done } 객체여야 합니다`);
    else {
      checkWalkthrough(pr.walkthrough, `${p}.walkthrough`, errs);
      for (const key of Object.keys(pr.walkthrough))
        if (!['goal', 'need', 'steps', 'done'].includes(key)) errs.push(`${p}.walkthrough.${key}: 모르는 필드예요`);
    }
  }
  if (pr.terminal !== undefined) {
    if (!isObj(pr.terminal)) errs.push(`${p}.terminal은 { files, tasks } 객체여야 합니다`);
    else {
      checkTerminal(pr.terminal, `${p}.terminal`, errs);
      for (const key of Object.keys(pr.terminal))
        if (!['intro', 'files', 'tasks', 'prompt'].includes(key)) errs.push(`${p}.terminal.${key}: 모르는 필드예요`);
    }
  }
  const { walkthrough: _w, terminal: _t, ...rest } = pr;
  checkPracticeV2Body(rest, p, false, errs);
}

function checkDiagram(d: unknown, iconNames: Set<string> | undefined, errs: string[]): void {
  if (!isObj(d)) return void errs.push('diagram은 객체여야 합니다');
  if (!oneOf(DIAGRAM_KINDS, d.kind)) errs.push('diagram.kind는 compare·flow·layers·cycle·screen 중 하나여야 합니다');
  if (!isFilled(d.caption)) errs.push('diagram.caption이 비어 있습니다');
  if (d.kind === 'screen') return checkScreenDiagram(d, errs);
  if (d.rows !== undefined && !isStrArr(d.rows)) errs.push('diagram.rows는 문자열 배열이어야 합니다');
  if (!Array.isArray(d.nodes) || d.nodes.length === 0)
    return void errs.push('diagram.nodes는 비어 있지 않은 배열이어야 합니다');
  d.nodes.forEach((n, i) => {
    const p = `diagram.nodes[${i}]`;
    if (!isObj(n)) return void errs.push(`${p}: 객체가 아닙니다`);
    if (!isFilled(n.icon)) errs.push(`${p}.icon이 비어 있습니다`);
    else if (iconNames && !iconNames.has(n.icon)) errs.push(`${p}.icon: 없는 Phosphor 아이콘 '${n.icon}'`);
    if (!isFilled(n.label)) errs.push(`${p}.label이 비어 있습니다`);
    if (n.note !== undefined && !isStr(n.note)) errs.push(`${p}.note는 문자열이어야 합니다`);
    if (n.row !== undefined && (!isInt(n.row) || n.row < 0)) errs.push(`${p}.row는 0 이상 정수여야 합니다`);
    if (!isInt(n.col) || n.col < 0) errs.push(`${p}.col은 0 이상 정수여야 합니다`);
    if (n.emphasis !== undefined && typeof n.emphasis !== 'boolean') errs.push(`${p}.emphasis는 true/false여야 합니다`);
    if (n.detail !== undefined) {
      if (!isFilled(n.detail)) errs.push(`${p}.detail(누르면 보이는 설명)은 비어 있지 않은 문자열이어야 합니다`);
      else if ([...n.detail].length > DIAGRAM_DETAIL_MAX) errs.push(`${p}.detail은 ${DIAGRAM_DETAIL_MAX}자까지예요(지금 ${[...n.detail].length}자)`);
    }
  });
  // detail이 있는 칸은 버튼이 되므로 이름(label)이 겹치면 안 돼요.
  const seen = new Map<string, number>();
  d.nodes.forEach((n, i) => {
    if (!isObj(n) || n.detail === undefined || !isFilled(n.label)) return;
    const key = n.label.trim();
    const first = seen.get(key);
    if (first !== undefined) errs.push(`diagram.nodes[${i}].label: detail이 있는 nodes[${first}]와 이름 '${key}'이 겹칩니다(누르는 칸 이름은 서로 달라야 해요)`);
    else seen.set(key, i);
  });
}

/** screen 도식: title·areas(2~6칸, 겹침 없음, 격자 4열·5행까지, 이름표 12자까지)·cols(선택). 아이콘·nodes는 쓰지 않아요. */
function checkScreenDiagram(d: Obj, errs: string[]): void {
  const L = SCREEN_LIMITS;
  for (const key of Object.keys(d))
    if (!['kind', 'caption', 'title', 'cols', 'areas'].includes(key)) errs.push(`diagram.${key}: screen 도식에 모르는 필드예요(nodes·rows·icon은 아이콘 도식에만)`);
  if (!isFilled(d.title)) errs.push('diagram.title(화면 위쪽 바 글자)이 비어 있습니다');
  if (!Array.isArray(d.areas) || !inRange(d.areas.length, L.areas))
    return void errs.push(`diagram.areas는 ${L.areas[0]}~${L.areas[1]}개 배열이어야 합니다`);
  const isSpan = (v: unknown) => v === undefined || (isInt(v) && v >= 1);
  const taken = new Map<string, number>();
  let width = 0;
  d.areas.forEach((a, i) => {
    const p = `diagram.areas[${i}]`;
    if (!isObj(a)) return void errs.push(`${p}: 객체가 아닙니다`);
    for (const key of Object.keys(a))
      if (!['label', 'note', 'col', 'row', 'colSpan', 'rowSpan'].includes(key)) errs.push(`${p}.${key}: 모르는 필드예요`);
    if (!isFilled(a.label)) errs.push(`${p}.label(이름표)이 비어 있습니다`);
    else if ([...a.label].length > L.labelMax) errs.push(`${p}.label은 ${L.labelMax}자까지예요(390 화면 칸에 들어가게 — 설명은 note에)`);
    if (!isFilled(a.note)) errs.push(`${p}.note(아래 설명 목록 한 줄)가 비어 있습니다`);
    if (!isInt(a.col) || a.col < 0) errs.push(`${p}.col은 0 이상 정수여야 합니다`);
    if (!isInt(a.row) || a.row < 0) errs.push(`${p}.row는 0 이상 정수여야 합니다`);
    if (!isSpan(a.colSpan)) errs.push(`${p}.colSpan은 1 이상 정수여야 합니다`);
    if (!isSpan(a.rowSpan)) errs.push(`${p}.rowSpan은 1 이상 정수여야 합니다`);
    if (!isInt(a.col) || !isInt(a.row) || !isSpan(a.colSpan) || !isSpan(a.rowSpan)) return;
    const c1 = a.col + ((a.colSpan as number | undefined) ?? 1);
    const r1 = a.row + ((a.rowSpan as number | undefined) ?? 1);
    if (c1 > L.cols) errs.push(`${p}: 화면 틀은 ${L.cols}열까지예요(지금 ${c1}열까지 씀)`);
    if (r1 > L.rows) errs.push(`${p}: 화면 틀은 ${L.rows}행까지예요(지금 ${r1}행까지 씀)`);
    width = Math.max(width, c1);
    for (let c = a.col; c < c1; c++)
      for (let r = a.row; r < r1; r++) {
        const k = `${c},${r}`;
        const other = taken.get(k);
        if (other !== undefined) errs.push(`${p}: areas[${other}]와 자리(열 ${c}, 행 ${r})가 겹칩니다`);
        else taken.set(k, i);
      }
  });
  if (d.cols !== undefined) {
    const [min, max] = L.colWeight;
    if (!Array.isArray(d.cols) || !d.cols.every((w) => isInt(w) && w >= min && w <= max))
      errs.push(`diagram.cols(열 너비 비율)는 ${min}~${max} 정수 배열이어야 합니다`);
    else if (width > 0 && d.cols.length !== width) errs.push(`diagram.cols는 열 수(${width})만큼 있어야 합니다(지금 ${d.cols.length}개)`);
  }
}

function checkLevel(c: unknown, lv: Level, v2: boolean, errs: string[]): void {
  const p = `byLevel.${lv}`;
  if (!isObj(c)) return void errs.push(`${p}: 객체가 아닙니다`);
  if (!isStrArr(c.explain) || c.explain.length === 0 || !c.explain.every(isFilled))
    errs.push(`${p}.explain은 비어 있지 않은 문단 배열이어야 합니다`);
  if (!isFilled(c.misconception)) errs.push(`${p}.misconception이 비어 있습니다`);
  if (v2) checkPracticeV2(c.practice, lv, errs);
  else checkPractice(c.practice, lv, errs);
  checkQuiz(c.quiz, `${p}.`, v2 ? 'v2' : 'legacy', errs);
}

/** 옛·새 형식 공통: check·selfCheck·material·minPlan·load·freeAlt 형식 */
function checkPracticeShared(pr: Obj, p: string, needSelfCheck: boolean, errs: string[]): void {
  if (!isFilled(pr.check)) errs.push(`${p}.check(결과에서 확인·비교할 것)가 비어 있습니다`);
  if (pr.selfCheck !== undefined && !isStrArr(pr.selfCheck)) errs.push(`${p}.selfCheck는 문자열 배열이어야 합니다`);
  if (needSelfCheck) {
    const n = isStrArr(pr.selfCheck) ? pr.selfCheck.filter(isFilled).length : 0;
    if (n < 2) errs.push(`${p}.selfCheck: 숙련자 실습에는 스스로 판단 기준이 2개 이상 필요합니다`);
  }
  if (pr.material !== undefined && !isStr(pr.material)) errs.push(`${p}.material은 문자열이어야 합니다`);
  if (pr.minPlan !== 'free' && pr.minPlan !== 'paid') errs.push(`${p}.minPlan은 free·paid 중 하나여야 합니다`);
  if (pr.load !== 'light' && pr.load !== 'medium' && pr.load !== 'heavy')
    errs.push(`${p}.load는 light·medium·heavy 중 하나여야 합니다`);
  if (pr.freeAlt !== undefined && !isStr(pr.freeAlt)) errs.push(`${p}.freeAlt는 문자열이어야 합니다`);
}

/** none.via 값과, via AI 블록이 paidOnly일 때 none.paidOnly도 true인지 */
function checkNoneVia(byAi: Obj, b: Obj, bp: string, errs: string[]): void {
  if (!oneOf(REAL_AI_IDS, b.via))
    return void errs.push(`${bp}.via는 chatgpt·claude·gemini 중 하나여야 합니다('안 써봄' 학습자가 가입할 AI)`);
  const target = byAi[b.via];
  if (isObj(target) && target.paidOnly === true && b.paidOnly !== true)
    errs.push(`${bp}.paidOnly: via '${b.via}' 블록이 paidOnly이므로 none.paidOnly도 true여야 합니다`);
}

function checkPractice(pr: unknown, lv: Level, errs: string[]): void {
  const p = `byLevel.${lv}.practice`;
  if (!isObj(pr)) return void errs.push(`${p}: 객체가 아닙니다`);
  if (pr.steps !== undefined)
    errs.push(`${p}.steps: 공통 단계는 새 형식(format ${LESSON_FORMAT_V2}) 레슨에서만 씁니다`);
  if (!isFilled(pr.common)) errs.push(`${p}.common이 비어 있습니다`);
  checkPracticeShared(pr, p, lv === 'advanced', errs);

  let anyPaidOnly = false;
  if (!isObj(pr.byAi)) errs.push(`${p}.byAi가 없거나 객체가 아닙니다`);
  else {
    const byAi = pr.byAi;
    for (const ai of AI_IDS) {
      const b = byAi[ai];
      const bp = `${p}.byAi.${ai}`;
      if (!isObj(b)) {
        errs.push(`${bp}: AI별 블록이 없습니다`);
        continue;
      }
      if (!isStrArr(b.steps)) errs.push(`${bp}.steps는 문자열 배열이어야 합니다`);
      if (b.prompt !== undefined && !isStr(b.prompt)) errs.push(`${bp}.prompt는 문자열이어야 합니다`);
      if (b.paidOnly !== undefined && typeof b.paidOnly !== 'boolean') errs.push(`${bp}.paidOnly는 true/false여야 합니다`);
      if (b.paidOnly === true) anyPaidOnly = true;
      if (ai === 'none') checkNoneVia(byAi, b, bp, errs);
      else if (b.via !== undefined) {
        errs.push(`${bp}.via는 none 블록에서만 쓸 수 있습니다`);
      }
    }
  }

  if ((pr.minPlan === 'paid' || anyPaidOnly) && !isFilled(pr.freeAlt))
    errs.push(`${p}.freeAlt: 유료 실습(minPlan 'paid' 또는 paidOnly)에는 무료 대안이 필요합니다`);
}

/** 새 형식 실습: 공통 steps(필수)·prompt·check는 한 번만, byAi는 AI별 차이만(선택) */
function checkPracticeV2(pr: unknown, lv: Level, errs: string[]): void {
  const p = `byLevel.${lv}.practice`;
  if (!isObj(pr)) return void errs.push(`${p}: 객체가 아닙니다`);
  checkPracticeV2Body(pr, p, lv === 'advanced', errs);
}

/** 새 형식·형식 3 공통: 공통 steps·prompt·check와 byAi 차이 블록 */
function checkPracticeV2Body(pr: Obj, p: string, needSelfCheck: boolean, errs: string[]): void {
  if (pr.common !== undefined && !isFilled(pr.common)) errs.push(`${p}.common은 쓰려면 비어 있지 않아야 합니다`);
  if (!isStrArr(pr.steps) || pr.steps.length === 0 || !pr.steps.every(isFilled))
    errs.push(`${p}.steps(공통 단계)는 비어 있지 않은 문자열 배열이어야 합니다`);
  if (pr.prompt !== undefined && !isFilled(pr.prompt)) errs.push(`${p}.prompt는 쓰려면 비어 있지 않아야 합니다`);
  checkPracticeShared(pr, p, needSelfCheck, errs);

  let anyPaidOnly = false;
  if (pr.byAi !== undefined) {
    if (!isObj(pr.byAi)) errs.push(`${p}.byAi는 객체여야 합니다`);
    else {
      const byAi = pr.byAi;
      for (const key of Object.keys(byAi))
        if (!oneOf(AI_IDS, key)) errs.push(`${p}.byAi: 모르는 AI '${key}'`);
      for (const ai of AI_IDS) {
        const b = byAi[ai];
        if (b === undefined) continue;
        const bp = `${p}.byAi.${ai}`;
        if (!isObj(b)) {
          errs.push(`${bp}: 객체가 아닙니다`);
          continue;
        }
        for (const key of Object.keys(b))
          if (!['note', 'steps', 'paidOnly', 'via'].includes(key))
            errs.push(`${bp}.${key}: AI별 블록에는 그 AI에서만 다른 점(note·steps·paidOnly·via)만 씁니다(공통 prompt·check는 practice에 한 번)`);
        if (b.note !== undefined && !isFilled(b.note)) errs.push(`${bp}.note는 쓰려면 비어 있지 않아야 합니다`);
        if (b.steps !== undefined && (!isStrArr(b.steps) || b.steps.length === 0 || !b.steps.every(isFilled)))
          errs.push(`${bp}.steps는 쓰려면 비어 있지 않은 문자열 배열이어야 합니다`);
        if (b.paidOnly !== undefined && typeof b.paidOnly !== 'boolean') errs.push(`${bp}.paidOnly는 true/false여야 합니다`);
        if (b.paidOnly === true) anyPaidOnly = true;
        if (b.note === undefined && b.steps === undefined && b.paidOnly === undefined && b.via === undefined)
          errs.push(`${bp}: 다른 점이 없으면 블록을 두지 않습니다`);
        if (ai === 'none') {
          if (b.via !== undefined) checkNoneVia(byAi, b, bp, errs);
        } else if (b.via !== undefined) errs.push(`${bp}.via는 none 블록에서만 쓸 수 있습니다`);
      }
    }
  }

  if ((pr.minPlan === 'paid' || anyPaidOnly) && !isFilled(pr.freeAlt))
    errs.push(`${p}.freeAlt: 유료 실습(minPlan 'paid' 또는 paidOnly)에는 무료 대안이 필요합니다`);
}

/** 새 형식(format 2) 확인 문제 수 범위. 쉬운 레슨은 줄일 수 있지만 상황 판단(situation)은 꼭 둬요. */
export const QUIZ_V2_MIN = 1;
export const QUIZ_V2_MAX = 3;

function checkQuiz(quiz: unknown, lp: string, kind: 'legacy' | 'v2' | 'v3', errs: string[]): void {
  const p = `${lp}quiz`;
  // 새 형식·형식 3은 종류 규칙이 같고 개수 범위만 달라요(형식 3은 0~3개 — 1개 이상이면 상황 판단 꼭 1개).
  const v2 = kind !== 'legacy';
  const [min, max] = kind === 'v3' ? V3_LIMITS.quiz : kind === 'v2' ? [QUIZ_V2_MIN, QUIZ_V2_MAX] : [3, 3];
  const range = v2 ? `${min}~${max}개` : '정확히 3개';
  if (!Array.isArray(quiz)) return void errs.push(`${p}는 배열이어야 합니다(${range})`);
  if (quiz.length < min || quiz.length > max) errs.push(`${p}는 ${range}여야 합니다(지금 ${quiz.length}개)`);
  const kinds: unknown[] = [];
  quiz.forEach((q, i) => {
    const qp = `${p}[${i}]`;
    if (!isObj(q)) return void errs.push(`${qp}: 객체가 아닙니다`);
    kinds.push(q.kind);
    if (!oneOf(QUIZ_KINDS, q.kind)) errs.push(`${qp}.kind는 situation·misconception·apply 중 하나여야 합니다`);
    if (!isFilled(q.q)) errs.push(`${qp}.q가 비어 있습니다`);
    if (!isStrArr(q.choices)) errs.push(`${qp}.choices는 문자열 배열이어야 합니다`);
    else {
      const ch = q.choices;
      if (ch.length < 3 || ch.length > 4) errs.push(`${qp}: 보기는 3~4개여야 합니다(지금 ${ch.length}개)`);
      if (!ch.every(isFilled)) errs.push(`${qp}: 빈 보기가 있습니다`);
      const norm = ch.map((s) => s.trim());
      if (new Set(norm).size !== norm.length) errs.push(`${qp}: 중복 보기가 있습니다`);
      for (const ban of BANNED_CHOICES)
        if (norm.some((s) => s.replace(/\s/g, '').includes(ban.replace(/\s/g, ''))))
          errs.push(`${qp}: '${ban}' 보기는 쓸 수 없습니다`);
      if (!isInt(q.answer) || q.answer < 0 || q.answer >= ch.length)
        errs.push(`${qp}.answer는 0 이상 ${ch.length} 미만 정수여야 합니다(0부터 셈)`);
    }
    if (!isStr(q.why) || q.why.trim().length < WHY_MIN_LENGTH)
      errs.push(`${qp}.why는 ${WHY_MIN_LENGTH}자 이상이어야 합니다(정답 이유 + 매력적인 오답이 틀린 이유)`);
  });
  // 형식 3은 체크를 두지 않을 수 있어요(0개면 종류 규칙도 없음).
  if (kind === 'v3' && quiz.length === 0) return;
  for (const k of QUIZ_KINDS) {
    const n = kinds.filter((x) => x === k).length;
    // 옛 형식: 세 종류 하나씩. 새 형식: 종류마다 많아야 1개, 상황 판단은 꼭 1개.
    if (v2 ? n > 1 || (k === 'situation' && n !== 1) : n !== 1)
      errs.push(`${p}: kind '${k}'는 ${v2 && k !== 'situation' ? '많아야 1개' : '정확히 1개'}여야 합니다(지금 ${n}개)`);
  }
}
