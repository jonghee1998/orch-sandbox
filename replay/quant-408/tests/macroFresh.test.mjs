// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts). 가짜 계열 이름(FAKE_)과 2030년대 고정 날짜만 쓴다(인터넷·DB 없음, 값 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FRESH_WINDOW_DAYS, FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT, MACRO_FRESH_SQL, sqlWithToday,
  cadenceLabel, judgeFresh, buildMacroFresh,
} from '../lib/macroFresh.ts';

const TODAY = '2030-06-30';
const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const row = (series, last_ref, gap, extra = {}) => ({ series, source: 'fake', last_ref, points: 10, gap, ...extra });

/** today에서 n일 전 'YYYY-MM-DD'(UTC 계산) */
const before = (today, n) => {
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
};

test('상수: 창 400일, 하한 14일, 배수 3', () => {
  assert.equal(FRESH_WINDOW_DAYS, 400);
  assert.equal(FRESH_MIN_LIMIT_DAYS, 14);
  assert.equal(FRESH_GAP_MULT, 3);
});

test('cadenceLabel 경계', () => {
  assert.equal(cadenceLabel(null), '주기 모름');
  assert.equal(cadenceLabel(1), '매일');
  assert.equal(cadenceLabel(3), '매일');
  assert.equal(cadenceLabel(3.5), '매주');
  assert.equal(cadenceLabel(10), '매주');
  assert.equal(cadenceLabel(10.5), '매달');
  assert.equal(cadenceLabel(45), '매달');
  assert.equal(cadenceLabel(46), '약 46일마다');
  assert.equal(cadenceLabel(91.4), '약 91일마다');
});

test('judgeFresh 경계: 간격 1·7·30일', () => {
  for (const [gap, limit] of [[1, 14], [7, 21], [30, 90]]) {
    const ok = judgeFresh(row('FAKE_A', before(TODAY, limit), gap), TODAY);
    assert.equal(ok.ageDays, limit);
    assert.equal(ok.limitDays, limit);
    assert.equal(ok.stale, false, `gap ${gap}: 나이 ${limit}일은 멈춤 아님`);
    const late = judgeFresh(row('FAKE_A', before(TODAY, limit + 1), gap), TODAY);
    assert.equal(late.ageDays, limit + 1);
    assert.equal(late.stale, true, `gap ${gap}: 나이 ${limit + 1}일은 멈춤`);
  }
  // 하한 14일 위: max(14, 3 × round(4.6)=15)
  assert.equal(judgeFresh(row('FAKE_A', TODAY, 4.6), TODAY).limitDays, 15);
});

test('judgeFresh: 간격 모름(null) → 한도 없음·멈춤', () => {
  const r = judgeFresh(row('FAKE_ONE', TODAY, null), TODAY);
  assert.equal(r.ageDays, 0);
  assert.equal(r.gapDays, null);
  assert.equal(r.limitDays, null);
  assert.equal(r.cadence, '주기 모름');
  assert.equal(r.stale, true);
});

test('judgeFresh: DB가 숫자를 문자열로 줘도 같다', () => {
  const r = judgeFresh(row('FAKE_A', '2030-06-20', '7', { points: '12' }), TODAY);
  assert.equal(r.gapDays, 7);
  assert.equal(r.limitDays, 21);
  assert.equal(r.cadence, '매주');
  assert.equal(r.ageDays, 10);
  assert.equal(r.stale, false);
  assert.deepEqual(Object.keys(r).sort(), ['ageDays', 'cadence', 'gapDays', 'lastRef', 'limitDays', 'series', 'source', 'stale']);
});

test('judgeFresh: 월 경계·윤년 나이 계산', () => {
  assert.equal(judgeFresh(row('FAKE_A', '2030-01-31', 1), '2030-03-01').ageDays, 29);
  assert.equal(judgeFresh(row('FAKE_A', '2030-12-31', 1), '2031-01-01').ageDays, 1);
  assert.equal(judgeFresh(row('FAKE_A', '2032-02-28', 1), '2032-03-01').ageDays, 2); // 2032-02-29 있음
  assert.equal(judgeFresh(row('FAKE_A', '2032-02-29', 1), '2032-03-01').ageDays, 1);
  assert.equal(judgeFresh(row('FAKE_A', '2031-02-28', 1), '2031-03-01').ageDays, 1); // 평년
  assert.equal(judgeFresh(row('FAKE_A', '2032-02-29', 1), '2033-02-28').ageDays, 365);
});

test('buildMacroFresh: 멈춤 먼저 → series 순, 잘못된 last_ref는 버림', () => {
  const rows = [
    row('FAKE_W', '2030-06-23', 7),
    row('FAKE_ONE', '2030-05-01', null),
    row('FAKE_D', '2030-06-30', 1),
    row('FAKE_OLD', '2030-01-01', 1),
    row('FAKE_BAD1', '2030/06/01', 1),
    row('FAKE_BAD2', '2030-02-30', 1),
    row('FAKE_BAD3', null, 1),
    row('FAKE_BAD4', '', 1),
  ];
  const out = buildMacroFresh(rows, TODAY);
  assert.deepEqual(out.map((x) => [x.series, x.stale]), [
    ['FAKE_OLD', true], ['FAKE_ONE', true], ['FAKE_D', false], ['FAKE_W', false],
  ]);
  assert.deepEqual(buildMacroFresh([], TODAY), []);
});

test('MACRO_FRESH_SQL: 값 열을 읽지 않고, 창은 상수, $1만 쓴다', () => {
  assert.ok(!/value/i.test(MACRO_FRESH_SQL), "문장에 'value'가 있으면 안 된다");
  assert.ok(!/release_date\s*[<>=]/.test(MACRO_FRESH_SQL), 'release_date로 거르면 안 된다(기준일만)');
  assert.ok(!/now\(\)|current_date/i.test(MACRO_FRESH_SQL));
  assert.ok(MACRO_FRESH_SQL.includes(`$1::date - ${FRESH_WINDOW_DAYS})`));
  assert.ok(MACRO_FRESH_SQL.includes('$1') && !MACRO_FRESH_SQL.includes('$2'));
  assert.ok(MACRO_FRESH_SQL.trim().endsWith('order by l.series'));
});

test('SQL 한 벌: tests/db/70 복사본이 상수 문장 전체와 같다', () => {
  const db = squash(read('./db/70_macro_fresh.test.sql'));
  const q = sqlWithToday(MACRO_FRESH_SQL, TODAY);
  assert.ok(q.length > 300 && db.includes(q), 'MACRO_FRESH_SQL 복사본이 다르다');
  assert.ok(!q.includes('$1'));
});

test('lib/macroFresh.ts: 순수 모듈', () => {
  const src = read('../lib/macroFresh.ts');
  for (const bad of ['server-only', 'process.env', 'Date.now']) assert.ok(!src.includes(bad), bad);
  assert.ok(!/^\s*import\s/m.test(src));
});

test('lib/status.ts: 상수를 그대로 실행하고 readStatus 안에서 Date.now를 부르지 않는다', () => {
  const src = read('../lib/status.ts');
  assert.ok(src.includes('sql.query(MACRO_FRESH_SQL, [today])'));
  assert.ok(src.includes('buildMacroFresh(rows, today)'));
  assert.ok(src.includes("'getStatus: 지표 날짜 조회 실패'"));
  assert.ok(/macro:\s*MacroFresh\[\]\s*\|\s*null/.test(src));
  const rest = src.slice(src.indexOf('async function readStatus'));
  assert.ok(!rest.includes('Date.now'), 'readStatus 안에서 Date.now를 부르면 안 된다');
  assert.ok(!squash(src).includes('percentile_cont'), '문장을 status.ts에 따로 두면 안 된다');
});

test('lib/status.ts NAMES: 새 소스 이름표', () => {
  const src = read('../lib/status.ts');
  const start = src.indexOf('const NAMES');
  const body = src.slice(start, src.indexOf('};', start));
  const want = {
    westmetall: '구리 (Westmetall)', opendart: '한국 재무 (OpenDART)', ecos: '한국 경제 지표 (한국은행 ECOS)',
    opendart_filings: '한국 공시 목록 (OpenDART)', sec_filings: '미국 공시 목록 (SEC)',
    tiingo: '미국 시세 (Tiingo)', fred: '미국 경제 지표 (FRED)', sec: '미국 재무 (SEC)',
  };
  for (const [k, v] of Object.entries(want)) assert.ok(body.includes(`${k}: '${v}'`), k);
});
