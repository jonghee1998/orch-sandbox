import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SITE_NAME } from '../lib/site.ts';

const NAME = 'AI 전문가 교육자료';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const importsSiteName = (src) =>
  /import\s*\{[^}]*\bSITE_NAME\b[^}]*\}\s*from\s*['"][^'"]*lib\/site['"]/.test(src);

test('SITE_NAME은 비어 있지 않은 기대 문자열', () => {
  assert.equal(typeof SITE_NAME, 'string');
  assert.ok(SITE_NAME.length > 0);
  assert.equal(SITE_NAME, NAME);
});

test('app/page.tsx는 lib/site의 SITE_NAME을 <h1>에 쓰고 하드코딩이 없다', () => {
  const src = read('app/page.tsx');
  assert.ok(importsSiteName(src));
  assert.match(src, /<h1>\{SITE_NAME\}<\/h1>/);
  assert.ok(!src.includes(NAME));
});

test('app/layout.tsx는 lib/site의 SITE_NAME을 metadata.title(기본값·틀)에 쓰고 하드코딩이 없다', () => {
  const src = read('app/layout.tsx');
  assert.ok(importsSiteName(src));
  assert.match(src, /title:\s*\{\s*default:\s*SITE_NAME,\s*template:\s*TITLE_TEMPLATE\s*\}/);
  assert.ok(!src.includes(NAME));
});
