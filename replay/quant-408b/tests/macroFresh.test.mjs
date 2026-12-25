// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts)과 lib/status.ts 연결. 가짜 계열(FAKE_)과 고정 날짜만 쓴다(인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FRESH_WINDOW_DAYS, FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT, MACRO_FRESH_SQL,
  freshSqlWithToday, cadenceLabel, judgeFresh, buildMacroFresh,
} from '../lib/macroFresh.ts';
import { STREAK_DAYS_SQL, REQUIRED_SOURCES_SQL, addDays } from '../lib/streak.ts';
import { memoClear } from '../lib/memo.ts';

/** tests/db/70의 오늘과 같다 — 400일 창 첫날은 2031-05-27 */
const TODAY = '2032-06-30';
const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const row = (series, last_ref, gap, extra = {}) => ({ series, source: 'fake', last_ref, points: 5, gap, ...extra });
/** 마지막 기준일이 오늘보다 age일 앞선 행의 판정 */
const judgeAge = (gap, age) => judgeFresh(row('FAKE_A', addDays(TODAY, -age), gap), TODAY);

/** 주기를 알 수 없는 간격 */
const BAD_GAPS = [null, undefined, '', '  ', 'abc', NaN, Infinity, -Infinity, 'Infinity', 0, '0', -1, '-7'];
/** 날짜로 볼 수 없거나 오늘보다 뒤인 마지막 기준일 */
const BAD_REFS = [
  null, undefined, '', ' ', 'abc', '2032/06/01', '2032-6-1', '20320601', '2032-06-01T00:00:00',
  '2032-02-30', '2031-02-29', '2032-13-01', '2032-00-10', '2032-07-01', '2033-01-01',
];

const NEW_NAMES = {
  westmetall: '구리 (Westmetall)', opendart: '한국 재무 (OpenDART)', ecos: '한국 경제 지표 (한국은행 ECOS)',
  opendart_filings: '한국 공시 목록 (OpenDART)', sec_filings: '미국 공시 목록 (SEC)',
};

test('상수: 창 400일, 최소 14일, 3배', () => {
  assert.equal(FRESH_WINDOW_DAYS, 400);
  assert.equal(FRESH_MIN_LIMIT_DAYS, 14);
  assert.equal(FRESH_GAP_MULT, 3);
});

test('cadenceLabel 경계', () => {
  for (const [gap, label] of [
    [1, '매일'], [3, '매일'], [3.5, '매주'], [10, '매주'], [10.5, '매달'], [45, '매달'],
    [46, '약 46일마다'], [91.5, '약 92일마다'],
    [null, '주기 모름'], [0, '주기 모름'], [-1, '주기 모름'], [NaN, '주기 모름'], [Infinity, '주기 모름'],
  ]) assert.equal(cadenceLabel(gap), label, String(gap));
});

test('judgeFresh: 14/15·21/22·90/91일 경계', () => {
  for (const [gap, age, limit, cadence, stale] of [
    [1, 14, 14, '매일', false], [1, 15, 14, '매일', true],
    [7, 21, 21, '매주', false], [7, 22, 21, '매주', true],
    [30, 90, 90, '매달', false], [30, 91, 90, '매달', true],
  ]) {
    assert.deepEqual(judgeAge(gap, age), {
      series: 'FAKE_A', source: 'fake', lastRef: addDays(TODAY, -age), ageDays: age,
      gapDays: gap, limitDays: limit, cadence, stale,
    }, `gap ${gap}, 나이 ${age}`);
  }
});

test('judgeFresh: gap을 모르면 멈춤(주기 모름)', () => {
  for (const gap of BAD_GAPS) {
    // 오늘 기록이 있어도 주기를 모르면 멈춤이고, 마지막 기준일은 그대로 보인다
    assert.deepEqual(judgeAge(gap, 0), {
      series: 'FAKE_A', source: 'fake', lastRef: TODAY, ageDays: 0,
      gapDays: null, limitDays: null, cadence: '주기 모름', stale: true,
    }, `gap ${JSON.stringify(gap)} ${gap}`);
  }
});

test('judgeFresh: 마지막 기준일을 모르면 멈춤', () => {
  for (const ref of BAD_REFS) {
    // 간격이 정상이면 간격·한도·주기는 그대로 채운다
    assert.deepEqual(judgeFresh(row('FAKE_A', ref, 7), TODAY), {
      series: 'FAKE_A', source: 'fake', lastRef: null, ageDays: null,
      gapDays: 7, limitDays: 21, cadence: '매주', stale: true,
    }, `last_ref ${JSON.stringify(ref)}`);
  }
  // 오늘은 모름이 아니다
  const now = judgeAge(7, 0);
  assert.deepEqual([now.lastRef, now.ageDays, now.stale], [TODAY, 0, false]);
  // 둘 다 모르는 행(미래 행만 있는 계열)
  assert.deepEqual(judgeFresh({ series: 'FAKE_FUTONLY', source: null, last_ref: null, points: 0, gap: null }, TODAY), {
    series: 'FAKE_FUTONLY', source: '', lastRef: null, ageDays: null, gapDays: null, limitDays: null, cadence: '주기 모름', stale: true,
  });
});

test('judgeFresh: source가 null이면 빈 글자', () => {
  assert.equal(judgeFresh(row('FAKE_A', TODAY, 1, { source: null }), TODAY).source, '');
  assert.equal(judgeFresh(row('FAKE_A', TODAY, 1), TODAY).source, 'fake');
});

test('judgeFresh: 글자 숫자·반올림·아주 작은 값과 큰 값', () => {
  for (const age of [21, 22]) assert.deepEqual(judgeAge('7', age), judgeAge(7, age));
  // gapDays는 그대로, 한도는 round(30.5)=31의 3배
  for (const [age, stale] of [[93, false], [94, true]]) {
    const m = judgeAge('30.5', age);
    assert.deepEqual([m.ageDays, m.gapDays, m.limitDays, m.cadence, m.stale], [age, 30.5, 93, '매달', stale]);
  }
  const small = judgeAge(0.4, 14);
  assert.deepEqual([small.gapDays, small.limitDays, small.cadence, small.stale], [0.4, 14, '매일', false]);
  const big = judgeAge(1000, 300);
  assert.deepEqual([big.gapDays, big.limitDays, big.cadence, big.stale], [1000, 3000, '약 1000일마다', false]);
  // points는 판정에 쓰지 않는다
  assert.deepEqual(judgeFresh(row('FAKE_A', TODAY, 1, { points: 0 }), TODAY), judgeFresh(row('FAKE_A', TODAY, 1, { points: '9' }), TODAY));
});

test('judgeFresh: 월 경계·윤년 나이', () => {
  for (const [last, today, age] of [
    ['2030-05-31', '2030-06-01', 1],
    ['2030-12-31', '2031-01-01', 1],
    ['2030-02-28', '2030-03-01', 1], // 평년
    ['2032-02-28', '2032-02-29', 1], // 윤년
    ['2032-02-29', '2032-03-01', 1],
    ['2032-02-28', '2032-03-01', 2],
    ['2031-02-28', '2032-02-29', 366],
    ['2032-02-29', '2033-02-28', 365],
  ]) assert.equal(judgeFresh(row('FAKE_A', last, 1), today).ageDays, age, `${last} → ${today}`);
});

test('buildMacroFresh: 멈춤 먼저, 그 안에서 series 순', () => {
  const rows = [
    row('FAKE_A', '2032-06-29', 1),
    row('FAKE_B', '2032-01-01', 1), // 멈춤
    row('FAKE_C', '2032-06-29', 1),
    row('FAKE_D', '2032-06-29', null), // 주기 모름 = 멈춤
    row('FAKE_a', '2032-06-29', 1), // localeCompare라면 FAKE_A 바로 옆
  ];
  for (const input of [rows, [...rows].reverse(), [rows[2], rows[4], rows[0], rows[3], rows[1]]]) {
    const before = input.map((r) => r.series);
    const out = buildMacroFresh(input, TODAY);
    assert.deepEqual(out.map((m) => m.series), ['FAKE_B', 'FAKE_D', 'FAKE_A', 'FAKE_C', 'FAKE_a']);
    assert.deepEqual(out.map((m) => m.stale), [true, true, false, false, false]);
    assert.deepEqual(input.map((r) => r.series), before, '입력 배열은 바꾸지 않는다');
  }
});

test('buildMacroFresh: 이상한 행도 버리지 않는다', () => {
  assert.deepEqual(buildMacroFresh([], TODAY), []);
  const no = (i) => String(i).padStart(2, '0');
  const bad = [
    ...BAD_REFS.map((ref, i) => row(`FAKE_REF${no(i)}`, ref, 1)),
    ...BAD_GAPS.map((gap, i) => row(`FAKE_GAP${no(i)}`, TODAY, gap)),
  ];
  // 이름순으로는 정상 행이 맨 앞이지만 이상한 행이 멈춤 쪽으로 앞에 온다. 값 필드가 섞여 와도 결과에 없다
  const out = buildMacroFresh([row('FAKE_AAA', TODAY, 1, { value: 0 }), ...bad], TODAY);
  assert.equal(out.length, bad.length + 1);
  assert.deepEqual(out.slice(0, -1).map((m) => m.series), bad.map((r) => r.series).sort());
  assert.ok(out.slice(0, -1).every((m) => m.stale === true));
  assert.deepEqual(out.at(-1), {
    series: 'FAKE_AAA', source: 'fake', lastRef: TODAY, ageDays: 0, gapDays: 1, limitDays: 14, cadence: '매일', stale: false,
  });
});

test('MACRO_FRESH_SQL: 계열 목록은 조건 없이, value·release_date는 읽지 않는다', () => {
  assert.ok(!/value/i.test(MACRO_FRESH_SQL));
  assert.ok(!/release_date/i.test(MACRO_FRESH_SQL));
  assert.ok(!/now\(\)|current_date/i.test(MACRO_FRESH_SQL), '오늘은 인자로만 받는다');
  // 계열 목록 문장은 바로 닫힌다(where가 붙으면 미래 행만 있는 계열이 사라진다)
  assert.ok(MACRO_FRESH_SQL.includes('(select distinct series from macro_series)'));
  assert.equal(MACRO_FRESH_SQL.match(/left join/g)?.length, 2);
  assert.ok(MACRO_FRESH_SQL.includes('percentile_cont(0.5)'));
  assert.ok(MACRO_FRESH_SQL.includes('ref_date <= $1::date'));
  assert.ok(MACRO_FRESH_SQL.includes(`ref_date >= $1::date - ${FRESH_WINDOW_DAYS}`), '창 일수가 상수와 다르다');
  assert.ok(MACRO_FRESH_SQL.includes('order by series, ref_date, source'), '같은 날 source가 여러 개면 글자순 첫 번째');
  assert.equal(MACRO_FRESH_SQL.replaceAll('$1::date', '').includes('$'), false, '인자는 늘 $1::date');
  assert.match(MACRO_FRESH_SQL, /order by s\.series$/);
});

test('SQL 한 벌: tests/db/70_macro_fresh 복사본이 MACRO_FRESH_SQL과 같다', () => {
  assert.equal(freshSqlWithToday('  select $1::date,\n   $1  ', TODAY), `select '${TODAY}'::date, '${TODAY}'`);
  const db = squash(read('./db/70_macro_fresh.test.sql'));
  const q = freshSqlWithToday(MACRO_FRESH_SQL, TODAY);
  assert.ok(q.length > 300 && !q.includes('$1'));
  // 문장 앞뒤까지 맞춘다: 복사본에만 덧붙은 조건도 잡는다
  assert.ok(db.includes(`create temp table t70_fresh as ${q};`), 'MACRO_FRESH_SQL 복사본이 다르다');
});

test('DB 테스트: 여덟 계열의 기대값과 raise exception이 있다', () => {
  const db = squash(read('./db/70_macro_fresh.test.sql').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n'));
  // 계열, last_ref, source, points, gap
  const want = [
    ['FAKE_D', '2032-06-30', 'fake', 4, 1],
    ['FAKE_W', '2032-06-29', 'fake', 4, 7],
    ['FAKE_M', '2032-06-01', 'fake', 6, 31],
    ['FAKE_ONE', '2032-06-20', 'fake', 1, null],
    ['FAKE_FUT', '2032-06-29', 'fake', 2, 1],
    ['FAKE_FUTONLY', null, null, 0, null],
    ['FAKE_OLD', '2031-01-02', 'fake', 0, null],
    ['FAKE_EDGE', '2031-06-02', 'fake', 3, 3],
  ];
  const lit = (v) => (v === null ? 'null' : typeof v === 'number' ? String(v) : `'${v}'`);
  for (const w of want) assert.ok(db.includes(`(${w.map(lit).join(', ')})`), `기대값 줄: ${w[0]}`);
  for (const col of ['last_ref', 'source', 'points', 'gap']) {
    assert.match(db, new RegExp(`if a\\.${col} is distinct from e\\.${col} then raise exception`), col);
  }
  assert.match(db, /if n is distinct from 1 then raise exception/);

  // 넣는 행으로 기대값을 따로 계산해 본다(SQL을 못 돌리는 곳에서도 행과 기대값이 어긋나면 잡는다)
  const rows = [...db.matchAll(/\('(FAKE_\w+)', '(\d{4}-\d\d-\d\d)', '(\d{4}-\d\d-\d\d)', 0, '(\w+)'\)/g)].map(([, series, ref, rel, source]) => ({ series, ref, rel, source }));
  assert.equal(new Set(rows.map((r) => `${r.series} ${r.ref} ${r.rel}`)).size, rows.length, '기본 키가 겹치면 안 된다');
  assert.equal(rows.filter((r) => r.series === 'FAKE_D' && r.ref === '2032-06-27').length, 2);
  const since = addDays(TODAY, -FRESH_WINDOW_DAYS);
  assert.equal(since, '2031-05-27');
  for (const [series, lastRef, source, points, gap] of want) {
    const past = rows.filter((r) => r.series === series && r.ref <= TODAY).sort((a, b) => (a.ref < b.ref ? -1 : 1));
    const days = [...new Set(past.map((r) => r.ref))].filter((d) => d >= since).map((d) => Date.parse(d) / 86_400_000);
    const gaps = days.slice(1).map((d, i) => d - days[i]).sort((a, b) => a - b);
    const mid = gaps.length ? (gaps[(gaps.length - 1) >> 1] + gaps[gaps.length >> 1]) / 2 : null;
    assert.deepEqual([past.at(-1)?.ref ?? null, past.at(-1)?.source ?? null, days.length, mid], [lastRef, source, points, gap], series);
  }

  const list = want.map((w) => `'${w[0]}'`).join(', ');
  assert.ok(db.endsWith(`drop table t70_fresh; delete from macro_series where series in (${list});`), '끝에서 임시 표와 가짜 행을 지워야 한다');
});

test('lib/macroFresh.ts: 순수 모듈', () => {
  const src = read('../lib/macroFresh.ts');
  for (const bad of ['server-only', 'process.env', 'Date.now']) assert.ok(!src.includes(bad), bad);
  assert.ok(!/^\s*import\b/m.test(src), 'import 문이 없어야 한다');
});

test('lib/status.ts: 상수를 그대로 실행하고 다섯 소스 이름이 있다', () => {
  const src = read('../lib/status.ts');
  for (const w of ['sql.query(MACRO_FRESH_SQL, [today])', 'macro: MacroFresh[] | null']) assert.ok(src.includes(w), w);
  // 조회 실패를 적는 그 catch 안에서 null로 둔다
  const caught = [...src.matchAll(/catch \(e\) \{([^{}]*)\}/g)].map((m) => m[1]).filter((b) => b.includes('getStatus: 지표 날짜 조회 실패'));
  assert.equal(caught.length, 1);
  assert.ok(caught[0].includes('macro = null'), 'catch 안에 macro = null');
  const at = src.indexOf('const NAMES');
  assert.ok(at >= 0);
  const names = src.slice(at, src.indexOf('};', at));
  for (const [k, v] of Object.entries(NEW_NAMES)) {
    const m = new RegExp(`[\\s,{]['"]?${k}['"]?\\s*:\\s*'([^']*)'`).exec(names);
    assert.equal(m?.[1], v, k);
  }
  const fn = src.indexOf('async function readStatus');
  assert.ok(fn >= 0);
  assert.ok(!src.slice(fn).includes('Date.now'), 'readStatus 안에서 Date.now를 부르면 안 된다');
});

// ── lib/status.ts를 실제로 실행한다: 패키지는 가짜 모듈로, 확장자 없는 상대 경로는 .ts로 풀어 준다 ──
const canHook = typeof nodeModule.registerHooks === 'function';
const FAKE_NEON = 'data:text/javascript,' + encodeURIComponent('export const neon = (url) => globalThis.__FAKE_NEON__(url);');

function resolveHook(specifier, context, nextResolve) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true };
  if (specifier === '@neondatabase/serverless') return { url: FAKE_NEON, shortCircuit: true };
  if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
  return nextResolve(specifier, context);
}

test('getStatus: 지표 날짜 조회가 실패해도 나머지는 그대로', { skip: canHook ? false : 'node:module registerHooks 없음' }, async (t) => {
  const run = (source) => ({ source, day: TODAY, ok: true, jobs: 1, failed: 0, n: '10', at: '06/30 09:00', err: null, warned: 0, warn: null });
  const macroCalls = [];
  let macroFails = false;

  // 가짜 neon: 태그 템플릿 함수이면서 .query(text, params)를 가진다(가짜 행만)
  const fakeNeon = () => {
    const sql = async (strings) => {
      const text = strings.join('?');
      if (text.includes('from ingest_runs')) return [run('FAKE_SRC_A'), run('FAKE_SRC_B')];
      if (text.includes('pg_total_relation_size')) return [{ b: '1048576' }];
      if (text.includes('from daily_brief')) return [{ d: TODAY, ai: '2032-06-30T07:00:00' }];
      throw new Error('모르는 문장');
    };
    sql.query = async (text, params) => {
      if (text === STREAK_DAYS_SQL) return [{ source: 'FAKE_SRC_A', day: TODAY, statuses: ['success'] }];
      if (text === REQUIRED_SOURCES_SQL) return [{ source: 'FAKE_SRC_A' }, { source: 'FAKE_SRC_B' }];
      macroCalls.push({ text, params });
      if (macroFails) throw Object.assign(new Error('FAKE_ERROR_MESSAGE'), { name: 'FakeDbError' });
      return [row('FAKE_D', '2032-06-29', '1'), row('FAKE_FUTONLY', null, null, { source: null, points: 0 })];
    };
    return sql;
  };

  const oldUrl = process.env.DATABASE_URL;
  const hooks = nodeModule.registerHooks({ resolve: resolveHook });
  t.after(() => {
    hooks.deregister();
    delete globalThis.__FAKE_NEON__;
    if (oldUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldUrl;
    memoClear();
  });
  globalThis.__FAKE_NEON__ = fakeNeon;
  process.env.DATABASE_URL = 'FAKE_DB';
  t.mock.method(Date, 'now', () => Date.UTC(2032, 5, 30, 3, 0, 0)); // KST 2032-06-30 12:00
  const log = t.mock.method(console, 'error', () => {});
  memoClear();

  const { getStatus, sourceName } = await import('../lib/status.ts');

  // 성공
  const ok = await getStatus();
  assert.deepEqual(macroCalls, [{ text: MACRO_FRESH_SQL, params: [TODAY] }]);
  assert.deepEqual(ok.macro.map((m) => [m.series, m.ageDays, m.stale]), [['FAKE_FUTONLY', null, true], ['FAKE_D', 1, false]]);
  assert.deepEqual(ok.sources.map((s) => s.source), ['FAKE_SRC_A', 'FAKE_SRC_B']);
  assert.deepEqual(ok.phase1, { done: false, required: 2, behind: ['FAKE_SRC_A', 'FAKE_SRC_B'] });
  assert.equal(ok.briefDate, TODAY);
  assert.equal(log.mock.callCount(), 0);

  // 캐시를 비운 뒤 지표 조회만 실패: 앞 값을 남기지 않고 null, 나머지는 같다
  memoClear();
  macroFails = true;
  const bad = await getStatus();
  assert.equal(macroCalls.length, 2);
  assert.equal(bad.macro, null);
  assert.deepEqual({ ...bad, macro: ok.macro }, ok);
  // 로그에는 오류 이름만(메시지 글자 없음)
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['getStatus: 지표 날짜 조회 실패', 'FakeDbError']]);

  for (const [k, v] of Object.entries(NEW_NAMES)) assert.equal(sourceName(k), v);
  assert.equal(sourceName('FAKE_SRC_A'), 'FAKE_SRC_A'); // 이름표에 없으면 그대로
});
