import { test } from "node:test";
import assert from "node:assert/strict";
import { banner } from "../src/ui/banner.mjs";

test("banner: 제목을 대괄호로 감쌈", () => {
  assert.equal(banner("시장"), "[시장]");
  assert.equal(banner("  "), "");
});

test("banner: 부제가 있으면 '[제목] 부제'", () => {
  assert.equal(banner("시장", "오늘"), "[시장] 오늘");
});
