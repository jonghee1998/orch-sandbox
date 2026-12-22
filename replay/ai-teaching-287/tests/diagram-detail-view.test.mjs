// 아이콘 도식 칸 detail 펼치기 화면: 서버 출력(components/Diagram.tsx)·첫 렌더/펼친 뒤 그림(DiagramExploreView)·상태 전이.
// 기준 HTML(tests/fixtures/diagram-baseline.json)은 이 기능을 넣기 전 Diagram.tsx가 tests/helpers/diagram-samples.mjs 도식을 그린 결과예요.
// Diagram.tsx(JSX)는 tests/helpers/tsx.mjs로 바꿔 불러와요. 내용은 형식 확인용으로 지어낸 것만 써요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DiagramCell, DiagramExplore, DiagramExploreFrame } from '../components/DiagramExplore.ts';
import { DiagramCellView, DiagramExploreView, detailExpanded, detailItems, toggleDetail } from '../components/DiagramExploreView.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { SAMPLES, renderDiagram } from './helpers/diagram-samples.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const BASE = JSON.parse(read('tests/fixtures/diagram-baseline.json'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const count = (s, re) => (s.match(re) ?? []).length;

const D1 = '내가 쓴 부탁이에요. 짧아도 괜찮아요.';
const D3 = '받은 답이에요. 틀릴 수도 있으니 한 번 더 읽어요.';
/** flow 도식의 첫 칸·셋째 칸에만 detail */
const flowWithDetail = () => {
  const d = clone(SAMPLES.flow);
  d.nodes[0].detail = D1;
  d.nodes[2].detail = D3;
  return d;
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('detail 없는 도식(compare·flow·layers·cycle)과 screen 도식의 HTML은 바꾸기 전과 같다', async () => {
  for (const [kind, d] of Object.entries(SAMPLES)) {
    assert.equal(await renderDiagram(d), BASE[kind], `${kind} 도식 HTML이 바뀌었어요`);
  }
});

test('서버 출력(=첫 렌더): detail 글이 모두 목록에 있고, 버튼·안내·설명 칸은 없다', async () => {
  for (const kind of ['compare', 'flow', 'layers', 'cycle']) {
    const d = clone(SAMPLES[kind]);
    d.nodes.forEach((n, i) => (n.detail = `${n.label} 칸 설명 ${i}번이에요.`));
    const html = await renderDiagram(d);
    for (const n of d.nodes) assert.ok(html.includes(`<dt>${n.label}</dt><dd>${n.detail}</dd>`), `${kind}: ${n.label} 설명 없음`);
    assert.doesNotMatch(html, /<button/);
    assert.ok(!html.includes(UI_TEXT.diagram.detailHint));
    assert.doesNotMatch(html, /aria-expanded|aria-controls|dg-detail"/);
  }
});

test('서버 출력은 기준 HTML에서 detail 칸만 span으로 바꾸고, 캡션 바로 앞에 mounted=false 목록을 넣은 것과 같다', async () => {
  const d = flowWithDetail();
  const html = await renderDiagram(d);
  const items = detailItems(d);
  const list = renderToStaticMarkup(h(DiagramExploreView, { state: { mounted: false, open: null, panelId: 'x', items } }));
  assert.match(list, /^<dl class="dg-dl">/);
  // 기준 flow HTML에서 칸 0·2를 span으로(칸 1은 그대로 div)
  let i = 0;
  const cells = BASE.flow.replace(/<div class="dg-cell">([\s\S]*?<\/span>)<\/div>/g, (m, inner) =>
    [0, 2].includes(i++) ? `<span class="dg-cell">${inner}</span>` : m,
  );
  const expected = cells.replace('<figcaption', `${list}<figcaption`);
  assert.equal(html, expected);
  assert.equal(count(html, /<div class="dg-cell">/g), 1, 'detail 없는 칸은 예전 그대로 div');
  assert.equal(count(html, /<span class="dg-cell">/g), 2);
});

test('클라이언트 래퍼(DiagramExplore)의 첫 렌더는 mounted=false 그림과 같다(하이드레이션 일치)', () => {
  const items = detailItems(flowWithDetail());
  const body = h('div', { className: 'dg' }, h(DiagramCell, { index: 0 }, h('span', { className: 'dg-cell' }, '부탁')));
  const first = renderToStaticMarkup(h(DiagramExplore, { items }, body));
  const view = renderToStaticMarkup(h(DiagramExploreFrame, { state: { mounted: false, open: null, panelId: 'p', items } }, body));
  assert.equal(first, view);
  assert.doesNotMatch(first, /<button|id=/);
});

/** mounted=true 상태로 도식 몸통(칸 3개, detail은 0·2만)을 그려요 */
const liveHtml = (open) => {
  const items = detailItems(flowWithDetail());
  const state = { mounted: true, open, panelId: 'dg-p', items, onPick: () => {} };
  // 서버 Diagram.tsx처럼: detail 있는 칸만 DiagramCell로 감싸요
  const body = h(
    'ol',
    null,
    h('li', null, h(DiagramCell, { index: 0 }, h('span', { className: 'dg-cell' }, h('b', null, '부탁')))),
    h('li', null, h('div', { className: 'dg-cell' }, h('b', null, '생각'))),
    h('li', null, h(DiagramCell, { index: 2 }, h('span', { className: 'dg-cell' }, h('b', null, '답')))),
  );
  return renderToStaticMarkup(h(DiagramExploreFrame, { state }, body));
};

test('mounted 뒤: detail 있는 칸만 button(접근 이름 = label, aria-expanded·aria-controls)이 되고, 목록 대신 안내 + 설명 칸', () => {
  const html = liveHtml(null);
  assert.equal(count(html, /<button type="button"/g), 2);
  assert.match(html, /<button type="button" class="dg-cell-btn" aria-label="부탁" aria-expanded="false" aria-controls="dg-p">/);
  assert.match(html, /<button type="button" class="dg-cell-btn" aria-label="답" aria-expanded="false" aria-controls="dg-p">/);
  assert.match(html, /<li><div class="dg-cell"><b>생각<\/b><\/div><\/li>/, 'detail 없는 칸은 버튼이 아니에요');
  assert.ok(html.includes(`<p class="dg-hint">${UI_TEXT.diagram.detailHint}</p>`));
  assert.match(html, /<div id="dg-p" class="dg-detail" aria-live="polite"><\/div>/, '닫혀 있으면 설명 칸은 비어 있어요');
  assert.doesNotMatch(html, /<dl/);
});

test('mounted 뒤 펼친 칸: 그 칸만 aria-expanded=true, 설명 칸에 칸 이름 + detail', () => {
  const html = liveHtml(2);
  assert.equal(count(html, /aria-expanded="true"/g), 1);
  assert.match(html, /class="dg-cell-btn is-open" aria-label="답" aria-expanded="true"/);
  assert.match(html, new RegExp(`<div id="dg-p" class="dg-detail" aria-live="polite"><p><b>답</b> ${esc(D3)}</p></div>`));
  assert.ok(!html.includes(D1), '다른 칸 설명은 보이지 않아요');
});

test('상태 전이: 다른 칸을 고르면 그 칸으로 바뀌고, 같은 칸을 다시 고르면 닫힌다(한 번에 하나만)', () => {
  const items = detailItems(flowWithDetail());
  let open = null;
  open = toggleDetail(open, 0);
  assert.deepEqual(detailExpanded(open, items), [true, false]);
  open = toggleDetail(open, 2);
  assert.deepEqual(detailExpanded(open, items), [false, true]);
  open = toggleDetail(open, 2);
  assert.equal(open, null);
  assert.deepEqual(detailExpanded(open, items), [false, false]);
  for (const a of [null, 0, 2]) for (const b of [0, 2]) assert.ok(detailExpanded(toggleDetail(a, b), items).filter(Boolean).length <= 1);
});

test('버튼을 누르면 onPick에 그 칸 index가 간다', () => {
  const got = [];
  const items = detailItems(flowWithDetail());
  const state = { mounted: true, open: null, panelId: 'p', items, onPick: (k) => got.push(k) };
  const el = DiagramCellView({ state, index: 2, children: 'x' });
  assert.equal(el.type, 'button');
  el.props.onClick();
  assert.deepEqual(got, [2]);
  assert.equal(DiagramCellView({ state, index: 1, children: 'y' }), 'y', 'detail 없는 칸은 그대로');
  assert.equal(DiagramCellView({ state: { ...state, mounted: false }, index: 2, children: 'z' }), 'z', 'mounted 전에는 그대로');
});

test('detailItems: 화면 순서(compare는 열→행, layers는 행 순서)로 detail 있는 칸만, key는 nodes 안 순서', () => {
  const c = clone(SAMPLES.compare);
  c.nodes[1].detail = 'B';
  c.nodes[2].detail = 'C';
  assert.deepEqual(detailItems(c).map((x) => [x.key, x.label]), [
    [2, 'AI'],
    [1, '요리책'],
  ]);
  const l = clone(SAMPLES.layers);
  l.nodes.reverse();
  l.nodes.forEach((n) => (n.detail = 'd'));
  assert.deepEqual(detailItems(l).map((x) => x.label), ['화면', '모델', '자료']);
  assert.deepEqual(detailItems(SAMPLES.flow), []);
});

test('클라이언트 파일은 Icon·node:fs·Cell을 불러오지 않고, View는 클라이언트 전용 API를 쓰지 않는다', () => {
  const client = read('components/DiagramExplore.ts');
  const view = read('components/DiagramExploreView.ts');
  assert.match(client, /^'use client';/);
  for (const src of [client, view]) {
    assert.doesNotMatch(src, /from\s+['"][^'"]*\/Icon(\.tsx)?['"]/);
    assert.doesNotMatch(src, /from\s+['"][^'"]*\/Diagram(\.tsx)?['"]/);
    assert.doesNotMatch(src, /(from|import)\s*\(?\s*['"](node:)?fs(\/promises)?['"]/);
  }
  // 서버 Diagram.tsx가 View를 불러오므로 View에는 createContext·훅이 없어요
  const reactImport = view.match(/import\s*\{([^}]*)\}\s*from\s*'react'/)?.[1] ?? '';
  assert.doesNotMatch(reactImport, /createContext|use(State|Effect|Context|Id)\b/);
  assert.doesNotMatch(view, /^'use client'/m);
});

test('안내 문구는 해요체 한 줄이고, CSS는 눌린 칸·설명 칸·좁은 화면 넘침을 다룬다', () => {
  assert.match(UI_TEXT.diagram.detailHint, /요\.$/);
  const css = read('app/globals.css');
  for (const sel of ['.dg-cell-btn {', '.dg-cell-btn.is-open {', '.dg-detail {', '.dg-detail:empty {', '.dg-dl {', '.dg-hint {']) {
    assert.ok(css.includes(sel), `${sel} 없음`);
  }
  const block = (sel) => css.slice(css.indexOf(sel), css.indexOf('}', css.indexOf(sel)));
  assert.match(block('.dg-detail {'), /overflow-wrap: anywhere/);
  assert.match(block('.dg-dl {'), /overflow-wrap: anywhere/);
  assert.match(block('.dg-cell-btn {'), /cursor: pointer/);
  assert.doesNotMatch(block('.dg-cell {'), /cursor/, '동작 없는 칸에는 커서 표시가 없어요');
});
