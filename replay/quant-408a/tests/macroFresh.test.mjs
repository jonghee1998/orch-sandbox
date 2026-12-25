// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts)과 lib/status.ts 연결. 가짜 계열과 고정 날짜만 쓴다(인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FRESH_WINDOW_DAYS, FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT, MACRO_FRESH_SQL, cadenceLabel, judgeFresh, buildMacroFresh,
} from '../lib/macroFresh.ts';
import { addDays, sqlWithDates } from '../lib/streak.ts';

const TODAY = '2031-06-30';
const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const row = (gap, last_ref, series = 'FAKE_A') => ({ series, source: 'fake', last_ref, points: 5, gap });
/** 나이가 age일인 행의 판정 */
const at = (gap, age) => judgeFresh(row(gap, addDays(TODAY, -age)), TODAY);

test('상수: 창 400일, 최소 14일, 3배', () => {
  assert.equal(FRESH_WINDOW_DAYS, 400);
  assert.equal(FRESH_MIN_LIMIT_DAYS, 14);
  assert.equal(FRESH_GAP_MULT, 3);
});

test('cadenceLabel 경계', () => {
  const want = [[null, '주기 모름'], [1, '매일'], [3, '매일'], [3.5, '매주'], [10, '매주'], [10.5, '매달'], [45, '매달'], [46, '약 46일마다'], [91.5, '약 92일마다']];
  for (const [gap, label] of want) assert.equal(cadenceLabel(gap), label, String(gap));
});

test('judgeFresh: 기준을 넘는 날부터 멈춤', () => {
  for (const [gap, limit] of [[1, 14], [7, 21], [30, 90]]) {
    const ok = at(gap, limit);
    assert.deepEqual([ok.ageDays, ok.limitDays, ok.stale], [limit, limit, false], `gap ${gap}`);
    const late = at(gap, limit + 1);
    assert.deepEqual([late.ageDays, late.limitDays, late.stale], [limit + 1, limit, true], `gap ${gap}`);
  }
  assert.equal(at(1, 0).stale, false);
  assert.equal(at(4.5, 1).limitDays, 15); // 3 × round(4.5)
  assert.equal(at(4.4, 1).limitDays, 14); // 3 × 4 = 12 → 최소 14
});

test('judgeFresh: 간격을 모르면 오늘 들어왔어도 멈춤', () => {
  assert.deepEqual(at(null, 0), {
    series: 'FAKE_A', source: 'fake', lastRef: TODAY, ageDays: 0, gapDays: null, limitDays: null, cadence: '주기 모름', stale: true,
  });
});

test('judgeFresh: DB가 숫자를 글자로 줘도 같다, 못 읽은 간격은 모름', () => {
  assert.deepEqual(at('7', 21), at(7, 21));
  for (const bad of ['', 'x', 'NaN', undefined, 0, -1, Infinity]) {
    const m = at(bad, 0);
    assert.deepEqual([m.gapDays, m.limitDays, m.cadence, m.stale], [null, null, '주기 모름', true], String(bad));
  }
});

test('judgeFresh: 오늘 뒤 기준일은 제때로 보지 않는다', () => {
  assert.equal(judgeFresh(row(1, '2031-07-01'), TODAY).stale, true);
});

test('judgeFresh: 월 경계·윤년 나이', () => {
  const age = (last, today) => judgeFresh(row(1, last), today).ageDays;
  assert.equal(age('2032-02-29', '2032-03-01'), 1);
  assert.equal(age('2032-02-28', '2032-03-01'), 2);
  assert.equal(age('2031-02-28', '2031-03-01'), 1);
  assert.equal(age('2031-12-31', '2032-01-01'), 1);
  assert.equal(age('2032-01-01', '2033-01-01'), 366);
});

test('buildMacroFresh: 멈춤 먼저, 그 안에서 series 순. 입력은 그대로', () => {
  const rows = [
    row(1, TODAY, 'FAKE_B'), row(null, TODAY, 'FAKE_Z'), row(1, TODAY, 'FAKE_A'), row(1, '2031-01-01', 'FAKE_C'),
  ];
  const before = structuredClone(rows);
  const out = buildMacroFresh(rows, TODAY);
  assert.deepEqual(out.map((m) => [m.series, m.stale]), [['FAKE_C', true], ['FAKE_Z', true], ['FAKE_A', false], ['FAKE_B', false]]);
  assert.deepEqual(rows, before);
  assert.deepEqual(buildMacroFresh([], TODAY), []);
  // 수치 필드가 없다(DB 행에 섞여 와도 넘기지 않는다)
  const [m] = buildMacroFresh([{ ...row(1, TODAY), value: 0 }], TODAY);
  assert.deepEqual(Object.keys(m).sort(), ['ageDays', 'cadence', 'gapDays', 'lastRef', 'limitDays', 'series', 'source', 'stale']);
});

test('buildMacroFresh: last_ref가 날짜가 아니면 버린다', () => {
  const bad = [null, undefined, '', '2031-6-3', '2031/06/30', '2031-06-30T00:00:00Z', '2031-02-30', '-infinity', new Date(0)];
  const out = buildMacroFresh([...bad.map((d, i) => row(1, d, `FAKE_BAD${i}`)), row(1, TODAY, 'FAKE_OK')], TODAY);
  assert.deepEqual(out.map((m) => m.series), ['FAKE_OK']);
});

test('MACRO_FRESH_SQL: 수치·발표일·현재 시각을 읽지 않고 창 상수를 쓴다', () => {
  for (const bad of ['value', 'release_date', 'now()', 'current_date', '$2']) assert.ok(!MACRO_FRESH_SQL.toLowerCase().includes(bad), bad);
  assert.ok(MACRO_FRESH_SQL.includes(`$1::date - ${FRESH_WINDOW_DAYS} and $1::date`));
  assert.ok(MACRO_FRESH_SQL.endsWith('order by l.series'));
});

test('SQL 한 벌: tests/db/70_macro_fresh 복사본이 상수 문장 전체와 같다', () => {
  const q = sqlWithDates(MACRO_FRESH_SQL, TODAY, '');
  assert.ok(q.length > 300 && !q.includes('$'));
  assert.ok(squash(read('./db/70_macro_fresh.test.sql')).includes(`create temp table t70_fresh as ${q};`), 'MACRO_FRESH_SQL 복사본이 다르다');
});

test('lib/macroFresh.ts: 순수 모듈', () => {
  const src = read('../lib/macroFresh.ts');
  for (const bad of ['server-only', 'process.env', 'Date.now']) assert.ok(!src.includes(bad), bad);
  assert.ok(!/\bimport\b/.test(src));
});

test('lib/status.ts: 상수를 그대로 실행하고 새 소스 이름이 있다', () => {
  const src = read('../lib/status.ts');
  assert.ok(src.includes('sql.query(MACRO_FRESH_SQL, [today])'));
  assert.ok(!src.slice(src.indexOf('async function readStatus')).includes('Date.now'));
  const names = src.slice(src.indexOf('const NAMES'), src.indexOf('export const sourceName'));
  for (const w of [
    "westmetall: '구리 (Westmetall)'", "opendart: '한국 재무 (OpenDART)'", "ecos: '한국 경제 지표 (한국은행 ECOS)'",
    "opendart_filings: '한국 공시 목록 (OpenDART)'", "sec_filings: '미국 공시 목록 (SEC)'",
    "fred: '미국 경제 지표 (FRED)'", "sec: '미국 재무 (SEC)'",
  ]) assert.ok(names.includes(w), w);
});

// lib/status.ts를 가짜 DB로 실제로 돌린다: 패키지 두 개만 가짜로 바꾸고 확장자 없는 상대 경로는 .ts로 찾는다.
test('getStatus: 지표 조회 성공·빈 결과·실패·못 읽은 행', { skip: !nodeModule.registerHooks && 'module.registerHooks 없는 Node' }, async (t) => {
  const js = (code) => ({ url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true });
  const hooks = nodeModule.registerHooks({
    resolve(spec, ctx, next) {
      if (spec === 'server-only') return js('');
      if (spec === '@neondatabase/serverless') return js('export const neon = () => globalThis.__fakeMacroSql;');
      return next(/^\.\/\w+$/.test(spec) && ctx.parentURL?.includes('/lib/') ? `${spec}.ts` : spec, ctx);
    },
  });
  const oldUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'FAKE_URL';
  const logs = [];
  t.mock.method(console, 'error', (...a) => logs.push(a));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2031, 5, 29, 15, 0, 10) }); // KST 2031-06-30 00:00:10
  t.after(() => {
    hooks.deregister();
    delete globalThis.__fakeMacroSql;
    if (oldUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldUrl;
  });
  const { getStatus } = await import('../lib/status.ts');
  const { memoClear } = await import('../lib/memo.ts');

  const calls = [];
  const load = async (macroReply) => {
    memoClear(); logs.length = 0; calls.length = 0;
    const run = { source: 'FAKE_SRC', day: '2031-06-30', ok: true, jobs: 1, failed: 0, n: '1', at: '06/30 09:00', err: null, warned: 0, warn: null };
    globalThis.__fakeMacroSql = Object.assign(async (parts) => (parts.join('').includes('from ingest_runs') ? [run] : []), {
      query: async (q, args) => {
        if (q !== MACRO_FRESH_SQL) return q.startsWith('select distinct source') ? [{ source: 'FAKE_SRC' }] : [];
        calls.push(args);
        return macroReply(args[0]);
      },
    });
    return getStatus();
  };

  const good = await load((today) => [row(1, today, 'FAKE_B'), row(null, today, 'FAKE_C')]);
  assert.deepEqual(good.macro.map((m) => [m.series, m.stale, m.ageDays]), [['FAKE_C', true, 0], ['FAKE_B', false, 0]]);
  assert.deepEqual(calls, [[TODAY]]); // $1 = KST 오늘(UTC 날짜가 아님)

  assert.deepEqual((await load(() => [])).macro, []);

  const failed = await load(() => { throw new TypeError('FAKE_SECRET_TEXT'); });
  assert.equal(failed.macro, null);
  assert.deepEqual(logs, [['getStatus: 지표 날짜 조회 실패', 'TypeError']]); // 오류 문구는 남기지 않는다
  // 나머지는 성공 때와 같다
  assert.equal(failed.sources.length, 1);
  assert.deepEqual({ ...failed, macro: null }, { ...good, macro: null });
  assert.equal(failed.phase1.required, 1);

  // 행은 있는데 하나도 못 읽으면 '기록 없음'이 아니라 '확인 못 함'
  assert.equal((await load(() => [row(1, 'x')])).macro, null);
});
