import test from "node:test";
import assert from "node:assert/strict";
import { sumOf, averageOf, medianOf, summaryOf } from "../src/sum.mjs";
test("sumOf는 모든 원소를 더한다", () => { assert.equal(sumOf([1, 2, 3]), 6); assert.equal(sumOf([]), 0); });

test("sumOf는 배열이 아니거나 빈 배열이면 0", () => {
  for (const v of [[], null, undefined, "", " ", "123", { length: 2 }, 5]) assert.equal(sumOf(v), 0);
});

test("sumOf는 숫자 글자를 이어 붙이지 않고 건너뛴다", () => {
  assert.equal(sumOf([1, "2"]), 1);
  assert.equal(sumOf(["1", "2"]), 0);
  assert.equal(sumOf(["2", 1, "3", 4]), 5);
});

test("sumOf는 유한하지 않은 값과 null을 건너뛴다", () => {
  assert.equal(sumOf([1, NaN, Infinity, null, 2]), 3);
  assert.equal(sumOf([-Infinity, undefined, 5]), 5);
});

test("sumOf는 음수와 0을 더한다", () => {
  assert.equal(sumOf([-1, 0, 4]), 3);
  assert.equal(sumOf([-2, -3]), -5);
});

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

test("summaryOf는 빈 배열·배열 아님이면 빈 요약", () => {
  const empty = { count: 0, sum: 0, median: null };
  for (const v of [[], null, undefined, "", " ", "123", { length: 2 }, 5]) assert.deepEqual(summaryOf(v), empty);
});

test("summaryOf는 숫자가 아닌 값을 무시한다", () => {
  assert.deepEqual(summaryOf([1, "x", null, undefined, NaN, Infinity, -Infinity, "9", 3]), { count: 2, sum: 4, median: 2 });
  assert.deepEqual(summaryOf(["a", NaN, Infinity]), { count: 0, sum: 0, median: null });
});

test("summaryOf는 홀수 개 숫자를 요약한다", () => {
  assert.deepEqual(summaryOf([7]), { count: 1, sum: 7, median: 7 });
  assert.deepEqual(summaryOf([9, 1, 5]), { count: 3, sum: 15, median: 5 });
});

test("summaryOf는 짝수 개 숫자를 요약한다", () => {
  assert.deepEqual(summaryOf([4, 1, 3, 2]), { count: 4, sum: 10, median: 2.5 });
  assert.deepEqual(summaryOf([-3, -1]), { count: 2, sum: -4, median: -2 });
});

test("summaryOf는 입력을 바꾸지 않는다", () => {
  const xs = [9, 1, 5, 3];
  summaryOf(xs);
  assert.deepEqual(xs, [9, 1, 5, 3]);
});
