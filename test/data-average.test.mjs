import { test } from "node:test";
import assert from "node:assert/strict";
import { average } from "../src/data/prices.mjs";

test("average 일반 값의 평균", () => {
  assert.equal(average([1, 2, 3]), 2);
});

test("average 합이 넘치면 null", () => {
  assert.equal(average([Number.MAX_VALUE, Number.MAX_VALUE]), null);
  assert.equal(average([-Number.MAX_VALUE, -Number.MAX_VALUE]), null);
  assert.equal(average([Number.MAX_VALUE, -Number.MAX_VALUE]), 0);
});

test("average 빈 목록·없음은 null", () => {
  assert.equal(average([]), null);
  assert.equal(average(undefined), null);
});

test("average 숫자가 아닌 값은 건너뛴다", () => {
  const input = [" ", "x", NaN, null, 4, 2];
  assert.equal(average(input), 3);
  assert.deepEqual(input, [" ", "x", NaN, null, 4, 2]);
  assert.equal(average([" ", "x", NaN]), null);
});
