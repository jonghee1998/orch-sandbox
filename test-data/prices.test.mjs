// 시험장 '데이터 테스트': 퀀트의 전체 파이썬 테스트(CI에서 약 4~7분)를 흉내 낸다.
// 실제 검사는 짧고, 퀀트와 비슷한 시간을 재려고 DATA_TEST_SECONDS(기본 240초)만큼 기다린 뒤 검사한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { average, changeRate } from "../src/data/prices.mjs";

test("changeRate: 숫자 아님은 null", () => {
  assert.equal(changeRate("1", 2), null);
  assert.equal(changeRate(1, "2"), null);
  assert.equal(changeRate(null, 2), null);
  assert.equal(changeRate(1, undefined), null);
});
test("changeRate: NaN은 null", () => {
  assert.equal(changeRate(NaN, 2), null);
  assert.equal(changeRate(1, NaN), null);
});
test("changeRate: Infinity는 null", () => {
  assert.equal(changeRate(Infinity, 2), null);
  assert.equal(changeRate(1, -Infinity), null);
});
test("changeRate: prev 0은 null", () => {
  assert.equal(changeRate(0, 5), null);
  assert.equal(changeRate(-0, 5), null);
});
test("changeRate: 음수 prev", () => {
  assert.equal(changeRate(-10, -5), 0.5);
  assert.equal(changeRate(-10, -15), -0.5);
});
test("changeRate: 인자 없음은 null", () => {
  assert.equal(changeRate(), null);
  assert.equal(changeRate(5), null);
});
test("changeRate: 같은 값 되풀이는 0", () => {
  assert.equal(changeRate(7, 7), 0);
  assert.equal(changeRate(changeRate(7, 7), 1), null);
});
test("changeRate: 큰 값 부호 반대 오버플로 없음(양방향)", () => {
  assert.equal(changeRate(-1e308, 1e308), 2);
  assert.equal(changeRate(1e308, -1e308), -2);
  assert.equal(changeRate(-10, 10), 2);
  assert.equal(changeRate(10, -10), -2);
});
test("changeRate: 큰 값 같은 부호", () => {
  assert.equal(changeRate(1e308, 1.5e308), 0.5);
  assert.equal(changeRate(1.5e308, 1e308), -1 / 3);
  assert.equal(changeRate(-1e308, -1.5e308), -0.5);
  assert.equal(changeRate(-1.5e308, -1e308), 1 / 3);
});
test("changeRate: 빈 값 인자 없음·null·undefined 모두 null", () => {
  assert.equal(changeRate(undefined, undefined), null);
  assert.equal(changeRate(null, null), null);
  assert.equal(changeRate(undefined, 5), null);
  assert.equal(changeRate(5, null), null);
});
test("changeRate: NaN·Infinity는 모름이라 null, 0이나 성공값 아님", () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.equal(changeRate(bad, bad), null);
    assert.equal(changeRate(bad, -5), null);
    assert.equal(changeRate(-5, bad), null);
  }
});
test("changeRate: 같은 값 되풀이는 부호·크기와 상관없이 0", () => {
  for (const v of [7, -7, 1e308, -1e308, 5e-324]) {
    assert.equal(changeRate(v, v), 0);
    assert.equal(changeRate(v, v), 0);
  }
});
test("changeRate: prev 0·-0은 next와 상관없이 null", () => {
  for (const next of [0, -0, 5, -5, 1e308]) {
    assert.equal(changeRate(0, next), null);
    assert.equal(changeRate(-0, next), null);
  }
});
test("changeRate: 음수 prev 상승·하락·0 통과 경계", () => {
  assert.equal(changeRate(-10, -5), 0.5);
  assert.equal(changeRate(-10, -15), -0.5);
  assert.equal(changeRate(-10, 0), 1);
  assert.equal(changeRate(10, 0), -1);
  assert.equal(changeRate(-10, -0), 1);
});
test("changeRate: 상승", () => {
  assert.equal(changeRate(100, 150), 0.5);
});
test("changeRate: 하락", () => {
  assert.equal(changeRate(100, 50), -0.5);
});

const wait = Number(process.env.DATA_TEST_SECONDS ?? 240);

test(`데이터 테스트(퀀트 흉내, ${wait}초)`, { timeout: (wait + 60) * 1000 }, async () => {
  await new Promise((r) => setTimeout(r, wait * 1000));
  assert.equal(average([1, 2, 3]), 2);
  assert.equal(average([1, "x", 3]), 2);
  assert.equal(average([]), null);
});
