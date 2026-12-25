// 지표(macro_series)마다 마지막 기준일과 멈춤 판정(순수 계산). 오늘 날짜는 인자로 받는다 — 테스트에서 바로 불러온다.
// SQL 문장은 여기 한 곳에만 두고 lib/status.ts가 그대로 실행한다. 지표 값(value)은 읽지 않는다.

/** 평소 간격을 재는 창(오늘부터 며칠 전까지) */
export const MACRO_WINDOW = 400;
/** 멈춤 기준 = 평소 간격의 3배, 최소 14일 */
export const MACRO_LIMIT_TIMES = 3;
export const MACRO_LIMIT_MIN = 14;

/** 조회 한 줄 = 지표 하나. last = 오늘까지의 마지막 기준일(창 밖이어도), days = 창 안 기준일 */
export type MacroRow = { series: string; last: string | null; days: string[] | null };
export type MacroFresh = {
  series: string; stopped: boolean;
  /** 마지막 기준일과 며칠 전인지. 기준일을 못 읽으면 null */
  last: string | null; age: number | null;
  /** 평소 간격(일)과 멈춤 기준(일). 창 안 기록이 2개 미만이면 null */
  gap: number | null; limit: number | null;
};

/** 지표마다 마지막 기준일과 최근 기준일 목록. 창 밖에서 멈춘 지표도 빠지지 않는다. $1=today */
export const MACRO_DAYS_SQL =
  'select series, (max(ref_date) filter (where ref_date <= $1::date))::text as last, ' +
  `array_agg(distinct ref_date::text) filter (where ref_date between $1::date - ${MACRO_WINDOW} and $1::date) as days ` +
  'from macro_series group by series';

/** 'YYYY-MM-DD' → 날 번호. 날짜로 못 읽으면 null */
function dayNo(day: string | null): number | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(day);
  return Number.isNaN(ms) ? null : ms / 86400e3;
}

/** 이웃 기준일 차이의 중앙값. 같은 기준일은 한 번만, 오늘보다 뒤와 창 밖은 뺀다. 2개 미만이면 null */
function usualGap(days: string[], now: number): number | null {
  const nos = [...new Set(days.map(dayNo))]
    .filter((n): n is number => n !== null && n <= now && n >= now - MACRO_WINDOW).sort((a, b) => a - b);
  if (nos.length < 2) return null;
  const gaps = nos.slice(1).map((n, i) => n - nos[i]).sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  return gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}

/** 지표별 판정. 멈춘 것 먼저, 그 안에서 이름 순. 주기나 기준일을 모르면 멈춤으로 본다 */
export function judgeMacro(rows: MacroRow[], today: string): MacroFresh[] {
  const now = dayNo(today)!;
  return rows.map(({ series, last, days }): MacroFresh => {
    const n = dayNo(last);
    if (n === null) return { series, stopped: true, last: null, age: null, gap: null, limit: null };
    const age = now - n;
    const gap = usualGap(days ?? [], now);
    if (gap === null) return { series, stopped: true, last, age, gap: null, limit: null };
    const limit = Math.max(MACRO_LIMIT_MIN, Math.floor(gap * MACRO_LIMIT_TIMES));
    return { series, stopped: age > limit, last, age, gap, limit };
  }).sort((a, b) => Number(b.stopped) - Number(a.stopped) || (a.series < b.series ? -1 : 1));
}

function gapLabel(gap: number): string {
  if (gap === 1) return '매일';
  if (gap === 7) return '매주';
  if (gap >= 28 && gap <= 31) return '매월';
  return `약 ${Math.round(gap)}일마다`;
}

/** 지표 한 줄 */
export function macroLabel(m: MacroFresh): string {
  if (m.last === null) return '기준일 확인 못 함';
  return `마지막 ${m.last} (${m.age}일 전) · ` + (m.gap === null ? '주기 모름' : `${gapLabel(m.gap)} · 기준 ${m.limit}일`);
}

/** 카드 맨 위 한 줄. null = 조회 실패 */
export function macroSummary(list: MacroFresh[] | null): string {
  if (list === null) return '지표 날짜 확인 못 함';
  if (list.length === 0) return '지표 기록이 없어요.';
  const stopped = list.filter((m) => m.stopped).length;
  return stopped === 0 ? `지표 ${list.length}개 모두 제때` : `지표 ${list.length}개 중 멈춤 ${stopped}개`;
}
