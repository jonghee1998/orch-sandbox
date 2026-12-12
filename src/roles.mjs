const LABELS = new Map([
  ['admin', '관리자'],
  ['editor', '편집자'],
  ['viewer', '열람자'],
]);

export function roleLabel(role) {
  return typeof role === 'string' && LABELS.has(role) ? LABELS.get(role) : '알 수 없음';
}

export const ROLES = Object.freeze(['admin', 'editor', 'viewer']);

export const ACTIONS = Object.freeze(['read', 'edit', 'delete', 'manageUsers']);

// 행동 → 허용 역할. 모듈 밖으로 내보내지 않는다.
const PERMISSIONS = new Map([
  ['read', new Set(['admin', 'editor', 'viewer'])],
  ['edit', new Set(['admin', 'editor'])],
  ['delete', new Set(['admin'])],
  ['manageUsers', new Set(['admin'])],
]);

export function can(role, action) {
  if (typeof role !== 'string' || typeof action !== 'string') return false;
  const allowed = PERMISSIONS.get(action);
  return allowed !== undefined && allowed.has(role);
}

export function canEdit(role) {
  return can(role, 'edit');
}
