// 영업일 계산기. 날짜는 'YYYY-MM-DD' 문자열, 내부 계산은 UTC 일수(에포크 기준)로 한다.
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;
const DAY_MS = 86400000;
const FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;

// 'YYYY-MM-DD' → UTC 일수. 형식·없는 날짜는 TypeError, 연도 범위 밖은 RangeError.
function toDay(s) {
  if (typeof s !== "string") throw new TypeError(`날짜는 'YYYY-MM-DD' 문자열이어야 합니다: ${String(s)}`);
  const m = FORMAT.exec(s);
  if (!m) throw new TypeError(`날짜 형식이 틀립니다: ${s}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  // 존재 여부는 월별 일수로 직접 판정한다(Date.UTC는 0~99년을 1900년대로 바꾼다).
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (mo < 1 || mo > 12 || d < 1 || d > dim[mo - 1]) throw new TypeError(`없는 날짜입니다: ${s}`);
  if (y < MIN_YEAR || y > MAX_YEAR) throw new RangeError(`연도는 ${MIN_YEAR}~${MAX_YEAR}만 가능합니다: ${s}`);
  return Date.UTC(y, mo - 1, d) / DAY_MS;
}

const MIN_DAY = Date.UTC(MIN_YEAR, 0, 1) / DAY_MS;
const MAX_DAY = Date.UTC(MAX_YEAR, 11, 31) / DAY_MS;

function fromDay(n) {
  if (n < MIN_DAY || n > MAX_DAY) throw new RangeError("계산 결과가 연도 범위(1900~2200)를 벗어납니다");
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

const weekdayOf = (day) => (((day + 4) % 7) + 7) % 7; // 1970-01-01은 목요일(4)

export function makeCalendar({ holidays = [], weekend = [0, 6] } = {}) {
  if (!Array.isArray(holidays)) throw new TypeError("holidays는 배열이어야 합니다");
  if (!Array.isArray(weekend)) throw new TypeError("weekend는 배열이어야 합니다");
  const holidaySet = new Set(holidays.map(toDay));
  for (const w of weekend) {
    if (!Number.isInteger(w) || w < 0 || w > 6) throw new TypeError(`weekend 값은 0~6 정수여야 합니다: ${String(w)}`);
  }
  const weekendSet = new Set(weekend);
  if (weekendSet.size >= 7) throw new RangeError("weekend가 7개 모두일 수 없습니다");

  const bizDay = (day) => !weekendSet.has(weekdayOf(day)) && !holidaySet.has(day);

  // day에서 dir 방향으로 한 칸씩 가며 영업일을 만날 때까지(시작일 제외) 간다.
  function step(day, dir) {
    let x = day;
    do {
      x += dir;
      fromDay(x); // 범위 검사
    } while (!bizDay(x));
    return x;
  }

  function addDays(d, n) {
    let day = toDay(d);
    if (!Number.isInteger(n)) throw new TypeError(`n은 정수여야 합니다: ${String(n)}`);
    if (n === 0) return fromDay(bizDay(day) ? day : step(day, 1));
    const dir = n > 0 ? 1 : -1;
    for (let i = Math.abs(n); i > 0; i--) day = step(day, dir);
    return fromDay(day);
  }

  function between(a, b) {
    const da = toDay(a);
    const db = toDay(b);
    let count = 0;
    if (da <= db) {
      for (let x = da + 1; x <= db; x++) if (bizDay(x)) count++;
      return count;
    }
    for (let x = db; x < da; x++) if (bizDay(x)) count++;
    return count === 0 ? 0 : -count;
  }

  function monthEnd(d) {
    const day = toDay(d);
    const dt = new Date(day * DAY_MS);
    const y = dt.getUTCFullYear();
    const mo = dt.getUTCMonth();
    const last = Date.UTC(y, mo + 1, 0) / DAY_MS;
    const first = Date.UTC(y, mo, 1) / DAY_MS;
    for (let x = last; x >= first; x--) if (bizDay(x)) return fromDay(x);
    throw new RangeError("그 달에는 영업일이 없습니다");
  }

  return {
    isBusinessDay: (d) => bizDay(toDay(d)),
    addBusinessDays: addDays,
    businessDaysBetween: between,
    nextBusinessDay: (d) => fromDay(step(toDay(d), 1)),
    prevBusinessDay: (d) => fromDay(step(toDay(d), -1)),
    monthEnd,
  };
}
