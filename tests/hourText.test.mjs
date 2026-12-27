import assert from "node:assert/strict";
import { test } from "node:test";
import { hourText } from "../scripts/hourText.mjs";
test("분을 시간과 분으로 적는다", () => {
  assert.equal(hourText(125), "2시간 5분");
  assert.equal(hourText(60), "1시간");
  assert.equal(hourText(45), "45분");
});
