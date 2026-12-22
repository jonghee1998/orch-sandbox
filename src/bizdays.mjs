// 영업일 계산기. 날짜는 'YYYY-MM-DD' 문자열, 계산은 UTC 기준.

export const MIN_YEAR = 1900;
export const MAX_YEAR = 2200;
const DAY_MS = 86400000;

// 'YYYY-MM-DD' → UTC 자정 기준 일수(에포크부터). 형식·없는 날짜는 TypeError, 연도 밖은 RangeError.
export function parseDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new TypeError(`날짜 형식이 틀렸습니다(YYYY-MM-DD): ${String(s)}`);
  }
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  dt.setUTCHours(0, 0, 0, 0);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new TypeError(`없는 날짜입니다: ${s}`);
  }
  if (y < MIN_YEAR || y > MAX_YEAR) {
    throw new RangeError(`연도는 ${MIN_YEAR}~${MAX_YEAR}만 허용합니다: ${s}`);
  }
  return Math.round(dt.getTime() / DAY_MS);
}

// 일수 → 'YYYY-MM-DD'. 연도 범위 밖이면 RangeError.
export function formatDay(day) {
  const dt = new Date(day * DAY_MS);
  const y = dt.getUTCFullYear();
  if (y < MIN_YEAR || y > MAX_YEAR) {
    throw new RangeError(`연도는 ${MIN_YEAR}~${MAX_YEAR}만 허용합니다`);
  }
  const p = (n, w) => String(n).padStart(w, '0');
  return `${p(y, 4)}-${p(dt.getUTCMonth() + 1, 2)}-${p(dt.getUTCDate(), 2)}`;
}

// 일수의 요일(0=일 ~ 6=토).
export function weekdayOf(day) {
  return new Date(day * DAY_MS).getUTCDay();
}

export function makeCalendar({ holidays = [], weekend = [0, 6] } = {}) {
  if (!Array.isArray(holidays)) throw new TypeError('holidays는 목록이어야 합니다');
  if (!Array.isArray(weekend)) throw new TypeError('weekend는 목록이어야 합니다');
  const holidaySet = new Set(holidays.map(parseDate));
  for (const w of weekend) {
    if (!Number.isInteger(w)) throw new TypeError(`weekend 값은 정수여야 합니다: ${String(w)}`);
    if (w < 0 || w > 6) throw new RangeError(`weekend 값은 0~6이어야 합니다: ${w}`);
  }
  const weekendSet = new Set(weekend);
  if (weekendSet.size >= 7) throw new RangeError('weekend를 7개 모두 지정할 수 없습니다');

  const isBizDay = (day) => !weekendSet.has(weekdayOf(day)) && !holidaySet.has(day);

  return {
    isBusinessDay(d) {
      return isBizDay(parseDate(d));
    },
    addBusinessDays(d, n) {
      let day = parseDate(d);
      if (!Number.isInteger(n)) throw new TypeError(`n은 정수여야 합니다: ${String(n)}`);
      const minDay = parseDate(`${MIN_YEAR}-01-01`);
      const maxDay = parseDate(`${MAX_YEAR}-12-31`);
      const step = n < 0 ? -1 : 1;
      if (n === 0) {
        while (!isBizDay(day)) {
          day += 1;
          if (day > maxDay) throw new RangeError('결과가 연도 범위를 벗어났습니다');
        }
        return formatDay(day);
      }
      for (let left = Math.abs(n); left > 0; ) {
        day += step;
        if (day < minDay || day > maxDay) throw new RangeError('결과가 연도 범위를 벗어났습니다');
        if (isBizDay(day)) left -= 1;
      }
      return formatDay(day);
    },
    // a 다음 날부터 b까지(b 포함) 영업일 수. a > b면 -(b부터 a 앞날까지 수).
    businessDaysBetween(a, b) {
      const da = parseDate(a);
      const db = parseDate(b);
      let count = 0;
      if (da <= db) {
        for (let x = da + 1; x <= db; x++) if (isBizDay(x)) count++;
        return count;
      }
      for (let x = db; x < da; x++) if (isBizDay(x)) count++;
      return count === 0 ? 0 : -count;
    },
    nextBusinessDay(d) {
      let day = parseDate(d);
      const maxDay = parseDate(`${MAX_YEAR}-12-31`);
      do {
        day += 1;
        if (day > maxDay) throw new RangeError('결과가 연도 범위를 벗어났습니다');
      } while (!isBizDay(day));
      return formatDay(day);
    },
    prevBusinessDay(d) {
      let day = parseDate(d);
      const minDay = parseDate(`${MIN_YEAR}-01-01`);
      do {
        day -= 1;
        if (day < minDay) throw new RangeError('결과가 연도 범위를 벗어났습니다');
      } while (!isBizDay(day));
      return formatDay(day);
    },
    // 그 달 마지막 영업일. 영업일이 없으면 RangeError.
    monthEnd(d) {
      const day = parseDate(d);
      const dt = new Date(day * DAY_MS);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth();
      const first = Math.round(Date.UTC(y, m, 1) / DAY_MS);
      const last = Math.round(Date.UTC(y, m + 1, 1) / DAY_MS) - 1;
      for (let x = last; x >= first; x--) if (isBizDay(x)) return formatDay(x);
      throw new RangeError('그 달에 영업일이 없습니다');
    },
  };
}
