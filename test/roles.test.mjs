import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleLabel, canEdit, can, ROLES, ACTIONS } from '../src/roles.mjs';

test('roleLabel: 알려진 역할', () => {
  assert.equal(roleLabel('admin'), '관리자');
  assert.equal(roleLabel('editor'), '편집자');
  assert.equal(roleLabel('viewer'), '열람자');
});

test('roleLabel: 알 수 없는 값', () => {
  for (const v of ['guest', '', null, undefined, 1, {}, 'toString']) {
    assert.equal(roleLabel(v), '알 수 없음');
  }
});

test('canEdit: admin/editor만 true', () => {
  assert.equal(canEdit('admin'), true);
  assert.equal(canEdit('editor'), true);
  assert.equal(canEdit('viewer'), false);
});

test('canEdit: 알 수 없는 값은 false', () => {
  for (const v of ['guest', '', null, undefined, 1, {}, 'toString', 'Admin']) {
    assert.equal(canEdit(v), false);
  }
});

// Symbol 은 템플릿 문자열에 넣으면 TypeError 이므로 String() 으로 감싼다.
const show = (v) => (typeof v === 'symbol' ? String(v) : JSON.stringify(v) ?? String(v));

test('can: 3역할×4행동 12칸 권한 표', () => {
  const expected = {
    admin: { read: true, edit: true, delete: true, manageUsers: true },
    editor: { read: true, edit: true, delete: false, manageUsers: false },
    viewer: { read: true, edit: false, delete: false, manageUsers: false },
  };
  assert.equal(can('admin', 'read'), true);
  assert.equal(can('admin', 'edit'), true);
  assert.equal(can('admin', 'delete'), true);
  assert.equal(can('admin', 'manageUsers'), true);
  assert.equal(can('editor', 'read'), true);
  assert.equal(can('editor', 'edit'), true);
  assert.equal(can('editor', 'delete'), false);
  assert.equal(can('editor', 'manageUsers'), false);
  assert.equal(can('viewer', 'read'), true);
  assert.equal(can('viewer', 'edit'), false);
  assert.equal(can('viewer', 'delete'), false);
  assert.equal(can('viewer', 'manageUsers'), false);
  let cells = 0;
  for (const role of Object.keys(expected)) {
    for (const action of Object.keys(expected[role])) {
      assert.equal(can(role, action), expected[role][action], `${role} × ${action}`);
      cells++;
    }
  }
  assert.equal(cells, 12);
});

test('can: 모르는 역할 값은 어떤 행동에도 false', () => {
  const badRoles = [
    'guest', '', 'Admin', 'ADMIN', ' admin',
    'toString', 'constructor', '__proto__', 'hasOwnProperty',
    null, undefined, 1, {}, ['admin'], new String('admin'), Symbol('admin'),
  ];
  for (const action of ['read', 'edit', 'delete', 'manageUsers']) {
    for (const role of badRoles) {
      assert.equal(can(role, action), false, `${show(role)} × ${action}`);
    }
  }
  assert.equal(can('toString', 'read'), false);
  assert.equal(can('Admin', 'read'), false);
  assert.equal(can(new String('admin'), 'read'), false);
});

test('can: admin 이어도 모르는 행동 값은 false', () => {
  const badActions = [
    'write', 'Edit', 'EDIT', '',
    'toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf',
    null, undefined, 0, {}, ['edit'], Symbol('edit'),
  ];
  for (const action of badActions) {
    assert.equal(can('admin', action), false, `admin × ${show(action)}`);
  }
  assert.equal(can('admin', 'toString'), false);
  assert.equal(can('admin', '__proto__'), false);
});

test('can: 인자가 없거나 모자라면 false', () => {
  assert.equal(can(), false);
  assert.equal(can('admin'), false);
});

test('canEdit 은 can(role, "edit") 과 같다', () => {
  for (const r of ROLES) {
    assert.equal(canEdit(r), can(r, 'edit'), r);
  }
});

test('ROLES·ACTIONS: 고정된 목록', () => {
  assert.deepEqual(ROLES, ['admin', 'editor', 'viewer']);
  assert.deepEqual(ACTIONS, ['read', 'edit', 'delete', 'manageUsers']);
  assert.ok(Object.isFrozen(ROLES));
  assert.ok(Object.isFrozen(ACTIONS));
  assert.throws(() => ROLES.push('guest'), TypeError);
  assert.throws(() => ACTIONS.push('write'), TypeError);
});
