// 지표(macro_series) 계열별 최신 기준일·멈춤 판정(순수 계산). 오늘 날짜는 인자로 받는다 — 테스트에서 바로 불러온다.
// 화면용 '들어왔나' 점검이지 신호 계산이 아니다: 기준일(ref_date)만 보고 지표 수치와 발표일은 읽지 않는다.
// 모르는 것(기준일·주기)은 늘 멈춤 쪽이다.
// SQL 문장은 여기 한 곳에만 두고 lib/status.ts가 그대로 실행한다(tests/db/70_macro_fresh.test.sql의 복사본과 문장 전체 비교).

/** 평소 간격을 재는 창(오늘에서 거꾸로 며칠) */
export const FRESH_WINDOW_DAYS = 400;
/** 멈춤 한도의 최솟값(일) */
export const FRESH_MIN_LIMIT_DAYS = 14;
/** 멈춤 한도 = 평소 간격의 몇 배 */
export const FRESH_GAP_MULT = 3;

/** MACRO_FRESH_SQL 결과 행. 숫자는 드라이버에 따라 글자로 올 수 있다 */
export type MacroFreshRow = {
  series: string; source: string | null; last_ref: string | null; points: string | number; gap: string | number | null;
};
export type MacroFresh = {
  series: string;
  /** DB가 null이면 '' */
  source: string;
  /** 마지막 기준일과 나이(일). 날짜를 모르면 둘 다 null */
  lastRef: string | null; ageDays: number | null;
  /** 평소 간격(이웃 기준일 차이의 중앙값)과 멈춤 한도. 주기를 모르면 둘 다 null */
  gapDays: number | null; limitDays: number | null;
  cadence: string; stale: boolean;
};

/**
 * 계열마다 한 행. $1 = KST 오늘. 오늘 뒤 기준일은 빼고, 같은 기준일은 한 번만 센다(첫 발표·고친 발표가 여러 줄일 수 있다).
 * 계열 목록(s)은 조건 없이 뽑아, 창보다 오래됐거나 오늘 뒤 행만 있는 계열도 빠지지 않는다.
 */
export const MACRO_FRESH_SQL =
  'with s as (select distinct series from macro_series), ' +
  'r as (select distinct on (series, ref_date) series, ref_date, source from macro_series ' +
  'where ref_date <= $1::date order by series, ref_date, source), ' +
  "l as (select distinct on (series) series, source, to_char(ref_date, 'YYYY-MM-DD') as last_ref from r order by series, ref_date desc), " +
  'd as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as diff from r ' +
  `where ref_date >= $1::date - ${FRESH_WINDOW_DAYS}), ` +
  'g as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by diff) as gap from d group by series) ' +
  'select s.series, l.source, l.last_ref, coalesce(g.points, 0) as points, g.gap ' +
  'from s left join l on l.series = s.series left join g on g.series = s.series order by s.series';

/** 테스트 비교용: $1을 날짜 리터럴로 바꾸고 공백을 한 칸으로 줄인다(실행에는 쓰지 않는다) */
export function freshSqlWithToday(q: string, today: string): string {
  return q.replace(/\$1/g, () => `'${today}'`).replace(/\s+/g, ' ').trim();
}

/** 'YYYY-MM-DD' → UTC 날 번호. 형식이 다르거나 없는 날짜면 null */
function dayNumber(day: string | null): number | null {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.toISOString().slice(0, 10) === day ? at.getTime() / 86_400_000 : null;
}

/** DB의 간격 → 양수. 비었거나 숫자가 아니거나 0 이하면 null(주기 모름) */
function toGap(gap: string | number | null): number | null {
  const n = Number(gap ?? NaN);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function cadenceLabel(gap: number | null): string {
  if (gap === null || !Number.isFinite(gap) || gap <= 0) return '주기 모름';
  if (gap <= 3) return '매일';
  if (gap <= 10) return '매주';
  if (gap <= 45) return '매달';
  return `약 ${Math.round(gap)}일마다`;
}

/** 멈춤 = 나이(오늘 − 마지막 기준일)가 한도보다 큼. 기준일(없음·오늘보다 뒤)이나 주기를 모르면 멈춤 */
export function judgeFresh(row: MacroFreshRow, today: string): MacroFresh {
  const last = dayNumber(row.last_ref);
  const now = dayNumber(today);
  const ageDays = last === null || now === null || last > now ? null : now - last;
  const gapDays = toGap(row.gap);
  const limitDays = gapDays === null ? null : Math.max(FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT * Math.round(gapDays));
  return {
    series: row.series, source: row.source ?? '', lastRef: ageDays === null ? null : row.last_ref, ageDays, gapDays, limitDays,
    cadence: cadenceLabel(gapDays),
    stale: ageDays === null || limitDays === null || ageDays > limitDays,
  };
}

/** 화면 기준 설명 글 */
export const MACRO_FRESH_NOTE =
  `마지막 기준일이 평소 간격의 ${FRESH_GAP_MULT}배(최소 ${FRESH_MIN_LIMIT_DAYS}일)보다 오래됐거나, 최근 ${FRESH_WINDOW_DAYS}일 기록이 2개 미만이라 주기를 모르면 멈춤`;

/** 화면 한 줄 요약. null = 읽지 못함 */
export function macroSummary(list: MacroFresh[] | null): string {
  if (list === null) return '지표 날짜 확인 못 함';
  if (list.length === 0) return '지표 기록이 없어요.';
  const k = list.filter((x) => x.stale).length;
  return k === 0 ? `지표 ${list.length}개 모두 제때` : `지표 ${list.length}개 중 멈춤 ${k}개`;
}

/** 계열 둘째 줄(멈춤 글자는 화면이 붙인다) */
export function macroLine(x: MacroFresh): string {
  const head = x.lastRef !== null ? `마지막 ${x.lastRef} (${x.ageDays}일 전) · ${x.cadence}` : `마지막 기준일 모름 · ${x.cadence}`;
  return x.limitDays !== null ? `${head} · 기준 ${x.limitDays}일` : head;
}

/** 멈춘 계열 먼저, 그 안에서 이름순. 행은 버리지 않는다(모르는 계열도 멈춤으로 남는다) */
export function buildMacroFresh(rows: MacroFreshRow[], today: string): MacroFresh[] {
  return rows
    .map((r) => judgeFresh(r, today))
    .sort((a, b) => Number(b.stale) - Number(a.stale) || (a.series < b.series ? -1 : b.series < a.series ? 1 : 0));
}
