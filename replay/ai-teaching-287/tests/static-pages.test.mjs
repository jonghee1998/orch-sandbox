// 레슨 열람은 로그인 없이 정적으로: 공용 SiteHeader/PageFrame, 레슨·홈·시작 페이지는
// (직접이든 다른 파일을 거쳐서든) lib/db·lib/auth/session·lib/server-session·next/headers를 import하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const FORBIDDEN_FILES = new Set(['lib/db.ts', 'lib/auth/session.ts', 'lib/server-session.ts']);
const FORBIDDEN_SPECS = [/^next\/headers(?:\/|$)/];
const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\sfrom\s*)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

export function importSpecs(src) {
  return [...src.matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2] ?? m[3]);
}

function resolveLocal(fromRel, spec) {
  let base;
  if (spec.startsWith('@/')) base = spec.slice(2);
  else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
  else return null;
  const tries = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  for (const t of tries) {
    const abs = path.join(ROOT, t);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return t;
  }
  return null;
}

/** start 파일에서 닿는 모든 로컬 파일과 금지된 import를 모은다. */
function reach(startRel) {
  const seen = new Set();
  const bad = [];
  const stack = [[startRel, [startRel]]];
  while (stack.length) {
    const [rel, chain] = stack.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    if (FORBIDDEN_FILES.has(rel)) {
      bad.push(chain.join(' → '));
      continue;
    }
    if (!/\.(tsx?|mjs|js)$/.test(rel)) continue;
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const spec of importSpecs(src)) {
      if (FORBIDDEN_SPECS.some((re) => re.test(spec))) {
        bad.push([...chain, spec].join(' → '));
        continue;
      }
      const next = resolveLocal(rel, spec);
      if (next) stack.push([next, [...chain, next]]);
    }
  }
  return { seen, bad };
}

function walk(dir, out = []) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) walk(rel, out);
    else if (/\.(tsx?)$/.test(e.name)) out.push(rel);
  }
  return out;
}

const STATIC_ROOTS = [
  'components/SiteHeader.tsx',
  'components/PageFrame.tsx',
  'app/page.tsx',
  ...walk('app/learn'),
  ...walk('app/start'),
  ...walk('app/glossary'),
  ...walk('app/progress'),
];

test('판정: import 모양과 금지 대상을 잡는다', () => {
  assert.deepEqual(importSpecs("import { cookies } from 'next/headers';"), ['next/headers']);
  assert.deepEqual(importSpecs("import type { X } from '../lib/db.ts';"), ['../lib/db.ts']);
  assert.deepEqual(importSpecs("const m = await import('../lib/auth/session.ts');"), ['../lib/auth/session.ts']);
  assert.deepEqual(importSpecs("export { a } from './b';"), ['./b']);
  assert.equal(resolveLocal('app/login/page.tsx', '../../lib/server-session'), 'lib/server-session.ts');
  // 계정 화면은 세션을 읽으니 판정이 잡아야 한다(판정이 실제로 동작하는지 확인)
  assert.ok(reach('app/login/page.tsx').bad.length > 0);
});

test('SiteHeader·PageFrame·레슨·홈·시작 페이지는 lib/db·lib/auth/session·next/headers에 닿지 않는다', () => {
  assert.ok(STATIC_ROOTS.includes('app/learn/[lesson]/page.tsx'));
  assert.ok(STATIC_ROOTS.includes('app/start/page.tsx'));
  const bad = STATIC_ROOTS.flatMap((f) => reach(f).bad);
  assert.deepEqual(bad, []);
  // 상단 바 로그인 표시 컴포넌트에도 닿는지(검사 범위 확인)
  assert.ok(reach('components/SiteHeader.tsx').seen.has('components/AccountLink.tsx'));
});

test('레슨 페이지는 정적 생성(generateStaticParams)을 유지하고 cookies()를 쓰지 않는다', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app/learn/[lesson]/page.tsx'), 'utf8');
  assert.match(src, /generateStaticParams/);
  for (const f of STATIC_ROOTS) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(s, /\bcookies\(\)/, f);
    assert.doesNotMatch(s, /force-dynamic/, f);
  }
});
