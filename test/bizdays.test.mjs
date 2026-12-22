import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCalendar } from '../src/bizdays.mjs';

const cal = makeCalendar();

test('makeCalendar가 6개 메서드를 돌려준다', () => {
  assert.equal(typeof makeCalendar, 'function');
  assert.deepEqual(Object.keys(cal).sort(), [
    'addBusinessDays', 'businessDaysBetween', 'isBusinessDay', 'monthEnd', 'nextBusinessDay', 'prevBusinessDay',
  ]);
});

test('기본값: 인자 없이 주말만 쉰다', () => {
  assert.equal(cal.isBusinessDay('2024-03-01'), true); // 금
  assert.equal(cal.isBusinessDay('2024-03-02'), false); // 토
  assert.equal(cal.isBusinessDay('2024-03-03'), false); // 일
  assert.equal(makeCalendar({ holidays: [] }).isBusinessDay('2024-03-04'), true);
});

test('weekend 빈 목록이면 휴일만 쉰다', () => {
  const c = makeCalendar({ weekend: [], holidays: ['2024-03-04'] });
  assert.equal(c.isBusinessDay('2024-03-02'), true);
  assert.equal(c.isBusinessDay('2024-03-04'), false);
});

test('날짜 형식 오류는 TypeError', () => {
  for (const bad of ['', '   ', '2024-3-1', '2024/03/01', '20240301', '2024-03-01 ', undefined, null, 20240301]) {
    assert.throws(() => cal.isBusinessDay(bad), TypeError, String(bad));
  }
  assert.throws(() => cal.addBusinessDays('x', 1), TypeError);
  assert.throws(() => cal.businessDaysBetween('2024-03-01', 'x'), TypeError);
  assert.throws(() => cal.nextBusinessDay(), TypeError);
  assert.throws(() => cal.prevBusinessDay(''), TypeError);
  assert.throws(() => cal.monthEnd('2024-03'), TypeError);
});

test('없는 날짜는 TypeError', () => {
  for (const bad of ['2024-02-30', '2023-02-29', '2024-13-01', '2024-00-10', '2024-04-31', '2024-01-00']) {
    assert.throws(() => cal.isBusinessDay(bad), TypeError, bad);
  }
  assert.throws(() => cal.isBusinessDay('2100-02-29'), TypeError); // 2100은 평년
});

test('holidays 형식 오류는 makeCalendar가 TypeError', () => {
  assert.throws(() => makeCalendar({ holidays: ['2024-3-1'] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: ['2024-02-30'] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: [20240301] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: 'abc' }), TypeError);
});

test('weekend 값 오류는 TypeError', () => {
  assert.throws(() => makeCalendar({ weekend: [7] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: [-1] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: [1.5] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: ['0'] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: 6 }), TypeError);
});

test('weekend 7개 모두면 RangeError', () => {
  assert.throws(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5, 6] }), RangeError);
  assert.throws(() => makeCalendar({ weekend: [6, 5, 4, 3, 2, 1, 0, 0] }), RangeError);
  assert.doesNotThrow(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5] }));
});

test('연도 범위 밖은 RangeError', () => {
  assert.throws(() => cal.isBusinessDay('1899-12-31'), RangeError);
  assert.throws(() => cal.isBusinessDay('2201-01-01'), RangeError);
  assert.throws(() => makeCalendar({ holidays: ['1899-01-01'] }), RangeError);
  assert.throws(() => cal.addBusinessDays('2200-12-30', 5), RangeError);
  assert.throws(() => cal.addBusinessDays('1900-01-02', -5), RangeError);
  assert.throws(() => cal.addBusinessDays('2024-03-01', 1e9), RangeError);
  assert.throws(() => cal.nextBusinessDay('2200-12-31'), RangeError);
  assert.throws(() => cal.prevBusinessDay('1900-01-01'), RangeError);
});

test('연도 양끝은 허용된다', () => {
  assert.equal(cal.isBusinessDay('1900-01-01'), true); // 월
  assert.equal(cal.isBusinessDay('2200-12-31'), true); // 화
  assert.equal(cal.addBusinessDays('2200-12-30', 1), '2200-12-31');
  assert.equal(cal.addBusinessDays('1900-01-02', -1), '1900-01-01');
  assert.equal(cal.monthEnd('2200-12-01'), '2200-12-31');
});

test('n이 정수가 아니면 TypeError', () => {
  for (const bad of [1.5, '1', NaN, Infinity, undefined, null]) {
    assert.throws(() => cal.addBusinessDays('2024-03-01', bad), TypeError, String(bad));
  }
});

test('addBusinessDays 양수·음수', () => {
  assert.equal(cal.addBusinessDays('2024-03-01', 1), '2024-03-04'); // 금 → 월
  assert.equal(cal.addBusinessDays('2024-03-01', 5), '2024-03-08');
  assert.equal(cal.addBusinessDays('2024-03-02', 1), '2024-03-04'); // 토 시작
  assert.equal(cal.addBusinessDays('2024-03-04', -1), '2024-03-01');
  assert.equal(cal.addBusinessDays('2024-03-08', -5), '2024-03-01');
  assert.equal(cal.addBusinessDays('2024-03-03', -1), '2024-03-01'); // 일 시작
  const h = makeCalendar({ holidays: ['2024-03-05'] });
  assert.equal(h.addBusinessDays('2024-03-04', 1), '2024-03-06');
  assert.equal(h.addBusinessDays('2024-03-06', -1), '2024-03-04');
});

test('addBusinessDays 0은 영업일이면 그대로, 아니면 다음 영업일', () => {
  assert.equal(cal.addBusinessDays('2024-03-01', 0), '2024-03-01');
  assert.equal(cal.addBusinessDays('2024-03-02', 0), '2024-03-04');
  const h = makeCalendar({ holidays: ['2024-03-04', '2024-03-05'] });
  assert.equal(h.addBusinessDays('2024-03-04', 0), '2024-03-06'); // 휴일
  assert.equal(h.addBusinessDays('2024-03-06', 0), '2024-03-06');
});

test('addBusinessDays 연말을 넘긴다', () => {
  assert.equal(cal.addBusinessDays('2024-12-30', 2), '2025-01-01');
  assert.equal(cal.addBusinessDays('2024-12-31', 1), '2025-01-01');
  assert.equal(cal.addBusinessDays('2025-01-01', -1), '2024-12-31');
  const h = makeCalendar({ holidays: ['2025-01-01'] });
  assert.equal(h.addBusinessDays('2024-12-31', 1), '2025-01-02');
  assert.equal(h.addBusinessDays('2025-01-02', -1), '2024-12-31');
});

test('윤년 2024-02-29를 지난다', () => {
  assert.equal(cal.addBusinessDays('2024-02-28', 1), '2024-02-29');
  assert.equal(cal.addBusinessDays('2024-02-28', 2), '2024-03-01');
  assert.equal(cal.addBusinessDays('2024-02-29', 1), '2024-03-01');
  assert.equal(cal.addBusinessDays('2024-03-01', -1), '2024-02-29');
  assert.equal(cal.isBusinessDay('2024-02-29'), true); // 목
});

test('2100은 평년이라 02-29가 없다', () => {
  assert.equal(cal.addBusinessDays('2100-02-26', 1), '2100-03-01'); // 금 → 월
  assert.equal(cal.addBusinessDays('2100-03-01', -1), '2100-02-26');
  assert.equal(cal.addBusinessDays('2100-02-28', 0), '2100-03-01'); // 일요일
  assert.equal(cal.monthEnd('2100-02-10'), '2100-02-26'); // 28일은 일요일
  assert.equal(cal.businessDaysBetween('2100-02-26', '2100-03-01'), 1);
});

test('nextBusinessDay·prevBusinessDay는 주말·휴일을 건너뛴다', () => {
  assert.equal(cal.nextBusinessDay('2024-03-01'), '2024-03-04');
  assert.equal(cal.nextBusinessDay('2024-03-04'), '2024-03-05');
  assert.equal(cal.prevBusinessDay('2024-03-04'), '2024-03-01');
  assert.equal(cal.prevBusinessDay('2024-03-02'), '2024-03-01');
  const h = makeCalendar({ holidays: ['2024-03-04'] });
  assert.equal(h.nextBusinessDay('2024-03-01'), '2024-03-05');
  assert.equal(h.prevBusinessDay('2024-03-05'), '2024-03-01');
});

test('businessDaysBetween a<b', () => {
  assert.equal(cal.businessDaysBetween('2024-03-04', '2024-03-08'), 4);
  assert.equal(cal.businessDaysBetween('2024-03-01', '2024-03-04'), 1);
  assert.equal(cal.businessDaysBetween('2024-03-01', '2024-03-02'), 0);
  assert.equal(cal.businessDaysBetween('2024-02-28', '2024-03-01'), 2); // 윤년
  assert.equal(cal.businessDaysBetween('2024-12-31', '2025-01-02'), 2);
});

test('businessDaysBetween a=b는 0', () => {
  assert.equal(cal.businessDaysBetween('2024-03-04', '2024-03-04'), 0);
  assert.equal(cal.businessDaysBetween('2024-03-02', '2024-03-02'), 0);
});

test('businessDaysBetween a>b', () => {
  assert.equal(cal.businessDaysBetween('2024-03-08', '2024-03-04'), -4);
  assert.equal(cal.businessDaysBetween('2024-03-04', '2024-03-01'), -1);
  assert.equal(cal.businessDaysBetween('2024-03-02', '2024-03-01'), -1);
  assert.equal(cal.businessDaysBetween('2024-03-03', '2024-03-02'), 0);
});

test('businessDaysBetween 둘이 휴일인 경우', () => {
  const h = makeCalendar({ holidays: ['2024-03-04', '2024-03-06'] });
  assert.equal(h.businessDaysBetween('2024-03-04', '2024-03-06'), 1); // 5일만
  assert.equal(h.businessDaysBetween('2024-03-06', '2024-03-04'), -1);
  assert.equal(h.businessDaysBetween('2024-03-04', '2024-03-08'), 3); // 5, 7, 8
  assert.equal(h.businessDaysBetween('2024-03-01', '2024-03-06'), 1);
  assert.equal(h.businessDaysBetween('2024-03-04', '2024-03-04'), 0);
});

test('monthEnd 마지막 날이 주말·휴일', () => {
  assert.equal(cal.monthEnd('2024-03-10'), '2024-03-29'); // 31일 일요일
  assert.equal(cal.monthEnd('2024-08-01'), '2024-08-30'); // 31일 토요일
  assert.equal(cal.monthEnd('2024-06-15'), '2024-06-28'); // 30일 일요일
  assert.equal(cal.monthEnd('2024-02-10'), '2024-02-29'); // 윤년, 목
  assert.equal(cal.monthEnd('2024-05-31'), '2024-05-31'); // 금
  assert.equal(makeCalendar({ holidays: ['2024-05-31'] }).monthEnd('2024-05-01'), '2024-05-30');
  assert.equal(makeCalendar({ holidays: ['2024-03-29'] }).monthEnd('2024-03-01'), '2024-03-28');
  assert.equal(makeCalendar({ holidays: ['2024-03-29', '2024-03-28'] }).monthEnd('2024-03-01'), '2024-03-27');
});

test('한 달 전체가 휴일이면 monthEnd는 RangeError', () => {
  const c = makeCalendar({
    weekend: [0, 1, 2, 3, 4, 5],
    holidays: ['2024-02-03', '2024-02-10', '2024-02-17', '2024-02-24'],
  });
  assert.throws(() => c.monthEnd('2024-02-01'), RangeError);
  assert.equal(c.monthEnd('2024-03-01'), '2024-03-30'); // 토요일
});

test('calendar는 입력 목록을 복사한다', () => {
  const holidays = ['2024-03-04'];
  const weekend = [0, 6];
  const c = makeCalendar({ holidays, weekend });
  holidays.push('2024-03-05');
  weekend.length = 0;
  assert.equal(c.isBusinessDay('2024-03-05'), true);
  assert.equal(c.isBusinessDay('2024-03-02'), false);
  assert.equal(c.isBusinessDay('2024-03-04'), false);
  assert.equal(c.addBusinessDays('2024-03-01', 1), '2024-03-05');
});

test('문자열이 아닌 날짜 입력은 문자열로 변환되어도 TypeError', () => {
  assert.throws(() => cal.isBusinessDay(['2024-03-01']), TypeError);
  assert.throws(() => cal.isBusinessDay(new String('2024-03-01')), TypeError);
  assert.throws(() => cal.nextBusinessDay({ toString: () => '2024-03-01' }), TypeError);
  assert.throws(() => makeCalendar({ holidays: [['2024-03-01']] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: [new String('2024-03-01')] }), TypeError);
});

test('holidays가 배열이 아니면 TypeError', () => {
  for (const bad of [{}, 6, '', null, new Set(['2024-03-01'])]) {
    assert.throws(() => makeCalendar({ holidays: bad }), TypeError, String(bad));
  }
});

test('weekend가 배열이 아니면 순회 가능해도 TypeError', () => {
  for (const bad of ['', '06', new Set([0]), {}, null]) {
    assert.throws(() => makeCalendar({ weekend: bad }), TypeError, String(bad));
  }
});

test('holidays 빈 슬롯(희소 배열)은 TypeError', () => {
  assert.throws(() => makeCalendar({ holidays: new Array(1) }), TypeError);
  assert.throws(() => makeCalendar({ holidays: [, '2024-03-01'] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: ['2024-03-01', ,] }), TypeError);
});

test('weekend는 모든 원소를 검사한다', () => {
  assert.throws(() => makeCalendar({ weekend: [0, 7] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: [6, '0'] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: [0, 6, 1.5] }), TypeError);
});

test('1970년 이전 요일 계산(음수 일 번호)', () => {
  assert.equal(cal.isBusinessDay('1900-01-06'), false); // 토
  assert.equal(cal.isBusinessDay('1969-12-27'), false); // 토
  assert.equal(cal.isBusinessDay('1969-12-26'), true); // 금
  assert.equal(cal.addBusinessDays('1900-01-05', 1), '1900-01-08');
  assert.equal(cal.addBusinessDays('1969-12-26', 1), '1969-12-29');
  assert.equal(cal.addBusinessDays('1969-12-29', -1), '1969-12-26');
});

test('범위 끝이 휴일이면 이동 중에도 RangeError', () => {
  const end = makeCalendar({ holidays: ['2200-12-31'] });
  assert.throws(() => end.nextBusinessDay('2200-12-30'), RangeError);
  assert.throws(() => end.addBusinessDays('2200-12-29', 2), RangeError);
  const start = makeCalendar({ holidays: ['1900-01-01'] });
  assert.throws(() => start.prevBusinessDay('1900-01-02'), RangeError);
  assert.throws(() => start.addBusinessDays('1900-01-03', -2), RangeError);
  assert.equal(start.addBusinessDays('1900-01-03', -1), '1900-01-02');
});
