// 월 1회 내용 점검 도구(scripts/content-check.mjs) — DB 없이.
// - 실제 CLI를 임시 폴더(가짜 레슨)로 실행하면 결과 파일이 생기고 TODO 목록(레슨·필드)·오래된 updates·피드백 건너뜀이 표로 들어감
// - 이미 있는 문서는 표시 사이만 바뀌고 절차 글은 그대로, 다시 돌려도 표시 블록은 하나
// - 실제 저장소 레슨으로도 예외 없이 보고서가 만들어지고, docs/CONTENT_REVIEW.md에 절차·PM 메모·표시가 있음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  END,
  START,
  TOKEN,
  buildReport,
  feedbackCounts,
  findTodos,
  loadExtraContent,
  loadLessons,
  mergeIntoDoc,
  updatesStatus,
} from '../scripts/content-check.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const SCRIPT = path.join(ROOT, 'scripts', 'content-check.mjs');

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'content-check-'));
  const write = (rel, obj) => {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(obj));
  };
  // 가짜 레슨(검사기 형식 전체가 아니라 도구가 읽는 필드만)
  write('content/lessons/1/1-1.json', {
    id: '1-1',
    title: '가짜 레슨 하나',
    byLevel: {
      beginner: {
        explain: ['첫 문단', `버튼 이름은 ${TOKEN}예요`],
        practice: { byAi: { chatgpt: { steps: ['메뉴 열기', `설정 위치 ${TOKEN}`] } } },
      },
    },
    updates: [{ date: '2026-01-10', level: 'minor', note: '말투 정리' }],
  });
  write('content/lessons/1/1-10.json', { id: '1-10', title: '가짜 레슨 열', updates: [{ date: '2026-11-20', level: 'added', note: '추가' }] });
  write('content/lessons/2/2-1.json', { id: '2-1', title: '가짜 | 파이프 제목' });
  return root;
}

const env = { ...process.env };
delete env.DATABASE_URL;

test('CLI 실행: 결과 파일을 만들고 TODO·오래된 updates·피드백 건너뜀을 표로 씀', () => {
  const root = makeFixture();
  const out = path.join(root, 'docs', 'CONTENT_REVIEW.md');
  assert.equal(fs.existsSync(out), false);
  const stdout = execFileSync(process.execPath, [SCRIPT, '--root', root, '--today', '2026-12-04'], { env, encoding: 'utf8' });
  assert.ok(fs.existsSync(out), '결과 파일이 생겨야 해요');
  assert.match(stdout, /레슨 3개 점검/);
  const doc = fs.readFileSync(out, 'utf8');
  assert.ok(doc.includes(START) && doc.includes(END));
  assert.match(doc, /_생성: 2026-12-04/);
  assert.match(doc, /\| 레슨 수 \| 3 \|/);
  assert.match(doc, /\| TODO\(확인 필요\) 자리 \| 2 \(레슨 1개\) \|/);
  // 레슨별 현황: 정렬(1-1 < 1-10 < 2-1), 오래됨, 파이프 이스케이프, 피드백 '—'
  assert.match(doc, /\| 1-1 \| 가짜 레슨 하나 \| 2 \| 2026-01-10 \| 328 \| 예 \| — \|/);
  assert.match(doc, /\| 1-10 \| 가짜 레슨 열 \| 0 \| 2026-11-20 \| 14 \|  \| — \|/);
  assert.match(doc, /\| 2-1 \| 가짜 \\\| 파이프 제목 \| 0 \| 없음 \| — \| 예 \| — \|/);
  assert.ok(doc.indexOf('| 1-1 |') < doc.indexOf('| 1-10 |') && doc.indexOf('| 1-10 |') < doc.indexOf('| 2-1 |'));
  assert.match(doc, /\| 오래된 updates\(없음 또는 90일 넘음\) \| 2 \|/);
  assert.match(doc, /\| 피드백 수 \| 건너뜀\(DATABASE_URL 없음\) \|/);
  // TODO 목록: 레슨·필드 경로
  assert.match(doc, /<code>content\/lessons\/1\/1-1.json<\/code>/);
  assert.match(doc, /`byLevel\.beginner\.explain\[1\]`/);
  assert.match(doc, /`byLevel\.beginner\.practice\.byAi\.chatgpt\.steps\[1\]`/);
});

test('기존 문서는 표시 사이만 바뀌고, 다시 돌려도 블록은 하나', () => {
  const root = makeFixture();
  const out = path.join(root, 'review.md');
  fs.writeFileSync(out, `# 절차\n\n손으로 쓴 절차\n\n${START}\n옛 결과\n${END}\n\n꼬리 글\n`);
  for (let i = 0; i < 2; i++) {
    execFileSync(process.execPath, [SCRIPT, '--root', root, '--out', out, '--today', '2026-12-04', '--stale-days', '400'], { env });
  }
  const doc = fs.readFileSync(out, 'utf8');
  assert.ok(doc.startsWith('# 절차\n\n손으로 쓴 절차\n\n'));
  assert.ok(doc.endsWith('\n\n꼬리 글\n'));
  assert.ok(!doc.includes('옛 결과'));
  assert.equal(doc.split(START).length, 2);
  assert.match(doc, /\| 오래된 updates\(없음 또는 400일 넘음\) \| 1 \|/);
});

test('잘못된 옵션은 실패 코드로 끝남', () => {
  assert.throws(() => execFileSync(process.execPath, [SCRIPT, '--today', '12/04'], { env, stdio: 'pipe' }));
  assert.throws(() => execFileSync(process.execPath, [SCRIPT, '--what'], { env, stdio: 'pipe' }));
});

test('findTodos·updatesStatus·mergeIntoDoc 단위', () => {
  assert.deepEqual(
    findTodos({ a: [`x ${TOKEN} y ${TOKEN}`], b: { c: 'no' } }).map((t) => t.field),
    ['a[0]', 'a[0]'],
  );
  assert.deepEqual(updatesStatus({}, '2026-12-04', 90), { last: null, days: null, stale: true });
  assert.deepEqual(updatesStatus({ updates: [{ date: '2026-09-05' }, { date: '2026-06-01' }] }, '2026-12-04', 90), {
    last: '2026-09-05',
    days: 90,
    stale: false,
  });
  const merged = mergeIntoDoc('# 제목만\n', '결과');
  assert.ok(merged.startsWith('# 제목만\n\n## 점검 결과\n\n'));
  assert.ok(merged.includes(`${START}\n결과\n${END}`));
});

test('피드백: DATABASE_URL 없음·--no-db는 건너뜀, 연결 실패는 오류 이름만', async () => {
  assert.equal((await feedbackCounts({ env: {} })).counts, null);
  assert.match((await feedbackCounts({ useDb: false, env: { DATABASE_URL: 'x' } })).status, /--no-db/);
  // 열려 있지 않은 로컬 포트 — 주소·계정이 상태 문구에 나오면 안 됨
  const r = await feedbackCounts({ env: { DATABASE_URL: 'postgres://fakeuser:fakepw@127.0.0.1:1/fakedb' } });
  assert.equal(r.counts, null);
  assert.match(r.status, /^건너뜀\(DB 연결·조회 실패: \w+\)$/);
  assert.ok(!/fakeuser|fakepw|127\.0\.0\.1/.test(r.status));
});

test('실제 저장소 레슨으로 보고서가 만들어지고 문서에 절차·PM 메모·표시가 있음', () => {
  const lessons = loadLessons(ROOT);
  assert.ok(lessons.length > 0);
  const report = buildReport({ lessons, today: '2026-12-04', staleDays: 90, feedback: { status: '건너뜀', counts: null } });
  assert.match(report, new RegExp(`\\| 레슨 수 \\| ${lessons.length} \\|`));
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'CONTENT_REVIEW.md'), 'utf8');
  for (const s of [START, END, '점검 절차', '확인 필요 항목 웹 확인', '레슨 수정 계획', 'updates 등급 기록', 'PM이 `.github/workflows/`에 추가']) {
    assert.ok(doc.includes(s), `문서에 '${s}'`);
  }
  assert.ok(doc.indexOf(START) < doc.indexOf('| 레슨 수 |'), '도구 결과가 표시 안에 들어 있어야 해요');
});

// 레슨 밖 파일(content/providers.json·content/glossary.json) — 지어낸 가짜 파일로만
function writeExtras(root, { providers, glossary }) {
  const put = (rel, text) => {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  if (providers !== undefined) put('content/providers.json', providers);
  if (glossary !== undefined) put('content/glossary.json', glossary);
}

test('레슨 밖 파일: TODO 자리가 요약 수와 파일별 칸에 나옴', () => {
  const root = makeFixture();
  writeExtras(root, {
    providers: JSON.stringify({ providers: [{ id: 'fake-ai', plans: [{ id: 'free', note: `한도 ${TOKEN}` }, { id: 'pro', note: `가격 ${TOKEN}` }] }] }),
    glossary: JSON.stringify({ terms: [{ term: '가짜 용어', short: `뜻 ${TOKEN}` }, { term: '다른 용어', short: '설명' }] }),
  });
  const extras = loadExtraContent(root);
  assert.deepEqual(extras.map((x) => [x.file, x.todos.length]), [['content/providers.json', 2], ['content/glossary.json', 1]]);
  execFileSync(process.execPath, [SCRIPT, '--root', root, '--today', '2026-12-04', '--no-db'], { env });
  const doc = fs.readFileSync(path.join(root, 'docs', 'CONTENT_REVIEW.md'), 'utf8');
  assert.match(doc, /\| TODO\(확인 필요\) 자리 \| 2 \(레슨 1개\) \|/, '레슨 수는 그대로');
  assert.match(doc, /\| 레슨 밖 파일의 TODO\(확인 필요\) 자리 \| 3 \(파일 2개 \/ 훑은 파일 2개\) \|/);
  assert.match(doc, /<summary><code>content\/providers.json<\/code> — 2개<\/summary>/);
  assert.match(doc, /<summary><code>content\/glossary.json<\/code> — 1개<\/summary>/);
  assert.match(doc, /`providers\[0\]\.plans\[1\]\.note` \| 가격 TODO\(확인 필요\) \|/);
  assert.match(doc, /`terms\[0\]\.short`/);
  // 파일별 칸은 레슨 목록 뒤
  assert.ok(doc.indexOf('content/lessons/1/1-1.json') < doc.indexOf('<code>content/providers.json</code>'));
});

test('레슨 밖 파일이 없으면 0이고 오류가 아니며, 출력은 예전과 같음', () => {
  const root = makeFixture();
  assert.deepEqual(loadExtraContent(root), []);
  execFileSync(process.execPath, [SCRIPT, '--root', root, '--today', '2026-12-04', '--no-db'], { env });
  const doc = fs.readFileSync(path.join(root, 'docs', 'CONTENT_REVIEW.md'), 'utf8');
  assert.ok(!doc.includes('레슨 밖 파일'));
  const lessons = loadLessons(root);
  const base = { lessons, today: '2026-12-04', staleDays: 90, feedback: { status: '건너뜀', counts: null } };
  assert.equal(buildReport({ ...base, extras: [] }), buildReport(base));
  // 파일은 있지만 자리가 0개면 요약 줄은 0, 파일별 칸은 없음
  writeExtras(root, { glossary: JSON.stringify({ terms: [{ term: '가짜', short: '설명' }] }) });
  const report = buildReport({ ...base, extras: loadExtraContent(root) });
  assert.match(report, /\| 레슨 밖 파일의 TODO\(확인 필요\) 자리 \| 0 \(파일 0개 \/ 훑은 파일 1개\) \|/);
  assert.ok(!report.includes('<code>content/glossary.json</code>'));
});

test('레슨 밖 파일의 JSON이 깨졌으면 실패 코드와 파일 이름', () => {
  const root = makeFixture();
  writeExtras(root, { providers: '{}', glossary: '{ "terms": [ 깨진' });
  assert.throws(() => loadExtraContent(root), /content\/glossary\.json/);
  let failed = null;
  try {
    execFileSync(process.execPath, [SCRIPT, '--root', root, '--today', '2026-12-04', '--no-db'], { env, stdio: 'pipe', encoding: 'utf8' });
  } catch (err) {
    failed = err;
  }
  assert.ok(failed, '실패 코드로 끝나야 해요');
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /content\/glossary\.json/);
  assert.equal(fs.existsSync(path.join(root, 'docs', 'CONTENT_REVIEW.md')), false, '깨지면 결과 파일을 쓰지 않아요');
});
