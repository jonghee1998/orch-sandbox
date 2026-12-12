// 지표(macro_series) 계열별 최신 기준일·평소 간격·멈춤 판정(순수 계산). 오늘 날짜는 인자로 받는다 — 테스트에서 바로 불러온다.
// 화면용 '들어왔나' 점검이지 신호 계산이 아니다: 기준일(ref_date)만 보고 값(value)·발표일(release_date)은 판정에 쓰지 않는다.
// SQL 문장은 여기 한 곳에만 두고 lib/status.ts가 그대로 실행한다(tests/db/70_macro_fresh.test.sql의 복사본과 문장 전체 비교).

/** 평소 간격을 재는 창(오늘 포함, 오늘 − 400일부터) */
export const FRESH_WINDOW_DAYS = 400;
/** 멈춤 한도의 하한(일) */
export const FRESH_MIN_LIMIT_DAYS = 14;
/** 멈춤 한도 = 평소 간격 × 이 배수(하한 FRESH_MIN_LIMIT_DAYS) */
export const FRESH_GAP_MULT = 3;

/**
 * 계열마다 한 행: series, source(ref_date가 가장 늦은 행의 source), last_ref(ref_date ≤ 오늘 중 가장 늦은 날),
 * points(창 [오늘 − 400일, 오늘] 안의 서로 다른 ref_date 수), gap(창 안 이웃 ref_date 일수 차이의 중앙값, 점 2개 미만이면 null).
 * ref_date > 오늘인 행은 모두 뺀다. 한 ref_date에 release_date가 여러 개여도 한 번만 센다. $1 = KST 오늘 'YYYY-MM-DD'.
 */
export const MACRO_FRESH_SQL =
  'with d as (select distinct series, ref_date from macro_series where ref_date <= $1::date), ' +
  'l as (select series, max(ref_date) as last_ref from d group by series), ' +
  's as (select distinct on (series) series, source from macro_series where ref_date <= $1::date ' +
  'order by series, ref_date desc, release_date desc, source), ' +
  'w as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as diff from d ' +
  'where ref_date >= $1::date - ' + FRESH_WINDOW_DAYS + '), ' +
  'g as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by diff) as gap from w group by series) ' +
  'select l.series, s.source, l.last_ref::text as last_ref, coalesce(g.points, 0) as points, g.gap ' +
  'from l join s on s.series = l.series left join g on g.series = l.series order by l.series';

/** MACRO_FRESH_SQL 결과 행(드라이버에 따라 숫자가 문자열로 올 수 있다) */
export type MacroFreshRow = {
  series: string; source: string; last_ref: string; points: string | number; gap: string | number | null;
};
export type MacroFresh = {
  series: string; source: string; lastRef: string; ageDays: number;
  gapDays: number | null; limitDays: number | null; cadence: string; stale: boolean;
};

/** 테스트 비교용: $1을 날짜 리터럴로 바꾸고 공백을 한 칸으로 줄인다(실행에는 쓰지 않는다) */
export function sqlWithToday(q: string, today: string): string {
  return q.replace(/\$1/g, () => `'${today}'`).replace(/\s+/g, ' ').trim();
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD'의 UTC 자정 밀리초. 형식이 아니거나 없는 날짜(2030-02-30 등)면 null */
function dayMs(day: string): number | null {
  if (typeof day !== 'string' || !DAY_RE.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  return new Date(ms).toISOString().slice(0, 10) === day ? ms : null;
}

/** 평소 간격(일) → 주기 이름 */
export function cadenceLabel(gap: number | null): string {
  if (gap === null || !Number.isFinite(gap)) return '주기 모름';
  if (gap <= 3) return '매일';
  if (gap <= 10) return '매주';
  if (gap <= 45) return '매달';
  return `약 ${Math.round(gap)}일마다`;
}

/** 한 계열 판정: 나이 = 오늘 − 마지막 기준일(일). 간격을 모르면 멈춤, 아니면 나이 > max(14, 3 × round(간격))일 때 멈춤 */
export function judgeFresh(row: MacroFreshRow, today: string): MacroFresh {
  const t = dayMs(today);
  const l = dayMs(row.last_ref);
  const ageDays = t !== null && l !== null ? Math.round((t - l) / 86_400_000) : NaN;
  const g = row.gap === null || row.gap === undefined || row.gap === '' ? null : Number(row.gap);
  const gapDays = g !== null && Number.isFinite(g) && g > 0 ? g : null;
  const limitDays = gapDays === null ? null : Math.max(FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT * Math.round(gapDays));
  return {
    series: row.series, source: row.source, lastRef: row.last_ref, ageDays,
    gapDays, limitDays, cadence: cadenceLabel(gapDays),
    stale: limitDays === null ? true : ageDays > limitDays,
  };
}

/** 행 목록 → 판정 목록. last_ref가 올바른 'YYYY-MM-DD'가 아닌 행은 버린다. 멈춤 먼저, 그 안에서 series 오름차순 */
export function buildMacroFresh(rows: MacroFreshRow[], today: string): MacroFresh[] {
  return rows
    .filter((r) => r && typeof r.series === 'string' && dayMs(r.last_ref) !== null)
    .map((r) => judgeFresh(r, today))
    .sort((a, b) => (a.stale === b.stale ? (a.series < b.series ? -1 : a.series > b.series ? 1 : 0) : a.stale ? -1 : 1));
}
