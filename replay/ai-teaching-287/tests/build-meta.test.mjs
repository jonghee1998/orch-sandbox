// 빌드 산출물(.next) 확인: 레슨 HTML의 제목·설명·공유 미리보기, sitemap.xml, robots.txt, 공유 그림(PNG).
// - `npm run test:build`(빌드 뒤 실행, CI 화면 잡의 `npm run screens`가 먼저 부름): 빌드가 없으면 실패해요.
// - `npm test`: 빌드가 있으면 같이 확인하고, 없으면(CI test 잡은 빌드 전에 돎) 건너뛰어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { displayUnverified } from '../lib/unverified.ts';
import { LEVELS } from '../lib/curriculum.ts';

const root = new URL('../', import.meta.url);
const APP = new URL('.next/server/app/', root);
const built = existsSync(new URL('.next/BUILD_ID', root));
const required = process.env.npm_lifecycle_event === 'test:build';
const skip = !built && !required ? '빌드 결과(.next)가 없어 건너뜀 — npm run build 뒤 npm run test:build' : false;

const SITE = 'AI 전문가 교육자료';
const lessons = [];
for (const dir of readdirSync(new URL('content/lessons/', root)))
  for (const f of readdirSync(new URL(`content/lessons/${dir}/`, root)))
    if (f.endsWith('.json')) lessons.push(JSON.parse(readFileSync(new URL(`content/lessons/${dir}/${f}`, root), 'utf8')));

const readApp = (p) => {
  const u = new URL(p, APP);
  assert.ok(existsSync(u), `빌드 산출물에 ${p}가 있어야 해요(npm run build를 다시 해요)`);
  return readFileSync(u, 'utf8');
};
const unescape = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const meta = (html, attr, key) => {
  const m = html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`));
  return m ? unescape(m[1]) : null;
};
const TODO = 'TODO(확인 필요)';

test('빌드가 있어요', { skip }, () => {
  assert.ok(built, '.next/BUILD_ID가 없어요 — 먼저 npm run build');
});

test('레슨 HTML: 제목 "레슨 · 사이트", 설명은 요약 첫 줄(형식 3은 왜 중요한가요 첫 문단), 공유 미리보기·canonical', { skip }, () => {
  assert.ok(lessons.length >= 13);
  for (const l of lessons) {
    const html = readApp(`learn/${l.id}.html`);
    const title = `${l.title} · ${SITE}`;
    assert.ok(html.includes(`<title>${title}</title>`) || unescape(html).includes(`<title>${title}</title>`), `${l.id} 제목`);
    const desc = meta(html, 'name', 'description');
    const first = l.format === 3 ? l.why[0] : l.summary[0];
    assert.equal(desc, displayUnverified(first).text, `${l.id} 설명은 요약 첫 줄(형식 3은 why[0])`);
    assert.ok(desc.length > 0 && !desc.includes(TODO), `${l.id} 설명에 확인 표시가 남지 않아요`);
    assert.equal(meta(html, 'property', 'og:title'), title, `${l.id} og:title`);
    assert.equal(meta(html, 'property', 'og:description'), desc, `${l.id} og:description`);
    assert.equal(meta(html, 'property', 'og:type'), 'article');
    assert.match(meta(html, 'property', 'og:image') ?? '', /\/opengraph-image/, `${l.id} og:image`);
    assert.match(meta(html, 'property', 'og:url') ?? '', new RegExp(`/learn/${l.id}$`));
    assert.equal(meta(html, 'name', 'twitter:card'), 'summary_large_image');
    assert.match(html, new RegExp(`<link rel="canonical" href="[^"]*/learn/${l.id}"`));
  }
});

test('홈·소개 HTML: 기본 제목·틀 제목, 사이트 설명, 공유 그림', { skip }, () => {
  const home = readApp('index.html');
  assert.ok(home.includes(`<title>${SITE}</title>`));
  assert.ok((meta(home, 'name', 'description') ?? '').length > 0);
  assert.match(meta(home, 'property', 'og:image') ?? '', /\/opengraph-image/);
  assert.equal(meta(home, 'property', 'og:site_name'), SITE);
  const about = readApp('about.html');
  assert.ok(about.includes(`<title>이 사이트 소개 · ${SITE}</title>`));
});

test('홈·내 진도 HTML: 장 소개는 promise 한 문장과 "레슨 N개 · 약 M분", 쉼표 주제 목록(summary)은 없어요', { skip }, () => {
  const curriculum = JSON.parse(readFileSync(new URL('content/curriculum.json', root), 'utf8'));
  for (const file of ['index.html', 'progress.html']) {
    const html = unescape(readApp(file));
    for (const m of curriculum) {
      assert.ok(html.includes(m.promise), `${file}: ${m.id}장 promise가 있어야 해요`);
      assert.ok(!html.includes(m.summary.replace(/\*\*/g, '')), `${file}: ${m.id}장 summary 쉼표 목록이 없어야 해요`);
    }
    // 화면에 그려진 줄만 세요(HTML 끝의 RSC 데이터에도 같은 글자가 한 번 더 있어요)
    const metas = html.match(/<p class="mmeta">레슨 \d+개 · 약 \d+분<\/p>/g) ?? [];
    assert.equal(metas.length, 10, `${file}: 장마다 '레슨 N개 · 약 M분' 한 줄`);
  }
});

test('sitemap.xml: 공개 페이지와 모든 레슨, 계정·관리자·API 없음', { skip }, () => {
  const xml = readApp('sitemap.xml.body');
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  for (const p of ['/', '/about', '/start', '/glossary', '/privacy', '/terms']) assert.ok(locs.includes(p), p);
  for (const l of lessons) assert.ok(locs.includes(`/learn/${l.id}`), l.id);
  assert.equal(locs.length, 6 + lessons.length);
  for (const p of locs) assert.doesNotMatch(p, /^\/(admin|me|progress|api|login|signup|recover)(\/|$)/, p);
});

test('robots.txt: 관리자·내 정보·API 제외, 사이트맵 주소', { skip }, () => {
  const txt = readApp('robots.txt.body');
  for (const p of ['/admin', '/me', '/progress', '/api/']) assert.match(txt, new RegExp(`^Disallow: ${p.replace('/', '\\/')}$`, 'm'), p);
  assert.match(txt, /^User-Agent: \*$/m);
  assert.match(txt, /^Sitemap: https?:\/\/[^\s]+\/sitemap\.xml$/m);
});

test('공유 그림: 1200×630 PNG로 미리 만들어져 있어요', { skip }, () => {
  const u = new URL('opengraph-image.body', APP);
  assert.ok(existsSync(u), 'opengraph-image.body');
  const png = readFileSync(u);
  assert.deepEqual([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join(''), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});

test("위쪽 바 HTML: '내 AI' 라벨·미선택 알약·'바꾸기'(데스크톱용, 모바일은 CSS로 숨김)가 있고, 레슨 정적 HTML의 실습 칸 위에 '고르기' 한 줄", { skip }, () => {
  for (const p of ['index.html', 'learn/1-1.html', 'privacy.html']) {
    const html = readApp(p);
    const header = html.match(/<header class="mast">[\s\S]*?<\/header>/)?.[0] ?? '';
    assert.ok(header, `${p}에 위쪽 바`);
    // 정적 HTML은 미선택 알약(Suspense fallback이나 서버 스냅샷) — 시트는 그리지 않아요(AiSheetHost가 열릴 때만 그려요).
    assert.match(header, /<span class="label">내 AI<\/span>/, `${p} 위쪽 바에 '내 AI' 라벨`);
    assert.match(header, /<button type="button" class="pill" aria-haspopup="dialog"(?: aria-expanded="false")? aria-label="내 AI 바꾸기: 아직 안 골랐어요"/, `${p} 위쪽 바에 알약`);
    assert.match(header, /<button type="button" class="textbtn change" aria-haspopup="dialog"(?: aria-expanded="false")? aria-label="내 AI 구성과 수준을 바꿔요">바꾸기<\/button>/, `${p} 위쪽 바에 '바꾸기'`);
    assert.doesNotMatch(header, /role="dialog"/, `${p} 위쪽 바 정적 HTML에 시트 없음`);
    assert.match(header, /class="brand"/);
  }
  // 정적 HTML(Suspense fallback)은 AI 미선택 — 실습 칸 위 '아직 쓰는 AI를 안 골랐어요 · 고르기'
  const lesson = readApp('learn/1-1.html');
  assert.match(lesson, /<p class="pr-basis" data-practice-basis="empty"><span id="pr-basis-empty">아직 쓰는 AI를 안 골랐어요<\/span>/);
  assert.match(lesson, /aria-haspopup="dialog"[^>]*data-ai-sheet-entry="practice">고르기<\/button>/);
});

test("칸 이름은 '실습': 레슨·홈·소개·진도·시작 HTML에 '해 보기'가 없고(연습용 터미널 뒤 따라 하기 제목 '내 컴퓨터에서 해 보기'만 예외), 실습이 있는 레슨은 칸 제목이 '실습'", { skip }, () => {
  const pages = ['index.html', 'about.html', 'progress.html', 'start.html', ...lessons.map((l) => `learn/${l.id}.html`)];
  // 실습 칸 안 소제목(연습용 터미널이 있을 때만 — 5-4·5-6). 칸 이름이 아니라 '실제 내 컴퓨터에서'를 가리키는 말이에요.
  // 정적 HTML 본문(h3)과 그 아래 RSC 데이터에 같은 글이 한 번씩 들어 있어요.
  const tryMine = '내 컴퓨터에서 해 보기';
  for (const p of pages) {
    const raw = unescape(readApp(p));
    const html = raw.split(tryMine).join('');
    assert.doesNotMatch(html, /해 ?보기/, `${p}에 '해 보기'가 남아 있어요`);
    assert.equal(raw.includes(`<h3 class="v3-pr-h">${tryMine}</h3>`), ['learn/5-4.html', 'learn/5-6.html'].includes(p), `${p}: '내 컴퓨터에서 해 보기'는 터미널이 있는 실습에만`);
  }
  const withPractice = lessons.filter((l) => l.practice);
  assert.ok(withPractice.length > 0);
  for (const l of withPractice) {
    const html = readApp(`learn/${l.id}.html`);
    const title = html.match(/<h2 id="practice-title">([^<]*)<\/h2>/)?.[1];
    assert.equal(title, l.format === 3 ? '실습' : '내 AI로 실습', `${l.id} 실습 칸 제목`);
  }
});

test("레슨 본문 v3: 형식 3 정적 HTML은 제목 바로 아래 메타 한 줄·목차가 있고 '이 레슨에서 알게 되는 것'·'왜 중요한가요'·제목 위 라벨이 없어요", { skip }, () => {
  const v3 = lessons.filter((l) => l.format === 3);
  assert.ok(v3.length > 0);
  for (const l of v3) {
    const html = unescape(readApp(`learn/${l.id}.html`));
    const metaLine = new RegExp(`<h1>${l.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</h1><p class="v3-meta">${l.module}장 [^<]+ · 읽는 데 \\d+분 · 실습 ${l.practice ? '있음' : '없음'}</p>`);
    assert.match(html, metaLine, `${l.id}: 메타 한 줄`);
    // 목차는 소제목이 2개 이상일 때만 그려요(짧은 기초 레슨은 소제목 1개도 돼요 — 예: 2-4).
    const manySections = LEVELS.some((lv) => l.sections.filter((s) => !s.levels || s.levels.includes(lv)).length >= 2);
    assert.equal(html.includes('<nav class="v3-toc"'), manySections, `${l.id}: 목차`);
    for (const s of ['이 레슨에서 알게 되는 것', '왜 중요한가요', 'class="eyeline"', 'class="dots"']) assert.ok(!html.includes(s), `${l.id}: '${s}'가 남아 있어요`);
  }
});

test('안내 도식(screen): 레슨 정적 HTML에 화면 틀(aria-hidden, 칸마다 번호 + 이름표)과 같은 순서의 번호 설명 목록이 있어요', { skip }, () => {
  const withScreen = lessons.flatMap((l) => (l.sections ?? []).filter((s) => s.diagram?.kind === 'screen').map((s) => [l, s.diagram]));
  assert.ok(withScreen.length > 0, 'screen 도식을 쓰는 레슨(5-3)이 있어요');
  for (const [l, d] of withScreen) {
    const html = unescape(readApp(`learn/${l.id}.html`));
    const fig = html.slice(html.indexOf('<div class="dg dg-screen">'));
    assert.ok(fig.length > 0 && html.includes('<figure class="dg-fig dg-fig-screen">'), `${l.id}: screen 도식`);
    assert.match(fig, /^<div class="dg dg-screen"><div class="scr" aria-hidden="true"><div class="scr-bar"><b>/, `${l.id}: 화면 틀은 그림이라 aria-hidden`);
    assert.ok(fig.includes(`<b>${d.title}</b>`), `${l.id}: 위쪽 바 글자`);
    const areaLabels = [...fig.matchAll(/<div class="scr-area"[^>]*><span class="scr-num">(\d+)<\/span><b>([^<]*)<\/b><\/div>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(areaLabels, d.areas.map((a, i) => [String(i + 1), a.label]), `${l.id}: 칸 번호·이름표`);
    const list = fig.slice(fig.indexOf('<ol class="scr-list">'), fig.indexOf('</ol>'));
    const items = [...list.matchAll(/<li><span class="scr-num" aria-hidden="true">(\d+)<\/span><span class="scr-txt"><b>([^<]*)<\/b> (?:<!-- -->)?([^<]*)<\/span><\/li>/g)].map((m) => [m[1], m[2], m[3]]);
    assert.deepEqual(items, d.areas.map((a, i) => [String(i + 1), a.label, a.note]), `${l.id}: 번호 설명 목록`);
    assert.doesNotMatch(fig.slice(0, fig.indexOf('</figure>')), /<svg|<img/, `${l.id}: 아이콘·그림 없이 글자만`);
  }
});

test('용어(/glossary)·내 진도(/progress)는 정적 HTML로 만들어져요', { skip }, () => {
  const glossary = JSON.parse(readFileSync(new URL('content/glossary.json', root), 'utf8'));
  const g = readApp('glossary.html');
  assert.ok(g.includes(`<title>용어 모음 · ${SITE}</title>`));
  assert.equal((g.match(/data-term="/g) ?? []).length, glossary.length, '용어 전체가 정적 HTML에 들어가요');
  assert.ok(g.includes(`용어 ${glossary.length}개`));
  assert.match(g, /<select id="gl-module"/);
  assert.match(g, /<input id="gl-q"[^>]*type="search"/);
  assert.match(g, /<a[^>]*class="tab"[^>]*aria-current="page"[^>]*>|<a[^>]*aria-current="page"[^>]*class="tab"/);
  assert.match(g, /href="\/glossary"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/glossary"/);
  const p = readApp('progress.html');
  assert.match(p, /<meta name="robots" content="noindex"/);
  assert.match(p, /로그인하면 다른 기기에서도 이어서 볼 수 있어요\./);
  assert.match(p, /href="\/login\?next=%2Fprogress"/);
  assert.match(p, /aria-current="page"[^>]*href="\/progress"|href="\/progress"[^>]*aria-current="page"/);
  assert.match(p, /data-home-action="start"/, '정적 HTML은 시작하기(브라우저가 저장값을 읽은 뒤 이어서 하기로 바뀌어요)');
});

test('토큰 계산기(js-tiktoken o200k_base)는 따로 떨어진 chunk라 어느 페이지 첫 묶음에도 없고, 토큰 레슨(2-1·2-2) HTML에만 tokens 블록이 있어요', { skip }, () => {
  // 토크나이저 코드·순위 표가 든 chunk 찾기(TokenSplit.ts의 동적 import로만 생겨요)
  const files = [];
  const walk = (u, rel) => {
    for (const f of readdirSync(u, { withFileTypes: true })) {
      if (f.isDirectory()) walk(new URL(`${f.name}/`, u), `${rel}${f.name}/`);
      else if (f.name.endsWith('.js')) files.push(`${rel}${f.name}`);
    }
  };
  walk(new URL('.next/static/chunks/', root), 'static/chunks/');
  const tk = files.filter((f) => /pat_str|bpe_ranks/.test(readFileSync(new URL(`.next/${f}`, root), 'utf8')));
  assert.ok(tk.length >= 1, '토크나이저 chunk가 있어요');
  // 페이지마다 처음 불러오는 묶음(app-build-manifest)에는 없어요 — 레슨 페이지에서도 블록이 나온 뒤에야 불러요
  const manifest = JSON.parse(readFileSync(new URL('.next/app-build-manifest.json', root), 'utf8'));
  for (const [page, list] of Object.entries(manifest.pages))
    for (const f of tk) assert.ok(!list.includes(f), `${page}: 첫 묶음에 ${f}가 들어가면 안 돼요`);
  // 정적 HTML: tokens 블록은 2-2에만, 다른 레슨에는 없어요. 어느 HTML도 토크나이저 chunk를 바로 부르지 않아요
  for (const l of lessons) {
    const html = readApp(`learn/${l.id}.html`);
    assert.equal(html.includes('class="v3-tk"'), l.id === '2-2', `${l.id}: tokens 블록`);
    assert.equal(html.includes('class="v3-term"'), ['5-4', '5-6'].includes(l.id), `${l.id}: 연습용 터미널`);
    for (const f of tk) assert.ok(!html.includes(f.replace('static/chunks/', '')), `${l.id}: 토크나이저 chunk`);
  }
});

test('홈 HTML: 장 소개는 레슨 제목 목록(쉼표 요약 없음), 장마다 3개 + 나머지 단추(aria-expanded=false)', { skip }, () => {
  const html = unescape(readApp('index.html'));
  const modules = JSON.parse(readFileSync(new URL('content/curriculum.json', root), 'utf8'));
  for (const m of modules) assert.ok(!html.includes(m.summary.replace(/\*\*/g, '')), `${m.id}장 쉼표 요약이 화면에 없어요`);
  assert.ok(!html.includes('첫 레슨 읽기'));
  for (const m of modules) {
    const own = lessons.filter((l) => l.id.startsWith(`${m.id}-`));
    if (own.length === 0) continue;
    const list = html.match(new RegExp(`<ol class="ml-list" id="home-lessons-${m.id}">(.*?)</ol>`));
    assert.ok(list, `${m.id}장 레슨 목록`);
    assert.equal((list[1].match(/data-lesson="/g) ?? []).length, Math.min(3, own.length), `${m.id}장 처음 3개`);
    if (own.length > 3) {
      const btn = `<button type="button" class="ml-more" aria-expanded="false" aria-controls="home-lessons-${m.id}" data-more="${own.length - 3}">`;
      assert.ok(html.includes(btn), `${m.id}장 '나머지 ${own.length - 3}개 레슨' 단추`);
    }
  }
});
