// 아이콘 도식 칸 detail(누르면 펼쳐지는 자세한 설명): 스키마(validateLesson → checkDiagram)·말투·분량 검사 수집.
// 내용은 형식 확인용으로 지어낸 것만 써요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIAGRAM_DETAIL_MAX, validateLesson } from '../lib/curriculum.ts';
import { lessonStyleProblems, v3StructureProblems } from '../lib/lesson-style.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';
// 말투 판정 함수는 tests/tone.test.mjs 것을 그대로 써요(가져오면 그 파일의 테스트도 이 파일 안에서 한 번 더 돌아요).
import { findFormalEndings } from './tone.test.mjs';

const ICONS = loadIconNames();
const GLOSSARY = new Set(['server']);
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음. 실제: ${JSON.stringify(errs)}`);

const DETAIL_A = '내 컴퓨터에 있는 파일 그대로예요. AI가 고쳐도 이 파일은 바뀌지 않아요.';
const DETAIL_B = '올릴 때 만들어진 복사본이에요. AI는 이 복사본만 읽어요.';

/** 픽스처 goodV3의 flow 도식(소제목 1) 칸에 detail을 넣은 레슨 */
const withDetail = (mutate = () => {}) => {
  const l = goodV3();
  const nodes = l.sections[1].diagram.nodes;
  nodes[0].detail = DETAIL_A;
  nodes[1].detail = DETAIL_B;
  mutate(l.sections[1].diagram, l);
  return l;
};
const errsOf = (l) => validateLesson(l, GLOSSARY, ICONS);

test('detail이 있는 아이콘 도식은 형식 3 레슨에서 스키마·분량·구조 검사를 통과한다', () => {
  const l = withDetail();
  assert.deepEqual(errsOf(l), []);
  assert.deepEqual(lessonStyleProblems(l), []);
  assert.deepEqual(v3StructureProblems(l), []);
  // 한 칸에만 있어도, 없어도 괜찮아요(없으면 누를 수 없는 칸).
  assert.deepEqual(errsOf(withDetail((d) => delete d.nodes[1].detail)), []);
  assert.deepEqual(errsOf(goodV3()), []);
});

test('상한은 120자이고 경계값은 통과, 넘으면 오류', () => {
  assert.equal(DIAGRAM_DETAIL_MAX, 120);
  assert.deepEqual(errsOf(withDetail((d) => (d.nodes[0].detail = '가'.repeat(DIAGRAM_DETAIL_MAX - 1) + '요'))), []);
  hasError(errsOf(withDetail((d) => (d.nodes[0].detail = '가'.repeat(DIAGRAM_DETAIL_MAX) + '요'))), /nodes\[0\]\.detail은 120자까지/);
});

test('빈 detail·공백만·문자열 아님은 오류', () => {
  hasError(errsOf(withDetail((d) => (d.nodes[0].detail = ''))), /nodes\[0\]\.detail/);
  hasError(errsOf(withDetail((d) => (d.nodes[1].detail = '   '))), /nodes\[1\]\.detail/);
  hasError(errsOf(withDetail((d) => (d.nodes[0].detail = 3))), /nodes\[0\]\.detail/);
  hasError(errsOf(withDetail((d) => (d.nodes[0].detail = ['배열']))), /nodes\[0\]\.detail/);
});

test('detail이 있는 칸끼리 label이 겹치면 오류, detail 없는 칸과 겹치는 것은 괜찮다', () => {
  hasError(errsOf(withDetail((d) => (d.nodes[1].label = d.nodes[0].label))), /nodes\[1\]\.label: .*nodes\[0\].*겹칩니다/);
  // 앞뒤 공백만 다른 이름도 같은 이름으로 봐요.
  hasError(errsOf(withDetail((d) => (d.nodes[1].label = ` ${d.nodes[0].label} `))), /겹칩니다/);
  const ok = errsOf(
    withDetail((d) => {
      delete d.nodes[1].detail;
      d.nodes[1].label = d.nodes[0].label;
    }),
  );
  assert.ok(!ok.some((e) => /겹칩니다/.test(e)), JSON.stringify(ok));
});

test('screen 도식 areas에 detail을 넣으면 모르는 필드 오류', () => {
  const l = goodV3();
  l.sections[1].diagram = {
    kind: 'screen',
    caption: '가짜 화면 구조',
    title: '예시 화면',
    areas: [
      { label: '목록', note: '왼쪽 목록이에요.', col: 0, row: 0, detail: '누르면 보이는 설명이에요.' },
      { label: '본문', note: '오른쪽 본문이에요.', col: 1, row: 0 },
    ],
  };
  hasError(errsOf(l), /areas\[0\]\.detail: 모르는 필드/);
});

test('detail 글도 학습자용 글로 수집된다: 합니다체는 말투 검사, 금지 표현은 분량·금지 표현 검사가 잡는다', () => {
  // tests/tone.test.mjs는 레슨 JSON의 모든 문자열(prompt 제외)을 훑어요 — 같은 방식으로 훑어 detail이 걸리는지 봐요.
  const walk = (node, path, out) => {
    if (typeof node === 'string') out.push([path, node]);
    else if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${path}[${i}]`, out));
    else if (node && typeof node === 'object')
      for (const [k, v] of Object.entries(node)) if (k !== 'prompt') walk(v, path ? `${path}.${k}` : k, out);
  };
  const toneHits = (l) => {
    const out = [];
    walk(l, '', out);
    return out.filter(([, t]) => findFormalEndings(t).length > 0).map(([p]) => p);
  };
  assert.deepEqual(toneHits(withDetail()), []);
  const formal = withDetail((d) => (d.nodes[0].detail = '내 컴퓨터에 있는 원본 파일입니다.'));
  assert.deepEqual(toneHits(formal), ['sections[1].diagram.nodes[0].detail']);

  const banned = withDetail((d) => (d.nodes[1].detail = '짜잔, 복사본이 생겨요.'));
  assert.ok(lessonStyleProblems(banned).some((e) => e.includes('detail') && e.includes('짜잔')), JSON.stringify(lessonStyleProblems(banned)));
  const bang = withDetail((d) => (d.nodes[1].detail = '복사본이 생겨요!'));
  assert.ok(lessonStyleProblems(bang).length > 0, '느낌표도 잡아야 해요');
});
