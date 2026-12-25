// 시험장: 모의 주문 수량(진짜 주문은 없음).

/** 한 종목에 쓸 수 있는 가장 큰 비율(가진 돈의 %). */
const MAX_PCT = 30; // (시험) 충돌 내기

/** 가진 돈 cash의 pct%(많아야 30%)로 price짜리를 몇 주 살지(반올림, 30%를 넘기면 그 안에 드는 만큼만). 살 수 없으면 0. */
export function orderSize({ cash, price, pct }) {
  if (![cash, price, pct].every((v) => typeof v === "number" && Number.isFinite(v)) || price <= 0 || cash <= 0 || pct <= 0) return 0;
  // 1e-9: 소수 가격의 셈 오차로 딱 맞는 한 주가 빠지지 않게 한다.
  const most = Math.floor((cash * MAX_PCT) / 100 / price + 1e-9);
  return Math.min(Math.round((cash * pct) / 100 / price), most);
}

/** 여러 주문을 만든다. 같은 종목은 합쳐서 30%까지만 사고, 넘는 만큼 뒤 주문부터 줄인다. 수량이 0인 것은 뺀다. */
export function orders(cash, list) {
  const spent = new Map(); // 종목 → 앞 주문들이 쓴 돈
  const result = [];
  for (const { code, price, pct } of list) {
    const want = orderSize({ cash, price, pct });
    if (want === 0) continue;
    const used = spent.get(code) ?? 0;
    // 1e-9: 소수 가격의 셈 오차로 딱 맞는 한 주가 빠지지 않게 한다.
    const room = Math.floor(((cash * MAX_PCT) / 100 - used) / price + 1e-9);
    const count = Math.min(want, room);
    if (count <= 0) continue;
    spent.set(code, used + count * price);
    result.push({ code, count });
  }
  return result;
}
