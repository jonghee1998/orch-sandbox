import { test } from "node:test";
import assert from "node:assert/strict";
import { banner, footer, badge, progressBar } from "../src/ui/banner.mjs";

test("banner: 제목을 대괄호로 감쌈", () => {
  assert.equal(banner("시장"), "[시장]");
  assert.equal(banner("  "), "");
});

test("banner: 부제가 있으면 '[제목] 부제'", () => {
  assert.equal(banner("시장", "오늘"), "[시장] 오늘");
});

test("footer: 앞뒤 공백을 지우고 '— 글자 —'로 감쌈", () => {
  assert.equal(footer(" 끝 "), "— 끝 —");
});

test("footer: 빈 값이면 빈 글자", () => {
  assert.equal(footer(""), "");
  assert.equal(footer("  "), "");
});

test("footer: 공백 제거 후 최대 글자 수 적용", () => {
  assert.equal(footer("abcdef", 3), "— abc —");
  assert.equal(footer("  가나다  ", 2), "— 가나 —");
  assert.equal(footer("🙂끝", 1), "— 🙂 —");
  assert.equal(footer("abc", 3), "— abc —");
  assert.equal(footer("abc", 4), "— abc —");
});

test("footer: 양의 정수가 아닌 max는 무시", () => {
  assert.equal(footer("abcdef"), "— abcdef —");
  for (const max of [0, -1, 1.5, "2", NaN, Infinity, null]) {
    assert.equal(footer("abcdef", max), "— abcdef —");
  }
});

test("footer: max가 있어도 빈 값은 빈 글자", () => {
  for (const text of ["", "  ", null, undefined]) {
    assert.equal(footer(text, 2), "");
  }
});

test("badge: 빈 label이면 빈 글자", () => {
  assert.equal(badge("", 3), "");
  assert.equal(badge("  ", 3), "");
  assert.equal(badge(null, 3), "");
  assert.equal(badge(undefined, 3), "");
});

test("badge: count 없음이면 label만", () => {
  assert.equal(badge("알림"), "알림");
  assert.equal(badge(" 알림 ", null), "알림");
});

test("badge: 음수·소수·숫자 아님이면 label만", () => {
  assert.equal(badge("알림", -1), "알림");
  assert.equal(badge("알림", 1.5), "알림");
  assert.equal(badge("알림", NaN), "알림");
  assert.equal(badge("알림", Infinity), "알림");
  assert.equal(badge("알림", "5"), "알림");
});

test("badge: 0은 표시", () => {
  assert.equal(badge("알림", 0), "알림 (0)");
});

test("badge: 전체 수를 천 단위 쉼표와 함께 표시", () => {
  for (const [count, shown] of [
    [99, "99"],
    [100, "100"],
    [999, "999"],
    [1000, "1,000"],
    [1234, "1,234"],
    [1234567, "1,234,567"],
    [1e21, "1,000,000,000,000,000,000,000"],
    [-0, "0"],
  ]) {
    assert.equal(badge("알림", count), `알림 (${shown})`);
  }
});

test("badge: 1000 이상이어도 0 이상 정수가 아니면 label만", () => {
  for (const count of [-1234, 1234.5, "1234", 1234n]) {
    assert.equal(badge("알림", count), "알림");
  }
});

test("badge: label 앞뒤 공백을 지움", () => {
  assert.equal(badge("  알림  ", 5), "알림 (5)");
});

test("progressBar: 숫자 아님·NaN·Infinity는 빈 글자", () => {
  assert.equal(progressBar("50"), "");
  assert.equal(progressBar(null), "");
  assert.equal(progressBar(undefined), "");
  assert.equal(progressBar(NaN), "");
  assert.equal(progressBar(Infinity), "");
  assert.equal(progressBar(-Infinity), "");
});

test("progressBar: 음수·100 초과는 잘라서 계산", () => {
  assert.equal(progressBar(-5), "░░░░░░░░░░ 0%");
  assert.equal(progressBar(150), "██████████ 100%");
});

test("progressBar: 0과 100", () => {
  assert.equal(progressBar(0), "░░░░░░░░░░ 0%");
  assert.equal(progressBar(100), "██████████ 100%");
  assert.equal(progressBar(100, 4), "████ 100%");
});

test("progressBar: 반올림 경계", () => {
  assert.equal(progressBar(14.9), "█░░░░░░░░░ 15%");
  assert.equal(progressBar(15), "██░░░░░░░░ 15%");
  assert.equal(progressBar(42), "████░░░░░░ 42%");
  assert.equal(progressBar(42.4), "████░░░░░░ 42%");
  assert.equal(progressBar(42.5), "████░░░░░░ 43%");
  assert.equal(progressBar(50, 5), "███░░ 50%");
});

test("progressBar: 100 미만이면 100%나 꽉 찬 막대로 보이지 않음", () => {
  for (const [pct, width, shown] of [
    [94.9, 10, "█████████░ 95%"],
    [95, 10, "█████████░ 95%"],
    [99, 10, "█████████░ 99%"],
    [99.5, 10, "█████████░ 99%"],
    [99.6, 10, "█████████░ 99%"],
    [99.999999, 10, "█████████░ 99%"],
    [99.6, 4, "███░ 99%"],
    [99.6, 1, "░ 99%"],
    [100, 1, "█ 100%"],
  ]) {
    assert.equal(progressBar(pct, width), shown);
  }
});

test("progressBar: 0보다 큰데 0%로 보이는 것은 그대로", () => {
  assert.equal(progressBar(0.4), "░░░░░░░░░░ 0%");
  assert.equal(progressBar(0.5), "░░░░░░░░░░ 1%");
});

test("progressBar: width 이상값은 10", () => {
  const ten = "█████░░░░░ 50%";
  assert.equal(progressBar(50), ten);
  assert.equal(progressBar(50, 0), ten);
  assert.equal(progressBar(50, -3), ten);
  assert.equal(progressBar(50, 2.5), ten);
  assert.equal(progressBar(50, "4"), ten);
  assert.equal(progressBar(50, NaN), ten);
  assert.equal(progressBar(50, 1), "░ 50%");
});
