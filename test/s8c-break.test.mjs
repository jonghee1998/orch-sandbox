// 경로 시험 S8c: 최종 PR CI 실패(사람이 넣음)
import test from "node:test";
import assert from "node:assert/strict";
test("S8c 일부러 실패", () => { assert.equal(2, 3); });
