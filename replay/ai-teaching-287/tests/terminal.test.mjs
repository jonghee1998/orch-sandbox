// 연습용 터미널(terminal) 검사: 명령 해석(pwd·ls·cd·mkdir·touch·cat·echo >·rm·python·node·없는 명령·clear·help)·
// 위·아래 화살표 기록·할 일 체크·스키마(본문 블록·practice.terminal)·렌더(두 칸·aria)·5-4·5-6 실습 칸·CSS·브라우저 안에서만 동작.
// 블록 문장·파일은 형식 확인용으로 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Terminal } from '../app/learn/[lesson]/Terminal.ts';
import { TerminalView, terminalLive, CHECK_BOLD_PATH } from '../app/learn/[lesson]/TerminalView.ts';
import { LessonV3View, practiceExtra } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, SECTION_BLOCK_TYPES, blockTexts, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { lessonStyleProblems, v3StructureProblems } from '../lib/lesson-style.ts';
import { v3Practice } from '../lib/lesson-view.ts';
import {
  NODE_VERSION,
  PYTHON_VERSION,
  TERMINAL_HOME,
  TERMINAL_START,
  checkTask,
  createTerminal,
  displayPath,
  historyStep,
  resolvePath,
  runCommand,
  tokenize,
} from '../lib/terminal.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const T = UI_TEXT.lessonV3.terminal;
const GLOSSARY = new Set(['server']);
const ICONS = loadIconNames();
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음:\n${errs.join('\n')}`);
const count = (html, s) => html.split(s).length - 1;

const TB = {
  intro: '한 줄씩 쳐 봐요.',
  files: {
    'hello.py': { content: 'print("안녕")\n', output: '안녕' },
    'app.js': { content: 'console.log("hi")\n', output: 'hi' },
    'simple.py': 'print("하나")\nprint(\'둘\')\n',
    '메모.txt': '첫 줄\n둘째 줄\n',
    '자료/': '',
    '자료/깊은/표.csv': 'a,b\n',
  },
  tasks: [
    { text: '폴더 만들기', check: { exists: '새폴더/' } },
    { text: '들어가기', check: { cwd: '새폴더' } },
    { text: '파일 만들기', check: { exists: '새폴더/a.txt' } },
    { text: '목록 보기', check: { cmd: '^ls$', ok: true, cwd: '새폴더' } },
    { text: '오류 보기', check: { cmd: '^python3? \\S+$', ok: false } },
  ],
};

/** 명령 여러 줄을 차례로 실행하고 마지막 결과를 돌려줘요 */
function runAll(cmds, block = TB) {
  let s = createTerminal(block);
  let r = null;
  const results = [];
  for (const c of cmds) {
    r = runCommand(s, block, c);
    s = r.state;
    results.push(r);
  }
  return { s, r, results };
}
const texts = (r) => r.output.map((l) => l.text);

// ---------- 경로 ----------
test('경로: 상대·절대·~·..·.를 절대 경로로 풀고, 집 폴더 아래는 ~로 줄여 보여요', () => {
  assert.equal(TERMINAL_START, `${TERMINAL_HOME}/코드연습`);
  assert.equal(resolvePath(TERMINAL_START, '자료'), `${TERMINAL_START}/자료`);
  assert.equal(resolvePath(TERMINAL_START, '..'), TERMINAL_HOME);
  assert.equal(resolvePath(TERMINAL_START, '../..'), '/Users');
  assert.equal(resolvePath(TERMINAL_START, '/../../..'), '/');
  assert.equal(resolvePath('/tmp', '~'), TERMINAL_HOME);
  assert.equal(resolvePath('/tmp', '~/코드연습/./자료/'), `${TERMINAL_START}/자료`);
  assert.equal(resolvePath(TERMINAL_START, '/Users'), '/Users');
  assert.equal(displayPath(TERMINAL_START), '~/코드연습');
  assert.equal(displayPath(TERMINAL_HOME), '~');
  assert.equal(displayPath('/Users'), '/Users');
});

test('명령 나누기: 빈칸으로 나누고 따옴표 안 빈칸은 그대로, >·>>는 따로 떼요', () => {
  assert.deepEqual(tokenize('  echo   안녕 하세요 '), ['echo', '안녕', '하세요']);
  assert.deepEqual(tokenize('echo "안녕 하세요" > a.txt'), ['echo', '안녕 하세요', '>', 'a.txt']);
  assert.deepEqual(tokenize("echo '둘'>>a.txt"), ['echo', '둘', '>>', 'a.txt']);
  assert.deepEqual(tokenize('echo ""'), ['echo', '']);
});

// ---------- 명령 ----------
test('처음 상태: 처음 위치는 ~/코드연습, files의 파일·폴더(/로 끝나면 빈 폴더, 중간 폴더도)가 있어요', () => {
  const s = createTerminal(TB);
  assert.equal(s.cwd, TERMINAL_START);
  assert.deepEqual(s.lines, []);
  assert.deepEqual(s.history, []);
  assert.deepEqual(s.done, [false, false, false, false, false]);
  assert.equal(s.nodes[`${TERMINAL_START}/자료`].kind, 'dir');
  assert.equal(s.nodes[`${TERMINAL_START}/자료/깊은`].kind, 'dir');
  assert.equal(s.nodes[`${TERMINAL_START}/hello.py`].kind, 'file');
});

test('pwd는 지금 위치의 전체 경로, 친 줄은 위치·프롬프트와 함께 남아요', () => {
  const { r, s } = runAll(['pwd']);
  assert.ok(r.ok);
  assert.deepEqual(texts(r), [TERMINAL_START]);
  assert.deepEqual(s.lines, [
    { kind: 'cmd', where: '~/코드연습', text: 'pwd' },
    { kind: 'out', text: TERMINAL_START },
  ]);
});

test('ls: 이름 순 한 줄(폴더는 뒤에 /), 경로를 주면 그 폴더, 빈 폴더는 아무것도 없고, 옵션(-a)·없는 경로는 오류', () => {
  assert.deepEqual(texts(runAll(['ls']).r), ['app.js  hello.py  simple.py  메모.txt  자료/']);
  assert.deepEqual(texts(runAll(['ls 자료']).r), ['깊은/']);
  assert.deepEqual(texts(runAll(['ls hello.py']).r), ['hello.py']);
  const empty = runAll(['mkdir 빈', 'ls 빈']).r;
  assert.ok(empty.ok);
  assert.deepEqual(texts(empty), []);
  const a = runAll(['ls -a']).r;
  assert.equal(a.ok, false);
  assert.match(texts(a)[0], /^ls: .*-a/);
  const none = runAll(['ls 없음']).r;
  assert.equal(none.ok, false);
  assert.deepEqual(none.output, [{ kind: 'err', text: 'ls: 없음: No such file or directory' }]);
});

test('cd: 상대·..·~·절대 경로·인자 없음(집 폴더)으로 옮기고, 없는 폴더·파일이면 오류(위치 그대로)', () => {
  assert.equal(runAll(['cd 자료']).s.cwd, `${TERMINAL_START}/자료`);
  assert.equal(runAll(['cd 자료/깊은', 'cd ..']).s.cwd, `${TERMINAL_START}/자료`);
  assert.equal(runAll(['cd ..']).s.cwd, TERMINAL_HOME);
  assert.equal(runAll(['cd 자료', 'cd ~']).s.cwd, TERMINAL_HOME);
  assert.equal(runAll(['cd 자료', 'cd']).s.cwd, TERMINAL_HOME);
  assert.equal(runAll(['cd /Users']).s.cwd, '/Users');
  assert.equal(runAll(['cd ~/코드연습/자료']).s.cwd, `${TERMINAL_START}/자료`);
  const none = runAll(['cd 없음']);
  assert.equal(none.r.ok, false);
  assert.equal(none.s.cwd, TERMINAL_START);
  assert.deepEqual(texts(none.r), ['cd: no such file or directory: 없음']);
  assert.deepEqual(texts(runAll(['cd hello.py']).r), ['cd: not a directory: hello.py']);
  // 옮긴 뒤 줄 앞 위치가 바뀌어요
  const { s } = runAll(['cd 자료', 'pwd']);
  assert.equal(s.lines.at(-2).where, '~/코드연습/자료');
});

test('mkdir: 새 폴더(여러 개도), 이미 있으면·위 폴더가 없으면·이름이 없으면 오류', () => {
  const { s, r } = runAll(['mkdir 가 나']);
  assert.ok(r.ok);
  assert.equal(s.nodes[`${TERMINAL_START}/가`].kind, 'dir');
  assert.equal(s.nodes[`${TERMINAL_START}/나`].kind, 'dir');
  assert.deepEqual(texts(runAll(['mkdir 자료']).r), ['mkdir: 자료: File exists']);
  assert.deepEqual(texts(runAll(['mkdir 없음/새']).r), ['mkdir: 없음/새: No such file or directory']);
  assert.equal(runAll(['mkdir']).r.ok, false);
  assert.equal(runAll(['mkdir -p 가/나']).r.ok, false, '옵션은 받지 않아요');
});

test('touch: 빈 파일을 만들고, 이미 있으면 내용을 그대로 둬요. 위 폴더가 없으면 오류', () => {
  const { s, r } = runAll(['touch 새.txt', 'touch 메모.txt']);
  assert.ok(r.ok);
  assert.deepEqual(s.nodes[`${TERMINAL_START}/새.txt`], { kind: 'file', content: '' });
  assert.equal(s.nodes[`${TERMINAL_START}/메모.txt`].content, '첫 줄\n둘째 줄\n');
  assert.deepEqual(texts(runAll(['touch 없음/a.txt']).r), ['touch: 없음/a.txt: No such file or directory']);
});

test('cat: 파일 내용을 줄마다, 빈 파일은 아무것도 없고, 폴더·없는 파일은 오류', () => {
  assert.deepEqual(texts(runAll(['cat 메모.txt']).r), ['첫 줄', '둘째 줄']);
  assert.deepEqual(texts(runAll(['touch 빈.txt', 'cat 빈.txt']).r), []);
  assert.deepEqual(texts(runAll(['cat 자료']).r), ['cat: 자료: Is a directory']);
  const none = runAll(['cat 없음.txt']).r;
  assert.equal(none.ok, false);
  assert.deepEqual(none.output, [{ kind: 'err', text: 'cat: 없음.txt: No such file or directory' }]);
});

test('echo: 글을 보여 주고, > 는 파일에 덮어쓰고 >> 는 뒤에 붙여요. 폴더나 없는 폴더 안이면 오류', () => {
  assert.deepEqual(texts(runAll(['echo 안녕 하세요']).r), ['안녕 하세요']);
  const w = runAll(['echo 안녕 > 인사.txt', 'cat 인사.txt']);
  assert.deepEqual(w.results[0].output, [], '파일로 보내면 화면에는 안 나와요');
  assert.deepEqual(texts(w.r), ['안녕']);
  assert.deepEqual(texts(runAll(['echo "새 글" > 메모.txt', 'cat 메모.txt']).r), ['새 글'], '> 는 원래 내용을 덮어써요');
  assert.deepEqual(texts(runAll(['echo 하나 > a.txt', 'echo 둘 >> a.txt', 'cat a.txt']).r), ['하나', '둘']);
  assert.equal(runAll(['echo 가 > 자료']).r.ok, false);
  assert.equal(runAll(['echo 가 > 없음/a.txt']).r.ok, false);
});

test('rm: 파일만 지우고, 폴더·옵션(-r)·없는 파일은 오류', () => {
  const { s, r } = runAll(['rm 메모.txt']);
  assert.ok(r.ok);
  assert.equal(s.nodes[`${TERMINAL_START}/메모.txt`], undefined);
  assert.deepEqual(texts(runAll(['rm 자료']).r), ['rm: 자료: is a directory']);
  const rf = runAll(['rm -rf 자료']);
  assert.equal(rf.r.ok, false);
  assert.ok(rf.s.nodes[`${TERMINAL_START}/자료`], '폴더는 그대로');
  assert.deepEqual(texts(runAll(['rm 없음.txt']).r), ['rm: 없음.txt: No such file or directory']);
});

test('python·python3: 정해 둔 출력을 보여 주고, 출력이 없으면 print("…") 한 줄짜리만 흉내, 없는 파일은 실제와 비슷한 오류', () => {
  assert.deepEqual(texts(runAll(['python hello.py']).r), ['안녕']);
  assert.deepEqual(texts(runAll(['python3 hello.py']).r), ['안녕']);
  assert.deepEqual(texts(runAll(['python simple.py']).r), ['하나', '둘']);
  assert.deepEqual(texts(runAll(['cd 자료', 'python ../hello.py']).r), ['안녕'], '상대 경로');
  assert.deepEqual(texts(runAll(['echo "x = 1" > a.py', 'python a.py']).r), [], '흉내 못 내는 코드는 출력 없음');
  const none = runAll(['python 없음.py']).r;
  assert.equal(none.ok, false);
  assert.deepEqual(none.output, [{ kind: 'err', text: `python: can't open file '${TERMINAL_START}/없음.py': [Errno 2] No such file or directory` }]);
  assert.match(texts(runAll(['python3 없음.py']).r)[0], /^python3: can't open file/);
  assert.deepEqual(texts(runAll(['python --version']).r), [PYTHON_VERSION]);
  assert.equal(runAll(['python']).r.ok, false, '파일 이름이 없으면 안내');
});

test('node: 정해 둔 출력, 없는 파일은 Cannot find module 오류', () => {
  assert.deepEqual(texts(runAll(['node app.js']).r), ['hi']);
  const none = runAll(['node 없음.js']).r;
  assert.equal(none.ok, false);
  assert.deepEqual(texts(none), [`Error: Cannot find module '${TERMINAL_START}/없음.js'`]);
  assert.deepEqual(texts(runAll(['node --version']).r), [NODE_VERSION]);
});

test('없는 명령은 command not found, help는 명령 목록, clear는 화면을 지우고, 빈 줄은 프롬프트만 남겨요', () => {
  const nf = runAll(['dir']).r;
  assert.equal(nf.ok, false);
  assert.deepEqual(nf.output, [{ kind: 'err', text: 'command not found: dir' }]);
  assert.deepEqual(texts(runAll(['sudo rm 메모.txt']).r), ['command not found: sudo']);
  const help = texts(runAll(['help']).r).join('\n');
  for (const c of ['pwd', 'ls', 'cd', 'mkdir', 'touch', 'cat', 'echo', 'rm', 'python', 'node', 'clear']) assert.match(help, new RegExp(`\\b${c}\\b`), c);
  const cl = runAll(['pwd', 'ls', 'clear']);
  assert.deepEqual(cl.s.lines, []);
  assert.deepEqual(cl.s.history, ['pwd', 'ls', 'clear'], '지워도 명령 기록은 남아요');
  const blank = runAll(['   ']);
  assert.deepEqual(blank.s.lines, [{ kind: 'cmd', where: '~/코드연습', text: '' }]);
  assert.deepEqual(blank.s.history, [], '빈 줄은 기록하지 않아요');
});

test('원래 상태는 바뀌지 않아요(새 상태를 돌려줘요)', () => {
  const s0 = createTerminal(TB);
  const snap = structuredClone(s0);
  runCommand(s0, TB, 'mkdir 새폴더');
  runCommand(s0, TB, 'cd 자료');
  runCommand(s0, TB, 'rm 메모.txt');
  assert.deepEqual(s0, snap);
});

// ---------- 위·아래 화살표 기록 ----------
test('위 화살표는 전에 친 명령을 최근 것부터, 아래 화살표는 다시 내려와 쓰던 줄로 돌아가요', () => {
  const { s } = runAll(['pwd', 'ls', 'ls', 'cd 자료']);
  assert.deepEqual(s.history, ['pwd', 'ls', 'cd 자료'], '바로 앞과 같은 명령은 한 번만');
  let pos = s.history.length;
  let r = historyStep(s.history, pos, 'up', '쓰던');
  assert.deepEqual(r, { pos: 2, value: 'cd 자료' });
  r = historyStep(s.history, r.pos, 'up', '쓰던');
  assert.deepEqual(r, { pos: 1, value: 'ls' });
  r = historyStep(s.history, r.pos, 'up', '쓰던');
  r = historyStep(s.history, r.pos, 'up', '쓰던');
  assert.deepEqual(r, { pos: 0, value: 'pwd' }, '맨 앞에서 멈춰요');
  r = historyStep(s.history, r.pos, 'down', '쓰던');
  assert.deepEqual(r, { pos: 1, value: 'ls' });
  r = historyStep(s.history, 2, 'down', '쓰던');
  assert.deepEqual(r, { pos: 3, value: '쓰던' }, '끝까지 내려오면 쓰던 줄');
  assert.deepEqual(historyStep([], 0, 'up', '가'), { pos: 0, value: '가' }, '기록이 없으면 그대로');
});

// ---------- 할 일 ----------
test('할 일: 조건(cmd·ok·cwd·exists)을 모두 만족하면 끝나고, 새로 끝난 번호를 알려 주고, 옮겨도 체크가 남아요', () => {
  const { results, s } = runAll(['mkdir 새폴더', 'cd 새폴더', 'ls', 'touch a.txt', 'ls', 'cd ..', 'python 없음.py']);
  assert.deepEqual(results.map((r) => r.newlyDone), [[0], [1], [3], [2], [], [], [4]]);
  assert.deepEqual(s.done, [true, true, true, true, true], 'cd ..로 나와도 2번은 끝난 채');
});

test('할 일 조건 하나하나: cmd는 방금 친 줄(앞뒤 빈칸 정리)에, ok는 성공 여부, exists는 /로 끝나면 폴더만', () => {
  const s = createTerminal(TB);
  assert.equal(checkTask({ cmd: '^ls$' }, s, null), false, '명령 전에는 cmd 조건이 안 맞아요');
  assert.equal(checkTask({ cmd: '^ls$' }, s, { cmd: 'ls', ok: true }), true);
  assert.equal(checkTask({ cmd: '^ls$', ok: false }, s, { cmd: 'ls', ok: true }), false);
  assert.equal(checkTask({ exists: '자료/' }, s, null), true);
  assert.equal(checkTask({ exists: '자료' }, s, null), false, '/ 없으면 파일');
  assert.equal(checkTask({ exists: 'hello.py' }, s, null), true);
  assert.equal(checkTask({ cwd: '.' }, s, null), true);
  assert.equal(checkTask({ cwd: '자료' }, s, null), false);
  assert.equal(checkTask({ ok: true }, s, { cmd: 'ls', ok: true }), false, 'cmd·cwd·exists 없이는 끝나지 않아요');
  assert.equal(runCommand(s, TB, '  ls  ').state.history.at(-1), 'ls');
  // 실패한 python은 오류 할 일만, 성공한 python은 아니에요
  assert.deepEqual(runAll(['python hello.py']).r.newlyDone, []);
});

test('스크린 리더 알림: 결과(없으면 결과 없음) + 새로 끝난 할 일, clear는 지웠다고 알려요', () => {
  const { r } = runAll(['mkdir 새폴더']);
  assert.equal(terminalLive(TB, r.output, r.newlyDone), `${T.liveNoOutput} ${T.liveDone('폴더 만들기')}`);
  assert.equal(terminalLive(TB, [{ kind: 'out', text: '가' }, { kind: 'err', text: '나' }], []), T.liveOutput('가 / 나'));
  assert.equal(terminalLive(TB, [], [], true), T.liveClear);
  assert.ok(terminalLive(TB, [{ kind: 'out', text: '가'.repeat(400) }], []).length < 340, '길면 줄여요');
});

// ---------- 스키마 ----------
function withTerminal(mut, where = 'section') {
  const l = goodV3();
  const b = structuredClone(TB);
  if (where === 'section') l.sections[0].paragraphs.splice(1, 0, { type: 'terminal', ...b });
  else l.practice.terminal = b;
  mut?.(where === 'section' ? l.sections[0].paragraphs[1] : l.practice.terminal, l);
  return l;
}
const errorsOf = (mut, where) => validateLesson(withTerminal(mut, where), GLOSSARY, ICONS);

test('terminal은 블록 목록에 있고, 본문 블록·practice.terminal 둘 다 같은 스키마 검사를 한다', () => {
  assert.ok(SECTION_BLOCK_TYPES.includes('terminal'));
  for (const where of ['section', 'practice']) {
    assert.deepEqual(errorsOf(undefined, where), [], where);
    assert.deepEqual(errorsOf((b) => delete b.intro, where), [], `${where}: intro는 선택`);
    assert.deepEqual(errorsOf((b) => (b.prompt = '%'), where), [], `${where}: prompt는 선택`);
    hasError(errorsOf((b) => (b.intro = ' '), where), /intro/);
    hasError(errorsOf((b) => (b.prompt = 'a b'), where), /prompt/);
    hasError(errorsOf((b) => delete b.files, where), /files/);
    hasError(errorsOf((b) => (b.files['/abs.txt'] = ''), where), /경로는 처음 위치 기준/);
    hasError(errorsOf((b) => (b.files['../밖.txt'] = ''), where), /경로는 처음 위치 기준/);
    hasError(errorsOf((b) => (b.files['빈 칸.txt'] = ''), where), /경로는 처음 위치 기준/);
    hasError(errorsOf((b) => (b.files['폴더/'] = '내용'), where), /폴더\(\/로 끝남\)는 빈 글자/);
    hasError(errorsOf((b) => (b.files['a.py'] = { content: '', run: 'x' }), where), /content\?, output\?/);
    hasError(errorsOf((b) => (b.files['a.py'] = 3), where), /content\?, output\?/);
    hasError(errorsOf((b) => (b.tasks = []), where), /tasks\(할 일\)는 1~5개/);
    hasError(errorsOf((b) => b.tasks.push({ text: '여섯', check: { cwd: '.' } }), where), /1~5개/);
    hasError(errorsOf((b) => (b.tasks[0].text = ''), where), /tasks\[0\]/);
    hasError(errorsOf((b) => (b.tasks[0].check = {}), where), /cmd·cwd·exists 중 하나/);
    hasError(errorsOf((b) => (b.tasks[0].check = { cmd: '(' }), where), /정규식으로 읽을 수 없어요/);
    hasError(errorsOf((b) => (b.tasks[0].check = { exists: 'a', ok: true }), where), /ok\(성공 여부\)는 cmd와 함께/);
    hasError(errorsOf((b) => (b.tasks[0].check = { cwd: '자료/' }), where), /cwd/);
    hasError(errorsOf((b) => (b.tasks[0].check = { exists: 'a', when: 1 }), where), /when: 모르는 조건/);
  }
  hasError(errorsOf((b) => (b.extra = 1)), /extra: terminal 블록에 모르는 필드/);
  hasError(errorsOf((b) => (b.extra = 1), 'practice'), /practice\.terminal\.extra: 모르는 필드/);
});

test('terminal 글자는 소개·할 일만 blockTexts에 들어가고(파일 내용·출력은 코드라 빼요), 문단 외 요소로 센다', () => {
  assert.deepEqual(blockTexts({ type: 'terminal', ...TB }), [TB.intro, ...TB.tasks.map((t) => t.text)]);
  const l = withTerminal();
  assert.deepEqual(v3StructureProblems(l), []);
  assert.deepEqual(lessonStyleProblems(l), []);
});

// ---------- 렌더 ----------
const view = (state = createTerminal(TB), props = {}) => renderToStaticMarkup(h(TerminalView, { block: TB, state, id: 't', ...props }));

test('렌더: 소개 → 할 일(번호 목록, N/M) → 진한 남색 터미널(지난 줄 + 위치·프롬프트 + 라벨 붙은 입력 칸 + 실행) → 안내·처음부터 → aria-live', () => {
  const html = view();
  assert.match(html, /^<div class="v3-term" role="group" aria-label="연습용 터미널">/);
  const order = ['v3-term-intro', 'v3-term-tasks', 'v3-term-scr', 'v3-term-log', 'v3-term-form', 'v3-term-foot', 'aria-live="polite"'].map((k) => html.indexOf(k));
  assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), `순서 ${order}`);
  assert.ok(html.includes(`${T.tasks} <span class="v3-term-pc">0/5</span>`));
  assert.equal(count(html, `(${T.taskTodo})`), 5);
  assert.match(html, /<label class="sr-only" for="t-in">명령 입력 \(~\/코드연습 \$\)<\/label>/);
  assert.match(html, /<input id="t-in" class="v3-term-in" type="text"[^>]*autoComplete="off"[^>]*autoCapitalize="off"[^>]*spellCheck="false"[^>]*enterKeyHint="send"[^>]*aria-describedby="t-hint"/);
  assert.match(html, /<div class="v3-term-log" role="log" aria-live="off" aria-label="연습용 터미널" tabindex="0">/);
  assert.match(html, /<button type="submit" class="v3-term-run">실행<\/button>/);
  assert.match(html, /<button type="button" class="v3-term-reset">처음부터<\/button>/);
  assert.ok(html.includes(T.note));
});

test('렌더: 끝낸 할 일은 체크(Phosphor check bold) + 끝남, 모두 끝나면 한 줄, 지난 줄은 명령·출력·오류 색이 달라요', () => {
  const { s } = runAll(['mkdir 새폴더', 'cd 새폴더', 'touch a.txt', 'ls', 'python 없음.py']);
  const html = view(s, { live: '알림' });
  assert.equal(count(html, 'class="is-done"'), 5);
  assert.equal(count(html, CHECK_BOLD_PATH), 5);
  assert.ok(html.includes('5/5') && html.includes(T.allDone));
  assert.match(html, /<div class="v3-term-l v3-term-cmd"><span class="v3-term-where">~\/코드연습 \$<\/span> mkdir 새폴더<\/div>/);
  assert.match(html, /<div class="v3-term-l">a.txt<\/div>/);
  assert.match(html, /<div class="v3-term-l v3-term-err">python: can&#x27;t open file/);
  assert.ok(html.includes('aria-live="polite" aria-atomic="true">알림</p>'));
  // 지금 위치가 입력 줄 앞에 보여요
  assert.ok(html.includes('<span class="v3-term-where" aria-hidden="true">~/코드연습/새폴더 $</span>'));
  // prompt 기호를 바꿀 수 있어요
  assert.ok(renderToStaticMarkup(h(TerminalView, { block: { ...TB, prompt: '%' }, state: createTerminal(TB), id: 't' })).includes('~/코드연습 %'));
  // 체크 상자 path는 Phosphor check bold 그대로
  const svg = read('node_modules/@phosphor-icons/core/assets/bold/check-bold.svg');
  assert.ok(svg.includes(`d="${CHECK_BOLD_PATH}"`));
});

test('Terminal(클라이언트)도 정적 렌더되고, 본문 블록 terminal은 LessonV3View에서 그려요', () => {
  const html = renderToStaticMarkup(h(Terminal, { block: TB }));
  assert.ok(html.includes('class="v3-term"') && html.includes('0/5'));
  const page = renderToStaticMarkup(h(LessonV3View, { lesson: withTerminal(), level: 'beginner' }));
  assert.equal(count(page, 'class="v3-term"'), 1);
  const src = read('app/learn/[lesson]/Terminal.ts');
  assert.match(src, /^'use client';/);
  assert.match(src, /ArrowUp/);
  assert.match(src, /ArrowDown/);
});

test('실습 칸: practice.terminal이 있으면 "먼저 여기서 연습해요" + 터미널 → "내 컴퓨터에서 해 보기" + 따라 하기, 없으면 따라 하기만', () => {
  const l = withTerminal(undefined, 'practice');
  l.practice.walkthrough = { goal: '목표예요.', need: ['준비물'], steps: [{ do: '하나' }, { do: '둘' }], done: '끝났어요.' };
  const html = renderToStaticMarkup(practiceExtra(l.practice));
  const order = [T.tryHere, 'class="v3-term"', T.tryMine, 'class="v3-wt"'].map((k) => html.indexOf(k));
  assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), `순서 ${order}`);
  assert.equal(count(html, '<h3 class="v3-pr-h">'), 2);
  delete l.practice.terminal;
  const only = renderToStaticMarkup(practiceExtra(l.practice));
  assert.ok(only.startsWith('<div class="v3-wt">') && !only.includes(T.tryMine), '터미널이 없으면 예전 그대로');
  assert.equal(practiceExtra(undefined), null);
  // 실습 AI 블록으로 넘길 때는 터미널을 빼요
  assert.equal(v3Practice(withTerminal(undefined, 'practice').practice).terminal, undefined);
});

// ---------- 5장 ----------
const lessonOf = (id) => JSON.parse(read(`content/lessons/5/${id}.json`));
const REAL_GLOSSARY = new Set(glossaryIds(JSON.parse(read('content/glossary.json'))));

test('5-4(터미널)·5-6(VS Code에서 실행) 실습에 연습용 터미널이 있고, 따라 하기는 그대로 뒤에 있어요. 다른 5장 레슨에는 없어요', () => {
  for (const id of ['5-4', '5-6']) {
    const l = lessonOf(id);
    assert.ok(l.practice.terminal, `${id}: terminal`);
    assert.ok(l.practice.walkthrough, `${id}: walkthrough 그대로`);
    assert.deepEqual(validateLesson(l, REAL_GLOSSARY, ICONS), [], id);
    assert.deepEqual(lessonStyleProblems(l), [], id);
    const html = renderToStaticMarkup(practiceExtra(l.practice));
    assert.ok(html.indexOf(T.tryHere) < html.indexOf('v3-term') && html.indexOf('v3-term') < html.indexOf(T.tryMine), id);
  }
  for (let n = 1; n <= 13; n++) {
    const id = `5-${n}`;
    if (id === '5-4' || id === '5-6') continue;
    const l = lessonOf(id);
    assert.equal(l.practice?.terminal, undefined, id);
    assert.ok(!JSON.stringify(l.sections).includes('"terminal"'), id);
  }
});

test('5-4 연습: 폴더 만들고(mkdir) 들어가서(cd) 파일 만들고(touch) 목록 보기(ls)를 차례로 하면 할 일이 모두 끝나요', () => {
  const b = lessonOf('5-4').practice.terminal;
  assert.equal(b.tasks.length, 4);
  const { s, results } = runAll(['mkdir 자료', 'cd 자료', 'touch 메모.txt', 'ls'], b);
  assert.deepEqual(results.map((r) => r.newlyDone), [[0], [1], [2], [3]]);
  assert.deepEqual(texts(results[3]), ['메모.txt']);
  assert.ok(s.done.every(Boolean));
  // 파일을 만들기 전 ls는 목록 보기로 치지 않아요
  assert.deepEqual(runAll(['mkdir 자료', 'cd 자료', 'ls'], b).s.done, [true, true, false, false]);
  // 처음 폴더에는 앞 레슨에서 만든 두 파일이 있어요
  assert.deepEqual(texts(runAll(['ls'], b).r), ['소개.html  연습.html']);
});

test('5-6 연습: python hello.py 실행, 없는 파일 실행 오류, 평균.py 실행(python3도 돼요)', () => {
  const b = lessonOf('5-6').practice.terminal;
  const hello = runAll(['python hello.py'], b).r;
  assert.ok(hello.ok);
  assert.deepEqual(hello.newlyDone, [0]);
  assert.deepEqual(texts(hello), ['안녕하세요']);
  const miss = runAll(['python 없는파일.py'], b).r;
  assert.equal(miss.ok, false);
  assert.deepEqual(miss.newlyDone, [1]);
  assert.match(texts(miss)[0], /^python: can't open file '.*없는파일\.py': \[Errno 2\] No such file or directory$/);
  const avg = runAll(['python3 평균.py'], b).r;
  assert.deepEqual(texts(avg), ['평균: 79.8']);
  assert.deepEqual(avg.newlyDone, [2]);
  assert.deepEqual(texts(runAll(['cat 평균.py'], b).r).length, 3, '코드 세 줄을 볼 수 있어요');
});

test('수준과 관계없이 5-4·5-6 본문은 그대로 렌더돼요(터미널은 실습 칸에만)', () => {
  for (const id of ['5-4', '5-6'])
    for (const lv of LEVELS) assert.equal(count(renderToStaticMarkup(h(LessonV3View, { lesson: lessonOf(id), level: lv })), 'class="v3-term"'), 0, `${id} ${lv}`);
});

// ---------- 브라우저 안에서만 ----------
test('브라우저 안에서만 동작: 네트워크·저장·실제 실행 코드가 없어요', () => {
  for (const f of ['lib/terminal.ts', 'app/learn/[lesson]/Terminal.ts', 'app/learn/[lesson]/TerminalView.ts']) {
    const src = read(f);
    for (const bad of [/\bfetch\(/, /XMLHttpRequest/, /localStorage/, /sessionStorage/, /indexedDB/, /child_process/, /\beval\(/, /new Function/, /WebSocket/, /document\.cookie/])
      assert.doesNotMatch(src, bad, `${f}: ${bad}`);
  }
});

test('CSS: 아주 진한 남색 면·고정폭 글꼴, 767px 이하에서 한 칸(할 일 위)·입력 칸 16px·버튼 44px', () => {
  const css = read('app/globals.css');
  const start = css.indexOf('.lv3 .v3-term {');
  assert.ok(start > 0);
  const part = css.slice(start);
  assert.match(part, /--term-bg: #131b2e;/);
  assert.match(part, /--term-mono: ui-monospace/);
  assert.match(part, /\.lv3 \.v3-term-tasks \{\s*grid-column: 2;/);
  const mobile = part.slice(part.indexOf('@media (max-width: 767px)'));
  assert.match(mobile, /\.v3-term-grid \{\s*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(mobile, /\.v3-term-in \{\s*height: 44px;\s*font-size: 16px;/);
  assert.match(mobile, /min-height: 44px;/);
});
