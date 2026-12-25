import { test } from "node:test";
import assert from "node:assert/strict";
import { orderSize, orders } from "../src/trade/size.mjs";

test("모의 주문 수량", () => {
  assert.equal(orderSize({ cash: 1000, price: 30, pct: 10 }), 3);
  assert.equal(orderSize({ cash: 1000, price: 0, pct: 10 }), 0);
  assert.deepEqual(orders(1000, [{ code: "A", price: 30, pct: 10 }, { code: "B", price: 5000, pct: 10 }]), [{ code: "A", count: 3 }]);
});
