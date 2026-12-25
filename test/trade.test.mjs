import { test } from "node:test";
import assert from "node:assert/strict";
import { orderSize, orders } from "../src/trade/size.mjs";

test("모의 주문 수량", () => {
  assert.equal(orderSize({ cash: 1000, price: 30, pct: 10 }), 3);
  assert.equal(orderSize({ cash: 1000, price: 0, pct: 10 }), 0);
  assert.deepEqual(orders(1000, [{ code: "A", price: 30, pct: 10 }, { code: "B", price: 5000, pct: 10 }]), [{ code: "A", count: 3 }]);
});

test("비율이 25%를 넘으면 25%까지만 산다", () => {
  assert.equal(orderSize({ cash: 1000, price: 10, pct: 50 }), 25);
});

test("비율이 25% 이하면 수량이 그대로다", () => {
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

test("반올림해도 25%를 넘게 사지 않는다", () => {
  assert.equal(orderSize({ cash: 1000, price: 90, pct: 25 }), 2); // 2.78주. 3주면 270원이라 250원을 넘는다
});

test("한 주 값이 25%를 넘으면 0주이고 주문 목록에서 빠진다", () => {
  assert.equal(orderSize({ cash: 1000, price: 280, pct: 30 }), 0);
  assert.deepEqual(orders(1000, [{ code: "A", price: 280, pct: 30 }]), []);
});

test("같은 종목은 합쳐서 25%까지, 뒤 주문부터 줄인다", () => {
  const list = [
    { code: "A", price: 10, pct: 20 },
    { code: "B", price: 10, pct: 20 },
    { code: "A", price: 10, pct: 20 },
    { code: "A", price: 10, pct: 5 },
  ];
  assert.deepEqual(orders(1000, list), [{ code: "A", count: 20 }, { code: "B", count: 20 }, { code: "A", count: 5 }]);
});
