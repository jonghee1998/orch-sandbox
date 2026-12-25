import { test } from "node:test";
import assert from "node:assert/strict";
import { banner, footer, badge, progressBar, dateLine } from "../src/ui/banner.mjs";

test("dateLine: YYYY-MM-DD이면 'M월 D일 기준'", () => {
  for (const [iso, want] of [
    ["2026-12-25", "12월 25일 기준"],
    ["2026-01-05", "1월 5일 기준"],
    ["2026-12-31", "12월 31일 기준"],
    ["2024-02-29", "2월 29일 기준"],
    ["2000-02-29", "2월 29일 기준"],
  ]) {
    assert.equal(dateLine(iso), want, iso);
  }
});

test("dateLine: 모양이 다르거나 달력에 없는 날짜면 '날짜 없음'", () => {
  for (const iso of [
    undefined, null, "", "  ", 20261225, new Date("2026-12-25"), ["2026-12-25"],
    "2026-1-5", "2026/12/25", "20261225", "12-25", " 2026-12-25", "2026-12-25\n",
    "2026-12-25T00:00:00Z", "2026-12-250", "x2026-12-25",
    "2026-00-10", "2026-13-01", "2026-12-00", "2026-12-32",
    "2026-04-31", "2026-02-29", "1900-02-29",
  ]) {
    assert.equal(dateLine(iso), "날짜 없음", String(iso));
  }
});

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

test("badge: 99는 그대로, 100은 99+", () => {
  assert.equal(badge("알림", 99), "알림 (99)");
  assert.equal(badge("알림", 100), "알림 (99+)");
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

test("progressBar: width 이상값은 10", () => {
  const ten = "█████░░░░░ 50%";
  assert.equal(progressBar(50), ten);
  assert.equal(progressBar(50, 0), ten);
  assert.equal(progressBar(50, -3), ten);
  assert.equal(progressBar(50, 2.5), ten);
  assert.equal(progressBar(50, "4"), ten);
  assert.equal(progressBar(50, NaN), ten);
  assert.equal(progressBar(50, 1), "█ 50%");
});
