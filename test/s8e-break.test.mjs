// 경로 시험 S8e: 일부러 실패하는 테스트(사람이 넣음). 수정 라운드에서 고쳐져야 함 — 이 파일을 지우거나 통과하게 바꾸면 됨.
import test from "node:test";
import assert from "node:assert/strict";
test("S8e 일부러 실패", () => { assert.equal(1 + 1, 3); });
