import test from "node:test";
import assert from "node:assert/strict";
import { placeOrders } from "../src/trade/place.mjs";
test("실패한 주문은 failed에 담는다", async () => {
  const client = { post: async (_p, o) => { if (o.code === "B") throw new Error("시간 초과"); return { id: o.code }; } };
  assert.deepEqual(await placeOrders(client, [{ code: "A", count: 1 }, { code: "B", count: 2 }]), { sent: [{ id: "A" }], failed: [{ code: "B", count: 2, why: "시간 초과" }] });
});
