// 경로 시험 S9a: 최종 PR CI 일부러 실패(사람이 넣음)
import test from "node:test";
import assert from "node:assert/strict";
test("S9a 일부러 실패", () => { assert.equal(2, 3); });
