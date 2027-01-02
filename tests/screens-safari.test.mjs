// 엔진 2.141.0 재발 방지: 화면 검사가 크롬만 찍던 상태로 돌아가지 않게(아이폰은 사파리 엔진).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('화면 검사는 크롬 390과 사파리(WebKit) 390·360을 찍고, CI는 webkit을 깔고 사진을 로그에 남긴다', () => {
  const run = readFileSync('scripts/screens/run.mjs', 'utf8');
  assert.match(run, /pw\.webkit/);
  assert.match(run, /tag: '-webkit', widths: \[390, 360\]/);
  assert.match(run, /\$\{name\}\$\{tag\}-\$\{w\}\.png/);
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.match(ci, /browser\.sh" chromium webkit/);
  assert.match(ci, /shots\.mjs/);
  assert.match(ci, /node scripts\/screens\/log-dump\.mjs out \.screens/);
});

// 로그에 찍은 사진 장수: 크기 한도로 뺀 사진은 세지 않는다.
function dump(files) {
  const dir = mkdtempSync(join(tmpdir(), 'shots-'));
  for (const [n, size] of Object.entries(files)) writeFileSync(join(dir, n), Buffer.alloc(size, 1));
  const r = spawnSync('node', ['scripts/screens/log-dump.mjs', 'out', dir], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return { out: r.stdout, code: r.status };
}

test('3,000,008바이트 사진 둘이면 b를 뺐다고 적고 1장이라고 적는다', () => {
  const { out, code } = dump({ 'a-390.png': 3000008, 'b-390.png': 3000008 });
  assert.match(out, /b-390\.png은 뺌/);
  assert.match(out, /사진 1장을 로그에 찍음/);
  assert.equal(code, 0);
});

test('작은 사진 둘은 2장', () => {
  assert.match(dump({ 'a-390.png': 10, 'b-390.png': 10 }).out, /사진 2장을 로그에 찍음/);
});

test('한도보다 큰 사진 하나뿐이면 0장, 끝나는 번호는 0', () => {
  const { out, code } = dump({ 'a-390.png': 5 * 1024 * 1024 });
  assert.match(out, /사진 0장을 로그에 찍음/);
  assert.equal(code, 0);
});

test('폴더가 없으면 없음 안내', () => {
  const r = spawnSync('node', ['scripts/screens/log-dump.mjs', 'out', '/nonexistent-shots'], { encoding: 'utf8' });
  assert.match(r.stdout, /사진 폴더 \/nonexistent-shots 없음/);
});
