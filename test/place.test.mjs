import test from "node:test";
import assert from "node:assert/strict";
import { placeOrders } from "../src/trade/place.mjs";
test("실패한 주문은 failed에 담는다", async () => {
  const client = { post: async (_p, o) => { if (o.code === "B") throw new Error("시간 초과"); return { id: o.code }; } };
  assert.deepEqual(await placeOrders(client, [{ code: "A", count: 1 }, { code: "B", count: 2 }]), { sent: [{ id: "A" }], failed: [{ code: "B", count: 2, why: "시간 초과" }] });
});
/** 앞에서부터 fails번 시간 초과로 실패하는 연결. calls에 보낸 주문을 적는다. */
function slowClient(fails) {
  const calls = [];
  const post = async (_p, o) => {
    calls.push(o);
    if (calls.length <= fails) throw new Error("시간 초과");
    return { id: o.code };
  };
  return { calls, post };
}
test("시간 초과된 주문은 한 번 더 보내고, 되면 sent에 담는다", async () => {
  const client = slowClient(1);
  assert.deepEqual(await placeOrders(client, [{ code: "B", count: 2 }]), { sent: [{ id: "B" }], failed: [] });
  assert.deepEqual(client.calls, [{ code: "B", count: 2 }, { code: "B", count: 2 }]);
});
test("두 번 다 시간 초과면 더 보내지 않고 failed에 담는다", async () => {
  const client = slowClient(2);
  assert.deepEqual(await placeOrders(client, [{ code: "B", count: 2 }]), { sent: [], failed: [{ code: "B", count: 2, why: "시간 초과" }] });
  assert.equal(client.calls.length, 2);
});
