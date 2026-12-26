import { test } from "node:test";
import assert from "node:assert/strict";
import { orderSize, orders } from "../src/trade/size.mjs";

test("모의 주문 수량", () => {
  assert.equal(orderSize({ cash: 1000, price: 30, pct: 10 }), 3);
  assert.equal(orderSize({ cash: 1000, price: 0, pct: 10 }), 0);
  assert.deepEqual(orders(1000, [{ code: "A", price: 30, pct: 10 }, { code: "B", price: 5000, pct: 10 }]), [{ code: "A", count: 3 }]);
});

test("비율이 30%를 넘으면 30%까지만 산다", () => {
  assert.equal(orderSize({ cash: 1000, price: 10, pct: 50 }), 30);
});

test("비율이 30% 이하면 수량이 그대로다", () => {
  assert.deepEqual(orders(1000, [{ code: "A", price: 30, pct: 10 }]), [{ code: "A", count: 3 }]);
});

test("비율이 숫자가 아니면 0주이고 주문하지 않는다", () => {
  assert.equal(orderSize({ cash: 1000, price: 10, pct: "50" }), 0);
  assert.deepEqual(orders(1000, [{ code: "A", price: 10, pct: "50" }]), []);
});

test("수량은 반올림한다", () => {
  assert.equal(orderSize({ cash: 1000, price: 30, pct: 5 }), 2); // 1.67주
  assert.deepEqual(orders(1000, [{ code: "A", price: 30, pct: 5 }]), [{ code: "A", count: 2 }]);
});

test("반올림해도 30%를 넘게 사지 않는다", () => {
  assert.equal(orderSize({ cash: 1000, price: 80, pct: 30 }), 3); // 3.75주. 4주면 320원이라 300원을 넘는다
});

test("같은 종목은 합쳐서 30%까지, 뒤 주문부터 줄인다", () => {
  const list = [
    { code: "A", price: 10, pct: 20 },
    { code: "B", price: 10, pct: 20 },
    { code: "A", price: 10, pct: 20 },
    { code: "A", price: 10, pct: 5 },
  ];
  assert.deepEqual(orders(1000, list), [{ code: "A", count: 20 }, { code: "B", count: 20 }, { code: "A", count: 10 }]);
});
