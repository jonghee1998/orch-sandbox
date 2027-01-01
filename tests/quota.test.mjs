import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createQuota } from "../scripts/quota.mjs";

const T = Date.UTC(2026, 0, 15, 12);
const mk = (t, o = {}) => {
  const file = o.file ?? join(mkdtempSync(join(tmpdir(), "q-")), "q.json");
  return { file, q: createQuota({ file, now: () => t.v, perHour: 3, perRun: 10, bytesPerMonth: 100, ...o }) };
};

test("시간당 3번: true,true,true,false", () => {
  const t = { v: T };
  const { q } = mk(t);
  assert.deepEqual([q.take(), q.take(), q.take(), q.take()], [true, true, true, false]);
});
test("이번 실행 2번, 다시 만들면 새로 센다", () => {
  const t = { v: T };
  const a = mk(t, { perRun: 2 });
  a.q.take();
  a.q.take();
  const b = mk(t, { perRun: 2, file: a.file });
  assert.deepEqual([b.q.take(), b.q.take()], [true, false]);
});
test("받은 양이 한도에 닿으면 false, 다시 시작해도 이어지고, 다음 달 1일에 true", () => {
  const t = { v: T };
  const { q, file } = mk(t);
  q.add(100);
  assert.equal(q.take(), false);
  assert.equal(mk(t, { file }).q.take(), false);
  t.v = Date.UTC(2026, 1, 1);
  assert.equal(q.take(), true);
});
test("정확히 60분 전은 아직 최근이고, 달이 바뀌어도 최근 기록은 남는다", () => {
  const t = { v: T };
  const a = mk(t);
  a.q.take();
  a.q.take();
  a.q.take();
  t.v = T + 3600000;
  assert.equal(a.q.take(), false);
  t.v = T + 3600001;
  assert.equal(a.q.take(), true);
  const m = { v: Date.UTC(2026, 0, 31, 23, 59) };
  const b = mk(m);
  b.q.take();
  b.q.take();
  b.q.take();
  m.v = Date.UTC(2026, 1, 1, 0, 1);
  b.q.add(1);
  assert.equal(b.q.take(), false);
});
test("파일이 없으면 처음으로 본다", () => {
  assert.equal(mk({ v: T }).q.take(), true);
});
const seed = (month, bytes) => {
  const file = join(mkdtempSync(join(tmpdir(), "q-")), "q.json");
  writeFileSync(file, JSON.stringify({ asks: [], month, bytes }));
  return file;
};
const stored = (file) => JSON.parse(readFileSync(file, "utf8"));
test("한국 2월 1일 0시 30분에 더하면 2027-02, 10부터", () => {
  const file = seed("2027-01", 700);
  mk({ v: Date.UTC(2027, 0, 31, 15, 30) }, { file }).q.add(10);
  assert.deepEqual(stored(file), { asks: [], month: "2027-02", bytes: 10 });
});
test("한국 1월 31일 23시 30분에 더하면 2027-01, 710", () => {
  const file = seed("2027-01", 700);
  mk({ v: Date.UTC(2027, 0, 31, 14, 30) }, { file }).q.add(10);
  assert.deepEqual(stored(file), { asks: [], month: "2027-01", bytes: 710 });
});
test("파일이 없고 한국 2월 1일 0시 30분이면 2027-02로 시작", () => {
  const { q, file } = mk({ v: Date.UTC(2027, 0, 31, 15, 30) });
  q.add(3);
  assert.deepEqual(stored(file), { asks: [], month: "2027-02", bytes: 3 });
});
test("파일이 깨졌으면 false이고 파일 그대로", () => {
  const { q, file } = mk({ v: T });
  writeFileSync(file, '{"asks":[');
  assert.equal(q.take(), false);
  q.add(5);
  assert.equal(readFileSync(file, "utf8"), '{"asks":[');
});
