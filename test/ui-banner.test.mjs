import { test } from "node:test";
import assert from "node:assert/strict";
import { banner, footer, badge } from "../src/ui/banner.mjs";

test("badge: 빈 label이면 빈 글자", () => {
  assert.equal(badge("", 3), "");
  assert.equal(badge("  ", 3), "");
  assert.equal(badge(null, 3), "");
});

test("badge: count 없음이면 label만", () => {
  assert.equal(badge("알림"), "알림");
  assert.equal(badge(" 알림 ", null), "알림");
});

test("badge: 음수·소수·숫자 아님이면 label만", () => {
  assert.equal(badge("알림", -1), "알림");
  assert.equal(badge("알림", 1.5), "알림");
  assert.equal(badge("알림", NaN), "알림");
  assert.equal(badge("알림", "5"), "알림");
});

test("badge: 0은 표시", () => {
  assert.equal(badge("알림", 0), "알림 (0)");
});

test("badge: 99는 그대로, 100은 99+", () => {
  assert.equal(badge("알림", 99), "알림 (99)");
  assert.equal(badge("알림", 100), "알림 (99+)");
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

test("banner: 제목이 비면 부제가 있어도 빈 글자", () => {
  assert.equal(banner("", "오늘"), "");
  assert.equal(banner(null, "오늘"), "");
  assert.equal(banner(undefined), "");
});

test("footer: null·undefined면 빈 글자", () => {
  assert.equal(footer(null), "");
  assert.equal(footer(undefined), "");
});

test("banner: 제목·부제 순서를 바꾸면 결과도 바뀜", () => {
  assert.equal(banner("시장", "오늘"), "[시장] 오늘");
  assert.equal(banner("오늘", "시장"), "[오늘] 시장");
});

test("ui: 같은 입력을 되풀이해도 같은 결과", () => {
  for (let i = 0; i < 3; i++) {
    assert.equal(badge("알림", 100), "알림 (99+)");
    assert.equal(banner("시장", "오늘"), "[시장] 오늘");
    assert.equal(footer("끝"), "— 끝 —");
  }
});

test("banner: 부제가 공백뿐이면 제목만", () => {
  assert.equal(banner("시장", "   "), "[시장]");
  assert.equal(banner("시장", null), "[시장]");
});
