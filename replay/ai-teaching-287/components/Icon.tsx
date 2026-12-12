import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICON_PACKAGE, iconAssetPath, type IconWeight } from '../lib/diagram-icons';

// Phosphor 아이콘(@phosphor-icons/core, MIT)을 빌드 때 읽어 인라인 SVG로 그립니다.
// 서버 컴포넌트 전용. 이모지·유니코드 기호를 아이콘 대신 쓰지 않습니다.
// 이름 → 파일 경로 변환은 lib/diagram-icons.ts(순수 함수, 테스트 대상)가 맡아요.

export type { IconWeight };

const cache = new Map<string, string>();

function load(name: string, weight: IconWeight): string {
  const rel = iconAssetPath(name, weight);
  let svg = cache.get(rel);
  if (!svg) {
    const file = join(process.cwd(), 'node_modules', ICON_PACKAGE, rel);
    svg = readFileSync(file, 'utf8')
      .replace(/^<svg[^>]*>/, '')
      .replace(/<\/svg>\s*$/, '');
    cache.set(rel, svg);
  }
  return svg;
}

export function Icon({ name, weight = 'regular', className }: { name: string; weight?: IconWeight; className?: string }) {
  return (
    <svg
      viewBox="0 0 256 256"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
      dangerouslySetInnerHTML={{ __html: load(name, weight) }}
    />
  );
}
