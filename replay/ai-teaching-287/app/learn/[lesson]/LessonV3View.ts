// 레슨 형식 3(format 3) 본문의 그림(훅 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 순서를 확인해요.
// 확정 구성: docs/content/LESSON_V3_EXEMPLAR.md · 작성 기준: docs/CONTENT_GUIDE.md · 파일 모양: docs/LESSON_FORMAT.md
// 화면 기준: docs/design/README.md '레슨 본문 v3'(시안 docs/design/comp-lesson-v3.html) · DESIGN.md '레슨 형식 3'
//
// 그리는 순서(제목 h1과 그 아래 메타 한 줄(LessonMeta)은 page가 그려요)
//   도입 문단(why — 이름표 없이, 첫 문장 굵게) → 부탁 비교(lead_compare, 있을 때만) → 목차(소제목 링크, 소제목 2개 이상일 때만) → 덧붙임(aside, 있을 때만)
//   → 소제목 본문(도식은 그 소제목 안) → 자주 하는 실수(있을 때만) → 실습(있을 때만) → 체크(있을 때만)
// '이 레슨에서 알게 되는 것'·'왜 중요한가요' 칸 이름은 그리지 않아요. learn 목록은 목차가 대신해요.
// 소제목 본문은 블록 목록이에요(문자열 = 문단): p 문단(첫 문장 굵게) · list 점 목록 · steps 번호 단계 ·
//   table 표(머리행 + 2~5열, 좁은 화면은 줄마다 카드) · callout 강조 한 줄(옅은 면 + 첫 문장 굵게) ·
//   pair 두 칸 비교 · flow 흐름(단계 이름 사이 가는 화살표) · proscons 장단점 두 칸 + 한 줄 표 ·
//   walkthrough 따라 하기(준비물 → 단계 → 끝난 모습) · checklist 준비물 목록(체크 상자 모양, 저장 안 함) ·
//   secret 시크릿 키 넣는 곳·넣으면 안 되는 곳 · askswitch 부탁 바꿔 보기(AskSwitch — 클라이언트, 고르면 보낸 부탁·AI 답 예시가 바뀜) ·
//   tokens 토큰 쪼개 보기(TokenSplit — 클라이언트, 토크나이저는 이 블록이 나올 때만 동적 import) ·
//   terminal 연습용 터미널(Terminal — 클라이언트, 브라우저 안 가짜 터미널 + 할 일 목록. 실습 칸 practice.terminal은 practiceExtra) ·
//   diagram 도식 자리. 도식 자리 블록이 없으면 도식은 블록들 아래에 그려요.
// 형식 3에는 3줄 요약·알아두기·예시 자료 칸이 없어요.
// 수준별 차이는 소제목의 levels(그 수준에서만 보임)와 왕초보용 용어 풀이 한 줄(v3Sections)뿐이에요.
//
// 클라이언트·서버 부품은 자리(slot)로 받아요:
// - diagrams: 소제목 원래 자리(index) → 도식(서버에서 그린 Diagram)
// - stuck: '이해 안 돼요' 버튼 줄(FeedbackButton)
// - practice: '실습'(PracticeSection — 고른 AI 하나·탭·'지금 ○○ 기준이에요' 한 줄). 레슨에 practice가 없으면 넘기지 않아요.
// - quiz: '체크'(QuizSection)

import { createElement as h, Fragment, type ReactNode } from 'react';
import type { LessonV3, Level, PairSide, ProsCons, SecretBlock, SectionBlock, Walkthrough } from '../../../lib/curriculum.ts';
import { emphasizeFirst, v3MetaLine, v3Sections } from '../../../lib/lesson-view.ts';
import { UI_TEXT } from '../../../lib/ui-text.ts';
import { displayUnverified } from '../../../lib/unverified.ts';
import { AskSwitch } from './AskSwitch.ts';
import { TokenSplit } from './TokenSplit.ts';
import { Terminal } from './Terminal.ts';

const T = UI_TEXT.lessonV3;
/** 그릴 때만 TODO 표시를 지워요(원본은 그대로). */
const u = (s: string) => displayUnverified(s).text;

// Phosphor arrow-down·arrow-right light(@phosphor-icons/core, MIT)의 path를 그대로 옮긴 상수.
// components/Icon.tsx는 node:fs로 읽는 서버 전용이라 클라이언트에서도 그리는 이 본문은 상수를 써요. 같은지는 tests/lesson-v3-render.test.mjs가 확인해요.
export const ARROW_DOWN_LIGHT_PATH =
  'M204.24,148.24l-72,72a6,6,0,0,1-8.48,0l-72-72a6,6,0,0,1,8.48-8.48L122,201.51V40a6,6,0,0,1,12,0V201.51l61.76-61.75a6,6,0,0,1,8.48,8.48Z';
export const ARROW_RIGHT_LIGHT_PATH =
  'M220.24,132.24l-72,72a6,6,0,0,1-8.48-8.48L201.51,134H40a6,6,0,0,1,0-12H201.51L139.76,60.24a6,6,0,0,1,8.48-8.48l72,72A6,6,0,0,1,220.24,132.24Z';

const icon = (d: string, key?: string) =>
  h('svg', { key, viewBox: '0 0 256 256', fill: 'currentColor', 'aria-hidden': 'true', focusable: 'false' }, h('path', { d }));

/** 두 칸 비교: 이 글자 수보다 긴 제목·항목이 있으면 좁은 화면(767px 이하)에서 세로로 접어요 */
export const PAIR_STACK_CHARS = 12;

export type LessonV3ViewProps = {
  lesson: LessonV3;
  level: Level;
  /** 소제목 원래 자리(index) → 도식 */
  diagrams?: Readonly<Record<number, ReactNode>>;
  stuck?: ReactNode;
  practice?: ReactNode;
  quiz?: ReactNode;
};

/** 제목 바로 아래 메타 한 줄('<장 제목> · 읽는 데 N분 · 실습 있음|없음'). page가 h1 다음에 그려요. */
export function LessonMeta({ lesson, chapter }: { lesson: LessonV3; chapter: string }): ReactNode {
  return h('p', { className: 'v3-meta' }, v3MetaLine(lesson, chapter));
}

function head(id: string, text: string): ReactNode {
  return h('div', { className: 'sec' }, h('h2', { id }, text));
}

/** 첫 문장 굵게(글 안 **굵게** 표시가 있으면 그것을 따라요). whole이면 한 문장뿐일 때 전체를 굵게. */
function emph(text: string, whole = false): ReactNode[] {
  return emphasizeFirst(u(text), whole).map((p, i) => (p.strong ? h('strong', { key: i }, p.text) : p.text));
}

const para = (text: string, key: number) => h('p', { key }, ...emph(text));

/** 소제목 목차의 링크 대상(소제목 h2 id) */
export const sectionTitleId = (index: number) => `sec-${index}-title`;

/** 이 글자 수보다 긴 글이 있는지(두 칸 블록을 좁은 화면에서 세로로 접을지) */
const anyLong = (texts: string[]) => texts.some((t) => u(t).length > PAIR_STACK_CHARS);

/** 장단점: 두 칸 '좋은 점·조심할 점'(pair 결 — 굵은 윗선·가는 세로선, 아이콘 상자 없음) + 아래 한 줄 표(cost) */
function prosCons(b: ProsCons, key?: number): ReactNode {
  const side = (title: string, items: ProsCons['pros'], cls: string) =>
    h(
      'div',
      { className: cls },
      h('p', { className: 'v3-pc-h' }, title),
      h('ul', null, ...items.map((it, i) => h('li', { key: i }, h('b', null, u(it.title)), ' ', h('span', null, u(it.body))))),
    );
  return h(
    'div',
    { key, className: 'v3-pc' },
    h('div', { className: 'v3-pc-cols' }, side(T.pros, b.pros, 'v3-pc-pros'), side(T.cons, b.cons, 'v3-pc-cons')),
    b.cost && b.cost.length > 0
      ? h(
          'dl',
          { className: 'v3-pc-cost', 'aria-label': T.cost },
          ...b.cost.map((c, i) => h('div', { key: i }, h('dt', null, u(c.label)), h('dd', null, u(c.value)))),
        )
      : null,
  );
}

/** 따라 하기: 목표 한 줄 → 준비물 목록 → 번호 단계(아래 작은 회색 줄 '이렇게 보이면 성공'·'막히면') → 끝난 모습. 실습 칸 안에서도 써요. */
export function walkthroughView(w: Walkthrough, key?: number): ReactNode {
  const sub = (cls: string, label: string, text: string | undefined) =>
    text ? h('p', { className: `v3-wt-sub ${cls}` }, h('b', null, label), ' ', u(text)) : null;
  return h(
    'div',
    { key, className: 'v3-wt' },
    h('p', { className: 'v3-wt-goal' }, ...emph(w.goal, true)),
    h('div', { className: 'v3-wt-need' }, h('p', { className: 'v3-wt-h' }, T.need), h('ul', null, ...w.need.map((n, i) => h('li', { key: i }, u(n))))),
    h(
      'ol',
      { className: 'v3-wt-steps', 'aria-label': T.walkSteps },
      ...w.steps.map((s, i) =>
        h('li', { key: i }, h('p', { className: 'v3-wt-do' }, u(s.do)), sub('v3-wt-see', T.see, s.see), sub('v3-wt-stuck', T.ifStuck, s.ifStuck)),
      ),
    ),
    h('p', { className: 'v3-wt-done' }, h('b', null, T.done), ' ', u(w.done)),
  );
}

/**
 * 실습 칸 안 공통 단계 뒤에 둘 것: 연습용 터미널이 있으면 '먼저 여기서 연습해요' + 터미널 → '내 컴퓨터에서 해 보기' + 따라 하기,
 * 없으면 따라 하기만(제목 없이 — 예전 그대로). 둘 다 없으면 null.
 */
export function practiceExtra(practice: LessonV3['practice']): ReactNode {
  if (!practice) return null;
  const { terminal, walkthrough } = practice;
  if (!terminal) return walkthrough ? walkthroughView(walkthrough) : null;
  return h(
    Fragment,
    null,
    h('h3', { className: 'v3-pr-h' }, T.terminal.tryHere),
    h(Terminal, { block: terminal }),
    walkthrough ? h('h3', { className: 'v3-pr-h' }, T.terminal.tryMine) : null,
    walkthrough ? walkthroughView(walkthrough) : null,
  );
}

/** 시크릿 키: 키 이름 + 두 칸 '넣는 곳·넣으면 안 되는 곳'(pair 결) */
function secretView(b: SecretBlock, key: number): ReactNode {
  const side = (title: string, items: string[], cls: string) =>
    h('div', { className: cls }, h('p', { className: 'v3-secret-h' }, title), h('ul', null, ...items.map((it, i) => h('li', { key: i }, u(it)))));
  return h(
    'div',
    { key, className: 'v3-secret' },
    h('p', { className: 'v3-secret-name' }, h('code', null, u(b.name))),
    h(
      'div',
      { className: anyLong([...b.where, ...b.never]) ? 'v3-secret-cols v3-secret-stack' : 'v3-secret-cols' },
      side(T.secretWhere, b.where, 'v3-secret-where'),
      side(T.secretNever, b.never, 'v3-secret-never'),
    ),
  );
}

function pairSide(side: PairSide, cls: string): ReactNode {
  return h(
    'div',
    { className: cls },
    h('p', { className: 'v3-pair-k' }, u(side.label)),
    h('p', { className: 'v3-pair-t' }, u(side.title)),
    h('ul', null, ...side.items.map((it, i) => h('li', { key: i }, u(it)))),
  );
}

/** 소제목 본문 블록 하나. diagram 자리는 서버가 그린 도식(없으면 아무것도 안 그려요). */
function block(b: SectionBlock, key: number, diagram: ReactNode): ReactNode {
  if (typeof b === 'string') return para(b, key);
  switch (b.type) {
    case 'p':
      return para(b.text, key);
    case 'list':
      return h(
        'ul',
        { key, className: 'v3-list' },
        ...b.items.map((it, i) => h('li', { key: i }, ...(typeof it === 'string' ? [u(it)] : [h('b', null, u(it.head)), ' ', u(it.text)]))),
      );
    case 'steps':
      return h('ol', { key, className: 'v3-steps' }, ...b.items.map((it, i) => h('li', { key: i }, u(it))));
    case 'table': {
      // 첫 칸은 줄 머리(th scope=row). 좁은 화면에서는 줄마다 카드로 접히고, 나머지 칸은 data-label(머리행 이름)을 앞에 보여요.
      const head = b.head.map(u);
      return h(
        'div',
        { key, className: 'v3-table' },
        h(
          'table',
          null,
          h('thead', null, h('tr', null, ...head.map((c, i) => h('th', { key: i, scope: 'col' }, c)))),
          h(
            'tbody',
            null,
            ...b.rows.map((r, i) =>
              h(
                'tr',
                { key: i },
                ...r.map((c, j) => (j === 0 ? h('th', { key: j, scope: 'row' }, u(c)) : h('td', { key: j, 'data-label': head[j] }, u(c)))),
              ),
            ),
          ),
        ),
      );
    }
    case 'callout':
      // 머리말 없이 옅은 면 + 첫 문장 굵게. '주의'는 면 색(미색)으로 나누고 스크린 리더에는 앞말로 알려요.
      return h(
        'p',
        { key, className: `v3-callout v3-callout-${b.tone}` },
        b.tone === 'caution' ? h('span', { className: 'sr-only' }, `${T.callout.caution}: `) : null,
        ...emph(b.text, true),
      );
    case 'pair': {
      const long = [b.left, b.right].some((s) => [s.title, ...s.items].some((t) => u(t).length > PAIR_STACK_CHARS));
      return h(
        'div',
        { key, className: long ? 'v3-pair v3-pair-stack' : 'v3-pair' },
        pairSide(b.left, 'v3-pair-out'),
        pairSide(b.right, 'v3-pair-in'),
      );
    }
    case 'flow':
      return h(
        'ol',
        { key, className: 'v3-flow' },
        ...b.steps.map((s, i) => h('li', { key: i }, i > 0 ? icon(ARROW_RIGHT_LIGHT_PATH) : null, h('span', null, u(s)))),
      );
    case 'proscons':
      return prosCons(b, key);
    case 'walkthrough':
      return walkthroughView(b, key);
    case 'checklist':
      // 체크 상자 모양(꾸밈)이지만 누르거나 저장하지 않아요 — 그냥 목록이에요.
      return h(
        'div',
        { key, className: 'v3-cl' },
        h('p', { className: 'v3-cl-t' }, u(b.title)),
        h(
          'ul',
          null,
          ...b.items.map((it, i) =>
            h(
              'li',
              { key: i },
              h('span', { className: 'v3-cl-box', 'aria-hidden': 'true' }),
              h('span', null, u(it.text), it.note ? h('small', null, u(it.note)) : null),
            ),
          ),
        ),
      );
    case 'secret':
      return secretView(b, key);
    case 'askswitch':
      return h(AskSwitch, { key, block: b });
    case 'tokens':
      return h(TokenSplit, { key, block: b });
    case 'terminal':
      return h(Terminal, { key, block: b });
    case 'diagram':
      return diagram ?? null;
    default:
      return null;
  }
}

export function LessonV3View({ lesson, level, diagrams, stuck, practice, quiz }: LessonV3ViewProps): ReactNode {
  const sections = v3Sections(lesson, level);
  const rows = lesson.lead_compare?.rows ?? [];
  return h(
    'div',
    { className: 'lv3' },
    h(
      'div',
      { className: 'v3-intro' },
      // 도입 문단: 첫 문단은 첫 문장 굵게, 둘째 문단은 그대로
      ...lesson.why.map((p, i) => h('p', { key: `w${i}`, className: 'v3-lead' }, ...(i === 0 ? emph(p, true) : [u(p)]))),
      rows.length > 0
        ? h(
            'div',
            { className: 'v3-ask' },
            ...rows.map((r, i) =>
              h(
                'div',
                { key: i, className: `v3-ask-row v3-ask-${r.tone}` },
                h('p', { className: 'v3-ask-who' }, h('span', null, u(r.label)), ' ', h('span', { className: 'v3-ask-note' }, u(r.note))),
                h('p', { className: 'v3-ask-q' }, u(r.text)),
              ),
            ),
          )
        : null,
      // 목차는 소제목이 둘 이상일 때만(하나면 바로 아래라 목차가 할 일이 없어요)
      sections.length > 1
        ? h(
            'nav',
            { className: 'v3-toc', 'aria-label': T.toc },
            h(
              'ol',
              null,
              ...sections.map(({ index, section }) =>
                h('li', { key: index }, h('a', { href: `#${sectionTitleId(index)}` }, h('span', null, u(section.title)), icon(ARROW_DOWN_LIGHT_PATH))),
              ),
            ),
          )
        : null,
      lesson.aside ? h('p', { className: 'v3-aside' }, ...emph(lesson.aside, true)) : null,
    ),
    ...sections.map(({ index, section }) =>
      h(
        'section',
        { key: `s${index}`, className: 'v3-sec', 'aria-labelledby': sectionTitleId(index) },
        head(sectionTitleId(index), u(section.title)),
        ...section.paragraphs.map((b, i) => block(b, i, diagrams?.[index])),
        section.paragraphs.some((b) => typeof b !== 'string' && b.type === 'diagram') ? null : (diagrams?.[index] ?? null),
        section.terms && section.terms.length > 0
          ? h(
              'ul',
              { className: 'v3-terms', 'aria-label': T.termLabel },
              ...section.terms.map((t, i) => h('li', { key: i }, h('b', null, u(t.word)), ' ', u(t.plain))),
            )
          : null,
      ),
    ),
    // 자주 하는 실수가 없으면 칸을 그리지 않고 '이해 안 돼요' 줄만 본문 끝에 둬요.
    lesson.mistakes.length > 0
      ? h(
          'section',
          { className: 'v3-mistakes', 'aria-labelledby': 'mistakes-title' },
          head('mistakes-title', T.mistakes),
          h(
            'ul',
            null,
            ...lesson.mistakes.map((m, i) => h('li', { key: i }, h('b', null, u(m.title)), ' ', u(m.body))),
          ),
          stuck ?? null,
        )
      : stuck
        ? h('div', { className: 'v3-stuck' }, stuck)
        : null,
    practice ?? null,
    // 체크가 없는 레슨(quiz 0개)은 '체크' 칸을 그리지 않아요. 진도는 끝까지 보면 완료예요(LessonTracker).
    lesson.quiz.length > 0 ? (quiz ?? null) : null,
  );
}
