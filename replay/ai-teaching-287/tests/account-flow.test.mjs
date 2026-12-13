// 계정 화면 흐름(복구 코드 표시·오류 문구·상단 바 로그인 표시) 순수 함수와 화면 파일 구조 검사.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ACCOUNT_FLOW_TEXT,
  SIGNUP_CHECK_TEXT,
  accountLinkView,
  acknowledge,
  afterSignupTarget,
  checkSignup,
  formErrorMessage,
  initialFlow,
  loginErrorMessage,
  onSuccess,
  redirectTarget,
} from '../lib/account-flow.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const CODE = 'ABCD-EFGH-JKLM-NPQR';

test("복구 코드 표시: '확인했어요' 전에는 이동하지 않는다", () => {
  let s = initialFlow();
  assert.equal(redirectTarget(s), null, '폼 단계');
  s = onSuccess(s, CODE, '/learn/1-3');
  assert.deepEqual(s, { step: 'code', code: CODE, next: '/learn/1-3' });
  assert.equal(redirectTarget(s), null, '코드 표시 단계에서는 이동하지 않음');
  // 성공이 한 번 더 와도 코드가 바뀌거나 넘어가지 않음
  assert.deepEqual(onSuccess(s, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ', '/'), s);
  s = acknowledge(s);
  assert.deepEqual(s, { step: 'done', next: '/learn/1-3' });
  assert.equal(redirectTarget(s), '/learn/1-3');
});

test('복구 코드 표시: 폼 단계에서 확인을 눌러도 이동하지 않고, next는 safeNext로 좁힌다', () => {
  assert.deepEqual(acknowledge(initialFlow()), { step: 'form' });
  const s = onSuccess(initialFlow(), CODE, '//evil.example');
  assert.equal(s.next, '/');
  assert.equal(redirectTarget(acknowledge(s)), '/');
  assert.equal(redirectTarget(acknowledge(onSuccess(initialFlow(), CODE, 'https://evil.example'))), '/');
});

test('복구 코드 표시: 응답에 코드가 없으면 보여 줄 게 없어 바로 이동 단계', () => {
  assert.deepEqual(onSuccess(initialFlow(), undefined, '/me'), { step: 'done', next: '/me' });
  assert.deepEqual(onSuccess(initialFlow(), '   ', '/me'), { step: 'done', next: '/me' });
});

test('가입·복구가 같은 복구 코드 표시 컴포넌트와 같은 흐름 함수를 쓴다', () => {
  for (const f of ['app/signup/SignupForm.tsx', 'app/recover/RecoverForm.tsx']) {
    const src = read(f);
    assert.match(src, /import \{ RecoveryCodePanel \} from '\.\.\/\.\.\/components\/RecoveryCodePanel'/, f);
    assert.match(src, /<RecoveryCodePanel /, f);
    for (const fn of ['onSuccess', 'acknowledge', 'redirectTarget']) assert.match(src, new RegExp(`\\b${fn}\\b`), `${f}: ${fn}`);
    // 이동은 redirectTarget 결과로만
    const assigns = [...src.matchAll(/window\.location\.assign\(([^)]*)\)/g)].map((m) => m[1]);
    assert.deepEqual(assigns, ['target'], `${f}: 이동은 redirectTarget 값으로만`);
    assert.doesNotMatch(src, /router\.(push|replace)/, f);
  }
  assert.match(read('app/signup/SignupForm.tsx'), /kind="signup"/);
  assert.match(read('app/recover/RecoverForm.tsx'), /kind="recover"/);
  const panel = read('components/RecoveryCodePanel.tsx');
  assert.match(panel, /codeOldInvalid/, "복구 뒤 '이전 코드는 이제 못 써요' 안내");
  assert.match(panel, /codePhoto/);
  assert.match(panel, /clipboard/);
  assert.match(panel, /onClick=\{onConfirm\}/);
  assert.doesNotMatch(panel, /window\.location|router\./, '표시 컴포넌트 스스로는 이동하지 않음');
});

test('로그인·가입·복구 화면은 ?next= 원문 대신 safeNext 결과로만 이동한다', () => {
  for (const f of ['app/login/page.tsx', 'app/signup/page.tsx', 'app/recover/page.tsx']) {
    const src = read(f);
    assert.match(src, /safeNextParam\(\(await searchParams\)\.next\)/, f);
  }
  const login = read('app/login/LoginForm.tsx');
  assert.match(login, /window\.location\.assign\(safeNext\(next\)\)/);
  for (const f of ['app/login/LoginForm.tsx', 'app/signup/SignupForm.tsx', 'app/recover/RecoverForm.tsx']) {
    const src = read(f);
    assert.doesNotMatch(src, /searchParams|location\.search/, `${f}: 주소의 next를 직접 읽지 않음`);
    assert.match(src, /postJson\('\/api\/auth\//, `${f}: fetch로 JSON 전송`);
  }
});

test('로그인 실패 문구: 401은 같은 문구, 429는 잠시 뒤 다시', () => {
  assert.equal(loginErrorMessage(401, { error: '다른 문구' }), ACCOUNT_FLOW_TEXT.loginFailed);
  assert.equal(loginErrorMessage(401), ACCOUNT_FLOW_TEXT.loginFailed);
  assert.match(loginErrorMessage(429), /잠시 뒤 다시 해 주세요/);
  assert.equal(loginErrorMessage(500), ACCOUNT_FLOW_TEXT.server);
  assert.equal(loginErrorMessage(400, { error: '아이디와 비밀번호를 입력해 주세요.' }), '아이디와 비밀번호를 입력해 주세요.');
});

test('가입·복구 실패 문구', () => {
  assert.match(formErrorMessage(429), /잠시 뒤 다시 해 주세요/);
  assert.equal(formErrorMessage(409, { error: '이미 쓰고 있는 아이디예요.' }), '이미 쓰고 있는 아이디예요.');
  assert.equal(formErrorMessage(401, { error: '아이디 또는 복구 코드가 맞지 않아요.' }), '아이디 또는 복구 코드가 맞지 않아요.');
  assert.equal(formErrorMessage(403, { error: 'x' }), ACCOUNT_FLOW_TEXT.server);
  assert.equal(formErrorMessage(400, null), ACCOUNT_FLOW_TEXT.server);
});

test('가입 입력 확인', () => {
  const ok = { displayName: '하나', loginId: 'sample01', password: 'abcdefgh', passwordConfirm: 'abcdefgh', agree: true };
  assert.deepEqual(checkSignup(ok), {});
  assert.deepEqual(checkSignup({ ...ok, passwordConfirm: 'abcdefgx' }), { passwordConfirm: SIGNUP_CHECK_TEXT.passwordConfirm });
  assert.deepEqual(checkSignup({ ...ok, agree: false }), { agree: SIGNUP_CHECK_TEXT.agree });
  assert.ok(checkSignup({ ...ok, loginId: 'ab' }).loginId);
  assert.ok(checkSignup({ ...ok, loginId: 'a_b_c_d' }).loginId);
  assert.ok(checkSignup({ ...ok, password: 'short', passwordConfirm: 'short' }).password);
  assert.ok(checkSignup({ ...ok, displayName: '  ' }).displayName);
});

test("상단 바 로그인 표시: 로그인 전·실패는 '로그인', 로그인 뒤 'OO 님'(→ /me)", () => {
  assert.deepEqual(accountLinkView(null), { href: '/login', label: '로그인', loggedIn: false });
  assert.deepEqual(accountLinkView({ user: null }), { href: '/login', label: '로그인', loggedIn: false });
  assert.deepEqual(accountLinkView({ error: 'x' }), { href: '/login', label: '로그인', loggedIn: false });
  assert.deepEqual(accountLinkView({ user: { loginId: 'sample01', displayName: '하나' } }), { href: '/me', label: '하나 님', loggedIn: true });
  assert.equal(accountLinkView({ user: null }, '/learn/1-3?level=beginner').href, '/login?next=%2Flearn%2F1-3%3Flevel%3Dbeginner');
  assert.equal(accountLinkView(null, '//evil.example').href, '/login');
  assert.equal(accountLinkView(null, '/login?next=%2Fme').href, '/login');
});

test('계정 화면 문구는 해요체다', () => {
  const BAD = /(?:[가-힣]니다|[가-힣]니까|십시오)(?=[.?!()（）]|$)/;
  for (const s of [...Object.values(ACCOUNT_FLOW_TEXT), ...Object.values(SIGNUP_CHECK_TEXT)]) assert.doesNotMatch(s.trim(), BAD, s);
});

test('상단 바 로그인 표시는 클라이언트 컴포넌트가 /api/auth/me로 그린다', () => {
  const link = read('components/AccountLink.tsx');
  assert.match(link, /^'use client';/);
  assert.match(link, /fetch\('\/api\/auth\/me'/);
  assert.match(link, /accountLinkView/);
  const header = read('components/SiteHeader.tsx');
  assert.match(header, /<AccountLink\s/);
});

test('접근성: 입력 칸은 라벨·오류를 연결하고 오류 문구는 알림으로 읽힌다', () => {
  const field = read('components/AccountField.tsx');
  assert.match(field, /<label htmlFor=\{id\}>/);
  assert.match(field, /aria-describedby=\{describedBy\}/);
  assert.match(field, /aria-invalid/);
  for (const f of ['app/login/LoginForm.tsx', 'app/signup/SignupForm.tsx', 'app/recover/RecoverForm.tsx']) {
    assert.match(read(f), /role="alert"/, f);
  }
  assert.match(read('app/signup/SignupForm.tsx'), /<label htmlFor="signup-agree">[\s\S]*href="\/terms"[\s\S]*href="\/privacy"/);
});

test('afterSignupTarget: 가입 뒤엔 첫 설문으로, 원래 가려던 곳은 next로 넘김', () => {
  assert.equal(afterSignupTarget('/learn/x'), '/start?next=%2Flearn%2Fx');
  for (const v of [undefined, '', '/', '/start', '/start?x=1', '//evil', 'https://evil.example']) {
    assert.equal(afterSignupTarget(v), '/start', String(v));
  }
});

test('SignupForm은 afterSignupTarget(next)로, LoginForm·RecoverForm은 그대로', () => {
  assert.match(read('app/signup/SignupForm.tsx'), /onSuccess\(f, res\.body\?\.recoveryCode, afterSignupTarget\(next\)\)/);
  for (const f of ['app/login/LoginForm.tsx', 'app/recover/RecoverForm.tsx']) assert.doesNotMatch(read(f), /afterSignupTarget/, f);
});
