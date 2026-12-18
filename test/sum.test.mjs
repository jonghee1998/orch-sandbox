import test from "node:test";
import assert from "node:assert/strict";
import { sumOf, averageOf } from "../src/sum.mjs";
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
