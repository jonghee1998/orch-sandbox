// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts). 가짜 계열(FAKE_)과 2030년대 고정 날짜만 쓴다(인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FRESH_WINDOW_DAYS, FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT, MACRO_FRESH_SQL, macroSqlWithDate,
  cadenceLabel, judgeFresh, buildMacroFresh,
} from '../lib/macroFresh.ts';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const TODAY = '2030-06-30';
/** tests/db/70_macro_fresh.test.sql 복사본의 기준일(400일 창 밖 행도 2030년대가 되도록 2031년) */
const DB_TODAY = '2031-06-30';

/** UTC 날짜 계산으로 today에서 n일 뺀 날 */
const back = (today, n) => {
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
};
const row = (series, last_ref, gap, extra = {}) => ({ series, source: 'fake', last_ref, points: '5', gap, ...extra });

test('상수: 창 400일, 최소 14일, 간격 3배', () => {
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

test('judgeFresh 경계: gap 1 → 14/15일, gap 7 → 21/22일, gap 30 → 90/91일', () => {
  for (const [gap, limit] of [[1, 14], [7, 21], [30, 90]]) {
    const ok = judgeFresh(row('FAKE_A', back(TODAY, limit), gap), TODAY);
    assert.equal(ok.ageDays, limit);
    assert.equal(ok.limitDays, limit);
    assert.equal(ok.stale, false, `gap ${gap}: ${limit}일은 멈춤 아님`);
    const bad = judgeFresh(row('FAKE_A', back(TODAY, limit + 1), gap), TODAY);
    assert.equal(bad.ageDays, limit + 1);
    assert.equal(bad.stale, true, `gap ${gap}: ${limit + 1}일은 멈춤`);
  }
});

test('judgeFresh: 소수 중앙값은 먼저 반올림한 뒤 3배(기준 = max(14, 3 × round(gap)))', () => {
  // [gap, 기준]: 기준 당일은 정상, 다음 날은 멈춤. x.5는 위로(Math.round), x.4는 아래로, 문자열도 같다.
  for (const [gap, limit] of [
    [30.5, 93], ['30.5', 93], [7.5, 24], ['7.5', 24], [29.5, 90], [30.4, 90], [6.4, 18], ['6.4', 18],
    [6.5, 21], [4.5, 15], [4.7, 15], [4.4, 14], [1.5, 14], [2.5, 14], [0.5, 14], [45.5, 138], [365.5, 1098],
  ]) {
    const ok = judgeFresh(row('FAKE_A', back(TODAY, limit), gap), TODAY);
    assert.equal(ok.limitDays, limit, `gap ${gap}: 기준 ${limit}`);
    assert.ok(Number.isInteger(ok.limitDays), `gap ${gap}: 기준은 정수 일수`);
    assert.equal(ok.gapDays, Number(gap), '원래 중앙값을 보존');
    assert.equal(ok.cadence, cadenceLabel(Number(gap)), '주기 이름표는 원래 중앙값');
    assert.equal(ok.stale, false, `gap ${gap}: ${limit}일은 멈춤 아님`);
    assert.equal(judgeFresh(row('FAKE_A', back(TODAY, limit + 1), gap), TODAY).stale, true, `gap ${gap}: ${limit + 1}일은 멈춤`);
  }
});

test('judgeFresh: DB 문자열 숫자·gap null', () => {
  const s = judgeFresh(row('FAKE_A', TODAY, '7'), TODAY);
  assert.deepEqual(s, { series: 'FAKE_A', source: 'fake', lastRef: TODAY, ageDays: 0, gapDays: 7, limitDays: 21, cadence: '매주', stale: false });
  assert.equal(judgeFresh(row('FAKE_A', TODAY, 4.4), TODAY).limitDays, 14); // 3×round(4.4)=12 < 14
  for (const gap of [null, undefined]) {
    const n = judgeFresh(row('FAKE_A', TODAY, gap), TODAY);
    assert.equal(n.gapDays, null);
    assert.equal(n.limitDays, null);
    assert.equal(n.cadence, '주기 모름');
    assert.equal(n.stale, true, '주기를 모르면 멈춤');
  }
});

test('judgeFresh: 월 경계·윤년 나이 계산', () => {
  assert.equal(judgeFresh(row('FAKE_A', '2030-01-31', 1), '2030-03-01').ageDays, 29);
  assert.equal(judgeFresh(row('FAKE_A', '2032-02-28', 1), '2032-03-01').ageDays, 2); // 2032-02-29 있음
  assert.equal(judgeFresh(row('FAKE_A', '2032-02-29', 1), '2032-03-01').ageDays, 1);
  assert.equal(judgeFresh(row('FAKE_A', '2031-02-28', 1), '2031-03-01').ageDays, 1);
  assert.equal(judgeFresh(row('FAKE_A', '2031-12-31', 1), '2032-01-01').ageDays, 1);
  assert.equal(judgeFresh(row('FAKE_A', '2032-01-01', 1), '2033-01-01').ageDays, 366);
});

test('buildMacroFresh: 멈춤 먼저 → series 순, 잘못된 last_ref 버림', () => {
  const rows = [
    row('FAKE_W', back(TODAY, 3), 7),
    row('FAKE_ONE', back(TODAY, 1), null),
    row('FAKE_D', back(TODAY, 30), 1),
    row('FAKE_B', back(TODAY, 1), 1),
    row('FAKE_BAD1', '2030-6-30', 1),
    row('FAKE_BAD2', null, 1),
    row('FAKE_BAD3', '', 1),
    row('FAKE_BAD4', '2030-06-30T00:00:00Z', 1),
  ];
  const out = buildMacroFresh(rows, TODAY);
  assert.deepEqual(out.map((x) => [x.series, x.stale]), [
    ['FAKE_D', true], ['FAKE_ONE', true], ['FAKE_B', false], ['FAKE_W', false],
  ]);
  assert.deepEqual(buildMacroFresh([], TODAY), []);
});

test('MACRO_FRESH_SQL: value를 읽지 않고 $1·창 상수만 쓴다', () => {
  assert.ok(!/value/i.test(MACRO_FRESH_SQL), "문장에 'value'가 있으면 안 된다");
  assert.ok(!/release_date/i.test(MACRO_FRESH_SQL), '발표일은 쓰지 않는다');
  assert.ok(!/now\(\)|current_date/i.test(MACRO_FRESH_SQL));
  assert.ok(MACRO_FRESH_SQL.includes('$1') && !MACRO_FRESH_SQL.includes('$2'));
  assert.ok(MACRO_FRESH_SQL.includes(`- ${FRESH_WINDOW_DAYS})`));
  assert.ok(/order by l\.series$/.test(MACRO_FRESH_SQL));
});

test('SQL 한 벌: tests/db/70_macro_fresh 복사본이 상수 문장 전체와 같다', () => {
  const db = squash(read('./db/70_macro_fresh.test.sql'));
  const q = macroSqlWithDate(MACRO_FRESH_SQL, DB_TODAY);
  assert.ok(q.length > 300 && !q.includes('$1'));
  assert.ok(db.includes(q), 'MACRO_FRESH_SQL 복사본이 다르다');
});

test('테스트 날짜: DB·Node 테스트의 날짜 리터럴은 모두 2030년대', () => {
  for (const p of ['./db/70_macro_fresh.test.sql', './macroFresh.test.mjs']) {
    const days = read(p).match(/\b\d{4}-\d{1,2}-\d{1,2}\b/g) ?? [];
    assert.ok(days.length > 10, p);
    const bad = days.filter((d) => !d.startsWith('203'));
    assert.deepEqual(bad, [], `${p}: 2030년대가 아닌 날짜`);
  }
});

test('DB 테스트 검증문: NULL을 놓치는 <>·not between 단독 비교를 쓰지 않는다', () => {
  const sql = read('./db/70_macro_fresh.test.sql');
  const body = sql.slice(sql.indexOf('do $$'), sql.indexOf('end $$'));
  assert.ok(!/<>|!=/.test(body), '<> 대신 is distinct from');
  for (const m of body.matchAll(/\(select (\w+) from t70_fresh where series = '(\w+)'\) not between/g)) {
    assert.ok(body.includes(`(select ${m[1]} from t70_fresh where series = '${m[2]}') is null`), `${m[2]}.${m[1]}: not between 앞에 is null 검사`);
  }
});

test('lib/macroFresh.ts: 순수 모듈', () => {
  const src = read('../lib/macroFresh.ts');
  for (const bad of ['server-only', 'process.env', 'Date.now']) assert.ok(!src.includes(bad), bad);
  assert.ok(!/^\s*import\s/m.test(src));
});

test('lib/status.ts: 상수를 그대로 실행하고 실패를 따로 받으며, 소스 이름표가 있다', () => {
  const src = read('../lib/status.ts');
  assert.ok(src.includes('sql.query(MACRO_FRESH_SQL, [today])'));
  assert.ok(src.includes('buildMacroFresh(rows, today)'));
  assert.ok(src.includes("console.error('getStatus: 지표 날짜 조회 실패', e instanceof Error ? e.name : 'unknown')"));
  assert.ok(/macro: MacroFresh\[\] \| null/.test(src));
  const rs = src.slice(src.indexOf('async function readStatus'));
  assert.ok(!rs.includes('Date.now'), 'readStatus 안에서 Date.now를 부르면 안 된다');
  assert.ok(/phase1, macro \}/.test(rs));
  const names = src.slice(src.indexOf('const NAMES'), src.indexOf('};', src.indexOf('const NAMES')));
  for (const [k, v] of [
    ['westmetall', '구리 (Westmetall)'], ['opendart', '한국 재무 (OpenDART)'], ['ecos', '한국 경제 지표 (한국은행 ECOS)'],
    ['opendart_filings', '한국 공시 목록 (OpenDART)'], ['sec_filings', '미국 공시 목록 (SEC)'],
    ['tiingo', '미국 시세 (Tiingo)'], ['fred', '미국 경제 지표 (FRED)'],
  ]) assert.ok(names.includes(`${k}: '${v}'`), k);
});
