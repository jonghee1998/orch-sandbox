import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { quotaLine } from "../scripts/quota-line.mjs";

const NOW = Date.parse("2026-12-15T12:00:00Z"), CLI = new URL("../scripts/quota-line.mjs", import.meta.url).pathname;
test("정확히 60분 전까지 최근으로 센다", () => {
  assert.equal(quotaLine(JSON.stringify({ asks: [NOW, NOW - 3600000, NOW - 3600001], month: "2026-12", bytes: 500 }), NOW), "최근 60분 2번 · 이번 달 500바이트");
});
test("지난달 기록이면 받은 양은 0", () => {
  assert.equal(quotaLine(JSON.stringify({ asks: [], month: "2026-11", bytes: 500 }), NOW), "최근 60분 0번 · 이번 달 0바이트");
});
test("지난해 같은 달 기록이면 받은 양은 0", () => {
  assert.equal(quotaLine(JSON.stringify({ asks: [], month: "2025-12", bytes: 500 }), NOW), "최근 60분 0번 · 이번 달 0바이트");
});
test("한국 2월 1일 0시 30분에 2027-02 기록 10바이트는 이번 달 10바이트, 2027-01 기록은 0", () => {
  const n = Date.UTC(2027, 0, 31, 15, 30);
  assert.equal(quotaLine(JSON.stringify({ asks: [], month: "2027-02", bytes: 10 }), n), "최근 60분 0번 · 이번 달 10바이트");
  assert.equal(quotaLine(JSON.stringify({ asks: [], month: "2027-01", bytes: 700 }), n), "최근 60분 0번 · 이번 달 0바이트");
});
test("파일이 없으면 기록 없음, 깨졌으면 종료 코드 1", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-")), bad = path.join(dir, "bad.json");
  assert.equal(execFileSync(process.execPath, [CLI, path.join(dir, "none.json")], { encoding: "utf8" }).trim(), "기록 없음");
  writeFileSync(bad, '{"asks":[');
  const r = spawnSync(process.execPath, [CLI, bad], { encoding: "utf8" });
  assert.deepEqual([r.stdout.trim(), r.status], ["기록을 읽을 수 없음", 1]);
});
