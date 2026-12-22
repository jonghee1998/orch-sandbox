// 영업일 계산기. 날짜는 'YYYY-MM-DD' 문자열, 계산은 UTC 일 번호로만 한다.
const DAY_MS = 86400000;
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;
const FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;

// 'YYYY-MM-DD' → 1970-01-01 기준 일 번호. 형식·없는 날짜 TypeError, 연도 범위 RangeError.
function parseDay(s) {
  if (typeof s !== 'string') throw new TypeError(`날짜는 'YYYY-MM-DD' 문자열이어야 합니다: ${String(s)}`);
  const m = FORMAT.exec(s);
  if (!m) throw new TypeError(`날짜 형식 오류: ${s}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < MIN_YEAR || y > MAX_YEAR) throw new RangeError(`연도는 ${MIN_YEAR}~${MAX_YEAR}만 허용: ${s}`);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    throw new TypeError(`없는 날짜: ${s}`);
  }
  return ms / DAY_MS;
}

const MIN_DAY = Date.UTC(MIN_YEAR, 0, 1) / DAY_MS;
const MAX_DAY = Date.UTC(MAX_YEAR, 11, 31) / DAY_MS;

// 호출 전에 day가 범위 안임을 보장한다(parseDay 또는 step이 검사)
function format(day) {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function makeCalendar({ holidays = [], weekend = [0, 6] } = {}) {
  if (!Array.isArray(holidays)) throw new TypeError('holidays는 배열이어야 합니다');
  if (!Array.isArray(weekend)) throw new TypeError('weekend는 배열이어야 합니다');
  // Array.from은 빈 슬롯도 undefined로 순회해 parseDay가 TypeError를 낸다(map은 건너뜀)
  const holidaySet = new Set(Array.from(holidays, parseDay));
  for (const w of weekend) {
    if (!Number.isInteger(w) || w < 0 || w > 6) throw new TypeError(`weekend 값은 0~6 정수: ${String(w)}`);
  }
  const weekendSet = new Set(weekend);
  if (weekendSet.size === 7) throw new RangeError('weekend가 7개 모두면 영업일이 없습니다');

  // 1970-01-01(목, 4) 기준 요일
  const weekday = (day) => (((day + 4) % 7) + 7) % 7;
  const isBiz = (day) => !weekendSet.has(weekday(day)) && !holidaySet.has(day);

  // 다음(dir=1)/이전(dir=-1) 영업일 일 번호. 범위를 벗어나면 RangeError.
  function step(day, dir) {
    let cur = day;
    do {
      cur += dir;
      if (cur < MIN_DAY || cur > MAX_DAY) throw new RangeError(`결과가 ${MIN_YEAR}~${MAX_YEAR}년 범위를 벗어남`);
    } while (!isBiz(cur));
    return cur;
  }

  // (from, to] 구간 영업일 수 (from < to)
  function countAfter(from, to) {
    let n = 0;
    for (let x = from + 1; x <= to; x++) if (isBiz(x)) n++;
    return n;
  }

  return {
    isBusinessDay(d) {
      return isBiz(parseDay(d));
    },
    addBusinessDays(d, n) {
      let cur = parseDay(d);
      if (!Number.isInteger(n)) throw new TypeError(`n은 정수여야 합니다: ${String(n)}`);
      if (n === 0) return format(isBiz(cur) ? cur : step(cur, 1));
      const dir = n > 0 ? 1 : -1;
      for (let i = Math.abs(n); i > 0; i--) cur = step(cur, dir);
      return format(cur);
    },
    businessDaysBetween(a, b) {
      const x = parseDay(a);
      const y = parseDay(b);
      if (x === y) return 0;
      if (x < y) return countAfter(x, y);
      // a > b: -(b부터 a 앞날까지) = -(b-1 다음날부터 a-1까지)
      const n = countAfter(y - 1, x - 1);
      return n === 0 ? 0 : -n; // -0 방지
    },
    nextBusinessDay(d) {
      return format(step(parseDay(d), 1));
    },
    prevBusinessDay(d) {
      return format(step(parseDay(d), -1));
    },
    monthEnd(d) {
      const day = parseDay(d);
      const dt = new Date(day * DAY_MS);
      const y = dt.getUTCFullYear();
      const mo = dt.getUTCMonth();
      const first = Date.UTC(y, mo, 1) / DAY_MS;
      for (let x = Date.UTC(y, mo + 1, 0) / DAY_MS; x >= first; x--) {
        if (isBiz(x)) return format(x);
      }
      throw new RangeError('그 달에는 영업일이 없습니다');
    },
  };
}
