// 공개 전 로그인 검토(docs/LOGIN_REVIEW.md)의 빈 곳을 막는 검사. DB 없이 돈다(소스 정적 검사·순수 함수).
// 인증 코드(lib/auth/**·app/api/auth/**)는 읽기만 한다. 비밀번호·토큰 예시는 모두 지어낸 값.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SESSION_DAYS, SESSION_MAX_AGE_SEC, sessionCookieHeader } from '../lib/auth/session.ts';
import { PASSWORD_MAX, PASSWORD_MIN } from '../lib/auth/validate.ts';
import { MAX_SECRET_LENGTH } from '../lib/auth/password.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

function tsFiles(dir) {
  const abs = join(ROOT, dir);
  const out = [];
  for (const name of readdirSync(abs)) {
    const p = join(abs, name);
    if (statSync(p).isDirectory()) out.push(...tsFiles(relative(ROOT, p)));
    else if (/\.tsx?$/.test(name)) out.push(relative(ROOT, p));
  }
  return out.sort();
}

/** 주석을 지운다(문자열 안의 '//'는 건드리지 않게 줄 앞 주석과 블록 주석만). */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** console.<level>( … ) 호출의 인자 문자열을 괄호 짝을 맞춰 뽑는다. */
function consoleCalls(src) {
  return callArgs(src, /console\.(log|info|debug|warn|error)\s*\(/g);
}

/** re(끝이 '(' 인 전역 정규식)에 맞는 호출마다 { level: 첫 캡처, args: 괄호 안 문자열 }. */
function callArgs(src, re) {
  const calls = [];
  let m;
  while ((m = re.exec(src))) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < src.length && depth; i++) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')') depth--;
    }
    calls.push({ level: m[1], args: src.slice(re.lastIndex, i - 1) });
  }
  return calls;
}

/** 인자에 비밀값 이름(password·recovery·token·secret, 대소문자 무시)이 들어 있는지. */
const SECRET_NAME = /password|passwd|recovery|token|secret|cookie/i;

const AUTH_FILES = [...tsFiles('lib/auth'), ...tsFiles('app/api/auth')];

// ---------- ⑨ console 호출에 비밀값을 찍지 않음 ----------
test('⑨ 판정기: console 호출 인자에서 비밀값 이름을 잡아낸다', () => {
  const bad = [
    "console.log('pw', password)",
    'console.info(`code ${body.recoveryCode}`)',
    'console.debug(session.token)',
    'console.warn({ tokenHash })',
    "console.error('x', fn(user.passwordHash, (a)))",
  ];
  for (const s of bad) {
    const calls = consoleCalls(s);
    assert.equal(calls.length, 1, s);
    assert.match(calls[0].args, SECRET_NAME, s);
  }
  const ok = consoleCalls("console.error(`[auth] ${name} failed:`, err instanceof Error ? err.name : 'unknown')");
  assert.equal(ok.length, 1);
  assert.doesNotMatch(ok[0].args, SECRET_NAME);
});

test('⑨ lib/auth·app/api/auth의 console.log/info/debug/warn/error 인자에 비밀번호·복구 코드·토큰 이름이 없다', () => {
  assert.ok(AUTH_FILES.length >= 13, `검사 대상 파일 수: ${AUTH_FILES.length}`);
  let seen = 0;
  for (const f of AUTH_FILES) {
    for (const c of consoleCalls(stripComments(read(f)))) {
      seen++;
      assert.doesNotMatch(c.args, SECRET_NAME, `${f}: console.${c.level}(${c.args})`);
    }
  }
  // 판정이 빈 검사가 되지 않게: 공용 오류 처리(http.ts handler)의 console.error는 반드시 잡혀야 한다.
  assert.ok(seen >= 1, '적어도 http.ts handler의 console.error 하나는 검사됨');
});

test('⑨ 오류 처리 로그는 오류 이름만 남긴다(메시지·본문·쿠키 없음)', () => {
  const calls = consoleCalls(stripComments(read('lib/auth/http.ts')));
  assert.equal(calls.length, 1);
  assert.match(calls[0].args, /err\.name/);
  assert.doesNotMatch(calls[0].args, /err\.message|err\.stack|req\.|body/);
});

// ---------- ② 없는 아이디·틀린 비밀번호 ----------
test('② 로그인·복구는 없는 아이디도 더미 검증을 하고, 실패 문구는 하나다', () => {
  const login = stripComments(read('app/api/auth/login/route.ts'));
  assert.match(login, /user \? await verifySecret\(password, user\.passwordHash\) : await verifyDummy\(password\)/);
  assert.match(login, /if \(!user \|\| !ok\) return errorResponse\(401, M\.loginFailed\)/);
  const recover = stripComments(read('app/api/auth/recover/route.ts'));
  assert.match(recover, /: await verifyDummy\(code\)/);
  assert.match(recover, /if \(!user \|\| !ok\) return errorResponse\(401, M\.recoverFailed\)/);
  // 401 실패 응답은 이 한 가지 문구뿐(아이디 존재 여부에 따라 다른 문구가 없음)
  assert.deepEqual([...login.matchAll(/errorResponse\(401, ([^)]+)\)/g)].map((m) => m[1]), ['M.loginFailed', 'M.loginFailed']);
});

// ---------- ③ 비밀번호 길이 ----------
test('③ 비밀번호는 8자 이상, 128자 이하이고 해시 입력 상한과 같다', () => {
  assert.equal(PASSWORD_MIN, 8);
  assert.equal(PASSWORD_MAX, 128);
  assert.equal(PASSWORD_MAX, MAX_SECRET_LENGTH);
});

// ---------- ④ 시도 제한이 scrypt보다 먼저 ----------
/** route 파일을 `export const METHOD = handler(` 단위로 나눈다. */
function handlerBlocks(src) {
  const parts = src.split(/(?=export const (?:GET|POST|PUT|PATCH|DELETE) = )/);
  return parts
    .filter((p) => /^export const (GET|POST|PUT|PATCH|DELETE) = /.test(p))
    .map((p) => ({ method: p.match(/^export const (\w+)/)[1], body: p }));
}
const SCRYPT_CALL = /\b(verifySecret|verifyDummy|hashSecret|verifyRecoveryCode|hashRecoveryCode)\(/;

test('④ 가입·로그인·복구·비밀번호 변경·탈퇴는 모두 scrypt보다 먼저 시도 제한(enforceRateLimit)을 건다', () => {
  const expected = [
    ['app/api/auth/signup/route.ts', 'POST'],
    ['app/api/auth/login/route.ts', 'POST'],
    ['app/api/auth/recover/route.ts', 'POST'],
    ['app/api/auth/me/route.ts', 'PATCH'],
    ['app/api/auth/me/route.ts', 'DELETE'],
  ];
  const checked = [];
  for (const f of tsFiles('app/api/auth')) {
    for (const b of handlerBlocks(stripComments(read(f)))) {
      const s = b.body.search(SCRYPT_CALL);
      if (s < 0) continue;
      const r = b.body.indexOf('enforceRateLimit(');
      assert.ok(r >= 0 && r < s, `${f} ${b.method}: enforceRateLimit가 scrypt 호출보다 먼저`);
      checked.push([f, b.method]);
    }
  }
  assert.deepEqual(checked.sort(), expected.sort());
});

// ---------- ⑤ 쿠키 ----------
test('⑤ 쿠키 Max-Age는 DB 세션 만료(30일)와 같고, 토큰 원문은 쿠키에만 실린다', () => {
  assert.equal(SESSION_MAX_AGE_SEC, SESSION_DAYS * 86400);
  const fake = 'A'.repeat(43); // 지어낸 토큰 모양
  const h = sessionCookieHeader(fake, { secure: true });
  for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${SESSION_MAX_AGE_SEC}`, 'Secure']) {
    assert.ok(h.split('; ').includes(part), part);
  }
  // 응답 본문(json(status, body, headers)의 body)에 토큰을 넣는 route가 없다 — 토큰은 Set-Cookie 헤더에만
  let bodies = 0;
  for (const f of tsFiles('app/api/auth')) {
    for (const c of callArgs(stripComments(read(f)), /\b(json)\(/g)) {
      const body = c.args.split(/\{\s*'Set-Cookie'/)[0];
      assert.doesNotMatch(body, /token/i, `${f}: 응답 본문에 토큰 없음 — json(${c.args})`);
      bodies++;
    }
  }
  assert.ok(bodies >= 5, `검사한 json 응답 수: ${bodies}`);
});

// ---------- ⑦ 복구 코드 ----------
test('⑦ 새 복구 코드 평문은 가입·복구 응답에만 있고, 화면 코드는 브라우저 저장소에 넣지 않는다', () => {
  const withCode = tsFiles('app/api/auth').filter((f) => /recoveryCode(: newRecoveryCode)?\s*\}/.test(stripComments(read(f))));
  assert.deepEqual(withCode.sort(), ['app/api/auth/recover/route.ts', 'app/api/auth/signup/route.ts']);
  for (const f of ['app/signup/SignupForm.tsx', 'app/recover/RecoverForm.tsx', 'lib/account-flow.ts']) {
    assert.doesNotMatch(stripComments(read(f)), /localStorage|sessionStorage|indexedDB|document\.cookie/, f);
  }
  // DB에는 해시만: users에 넣는 값은 hashRecoveryCode 결과
  assert.match(read('app/api/auth/signup/route.ts'), /hashRecoveryCode\(recoveryCode\)/);
  assert.match(read('app/api/auth/recover/route.ts'), /hashRecoveryCode\(newRecoveryCode\)/);
});

// ---------- ⑧ 세션 폐기 범위 ----------
test('⑧ 세션 폐기: 복구는 모두 지우고 새 세션, 비밀번호 변경은 지금 세션만 남김, 탈퇴는 users 행 삭제(cascade)', () => {
  const recover = stripComments(read('app/api/auth/recover/route.ts'));
  const del = recover.indexOf('destroyAllSessions(user.id, client)');
  const create = recover.indexOf('createSession(user.id, client)');
  assert.ok(del > 0 && create > del, '복구: 같은 트랜잭션에서 모두 지운 뒤 새 세션');
  const me = handlerBlocks(stripComments(read('app/api/auth/me/route.ts')));
  const patch = me.find((b) => b.method === 'PATCH').body;
  assert.match(patch, /destroyOtherSessions\(user\.id, session\.tokenHash, client\)/);
  assert.doesNotMatch(patch, /destroyAllSessions/);
  const remove = me.find((b) => b.method === 'DELETE').body;
  assert.match(remove, /DELETE FROM users WHERE id = \$1 AND password_hash = \$2/);
  assert.match(read('db/migrations/001_accounts.sql'), /CREATE TABLE[^;]*sessions[^;]*REFERENCES users\(id\) ON DELETE CASCADE/);
});

// ---------- ⑪ 첫 진입 게이트는 안내용 ----------
test('⑪ 서버 API는 첫 진입 게이트와 상관없이 세션으로 막힌다', () => {
  for (const f of tsFiles('app/api')) {
    assert.doesNotMatch(read(f), /entry-gate/, `${f}: 서버 API는 게이트를 쓰지 않음`);
  }
  for (const f of tsFiles('app/api/me')) {
    const blocks = handlerBlocks(stripComments(read(f)));
    assert.ok(blocks.length >= 1, f);
    for (const b of blocks) assert.match(b.body, /await requireSession\(req\)/, `${f} ${b.method}`);
  }
});

// ---------- 문서 ----------
test('docs/LOGIN_REVIEW.md: ①~⑪ 열한 항목이 모두 표에 있고 결과 칸이 채워져 있다', () => {
  const path = 'docs/LOGIN_REVIEW.md';
  assert.ok(existsSync(join(ROOT, path)));
  const doc = read(path);
  const rows = doc.split('\n').filter((l) => /^\|\s*[①②③④⑤⑥⑦⑧⑨⑩⑪]/.test(l));
  assert.deepEqual(rows.map((l) => l.match(/^\|\s*(\S)/)[1]), [...'①②③④⑤⑥⑦⑧⑨⑩⑪']);
  for (const r of rows) {
    const cells = r.split('|').slice(1, -1).map((c) => c.trim());
    assert.match(cells.at(-1), /^(통과|위험 수용|사람 확인 필요)/, r.slice(0, 40));
  }
  assert.match(doc, /## 결함 후보/);
});
