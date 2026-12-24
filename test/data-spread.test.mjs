import { test } from "node:test";
import assert from "node:assert/strict";
import { spread } from "../src/data/prices.mjs";

test("보통 목록: 최댓값 - 최솟값", () => {
  assert.equal(spread([3, 1, 2]), 2);
  assert.equal(spread([-5, 5]), 10);
  assert.equal(spread([7]), 0);
});

test("숫자 아닌 값은 건너뛰고 원본은 바꾸지 않는다", () => {
  const input = [5, "x", NaN, 1, null, Infinity];
  assert.equal(spread(input), 4);
  assert.deepEqual(input, [5, "x", NaN, 1, null, Infinity]);
});

test("빈 목록·없음·숫자 없음은 null", () => {
  assert.equal(spread([]), null);
  assert.equal(spread(undefined), null);
  assert.equal(spread(["a", NaN]), null);
});
