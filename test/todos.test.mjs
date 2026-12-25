import { test } from "node:test";
import assert from "node:assert/strict";
import { finish, load, save } from "../src/data/todos.mjs";

const TEXT = '{"id":1,"title":"화면","done":false}\n{"id":2,"title":"검사","done":true}\n';
test("저장한 그대로 읽힌다", () => {
  const { rows, broken } = load(TEXT);
  assert.equal(broken, 0);
  assert.equal(save(rows), TEXT);
});
test("못 읽는 줄은 세고, 끝냄은 그 번호만", () => {
  assert.equal(load("깨진 줄\n" + TEXT).broken, 1);
  assert.deepEqual(finish(load(TEXT).rows, 1).map((r) => r.done), [true, true]);
});
