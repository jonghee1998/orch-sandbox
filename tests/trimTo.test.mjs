import assert from "node:assert/strict";
import { test } from "node:test";
import { trimTo } from "../scripts/trimTo.mjs";
test("긴 글만 말줄임표로 줄인다", () => {
  assert.equal(trimTo("가나다라마", 3), "가나…");
  assert.equal(trimTo("가나다", 3), "가나다");
  assert.equal(trimTo(null, 3), "");
});
