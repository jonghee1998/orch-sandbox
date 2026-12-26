// 증권사에 진짜 주문을 보낸다. client는 증권사 연결(post가 주문을 넣음).

/** 주문을 차례로 보낸다. 실패한 주문은 failed에 담아 돌려준다. */
export async function placeOrders(client, orders) {
  const sent = [], failed = [];
  for (const o of orders) {
    try { sent.push(await client.post("/orders", { code: o.code, count: o.count })); }
    catch (e) { failed.push({ ...o, why: String(e.message) }); }
  }
  return { sent, failed };
}
