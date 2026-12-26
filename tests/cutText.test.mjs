import assert from "node:assert/strict";
import { test } from "node:test";
import { cutText } from "../scripts/cutText.mjs";
test("긴 글만 말줄임표로 줄인다", () => {
  assert.equal(cutText("가나다라마", 3), "가나…");
  assert.equal(cutText("가나다", 3), "가나다");
  assert.equal(cutText(null, 3), "");
});
