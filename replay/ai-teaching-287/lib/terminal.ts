// 연습용 터미널(terminal) 명령 해석. 순수 TypeScript(화면·파일 읽기·네트워크·실제 명령 실행 없음).
// 브라우저 메모리 안의 가짜 폴더·파일만 바꾸고, 새로 열거나 '처음부터'를 누르면 처음 상태(블록의 files)로 돌아가요.
//
// 폴더 구조: 집 폴더(~) = /Users/나, 처음 위치 = ~/코드연습. 블록 files의 경로는 처음 위치 기준 상대 경로예요.
//   '자료/' 처럼 /로 끝나면 빈 폴더, 그 밖은 파일. 파일 값은 내용 글자이거나 { content?, output? }(output = 실행했을 때 보일 글).
// 지원 명령: pwd · ls [경로] · cd [.. | ~ | 상대·절대 경로] · mkdir 이름… · touch 이름… · cat 이름… · echo 글 [> 또는 >> 파일] ·
//   rm 파일…(폴더는 지우지 않음) · clear · help · python|python3 파일.py · node 파일.js (--version도 받아요).
//   실행 명령은 파일에 output이 있으면 그 글을, 없으면 print("…")·console.log("…") 한 줄짜리만 흉내 내고, 파일이 없으면 실제와 비슷한 오류를 내요.
//   그 밖의 명령은 'command not found: X'. 옵션(-a·-r 등)은 받지 않아요.
// 할 일(tasks)의 check: cmd(방금 친 명령 정규식) · ok(그 명령이 성공했는지) · cwd(지금 위치) · exists(파일, /로 끝나면 폴더) — 적힌 조건을 모두 만족하면 완료.
//   한 번 완료한 할 일은 다른 곳으로 옮겨도 체크가 남아요.

export type TerminalFile = string | { content?: string; output?: string };
export type TerminalCheck = { cmd?: string; ok?: boolean; cwd?: string; exists?: string };
export type TerminalTask = { text: string; check: TerminalCheck };
/** 연습용 터미널 블록(본문 블록 type 'terminal' 또는 practice.terminal) */
export type TerminalBlock = { intro?: string; files: Record<string, TerminalFile>; tasks: TerminalTask[]; prompt?: string };

export const TERMINAL_HOME = '/Users/나';
export const TERMINAL_START = `${TERMINAL_HOME}/코드연습`;
export const TERMINAL_PROMPT = '$';
export const PYTHON_VERSION = 'Python 3.12.0';
export const NODE_VERSION = 'v22.0.0';
/** 화면에 남겨 두는 줄 수 상한(오래된 줄부터 지워요) */
export const TERMINAL_MAX_LINES = 300;
/** 기억하는 명령 수 상한 */
export const TERMINAL_MAX_HISTORY = 50;

type Node = { kind: 'dir' } | { kind: 'file'; content: string; output?: string };
export type TerminalLine = { kind: 'cmd'; where: string; text: string } | { kind: 'out' | 'err'; text: string };
export type TerminalState = {
  cwd: string;
  nodes: Record<string, Node>;
  lines: TerminalLine[];
  history: string[];
  done: boolean[];
};
/** 명령 하나를 실행한 결과: 새 상태 · 성공했는지 · 출력 줄 · 이번에 새로 끝난 할 일 번호 */
export type RunResult = { state: TerminalState; ok: boolean; output: TerminalLine[]; newlyDone: number[] };

const parentOf = (p: string) => (p === '/' ? '/' : p.slice(0, p.lastIndexOf('/')) || '/');
const baseOf = (p: string) => (p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1));

/** 경로를 절대 경로로(., .., ~, 빈 칸 정리). 루트 위로는 올라가지 않아요. */
export function resolvePath(cwd: string, p: string): string {
  let raw = p;
  if (raw === '~' || raw.startsWith('~/')) raw = TERMINAL_HOME + raw.slice(1);
  const parts = (raw.startsWith('/') ? raw : `${cwd}/${raw}`).split('/');
  const out: string[] = [];
  for (const s of parts) {
    if (s === '' || s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  return `/${out.join('/')}`;
}

/** 프롬프트 앞에 보일 위치(집 폴더 아래면 ~로 줄여요) */
export function displayPath(p: string): string {
  if (p === TERMINAL_HOME) return '~';
  if (p.startsWith(`${TERMINAL_HOME}/`)) return `~${p.slice(TERMINAL_HOME.length)}`;
  return p;
}

/** 블록 files 경로가 쓸 수 있는 모양인지(상대 경로, . .. 빈 칸 없음) */
export function validFilePath(p: string): boolean {
  if (typeof p !== 'string' || p.length === 0 || p.length > 80 || p.startsWith('/') || p.startsWith('~')) return false;
  const segs = (p.endsWith('/') ? p.slice(0, -1) : p).split('/');
  return segs.every((s) => s !== '' && s !== '.' && s !== '..' && !/\s/.test(s));
}

function mkdirs(nodes: Record<string, Node>, dir: string): void {
  let cur = '';
  for (const s of dir.split('/').filter(Boolean)) {
    cur += `/${s}`;
    if (!nodes[cur]) nodes[cur] = { kind: 'dir' };
  }
}

/** 처음 상태: 집 폴더·처음 위치 + 블록 files */
export function createTerminal(block: TerminalBlock): TerminalState {
  const nodes: Record<string, Node> = { '/': { kind: 'dir' } };
  mkdirs(nodes, TERMINAL_START);
  for (const [path, v] of Object.entries(block.files ?? {})) {
    const abs = resolvePath(TERMINAL_START, path);
    if (path.endsWith('/')) {
      mkdirs(nodes, abs);
      continue;
    }
    mkdirs(nodes, parentOf(abs));
    const f = typeof v === 'string' ? { content: v } : { content: v.content ?? '', output: v.output };
    nodes[abs] = { kind: 'file', content: f.content, ...(f.output !== undefined ? { output: f.output } : {}) };
  }
  return { cwd: TERMINAL_START, nodes, lines: [], history: [], done: block.tasks.map(() => false) };
}

/** 빈칸으로 나누되 '…'·"…" 안 빈칸은 그대로. >·>>는 따로 떼어요. */
export function tokenize(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let has = false;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (has) out.push(cur);
      cur = '';
      has = false;
    } else if (c === '>') {
      if (has) out.push(cur);
      cur = '';
      has = false;
      if (line[i + 1] === '>') {
        out.push('>>');
        i++;
      } else out.push('>');
    } else {
      cur += c;
      has = true;
    }
  }
  if (has) out.push(cur);
  return out;
}

/** print("…")·console.log("…") 한 줄짜리만 흉내(그 밖의 줄이 있으면 아무것도 보이지 않아요) */
function simpleOutput(content: string, lang: 'python' | 'node'): string[] {
  const re = lang === 'python' ? /^print\((["'])(.*)\1\)$/ : /^console\.log\((["'])(.*)\1\);?$/;
  const lines = content.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith(lang === 'python' ? '#' : '//'));
  const got: string[] = [];
  for (const l of lines) {
    const m = re.exec(l);
    if (!m) return [];
    got.push(m[2]);
  }
  return got;
}

export const TERMINAL_COMMANDS = ['pwd', 'ls', 'cd', 'mkdir', 'touch', 'cat', 'echo', 'rm', 'clear', 'help', 'python', 'python3', 'node'] as const;

export const TERMINAL_HELP = [
  '이 연습 터미널에서 쓸 수 있는 명령이에요.',
  '  pwd              지금 있는 폴더 위치 보기',
  '  ls               지금 폴더 안 목록 보기(폴더는 이름 뒤에 /)',
  '  cd 폴더이름       폴더로 들어가기 (cd .. 위로, cd ~ 집 폴더로)',
  '  mkdir 폴더이름    새 폴더 만들기',
  '  touch 파일이름    빈 파일 만들기',
  '  cat 파일이름      파일 내용 보기',
  '  echo 글 > 파일    파일에 글 쓰기 (>>는 뒤에 붙이기)',
  '  rm 파일이름       파일 지우기(폴더는 안 지워요)',
  '  python 파일.py    파이썬 파일 실행 (python3도 돼요)',
  '  node 파일.js      자바스크립트 파일 실행',
  '  clear            화면 지우기',
  '위·아래 화살표로 전에 친 명령을 다시 불러와요. 실제 컴퓨터에는 아무것도 바뀌지 않아요.',
];

type Exec = { ok: boolean; out: TerminalLine[]; clear?: boolean };
const out = (...t: string[]): TerminalLine[] => t.map((text) => ({ kind: 'out', text }));
const err = (...t: string[]): TerminalLine[] => t.map((text) => ({ kind: 'err', text }));
const fail = (...t: string[]): Exec => ({ ok: false, out: err(...t) });
const noOption = (cmd: string, opt: string): Exec => fail(`${cmd}: 이 연습 터미널에서는 ${opt} 같은 옵션을 쓰지 않아요`);

function exec(state: TerminalState, args: string[]): Exec {
  const [cmd, ...rest] = args;
  const { nodes } = state;
  const at = (p: string) => resolvePath(state.cwd, p);
  const opt = rest.find((a) => a.startsWith('-') && a !== '-' && a !== '--version');
  switch (cmd) {
    case 'pwd':
      return { ok: true, out: out(state.cwd) };
    case 'ls': {
      if (opt) return noOption('ls', opt);
      const target = rest[0] ?? '.';
      const abs = at(target);
      const n = nodes[abs];
      if (!n) return fail(`ls: ${target}: No such file or directory`);
      if (n.kind === 'file') return { ok: true, out: out(target) };
      const prefix = abs === '/' ? '/' : `${abs}/`;
      const names = Object.keys(nodes)
        .filter((k) => k !== abs && k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
        .map((k) => (nodes[k].kind === 'dir' ? `${baseOf(k)}/` : baseOf(k)))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return { ok: true, out: names.length ? out(names.join('  ')) : [] };
    }
    case 'cd': {
      const target = rest[0] ?? '~';
      const abs = at(target);
      const n = nodes[abs];
      if (!n) return fail(`cd: no such file or directory: ${target}`);
      if (n.kind !== 'dir') return fail(`cd: not a directory: ${target}`);
      state.cwd = abs;
      return { ok: true, out: [] };
    }
    case 'mkdir':
    case 'touch': {
      if (opt) return noOption(cmd, opt);
      if (rest.length === 0) return fail(`usage: ${cmd} ${cmd === 'mkdir' ? '폴더이름' : '파일이름'}`);
      const errs: string[] = [];
      for (const name of rest) {
        const abs = at(name);
        const parent = nodes[parentOf(abs)];
        if (!parent || parent.kind !== 'dir') errs.push(`${cmd}: ${name}: No such file or directory`);
        else if (cmd === 'mkdir') {
          if (nodes[abs]) errs.push(`mkdir: ${name}: File exists`);
          else nodes[abs] = { kind: 'dir' };
        } else if (!nodes[abs]) nodes[abs] = { kind: 'file', content: '' };
      }
      return { ok: errs.length === 0, out: err(...errs) };
    }
    case 'cat': {
      if (opt) return noOption('cat', opt);
      if (rest.length === 0) return fail('usage: cat 파일이름');
      const lines: TerminalLine[] = [];
      let ok = true;
      for (const name of rest) {
        const n = nodes[at(name)];
        if (!n) {
          ok = false;
          lines.push(...err(`cat: ${name}: No such file or directory`));
        } else if (n.kind === 'dir') {
          ok = false;
          lines.push(...err(`cat: ${name}: Is a directory`));
        } else if (n.content !== '') lines.push(...out(...n.content.replace(/\n$/, '').split('\n')));
      }
      return { ok, out: lines };
    }
    case 'echo': {
      const r = rest.findIndex((a) => a === '>' || a === '>>');
      if (r < 0) return { ok: true, out: out(rest.join(' ')) };
      const text = rest.slice(0, r).join(' ');
      const name = rest[r + 1];
      if (!name) return fail('zsh: parse error near `\\n\'');
      const abs = at(name);
      const n = nodes[abs];
      const parent = nodes[parentOf(abs)];
      if (n?.kind === 'dir') return fail(`zsh: is a directory: ${name}`);
      if (!parent || parent.kind !== 'dir') return fail(`zsh: no such file or directory: ${name}`);
      const before = rest[r] === '>>' && n?.kind === 'file' ? n.content : '';
      nodes[abs] = { kind: 'file', content: `${before}${text}\n` };
      return { ok: true, out: [] };
    }
    case 'rm': {
      if (opt) return fail(`rm: 이 연습 터미널에서는 ${opt} 같은 옵션을 쓰지 않아요. 폴더는 지우지 않아요`);
      if (rest.length === 0) return fail('usage: rm 파일이름');
      const errs: string[] = [];
      for (const name of rest) {
        const abs = at(name);
        const n = nodes[abs];
        if (!n) errs.push(`rm: ${name}: No such file or directory`);
        else if (n.kind === 'dir') errs.push(`rm: ${name}: is a directory`);
        else delete nodes[abs];
      }
      return { ok: errs.length === 0, out: err(...errs) };
    }
    case 'clear':
      return { ok: true, out: [], clear: true };
    case 'help':
      return { ok: true, out: out(...TERMINAL_HELP) };
    case 'python':
    case 'python3':
    case 'node': {
      const lang = cmd === 'node' ? 'node' : 'python';
      if (rest[0] === '--version') return { ok: true, out: out(lang === 'node' ? NODE_VERSION : PYTHON_VERSION) };
      if (opt) return noOption(cmd, opt);
      const name = rest[0];
      if (!name) return fail(`${cmd}: 이 연습 터미널에서는 ${cmd} 뒤에 실행할 파일 이름을 써요 (예: ${cmd} ${lang === 'node' ? 'hello.js' : 'hello.py'})`);
      const abs = at(name);
      const n = nodes[abs];
      if (lang === 'python') {
        if (!n) return fail(`${cmd}: can't open file '${abs}': [Errno 2] No such file or directory`);
        if (n.kind === 'dir') return fail(`${cmd}: can't find '__main__' module in '${abs}'`);
      } else {
        if (!n) return fail(`Error: Cannot find module '${abs}'`);
        if (n.kind === 'dir') return fail(`Error: Cannot find module '${abs}'`);
      }
      const shown = n.output !== undefined ? n.output.replace(/\n$/, '').split('\n') : simpleOutput(n.content, lang);
      return { ok: true, out: n.output === '' ? [] : out(...shown) };
    }
    default:
      return fail(`command not found: ${cmd}`);
  }
}

/** 할 일 조건(check) 모양 검사: 문제 목록(없으면 빈 목록) */
export function checkTaskKeys(check: Record<string, unknown>): string[] {
  const errs: string[] = [];
  for (const k of Object.keys(check)) if (!['cmd', 'ok', 'cwd', 'exists'].includes(k)) errs.push(`${k}: 모르는 조건이에요(cmd·ok·cwd·exists)`);
  const { cmd, ok, cwd, exists } = check;
  if (cmd === undefined && cwd === undefined && exists === undefined) errs.push('cmd·cwd·exists 중 하나는 있어야 해요');
  if (cmd !== undefined) {
    if (typeof cmd !== 'string' || cmd.trim() === '') errs.push('cmd(명령 정규식)는 비어 있지 않은 글자여야 해요');
    else
      try {
        new RegExp(cmd);
      } catch {
        errs.push(`cmd: 정규식으로 읽을 수 없어요 (${cmd})`);
      }
  }
  if (ok !== undefined && (typeof ok !== 'boolean' || cmd === undefined)) errs.push('ok(성공 여부)는 cmd와 함께 쓰는 true·false예요');
  if (cwd !== undefined && !(cwd === '.' || (typeof cwd === 'string' && validFilePath(cwd) && !cwd.endsWith('/'))))
    errs.push('cwd(위치)는 처음 위치 기준 폴더 경로(또는 .)여야 해요');
  if (exists !== undefined && !(typeof exists === 'string' && validFilePath(exists))) errs.push('exists(있어야 할 파일·폴더)는 처음 위치 기준 경로여야 해요');
  return errs;
}

/** 할 일 조건 하나를 지금 상태·방금 친 명령으로 확인해요. */
export function checkTask(check: TerminalCheck, state: TerminalState, last: { cmd: string; ok: boolean } | null): boolean {
  if (check.cmd !== undefined) {
    if (!last) return false;
    let re: RegExp;
    try {
      re = new RegExp(check.cmd);
    } catch {
      return false;
    }
    if (!re.test(last.cmd)) return false;
  }
  if (check.ok !== undefined && (!last || last.ok !== check.ok)) return false;
  if (check.cwd !== undefined && resolvePath(TERMINAL_START, check.cwd) !== state.cwd) return false;
  if (check.exists !== undefined) {
    const dir = check.exists.endsWith('/');
    const n = state.nodes[resolvePath(TERMINAL_START, check.exists)];
    if (!n || n.kind !== (dir ? 'dir' : 'file')) return false;
  }
  return check.cmd !== undefined || check.cwd !== undefined || check.exists !== undefined;
}

/** 명령 한 줄 실행. 원래 상태는 그대로 두고 새 상태를 돌려줘요. */
export function runCommand(prev: TerminalState, block: TerminalBlock, input: string): RunResult {
  const state: TerminalState = {
    cwd: prev.cwd,
    nodes: { ...prev.nodes },
    lines: prev.lines,
    history: prev.history,
    done: [...prev.done],
  };
  const text = input.trim();
  const echo: TerminalLine = { kind: 'cmd', where: displayPath(prev.cwd), text };
  if (text === '') {
    state.lines = [...prev.lines, echo].slice(-TERMINAL_MAX_LINES);
    return { state, ok: true, output: [], newlyDone: [] };
  }
  const args = tokenize(text);
  const r = args.length ? exec(state, args) : { ok: true, out: [] };
  state.lines = r.clear ? [] : [...prev.lines, echo, ...r.out].slice(-TERMINAL_MAX_LINES);
  state.history = [...prev.history.filter((h, i) => !(i === prev.history.length - 1 && h === text)), text].slice(-TERMINAL_MAX_HISTORY);
  const newlyDone: number[] = [];
  block.tasks.forEach((t, i) => {
    if (!state.done[i] && checkTask(t.check, state, { cmd: text, ok: r.ok })) {
      state.done[i] = true;
      newlyDone.push(i);
    }
  });
  return { state, ok: r.ok, output: r.out, newlyDone };
}

/**
 * 위·아래 화살표로 전에 친 명령 다시 불러오기.
 * pos는 history 안 자리(history.length = 지금 쓰던 줄). 위는 한 칸 앞, 아래는 한 칸 뒤(끝이면 쓰던 줄 draft).
 */
export function historyStep(history: string[], pos: number, key: 'up' | 'down', draft = ''): { pos: number; value: string } {
  if (history.length === 0) return { pos: 0, value: draft };
  const next = key === 'up' ? Math.max(0, pos - 1) : Math.min(history.length, pos + 1);
  return { pos: next, value: next === history.length ? draft : history[next] };
}
