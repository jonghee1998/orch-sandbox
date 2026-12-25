// 지표(macro_series)마다 마지막 기준일과 멈춤 판정(순수 계산). 오늘 날짜는 인자로 받는다 — 테스트에서 바로 불러온다.
// 값(value)은 읽지 않는다. SQL 문장은 여기 한 곳에만 두고 lib/status.ts가 그대로 실행한다.
import { addDays } from './streak.ts';

/** 평소 간격을 재는 창(오늘 포함 일수) */
export const MACRO_WINDOW = 400;
/** 멈춤 기준 = 평소 간격 × 3, 최소 14일 */
export const STALE_TIMES = 3;
export const STALE_MIN = 14;

/** 조회 한 줄 = 지표 하나. last = 오늘까지의 마지막 기준일, days = 창 안의 기준일(없으면 null) */
export type MacroRow = { series: string; last: string | null; days: string[] | null };
/** last·ago null = 기준일 확인 못 함, every·limit null = 주기 모름 */
export type MacroFresh = {
  series: string; last: string | null; ago: number | null; every: number | null; limit: number | null; stale: boolean;
};

/** 지표마다 한 줄로 DB에서 묶는다. 오늘보다 뒤인 기준일만 있는 지표도 줄은 남는다(last null). $1=since, $2=today */
export const MACRO_FRESH_SQL =
  'select series, (max(ref_date) filter (where ref_date <= $2::date))::text as last, ' +
  'array_agg(distinct ref_date::text) filter (where ref_date between $1::date and $2::date) as days ' +
  'from macro_series group by series';

export const macroSince = (today: string): string => addDays(today, -(MACRO_WINDOW - 1));

/** 'YYYY-MM-DD' → 날 번호. 날짜로 못 읽으면 null */
function dayNo(day: string | null): number | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(day + 'T00:00:00Z');
  return Number.isNaN(ms) ? null : ms / 86400e3;
}

/** 이웃 기준일 차이의 중앙값. 같은 기준일은 한 번만 센다. 기준일이 2개 미만이면 null */
function usualGap(days: number[]): number | null {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length < 2) return null;
  const gaps = d.slice(1).map((x, i) => x - d[i]).sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  return gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}

function judge(row: MacroRow, today: string): MacroFresh {
  const now = dayNo(today) as number;
  const from = dayNo(macroSince(today)) as number;
  const last = dayNo(row.last);
  if (last === null || last > now) return { series: row.series, last: null, ago: null, every: null, limit: null, stale: true };
  const days = (row.days ?? []).map(dayNo).filter((d): d is number => d !== null && d >= from && d <= now);
  const every = usualGap(days);
  // 지난 날은 정수라 소수 기준(예: 30.5일 × 3)은 내려도 판정이 같다
  const limit = every === null ? null : Math.max(STALE_MIN, Math.floor(every * STALE_TIMES));
  const ago = now - last;
  return { series: row.series, last: row.last, ago, every, limit, stale: limit === null || ago > limit };
}

/** 멈춘 것 먼저, 그 안에서 이름 순 */
export function buildMacroFresh(rows: MacroRow[], today: string): MacroFresh[] {
  return rows.map((r) => judge(r, today))
    .sort((a, b) => Number(b.stale) - Number(a.stale) || (a.series < b.series ? -1 : a.series > b.series ? 1 : 0));
}

/** 카드 맨 위 한 줄. null = 조회 실패 */
export function macroSummary(list: MacroFresh[] | null): string {
  if (list === null) return '지표 날짜 확인 못 함';
  if (list.length === 0) return '지표 기록이 없어요.';
  const n = list.filter((x) => x.stale).length;
  return n > 0 ? `지표 ${list.length}개 중 멈춤 ${n}개` : `지표 ${list.length}개 모두 제때`;
}

function everyLabel(every: number): string {
  if (every === 1) return '매일';
  if (every === 7) return '매주';
  if (every >= 28 && every <= 31) return '매달';
  return `${every}일마다`;
}

/** 지표 한 줄 글(값은 없다) */
export function macroLine(x: MacroFresh): string {
  if (x.last === null) return '기준일 확인 못 함';
  const head = `마지막 ${x.last} (${x.ago}일 전)`;
  return x.every === null ? `${head} · 주기 모름` : `${head} · ${everyLabel(x.every)} · 기준 ${x.limit}일`;
}
