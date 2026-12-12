// 홈 '배울 순서' 장마다 레슨 목록(시안 A)의 그림(훅 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요.
// 상태(펼침)와 진도 읽기는 HomeLessons.tsx(클라이언트)가 해요. 펼침 상태는 저장하지 않아요.
// - 접힌 상태: 처음 HOME_LESSONS_VISIBLE(3)개만, 그 아래 '나머지 N개 레슨' 단추(aria-expanded·aria-controls)
// - 펼친 상태: 전부, 단추는 '접기'
// - marks가 있으면 본 레슨은 흐리게(data-seen), 이어서 할 레슨은 굵게(aria-current="step")

import { createElement as h, Fragment, type ReactNode } from 'react';
import { HOME_LESSONS_VISIBLE, type HomeLesson, type HomeLessonMarks } from '../lib/home.ts';
import { lessonNumber } from '../lib/lesson-page.ts';
import { UI_TEXT, chapterLabel, moreLessonsText } from '../lib/ui-text.ts';

export type HomeLessonsViewProps = {
  module: number;
  lessons: readonly HomeLesson[];
  expanded: boolean;
  onToggle?: () => void;
  marks?: HomeLessonMarks | null;
  /** 레슨 링크 그리기(앱은 next/link, 테스트는 기본 <a>) */
  renderLink?: (href: string, props: { className: string; 'aria-current'?: 'step' }, children: ReactNode) => ReactNode;
  caretDown?: ReactNode;
  caretUp?: ReactNode;
};

const t = UI_TEXT.home;
const plainLink: NonNullable<HomeLessonsViewProps['renderLink']> = (href, props, children) => h('a', { href, ...props }, children);

/** 레슨 목록(ol)의 id — 단추의 aria-controls가 가리켜요. */
export function lessonListId(module: number): string {
  return `home-lessons-${module}`;
}

export function HomeLessonsView({ module, lessons, expanded, onToggle, marks, renderLink = plainLink, caretDown, caretUp }: HomeLessonsViewProps) {
  const rest = Math.max(0, lessons.length - HOME_LESSONS_VISIBLE);
  const shown = expanded || rest === 0 ? lessons : lessons.slice(0, HOME_LESSONS_VISIBLE);
  const listId = lessonListId(module);
  return h(
    Fragment,
    null,
    h(
      'ol',
      { className: 'ml-list', id: listId },
      shown.map((l) => {
        const current = marks?.current === l.id;
        const seen = !current && !!marks?.seen.has(l.id);
        return h(
          'li',
          { key: l.id, 'data-lesson': l.id, 'data-seen': seen ? '' : undefined },
          renderLink(
            `/learn/${l.id}`,
            { className: current ? 'ml-link is-current' : 'ml-link', ...(current ? { 'aria-current': 'step' as const } : {}) },
            h(
              Fragment,
              null,
              h('span', { className: 'ml-n' }, lessonNumber(l.id)),
              h('span', { className: 'ml-t' }, l.title),
              current ? h('span', { className: 'sr-only' }, ` (${t.lessonCurrent})`) : null,
              seen ? h('span', { className: 'sr-only' }, ` (${t.lessonSeen})`) : null,
            ),
          ),
        );
      }),
    ),
    rest > 0
      ? h(
          'button',
          {
            type: 'button',
            className: 'ml-more',
            'aria-expanded': expanded,
            'aria-controls': listId,
            'data-more': rest,
            onClick: onToggle,
          },
          h('span', { className: 'sr-only' }, `${chapterLabel(module)} `),
          expanded ? t.collapseLessons : moreLessonsText(rest),
          expanded ? caretUp : caretDown,
        )
      : null,
  );
}
