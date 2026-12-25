// 내용 변경 표시의 그림(훅·fetch 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요.
// - LessonNoticeView: 레슨 제목 아래 '업데이트됨' 작은 표시 또는 '다시 보기 권장'과 바뀐 점 요약
// - HomeNewsView: 홈 '새 소식' 상자(새로 생긴 레슨 목록)
// 판정은 lib/lesson-updates.ts(순수 함수), 데이터 읽기는 LessonUpdateNotice.tsx·HomeNews.tsx(클라이언트)가 해요.

import { createElement as h, type ReactElement, type ReactNode } from 'react';
import { koDate, type LessonNotice, type NewsItem } from '../lib/lesson-updates.ts';
import { lessonNumber } from '../lib/lesson-page.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { displayUnverified } from '../lib/unverified.ts';

const t = UI_TEXT.updates;
const shown = (s: string) => displayUnverified(s).text;

export function LessonNoticeView({ notice }: { notice: LessonNotice }): ReactElement | null {
  if (notice.kind === 'none') return null;
  if (notice.kind === 'updated') {
    return h(
      'p',
      { className: 'upd-tag', 'data-lesson-notice': 'updated', 'data-update-level': notice.level },
      h('b', null, t.updated),
      h('span', { 'aria-hidden': 'true' }, ' · '),
      h('time', { dateTime: notice.date }, koDate(notice.date)),
      h('span', { className: 'sr-only' }, ` ${t.updatedLabel}`),
    );
  }
  return h(
    'section',
    { className: 'upd-review', 'data-lesson-notice': 'review', 'aria-labelledby': 'upd-review-title' },
    h('h2', { id: 'upd-review-title' }, t.reviewTitle),
    h('p', { className: 'upd-review-lede' }, t.reviewLede),
    ...notice.changes.map((c, i) =>
      h(
        'div',
        { key: `${c.date}-${i}`, className: 'upd-change' },
        h('time', { dateTime: c.date }, koDate(c.date)),
        h('ul', null, ...c.summary.map((line, j) => h('li', { key: j }, shown(line)))),
      ),
    ),
  );
}

export type LinkRenderer = (href: string, className: string, children: ReactNode[]) => ReactElement;
const plainLink: LinkRenderer = (href, className, children) => h('a', { href, className }, ...children);

export function HomeNewsView({
  items,
  titles,
  arrow,
  link = plainLink,
}: {
  items: NewsItem[];
  titles: Record<string, string>;
  arrow?: ReactNode;
  link?: LinkRenderer;
}): ReactElement | null {
  if (items.length === 0) return null;
  return h(
    'section',
    { className: 'news', 'aria-labelledby': 'news-title', 'data-home-news': items.length },
    h('h2', { id: 'news-title' }, t.newsTitle),
    h('p', { className: 'news-lede' }, t.newsLede),
    h(
      'ul',
      null,
      ...items.map((n) =>
        h(
          'li',
          { key: n.lessonId, 'data-news-lesson': n.lessonId },
          h(
            'div',
            { className: 'news-what' },
            h('b', null, `${UI_TEXT.lesson.label} ${lessonNumber(n.lessonId)} ${titles[n.lessonId] ?? ''}`.trim()),
            h('p', null, shown(n.note)),
            h('time', { dateTime: n.date }, koDate(n.date)),
          ),
          link(`/learn/${n.lessonId}`, 'news-go', [t.newsOpen, arrow ?? null]),
        ),
      ),
    ),
  );
}
