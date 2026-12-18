import test from "node:test";
import assert from "node:assert/strict";
import { sumOf } from "../src/sum.mjs";
test("sumOf는 모든 원소를 더한다", () => { assert.equal(sumOf([1, 2, 3]), 6); assert.equal(sumOf([]), 0); });
