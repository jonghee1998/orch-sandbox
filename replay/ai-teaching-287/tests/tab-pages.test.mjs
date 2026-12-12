// 하단 탭의 용어·내 진도 화면(run #131 Step 3).
// - /glossary: 용어 전체 가나다순 렌더, 장 거르기·글자 검색(브라우저에서만), 처음 나오는 레슨 링크
// - /progress: 홈 진도 부품 재사용, 비로그인 안내 한 줄과 로그인 링크, 검색 제외
// - BottomTabs: aria-disabled 없음, 세 탭 모두 href, 화면마다 지금 탭
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ALL_MODULES, filterGlossary, glossaryEntries, glossaryModules } from '../lib/glossary-page.ts';
import { PUBLIC_PATHS, ROBOTS_DISALLOW, sitemapPaths } from '../lib/seo.ts';
import { UI_TEXT, glossaryCountText } from '../lib/ui-text.ts';
import { GlossaryView } from '../components/GlossaryView.ts';
import { PROGRESS_LOGIN_HREF, ProgressLoginNoteView } from '../components/ProgressLoginNoteView.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const GLOSSARY = JSON.parse(src('content/glossary.json'));

function loadLessons() {
  const out = [];
  const dir = path.join(ROOT, 'content/lessons');
  for (const d of fs.readdirSync(dir)) {
    for (const f of fs.readdirSync(path.join(dir, d))) {
      if (!f.endsWith('.json')) continue;
      const l = JSON.parse(fs.readFileSync(path.join(dir, d, f), 'utf8'));
      out.push({ id: l.id, title: l.title, terms: l.terms });
    }
  }
  return out;
}

const ENTRIES = glossaryEntries(GLOSSARY, loadLessons());
const MODULES = glossaryModules(ENTRIES);
const render = (filter) => renderToStaticMarkup(createElement(GlossaryView, { entries: ENTRIES, modules: MODULES, filter }));
const termIds = (html) => [...html.matchAll(/data-term="([^"]+)"/g)].map((m) => m[1]);
const ALL = { module: ALL_MODULES, query: '' };

// ---------- 용어 ----------

test('용어: 기본(모든 장·검색어 없음)이면 용어 전체를 가나다순으로 그리고 개수를 보여 줘요', () => {
  const html = render(ALL);
  const ids = termIds(html);
  assert.equal(ids.length, GLOSSARY.length);
  assert.deepEqual(new Set(ids), new Set(GLOSSARY.map((t) => t.id)));
  assert.match(html, new RegExp(`용어 ${GLOSSARY.length}개`));
  // 가나다순(한국어 정렬)
  const words = ENTRIES.map((e) => e.word);
  const sorted = [...words].sort(new Intl.Collator('ko', { sensitivity: 'base', numeric: true }).compare);
  assert.deepEqual(words, sorted);
  assert.ok(words.indexOf('서버') < words.indexOf('클라이언트'));
  assert.ok(words.indexOf('파일') < words.indexOf('폴더'));
});

test('용어: 맨 위에 장 거르기(모든 장 + 1~10장)와 검색 칸, 라벨이 붙어 있어요', () => {
  const html = render(ALL);
  assert.ok(html.indexOf('id="gl-module"') < html.indexOf('data-term='), '거르기가 목록보다 위');
  assert.match(html, /<label for="gl-module">장<\/label>/);
  assert.match(html, /<label for="gl-q">찾을 말<\/label>/);
  assert.match(html, /<input id="gl-q" type="search"/);
  assert.match(html, /<option value="0" selected="">모든 장<\/option>/);
  assert.deepEqual(MODULES, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const m of MODULES) assert.match(html, new RegExp(`<option value="${m}">${m}장</option>`));
});

test('용어: 장 거르기는 그 장 용어만 남겨요', () => {
  for (const m of [1, 3, 10]) {
    const want = GLOSSARY.filter((t) => t.module === m).map((t) => t.id);
    const html = render({ module: m, query: '' });
    assert.deepEqual(new Set(termIds(html)), new Set(want), `${m}장`);
    assert.match(html, new RegExp(`<option value="${m}" selected="">${m}장</option>`));
    assert.ok(html.includes(glossaryCountText(want.length, GLOSSARY.length)));
  }
});

test('용어: 글자 검색은 용어·설명에서 찾고 띄어쓰기·대소문자는 무시해요', () => {
  assert.deepEqual(termIds(render({ module: ALL_MODULES, query: '브라우저' })).includes('browser'), true);
  const llm = filterGlossary(ENTRIES, { module: ALL_MODULES, query: 'llm' }).map((e) => e.word);
  assert.ok(llm.some((w) => /LLM/.test(w)), '소문자로 찾아도 LLM');
  // 띄어쓰기 무시: '컨텍스트 창'을 '컨텍스트창'으로
  const ctx = GLOSSARY.find((t) => /\s/.test(t.word));
  assert.ok(ctx, '띄어쓰기가 있는 용어가 하나는 있어요');
  assert.ok(filterGlossary(ENTRIES, { module: ALL_MODULES, query: ctx.word.replace(/\s+/g, '') }).some((e) => e.id === ctx.id));
  // 장 거르기와 같이
  const both = filterGlossary(ENTRIES, { module: 1, query: '파일' });
  assert.ok(both.length > 0 && both.every((e) => e.module === 1));
  // 앞뒤 공백만 있으면 전체
  assert.equal(filterGlossary(ENTRIES, { module: ALL_MODULES, query: '   ' }).length, GLOSSARY.length);
});

test('용어: 맞는 게 없으면 안내 문장만, 목록은 비어요', () => {
  const html = render({ module: ALL_MODULES, query: '없는말없는말' });
  assert.equal(termIds(html).length, 0);
  assert.ok(html.includes(UI_TEXT.glossary.empty));
  assert.ok(html.includes(glossaryCountText(0, GLOSSARY.length)));
});

test('용어: 처음 나오는 레슨 = 레슨 순서에서 terms에 그 용어가 있는 첫 레슨, 없으면 그 장 첫 레슨', () => {
  const g = [
    { id: 'aa', word: '가', short: 's', analogy: 'a', module: 2 },
    { id: 'bb', word: '나', short: 's', analogy: 'a', module: 2 },
    { id: 'cc', word: '다', short: 's', analogy: 'a', module: 9 },
  ];
  const lessons = [
    { id: '2-10', title: '열', terms: ['aa'] },
    { id: '2-2', title: '둘', terms: ['aa'] },
    { id: '2-1', title: '하나', terms: [] },
  ];
  const [a, b, c] = glossaryEntries(g, lessons);
  assert.deepEqual(a.lesson, { id: '2-2', number: '2.2', title: '둘' }, '숫자 순서(2-2가 2-10보다 앞)');
  assert.deepEqual(b.lesson, { id: '2-1', number: '2.1', title: '하나' }, '어느 레슨에도 없으면 그 장 첫 레슨');
  assert.equal(c.lesson, null, '그 장 레슨이 없으면 링크 없음');
  // 실제 내용: 모든 용어에 레슨 링크가 있고 그 레슨 terms에 들어 있어요
  const lessonsById = new Map(loadLessons().map((l) => [l.id, l]));
  for (const e of ENTRIES) {
    assert.ok(e.lesson, `${e.id} 레슨 링크`);
    const l = lessonsById.get(e.lesson.id);
    assert.ok(l.terms.includes(e.id) || Number(l.id.split('-')[0]) === e.module, `${e.id} → ${e.lesson.id}`);
  }
  const html = render(ALL);
  const first = ENTRIES[0];
  assert.ok(html.includes(`<a href="/learn/${first.lesson.id}">레슨 ${first.lesson.number} ${first.lesson.title}</a>`));
});

test('용어 페이지: 정적 생성 · PageFrame(tab=glossary) · 거르기는 클라이언트(서버 호출 없음) · 사이트맵', () => {
  const page = src('app/glossary/page.tsx');
  assert.match(page, /export const dynamic = 'force-static'/);
  assert.match(page, /<PageFrame[\s\S]*?tab="glossary"/);
  assert.match(page, /<GlossaryList /);
  const list = src('components/GlossaryList.tsx');
  assert.match(list, /^'use client';/);
  assert.match(list, /prefetch=\{false\}/, '레슨 링크는 미리 받지 않아요');
  for (const f of ['components/GlossaryList.tsx', 'components/GlossaryView.ts', 'lib/glossary-page.ts']) {
    assert.doesNotMatch(src(f), /fetch\(|\/api\//, `${f}: 서버 호출 없음`);
  }
  assert.ok(PUBLIC_PATHS.includes('/glossary'));
  assert.ok(sitemapPaths([]).includes('/glossary'));
});

// ---------- 내 진도 ----------

test('내 진도: 로그인하지 않았거나 아직 모르면 안내 한 줄과 로그인 링크, 로그인했으면 없음', () => {
  for (const auth of ['out', 'unknown']) {
    const html = renderToStaticMarkup(createElement(ProgressLoginNoteView, { auth }));
    assert.ok(html.includes('로그인하면 다른 기기에서도 이어서 볼 수 있어요.'), auth);
    assert.match(html, /<a class="textlink" href="\/login\?next=%2Fprogress">로그인<\/a>/);
  }
  assert.equal(renderToStaticMarkup(createElement(ProgressLoginNoteView, { auth: 'in' })), '');
  assert.equal(decodeURIComponent(new URL(PROGRESS_LOGIN_HREF, 'https://x.invalid').searchParams.get('next')), '/progress');
});

test('내 진도 페이지: 로그인 없이 열리는 정적 화면, 홈 진도 부품 재사용, 검색 제외', () => {
  const page = src('app/progress/page.tsx');
  assert.match(page, /export const dynamic = 'force-static'/);
  assert.match(page, /<PageFrame[\s\S]*?tab="progress"/);
  assert.match(page, /import \{ HomeStart, ModuleCount \} from '..\/..\/components\/HomeProgress'/);
  assert.match(page, /<HomeStart /);
  assert.match(page, /<ModuleCount /);
  assert.match(page, /<ProgressLoginNote \/>/);
  assert.match(page, /robots: \{ index: false \}/);
  assert.doesNotMatch(page, /redirect\(|currentUser|server-session/, '로그인 여부와 관계없이 열려요');
  assert.ok(ROBOTS_DISALLOW.includes('/progress'));
  assert.ok(!sitemapPaths([]).includes('/progress'));
});

// ---------- 하단 탭 ----------

test('하단 탭: aria-disabled 없음, 세 탭 모두 링크, 화면마다 지금 탭', () => {
  const tabs = src('components/BottomTabs.tsx');
  assert.doesNotMatch(tabs, /aria-disabled|tabs\.soon/);
  assert.match(tabs, /\{ id: 'learn', label: UI_TEXT\.tabs\.learn, href: '\/' \}/);
  assert.match(tabs, /\{ id: 'glossary', label: UI_TEXT\.tabs\.glossary, href: '\/glossary' \}/);
  assert.match(tabs, /\{ id: 'progress', label: UI_TEXT\.tabs\.progress, href: '\/progress' \}/);
  assert.match(tabs, /href: string \}\[\]/, 'href는 빠질 수 없어요');
  assert.equal('soon' in UI_TEXT.tabs, false);
  // 지금 탭: 홈·레슨은 기본(learn), 용어·내 진도는 각자
  assert.doesNotMatch(src('app/page.tsx'), /tab=/);
  assert.doesNotMatch(src('app/learn/[lesson]/page.tsx'), /<PageFrame[^>]*tab=/);
  assert.match(src('components/PageFrame.tsx'), /tab = 'learn'/);
  assert.match(src('components/PageFrame.tsx'), /<BottomTabs current=\{tab\} \/>/);
  assert.doesNotMatch(src('app/globals.css'), /\.tab\[aria-disabled\]/);
});

test('데스크톱 진입점: 위쪽 바에 용어·내 진도 링크(하단 탭이 숨겨지는 1024px 이상), 모바일은 숨김', () => {
  const header = src('components/SiteHeader.tsx');
  assert.match(header, /<nav className="site-nav" aria-label=\{UI_TEXT\.tabs\.label\}>/);
  assert.match(header, /TABS\.filter\(\(tab\) => tab\.id !== 'learn'\)/, '용어·내 진도는 하단 탭과 같은 TABS(href)를 써요');
  assert.match(header, /<Link key=\{tab\.id\} href=\{tab\.href\} prefetch=\{false\} aria-current=\{tab\.id === current \? 'page' : undefined\}>/);
  assert.match(src('components/PageFrame.tsx'), /<SiteHeader chapter=\{chapter\} hasBottomTabs current=\{tab\} \/>/);
  const css = src('app/globals.css');
  const base = css.slice(0, css.indexOf('@media (max-width: 1023px)', css.indexOf('/* ── 하단 탭(모바일) ── */')));
  assert.match(base, /\.site-nav \{\s*display: flex;/, '기본(데스크톱)은 보임');
  const mobile = css.slice(css.indexOf('@media (max-width: 1023px)', css.indexOf('/* ── 하단 탭(모바일) ── */')));
  assert.match(mobile, /\.me \.feedback,\s*\.site-nav \{\s*display: none;/, '모바일은 하단 탭이 진입점이라 숨김');
});
