// docs/DEPLOY.md(운영자 배포·DB 설정 가이드) 내용 고정 테스트. 파일 읽기만 해요(DB·네트워크 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DOCS = 'docs';
const DEPLOY = join(DOCS, 'DEPLOY.md');

/** GitHub 제목 앵커: trim·소문자, 글자·숫자·밑줄·공백·하이픈 외 제거, 공백 → '-' */
export function slug(h) {
  return h
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '')
    .replace(/\s/g, '-');
}

/** 파일의 '#'로 시작하는 제목 줄들로 앵커 집합을 만들어요. */
export function anchorsOf(text) {
  const set = new Set();
  for (const line of text.split('\n')) {
    const m = /^#{1,6}\s+(.*)$/.exec(line);
    if (m) set.add(slug(m[1]));
  }
  return set;
}

const SECTIONS = [
  '한눈에 보는 순서',
  'Vercel 프로젝트와 Git 연결',
  '환경변수',
  '마이그레이션 적용',
  '관리자 발급',
  '배포 뒤 바로 볼 것',
  '되돌리기',
];

const read = () => readFileSync(DEPLOY, 'utf8');

/** '## 제목' 절 본문(다음 '## '까지) */
function section(text, title) {
  const start = text.indexOf(`\n## ${title}\n`);
  assert.ok(start >= 0, `'## ${title}' 절이 없어요`);
  const rest = text.slice(start + 1);
  const next = rest.indexOf('\n## ', 1);
  return next < 0 ? rest : rest.slice(0, next);
}

test('① 문서가 있고 마이그레이션 파일이 모두 이름순으로 나와요', () => {
  assert.ok(existsSync(DEPLOY));
  const t = read();
  const files = readdirSync('db/migrations').filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.length > 0);
  let prev = -1;
  for (const f of files) {
    const i = t.indexOf(f);
    assert.ok(i >= 0, `${f}가 문서에 없어요`);
    assert.ok(i > prev, `${f}의 첫 등장이 이름순이 아니에요`);
    prev = i;
  }
});

test('② 환경변수 이름 네 개가 모두 나와요', () => {
  const t = read();
  for (const name of ['DATABASE_URL', 'ADMIN_LOGIN_IDS', 'VERCEL_PROJECT_PRODUCTION_URL', 'VERCEL_URL']) {
    assert.ok(t.includes(name), name);
  }
});

test('③ 연결 문자열 모양이 없어요', () => {
  assert.doesNotMatch(read(), /postgres(ql)?:\/\/[^\s<]*@/);
});

test('④ 준비 중 안내와 판정 코드를 함께 언급해요', () => {
  const t = read();
  assert.ok(t.includes('준비 중'));
  assert.ok(t.includes('isSaveAvailable') || t.includes('lib/save-availability.ts'));
});

test('⑤ 일곱 절 제목이 이 순서로 있어요', () => {
  const heads = read()
    .split('\n')
    .filter((l) => l.startsWith('## '))
    .map((l) => l.slice(3).trim());
  assert.deepEqual(heads, SECTIONS);
});

test('⑥ psql 절차는 PG* 변수·.pgpass를 쓰고 예시에 연결 문자열 인수가 없어요', () => {
  const t = read();
  for (const s of ['--single-transaction', 'ON_ERROR_STOP=1', 'PGHOST', '.pgpass', 'chmod 600']) {
    assert.ok(t.includes(s), s);
  }
  const examples = [...(t.match(/`psql[^`]*`/g) ?? []), ...(t.match(/^\s*psql\s.*/gm) ?? [])];
  assert.ok(examples.length > 0, 'psql 예시가 없어요');
  for (const ex of examples) {
    assert.doesNotMatch(ex, /DATABASE_URL|:\/\/| -d /, ex);
  }
});

test('⑦ 관리자 발급 절: 숨김 입력·export·예시 아이디 형식', () => {
  const t = read();
  const s = section(t, '관리자 발급');
  for (const k of ['read -rs DATABASE_URL', 'export DATABASE_URL', 'ADMIN_LOGIN_IDS', 'npm run admin-account']) {
    assert.ok(s.includes(k), k);
  }
  const ids = [
    ...[...s.matchAll(/npm run admin-account -- (\S+)/g)].map((m) => m[1]),
    ...[...s.matchAll(/ADMIN_LOGIN_IDS=(\S+)/g)].map((m) => m[1]),
  ];
  assert.ok(ids.length >= 2, '예시 아이디가 없어요');
  for (const id of ids) assert.match(id, /^[a-z0-9]{4,20}$/);
  assert.ok(!t.includes('admin-example'));
});

test('⑧ 되돌리기 절: 이전 배포 처리와 자격 증명 폐기', () => {
  const s = section(read(), '되돌리기');
  assert.ok(s.includes('이전 배포'));
  assert.ok(s.includes('비밀번호를 바꿔') || s.includes('rotating-secrets'));
});

test('⑨ 한눈에 보는 순서: 운영 Neon → 공개 승인 → Production 환경변수', () => {
  const s = section(read(), '한눈에 보는 순서');
  const a = s.indexOf('운영 Neon');
  const b = s.indexOf('공개 승인');
  const c = s.indexOf('Production 환경변수');
  assert.ok(a >= 0 && b >= 0 && c >= 0);
  assert.ok(a < b && b < c);
});

test('⑩ 상대 링크의 파일·앵커가 실제로 있어요', () => {
  const t = read();
  const links = [...t.matchAll(/\]\(([^)\s#]+\.md)(?:#([^)\s]+))?\)/g)].filter((m) => !/^https?:/.test(m[1]));
  assert.ok(links.length > 0);
  for (const [, file, anchor] of links) {
    const p = join(DOCS, file);
    assert.ok(existsSync(p), `${file} 없음`);
    if (anchor) {
      assert.ok(anchorsOf(readFileSync(p, 'utf8')).has(anchor), `${file}#${anchor} 앵커 없음`);
    }
  }
  assert.ok(links.some((m) => m[1] === 'PM_HANDOFF.md'));
  assert.ok(links.some((m) => m[1] === 'ORCH_MANUAL.md'));
});

test('slug는 GitHub 앵커 규칙을 따라요', () => {
  assert.equal(slug('DB 마이그레이션과 학습 기록 API'), 'db-마이그레이션과-학습-기록-api');
  assert.equal(slug('다음 할 일'), '다음-할-일');
});

const DEPLOY_LINK_RE = /\]\(DEPLOY\.md(?:#([^)\s]*))?\)/g;
const deployLinks = (text) => [...text.matchAll(DEPLOY_LINK_RE)];

/** a부터 b 전까지(없으면 테스트 실패) */
function between(text, a, b) {
  const i = text.indexOf(a);
  assert.ok(i >= 0, `'${a}'가 없어요`);
  const j = text.indexOf(b, i + a.length);
  assert.ok(j >= 0, `'${a}' 뒤에 '${b}'가 없어요`);
  return text.slice(i, j);
}

test('⑪ ORCH_MANUAL·PM_HANDOFF의 DEPLOY.md 링크가 있고 앵커가 모두 실제 제목이에요', () => {
  const anchors = anchorsOf(read());
  for (const f of ['ORCH_MANUAL.md', 'PM_HANDOFF.md']) {
    const links = deployLinks(readFileSync(join(DOCS, f), 'utf8'));
    assert.ok(links.length > 0, `${f}에 DEPLOY.md 링크가 없어요`);
    for (const [whole, anchor] of links) {
      if (anchor !== undefined) assert.ok(anchors.has(anchor), `${f}: ${whole} 앵커 없음`);
    }
  }
});

test('⑫ PM_HANDOFF 0.의 1.·2.·5. 항목마다 DEPLOY.md 링크가 있어요', () => {
  const t = readFileSync(join(DOCS, 'PM_HANDOFF.md'), 'utf8');
  const ranges = [
    ['   1. **검증 환경', '   2. **운영 Neon'],
    ['   2. **운영 Neon', '   3. **'],
    ['   5. **운영 기능 공개', '- **월 1회'],
  ];
  for (const [a, b] of ranges) {
    assert.ok(deployLinks(between(t, a, b)).length > 0, `'${a.trim()}' 항목에 DEPLOY.md 링크가 없어요`);
  }
});

test('⑬ PM_HANDOFF 0.에 옛 psql 명령이 없고 1.은 가짜 데이터 전용 대상을 말해요', () => {
  const t = readFileSync(join(DOCS, 'PM_HANDOFF.md'), 'utf8');
  assert.ok(!between(t, '0. **계정 기능 공개 전', '- **월 1회').includes('psql -v ON_ERROR_STOP=1 -f'));
  const first = between(t, '   1. **검증 환경', '\n');
  assert.ok(first.includes('가짜 데이터'));
  assert.ok(!first.includes('별도 Neon 브랜치에'));
});
