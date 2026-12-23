// 홈 '배울 순서' 장 소개 = 레슨 제목 목록(시안 A): 쉼표 요약 없음, 장마다 처음 3개 + '나머지 N개 레슨' 단추,
// 레슨 번호 정렬(5-10이 5-9 뒤), 펼치기 단추 접근성(aria-expanded·aria-controls·button), 진도 표시(본 레슨 흐리게·이어서 할 레슨 굵게).
// 빌드된 홈 HTML 확인은 tests/build-meta.test.mjs가 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeLessonsView, lessonListId } from '../components/HomeLessonsView.ts';
import { HOME_LESSONS_VISIBLE, homeLessonMarks, lessonsByModule } from '../lib/home.ts';
import { UI_TEXT, moreLessonsText } from '../lib/ui-text.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const count = (html, s) => html.split(s).length - 1;
const T = UI_TEXT.home;

function realTitles() {
  const out = {};
  for (const dir of readdirSync(new URL('../content/lessons/', import.meta.url)))
    for (const f of readdirSync(new URL(`../content/lessons/${dir}/`, import.meta.url)))
      if (f.endsWith('.json')) {
        const l = JSON.parse(read(`content/lessons/${dir}/${f}`));
        out[l.id] = l.title;
      }
  return out;
}
const TITLES = realTitles();
const BY_MODULE = lessonsByModule(TITLES);
const render = (props) => renderToStaticMarkup(h(HomeLessonsView, props));
const ids = (html) => [...html.matchAll(/data-lesson="([^"]+)"/g)].map((m) => m[1]);

test('lessonsByModule: 레슨 번호 순서(5-10이 5-9 뒤, 1-10이 1-2 뒤), 형식이 틀린 id는 빠짐', () => {
  const m = lessonsByModule({ '5-10': 'j', '5-9': 'i', '5-1': 'a', '1-10': 'x', '1-2': 'y', bad: 'z' });
  assert.deepEqual(m.get(5).map((l) => l.id), ['5-1', '5-9', '5-10']);
  assert.deepEqual(m.get(1).map((l) => l.id), ['1-2', '1-10']);
  assert.equal([...m.keys()].length, 2);
  assert.equal(m.get(5)[2].title, 'j');
  // 실제 레슨: 장마다 순번이 1부터 빈틈없이 늘어요
  for (const [mod, list] of BY_MODULE) assert.deepEqual(list.map((l) => l.id), list.map((_, i) => `${mod}-${i + 1}`), `${mod}장 순서`);
});

test('접힌 장: 레슨 3개만, 나머지 단추 개수가 맞고 aria-expanded=false·aria-controls가 목록 id', () => {
  for (const [mod, lessons] of BY_MODULE) {
    const html = render({ module: mod, lessons, expanded: false });
    const shown = ids(html);
    assert.deepEqual(shown, lessons.slice(0, HOME_LESSONS_VISIBLE).map((l) => l.id), `${mod}장 처음 3개`);
    for (const l of lessons.slice(0, HOME_LESSONS_VISIBLE)) assert.ok(html.includes(`href="/learn/${l.id}"`), `${l.id} 줄 전체가 링크`);
    const rest = lessons.length - HOME_LESSONS_VISIBLE;
    if (rest > 0) {
      assert.equal(count(html, '<button'), 1);
      assert.match(html, /<button type="button" class="ml-more" aria-expanded="false" aria-controls="([^"]+)"/);
      assert.ok(html.includes(`aria-controls="${lessonListId(mod)}"`) && html.includes(`<ol class="ml-list" id="${lessonListId(mod)}"`));
      assert.ok(html.includes(moreLessonsText(rest)), `${mod}장 '나머지 ${rest}개 레슨'`);
      assert.ok(html.includes(`data-more="${rest}"`));
    } else {
      assert.equal(count(html, '<button'), 0, `${mod}장: 3개 이하면 단추 없음`);
    }
  }
  assert.equal(moreLessonsText(9), '나머지 9개 레슨');
});

test('펼친 장: 레슨 전부(5-10이 5-9 뒤), 단추는 aria-expanded=true와 접기, 아이콘 바뀜', () => {
  const lessons = BY_MODULE.get(5);
  assert.ok(lessons.length >= 10, '5장 레슨이 10개 이상이어야 정렬을 확인해요');
  const down = h('svg', { 'data-icon': 'down' });
  const up = h('svg', { 'data-icon': 'up' });
  const html = render({ module: 5, lessons, expanded: true, caretDown: down, caretUp: up });
  const shown = ids(html);
  assert.deepEqual(shown, lessons.map((l) => l.id));
  assert.ok(shown.indexOf('5-10') === shown.indexOf('5-9') + 1, '5-10이 5-9 바로 뒤');
  assert.match(html, /aria-expanded="true"/);
  assert.ok(html.includes(`${T.collapseLessons}<svg data-icon="up"`));
  assert.ok(!html.includes(moreLessonsText(lessons.length - 3)));
  const closed = render({ module: 5, lessons, expanded: false, caretDown: down, caretUp: up });
  assert.ok(closed.includes(`${moreLessonsText(lessons.length - 3)}<svg data-icon="down"`));
  // 단추 이름에 장 번호(화면 읽기용)가 들어가 장마다 구분돼요
  assert.ok(closed.includes('<span class="sr-only">5장 </span>'));
});

test('진도 표시: 없으면 목록만, 있으면 본 레슨 data-seen·이어서 할 레슨 aria-current', () => {
  const lessonIds = Object.keys(TITLES);
  const lessons = BY_MODULE.get(1);
  // 저장값 없음·진도 없음·하나도 안 봄 → 표시 없음
  assert.equal(homeLessonMarks(false, { '1-1': { seenAt: '2026-01-01T00:00:00Z' } }, lessonIds), null);
  assert.equal(homeLessonMarks(true, null, lessonIds), null);
  assert.equal(homeLessonMarks(true, {}, lessonIds), null);
  const plain = render({ module: 1, lessons, expanded: false, marks: null });
  assert.ok(!plain.includes('data-seen') && !plain.includes('aria-current') && !plain.includes('is-current'));

  const progress = { '1-1': { seenAt: '2026-01-01T00:00:00Z', doneAt: '2026-01-01T00:05:00Z' }, '1-2': { seenAt: '2026-01-02T00:00:00Z' } };
  const marks = homeLessonMarks(true, progress, lessonIds);
  assert.equal(marks.current, '1-2');
  assert.deepEqual([...marks.seen].sort(), ['1-1', '1-2']);
  const html = render({ module: 1, lessons, expanded: false, marks });
  assert.match(html, /<li data-lesson="1-1" data-seen="">/);
  assert.match(html, /<li data-lesson="1-2"><a href="\/learn\/1-2" class="ml-link is-current" aria-current="step">/);
  assert.match(html, /<li data-lesson="1-3"><a href="\/learn\/1-3" class="ml-link">/);
  assert.equal(count(html, 'aria-current'), 1);
  assert.ok(html.includes(T.lessonCurrent) && html.includes(T.lessonSeen));
});

test('홈 페이지 소스: 쉼표 요약·첫 레슨 읽기 없음, 레슨 목록·진도 막대 사용', () => {
  const src = read('app/page.tsx');
  assert.ok(!src.includes('m.summary'), '쉼표 요약을 화면에 쓰지 않아요');
  assert.ok(!src.includes('openLesson') && !('openLesson' in T));
  assert.match(src, /<HomeLessons\b/);
  assert.match(src, /<ModuleCount\b/);
  assert.match(src, /caret-down/);
  // 데이터는 남겨요
  const modules = JSON.parse(read('content/curriculum.json'));
  assert.ok(modules.every((m) => typeof m.summary === 'string' && m.summary.length > 0));
});

test('CSS: 카드·eyebrow·한쪽 색 띠 없이 옅은 선, 기존 토큰만', () => {
  const css = read('app/globals.css');
  const block = css.slice(css.indexOf("/* 홈 '배울 순서'(시안 A)"), css.indexOf('.home-modules .what p.mcount'));
  assert.ok(block.length > 100);
  assert.doesNotMatch(block, /border-left|box-shadow|border-radius|text-transform|#[0-9a-f]{3,6}/i);
  assert.match(block, /border-top: 1px solid var\(--ground\)/);
  assert.match(block, /\.ml-list li\[data-seen\] \.ml-t \{\s*color: var\(--sub\)/);
});
