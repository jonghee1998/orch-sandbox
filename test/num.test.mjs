import test from 'node:test';
import assert from 'node:assert/strict';
import { clampNumber } from '../src/num.mjs';

test('clampNumber: 숫자 아님은 null', () => {
  for (const bad of ['1', null, undefined, {}, [], true, '']) {
    assert.equal(clampNumber(bad, 0, 10), null);
    assert.equal(clampNumber(5, bad, 10), null);
    assert.equal(clampNumber(5, 0, bad), null);
  }
  assert.equal(clampNumber(5, 0), null);
});

test('clampNumber: NaN·Infinity는 null', () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.equal(clampNumber(bad, 0, 10), null);
    assert.equal(clampNumber(5, bad, 10), null);
    assert.equal(clampNumber(5, 0, bad), null);
  }
});

test('clampNumber: lo>hi는 null', () => {
  assert.equal(clampNumber(5, 10, 0), null);
  assert.equal(clampNumber(5, 3, 3), 3);
});

test('clampNumber: 경계·안쪽·바깥', () => {
  assert.equal(clampNumber(0, 0, 10), 0);
  assert.equal(clampNumber(10, 0, 10), 10);
  assert.equal(clampNumber(5, 0, 10), 5);
  assert.equal(clampNumber(-1, 0, 10), 0);
  assert.equal(clampNumber(11, 0, 10), 10);
});

test('clampNumber: -0은 0', () => {
  assert.ok(Object.is(clampNumber(-0, 0, 10), 0));
  assert.ok(Object.is(clampNumber(-5, -0, 10), 0));
  assert.ok(Object.is(clampNumber(5, -10, -0), 0));
});

test('clampNumber: 아주 큰 값', () => {
  assert.equal(clampNumber(Number.MAX_VALUE, -Number.MAX_VALUE, 1), 1);
  assert.equal(clampNumber(Number.MIN_VALUE, 0, 1), Number.MIN_VALUE);
});
