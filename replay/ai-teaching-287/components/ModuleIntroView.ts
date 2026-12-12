// 홈 '배울 순서'·내 진도 '장별 진도'의 장 소개(훅 없음): 장 제목, '이 장을 마치면 할 수 있는 것' 한 문장(promise),
// 그 아래 작은 회색 한 줄 '레슨 N개 · 약 M분'. 주제 목록(summary)은 화면에 보여 주지 않아요.
// JSX 없이 createElement로 써서 npm test(node)가 바로 렌더해 확인해요. 진도 막대(ModuleCount)는 children으로 받아요.

import { createElement as h, type ReactNode } from 'react';
import type { Module } from '../lib/curriculum.ts';
import { chapterMeta, type ModuleStats } from '../lib/home.ts';

export function ModuleIntroView({
  module,
  stats,
  children,
}: {
  module: Module;
  stats?: ModuleStats;
  children?: ReactNode;
}) {
  return h(
    'div',
    { className: 'what' },
    h('h3', null, module.title),
    h('p', { className: 'promise' }, module.promise),
    stats ? h('p', { className: 'mmeta' }, chapterMeta(stats.lessons, stats.minutes)) : null,
    children,
  );
}
