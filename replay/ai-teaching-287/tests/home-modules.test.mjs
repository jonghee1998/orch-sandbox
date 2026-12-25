// 홈 '배울 순서'·내 진도 '장별 진도'의 장 소개: promise 한 문장 + '레슨 N개 · 약 M분', 쉼표 주제 목록(summary)은 화면에 없음.
// ModuleIntroView(createElement)를 실제 curriculum·레슨 데이터로 렌더하고, 두 페이지가 그 부품을 쓰는지 소스로 확인해요.
// 빌드된 HTML(index.html·progress.html) 확인은 tests/build-meta.test.mjs에 있어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModuleIntroView } from '../components/ModuleIntroView.ts';
import { moduleStats, chapterMeta } from '../lib/home.ts';
import { v3ReadingMinutes } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const curriculum = JSON.parse(src('content/curriculum.json'));
const lessons = [];
for (const d of fs.readdirSync(path.join(ROOT, 'content/lessons')))
  for (const f of fs.readdirSync(path.join(ROOT, 'content/lessons', d)))
    if (f.endsWith('.json')) lessons.push(JSON.parse(src(`content/lessons/${d}/${f}`)));

const unescape = (s) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

test('moduleStats: 장마다 레슨 수와 읽는 시간(형식 3 메타의 합)', () => {
  const stats = moduleStats(lessons);
  for (const m of curriculum) {
    const mine = lessons.filter((l) => l.module === m.id);
    const s = stats.get(m.id);
    assert.ok(s, `${m.id}장 통계 없음`);
    assert.equal(s.lessons, mine.length);
    assert.equal(s.minutes, mine.reduce((a, l) => a + v3ReadingMinutes(l), 0));
    assert.ok(Number.isInteger(s.minutes) && s.minutes >= 2 * mine.length);
  }
  assert.equal(moduleStats([]).size, 0);
});

test('chapterMeta: 레슨 N개 · 약 M분', () => {
  assert.equal(chapterMeta(7, 54), '레슨 7개 · 약 54분');
});

test('ModuleIntroView 소스: 제목 → promise → 메타 → children 순서, module.promise·chapterMeta 사용', () => {
  const v = src('components/ModuleIntroView.ts');
  assert.match(v, /module\.promise/);
  assert.match(v, /chapterMeta\(/);
  const order = ["'h3'", "'promise'", "'mmeta'", 'children,'].map((k) => v.indexOf(k, v.indexOf('return h(')));
  assert.ok(order.every((i) => i >= 0) && order.every((x, i) => i === 0 || x > order[i - 1]), String(order));
});

test('UI_TEXT.home.moduleMeta: 레슨 N개 · 약 M분', () => {
  assert.equal(UI_TEXT.home.moduleMeta(7, 54), '레슨 7개 · 약 54분');
});

test('장 소개 렌더: 제목·promise·"레슨 N개 · 약 M분"이 있고 쉼표 주제 목록은 없어요', () => {
  const stats = moduleStats(lessons);
  const html = unescape(
    renderToStaticMarkup(
      createElement(
        'ol',
        null,
        ...curriculum.map((m) => createElement('li', { key: m.id }, createElement(ModuleIntroView, { module: m, stats: stats.get(m.id) }))),
      ),
    ),
  );
  for (const m of curriculum) {
    const s = stats.get(m.id);
    assert.ok(html.includes(`<h3>${m.title}</h3>`));
    assert.ok(html.includes(`<p class="promise">${m.promise}</p>`), `${m.id}장 promise`);
    assert.ok(html.includes(`<p class="mmeta">레슨 ${s.lessons}개 · 약 ${s.minutes}분</p>`), `${m.id}장 메타`);
    assert.ok(!html.includes(m.summary.replace(/\*\*/g, '')), `${m.id}장 summary가 보이면 안 돼요`);
  }
  // 쉼표 3개 이상 이어진 문장(주제 나열)이 한 줄도 없어요
  for (const p of html.match(/<p[^>]*>[^<]*<\/p>/g) ?? []) assert.ok((p.match(/,/g) ?? []).length <= 2, p);
});

test('장 소개 렌더: 레슨이 없는 장은 메타 줄 없이, 진도 막대는 children으로', () => {
  const m = curriculum[0];
  const html = renderToStaticMarkup(createElement(ModuleIntroView, { module: m }, createElement('p', { className: 'mcount' }, 'x')));
  assert.doesNotMatch(html, /mmeta/);
  assert.match(html, /<p class="mcount">x<\/p><\/div>$/);
});

test('홈·내 진도 페이지는 ModuleIntroView로 장 소개를 그리고 summary를 화면에 쓰지 않아요', () => {
  for (const [file, rel] of [
    ['app/page.tsx', '../components/ModuleIntroView'],
    ['app/progress/page.tsx', '../../components/ModuleIntroView'],
  ]) {
    const page = src(file);
    assert.ok(page.includes(`import { ModuleIntroView } from '${rel}'`), file);
    assert.match(page, /<ModuleIntroView module=\{m\} stats=\{stats\.get\(m\.id\)\}>/);
    assert.doesNotMatch(page, /\.summary/, `${file}에서 summary를 그리면 안 돼요`);
    assert.match(page, /moduleStats\(/);
  }
});
