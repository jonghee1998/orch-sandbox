// 지표(macro_series) 계열별 최신 기준일·평소 간격·멈춤 판정(순수 계산). 오늘 날짜는 인자로 받는다 — 테스트에서 바로 불러온다.
// 화면용 '들어왔나' 점검이지 신호 계산이 아니다. 기준일(ref_date)만 보고 수치·발표일은 읽지 않는다.
// SQL 문장은 여기 한 곳에만 두고 lib/status.ts가 그대로 실행한다(tests/db/70_macro_fresh.test.sql의 복사본과 문장 전체 비교).

/** 평소 간격을 재는 창(오늘에서 거꾸로 며칠 전까지) */
export const FRESH_WINDOW_DAYS = 400;
/** 멈춤 기준의 최소 일수(매일 계열이 연휴에 멈춤으로 보이지 않게) */
export const FRESH_MIN_LIMIT_DAYS = 14;
/** 평소 간격의 몇 배까지 기다리나 */
export const FRESH_GAP_MULT = 3;

/** DB 행. 숫자는 드라이버에 따라 글자로 올 수 있다 */
export type MacroFreshRow = {
  series: string; source: string; last_ref: string; points: string | number; gap: string | number | null;
};
export type MacroFresh = {
  series: string; source: string; lastRef: string; ageDays: number;
  /** 이웃 기준일 차이의 중앙값(일). null = 창 안 점이 2개 미만이라 모름 */
  gapDays: number | null; limitDays: number | null; cadence: string; stale: boolean;
};

/**
 * 계열마다 한 행: 가장 늦은 기준일(전체 기간)과 그 행의 source, 창 안 서로 다른 기준일 수, 이웃 간격의 중앙값. $1 = KST 오늘.
 * 오늘보다 뒤 기준일은 모두 뺀다. 창 안에 점이 없는 오래 멈춘 계열도 points 0으로 남는다.
 */
export const MACRO_FRESH_SQL =
  'with l as (select distinct on (series) series, source, ref_date from macro_series ' +
  'where ref_date <= $1::date order by series, ref_date desc, source), ' +
  'd as (select distinct series, ref_date from macro_series ' +
  `where ref_date between $1::date - ${FRESH_WINDOW_DAYS} and $1::date), ` +
  'g as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as days from d), ' +
  'w as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by days) as gap from g group by series) ' +
  'select l.series, l.source, l.ref_date::text as last_ref, coalesce(w.points, 0) as points, w.gap ' +
  'from l left join w on w.series = l.series order by l.series';

/** 'YYYY-MM-DD' → 1970-01-01부터의 일수(UTC 계산이라 시간대 영향 없음). 모양이 다르거나 없는 날짜면 NaN */
function dayNumber(day: unknown): number {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const [y, m, d] = day.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d);
  return new Date(t).toISOString().slice(0, 10) === day ? t / 86_400_000 : NaN;
}

export function cadenceLabel(gap: number | null): string {
  if (gap === null) return '주기 모름';
  if (gap <= 3) return '매일';
  if (gap <= 10) return '매주';
  if (gap <= 45) return '매달';
  return `약 ${Math.round(gap)}일마다`;
}

/** 멈춤 = 마지막 기준일이 max(최소 일수, 배수 × 평소 간격)보다 오래됨, 또는 간격을 모름. 못 읽은 숫자는 제때로 보지 않는다. */
export function judgeFresh(row: MacroFreshRow, today: string): MacroFresh {
  const ageDays = dayNumber(today) - dayNumber(row.last_ref);
  const n = row.gap === null ? NaN : Number(row.gap);
  const gapDays = Number.isFinite(n) && n > 0 ? n : null;
  const limitDays = gapDays === null ? null : Math.max(FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT * Math.round(gapDays));
  // 나이가 NaN·음수(오늘보다 뒤)면 제때라고 말할 수 없다
  const onTime = limitDays !== null && ageDays >= 0 && ageDays <= limitDays;
  return {
    series: row.series, source: row.source, lastRef: row.last_ref, ageDays,
    gapDays, limitDays, cadence: cadenceLabel(gapDays), stale: !onTime,
  };
}

/** 계열 목록: 멈춤 먼저, 그 안에서 series 오름차순. last_ref가 날짜가 아닌 행은 버린다. */
export function buildMacroFresh(rows: MacroFreshRow[], today: string): MacroFresh[] {
  return rows
    .filter((r) => !Number.isNaN(dayNumber(r.last_ref)))
    .map((r) => judgeFresh(r, today))
    .sort((a, b) => Number(b.stale) - Number(a.stale) || (a.series < b.series ? -1 : a.series > b.series ? 1 : 0));
}
