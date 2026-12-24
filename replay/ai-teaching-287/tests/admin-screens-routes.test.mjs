// 화면 테스트가 진짜 관리 화면 경로를 모두 여는지(관리자가 아니면 404 확인). app/admin 아래 page를 더하고 목록에 안 넣으면 실패해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ADMIN_PATHS, lockedOk } from '../scripts/screens/admin-routes.mjs';

function pages(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...pages(p));
    else if (/^page\.(tsx|ts|jsx|js)$/.test(n)) out.push(p.replace(/\\/g, '/'));
  }
  return out;
}

test('관리 화면 경로 목록이 app/admin 의 모든 page 파일을 연다', () => {
  const listed = new Set(ADMIN_PATHS.map((r) => r.page));
  const all = pages('app/admin');
  assert.deepEqual(all.filter((p) => !listed.has(p)), [], '화면 테스트 목록(scripts/screens/admin-routes.mjs)에 없는 관리 화면');
  for (const r of ADMIN_PATHS) assert.ok(all.includes(r.page), `없는 page 파일: ${r.page}`);
});

test('관리 경로는 관리자가 아니면 404만 통과', () => {
  assert.equal(lockedOk(404), true);
  for (const s of [200, 302, 401, 403, 500]) assert.equal(lockedOk(s), false, String(s));
});

test('CI 화면 테스트(npm run screens)가 관리 화면 검사까지 돌린다', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.match(pkg.scripts.screens, /screens:admin/);
  assert.match(readFileSync('scripts/screens/admin-frame.mjs', 'utf8'), /ADMIN_PATHS/);
});
