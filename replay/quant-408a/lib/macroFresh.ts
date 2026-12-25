// 지표(macro_series) 계열별 최신 기준일·평소 간격·멈춤 판정(순수 계산). 오늘 날짜는 인자로 받는다 — 테스트에서 바로 불러온다.
// 화면용 '들어왔나' 점검이지 신호 계산이 아니다. 기준일(ref_date)로만 판정하고 값은 읽지 않는다.
// SQL 문장은 여기 한 곳에만 두고 lib/status.ts가 그대로 실행한다(tests/db/70_macro_fresh.test.sql의 복사본과 문장 전체 비교).

/** 평소 간격을 재는 창(오늘 − 400일 ~ 오늘, 양 끝 포함) */
export const FRESH_WINDOW_DAYS = 400;
/** 멈춤 기준의 최소 일수 */
export const FRESH_MIN_LIMIT_DAYS = 14;
/** 멈춤 기준 = 평소 간격의 몇 배 */
export const FRESH_GAP_MULT = 3;

export const MACRO_FRESH_NOTE =
  `마지막 기준일이 평소 간격의 ${FRESH_GAP_MULT}배(최소 ${FRESH_MIN_LIMIT_DAYS}일)보다 오래되면 멈춤. ` +
  `최근 ${FRESH_WINDOW_DAYS}일 기록이 2개 미만(주기 모름)이거나 기준일을 읽을 수 없어도 멈춤으로 표시`;

/** DB 행. 숫자는 드라이버에 따라 문자열로 올 수 있다 */
export type MacroFreshRow = {
  series: string; source: string | null; last_ref: string | null;
  points: string | number | null; gap: string | number | null | undefined;
};
export type MacroFresh = {
  series: string; source: string | null; lastRef: string | null; ageDays: number | null;
  gapDays: number | null; limitDays: number | null; cadence: string; stale: boolean;
};

/**
 * 계열마다 한 행(series 순). $1 = KST 오늘. last_ref·source는 창과 무관하게(오늘까지) 구하고 points·gap만 창으로 구한다.
 * 계열 목록 s는 조건 없이 만든다: 창 밖이나 미래 기록뿐인 계열도 행이 남아 멈춤으로 보인다.
 */
export const MACRO_FRESH_SQL =
  'with s as (select distinct series from macro_series), ' +
  'l as (select distinct on (series) series, source, ref_date from macro_series where ref_date <= $1::date ' +
  'order by series, ref_date desc, source), ' +
  `p as (select distinct series, ref_date from macro_series where ref_date between $1::date - ${FRESH_WINDOW_DAYS} and $1::date), ` +
  'g as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as gap from p), ' +
  'a as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by gap) as gap from g group by series) ' +
  'select s.series, l.source, l.ref_date::text as last_ref, coalesce(a.points, 0) as points, a.gap ' +
  'from s left join l on l.series = s.series left join a on a.series = s.series order by s.series';

/** 평소 간격(일) → 주기 이름 */
export function cadenceLabel(gap: number | null): string {
  if (gap === null) return '주기 모름';
  if (gap <= 3) return '매일';
  if (gap <= 10) return '매주';
  if (gap <= 45) return '매달';
  return `약 ${Math.round(gap)}일마다`;
}

/** 유한한 양수(또는 그런 숫자 문자열)만 받는다. 그 밖은 모두 '모름'(null). 빈·공백 문자열은 Number가 0이라 걸러진다 */
export function parseGap(v: unknown): number | null {
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** 'YYYY-MM-DD' → UTC 자정부터 센 날 번호. 형식이 다르거나 없는 날짜면 null */
function dayNumber(v: unknown): number | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.toISOString().slice(0, 10) === v ? t.getTime() / 86_400_000 : null;
}

/** 계열 하나의 판정. 기준일이나 간격을 모르면 버리지 않고 멈춤으로 남긴다. */
export function judgeFresh(row: MacroFreshRow, today: string): MacroFresh {
  const gapDays = parseGap(row.gap);
  const limit = gapDays === null ? NaN : Math.max(FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT * Math.round(gapDays));
  const limitDays = Number.isFinite(limit) ? limit : null;
  const last = dayNumber(row.last_ref);
  const now = dayNumber(today);
  const ageDays = last === null || now === null || last > now ? null : now - last;
  return {
    series: row.series, source: row.source, lastRef: ageDays === null ? null : row.last_ref, ageDays,
    gapDays, limitDays, cadence: cadenceLabel(gapDays),
    stale: ageDays === null || limitDays === null || ageDays > limitDays,
  };
}

/** 모든 행을 판정해 멈춤 먼저, 그 안에서 series 오름차순으로 돌려준다(행을 버리지 않는다). */
export function buildMacroFresh(rows: MacroFreshRow[], today: string): MacroFresh[] {
  return rows.map((r) => judgeFresh(r, today)).sort((a, b) =>
    a.stale !== b.stale ? (a.stale ? -1 : 1) : a.series < b.series ? -1 : a.series > b.series ? 1 : 0);
}

/** 한 줄 요약. null = 조회 실패 */
export function macroSummary(macro: MacroFresh[] | null): string {
  if (macro === null) return '지표 날짜 확인 못 함';
  if (macro.length === 0) return '지표 기록이 없어요.';
  const k = macro.filter((m) => m.stale).length;
  return k === 0 ? `지표 ${macro.length}개 모두 제때` : `지표 ${macro.length}개 중 멈춤 ${k}개`;
}

/** 계열 한 줄 설명 */
export function macroLine(m: MacroFresh): string {
  if (m.lastRef === null) return '기준일 확인 못 함';
  return `마지막 ${m.lastRef} (${m.ageDays}일 전) · ${m.cadence}` + (m.limitDays === null ? '' : ` · 기준 ${m.limitDays}일`);
}
