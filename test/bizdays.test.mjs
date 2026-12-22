import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCalendar } from '../src/bizdays.mjs';

test('makeCalendar 기본값', () => {
  const c = makeCalendar();
  assert.equal(c.isBusinessDay('2024-03-15'), true); // 금
  assert.equal(c.isBusinessDay('2024-03-16'), false); // 토
  assert.equal(c.isBusinessDay('2024-03-17'), false); // 일
  const c2 = makeCalendar({ holidays: [], weekend: [5] });
  assert.equal(c2.isBusinessDay('2024-03-15'), false);
  assert.equal(c2.isBusinessDay('2024-03-16'), true);
});

test('날짜 형식 오류는 TypeError', () => {
  const c = makeCalendar();
  for (const bad of [undefined, null, '', '   ', '2024-1-05', '2024/01/05', ' 2024-01-05', 20240105, 'abc']) {
    assert.throws(() => c.isBusinessDay(bad), TypeError, String(bad));
    assert.throws(() => c.addBusinessDays(bad, 1), TypeError, String(bad));
  }
  assert.throws(() => c.isBusinessDay(), TypeError);
});

test('없는 날짜는 TypeError', () => {
  const c = makeCalendar();
  for (const bad of ['2024-02-30', '2023-02-29', '2100-02-29', '2024-13-01', '2024-00-10', '2024-04-31', '2024-01-00']) {
    assert.throws(() => c.isBusinessDay(bad), TypeError, bad);
  }
});

test('holidays 형식 오류는 TypeError', () => {
  assert.throws(() => makeCalendar({ holidays: ['2024-1-1'] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: ['2024-02-30'] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: [20240101] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: '2024-01-01' }), TypeError);
});

test('weekend 7개 모두면 RangeError', () => {
  assert.throws(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5, 6] }), RangeError);
  assert.throws(() => makeCalendar({ weekend: [7] }), RangeError);
  assert.throws(() => makeCalendar({ weekend: ['a'] }), TypeError);
  assert.doesNotThrow(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5] }));
});

test('n이 정수가 아니면 TypeError', () => {
  const c = makeCalendar();
  for (const bad of [1.5, NaN, Infinity, '1', null, undefined]) {
    assert.throws(() => c.addBusinessDays('2024-03-15', bad), TypeError, String(bad));
  }
});

test('연도 범위', () => {
  const c = makeCalendar();
  assert.throws(() => c.isBusinessDay('1899-12-31'), RangeError);
  assert.throws(() => c.isBusinessDay('2201-01-01'), RangeError);
  assert.equal(c.isBusinessDay('1900-01-01'), true); // 월
  assert.equal(c.isBusinessDay('2200-12-31'), true); // 화
  assert.throws(() => c.addBusinessDays('2200-12-31', 1), RangeError);
  assert.throws(() => c.addBusinessDays('1900-01-01', -1), RangeError);
  assert.equal(c.addBusinessDays('2200-12-30', 1), '2200-12-31');
});

test('아주 큰 n은 RangeError', () => {
  const c = makeCalendar();
  assert.throws(() => c.addBusinessDays('2024-03-15', 1e12), RangeError);
  assert.throws(() => c.addBusinessDays('2024-03-15', -1e12), RangeError);
});

test('addBusinessDays 양수', () => {
  const c = makeCalendar({ holidays: ['2024-03-18'] });
  assert.equal(c.addBusinessDays('2024-03-15', 1), '2024-03-19'); // 금 → 주말·휴일 건너뜀
  assert.equal(c.addBusinessDays('2024-03-13', 2), '2024-03-15');
  assert.equal(c.addBusinessDays('2024-03-16', 1), '2024-03-19'); // 토 시작
});

test('addBusinessDays 음수', () => {
  const c = makeCalendar({ holidays: ['2024-03-18'] });
  assert.equal(c.addBusinessDays('2024-03-19', -1), '2024-03-15');
  assert.equal(c.addBusinessDays('2024-03-17', -1), '2024-03-15'); // 일 시작
  assert.equal(c.addBusinessDays('2024-03-15', -5), '2024-03-08');
});

test('addBusinessDays 0', () => {
  const c = makeCalendar({ holidays: ['2024-03-14'] });
  assert.equal(c.addBusinessDays('2024-03-13', 0), '2024-03-13'); // 영업일
  assert.equal(c.addBusinessDays('2024-03-14', 0), '2024-03-15'); // 휴일 → 다음 영업일
  assert.equal(c.addBusinessDays('2024-03-16', 0), '2024-03-18'); // 주말 → 다음 영업일
});

test('연속 휴일을 건너뛴다', () => {
  const c = makeCalendar({ holidays: ['2024-03-18', '2024-03-19', '2024-03-20'] });
  assert.equal(c.addBusinessDays('2024-03-15', 1), '2024-03-21');
  assert.equal(c.addBusinessDays('2024-03-21', -1), '2024-03-15');
});

test('연말을 넘어간다', () => {
  const c = makeCalendar({ holidays: ['2025-01-01'] });
  assert.equal(c.addBusinessDays('2024-12-31', 1), '2025-01-02');
  assert.equal(c.addBusinessDays('2025-01-02', -1), '2024-12-31');
  assert.equal(c.addBusinessDays('2023-12-29', 1), '2024-01-01');
});

test('확장 함수 날짜 오류', () => {
  const c = makeCalendar();
  for (const bad of [undefined, null, '', '   ', '2024-1-05', 20240105]) {
    assert.throws(() => c.businessDaysBetween(bad, '2024-03-15'), TypeError, String(bad));
    assert.throws(() => c.businessDaysBetween('2024-03-15', bad), TypeError, String(bad));
    assert.throws(() => c.nextBusinessDay(bad), TypeError, String(bad));
    assert.throws(() => c.prevBusinessDay(bad), TypeError, String(bad));
    assert.throws(() => c.monthEnd(bad), TypeError, String(bad));
  }
  assert.throws(() => c.monthEnd('2023-02-29'), TypeError);
  assert.throws(() => c.nextBusinessDay('2024-02-30'), TypeError);
  assert.throws(() => c.businessDaysBetween('2024-03-15', '2024-04-31'), TypeError);
  assert.throws(() => c.businessDaysBetween('1899-12-31', '2024-03-15'), RangeError);
  assert.throws(() => c.prevBusinessDay('2201-01-01'), RangeError);
  assert.throws(() => c.monthEnd('2201-01-01'), RangeError);
});

test('businessDaysBetween 순서와 휴일', () => {
  const c = makeCalendar({ holidays: ['2024-03-18', '2024-03-25'] });
  assert.equal(c.businessDaysBetween('2024-03-13', '2024-03-15'), 2); // a<b: 14, 15
  assert.equal(c.businessDaysBetween('2024-03-15', '2024-03-19'), 1); // 18 휴일
  assert.equal(c.businessDaysBetween('2024-03-19', '2024-03-15'), -1); // a>b: 15만
  assert.equal(c.businessDaysBetween('2024-03-15', '2024-03-15'), 0);
  assert.equal(c.businessDaysBetween('2024-03-18', '2024-03-18'), 0);
  // 둘 다 휴일
  assert.equal(c.businessDaysBetween('2024-03-18', '2024-03-25'), 4);
  assert.equal(c.businessDaysBetween('2024-03-25', '2024-03-18'), -4);
  // 주말만 사이에 있으면 0 (음의 0 아님)
  assert.equal(Object.is(c.businessDaysBetween('2024-03-17', '2024-03-16'), 0), true);
  assert.equal(c.businessDaysBetween('2024-03-16', '2024-03-17'), 0);
});

test('next/prev 연말·윤년·범위 끝', () => {
  const c = makeCalendar({ holidays: ['2025-01-01'] });
  assert.equal(c.nextBusinessDay('2024-12-31'), '2025-01-02');
  assert.equal(c.prevBusinessDay('2025-01-02'), '2024-12-31');
  assert.equal(c.nextBusinessDay('2024-02-28'), '2024-02-29');
  assert.equal(c.nextBusinessDay('2024-02-29'), '2024-03-01');
  assert.equal(c.prevBusinessDay('2024-03-01'), '2024-02-29');
  assert.equal(c.nextBusinessDay('2100-02-26'), '2100-03-01');
  assert.equal(c.prevBusinessDay('2100-03-01'), '2100-02-26');
  assert.equal(c.nextBusinessDay('2024-03-15'), '2024-03-18'); // 금 → 월
  assert.equal(c.nextBusinessDay('2024-03-16'), '2024-03-18');
  assert.equal(c.prevBusinessDay('2024-03-17'), '2024-03-15');
  // 범위 끝
  assert.equal(c.nextBusinessDay('1900-01-01'), '1900-01-02');
  assert.throws(() => c.prevBusinessDay('1900-01-01'), RangeError);
  assert.equal(c.prevBusinessDay('1900-01-02'), '1900-01-01');
  assert.equal(c.prevBusinessDay('2200-12-31'), '2200-12-30');
  assert.equal(c.nextBusinessDay('2200-12-30'), '2200-12-31');
  assert.throws(() => c.nextBusinessDay('2200-12-31'), RangeError);
  const h = makeCalendar({ holidays: ['2200-12-31'] });
  assert.throws(() => h.nextBusinessDay('2200-12-30'), RangeError);
  const h2 = makeCalendar({ holidays: ['1900-01-01'] });
  assert.throws(() => h2.prevBusinessDay('1900-01-02'), RangeError);
});

test('monthEnd 주말·휴일로 끝나는 달', () => {
  const c = makeCalendar({ holidays: ['2024-05-31'] });
  assert.equal(c.monthEnd('2024-03-10'), '2024-03-29'); // 31일 일요일
  assert.equal(c.monthEnd('2024-11-01'), '2024-11-29'); // 30일 토요일
  assert.equal(c.monthEnd('2024-05-01'), '2024-05-30'); // 31일 휴일(금)
  assert.equal(c.monthEnd('2024-02-15'), '2024-02-29');
  assert.equal(c.monthEnd('2024-04-30'), '2024-04-30'); // 마지막 날이 영업일
  assert.equal(c.monthEnd('2100-02-01'), '2100-02-26'); // 평년, 28일 일요일
  assert.equal(c.monthEnd('1900-01-01'), '1900-01-31');
  assert.equal(c.monthEnd('2200-12-01'), '2200-12-31');
  const h = makeCalendar({ holidays: ['2024-12-31', '2024-12-30', '2024-12-29'] });
  assert.equal(h.monthEnd('2024-12-05'), '2024-12-27');
});

test('monthEnd 영업일 없는 달', () => {
  const c = makeCalendar({
    weekend: [0, 1, 2, 3, 4, 5],
    holidays: ['2024-03-02', '2024-03-09', '2024-03-16', '2024-03-23', '2024-03-30'],
  });
  assert.throws(() => c.monthEnd('2024-03-10'), RangeError);
  assert.equal(c.monthEnd('2024-04-10'), '2024-04-27');
});

test('윤년 처리', () => {
  const c = makeCalendar();
  assert.equal(c.isBusinessDay('2024-02-29'), true); // 목
  assert.equal(c.addBusinessDays('2024-02-28', 1), '2024-02-29');
  assert.equal(c.addBusinessDays('2024-02-29', 1), '2024-03-01');
  assert.equal(c.addBusinessDays('2024-03-01', -1), '2024-02-29');
  // 2100은 평년: 02-28(일) 다음은 03-01
  assert.equal(c.addBusinessDays('2100-02-26', 1), '2100-03-01');
  assert.equal(c.addBusinessDays('2100-03-01', -1), '2100-02-26');
  const all = makeCalendar({ weekend: [] });
  assert.equal(all.addBusinessDays('2100-02-28', 1), '2100-03-01');
  assert.equal(all.addBusinessDays('2000-02-28', 1), '2000-02-29'); // 2000은 윤년
});
