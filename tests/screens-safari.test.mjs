// 엔진 2.141.0 재발 방지: 화면 검사가 크롬만 찍던 상태로 돌아가지 않게(아이폰은 사파리 엔진).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { encode } from '../scripts/screens/log-dump.mjs';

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

test('마지막 줄의 되돌리기 안내는 있는 파일 이름이다', () => {
  const lines = dump({ 'a-390.png': 10 }).out.trim().split('\n');
  const last = lines[lines.length - 1];
  assert.equal(last, '사진 1장을 로그에 찍음. 되돌리기: node scripts/screens/log-dump.mjs in <잡 로그> <폴더>');
  assert.ok(existsSync('scripts/screens/log-dump.mjs'));
  assert.doesNotMatch(last, /screens-log/);
});

test('한도보다 큰 사진 하나뿐이면 0장, 끝나는 번호는 0', () => {
  const { out, code } = dump({ 'a-390.png': 5 * 1024 * 1024 });
  assert.match(out, /사진 0장을 로그에 찍음\. 되돌리기: node scripts\/screens\/log-dump\.mjs in /);
  assert.equal(code, 0);
});

test('폴더가 없으면 없음 안내', () => {
  const r = spawnSync('node', ['scripts/screens/log-dump.mjs', 'out', '/nonexistent-shots'], { encoding: 'utf8' });
  assert.match(r.stdout, /사진 폴더 \/nonexistent-shots 없음/);
});

// 로그에서 되돌리기: 못 되돌린 사진 이름 알림
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(9000, 1)]);
function undump(text) {
  const dir = mkdtempSync(join(tmpdir(), 'undump-'));
  const log = join(dir, 'log.txt');
  writeFileSync(log, text);
  const r = spawnSync('node', ['scripts/screens/log-dump.mjs', 'in', log, join(dir, 'o')], { encoding: 'utf8' });
  return { lines: r.stdout.trim().split('\n'), code: r.status };
}
const enc = (names) => encode(names.map((name) => ({ name, data: png() })));
const cutEnd = (t, name) => t.slice(0, t.indexOf('=====SHOT-END ' + name));

test('b의 끝 줄이 잘리면 다음 줄에 못 되돌린 b, 끝나는 번호 0', () => {
  const { lines, code } = undump(cutEnd(enc(['a-390.png', 'b-390.png']), 'b-390.png'));
  assert.deepEqual(lines, ['사진 1장 저장: a-390.png', '못 되돌린 사진: b-390.png']);
  assert.equal(code, 0);
});

test('둘 다 온전하면 줄이 더 안 생김', () => {
  assert.deepEqual(undump(enc(['a-390.png', 'b-390.png'])).lines, ['사진 2장 저장: a-390.png, b-390.png']);
});

test('하나뿐인 a가 잘리면 0장과 못 되돌린 a, 끝나는 번호 1', () => {
  const { lines, code } = undump(cutEnd(enc(['a-390.png']), 'a-390.png'));
  assert.deepEqual(lines, ['사진 0장 저장: (없음)', '못 되돌린 사진: a-390.png']);
  assert.equal(code, 1);
});

test('사이에 다른 글이 끼거나 PNG가 아니면 못 되돌린 사진', () => {
  const t = '=====SHOT-BEGIN c-390.png\nAAAA\n로그 글\n=====SHOT-END c-390.png\n=====SHOT-BEGIN d-390.png\nAAAAAAAAAAAA\n=====SHOT-END d-390.png\n' + enc(['a-390.png']);
  assert.deepEqual(undump(t).lines, ['사진 1장 저장: a-390.png', '못 되돌린 사진: c-390.png, d-390.png']);
});

test('없는 로그 파일은 표준 오류 한 줄, 끝나는 번호 1, 폴더는 안 만듦', () => {
  const o = join(mkdtempSync(join(tmpdir(), 'nolog-')), 'o');
  const r = spawnSync('node', ['scripts/screens/log-dump.mjs', 'in', '/tmp/nope.log', o], { encoding: 'utf8' });
  assert.equal(r.stderr, '로그 파일 /tmp/nope.log 없음\n');
  assert.equal(r.stdout, '');
  assert.equal(r.status, 1);
  assert.equal(existsSync(o), false);
});

test('있는데 못 읽는 로그(폴더를 로그로 줌)는 없음 한 줄이 아니라 전처럼 오류', () => {
  const d = mkdtempSync(join(tmpdir(), 'dirlog-'));
  const r = spawnSync('node', ['scripts/screens/log-dump.mjs', 'in', d, join(d, 'o')], { encoding: 'utf8' });
  assert.match(r.stderr, /EISDIR/);
  assert.doesNotMatch(r.stderr, /없음/);
  assert.equal(r.status, 1);
});

test('로그나 폴더 이름이 없으면 쓰는 법과 끝나는 번호 2', () => {
  const r = spawnSync('node', ['scripts/screens/log-dump.mjs', 'in', '/tmp/nope.log'], { encoding: 'utf8' });
  assert.match(r.stderr, /^쓰는 법: /);
  assert.equal(r.status, 2);
});

test('사진 줄이 없는 로그는 그대로', () => {
  const { lines, code } = undump('그냥 글\n');
  assert.deepEqual(lines, ['사진 0장 저장: (없음)']);
  assert.equal(code, 1);
});
