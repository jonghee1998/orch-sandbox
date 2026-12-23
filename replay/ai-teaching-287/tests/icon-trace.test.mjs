// 요청마다 그리는 화면도 Phosphor SVG를 읽을 수 있게 배포 묶음에 넣는지 확인해요(Vercel ENOENT 재발 방지).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('next.config: 모든 경로에 Icon이 쓰는 굵기 다섯 가지(하단 탭 지금 칸은 fill) SVG를 배포 묶음에 넣어요', () => {
  const src = readFileSync('next.config.ts', 'utf8');
  assert.match(src, /'\/\*\*':\s*\[/);
  for (const w of ['regular', 'duotone', 'bold', 'light', 'fill']) {
    assert.ok(src.includes(`./node_modules/@phosphor-icons/core/assets/${w}/*.svg`), w);
  }
  const types = readFileSync('lib/diagram-icons.ts', 'utf8');
  assert.match(types, /export type IconWeight = 'regular' \| 'duotone' \| 'bold' \| 'light' \| 'fill';/);
});
