import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCalendar } from '../src/bizdays.mjs';

test('makeCalendar 기본값과 빈 목록', () => {
  const cal = makeCalendar();
  for (const k of ['isBusinessDay', 'addBusinessDays', 'businessDaysBetween', 'nextBusinessDay', 'prevBusinessDay', 'monthEnd']) {
    assert.equal(typeof cal[k], 'function', k);
  }
  assert.equal(cal.isBusinessDay('2024-01-01'), true); // 월
  assert.equal(cal.isBusinessDay('2024-01-06'), false); // 토
  assert.equal(cal.isBusinessDay('2024-01-07'), false); // 일
  const open = makeCalendar({ weekend: [] });
  assert.equal(open.isBusinessDay('2024-01-06'), true);
  assert.equal(open.addBusinessDays('2024-01-05', 1), '2024-01-06');
  const fri = makeCalendar({ weekend: [5, 6] });
  assert.equal(fri.addBusinessDays('2024-01-04', 1), '2024-01-07');
  assert.equal(makeCalendar({ holidays: [] }).isBusinessDay('2024-01-02'), true);
});

test('날짜 형식 오류는 TypeError', () => {
  const cal = makeCalendar();
  const bad = [undefined, null, '', '   ', 'abc', '2024-1-1', '2024/01/01', '20240101', ' 2024-01-01', '2024-01-01 ', '2024-01-01T00:00:00Z', 20240101, {}, new Date(0)];
  for (const d of bad) {
    assert.throws(() => cal.isBusinessDay(d), TypeError, String(d));
    assert.throws(() => cal.addBusinessDays(d, 1), TypeError, String(d));
    assert.throws(() => cal.nextBusinessDay(d), TypeError, String(d));
    assert.throws(() => cal.prevBusinessDay(d), TypeError, String(d));
    assert.throws(() => cal.monthEnd(d), TypeError, String(d));
    assert.throws(() => cal.businessDaysBetween(d, '2024-01-01'), TypeError, String(d));
    assert.throws(() => cal.businessDaysBetween('2024-01-01', d), TypeError, String(d));
  }
  assert.throws(() => cal.isBusinessDay(), TypeError);
});

test('없는 날짜는 TypeError', () => {
  const cal = makeCalendar();
  for (const d of ['2024-02-30', '2023-02-29', '2100-02-29', '2024-04-31', '2024-13-01', '2024-00-10', '2024-01-00', '2024-01-32']) {
    assert.throws(() => cal.isBusinessDay(d), TypeError, d);
  }
  assert.equal(cal.isBusinessDay('2024-02-29'), true);
});

test('holidays 형식 오류는 TypeError', () => {
  for (const h of [['2024-1-1'], ['2024-02-30'], [20240101], [null], ['abc'], 'x', '2024-01-01', {}, null]) {
    assert.throws(() => makeCalendar({ holidays: h }), TypeError, JSON.stringify(h));
  }
});

test('weekend 7개 모두면 RangeError', () => {
  assert.throws(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5, 6] }), RangeError);
  assert.throws(() => makeCalendar({ weekend: [6, 5, 4, 3, 2, 1, 0, 0] }), RangeError);
  assert.doesNotThrow(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5] }));
  for (const w of [[7], [-1], [1.5], ['1'], 'x', null]) {
    assert.throws(() => makeCalendar({ weekend: w }), TypeError, JSON.stringify(w));
  }
});

test('n이 정수가 아니면 TypeError', () => {
  const cal = makeCalendar();
  for (const n of [1.5, '1', NaN, Infinity, undefined, null, {}]) {
    assert.throws(() => cal.addBusinessDays('2024-01-01', n), TypeError, String(n));
  }
});

test('연도 범위 밖은 RangeError', () => {
  const cal = makeCalendar();
  for (const d of ['1899-12-31', '2201-01-01', '0001-01-01', '9999-12-31']) {
    assert.throws(() => cal.isBusinessDay(d), RangeError, d);
  }
  assert.throws(() => makeCalendar({ holidays: ['1800-01-01'] }), RangeError);
  assert.equal(cal.isBusinessDay('1900-01-01'), true); // 월
  assert.equal(cal.isBusinessDay('2200-12-31'), true); // 수
  assert.equal(cal.addBusinessDays('1900-01-02', -1), '1900-01-01');
  assert.throws(() => cal.addBusinessDays('1900-01-01', -1), RangeError);
  assert.throws(() => cal.prevBusinessDay('1900-01-01'), RangeError);
  assert.throws(() => cal.addBusinessDays('2200-12-31', 1), RangeError);
  assert.throws(() => cal.nextBusinessDay('2200-12-31'), RangeError);
  assert.throws(() => cal.addBusinessDays('2024-01-01', Number.MAX_SAFE_INTEGER), RangeError);
  assert.throws(() => cal.addBusinessDays('2024-01-01', 1e300), RangeError);
});

test('addBusinessDays 양수·음수', () => {
  const cal = makeCalendar({ holidays: ['2024-01-03'] });
  assert.equal(cal.addBusinessDays('2024-01-01', 1), '2024-01-02');
  assert.equal(cal.addBusinessDays('2024-01-02', 1), '2024-01-04'); // 휴일 건너뜀
  assert.equal(cal.addBusinessDays('2024-01-05', 1), '2024-01-08'); // 주말 건너뜀
  assert.equal(cal.addBusinessDays('2024-01-01', 5), '2024-01-09');
  assert.equal(cal.addBusinessDays('2024-01-06', 1), '2024-01-08'); // 토요일에서 시작
  assert.equal(cal.addBusinessDays('2024-01-08', -1), '2024-01-05');
  assert.equal(cal.addBusinessDays('2024-01-04', -1), '2024-01-02'); // 휴일 건너뜀
  assert.equal(cal.addBusinessDays('2024-01-07', -1), '2024-01-05'); // 일요일에서 시작
  assert.equal(cal.addBusinessDays('2024-01-09', -5), '2024-01-01');
});

test('addBusinessDays 0', () => {
  const cal = makeCalendar({ holidays: ['2024-01-03'] });
  assert.equal(cal.addBusinessDays('2024-01-02', 0), '2024-01-02'); // 영업일
  assert.equal(cal.addBusinessDays('2024-01-03', 0), '2024-01-04'); // 휴일 → 다음 영업일
  assert.equal(cal.addBusinessDays('2024-01-06', 0), '2024-01-08'); // 주말 → 다음 영업일
  assert.equal(cal.addBusinessDays('2024-01-02', -0), '2024-01-02');
});

test('addBusinessDays 연말·윤년 넘어가기', () => {
  const cal = makeCalendar();
  assert.equal(cal.addBusinessDays('2024-12-31', 1), '2025-01-01');
  assert.equal(cal.addBusinessDays('2025-01-01', -1), '2024-12-31');
  assert.equal(cal.addBusinessDays('2023-12-29', 1), '2024-01-01');
  assert.equal(cal.addBusinessDays('2024-02-28', 1), '2024-02-29'); // 윤년 29일 존재
  assert.equal(cal.addBusinessDays('2024-02-28', 2), '2024-03-01');
  assert.equal(cal.addBusinessDays('2024-03-01', -1), '2024-02-29');
  assert.equal(cal.addBusinessDays('2024-02-29', 0), '2024-02-29');
  assert.equal(cal.addBusinessDays('2024-02-29', 3), '2024-03-05');
  // 2100은 평년: 2월 29일이 없다. 2100-02-28은 일요일.
  assert.equal(cal.addBusinessDays('2100-02-26', 1), '2100-03-01');
  assert.equal(cal.addBusinessDays('2100-03-01', -1), '2100-02-26');
  assert.equal(cal.addBusinessDays('2100-02-28', 0), '2100-03-01');
  assert.equal(cal.nextBusinessDay('2100-02-28'), '2100-03-01');
  assert.equal(makeCalendar({ weekend: [] }).addBusinessDays('2100-02-28', 1), '2100-03-01');
  assert.equal(makeCalendar({ weekend: [] }).addBusinessDays('2024-02-28', 1), '2024-02-29');
});

test('nextBusinessDay·prevBusinessDay', () => {
  const cal = makeCalendar({ holidays: ['2024-01-08'] });
  assert.equal(cal.nextBusinessDay('2024-01-05'), '2024-01-09');
  assert.equal(cal.nextBusinessDay('2024-01-01'), '2024-01-02'); // 영업일이어도 다음 날부터
  assert.equal(cal.prevBusinessDay('2024-01-09'), '2024-01-05');
  assert.equal(cal.prevBusinessDay('2024-01-02'), '2024-01-01');
  assert.equal(cal.prevBusinessDay('2024-01-07'), '2024-01-05');
});

test('businessDaysBetween a<b, a=b, a>b', () => {
  const cal = makeCalendar();
  assert.equal(cal.businessDaysBetween('2024-01-01', '2024-01-05'), 4);
  assert.equal(cal.businessDaysBetween('2024-01-01', '2024-01-08'), 5);
  assert.equal(cal.businessDaysBetween('2024-01-05', '2024-01-08'), 1);
  assert.equal(cal.businessDaysBetween('2024-01-06', '2024-01-07'), 0);
  assert.equal(cal.businessDaysBetween('2024-01-01', '2024-01-01'), 0);
  assert.equal(cal.businessDaysBetween('2024-01-06', '2024-01-06'), 0);
  assert.equal(cal.businessDaysBetween('2024-01-05', '2024-01-01'), -4);
  assert.equal(cal.businessDaysBetween('2024-01-08', '2024-01-01'), -5);
  assert.equal(cal.businessDaysBetween('2024-01-08', '2024-01-05'), -1);
  assert.equal(cal.businessDaysBetween('2024-12-30', '2025-01-02'), 3);
  assert.equal(cal.businessDaysBetween('2024-02-28', '2024-03-01'), 2);
  assert.equal(cal.businessDaysBetween('2024-01-01', '2025-01-01'), 262); // 2024 평일 262일(01-01 제외, 2025-01-01 포함)
});

test('businessDaysBetween a>b 영업일 0개는 -0이 아닌 0', () => {
  const cal = makeCalendar();
  assert.equal(cal.businessDaysBetween('2024-01-07', '2024-01-06'), 0); // 일→토
  assert.equal(cal.businessDaysBetween('2024-01-08', '2024-01-06'), 0); // 월→토
  const h = makeCalendar({ holidays: ['2024-01-03', '2024-01-04'] });
  assert.equal(h.businessDaysBetween('2024-01-04', '2024-01-03'), 0);
  assert.equal(Object.is(h.businessDaysBetween('2024-01-04', '2024-01-03'), 0), true);
});

test('businessDaysBetween 한쪽 끝만 영업일이면 지시 공식을 따름', () => {
  const cal = makeCalendar();
  // 지시: a>b면 -(b부터 a 앞날까지 영업일 수)
  assert.equal(cal.businessDaysBetween('2024-01-05', '2024-01-06'), 0);
  assert.equal(cal.businessDaysBetween('2024-01-06', '2024-01-05'), -1);
});

test('businessDaysBetween 둘이 휴일', () => {
  const cal = makeCalendar({ holidays: ['2024-01-02', '2024-01-04'] });
  // a(휴일) 다음 날부터 b(휴일) 포함: 3일(수)만 센다
  assert.equal(cal.businessDaysBetween('2024-01-02', '2024-01-04'), 1);
  assert.equal(cal.businessDaysBetween('2024-01-04', '2024-01-02'), -1);
  assert.equal(cal.businessDaysBetween('2024-01-02', '2024-01-02'), 0);
  assert.equal(cal.businessDaysBetween('2024-01-04', '2024-01-04'), 0);
  // 휴일 b는 세지 않고, 휴일 a는 구간 밖
  assert.equal(cal.businessDaysBetween('2024-01-01', '2024-01-02'), 0);
  assert.equal(cal.businessDaysBetween('2024-01-02', '2024-01-03'), 1);
});

test('monthEnd 마지막 날이 주말·휴일', () => {
  const cal = makeCalendar({ holidays: ['2024-05-31', '2024-03-29'] });
  assert.equal(cal.monthEnd('2024-03-10'), '2024-03-28'); // 31 일, 30 토, 29 휴일
  assert.equal(cal.monthEnd('2024-05-01'), '2024-05-30'); // 31 휴일(금)
  assert.equal(cal.monthEnd('2024-08-15'), '2024-08-30'); // 31 토
  assert.equal(cal.monthEnd('2024-06-30'), '2024-06-28'); // 30 일
  assert.equal(cal.monthEnd('2024-01-31'), '2024-01-31'); // 수, 영업일
  assert.equal(cal.monthEnd('2024-02-01'), '2024-02-29'); // 윤년 2월 말(목)
  assert.equal(cal.monthEnd('2023-02-01'), '2023-02-28'); // 화
  assert.equal(cal.monthEnd('2100-02-10'), '2100-02-26'); // 28 일, 평년
  assert.equal(cal.monthEnd('2024-12-31'), '2024-12-31');
});

test('monthEnd 영업일이 없는 달은 RangeError', () => {
  const days = [];
  for (let i = 1; i <= 29; i++) days.push(`2024-02-${String(i).padStart(2, '0')}`);
  const cal = makeCalendar({ holidays: days });
  assert.throws(() => cal.monthEnd('2024-02-10'), RangeError);
  assert.equal(cal.monthEnd('2024-03-10'), '2024-03-29');
});

test('중복 holidays·weekend는 무시', () => {
  const cal = makeCalendar({ holidays: ['2024-01-02', '2024-01-02'], weekend: [6, 6, 0] });
  assert.equal(cal.addBusinessDays('2024-01-01', 1), '2024-01-03');
  assert.equal(cal.addBusinessDays('2024-01-01', 1), '2024-01-03');
  assert.equal(cal.isBusinessDay('2024-01-06'), false);
});
