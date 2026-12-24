// Phosphor 아이콘 이름 → @phosphor-icons/core 안의 SVG 파일 경로. 순수 TypeScript(파일 읽기 없음).
// 실제 파일 읽기는 components/Icon.tsx(빌드 때)가 하고, 파일 존재 확인은 tests/diagram-icons.test.mjs가 해요.

import type { Diagram, IconDiagram } from './curriculum.ts';

/** 아이콘을 읽는 npm 패키지(MIT). 런타임 외부 요청 없이 빌드 때 인라인해요. */
export const ICON_PACKAGE = '@phosphor-icons/core';

export type IconWeight = 'regular' | 'duotone' | 'bold' | 'light' | 'fill';

/** Phosphor 아이콘 이름 형식(소문자·숫자·하이픈). 경로 조작('../')을 막아요. */
export function isIconName(name: unknown): name is string {
  return typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
}

/**
 * 패키지 루트 기준 SVG 경로. 예: ('chef-hat','duotone') → 'assets/duotone/chef-hat-duotone.svg',
 * ('arrow-right','regular') → 'assets/regular/arrow-right.svg'. 이름 형식이 틀리면 예외.
 */
export function iconAssetPath(name: string, weight: IconWeight = 'duotone'): string {
  if (!isIconName(name)) throw new Error(`잘못된 아이콘 이름: ${String(name)}`);
  const file = weight === 'regular' ? `${name}.svg` : `${name}-${weight}.svg`;
  return `assets/${weight}/${file}`;
}

/** 도식이 쓰는 모든 아이콘의 duotone 파일 경로(중복 없음, 처음 나온 순서) */
export function diagramIconPaths(diagram: Diagram | Pick<IconDiagram, 'nodes'>): string[] {
  // screen(안내 도식)은 아이콘 없이 회색 상자와 글자로만 그려요.
  if (!('nodes' in diagram)) return [];
  return [...new Set(diagram.nodes.map((n) => iconAssetPath(n.icon, 'duotone')))];
}
