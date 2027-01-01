import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createQuota } from "../scripts/quota.mjs";

const CUT = "{" + '"asks":[';

const mk = (over = {}) => {
  const file = join(mkdtempSync(join(tmpdir(), "quota-")), "q.json");
  let t = Date.UTC(2030, 0, 10, 12);
  const opts = { file, now: () => t, perHour: 3, perRun: 10, bytesPerMonth: 1000, ...over };
  return { file, opts, set: (v) => (t = v), get: () => t };
};

test("한 시간에 perHour번까지만 true", () => {
  const { opts } = mk();
  const q = createQuota(opts);
  assert.deepEqual([q.take(), q.take(), q.take(), q.take()], [true, true, true, false]);
});

test("정확히 60분 전은 최근이고 60분이 넘으면 빠진다", () => {
  const { opts, set, get } = mk({ perHour: 1 });
  const q = createQuota(opts);
  const t0 = get();
  assert.equal(q.take(), true);
  set(t0 + 3600000);
  assert.equal(q.take(), false);
  set(t0 + 3600001);
  assert.equal(q.take(), true);
});

test("다시 시작해도 횟수가 이어지고 perRun은 새로 센다", () => {
  const { opts } = mk({ perHour: 3, perRun: 2 });
  const a = createQuota(opts);
  assert.deepEqual([a.take(), a.take()], [true, true]);
  const b = createQuota(opts);
  assert.deepEqual([b.take(), b.take()], [true, false]);
});

test("받은 양이 한도에 닿으면 false, 다음 달 1일에 true", () => {
  const { opts, set } = mk({ bytesPerMonth: 100, perHour: 99, perRun: 99 });
  const q = createQuota(opts);
  q.add(100);
  assert.equal(q.take(), false);
  assert.equal(createQuota(opts).take(), false);
  set(Date.UTC(2030, 1, 1));
  assert.equal(q.take(), true);
});

test("기록 파일이 없으면 처음으로 본다", () => {
  const { opts } = mk();
  assert.equal(createQuota(opts).take(), true);
});

test("기록 파일이 깨져 있으면 false이고 파일은 그대로", () => {
  const { file, opts } = mk();
  writeFileSync(file, CUT);
  const q = createQuota(opts);
  assert.equal(q.take(), false);
  q.add(5);
  assert.equal(readFileSync(file, "utf8"), CUT);
});
