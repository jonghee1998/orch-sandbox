import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCalendar } from '../src/bizdays.mjs';

test('기본값: 토·일이 비영업일', () => {
  const c = makeCalendar();
  assert.equal(c.isBusinessDay('2024-03-01'), true); // 금
  assert.equal(c.isBusinessDay('2024-03-02'), false); // 토
  assert.equal(c.isBusinessDay('2024-03-03'), false); // 일
  assert.equal(c.isBusinessDay('2024-03-04'), true); // 월
});

test('holidays는 비영업일, weekend 바꿔 쓰기', () => {
  const c = makeCalendar({ holidays: ['2024-03-04'] });
  assert.equal(c.isBusinessDay('2024-03-04'), false);
  const f = makeCalendar({ weekend: [5, 6] });
  assert.equal(f.isBusinessDay('2024-03-01'), false);
  assert.equal(f.isBusinessDay('2024-03-03'), true);
});

test('weekend 빈 목록이면 모든 요일이 영업일', () => {
  const c = makeCalendar({ weekend: [] });
  assert.equal(c.isBusinessDay('2024-03-02'), true);
  assert.equal(c.addBusinessDays('2024-03-01', 1), '2024-03-02');
});

test('날짜 형식 오류는 TypeError', () => {
  const c = makeCalendar();
  for (const bad of [null, undefined, '', '   ', 20240301, '2024-3-1', '2024/03/01', '2024-03-01T00:00', ' 2024-03-01', 'abc', {}]) {
    assert.throws(() => c.isBusinessDay(bad), TypeError, String(bad));
    assert.throws(() => c.addBusinessDays(bad, 1), TypeError, String(bad));
  }
});

test('없는 날짜는 TypeError', () => {
  const c = makeCalendar();
  for (const bad of ['2024-02-30', '2023-02-29', '2100-02-29', '2024-13-01', '2024-00-10', '2024-04-31', '2024-01-00']) {
    assert.throws(() => c.isBusinessDay(bad), TypeError, bad);
  }
});

test('holidays 형식 오류는 makeCalendar에서 TypeError', () => {
  assert.throws(() => makeCalendar({ holidays: ['2024-3-1'] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: ['2024-02-30'] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: [null] }), TypeError);
  assert.throws(() => makeCalendar({ holidays: '2024-03-01' }), TypeError);
});

test('weekend 7개 모두면 RangeError', () => {
  assert.throws(() => makeCalendar({ weekend: [0, 1, 2, 3, 4, 5, 6] }), RangeError);
  assert.throws(() => makeCalendar({ weekend: [6, 5, 4, 3, 2, 1, 0, 0] }), RangeError);
  assert.doesNotThrow(() => makeCalendar({ weekend: [0, 0, 1, 2, 3, 4, 5] }));
});

test('weekend 값이 잘못되면 TypeError', () => {
  assert.throws(() => makeCalendar({ weekend: [7] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: [-1] }), TypeError);
  assert.throws(() => makeCalendar({ weekend: ['0'] }), TypeError);
});

test('연도 범위 1900~2200 밖은 RangeError', () => {
  const c = makeCalendar();
  assert.throws(() => c.isBusinessDay('1899-12-31'), RangeError);
  assert.throws(() => c.isBusinessDay('2201-01-01'), RangeError);
  assert.equal(c.isBusinessDay('1900-01-01'), true); // 월
  assert.equal(c.isBusinessDay('2200-12-31'), true); // 수
  assert.throws(() => makeCalendar({ holidays: ['1899-01-01'] }), RangeError);
});

test('정수가 아닌 n은 TypeError', () => {
  const c = makeCalendar();
  for (const n of [1.5, NaN, Infinity, '1', null, undefined, {}]) {
    assert.throws(() => c.addBusinessDays('2024-03-01', n), TypeError, String(n));
  }
});

test('addBusinessDays 양수', () => {
  const c = makeCalendar({ holidays: ['2024-03-05'] });
  assert.equal(c.addBusinessDays('2024-03-01', 1), '2024-03-04'); // 금 → 월
  assert.equal(c.addBusinessDays('2024-03-01', 2), '2024-03-06'); // 화 휴일 건너뜀
  assert.equal(c.addBusinessDays('2024-03-02', 1), '2024-03-04'); // 토 → 월
  assert.equal(c.addBusinessDays('2024-03-01', 5), '2024-03-11');
});

test('addBusinessDays 음수', () => {
  const c = makeCalendar({ holidays: ['2024-03-05'] });
  assert.equal(c.addBusinessDays('2024-03-04', -1), '2024-03-01');
  assert.equal(c.addBusinessDays('2024-03-06', -1), '2024-03-04');
  assert.equal(c.addBusinessDays('2024-03-03', -1), '2024-03-01'); // 일 → 금
});

test('addBusinessDays 0', () => {
  const c = makeCalendar({ holidays: ['2024-03-05'] });
  assert.equal(c.addBusinessDays('2024-03-04', 0), '2024-03-04'); // 영업일 그대로
  assert.equal(c.addBusinessDays('2024-03-02', 0), '2024-03-04'); // 토 → 다음 영업일
  assert.equal(c.addBusinessDays('2024-03-05', 0), '2024-03-06'); // 휴일 → 다음 영업일
});

test('연말과 윤년을 넘어간다', () => {
  const c = makeCalendar();
  assert.equal(c.addBusinessDays('2024-12-31', 1), '2025-01-01');
  assert.equal(c.addBusinessDays('2025-01-01', -1), '2024-12-31');
  assert.equal(c.addBusinessDays('2024-02-28', 1), '2024-02-29'); // 윤년
  assert.equal(c.addBusinessDays('2024-02-29', 1), '2024-03-01');
  assert.equal(c.addBusinessDays('2024-03-01', -1), '2024-02-29');
  assert.equal(c.isBusinessDay('2024-02-29'), true);
  const s = makeCalendar({ weekend: [] });
  assert.equal(s.addBusinessDays('2100-02-28', 1), '2100-03-01'); // 29일 없음
  assert.equal(s.addBusinessDays('2100-03-01', -1), '2100-02-28');
  assert.equal(s.addBusinessDays('2024-02-28', 2), '2024-03-01');
});

test('결과 연도가 범위를 벗어나면 RangeError', () => {
  const c = makeCalendar();
  assert.throws(() => c.addBusinessDays('2200-12-30', 5), RangeError);
  assert.throws(() => c.addBusinessDays('1900-01-02', -5), RangeError);
  assert.throws(() => c.addBusinessDays('2024-03-01', 1e15), RangeError);
  assert.throws(() => c.addBusinessDays('2024-03-01', -1e15), RangeError);
});

test('양수·음수 이동은 서로 되돌린다', () => {
  const c = makeCalendar({ holidays: ['2024-03-05'] });
  for (const n of [1, 3, 10, 40]) {
    assert.equal(c.addBusinessDays(c.addBusinessDays('2024-03-04', n), -n), '2024-03-04');
  }
});

test('같은 달력을 반복 호출해도 결과가 같다', () => {
  const c = makeCalendar();
  const a = c.addBusinessDays('2024-03-01', 3);
  assert.equal(c.addBusinessDays('2024-03-01', 3), a);
  assert.equal(c.isBusinessDay('2024-03-02'), c.isBusinessDay('2024-03-02'));
});

test('businessDaysBetween a<b·a=b·a>b', () => {
  const c = makeCalendar();
  assert.equal(c.businessDaysBetween('2024-03-01', '2024-03-08'), 5); // a 다음 날부터 b까지
  assert.equal(c.businessDaysBetween('2024-03-02', '2024-03-04'), 1); // 토 → 월
  assert.equal(c.businessDaysBetween('2024-03-04', '2024-03-04'), 0);
  assert.equal(c.businessDaysBetween('2024-03-02', '2024-03-02'), 0); // 주말도 0
  assert.equal(c.businessDaysBetween('2024-03-08', '2024-03-01'), -5); // b부터 a 앞날까지
  assert.equal(c.businessDaysBetween('2024-03-04', '2024-03-02'), 0); // 토·일만 사이에 있음
  assert.equal(c.businessDaysBetween('2024-03-05', '2024-03-02'), -1); // 토..월 중 월만
  assert.equal(c.businessDaysBetween('2024-01-01', '2025-01-01'), 262);
  assert.equal(c.businessDaysBetween('2025-01-01', '2024-01-01'), -262);
});

test('businessDaysBetween 둘이 휴일', () => {
  const c = makeCalendar({ holidays: ['2024-03-05', '2024-03-12'] });
  assert.equal(c.businessDaysBetween('2024-03-05', '2024-03-12'), 4); // 6,7,8,11
  assert.equal(c.businessDaysBetween('2024-03-12', '2024-03-05'), -4);
  assert.equal(c.businessDaysBetween('2024-03-05', '2024-03-06'), 1);
  assert.ok(Object.is(c.businessDaysBetween('2024-03-06', '2024-03-05'), 0)); // -0 아님
  assert.equal(c.businessDaysBetween('2024-03-05', '2024-03-05'), 0);
});

test('next/prevBusinessDay 연말·윤년', () => {
  const c = makeCalendar({ holidays: ['2024-03-05'] });
  assert.equal(c.nextBusinessDay('2024-12-31'), '2025-01-01');
  assert.equal(c.prevBusinessDay('2025-01-01'), '2024-12-31');
  assert.equal(c.nextBusinessDay('2024-02-28'), '2024-02-29');
  assert.equal(c.nextBusinessDay('2024-02-29'), '2024-03-01');
  assert.equal(c.prevBusinessDay('2024-03-01'), '2024-02-29');
  assert.equal(c.nextBusinessDay('2024-03-01'), '2024-03-04'); // 금 → 월
  assert.equal(c.nextBusinessDay('2024-03-04'), '2024-03-06'); // 휴일 건너뜀
  assert.equal(c.prevBusinessDay('2024-03-06'), '2024-03-04');
  assert.equal(c.prevBusinessDay('2024-03-03'), '2024-03-01'); // 일 → 금
  const s = makeCalendar({ weekend: [] });
  assert.equal(s.nextBusinessDay('2100-02-28'), '2100-03-01');
  assert.equal(s.prevBusinessDay('2100-03-01'), '2100-02-28');
});

test('next/prevBusinessDay 범위 끝', () => {
  const c = makeCalendar();
  assert.equal(c.nextBusinessDay('1900-01-01'), '1900-01-02');
  assert.equal(c.prevBusinessDay('1900-01-02'), '1900-01-01');
  assert.throws(() => c.prevBusinessDay('1900-01-01'), RangeError);
  assert.equal(c.prevBusinessDay('2200-12-31'), '2200-12-30');
  assert.equal(c.nextBusinessDay('2200-12-30'), '2200-12-31');
  assert.throws(() => c.nextBusinessDay('2200-12-31'), RangeError);
  const h = makeCalendar({ holidays: ['1900-01-01'] });
  assert.throws(() => h.prevBusinessDay('1900-01-02'), RangeError);
});

test('monthEnd: 마지막 날이 주말·휴일', () => {
  const c = makeCalendar({ holidays: ['2024-04-30', '2024-08-30'] });
  assert.equal(c.monthEnd('2024-05-15'), '2024-05-31'); // 금, 영업일 그대로
  assert.equal(c.monthEnd('2024-03-10'), '2024-03-29'); // 31일 일요일
  assert.equal(c.monthEnd('2024-04-01'), '2024-04-29'); // 30일 휴일
  assert.equal(c.monthEnd('2024-08-31'), '2024-08-29'); // 토 + 앞날 휴일
  assert.equal(c.monthEnd('2024-02-01'), '2024-02-29'); // 윤년 2월
  assert.equal(c.monthEnd('2023-02-10'), '2023-02-28');
  assert.equal(c.monthEnd('2024-12-31'), '2024-12-31');
});

test('monthEnd: 범위 끝 달', () => {
  const c = makeCalendar();
  assert.equal(c.monthEnd('1900-01-01'), '1900-01-31');
  assert.equal(c.monthEnd('2200-12-01'), '2200-12-31');
});

test('monthEnd: 영업일이 없는 달은 RangeError', () => {
  const sat = ['2025-02-01', '2025-02-08', '2025-02-15', '2025-02-22'];
  const c = makeCalendar({ holidays: sat, weekend: [0, 1, 2, 3, 4, 5] });
  assert.throws(() => c.monthEnd('2025-02-10'), RangeError);
  assert.equal(c.monthEnd('2025-03-10'), '2025-03-29');
});

test('확장 함수도 날짜 형식·없는 날짜·연도 범위 오류를 따른다', () => {
  const c = makeCalendar();
  for (const bad of [null, undefined, '', '   ', 20240301, '2024-3-1', ' 2024-03-01', {}, '2024-02-30']) {
    assert.throws(() => c.businessDaysBetween(bad, '2024-03-01'), TypeError, String(bad));
    assert.throws(() => c.businessDaysBetween('2024-03-01', bad), TypeError, String(bad));
    assert.throws(() => c.nextBusinessDay(bad), TypeError, String(bad));
    assert.throws(() => c.prevBusinessDay(bad), TypeError, String(bad));
    assert.throws(() => c.monthEnd(bad), TypeError, String(bad));
  }
  assert.throws(() => c.businessDaysBetween('1899-12-31', '2024-03-01'), RangeError);
  assert.throws(() => c.businessDaysBetween('2024-03-01', '2201-01-01'), RangeError);
  assert.throws(() => c.nextBusinessDay('2201-01-01'), RangeError);
  assert.throws(() => c.prevBusinessDay('1899-12-31'), RangeError);
  assert.throws(() => c.monthEnd('2201-01-01'), RangeError);
});

test('확장 함수 반복 호출 결과 동일', () => {
  const c = makeCalendar({ holidays: ['2024-03-05'] });
  assert.equal(c.businessDaysBetween('2024-03-01', '2024-03-08'), c.businessDaysBetween('2024-03-01', '2024-03-08'));
  assert.equal(c.nextBusinessDay('2024-03-04'), c.nextBusinessDay('2024-03-04'));
  assert.equal(c.monthEnd('2024-03-04'), c.monthEnd('2024-03-04'));
});
