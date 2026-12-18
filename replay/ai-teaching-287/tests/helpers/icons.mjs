// 설치된 @phosphor-icons/core에서 아이콘 이름 집합을 만든다(테스트 전용).
// lib/는 node_modules를 읽지 않으므로, 아이콘 존재 검사는 이 집합을 넘길 때만 한다.
import { icons } from '@phosphor-icons/core';

/** @returns {Set<string>} Phosphor 아이콘 이름(예: 'chef-hat') */
export function loadIconNames() {
  return new Set(icons.map((i) => i.name));
}
