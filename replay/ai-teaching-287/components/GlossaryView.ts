// 용어 화면(/glossary)의 그림(훅 없음). JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요.
// 상태(장·검색어)는 GlossaryList.tsx(클라이언트)가 들고, 거르기는 lib/glossary-page.ts가 해요(서버 호출 없음).
// 정적 HTML에는 '모든 장 · 검색어 없음' 상태 — 용어 전체가 들어가요.

import { createElement as h, type ChangeEvent, type ReactNode } from 'react';
import { ALL_MODULES, filterGlossary, type GlossaryEntry, type GlossaryFilter } from '../lib/glossary-page.ts';
import { UI_TEXT, chapterLabel, glossaryCountText } from '../lib/ui-text.ts';

export type GlossaryViewProps = {
  entries: readonly GlossaryEntry[];
  modules: readonly number[];
  filter: GlossaryFilter;
  onModule?: (module: number) => void;
  onQuery?: (query: string) => void;
  /** 레슨 링크 그리기(앱은 next/link, 테스트는 기본 <a>) */
  renderLink?: (href: string, children: ReactNode) => ReactNode;
};

const t = UI_TEXT.glossary;
const plainLink = (href: string, children: ReactNode) => h('a', { href }, children);

export function GlossaryView({ entries, modules, filter, onModule, onQuery, renderLink = plainLink }: GlossaryViewProps) {
  const shown = filterGlossary(entries, filter);
  return h(
    'div',
    { className: 'gl' },
    h(
      'div',
      { className: 'gl-filter', role: 'search' },
      h(
        'div',
        { className: 'gl-field gl-module' },
        h('label', { htmlFor: 'gl-module' }, t.filterLabel),
        h(
          'select',
          {
            id: 'gl-module',
            value: String(filter.module),
            onChange: (e: ChangeEvent<HTMLSelectElement>) => onModule?.(Number(e.currentTarget.value)),
          },
          h('option', { value: String(ALL_MODULES) }, t.allModules),
          ...modules.map((m) => h('option', { key: m, value: String(m) }, chapterLabel(m))),
        ),
      ),
      h(
        'div',
        { className: 'gl-field gl-q' },
        h('label', { htmlFor: 'gl-q' }, t.searchLabel),
        h('input', {
          id: 'gl-q',
          type: 'search',
          value: filter.query,
          placeholder: t.searchPlaceholder,
          autoComplete: 'off',
          enterKeyHint: 'search',
          onChange: (e: ChangeEvent<HTMLInputElement>) => onQuery?.(e.currentTarget.value),
        }),
      ),
    ),
    h('p', { className: 'gl-count', role: 'status', 'data-glossary-count': shown.length }, glossaryCountText(shown.length, entries.length)),
    shown.length === 0
      ? h('p', { className: 'gl-empty' }, t.empty)
      : h(
          'dl',
          { className: 'gl-list' },
          ...shown.map((e) =>
            h(
              'div',
              { key: e.id, className: 'gl-item', id: `term-${e.id}`, 'data-term': e.id },
              h('dt', null, h('span', { className: 'gl-word' }, e.word), h('span', { className: 'gl-ch' }, chapterLabel(e.module))),
              h('dd', { className: 'gl-short' }, e.short),
              h('dd', { className: 'gl-ana' }, e.analogy),
              e.lesson
                ? h(
                    'dd',
                    { className: 'gl-from' },
                    h('span', null, t.firstLesson),
                    renderLink(`/learn/${e.lesson.id}`, `${UI_TEXT.lesson.label} ${e.lesson.number} ${e.lesson.title}`),
                  )
                : null,
            ),
          ),
        ),
  );
}
