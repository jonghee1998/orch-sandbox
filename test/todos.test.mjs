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
test("끝내면 끝낸 날이 남고, 또 끝내도 처음 날이 남는다", () => {
  const once = finish(load('{"id":1,"title":"화면","done":false}').rows, 1, "2026-12-25");
  assert.equal(save(once), '{"id":1,"title":"화면","done":true,"doneOn":"2026-12-25"}\n');
  assert.deepEqual(finish(load(save(once)).rows, 1, "2026-12-26"), once);
});
test("끝낸 날이 없는 옛 줄은 그대로 읽히고 끝낸 날은 null", () => {
  assert.deepEqual(load('{"id":2,"title":"검사","done":true}'), { rows: [{ id: 2, title: "검사", done: true, doneOn: null }], broken: 0 });
});
