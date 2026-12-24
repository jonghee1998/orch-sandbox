// lib/db.ts 연결 계층 검사(DB 없이 도는 npm test용).
// 1) DATABASE_URL 없이 import해도 예외가 없고, 첫 query/트랜잭션 때만 명확한 오류가 난다.
// 2) 'use client' 파일·app/**/page.tsx·components/**는 lib/db를 import하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('DATABASE_URL 없이 import해도 예외 없음, 첫 query·transaction 때만 명확한 오류', async () => {
  const saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    const db = await import('../lib/db.ts');
    assert.equal(typeof db.query, 'function');
    assert.equal(typeof db.transaction, 'function');
    assert.equal(typeof db.closeDb, 'function');
    await assert.rejects(() => db.query('SELECT 1'), (err) => {
      assert.ok(err instanceof db.DatabaseConfigError);
      assert.match(err.message, /DATABASE_URL/);
      return true;
    });
    let called = false;
    await assert.rejects(
      () => db.transaction(async () => { called = true; }),
      /DATABASE_URL/,
    );
    assert.equal(called, false, '연결 전에 콜백이 불리면 안 됨');
    await db.closeDb(); // 풀이 없어도 오류 없이 끝남
  } finally {
    if (saved !== undefined) process.env.DATABASE_URL = saved;
  }
});

const SKIP_DIRS = new Set(['node_modules', '.next', '.git']);
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

// import·export from·동적 import·require로 lib/db를 가리키는지 본다(@/lib/db, ../lib/db.ts 등).
const DB_IMPORT = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"](?:@\/|(?:\.\.?\/)+)?lib\/db(?:\.ts)?['"]/;
const SAME_DIR_DB = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]\.\/db(?:\.ts)?['"]/;

export function importsDb(source) {
  return DB_IMPORT.test(source);
}

test('판정 함수: lib/db import 형태를 잡는다', () => {
  for (const s of [
    "import { query } from '@/lib/db';",
    'import { query } from "../../lib/db.ts";',
    "export { query } from '../lib/db'",
    "const db = await import('@/lib/db');",
    "import '@/lib/db';",
  ]) assert.ok(importsDb(s), s);
  for (const s of [
    "import { x } from '@/lib/dbx';",
    "import { x } from '@/lib/survey';",
    "// lib/db는 쓰지 않음",
  ]) assert.ok(!importsDb(s), s);
});

test("'use client' 파일·app/**/page.tsx·components/**는 lib/db를 import하지 않음", () => {
  const files = [...walk('app'), ...walk('components'), ...walk('lib')];
  const bad = [];
  for (const f of files) {
    const rel = f.split(path.sep).join('/');
    const src = fs.readFileSync(f, 'utf8');
    const isClient = /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/.test(src);
    const isPage = /^app\/(?:.+\/)?page\.(?:tsx?|jsx?)$/.test(rel);
    const isComponent = rel.startsWith('components/');
    if (!(isClient || isPage || isComponent)) continue;
    const hit = importsDb(src) || (rel.startsWith('lib/') && SAME_DIR_DB.test(src));
    if (hit) bad.push(rel);
  }
  assert.deepEqual(bad, [], `lib/db를 직접 import하면 안 되는 파일: ${bad.join(', ')}`);
  // 검사 대상이 실제로 있는지(경로가 바뀌어 검사가 빈 채로 통과하지 않게)
  assert.ok(files.some((f) => /page\.tsx$/.test(f)), 'app/**/page.tsx가 있어야 함');
});

test("pg는 lib/db.ts에서만 import", () => {
  const files = [...walk('app'), ...walk('components'), ...walk('lib')];
  const PG = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]pg['"]/;
  const users = files.map((f) => f.split(path.sep).join('/')).filter((f) => PG.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(users, ['lib/db.ts']);
});
