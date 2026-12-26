// 지표(macro_series)마다 마지막 기준일과 멈춤 판정(순수 계산). 값(value)은 읽지 않는다. 오늘은 인자로 받는다.
import { addDays } from './streak.ts';

/** 평소 간격을 재는 기간(오늘 포함 앞 400일) */
export const MACRO_WINDOW = 400;
/** 멈춤 기준 = 평소 간격의 3배, 최소 14일 */
export const MACRO_MIN_LIMIT = 14;

/** 지표별 마지막 기준일(오늘 이전, 전체 기간)과 최근 400일 기준일 목록. $1=since, $2=today. 값 열은 가져오지 않는다 */
export const MACRO_DATES_SQL =
  'select series, (max(ref_date) filter (where ref_date <= $2::date))::text as last, ' +
  '(array_agg(distinct ref_date::text) filter (where ref_date between $1::date and $2::date)) as dates ' +
  'from macro_series group by series';

export type MacroRow = { series: string; last: string | null; dates: string[] | null };
export type MacroFresh = {
  series: string; last: string | null; daysAgo: number | null;
  /** 평소 간격(일), 모르면 null */ interval: number | null; limit: number | null; stale: boolean; label: string;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ok = (s: unknown): s is string => typeof s === 'string' && DAY.test(s) && !Number.isNaN(Date.parse(s));
const num = (s: string) => Math.round(Date.parse(s) / 86400e3);

export const macroWindow = (today: string) => ({ since: addDays(today, -(MACRO_WINDOW - 1)), today });

export function judgeMacro(row: MacroRow, today: string): MacroFresh {
  const { since } = macroWindow(today);
  const last = ok(row.last) && row.last <= today ? row.last : null;
  const ds = [...new Set((row.dates ?? []).filter((d) => ok(d) && d >= since && d <= today))].sort();
  let interval: number | null = null;
  if (ds.length >= 2) {
    const g: number[] = [];
    for (let i = 1; i < ds.length; i++) g.push(num(ds[i]) - num(ds[i - 1]));
    g.sort((a, b) => a - b);
    const m = g.length >> 1;
    interval = g.length % 2 ? g[m] : (g[m - 1] + g[m]) / 2;
  }
  if (!last) return { series: row.series, last: null, daysAgo: null, interval, limit: null, stale: true, label: '기준일 확인 못 함' };
  const daysAgo = num(today) - num(last);
  const head = '마지막 ' + last + ' (' + daysAgo + '일 전)';
  if (interval === null) return { series: row.series, last, daysAgo, interval, limit: null, stale: true, label: head + ' · 주기 모름' };
  const limit = Math.max(MACRO_MIN_LIMIT, interval * 3);
  const every = interval === 1 ? '매일' : interval === 7 ? '매주' : +interval.toFixed(1) + '일마다';
  return { series: row.series, last, daysAgo, interval, limit, stale: daysAgo > limit, label: head + ' · ' + every + ' · 기준 ' + +limit.toFixed(1) + '일' };
}

/** 멈춘 것 먼저, 그 안에서 이름 순 */
export function judgeAllMacro(rows: MacroRow[], today: string): MacroFresh[] {
  return rows.map((r) => judgeMacro(r, today)).sort((a, b) => Number(b.stale) - Number(a.stale) || (a.series < b.series ? -1 : a.series > b.series ? 1 : 0));
}

export function macroSummary(list: MacroFresh[]): string {
  const n = list.filter((x) => x.stale).length;
  return n === 0 ? '지표 ' + list.length + '개 모두 제때' : '지표 ' + list.length + '개 중 멈춤 ' + n + '개';
}
