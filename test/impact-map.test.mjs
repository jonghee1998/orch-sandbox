// 카나리 기록(canary/*.md)만 바꾸는 엔진 카나리 스텝이 4분짜리 데이터 테스트를 돌지 않게 (허브 속도 분석 2026-12-18: 카나리 14분 중 약 8분).
// canary/**가 lightTestPaths에서 빠지거나 dataPaths로 가면 이 테스트가 실패한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const map = JSON.parse(fs.readFileSync(new URL("../docs/impact-map.json", import.meta.url), "utf8"));

test("카나리 기록은 가벼운 검사", () => {
  assert.ok(map.lightTestPaths.includes("canary/**"), "lightTestPaths에 canary/** 없음");
  assert.ok(!(map.dataPaths ?? []).some((g) => g.startsWith("canary")), "canary가 dataPaths에 있음");
});

test("데이터 경로는 가벼운 검사에 안 들어감", () => {
  for (const d of map.dataPaths ?? []) assert.ok(!map.lightTestPaths.includes(d), `${d}가 lightTestPaths에도 있음`);
});
