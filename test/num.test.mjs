import test from 'node:test';
import assert from 'node:assert/strict';
import { clampNumber, roundTo } from '../src/num.mjs';

test('roundTo: 숫자 아님·digits 범위 밖은 null', () => {
  for (const bad of ['1', '', ' ', null, undefined, {}, [], true, NaN, Infinity, -Infinity]) {
    assert.equal(roundTo(bad, 2), null);
  }
  for (const bad of [-1, 11, 1.5, '2', null, undefined, NaN, Infinity]) {
    assert.equal(roundTo(1.234, bad), null);
  }
  assert.equal(roundTo(1.234), null);
});

test('roundTo: 소수 digits자리 반올림', () => {
  assert.equal(roundTo(1.234, 2), 1.23);
  assert.equal(roundTo(1.236, 2), 1.24);
  assert.equal(roundTo(1.5, 0), 2);
  assert.equal(roundTo(1.23, 2), 1.23);
  assert.equal(roundTo(1.23, 5), 1.23);
  assert.equal(roundTo(5, 3), 5);
  assert.equal(roundTo(0.12345678905, 10), 0.1234567891);
});

test('roundTo: 0.5 경계는 0에서 먼 쪽', () => {
  assert.equal(roundTo(0.5, 0), 1);
  assert.equal(roundTo(2.5, 0), 3);
  assert.equal(roundTo(-0.5, 0), -1);
  assert.equal(roundTo(-2.5, 0), -3);
  assert.equal(roundTo(-1.25, 1), -1.3);
});

test('roundTo: 음수', () => {
  assert.equal(roundTo(-1.234, 2), -1.23);
  assert.equal(roundTo(-1.236, 2), -1.24);
});

test('roundTo: 1.005는 십진 표기 기준', () => {
  assert.equal(roundTo(1.005, 2), 1.01);
  assert.equal(roundTo(-1.005, 2), -1.01);
  assert.equal(roundTo(8.345, 2), 8.35);
});

test('roundTo: -0은 0', () => {
  assert.ok(Object.is(roundTo(-0, 2), 0));
  assert.ok(Object.is(roundTo(-0.4, 0), 0));
  assert.ok(Object.is(roundTo(-0.001, 2), 0));
});

test('roundTo: 아주 큰 값·아주 작은 값', () => {
  assert.equal(roundTo(Number.MAX_VALUE, 2), Number.MAX_VALUE);
  assert.equal(roundTo(1e21, 3), 1e21);
  assert.equal(roundTo(Number.MIN_VALUE, 10), 0);
  assert.equal(roundTo(1.5e-7, 7), 2e-7);
  assert.equal(roundTo(1e-7, 3), 0);
});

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
