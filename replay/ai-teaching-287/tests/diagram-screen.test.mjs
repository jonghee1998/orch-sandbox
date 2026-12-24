// 안내 도식 'screen'(가짜 화면 틀 + 번호 설명 목록): 스키마(validateLesson)·배치 계산(screenLayout)·그리기 규칙(Diagram.tsx 소스)·CSS.
// 실제 화면 캡처·로고 대신 화면 구조만 단순하게 그려요(사진·생성 이미지·브랜드 그림 금지). 화면 검사(npm run screens)는 5-3을 390·1280에서 열어 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCREEN_LIMITS, isScreenDiagram, validateLesson } from '../lib/curriculum.ts';
import { diagramIconPaths } from '../lib/diagram-icons.ts';
import { diagramMode, screenLayout } from '../lib/diagram-layout.ts';
import { lessonStyleProblems, v3StructureProblems } from '../lib/lesson-style.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ICONS = loadIconNames();
const GLOSSARY = new Set(['server']);
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음. 실제: ${JSON.stringify(errs)}`);

/** 지어낸 화면(형식 확인용) — 위쪽 바 + 왼쪽 목록 + 오른쪽 위아래 두 칸 */
const screen = () => ({
  kind: 'screen',
  caption: '가짜 화면 구조',
  title: '예시 화면',
  cols: [1, 2],
  areas: [
    { label: '목록', note: '왼쪽 목록이에요.', col: 0, row: 0, rowSpan: 2 },
    { label: '본문', note: '오른쪽 위 본문이에요.', col: 1, row: 0 },
    { label: '아래 칸', note: '오른쪽 아래 칸이에요.', col: 1, row: 1 },
  ],
});
const withScreen = (mutate = () => {}) => {
  const l = goodV3();
  const d = screen();
  mutate(d);
  l.sections[1].diagram = d;
  return validateLesson(l, GLOSSARY, ICONS);
};

test('screen 도식이 든 형식 3 레슨은 스키마·분량·구조 검사를 통과하고, 도식 하나로 센다', () => {
  assert.deepEqual(withScreen(), []);
  const l = goodV3();
  l.sections[1].diagram = screen();
  assert.deepEqual(lessonStyleProblems(l), []);
  assert.deepEqual(v3StructureProblems(l), []);
  assert.ok(isScreenDiagram(screen()));
  assert.equal(diagramMode('screen'), 'screen');
  assert.deepEqual(diagramIconPaths(screen()), [], '아이콘을 쓰지 않아요');
});

test('screen 스키마: title·areas(2~6칸)·이름표(12자까지)·note 필수, 겹침·격자 크기·cols 비율 검사, 아이콘 도식 필드 금지', () => {
  hasError(withScreen((d) => (d.title = ' ')), /diagram\.title/);
  hasError(withScreen((d) => (d.areas = d.areas.slice(0, 1))), /areas는 2~6개/);
  hasError(withScreen((d) => d.areas.push(...Array.from({ length: 4 }, (_, i) => ({ label: `칸${i}`, note: '설명', col: 2, row: i })))), /areas는 2~6개/);
  hasError(withScreen((d) => (d.areas[0].label = '')), /areas\[0\]\.label/);
  hasError(withScreen((d) => (d.areas[0].label = '열세 글자가 넘는 아주 긴 이름표')), /12자까지/);
  hasError(withScreen((d) => delete d.areas[1].note), /areas\[1\]\.note/);
  hasError(withScreen((d) => (d.areas[1].col = -1)), /areas\[1\]\.col/);
  hasError(withScreen((d) => (d.areas[1].row = 'a')), /areas\[1\]\.row/);
  hasError(withScreen((d) => (d.areas[1].colSpan = 0)), /colSpan/);
  hasError(withScreen((d) => (d.areas[1].rowSpan = 1.5)), /rowSpan/);
  hasError(withScreen((d) => (d.areas[2].row = 0)), /areas\[0\]와 자리|areas\[1\]와 자리/);
  hasError(withScreen((d) => (d.areas[1].colSpan = SCREEN_LIMITS.cols)), /4열까지/);
  hasError(withScreen((d) => (d.areas[0].rowSpan = SCREEN_LIMITS.rows + 1)), /5행까지/);
  hasError(withScreen((d) => (d.cols = [1])), /열 수\(2\)만큼/);
  hasError(withScreen((d) => (d.cols = [1, 7])), /cols\(열 너비 비율\)/);
  hasError(withScreen((d) => (d.nodes = [])), /diagram\.nodes: screen 도식에 모르는 필드/);
  hasError(withScreen((d) => (d.areas[0].icon = 'laptop')), /areas\[0\]\.icon: 모르는 필드/);
  hasError(withScreen((d) => (d.kind = 'photo')), /compare·flow·layers·cycle·screen/);
  // cols는 선택이에요.
  assert.deepEqual(withScreen((d) => delete d.cols), []);
});

test('screenLayout: 번호는 areas 순서(1부터), 격자 자리(1부터 시작하는 CSS 줄 번호)와 열 비율', () => {
  const out = screenLayout(screen());
  assert.equal(out.cols, 2);
  assert.equal(out.rows, 2);
  assert.equal(out.colTemplate, 'minmax(0, 1fr) minmax(0, 2fr)');
  assert.deepEqual(
    out.slots.map((s) => [s.mark, s.area.label, s.gridColumn, s.gridRow]),
    [
      [1, '목록', '1 / span 1', '1 / span 2'],
      [2, '본문', '2 / span 1', '1 / span 1'],
      [3, '아래 칸', '2 / span 1', '2 / span 1'],
    ],
  );
  // cols가 없거나 열 수와 다르면 같은 너비
  assert.equal(screenLayout({ areas: screen().areas }).colTemplate, 'minmax(0, 1fr) minmax(0, 1fr)');
  assert.equal(screenLayout({ cols: [1, 2, 3], areas: screen().areas }).colTemplate, 'minmax(0, 1fr) minmax(0, 1fr)');
});

test('Diagram.tsx: screen은 화면 틀(aria-hidden) + 번호 설명 <ol>, 아이콘·그린 도형·외부 그림 없이 글자만', () => {
  const src = read('components/Diagram.tsx');
  const body = src.slice(src.indexOf('function Screen('), src.indexOf('function List('));
  assert.ok(body.length > 0, 'Screen 컴포넌트');
  assert.match(body, /className="scr" aria-hidden="true"/, '화면 틀은 그림이라 화면 읽기에서 빼요');
  assert.match(body, /<ol className="scr-list">/, '뜻은 번호 목록으로 전해요');
  assert.match(body, /s\.area\.note/);
  assert.doesNotMatch(body, /<Icon|<img|<svg|https?:\/\//, '아이콘·이미지·외부 그림 없음');
});

test('CSS: screen 도식은 기존 토큰만 쓰고, 1023px 이하에서는 칸 안 번호·이름표를 위아래로 쌓는다', () => {
  const css = read('app/globals.css');
  const start = css.indexOf('.dg-screen {');
  const end = css.indexOf('.cap {', start);
  const block = css.slice(start, end);
  assert.ok(block.includes('.scr-grid') && block.includes('.scr-area') && block.includes('.scr-list'));
  assert.doesNotMatch(block, /#[0-9a-f]{3,6}\b|rgba?\(/i, '새 색 없이 토큰(var(--…))만');
  const mobile = css.slice(css.indexOf('@media (max-width: 1023px)', start));
  assert.match(mobile.slice(0, mobile.indexOf('\n}\n')), /\.scr-area \{\s*flex-direction: column;/);
});

test('실제 레슨의 screen 도식(5-3)은 형식 검사를 통과하고, 칸마다 설명이 있다', () => {
  const l = JSON.parse(read('content/lessons/5/5-3.json'));
  const d = l.sections.find((s) => s.diagram?.kind === 'screen')?.diagram;
  assert.ok(d, '5-3 screen 도식');
  const out = screenLayout(d);
  assert.equal(out.slots.length, d.areas.length);
  assert.ok(out.cols <= SCREEN_LIMITS.cols && out.rows <= SCREEN_LIMITS.rows);
  for (const a of d.areas) assert.ok(a.note.length >= 10, a.label);
});
