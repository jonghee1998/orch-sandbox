// 내 정보(/me) 화면의 문구와 폼 상태 판단(순수 함수). 브라우저·DB 없이 npm test로 확인해요.
// 서버 전용 코드(lib/db·lib/auth/**·next/headers)를 import하지 않아요 — 클라이언트 컴포넌트가 씁니다.
import { formErrorMessage } from './account-flow.ts';

/** 비로그인으로 /me에 오면 보내는 곳(로그인 뒤 /me로 돌아와요). */
export const ME_LOGIN_REDIRECT = '/login?next=/me';

/** 화면 문구(해요체). tests/me-account.test.mjs가 해요체로 검사해요. */
export const ME_TEXT = Object.freeze({
  title: '내 정보',
  lede: '계정을 바꾸거나 로그아웃할 수 있어요.',
  aiTitle: '내 AI 구성',
  aiLede: '쓰는 AI와 요금제, 내 수준이에요. 구독을 바꿨다면 \'바꾸기\'를 눌러 고쳐요.',
  aiLoading: '내 AI 구성을 불러오고 있어요.',
  aiError: '내 AI 구성을 불러오지 못했어요. 잠시 뒤 다시 해 주세요.',
  aiEmpty: '아직 고른 AI가 없어요. \'고르기\'를 눌러 골라 봐요.',
  /** '내 AI' 시트를 여는 버튼(고른 AI가 있을 때·없을 때) */
  aiChange: '바꾸기',
  aiPick: '고르기',
  aiLevelLabel: '내 수준',
  aiListLabel: '쓰는 AI',
  aiNone: '아직 안 써 봤어요',
  progressTitle: '진도',
  progressLede: '장마다 레슨을 몇 개 열어 봤는지 보여 줘요.',
  progressLoading: '진도를 불러오고 있어요.',
  progressError: '진도를 불러오지 못했어요. 잠시 뒤 다시 해 주세요.',
  progressRetry: '다시 불러오기',
  resetOpen: '진도 처음부터 다시',
  resetTitle: '진도를 처음부터 다시 할까요?',
  resetNote: '본 레슨, 끝낸 레슨, 퀴즈 결과가 모두 지워지고 되돌릴 수 없어요. 내 AI 구성과 수준은 그대로예요.',
  resetConfirm: '네, 처음부터 할게요',
  resetting: '지우는 중이에요',
  resetDone: '진도를 지웠어요. 첫 레슨부터 다시 시작해 봐요.',
  resetFailed: '진도를 지우지 못했어요. 잠시 뒤 다시 해 주세요.',
  resetAccountChanged: '다른 탭에서 계정이 바뀌었어요. 화면을 새로 고친 뒤 다시 해 주세요.',
  accountTitle: '계정',
  nameLabel: '이름',
  idLabel: '아이디',
  pwLabel: '비밀번호',
  pwMask: '••••••••',
  change: '바꾸기',
  cancel: '취소',
  save: '저장',
  saving: '잠시만요',
  newName: '새 이름',
  nameHint: '사이트에서 부를 이름이에요. 20자까지 쓸 수 있어요.',
  currentPw: '지금 비밀번호',
  newPw: '새 비밀번호',
  newPwHint: '8자 이상 128자 이하로 정해요.',
  newPwConfirm: '새 비밀번호 확인',
  otherDevices: '비밀번호를 바꾸면 다른 기기에서는 로그아웃돼요. 지금 이 기기는 그대로예요.',
  nameSaved: '이름을 바꿨어요.',
  pwSaved: '비밀번호를 바꿨어요. 다른 기기에서는 로그아웃됐어요.',
  logout: '로그아웃',
  loggingOut: '로그아웃하는 중이에요',
  deleteTitle: '회원 탈퇴',
  deleteOpen: '회원 탈퇴',
  deleteIrreversible: '탈퇴하면 계정과 진도·내 AI 구성이 바로 지워지고, 되돌릴 수 없어요.',
  deleteFeedback: '보낸 의견은 지워지지 않고 남아요. 다만 누가 보냈는지는 연결이 끊겨요.',
  deletePw: '비밀번호 다시 입력',
  deletePwHint: '본인인지 확인하려고 한 번 더 받아요.',
  deleteSubmit: '탈퇴하기',
  deleting: '지우는 중이에요',
  // 입력 확인
  nameEmpty: '새 이름을 입력해 주세요.',
  nameTooLong: '이름은 20자까지 쓸 수 있어요.',
  nameSame: '지금 이름과 같아요. 다른 이름을 넣어 주세요.',
  currentPwEmpty: '지금 비밀번호를 입력해 주세요.',
  newPwLength: '새 비밀번호는 8자 이상 128자 이하로 정해 주세요.',
  newPwConfirmMismatch: '두 비밀번호가 같지 않아요. 다시 입력해 주세요.',
  newPwSame: '지금 비밀번호와 다른 비밀번호로 정해 주세요.',
  deletePwEmpty: '비밀번호를 입력해 주세요.',
  sessionGone: '로그인이 풀렸어요. 다시 로그인해 주세요.',
});

/** 내 정보 진도 칸 요약. 예: '레슨 13개 중 2개를 봤고, 1개는 끝까지 봤어요.' */
export function progressSummary(seen: number, done: number, total: number): string {
  if (seen === 0) return `레슨 ${total}개 가운데 아직 연 레슨이 없어요. 첫 레슨부터 시작해 봐요.`;
  return `레슨 ${total}개 중 ${seen}개를 봤고, ${done}개는 끝까지 봤어요.`;
}

const NAME_MAX = 20;
const PW_MIN = 8;
const PW_MAX = 128;

// ── 계정 칸에 보일 줄 ──

export type AccountRowKey = 'name' | 'loginId' | 'password';
export type AccountRow = { key: AccountRowKey; label: string; value: string; editable: boolean };

/** 계정 칸의 세 줄(이름·아이디·비밀번호). 비밀번호는 실제 값이 아니라 가림표만 보여요. */
export function accountRows(user: { displayName: string; loginId: string }): AccountRow[] {
  return [
    { key: 'name', label: ME_TEXT.nameLabel, value: user.displayName, editable: true },
    { key: 'loginId', label: ME_TEXT.idLabel, value: user.loginId, editable: false },
    { key: 'password', label: ME_TEXT.pwLabel, value: ME_TEXT.pwMask, editable: true },
  ];
}

// ── 어느 편집 칸이 열려 있는지 ──
// 한 번에 하나만 열려요. 저장에 성공하면 닫히고 알림 문구가 남아요.

export type EditKey = 'name' | 'password' | 'delete';
export type EditState = { open: EditKey | null; notice: string };

export function initialEdit(): EditState {
  return { open: null, notice: '' };
}

/** '바꾸기'를 눌렀을 때: 같은 칸을 다시 누르면 닫고, 다른 칸이면 그 칸만 열어요. 알림은 지워요. */
export function toggleEdit(state: EditState, key: EditKey): EditState {
  return { open: state.open === key ? null : key, notice: '' };
}

export function closeEdit(state: EditState): EditState {
  return { open: null, notice: state.notice };
}

/** 저장 성공: 칸을 닫고 알림 문구를 남겨요. */
export function editSaved(_state: EditState, key: 'name' | 'password'): EditState {
  return { open: null, notice: key === 'name' ? ME_TEXT.nameSaved : ME_TEXT.pwSaved };
}

// ── 입력 확인(서버가 최종 검사, 여기는 바로 알려 주기용) ──

/** 이름 바꾸기: 비어 있지 않은 오류 문구 하나, 문제 없으면 ''. */
export function checkNameChange(input: string, current: string): string {
  const name = input.trim().replace(/\s+/g, ' ');
  if (!name) return ME_TEXT.nameEmpty;
  if ([...name].length > NAME_MAX) return ME_TEXT.nameTooLong;
  if (name === current) return ME_TEXT.nameSame;
  return '';
}

export type PasswordChangeInput = { currentPassword: string; newPassword: string; newPasswordConfirm: string };
export type PasswordChangeField = keyof PasswordChangeInput;

/** 비밀번호 바꾸기: 칸별 오류(없으면 빈 객체). */
export function checkPasswordChange(input: PasswordChangeInput): Partial<Record<PasswordChangeField, string>> {
  const errors: Partial<Record<PasswordChangeField, string>> = {};
  if (!input.currentPassword) errors.currentPassword = ME_TEXT.currentPwEmpty;
  if (input.newPassword.length < PW_MIN || input.newPassword.length > PW_MAX) errors.newPassword = ME_TEXT.newPwLength;
  else if (input.currentPassword && input.newPassword === input.currentPassword) errors.newPassword = ME_TEXT.newPwSame;
  if (input.newPassword !== input.newPasswordConfirm) errors.newPasswordConfirm = ME_TEXT.newPwConfirmMismatch;
  return errors;
}

/** 탈퇴: 비밀번호를 넣었는지만 봐요(맞는지는 서버가 확인). */
export function checkDelete(password: string): string {
  return password ? '' : ME_TEXT.deletePwEmpty;
}

// ── API 응답 → 화면 ──

type ApiBody = { error?: unknown } | null | undefined;

/** 로그인이 풀렸다는 응답인지(401 + '로그인이 필요해요'). 이때는 로그인 화면으로 보내요. */
export function isSessionGone(status: number, body?: ApiBody): boolean {
  return status === 401 && !!body && typeof body.error === 'string' && body.error.startsWith('로그인이 필요');
}

/** PATCH·DELETE 실패 문구. 로그인이 풀렸으면 안내, 그 밖은 가입·복구와 같은 규칙. */
export function meErrorMessage(status: number, body?: ApiBody): string {
  if (isSessionGone(status, body)) return ME_TEXT.sessionGone;
  return formErrorMessage(status, body);
}

/** PATCH 성공 응답에서 새 이름을 꺼내요(이상한 응답이면 fallback). */
export function savedDisplayName(body: unknown, fallback: string): string {
  const user = body && typeof body === 'object' ? (body as { user?: unknown }).user : null;
  const name = user && typeof user === 'object' ? (user as { displayName?: unknown }).displayName : null;
  return typeof name === 'string' && name.trim() ? name : fallback;
}
