import test from "node:test";
import assert from "node:assert/strict";
import { sumOf, averageOf, medianOf } from "../src/sum.mjs";
test("sumOf는 모든 원소를 더한다", () => { assert.equal(sumOf([1, 2, 3]), 6); assert.equal(sumOf([]), 0); });

test("averageOf는 배열이 아니거나 빈 배열이면 null", () => {
  assert.equal(averageOf(null), null);
  assert.equal(averageOf(undefined), null);
  assert.equal(averageOf("123"), null);
  assert.equal(averageOf({ length: 2 }), null);
  assert.equal(averageOf([]), null);
});

test("averageOf는 유한한 숫자만 골라 평균을 낸다", () => {
  assert.equal(averageOf([1, 2, 3]), 2);
  assert.equal(averageOf([2, "x", null, undefined, "4", NaN, Infinity, -Infinity, 4]), 3);
  assert.equal(averageOf(["a", NaN, Infinity]), null);
});

test("averageOf는 음수도 평균에 포함한다", () => {
  assert.equal(averageOf([-1, -3]), -2);
  assert.equal(averageOf([-5, 5]), 0);
  assert.equal(averageOf([-7]), -7);
});

test("medianOf는 배열이 아니거나 빈 배열이면 null", () => {
  for (const v of [null, undefined, "123", { length: 2 }, 5]) assert.equal(medianOf(v), null);
  assert.equal(medianOf([]), null);
});

test("medianOf는 숫자가 아닌 값을 무시한다", () => {
  assert.equal(medianOf([1, "x", null, undefined, " ", NaN, Infinity, -Infinity, 3, "9"]), 2);
  assert.equal(medianOf(["a", NaN, Infinity, " "]), null);
});

test("medianOf는 홀수 개면 가운데 값, 짝수 개면 가운데 두 값의 평균", () => {
  assert.equal(medianOf([7]), 7);
  assert.equal(medianOf([1, 2, 3]), 2);
  assert.equal(medianOf([1, 2, 3, 4]), 2.5);
  assert.equal(medianOf([-3, -1]), -2);
  assert.equal(medianOf([5, 5, 5, 5]), 5);
});

test("medianOf는 가운데 두 값이 커도 넘치지 않는다", () => {
  const M = Number.MAX_VALUE;
  assert.equal(medianOf([1e308, 1e308]), 1e308);
  assert.equal(medianOf([-1e308, -1e308]), -1e308);
  assert.equal(medianOf([M, M]), M);
  assert.equal(medianOf([-M, -M]), -M);
  assert.equal(medianOf([M, -M]), 0);
  assert.equal(medianOf([1e308, 1e308, 1e308, 1e308]), 1e308);
  assert.equal(medianOf([1.6e308, 1, 1.5e308, 1e308]), 1.25e308);
  assert.equal(medianOf([M, 1, M]), M);
});

test("medianOf는 정렬 안 된 입력도 처리하고 입력을 바꾸지 않는다", () => {
  const xs = [9, 1, 5, 3, 7];
  assert.equal(medianOf(xs), 5);
  assert.deepEqual(xs, [9, 1, 5, 3, 7]);
  assert.equal(medianOf([10, 2, 8, 4]), 6);
  assert.equal(medianOf([10, 9, 2]), 9);
});
