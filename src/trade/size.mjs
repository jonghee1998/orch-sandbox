// 시험장: 모의 주문 수량(진짜 주문은 없음).

/** 가진 돈 cash의 pct%로 price짜리를 몇 주 살지. 살 수 없으면 0. */
export function orderSize({ cash, price, pct }) {
  if (![cash, price, pct].every((v) => typeof v === "number" && Number.isFinite(v)) || price <= 0 || cash <= 0 || pct <= 0) return 0;
  return Math.floor((cash * pct) / 100 / price);
}

/** 여러 주문을 만든다. 수량이 0인 것은 뺀다. */
export const orders = (cash, list) => list.map((x) => ({ code: x.code, count: orderSize({ cash, price: x.price, pct: x.pct }) })).filter((o) => o.count > 0);
