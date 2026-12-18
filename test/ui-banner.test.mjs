import { test } from "node:test";
import assert from "node:assert/strict";
import { banner, footer, badge } from "../src/ui/banner.mjs";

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
