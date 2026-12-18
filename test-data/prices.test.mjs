// 시험장 '데이터 테스트': 퀀트의 전체 파이썬 테스트(CI에서 약 4~7분)를 흉내 낸다.
// 실제 검사는 짧고, 퀀트와 비슷한 시간을 재려고 DATA_TEST_SECONDS(기본 240초)만큼 기다린 뒤 검사한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { average } from "../src/data/prices.mjs";

const wait = Number(process.env.DATA_TEST_SECONDS ?? 240);

test(`데이터 테스트(퀀트 흉내, ${wait}초)`, { timeout: (wait + 60) * 1000 }, async () => {
  await new Promise((r) => setTimeout(r, wait * 1000));
  assert.equal(average([1, 2, 3]), 2);
  assert.equal(average([1, "x", 3]), 2);
  assert.equal(average([]), null);
});

