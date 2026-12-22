import test from "node:test";
import assert from "node:assert/strict";
import { makeCalendar } from "../src/bizdays.mjs";

// 2024-03-01 금, 03-02 토, 03-03 일, 03-04 월, 03-05 화, 03-08 금
const cal = makeCalendar();

test("makeCalendar가 여섯 함수를 돌려준다", () => {
  assert.equal(typeof makeCalendar, "function");
  for (const k of ["isBusinessDay", "addBusinessDays", "businessDaysBetween", "nextBusinessDay", "prevBusinessDay", "monthEnd"]) {
    assert.equal(typeof cal[k], "function", k);
  }
});

test("형식이 틀린 날짜는 TypeError", () => {
  for (const bad of [undefined, null, "", "   ", "2024-3-1", "2024/03/01", "20240301", "2024-03-01 ", 20240301, new Date()]) {
    assert.throws(() => cal.isBusinessDay(bad), TypeError, String(bad));
  }
  assert.throws(() => cal.isBusinessDay(), TypeError);
  assert.throws(() => cal.addBusinessDays("x", 1), TypeError);
  assert.throws(() => cal.businessDaysBetween("2024-03-01", "bad"), TypeError);
  assert.throws(() => cal.nextBusinessDay("bad"), TypeError);
  assert.throws(() => cal.prevBusinessDay("bad"), TypeError);
  assert.throws(() => cal.monthEnd("bad"), TypeError);
});

test("없는 날짜는 TypeError", () => {
  for (const bad of ["2024-02-30", "2023-02-29", "2100-02-29", "2024-13-01", "2024-00-10", "2024-04-31", "2024-01-00"]) {
    assert.throws(() => cal.isBusinessDay(bad), TypeError, bad);
  }
});

test("holidays 형식 오류는 makeCalendar에서 TypeError", () => {
  assert.throws(() => makeCalendar({ holidays: ["2024-3-1"] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: ["2024-02-30"] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: "2024-03-01" }), TypeError);
  assert.throws(() => makeCalendar({ holidays: [null] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: [7] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: [1.5] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: "06" }), TypeError);
});

test("weekend가 7개 모두면 RangeError", () => {
  assert.throws(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5, 6] }), RangeError);
  assert.throws(() => makeCalendar({ weekend: [6, 5, 4, 3, 2, 1, 0, 0] }), RangeError);
  assert.doesNotThrow(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5] }));
});

test("연도가 범위 밖이면 RangeError", () => {
  assert.throws(() => cal.isBusinessDay("1899-12-31"), RangeError);
  assert.throws(() => cal.isBusinessDay("2201-01-01"), RangeError);
  assert.throws(() => makeCalendar({ holidays: ["1899-01-01"] }), RangeError);
});

test("연도 양끝은 허용", () => {
  assert.equal(cal.isBusinessDay("1900-01-01"), true); // 월
  assert.equal(cal.isBusinessDay("2200-12-31"), true); // 수
});

test("정수가 아닌 n은 TypeError", () => {
  for (const n of [1.5, NaN, Infinity, "1", null, undefined, {}]) {
    assert.throws(() => cal.addBusinessDays("2024-03-01", n), TypeError, String(n));
  }
});

test("계산 결과가 연도 범위를 벗어나면 RangeError", () => {
  assert.equal(cal.addBusinessDays("2200-12-30", 1), "2200-12-31");
  assert.throws(() => cal.addBusinessDays("2200-12-30", 2), RangeError);
  assert.throws(() => cal.addBusinessDays("1900-01-01", -1), RangeError);
  assert.throws(() => cal.addBusinessDays("2024-03-01", 10 ** 9), RangeError);
  assert.throws(() => cal.nextBusinessDay("2200-12-31"), RangeError);
  assert.throws(() => cal.prevBusinessDay("1900-01-01"), RangeError);
});

test("isBusinessDay는 주말·휴일을 거른다", () => {
  const c = makeCalendar({ holidays: ["2024-03-04"] });
  assert.equal(c.isBusinessDay("2024-03-01"), true);
  assert.equal(c.isBusinessDay("2024-03-02"), false);
  assert.equal(c.isBusinessDay("2024-03-03"), false);
  assert.equal(c.isBusinessDay("2024-03-04"), false);
  assert.equal(c.isBusinessDay("2024-03-05"), true);
});

test("weekend 빈 목록이면 주말도 영업일", () => {
  const c = makeCalendar({ weekend: [] });
  assert.equal(c.isBusinessDay("2024-03-02"), true);
  const fri = makeCalendar({ weekend: [5, 6] });
  assert.equal(fri.isBusinessDay("2024-03-01"), false);
  assert.equal(fri.isBusinessDay("2024-03-03"), true);
});

test("addBusinessDays 양수·음수·0", () => {
  assert.equal(cal.addBusinessDays("2024-03-01", 1), "2024-03-04");
  assert.equal(cal.addBusinessDays("2024-03-01", 5), "2024-03-08");
  assert.equal(cal.addBusinessDays("2024-03-02", 1), "2024-03-04");
  assert.equal(cal.addBusinessDays("2024-03-04", -1), "2024-03-01");
  assert.equal(cal.addBusinessDays("2024-03-03", -1), "2024-03-01");
  assert.equal(cal.addBusinessDays("2024-03-08", -5), "2024-03-01");
  // 0: 영업일이면 그대로, 아니면 다음 영업일
  assert.equal(cal.addBusinessDays("2024-03-01", 0), "2024-03-01");
  assert.equal(cal.addBusinessDays("2024-03-02", 0), "2024-03-04");
  const h = makeCalendar({ holidays: ["2024-03-04", "2024-03-05"] });
  assert.equal(h.addBusinessDays("2024-03-04", 0), "2024-03-06");
  assert.equal(h.addBusinessDays("2024-03-01", 1), "2024-03-06");
  assert.equal(h.addBusinessDays("2024-03-06", -1), "2024-03-01");
});

test("addBusinessDays 연말·윤년 넘기기", () => {
  assert.equal(cal.addBusinessDays("2024-12-31", 1), "2025-01-01");
  assert.equal(cal.addBusinessDays("2023-12-29", 1), "2024-01-01");
  assert.equal(cal.addBusinessDays("2025-01-01", -1), "2024-12-31");
  // 2024는 윤년
  assert.equal(cal.addBusinessDays("2024-02-28", 1), "2024-02-29");
  assert.equal(cal.addBusinessDays("2024-02-29", 1), "2024-03-01");
  assert.equal(cal.addBusinessDays("2024-03-01", -1), "2024-02-29");
  // 2100은 평년: 2월 29일 없음 (2100-02-26 금, 02-28 일)
  assert.equal(cal.addBusinessDays("2100-02-26", 1), "2100-03-01");
  const all = makeCalendar({ weekend: [] });
  assert.equal(all.addBusinessDays("2100-02-27", 1), "2100-02-28");
  assert.equal(all.addBusinessDays("2100-02-28", 1), "2100-03-01");
  assert.equal(all.addBusinessDays("2100-03-01", -1), "2100-02-28");
  assert.equal(all.addBusinessDays("2000-02-28", 1), "2000-02-29"); // 400의 배수는 윤년
  assert.equal(all.addBusinessDays("1900-02-28", 1), "1900-03-01"); // 1900은 평년
});

test("nextBusinessDay·prevBusinessDay는 d 자신을 제외한다", () => {
  assert.equal(cal.nextBusinessDay("2024-03-01"), "2024-03-04");
  assert.equal(cal.nextBusinessDay("2024-03-04"), "2024-03-05");
  assert.equal(cal.prevBusinessDay("2024-03-04"), "2024-03-01");
  assert.equal(cal.prevBusinessDay("2024-03-05"), "2024-03-04");
  assert.equal(cal.prevBusinessDay("2024-03-02"), "2024-03-01");
});

test("businessDaysBetween a<b·a=b·a>b", () => {
  assert.equal(cal.businessDaysBetween("2024-03-04", "2024-03-08"), 4);
  assert.equal(cal.businessDaysBetween("2024-03-01", "2024-03-04"), 1);
  assert.equal(cal.businessDaysBetween("2024-03-01", "2024-03-01"), 0);
  assert.equal(cal.businessDaysBetween("2024-03-02", "2024-03-02"), 0);
  assert.equal(cal.businessDaysBetween("2024-03-08", "2024-03-04"), -4);
  assert.equal(cal.businessDaysBetween("2024-03-04", "2024-03-01"), -1);
  // a>b는 b 포함·a 제외: 금(a)은 세지 않고 토(b)는 영업일이 아님
  assert.equal(cal.businessDaysBetween("2024-03-08", "2024-03-02"), -4);
  assert.equal(cal.businessDaysBetween("2024-03-02", "2024-03-08"), 5);
  assert.equal(cal.businessDaysBetween("2023-12-29", "2024-12-31"), 262);
  assert.equal(cal.businessDaysBetween("2024-02-28", "2024-03-01"), 2);
});

test("businessDaysBetween 둘 다 휴일", () => {
  const h = makeCalendar({ holidays: ["2024-03-01", "2024-03-05"] });
  // a 제외·b 포함: 토·일·월·화(휴일) → 월 하나
  assert.equal(h.businessDaysBetween("2024-03-01", "2024-03-05"), 1);
  // a>b: b부터 a 앞날까지 = 금(휴일)·토·일·월 → 월 하나
  assert.equal(h.businessDaysBetween("2024-03-05", "2024-03-01"), -1);
  // 둘 다 휴일이고 같은 날
  assert.equal(h.businessDaysBetween("2024-03-01", "2024-03-01"), 0);
});

test("monthEnd 마지막 날이 주말·휴일인 달", () => {
  assert.equal(cal.monthEnd("2024-03-10"), "2024-03-29"); // 31일 일요일
  assert.equal(cal.monthEnd("2024-08-01"), "2024-08-30"); // 31일 토요일
  assert.equal(cal.monthEnd("2024-05-15"), "2024-05-31"); // 금요일 그대로
  assert.equal(cal.monthEnd("2024-02-10"), "2024-02-29"); // 윤년 목요일
  const h = makeCalendar({ holidays: ["2024-11-29", "2024-12-31"] });
  assert.equal(h.monthEnd("2024-11-05"), "2024-11-28"); // 30 토, 29 휴일
  assert.equal(h.monthEnd("2024-12-31"), "2024-12-30"); // 마지막 날 휴일
  assert.equal(cal.monthEnd("2200-12-01"), "2200-12-31");
});

test("monthEnd는 영업일이 없는 달이면 RangeError", () => {
  const hs = [];
  for (let d = 1; d <= 29; d++) hs.push(`2024-02-${String(d).padStart(2, "0")}`);
  const c = makeCalendar({ holidays: hs });
  assert.throws(() => c.monthEnd("2024-02-10"), RangeError);
});

test("holidays 중복·순서는 결과에 영향 없음", () => {
  const a = makeCalendar({ holidays: ["2024-03-04", "2024-03-05", "2024-03-04"] });
  const b = makeCalendar({ holidays: ["2024-03-05", "2024-03-04"] });
  assert.equal(a.addBusinessDays("2024-03-01", 1), b.addBusinessDays("2024-03-01", 1));
  assert.equal(a.addBusinessDays("2024-03-01", 1), "2024-03-06");
});

test("같은 호출은 같은 결과", () => {
  const hs = ["2024-03-04"];
  const c = makeCalendar({ holidays: hs });
  assert.equal(c.addBusinessDays("2024-03-01", 1), "2024-03-05");
  assert.equal(c.addBusinessDays("2024-03-01", 1), "2024-03-05");
  hs.push("2024-03-05"); // 만든 뒤 입력을 바꿔도 영향 없음
  assert.equal(c.addBusinessDays("2024-03-01", 1), "2024-03-05");
});

test("businessDaysBetween a>b 영업일 0개는 -0이 아닌 0", () => {
  assert.equal(cal.businessDaysBetween("2024-03-03", "2024-03-02"), 0); // 일 > 토
  assert.equal(cal.businessDaysBetween("2024-03-04", "2024-03-03"), 0); // 월 > 일
  assert.equal(cal.businessDaysBetween("2024-03-04", "2024-03-02"), 0);
  const h = makeCalendar({ holidays: ["2024-03-04", "2024-03-05"] });
  assert.equal(h.businessDaysBetween("2024-03-05", "2024-03-04"), 0);
  assert.equal(h.businessDaysBetween("2024-03-04", "2024-03-05"), 0);
  assert.equal(cal.businessDaysBetween("2024-03-04", "2024-03-04"), 0);
});

test("연도 0000~0099는 RangeError", () => {
  for (const y of ["0000", "0001", "0050", "0099", "0100", "1000"]) {
    assert.throws(() => cal.isBusinessDay(`${y}-01-01`), RangeError, y);
  }
  assert.throws(() => cal.addBusinessDays("0099-12-31", 1), RangeError);
  assert.throws(() => cal.monthEnd("0099-12-31"), RangeError);
  assert.throws(() => makeCalendar({ holidays: ["0050-01-01"] }), RangeError);
  assert.throws(() => cal.isBusinessDay("0000-02-29"), RangeError); // 0000년은 윤년
  assert.throws(() => cal.isBusinessDay("0100-02-29"), TypeError); // 0100년은 평년
  assert.throws(() => cal.isBusinessDay("0001-02-29"), TypeError);
  assert.throws(() => cal.isBusinessDay("0050-02-30"), TypeError);
});
