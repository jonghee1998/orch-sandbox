import { test } from "node:test";
import assert from "node:assert/strict";
import { median } from "../src/data/prices.mjs";

test("홀수 개: 가운데 값", () => {
  assert.equal(median([3, 1, 2]), 2);
});

test("짝수 개: 가운데 두 값 평균", () => {
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

test("빈 목록·없음은 null", () => {
  assert.equal(median([]), null);
  assert.equal(median(undefined), null);
});

test("숫자가 아닌 값은 건너뛰고 원본은 바꾸지 않는다", () => {
  const input = [5, "x", NaN, 1, null, 3];
  assert.equal(median(input), 3);
  assert.deepEqual(input, [5, "x", NaN, 1, null, 3]);
});
