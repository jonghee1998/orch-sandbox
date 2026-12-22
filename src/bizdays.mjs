// 영업일 계산기. 날짜는 'YYYY-MM-DD' 문자열, 계산은 UTC.
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;
const DAY_MS = 86400000;
// 1900~2200 사이의 영업일 수는 이보다 클 수 없다(약 110,000일). 무한·거대 반복 방지.
const MAX_STEPS = 120000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// 'YYYY-MM-DD' → UTC 자정 밀리초. 형식·없는 날짜 TypeError, 연도 범위 RangeError.
export function parseDate(s) {
  if (typeof s !== 'string') throw new TypeError(`날짜는 'YYYY-MM-DD' 문자열이어야 합니다: ${String(s)}`);
  const m = DATE_RE.exec(s);
  if (!m) throw new TypeError(`날짜 형식이 틀렸습니다: ${s}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d);
  t.setUTCHours(0, 0, 0, 0);
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) {
    throw new TypeError(`없는 날짜입니다: ${s}`);
  }
  checkYear(y);
  return t.getTime();
}

export function checkYear(y) {
  if (y < MIN_YEAR || y > MAX_YEAR) throw new RangeError(`연도는 ${MIN_YEAR}~${MAX_YEAR}만 지원합니다: ${y}`);
}

export function formatDate(ms) {
  const t = new Date(ms);
  checkYear(t.getUTCFullYear());
  const p = (n, w) => String(n).padStart(w, '0');
  return `${p(t.getUTCFullYear(), 4)}-${p(t.getUTCMonth() + 1, 2)}-${p(t.getUTCDate(), 2)}`;
}

export function makeCalendar({ holidays = [], weekend = [0, 6] } = {}) {
  if (!Array.isArray(holidays)) throw new TypeError('holidays는 배열이어야 합니다');
  if (!Array.isArray(weekend)) throw new TypeError('weekend는 배열이어야 합니다');
  const holidaySet = new Set(holidays.map((h) => parseDate(h)));
  for (const w of weekend) {
    if (!Number.isInteger(w) || w < 0 || w > 6) throw new TypeError(`weekend 값은 0~6 정수여야 합니다: ${String(w)}`);
  }
  const weekendSet = new Set(weekend);
  if (weekendSet.size === 7) throw new RangeError('weekend가 7개 모두면 영업일이 없습니다');

  const isBizMs = (ms) => !weekendSet.has(new Date(ms).getUTCDay()) && !holidaySet.has(ms);

  function isBusinessDay(d) {
    return isBizMs(parseDate(d));
  }

  function addBusinessDays(d, n) {
    let ms = parseDate(d);
    if (!Number.isInteger(n)) throw new TypeError(`n은 정수여야 합니다: ${String(n)}`);
    if (Math.abs(n) > MAX_STEPS) throw new RangeError(`n이 범위를 벗어납니다: ${n}`);
    if (n === 0) {
      while (!isBizMs(ms)) ms = stepMs(ms, 1);
      return formatDate(ms);
    }
    const dir = n > 0 ? 1 : -1;
    for (let left = Math.abs(n); left > 0; ) {
      ms = stepMs(ms, dir);
      if (isBizMs(ms)) left--;
    }
    return formatDate(ms);
  }

  // from부터 to까지(양 끝 포함, from <= to) 영업일 수.
  function countMs(from, to) {
    let c = 0;
    for (let ms = from; ms <= to; ms += DAY_MS) if (isBizMs(ms)) c++;
    return c;
  }

  function businessDaysBetween(a, b) {
    const x = parseDate(a);
    const y = parseDate(b);
    if (x === y) return 0;
    if (x < y) return countMs(x + DAY_MS, y);
    const c = countMs(y, x - DAY_MS);
    return c === 0 ? 0 : -c; // -0 방지
  }

  function nextBusinessDay(d) {
    let ms = parseDate(d);
    do ms = stepMs(ms, 1);
    while (!isBizMs(ms));
    return formatDate(ms);
  }

  function prevBusinessDay(d) {
    let ms = parseDate(d);
    do ms = stepMs(ms, -1);
    while (!isBizMs(ms));
    return formatDate(ms);
  }

  function monthEnd(d) {
    const start = parseDate(d);
    const t = new Date(start);
    const y = t.getUTCFullYear();
    const mo = t.getUTCMonth();
    const last = new Date(0);
    last.setUTCFullYear(y, mo + 1, 0);
    last.setUTCHours(0, 0, 0, 0);
    for (let ms = last.getTime(); new Date(ms).getUTCMonth() === mo; ms -= DAY_MS) {
      if (isBizMs(ms)) return formatDate(ms);
    }
    throw new RangeError(`그 달에 영업일이 없습니다: ${d}`);
  }

  return { isBusinessDay, addBusinessDays, businessDaysBetween, nextBusinessDay, prevBusinessDay, monthEnd };
}

// 하루씩 이동. 연도 범위를 벗어나면 RangeError.
function stepMs(ms, dir) {
  const next = ms + dir * DAY_MS;
  checkYear(new Date(next).getUTCFullYear());
  return next;
}
