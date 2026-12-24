// 메타 정보·공유 미리보기·사이트맵·robots의 순수 규칙(lib/seo.ts)과 소스 연결.
// 빌드 산출물 확인은 tests/build-meta.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  OG_IMAGE,
  PUBLIC_PATHS,
  ROBOTS_DISALLOW,
  SITE_DESCRIPTION,
  TITLE_TEMPLATE,
  lessonDescription,
  normalizeOrigin,
  siteOrigin,
  sitemapPaths,
} from '../lib/seo.ts';
import { SITE_NAME } from '../lib/site.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('제목 틀은 "OO · AI 전문가 교육자료", 설명은 홈 한 줄 소개', () => {
  assert.equal(TITLE_TEMPLATE, `%s · ${SITE_NAME}`);
  assert.equal(TITLE_TEMPLATE.replace('%s', '파일과 폴더'), '파일과 폴더 · AI 전문가 교육자료');
  assert.equal(SITE_DESCRIPTION, UI_TEXT.home.lede);
});

test('normalizeOrigin·siteOrigin: 운영 도메인 → 배포 주소 → 로컬', () => {
  assert.equal(normalizeOrigin('example.test'), 'https://example.test');
  assert.equal(normalizeOrigin('https://example.test/'), 'https://example.test');
  assert.equal(normalizeOrigin('  '), null);
  assert.equal(normalizeOrigin(undefined), null);
  assert.equal(siteOrigin({}), 'http://localhost:3000');
  assert.equal(siteOrigin({ VERCEL_URL: 'preview.example.test' }), 'https://preview.example.test');
  assert.equal(
    siteOrigin({ VERCEL_PROJECT_PRODUCTION_URL: 'www.example.test', VERCEL_URL: 'preview.example.test' }),
    'https://www.example.test',
  );
});

test('lessonDescription: 요약 첫 줄, TODO(확인 필요) 표시는 지움, 요약이 없으면 사이트 설명', () => {
  assert.equal(lessonDescription({ summary: ['첫 줄이에요.', '둘째 줄'] }), '첫 줄이에요.');
  assert.equal(lessonDescription({ summary: ['버튼은 위에 있어요(TODO(확인 필요)).'] }), '버튼은 위에 있어요.');
  assert.equal(lessonDescription({ summary: [] }), SITE_DESCRIPTION);
});

test('사이트맵 경로: 공개 페이지 + 레슨, 계정·관리자·API는 없음', () => {
  const paths = sitemapPaths(['1-1', '1-2']);
  assert.deepEqual(paths.slice(-2), ['/learn/1-1', '/learn/1-2']);
  for (const p of ['/', '/about', '/start', '/glossary', '/privacy', '/terms']) assert.ok(paths.includes(p), p);
  for (const p of paths) assert.doesNotMatch(p, /^\/(admin|me|progress|api|login|signup|recover)(\/|$)/, p);
  assert.equal(PUBLIC_PATHS.length, new Set(PUBLIC_PATHS).size);
});

test('robots 제외: 관리자·내 정보·내 진도·API', () => {
  assert.deepEqual([...ROBOTS_DISALLOW], ['/admin', '/me', '/progress', '/api/']);
});

test('공유 그림: 1200×630, 글자만(외부 글꼴 CDN 없이 npm 패키지 글꼴)', () => {
  assert.deepEqual([OG_IMAGE.width, OG_IMAGE.height], [1200, 630]);
  assert.equal(OG_IMAGE.url, '/opengraph-image');
  const src = read('app/opengraph-image.tsx');
  assert.match(src, /from 'next\/og'/);
  assert.match(src, /node_modules\/pretendard/);
  assert.doesNotMatch(src, /https?:\/\//, '외부 주소(글꼴 CDN 등)를 쓰지 않아요');
  assert.doesNotMatch(src, /<img|backgroundImage/, '그림 없이 글자만');
});

test('레슨 generateMetadata는 레슨 제목과 요약 첫 줄을 쓰고, 다른 페이지는 제목 틀을 탄다', () => {
  const src = read('app/learn/[lesson]/page.tsx');
  assert.match(src, /title:\s*lesson\.title,/);
  assert.match(src, /lessonDescription\(lesson\)/);
  assert.match(src, /images:\s*\[OG_IMAGE\]/);
  for (const f of ['about', 'terms', 'privacy', 'start', 'login', 'signup', 'recover', 'me']) {
    const page = read(`app/${f}/page.tsx`);
    assert.doesNotMatch(page, /· \$\{SITE_NAME\}/, `${f}: 제목에 사이트 이름을 직접 붙이지 않아요(틀이 붙여요)`);
  }
});
