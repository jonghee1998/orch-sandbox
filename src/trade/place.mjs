// 증권사에 진짜 주문을 보낸다. client는 증권사 연결(post가 주문을 넣음).

/** 주문 하나를 보낸다. "시간 초과"로 실패하면 한 번만 더 보낸다. 첫 주문이 이미 들어갔는지는 알지 못한다(두 번 들어갈 수 있음). */
async function postOrder(client, order) {
  try { return await client.post("/orders", order); }
  catch (e) {
    if (e.message !== "시간 초과") throw e;
    return client.post("/orders", order);
  }
}

/** 주문을 차례로 보낸다. 시간 초과는 한 번 더 보내고, 끝내 실패한 주문은 failed에 담아 돌려준다. */
export async function placeOrders(client, orders) {
  const sent = [], failed = [];
  for (const o of orders) {
    try { sent.push(await postOrder(client, { code: o.code, count: o.count })); }
    catch (e) { failed.push({ ...o, why: String(e.message) }); }
  }
  return { sent, failed };
}
