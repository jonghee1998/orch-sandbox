// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts). 가짜 계열(FAKE_)과 2030년대 고정 날짜만 쓴다(인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FRESH_WINDOW_DAYS, FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT, MACRO_FRESH_SQL, MACRO_FRESH_NOTE,
  cadenceLabel, parseGap, judgeFresh, buildMacroFresh, macroSummary, macroLine,
} from '../lib/macroFresh.ts';
import { addDays, sqlWithDates } from '../lib/streak.ts';

const TODAY = '2030-06-30';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const row = (series, last_ref, gap, extra = {}) => ({ series, source: 'fake', last_ref, points: 5, gap, ...extra });
/** 오늘보다 age일 앞선 기준일로 판정 */
const at = (gap, age) => judgeFresh(row('FAKE_A', addDays(TODAY, -age), gap), TODAY);

test('상수와 설명 문구', () => {
  assert.deepEqual([FRESH_WINDOW_DAYS, FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT], [400, 14, 3]);
  assert.equal(MACRO_FRESH_NOTE, '마지막 기준일이 평소 간격의 3배(최소 14일)보다 오래되면 멈춤. 최근 400일 기록이 2개 미만(주기 모름)이거나 기준일을 읽을 수 없어도 멈춤으로 표시');
});

test('cadenceLabel 경계', () => {
  for (const [gap, want] of [[null, '주기 모름'], [1, '매일'], [3, '매일'], [3.5, '매주'], [10, '매주'], [10.5, '매달'], [45, '매달'], [46, '약 46일마다'], [91.5, '약 92일마다']])
    assert.equal(cadenceLabel(gap), want, String(gap));
});

test('parseGap: 유한한 양수만', () => {
  for (const bad of [null, undefined, '', ' ', 'abc', '7일', NaN, 'NaN', Infinity, 'Infinity', 0, '0', -1, '-1', {}, [7], true]) assert.equal(parseGap(bad), null, String(bad));
  for (const ok of ['7', 7, ' 7 ']) assert.equal(parseGap(ok), 7);
  assert.equal(parseGap('30.5'), 30.5);
});

test('judgeFresh: 멈춤 경계', () => {
  for (const [gap, age, stale, limit] of [
    [1, 0, false, 14], [1, 14, false, 14], [1, 15, true, 14],
    [7, 21, false, 21], [7, 22, true, 21], ['7', 21, false, 21], ['7', 22, true, 21],
    [30, 90, false, 90], [30, 91, true, 90], [30.5, 93, false, 93], [30.5, 94, true, 93],
  ]) {
    const m = at(gap, age);
    assert.deepEqual([m.ageDays, m.limitDays, m.stale], [age, limit, stale], `gap ${gap} 나이 ${age}`);
  }
});

test('judgeFresh: 주기를 모르면 멈춤', () => {
  for (const gap of [null, undefined, '', 'abc', 0]) {
    assert.deepEqual(at(gap, 0), {
      series: 'FAKE_A', source: 'fake', lastRef: TODAY, ageDays: 0, gapDays: null, limitDays: null, cadence: '주기 모름', stale: true,
    }, String(gap));
  }
});

test('judgeFresh: 월 경계·윤년 나이', () => {
  for (const [last, today, age] of [['2030-01-31', '2030-02-01', 1], ['2032-02-29', '2032-03-01', 1], ['2032-02-28', '2032-03-01', 2], ['2031-02-28', '2031-03-01', 1], ['2031-12-31', '2032-02-29', 60]])
    assert.equal(judgeFresh(row('FAKE_A', last, 1), today).ageDays, age, `${last}→${today}`);
});

const BAD_REFS = ['', null, undefined, 'abc', '2030-02-31', '2031-02-29', '2030-6-1', '2030-06-30T00:00:00Z', addDays(TODAY, 1)];

test('judgeFresh·buildMacroFresh: 이상한 기준일·오늘은 버리지 않고 멈춤', () => {
  for (const last of BAD_REFS) {
    const m = judgeFresh(row('FAKE_A', last, 7), TODAY);
    assert.deepEqual([m.series, m.lastRef, m.ageDays, m.stale], ['FAKE_A', null, null, true], String(last));
  }
  for (const today of ['', 'abc', '2030-02-31']) {
    const m = judgeFresh(row('FAKE_A', '2030-01-01', 7), today);
    assert.deepEqual([m.lastRef, m.ageDays, m.stale], [null, null, true], today);
  }
  assert.equal(buildMacroFresh(BAD_REFS.map((l, i) => row(`FAKE_${i}`, l, 7)), TODAY).length, BAD_REFS.length);
});

test('buildMacroFresh: 멈춤 먼저 → series 순, 입력 순서와 무관', () => {
  assert.deepEqual(buildMacroFresh([], TODAY), []);
  const rows = [
    row('FAKE_B', TODAY, 1), row('FAKE_Z', null, null, { source: null, points: 0 }), row('FAKE_A', TODAY, '1'), row('FAKE_C', '2030-01-01', 1),
  ];
  const out = buildMacroFresh(rows, TODAY);
  assert.deepEqual(out.map((m) => [m.series, m.stale]), [['FAKE_C', true], ['FAKE_Z', true], ['FAKE_A', false], ['FAKE_B', false]]);
  assert.deepEqual(buildMacroFresh([...rows].reverse(), TODAY), out);
  assert.equal(out[1].source, null);
  for (const m of out) assert.ok(!('value' in m));
});

test('macroSummary 네 경우', () => {
  const ok = at(1, 0), bad = at(1, 15);
  for (const [macro, want] of [
    [null, '지표 날짜 확인 못 함'], [[], '지표 기록이 없어요.'], [[ok, ok], '지표 2개 모두 제때'], [[bad, ok, ok], '지표 3개 중 멈춤 1개'],
  ]) assert.equal(macroSummary(macro), want);
});

test('macroLine', () => {
  assert.equal(macroLine(judgeFresh(row('FAKE_A', null, 7), TODAY)), '기준일 확인 못 함');
  assert.equal(macroLine(at(7, 3)), '마지막 2030-06-27 (3일 전) · 매주 · 기준 21일');
  assert.equal(macroLine(at(null, 0)), '마지막 2030-06-30 (0일 전) · 주기 모름');
});

test('MACRO_FRESH_SQL: 값·발표일을 읽지 않고, 계열 목록에서 left join, DB 테스트 복사본과 같다', () => {
  for (const bad of [/value/i, /release_date/i, /now\(\)/i, /inner join/i]) assert.ok(!bad.test(MACRO_FRESH_SQL), String(bad));
  assert.equal(MACRO_FRESH_SQL.match(/left join/g).length, 2);
  assert.ok(MACRO_FRESH_SQL.includes('(select distinct series from macro_series)'));
  assert.ok(MACRO_FRESH_SQL.includes(`$1::date - ${FRESH_WINDOW_DAYS} and $1::date`));
  const db = read('./db/70_macro_fresh.test.sql');
  assert.ok(squash(db).includes(sqlWithDates(MACRO_FRESH_SQL, TODAY, '')), 'MACRO_FRESH_SQL 복사본이 다르다');
  const body = db.slice(db.indexOf('do $$')), cleanup = db.slice(db.indexOf('delete from macro_series'));
  for (const s of ['D', 'W', 'M', 'ONE', 'FUT', 'FUTONLY', 'OLD', 'EDGE'].map((x) => `'FAKE_${x}'`)) {
    assert.ok(body.includes(`series = ${s}`), `${s} 단언`);
    assert.ok(cleanup.includes(s), `${s} 지우기`);
  }
  assert.ok(body.split('raise exception').length > 8);
  // EDGE 날짜가 정말 창 경계(-401·-400)인지
  for (const n of [401, 400]) assert.ok(db.includes(`('FAKE_EDGE', '${addDays(TODAY, -n)}'`), String(n));
});

test('lib/macroFresh.ts: 순수 모듈', () => {
  const src = read('../lib/macroFresh.ts');
  for (const bad of ['server-only', 'process.env', 'Date.now']) assert.ok(!src.includes(bad), bad);
  assert.ok(!/^\s*import\b/m.test(src));
});

test('lib/status.ts: 지표 조회는 따로 감싸고, 실패는 null로 남긴다', () => {
  const src = read('../lib/status.ts');
  const body = src.slice(src.indexOf('async function readStatus'));
  const call = body.indexOf('sql.query(MACRO_FRESH_SQL, [today])');
  assert.ok(call > 0);
  const tryAt = body.lastIndexOf('try {', call), catchAt = body.indexOf('} catch (e) {', call);
  assert.ok(tryAt > 0 && catchAt > call);
  const inTry = body.slice(tryAt, catchAt);
  assert.ok(inTry.includes('macro = buildMacroFresh(rows, today)'));
  assert.ok(!inTry.includes('STREAK_DAYS_SQL') && !inTry.includes('REQUIRED_SOURCES_SQL') && !inTry.includes('catch'), '연속 조회와 별개의 try');
  const inCatch = body.slice(catchAt, body.indexOf('\n', catchAt));
  assert.ok(inCatch.includes("console.error('getStatus: 지표 날짜 조회 실패', e instanceof Error ? e.name : 'unknown'); macro = null; }"), inCatch);
  assert.ok(!inCatch.includes('e.message') && !/,\s*e\s*\)/.test(inCatch));
  assert.match(body, /return \{ sources, [^}]*\bphase1, macro \};/);
  assert.match(src, /macro: MacroFresh\[\] \| null/);
  assert.ok(!body.includes('Date.now'));
  const names = src.slice(src.indexOf('const NAMES'), src.indexOf('export const sourceName'));
  for (const n of [
    "westmetall: '구리 (Westmetall)'", "opendart: '한국 재무 (OpenDART)'", "ecos: '한국 경제 지표 (한국은행 ECOS)'",
    "opendart_filings: '한국 공시 목록 (OpenDART)'", "sec_filings: '미국 공시 목록 (SEC)'", "tiingo: '미국 시세 (Tiingo)'", "naver: '한국 뉴스 (네이버)'",
  ]) assert.ok(names.includes(n), n);
});
