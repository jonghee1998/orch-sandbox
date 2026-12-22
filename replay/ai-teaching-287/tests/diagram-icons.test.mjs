// 아이콘 도식: 이름 → duotone 파일 경로 변환과, 레슨이 쓰는 아이콘 파일이 실제로 있는지 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_PACKAGE, isIconName, iconAssetPath, diagramIconPaths } from '../lib/diagram-icons.ts';
import {
  compareLayout,
  diagramLabel,
  diagramMode,
  flowNodes,
  listNodes,
  trackTemplate,
} from '../lib/diagram-layout.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { bareV2, goodV2 } from './helpers/lesson-v2.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PKG = join(ROOT, 'node_modules', ICON_PACKAGE);
const LESSON_DIR = join(ROOT, 'content', 'lessons');

const LESSONS = readdirSync(LESSON_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) =>
    readdirSync(join(LESSON_DIR, d.name))
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(LESSON_DIR, d.name, f), 'utf8'))),
  );

test('이름 → 경로: duotone은 -duotone 접미사, regular는 접미사 없음', () => {
  assert.equal(iconAssetPath('chef-hat'), 'assets/duotone/chef-hat-duotone.svg');
  assert.equal(iconAssetPath('chef-hat', 'duotone'), 'assets/duotone/chef-hat-duotone.svg');
  assert.equal(iconAssetPath('arrow-right', 'regular'), 'assets/regular/arrow-right.svg');
  assert.equal(iconAssetPath('arrow-right', 'light'), 'assets/light/arrow-right-light.svg');
});

test('잘못된 아이콘 이름은 경로로 바꾸지 않는다', () => {
  for (const bad of ['', '../x', 'Chef-Hat', 'a/b', 'a--b', '-a', 'a-', 'a b', 'x.svg', null, 3]) {
    assert.equal(isIconName(bad), false, String(bad));
    assert.throws(() => iconAssetPath(bad));
  }
  assert.equal(isIconName('paper-plane-tilt'), true);
});

/** 도식이 있는 레슨. 옛 형식은 도식이 필수, 새 형식(format 2)은 선택이에요(있으면 형식과 관계없이 아래 검사를 받아요). */
// 도식을 둔 새 형식 픽스처도 같은 검사 경로에 넣어요(도식은 실제 레슨 것을 빌려요 — compare가 있으면 compare, 없으면 남은 옛 형식 도식).
// 5·6·7장을 형식 3으로 옮기면서 실제 compare 도식 레슨이 없어졌어요.
// 1~10장을 모두 형식 3으로 옮겨 실제 옛 형식 레슨이 없어졌어요. 옛 형식 화면·검사 경로는 옮기기 전 10-1을 떠 둔 픽스처로 봐요.
const LEGACY_FIXTURE = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'legacy-lesson-10-1.json'), 'utf8'));
const BORROWED_DIAGRAM = (LESSONS.find((l) => l.diagram?.kind === 'compare') ?? LESSONS.find((l) => l.diagram) ?? LEGACY_FIXTURE)?.diagram;
const V2_WITH_DIAGRAM = { ...goodV2(), id: '1-8', diagram: BORROWED_DIAGRAM };
const WITH_DIAGRAM = [...LESSONS, LEGACY_FIXTURE, V2_WITH_DIAGRAM].filter((l) => l.diagram);

test('옛 형식 레슨에는 도식이 있고, 새 형식은 도식을 생략할 수 있다', () => {
  for (const lesson of [...LESSONS, LEGACY_FIXTURE]) if (lesson.format === undefined) assert.ok(lesson.diagram, `${lesson.id}: diagram 없음`);
  // 도식 없는 새 형식 픽스처는 아래 도식 검사 대상에서 빠지기만 하고 오류가 나지 않아요.
  assert.ok(V2_WITH_DIAGRAM.diagram && WITH_DIAGRAM.includes(V2_WITH_DIAGRAM), '도식 있는 새 형식도 검사 대상');
  for (const fx of [goodV2(), bareV2()]) {
    assert.equal(fx.diagram, undefined);
    assert.ok(![...LESSONS, fx].filter((l) => l.diagram).includes(fx));
  }
});

test('모든 레슨(개수는 content/lessons에서)의 도식 아이콘이 설치된 duotone 파일로 바뀌고 그 파일이 있다', () => {
  assert.ok(LESSONS.length >= 13, `레슨 ${LESSONS.length}개`);
  const names = loadIconNames();
  let count = 0;
  for (const lesson of WITH_DIAGRAM) {
    for (const node of lesson.diagram.nodes) {
      const rel = iconAssetPath(node.icon);
      assert.match(rel, /^assets\/duotone\/[a-z0-9-]+-duotone\.svg$/);
      assert.ok(existsSync(join(PKG, rel)), `${lesson.id}: ${node.icon} → ${rel} 파일 없음`);
      assert.ok(names.has(node.icon), `${lesson.id}: ${node.icon}은 Phosphor 이름 목록에 없음`);
      count++;
    }
    const paths = diagramIconPaths(lesson.diagram);
    assert.equal(paths.length, new Set(lesson.diagram.nodes.map((n) => n.icon)).size);
  }
  assert.ok(count > 0);
});

test('도식 컴포넌트가 쓰는 화살표 아이콘(light)도 설치돼 있다', () => {
  assert.ok(existsSync(join(PKG, iconAssetPath('arrow-right', 'light'))));
});

test('도식 컴포넌트에는 외부 URL·손으로 그린 SVG path가 없다', () => {
  for (const f of ['components/Diagram.tsx', 'components/Icon.tsx']) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /https?:\/\//, `${f}: 외부 URL`);
    assert.doesNotMatch(src, /<(path|circle|rect|line|polyline|polygon|ellipse)\b/, `${f}: 직접 그린 SVG 도형`);
    assert.doesNotMatch(src, /\bd=["'{]/, `${f}: path 데이터`);
  }
  const diagramSrc = readFileSync(join(ROOT, 'components/Diagram.tsx'), 'utf8');
  assert.match(diagramSrc, /weight="duotone"/, '도식 아이콘은 duotone');
  assert.match(diagramSrc, /aria-hidden="true"/);
});

test('도식 종류: compare·flow는 전용 배치, layers·cycle은 목록', () => {
  assert.equal(diagramMode('compare'), 'compare');
  assert.equal(diagramMode('flow'), 'flow');
  assert.equal(diagramMode('layers'), 'list');
  assert.equal(diagramMode('cycle'), 'list');
});

test('compareLayout: 열 단위로 묶고, 강조 칸이 있는 열을 강조한다', () => {
  const d = {
    rows: ['비유', '실제'],
    nodes: [
      { icon: 'a', label: 'A0', row: 0, col: 0 },
      { icon: 'b', label: 'B0', row: 0, col: 1 },
      { icon: 'c', label: 'A1', row: 1, col: 0 },
      { icon: 'd', label: 'B1', row: 1, col: 1, emphasis: true },
      { icon: 'e', label: 'C1', row: 1, col: 2 },
    ],
  };
  const out = compareLayout(d);
  assert.deepEqual(out.rowLabels, ['비유', '실제']);
  assert.equal(out.columns.length, 3);
  assert.deepEqual(out.columns.map((c) => c.cells.map((n) => n?.label ?? null)), [
    ['A0', 'A1'],
    ['B0', 'B1'],
    [null, 'C1'],
  ]);
  assert.deepEqual(out.columns.map((c) => c.emphasis), [false, true, false]);
});

test('compareLayout: rows가 없으면 node.row로 행 수를 정하고 빈 이름을 둔다', () => {
  const out = compareLayout({ nodes: [{ icon: 'a', label: 'x', col: 0 }, { icon: 'b', label: 'y', row: 2, col: 1 }] });
  assert.deepEqual(out.rowLabels, ['', '', '']);
  assert.equal(out.columns[1].cells[2].label, 'y');
});

test('실제 compare 레슨은 모두 행 이름이 있고 열마다 칸이 찬다', () => {
  for (const lesson of WITH_DIAGRAM.filter((l) => l.diagram.kind === 'compare')) {
    const out = compareLayout(lesson.diagram);
    assert.ok(out.rowLabels.every(Boolean), lesson.id);
    const placed = out.columns.flatMap((c) => c.cells).filter(Boolean).length;
    assert.equal(placed, lesson.diagram.nodes.length, `${lesson.id}: 자리가 겹친 노드`);
  }
});

test('flowNodes·listNodes: col(그리고 row) 순서로 정렬', () => {
  const nodes = [
    { icon: 'a', label: 'c2', col: 2 },
    { icon: 'b', label: 'c0', col: 0 },
    { icon: 'c', label: 'c1', col: 1 },
  ];
  assert.deepEqual(flowNodes({ nodes }).map((n) => n.label), ['c0', 'c1', 'c2']);
  const layered = [
    { icon: 'a', label: 'r1c0', row: 1, col: 0 },
    { icon: 'b', label: 'r0c1', row: 0, col: 1 },
    { icon: 'c', label: 'r0c0', row: 0, col: 0 },
  ];
  assert.deepEqual(listNodes({ nodes: layered }).map((n) => n.label), ['r0c0', 'r0c1', 'r1c0']);
});

test('trackTemplate·diagramLabel', () => {
  assert.equal(trackTemplate(2, '1fr', '32px'), '1fr 32px 1fr');
  assert.equal(trackTemplate(1, '1fr', '32px'), '1fr');
  assert.equal(trackTemplate(0, '1fr', '32px'), '1fr');
  assert.equal(diagramLabel('1-3'), '도식 1.3');
  assert.equal(diagramLabel(), '도식');
});
