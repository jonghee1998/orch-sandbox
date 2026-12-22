// 영업일 계산기. 날짜는 'YYYY-MM-DD' 문자열만 받고 UTC 기준 일수로 계산한다.
const DAY_MS = 86400000;
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;
const FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;

// 'YYYY-MM-DD' → 1970-01-01 기준 일수. 형식·없는 날짜는 TypeError, 연도 범위 밖은 RangeError.
function toDay(s) {
  if (typeof s !== 'string') throw new TypeError(`날짜는 'YYYY-MM-DD' 문자열이어야 합니다: ${String(s)}`);
  const m = FORMAT.exec(s);
  if (!m) throw new TypeError(`날짜 형식이 틀렸습니다: ${s}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < MIN_YEAR || y > MAX_YEAR) throw new RangeError(`연도는 ${MIN_YEAR}~${MAX_YEAR}만 지원합니다: ${s}`);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new TypeError(`없는 날짜입니다: ${s}`);
  }
  return ms / DAY_MS;
}

function toStr(day) {
  const dt = new Date(day * DAY_MS);
  const y = dt.getUTCFullYear();
  if (y < MIN_YEAR || y > MAX_YEAR) throw new RangeError(`결과가 ${MIN_YEAR}~${MAX_YEAR} 범위를 벗어납니다`);
  return dt.toISOString().slice(0, 10);
}

const MIN_DAY = Date.UTC(MIN_YEAR, 0, 1) / DAY_MS;
const MAX_DAY = Date.UTC(MAX_YEAR, 11, 31) / DAY_MS;

export function makeCalendar({ holidays = [], weekend = [0, 6] } = {}) {
  if (!Array.isArray(holidays)) throw new TypeError('holidays는 배열이어야 합니다');
  if (!Array.isArray(weekend)) throw new TypeError('weekend는 배열이어야 합니다');
  const holidaySet = new Set(holidays.map(toDay));
  for (const w of weekend) {
    if (!Number.isInteger(w) || w < 0 || w > 6) throw new TypeError(`weekend 값은 0~6 정수여야 합니다: ${String(w)}`);
  }
  const weekendSet = new Set(weekend);
  if (weekendSet.size === 7) throw new RangeError('weekend가 7개 모두면 영업일이 없습니다');

  // 1970-01-01은 목요일(4)
  const isBiz = (day) => !holidaySet.has(day) && !weekendSet.has((((day + 4) % 7) + 7) % 7);

  // 범위를 벗어나면 RangeError (n이 아주 커도 범위를 벗어나는 즉시 멈춘다)
  function step(day, dir) {
    do {
      day += dir;
      if (day < MIN_DAY || day > MAX_DAY) throw new RangeError(`결과가 ${MIN_YEAR}~${MAX_YEAR} 범위를 벗어납니다`);
    } while (!isBiz(day));
    return day;
  }

  function count(from, to) { // from..to 포함 영업일 수
    let c = 0;
    for (let d = from; d <= to; d++) if (isBiz(d)) c++;
    return c;
  }

  return {
    isBusinessDay(d) {
      return isBiz(toDay(d));
    },
    addBusinessDays(d, n) {
      let day = toDay(d);
      if (!Number.isInteger(n)) throw new TypeError(`n은 정수여야 합니다: ${String(n)}`);
      if (n === 0) return toStr(isBiz(day) ? day : step(day, 1));
      const dir = n > 0 ? 1 : -1;
      for (let i = Math.abs(n); i > 0; i--) day = step(day, dir);
      return toStr(day);
    },
    businessDaysBetween(a, b) {
      const da = toDay(a);
      const db = toDay(b);
      if (da <= db) return count(da + 1, db);
      const c = count(db, da - 1);
      return c === 0 ? 0 : -c; // -0 방지
    },
    nextBusinessDay(d) {
      return toStr(step(toDay(d), 1));
    },
    prevBusinessDay(d) {
      return toStr(step(toDay(d), -1));
    },
    monthEnd(d) {
      const day = toDay(d);
      const dt = new Date(day * DAY_MS);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth();
      const first = Date.UTC(y, m, 1) / DAY_MS;
      for (let x = Date.UTC(y, m + 1, 0) / DAY_MS; x >= first; x--) {
        if (isBiz(x)) return toStr(x);
      }
      throw new RangeError('그 달에는 영업일이 없습니다');
    },
  };
}
