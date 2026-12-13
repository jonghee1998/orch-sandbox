// 지표 최신 기준일·멈춤 판정(lib/macroFresh.ts). 가짜 계열 이름(FAKE_)과 2030년대 고정 날짜만 쓴다(인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FRESH_WINDOW_DAYS, FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT, MACRO_FRESH_SQL, sqlWithToday,
  cadenceLabel, judgeFresh, buildMacroFresh,
} from '../lib/macroFresh.ts';

const TODAY = '2030-06-30';
// DB 테스트(tests/db/70)의 조회 기준일: 400일 창 밖 점도 2030년대 안에 두려고 2031년으로 잡는다
const DB_TODAY = '2031-06-30';
const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const row = (series, last_ref, gap, extra = {}) => ({ series, source: 'fake', last_ref, points: gap === null ? 1 : '10', gap, ...extra });

/** today에서 n일 앞 날짜(UTC) */
const back = (today, n) => {
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
};

test('상수: 창 400일, 최소 한도 14일, 배수 3', () => {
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

test('judgeFresh 경계: gap 1 → 한도 14(14 정상, 15 멈춤)', () => {
  const a = judgeFresh(row('FAKE_D', back(TODAY, 14), 1), TODAY);
  assert.deepEqual(a, { series: 'FAKE_D', source: 'fake', lastRef: '2030-06-16', ageDays: 14, gapDays: 1, limitDays: 14, cadence: '매일', stale: false });
  const b = judgeFresh(row('FAKE_D', back(TODAY, 15), 1), TODAY);
  assert.equal(b.ageDays, 15);
  assert.equal(b.stale, true);
});

test('judgeFresh 경계: gap 7 → 한도 21(21 정상, 22 멈춤), 문자열 숫자도 받는다', () => {
  const a = judgeFresh(row('FAKE_W', back(TODAY, 21), '7'), TODAY);
  assert.equal(a.gapDays, 7);
  assert.equal(a.limitDays, 21);
  assert.equal(a.ageDays, 21);
  assert.equal(a.stale, false);
  assert.equal(a.cadence, '매주');
  assert.equal(judgeFresh(row('FAKE_W', back(TODAY, 22), 7), TODAY).stale, true);
});

test('judgeFresh 경계: gap 30 → 한도 90(90 정상, 91 멈춤), 30.4는 반올림 30', () => {
  const a = judgeFresh(row('FAKE_M', back(TODAY, 90), 30), TODAY);
  assert.equal(a.limitDays, 90);
  assert.equal(a.stale, false);
  assert.equal(a.cadence, '매달');
  assert.equal(judgeFresh(row('FAKE_M', back(TODAY, 91), 30), TODAY).stale, true);
  assert.equal(judgeFresh(row('FAKE_M', back(TODAY, 90), 30.4), TODAY).limitDays, 90);
  assert.equal(judgeFresh(row('FAKE_M', back(TODAY, 90), 30.5), TODAY).limitDays, 93);
});

test('judgeFresh: gap null → 한도 null·멈춤·주기 모름(오늘 들어왔어도)', () => {
  const a = judgeFresh(row('FAKE_ONE', TODAY, null), TODAY);
  assert.equal(a.ageDays, 0);
  assert.equal(a.gapDays, null);
  assert.equal(a.limitDays, null);
  assert.equal(a.stale, true);
  assert.equal(a.cadence, '주기 모름');
});

test('judgeFresh: 나이 계산은 월 경계·윤년도 맞다', () => {
  assert.equal(judgeFresh(row('FAKE_D', '2030-01-31', 1), '2030-03-01').ageDays, 29);
  assert.equal(judgeFresh(row('FAKE_D', '2032-02-28', 1), '2032-03-01').ageDays, 2); // 2032-02-29 있음
  assert.equal(judgeFresh(row('FAKE_D', '2032-02-29', 1), '2032-03-01').ageDays, 1);
  assert.equal(judgeFresh(row('FAKE_D', '2031-02-28', 1), '2031-03-01').ageDays, 1); // 평년
  assert.equal(judgeFresh(row('FAKE_D', '2031-12-31', 1), '2032-01-01').ageDays, 1);
  assert.equal(judgeFresh(row('FAKE_D', '2032-02-29', 1), '2033-03-01').ageDays, 366);
});

test('buildMacroFresh: 멈춤 먼저 → series 순, 잘못된 last_ref는 버린다', () => {
  const rows = [
    row('FAKE_W', back(TODAY, 3), 7),
    row('FAKE_ONE', back(TODAY, 1), null),
    row('FAKE_D', back(TODAY, 1), 1),
    row('FAKE_M', back(TODAY, 200), 31),
    row('FAKE_BAD1', '2030/06/01', 1),
    row('FAKE_BAD2', null, 1),
    row('FAKE_BAD3', '', 1),
    row('FAKE_BAD4', '2030-06-01T00:00:00Z', 1),
  ];
  const out = buildMacroFresh(rows, TODAY);
  assert.deepEqual(out.map((x) => [x.series, x.stale]), [
    ['FAKE_M', true], ['FAKE_ONE', true], ['FAKE_D', false], ['FAKE_W', false],
  ]);
  assert.deepEqual(buildMacroFresh([], TODAY), []);
});

test('MACRO_FRESH_SQL: value·release 판정 없음, $1만 쓰고 now() 없음', () => {
  assert.ok(!MACRO_FRESH_SQL.includes('value'));
  assert.ok(!MACRO_FRESH_SQL.includes('release'), '발표일(release_date)은 어디에도(동률 처리 포함) 쓰지 않는다');
  assert.ok(MACRO_FRESH_SQL.includes('order by series, ref_date desc, source)'), '같은 기준일 source 동률은 이름순으로 정한다');
  assert.ok(!/now\(\)/i.test(MACRO_FRESH_SQL));
  assert.ok(MACRO_FRESH_SQL.includes('$1') && !MACRO_FRESH_SQL.includes('$2'));
  assert.ok(MACRO_FRESH_SQL.includes(`- ${FRESH_WINDOW_DAYS})`), '창 일수가 상수와 같아야 한다');
  assert.ok(MACRO_FRESH_SQL.includes('select distinct series, ref_date'), '한 기준일은 한 번만 센다');
  assert.ok(MACRO_FRESH_SQL.trim().endsWith('order by l.series'));
});

test('SQL 한 벌: tests/db/70 복사본이 상수 문장 전체와 같다', () => {
  const db = squash(read('./db/70_macro_fresh.test.sql'));
  const q = sqlWithToday(MACRO_FRESH_SQL, DB_TODAY);
  assert.ok(q.length > 300 && db.includes(q), 'MACRO_FRESH_SQL 복사본이 다르다');
});

test('lib/macroFresh.ts: 순수 모듈', () => {
  const src = read('../lib/macroFresh.ts');
  for (const bad of ['server-only', 'process.env', 'Date.now']) assert.ok(!src.includes(bad), bad);
  assert.ok(!/^\s*import\s/m.test(src));
});

test('lib/status.ts: 상수를 그대로 실행하고 readStatus 안에 Date.now가 없으며 소스 이름표가 있다', () => {
  const src = read('../lib/status.ts');
  assert.ok(src.includes('sql.query(MACRO_FRESH_SQL, [today])'));
  assert.ok(src.includes('buildMacroFresh(rows, today)'));
  assert.ok(src.includes("console.error('getStatus: 지표 날짜 조회 실패'"));
  assert.ok(!squash(src).includes('percentile_cont'), '문장을 status.ts에 따로 쓰면 안 된다');
  const rs = src.slice(src.indexOf('async function readStatus'));
  assert.ok(!rs.includes('Date.now'), 'readStatus 안에서 Date.now를 부르면 안 된다');
  const names = src.slice(src.indexOf('const NAMES'), src.indexOf('};', src.indexOf('const NAMES')));
  for (const [k, v] of [
    ['westmetall', '구리 (Westmetall)'], ['opendart', '한국 재무 (OpenDART)'], ['ecos', '한국 경제 지표 (한국은행 ECOS)'],
    ['opendart_filings', '한국 공시 목록 (OpenDART)'], ['sec_filings', '미국 공시 목록 (SEC)'],
  ]) assert.ok(names.includes(`${k}: '${v}'`), k);
});
