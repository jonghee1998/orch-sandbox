import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A11Y_EXTRA_PAGES } from '../scripts/screens/a11y.mjs';
import { PAGES } from '../scripts/screens/checks.mjs';
import { decideScope, getChangedFiles, resolveScope } from '../scripts/screens/scope.mjs';

const RUN = 'orch/run-9';
const lesson13Paths = PAGES.map((p) => p.path).filter((p) => p.split('?')[0] === '/learn/1-3');

// 표: [이름, baseRef, changedFiles, 기대(mode와 확인할 값)]
const TABLE = [
  ['main으로 가는 PR은 전체', 'main', ['app/login/page.tsx'], { mode: 'full' }],
  ['base가 비면 전체', '', ['app/login/page.tsx'], { mode: 'full' }],
  ['로그인 화면만 바뀜', RUN, ['app/login/page.tsx'], { mode: 'scoped', paths: ['/login'], lessons: [] }],
  ['로그인 + 전역 CSS', RUN, ['app/login/page.tsx', 'app/globals.css'], { mode: 'full', reason: '공용 파일: app/globals.css' }],
  ['로그인 + lib', RUN, ['app/login/page.tsx', 'lib/ui-text.ts'], { mode: 'full', reason: '공용 파일: lib/ui-text.ts' }],
  ['문서만 바뀜', RUN, ['docs/x.md'], { mode: 'none' }],
  ['레슨 JSON 하나', RUN, ['content/lessons/1/1-3.json'], { mode: 'scoped', lessons: ['1-3'], pathsInclude: lesson13Paths }],
  ['API', RUN, ['app/api/me/route.ts'], { mode: 'full' }],
  ['관리자 화면', RUN, ['app/admin/page.tsx'], { mode: 'full' }],
  ['404 화면', RUN, ['app/not-found.tsx'], { mode: 'full' }],
  ['개인정보 처리방침(A11Y_EXTRA_PAGES)', RUN, ['app/privacy/page.tsx'], { mode: 'scoped', paths: ['/privacy'], lessons: [] }],
  ['내 정보 화면', RUN, ['app/me/page.tsx'], { mode: 'full' }],
  ['검사 코드 변경', RUN, ['scripts/screens/run.mjs'], { mode: 'full', reason: '검사 코드 변경: scripts/screens' }],
];

for (const [name, baseRef, changedFiles, want] of TABLE) {
  test(`decideScope 표: ${name} (base '${baseRef}', ${JSON.stringify(changedFiles)}) → ${want.mode}`, () => {
    const got = decideScope({ baseRef, changedFiles, forceFull: false });
    assert.equal(got.mode, want.mode, JSON.stringify(got));
    assert.equal(typeof got.reason, 'string');
    if (want.reason) assert.equal(got.reason, want.reason);
    if (want.paths) assert.deepEqual(got.paths, want.paths);
    if (want.lessons) assert.deepEqual(got.lessons, want.lessons);
    if (want.pathsInclude) {
      assert.ok(want.pathsInclude.length > 0, 'PAGES에 /learn/1-3 경로가 있어야 해요');
      for (const p of want.pathsInclude) assert.ok(got.paths.includes(p), `${p} 빠짐: ${JSON.stringify(got)}`);
    }
  });
}

test('SCREENS_FULL=1이면 scoped가 될 입력도 전체', () => {
  for (const [, baseRef, changedFiles] of TABLE) {
    assert.equal(decideScope({ baseRef, changedFiles, forceFull: true }).mode, 'full');
  }
  const exec = () => 'app/login/page.tsx\n';
  assert.equal(resolveScope({ env: { GITHUB_BASE_REF: RUN, SCREENS_FULL: '1' }, exec }).mode, 'full');
});

test('바뀐 파일 목록을 못 구하면(null) 전체', () => {
  assert.equal(decideScope({ baseRef: RUN, changedFiles: null }).mode, 'full');
});

test('경로·레슨은 중복 없이 모아요', () => {
  const got = decideScope({
    baseRef: RUN,
    changedFiles: ['app/login/page.tsx', 'app/login/LoginForm.tsx', 'content/lessons/1/1-3.json', 'content/lessons/1/1-3.json', 'README.md'],
  });
  assert.equal(got.mode, 'scoped');
  assert.deepEqual(got.lessons, ['1-3']);
  assert.equal(new Set(got.paths).size, got.paths.length);
  assert.ok(got.paths.includes('/login'));
});

test('app/learn/** 은 PAGES의 레슨 경로 전부', () => {
  const got = decideScope({ baseRef: RUN, changedFiles: ['app/learn/[id]/page.tsx'] });
  assert.equal(got.mode, 'scoped');
  const want = PAGES.map((p) => p.path).filter((p) => p.startsWith('/learn/'));
  assert.deepEqual([...got.paths].sort(), [...new Set(want)].sort());
});

test('A11Y_EXTRA_PAGES에만 있는 레슨 경로도 레슨 JSON 변경에서 골라요', () => {
  const extra = A11Y_EXTRA_PAGES.find((p) => p.startsWith('/learn/1-1'));
  assert.ok(extra);
  const got = decideScope({ baseRef: RUN, changedFiles: ['content/lessons/1/1-1.json'] });
  assert.equal(got.mode, 'scoped');
  assert.deepEqual(got.lessons, ['1-1']);
  assert.ok(got.paths.includes(extra));
});

test('공용 content 파일·이상한 레슨 파일 이름은 전체', () => {
  for (const f of ['content/curriculum.json', 'content/providers.json', 'content/lessons/1/x.json', 'content/lessons/2/1-3.json', 'package.json']) {
    assert.equal(decideScope({ baseRef: RUN, changedFiles: [f] }).mode, 'full', f);
  }
});

test('고른 경로가 검사 목록에 없으면 전체', () => {
  const pages = PAGES.filter((p) => p.path !== '/login');
  const got = decideScope({ baseRef: RUN, changedFiles: ['app/login/page.tsx'], pages, extraPages: [] });
  assert.equal(got.mode, 'full');
});

test('getChangedFiles: fetch 뒤 diff, 실패하면 null', () => {
  const calls = [];
  const ok = (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    return args[0] === 'diff' ? 'app/login/page.tsx\n\n' : '';
  };
  assert.deepEqual(getChangedFiles({ baseRef: RUN, exec: ok }), ['app/login/page.tsx']);
  assert.deepEqual(calls, [`git fetch --depth=1 origin ${RUN}`, 'git diff --name-only FETCH_HEAD HEAD']);
  const fail = () => {
    throw new Error('git 실패');
  };
  assert.equal(getChangedFiles({ baseRef: RUN, exec: fail }), null);
  assert.equal(getChangedFiles({ baseRef: '', exec: ok }), null);
  assert.equal(getChangedFiles({ baseRef: '--upload-pack=x', exec: ok }), null);
});

test('resolveScope: git이 실패하는 가짜 exec면 전체', () => {
  const fail = () => {
    throw new Error('git 실패');
  };
  assert.equal(resolveScope({ env: { GITHUB_BASE_REF: RUN }, exec: fail }).mode, 'full');
});

test('resolveScope: diff가 app/login/page.tsx인 가짜 exec면 scoped', () => {
  const exec = (cmd, args) => (args[0] === 'diff' ? 'app/login/page.tsx\n' : '');
  const got = resolveScope({ env: { GITHUB_BASE_REF: RUN }, exec });
  assert.equal(got.mode, 'scoped');
  assert.deepEqual(got.paths, ['/login']);
});

test('resolveScope: main이나 base 없음이면 git을 부르지 않고 전체', () => {
  const exec = () => {
    throw new Error('부르면 안 돼요');
  };
  assert.equal(resolveScope({ env: { GITHUB_BASE_REF: 'main' }, exec }).mode, 'full');
  assert.equal(resolveScope({ env: {}, exec }).mode, 'full');
});
