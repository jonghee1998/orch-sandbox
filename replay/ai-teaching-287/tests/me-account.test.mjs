// 내 정보(/me) 화면: 문구·폼 상태 판단 순수 함수와 화면 파일 구조 검사.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ME_LOGIN_REDIRECT,
  ME_TEXT,
  accountRows,
  checkDelete,
  checkNameChange,
  checkPasswordChange,
  closeEdit,
  editSaved,
  initialEdit,
  isSessionGone,
  meErrorMessage,
  savedDisplayName,
  toggleEdit,
} from '../lib/me-account.ts';
import { ACCOUNT_FLOW_TEXT } from '../lib/account-flow.ts';
import { collectStrings } from '../lib/ui-text.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const BAD = /(?:[가-힣]니다|[가-힣]니까|십시오)(?=[.?!()（）]|$)/;

test('비로그인 이동 주소는 /login?next=/me', () => {
  assert.equal(ME_LOGIN_REDIRECT, '/login?next=/me');
});

test('화면 문구는 모두 해요체이고 필요한 안내가 있다', () => {
  const strings = collectStrings(ME_TEXT);
  assert.ok(strings.length >= 20);
  assert.deepEqual(strings.filter((s) => BAD.test(s.trim())), []);
  assert.match(ME_TEXT.otherDevices, /다른 기기에서는 로그아웃돼요/);
  assert.match(ME_TEXT.pwSaved, /다른 기기/);
  assert.match(ME_TEXT.deleteIrreversible, /되돌릴 수 없어요/);
  assert.match(ME_TEXT.deleteFeedback, /의견/);
  assert.match(ME_TEXT.deleteFeedback, /남아요/);
  assert.match(ME_TEXT.deleteFeedback, /연결이 끊겨요/);
  assert.equal(ME_TEXT.soon, undefined, "내 AI 구성 칸은 실제 데이터로 이어져 '곧 저장돼요' 표시가 없어요");
  assert.match(ME_TEXT.resetNote, /되돌릴 수 없어요/);
  assert.match(ME_TEXT.resetNote, /내 AI 구성과 수준은 그대로예요/);
});

test('계정 칸 줄: 이름·아이디·비밀번호, 아이디만 못 바꾸고 비밀번호는 가림표', () => {
  const rows = accountRows({ displayName: '샘플', loginId: 'sample01' });
  assert.deepEqual(
    rows.map((r) => [r.key, r.label, r.editable]),
    [
      ['name', '이름', true],
      ['loginId', '아이디', false],
      ['password', '비밀번호', true],
    ],
  );
  assert.equal(rows[0].value, '샘플');
  assert.equal(rows[1].value, 'sample01');
  assert.equal(rows[2].value, ME_TEXT.pwMask);
  assert.doesNotMatch(rows[2].value, /[A-Za-z0-9]/, '비밀번호 줄에는 실제 값이 없어요');
});

test('편집 칸은 한 번에 하나, 같은 칸을 다시 누르면 닫히고 저장하면 알림이 남는다', () => {
  let s = initialEdit();
  assert.deepEqual(s, { open: null, notice: '' });
  s = toggleEdit(s, 'name');
  assert.equal(s.open, 'name');
  s = toggleEdit(s, 'password');
  assert.equal(s.open, 'password', '다른 칸을 누르면 그 칸만 열려요');
  s = editSaved(s, 'password');
  assert.deepEqual(s, { open: null, notice: ME_TEXT.pwSaved });
  assert.equal(closeEdit(s).notice, ME_TEXT.pwSaved, '닫아도 알림은 남아요');
  s = toggleEdit(s, 'name');
  assert.deepEqual(s, { open: 'name', notice: '' }, '새로 열면 알림은 지워요');
  assert.deepEqual(toggleEdit(s, 'name'), { open: null, notice: '' });
  assert.equal(editSaved(s, 'name').notice, ME_TEXT.nameSaved);
});

test('이름 바꾸기 입력 확인', () => {
  assert.equal(checkNameChange('   ', '샘플'), ME_TEXT.nameEmpty);
  assert.equal(checkNameChange('가'.repeat(21), '샘플'), ME_TEXT.nameTooLong);
  assert.equal(checkNameChange('가'.repeat(20), '샘플'), '');
  assert.equal(checkNameChange(' 샘플 ', '샘플'), ME_TEXT.nameSame);
  assert.equal(checkNameChange('새  이름', '샘플'), '');
});

test('비밀번호 바꾸기 입력 확인', () => {
  const ok = { currentPassword: 'old-pass-1', newPassword: 'new-pass-1', newPasswordConfirm: 'new-pass-1' };
  assert.deepEqual(checkPasswordChange(ok), {});
  assert.deepEqual(checkPasswordChange({ ...ok, currentPassword: '' }), { currentPassword: ME_TEXT.currentPwEmpty });
  assert.equal(checkPasswordChange({ ...ok, newPassword: 'short', newPasswordConfirm: 'short' }).newPassword, ME_TEXT.newPwLength);
  const long = 'a'.repeat(129);
  assert.equal(checkPasswordChange({ ...ok, newPassword: long, newPasswordConfirm: long }).newPassword, ME_TEXT.newPwLength);
  assert.equal(checkPasswordChange({ ...ok, newPasswordConfirm: 'other-pass' }).newPasswordConfirm, ME_TEXT.newPwConfirmMismatch);
  assert.equal(
    checkPasswordChange({ currentPassword: 'same-pass-1', newPassword: 'same-pass-1', newPasswordConfirm: 'same-pass-1' }).newPassword,
    ME_TEXT.newPwSame,
  );
});

test('탈퇴는 비밀번호를 넣어야 보낸다', () => {
  assert.equal(checkDelete(''), ME_TEXT.deletePwEmpty);
  assert.equal(checkDelete('anything'), '');
});

test('API 응답 → 화면 문구', () => {
  assert.equal(isSessionGone(401, { error: '로그인이 필요해요.' }), true);
  assert.equal(isSessionGone(401, { error: '지금 비밀번호가 맞지 않아요.' }), false);
  assert.equal(isSessionGone(200, { error: '로그인이 필요해요.' }), false);
  assert.equal(meErrorMessage(401, { error: '로그인이 필요해요.' }), ME_TEXT.sessionGone);
  assert.equal(meErrorMessage(401, { error: '지금 비밀번호가 맞지 않아요.' }), '지금 비밀번호가 맞지 않아요.');
  assert.equal(meErrorMessage(400, { error: '이름은 20자까지 쓸 수 있어요.' }), '이름은 20자까지 쓸 수 있어요.');
  assert.equal(meErrorMessage(429, { error: 'x' }), ACCOUNT_FLOW_TEXT.tooMany);
  assert.equal(meErrorMessage(500, null), ACCOUNT_FLOW_TEXT.server);
  assert.equal(savedDisplayName({ user: { displayName: '새 이름' } }, '옛 이름'), '새 이름');
  assert.equal(savedDisplayName({ user: null }, '옛 이름'), '옛 이름');
  assert.equal(savedDisplayName(null, '옛 이름'), '옛 이름');
});

test('lib/me-account.ts는 서버 전용 코드를 import하지 않는다', () => {
  const src = read('lib/me-account.ts');
  assert.doesNotMatch(src, /from ['"][^'"]*(?:\/db|\/auth\/|server-session|next\/headers)/);
});

test('계정 칸 표시 컴포넌트는 props(이름·아이디)만 받고 세션·DB를 읽지 않는다', () => {
  const src = read('components/AccountSection.tsx');
  assert.match(src, /export function AccountSection\(\{ displayName, loginId \}: \{ displayName: string; loginId: string \}\)/);
  assert.doesNotMatch(src, /lib\/db|lib\/auth\/|server-session|next\/headers|cookies\(/);
  assert.match(src, /accountRows\(/);
  assert.match(src, /ME_TEXT\.otherDevices/);
});

test('/me 페이지: 로그인 확인 뒤 비로그인이면 /login?next=/me로 보내고, AI·진도 칸은 /api/me/*를 읽는 클라이언트 컴포넌트', () => {
  const src = read('app/me/page.tsx');
  assert.match(src, /currentUser\(\)/);
  assert.match(src, /if \(!user\) redirect\(ME_LOGIN_REDIRECT\)/);
  assert.match(src, /force-dynamic/);
  assert.match(src, /<AccountSection displayName=\{user\.displayName\} loginId=\{user\.loginId\} \/>/);
  assert.match(src, /<MeAiConfig providers=\{providers\} \/>/);
  assert.doesNotMatch(src, /ME_TEXT\.soon|acct-soon/);
  assert.doesNotMatch(src, /lib\/db|lib\/auth\//, '쿠키 확인은 lib/server-session.ts가 해요(쿠키 없으면 DB 안 감)');
  const session = read('lib/server-session.ts');
  assert.match(session, /if \(!sid\) return null;/);
});

test('로그아웃·탈퇴: 로그아웃은 POST, 탈퇴는 비밀번호와 함께 DELETE, 안내 두 가지를 보여 준다', () => {
  const src = read('app/me/MeActions.tsx');
  assert.match(src, /postJson\('\/api\/auth\/logout', \{\}\)/);
  assert.match(src, /sendJson\('DELETE', '\/api\/auth\/me', \{ password \}\)/);
  assert.match(src, /ME_TEXT\.deleteIrreversible/);
  assert.match(src, /ME_TEXT\.deleteFeedback/);
  assert.match(src, /type="password"/);
});
