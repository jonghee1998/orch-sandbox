// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts). 가짜 계열 이름과 2030년대 고정 날짜만 쓴다(인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FRESH_WINDOW_DAYS, FRESH_MIN_LIMIT_DAYS, FRESH_GAP_MULT, MACRO_FRESH_SQL, MACRO_FRESH_NOTE,
  cadenceLabel, parseGap, judgeFresh, buildMacroFresh, macroSummary, macroLine,
} from '../lib/macroFresh.ts';
import { addDays, sqlWithDates } from '../lib/streak.ts';

const TODAY = '2032-06-30';
const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const row = (series, last_ref, gap, extra = {}) => ({ series, source: 'fake', last_ref, points: 5, gap, ...extra });
/** 오늘부터 age일 전이 마지막 기준일인 행의 판정 */
const aged = (age, gap) => judgeFresh(row('FAKE_A', addDays(TODAY, -age), gap), TODAY);

test('상수: 창 400일·최소 14일·3배와 안내 문구', () => {
  assert.equal(FRESH_WINDOW_DAYS, 400);
  assert.equal(FRESH_MIN_LIMIT_DAYS, 14);
  assert.equal(FRESH_GAP_MULT, 3);
  assert.equal(MACRO_FRESH_NOTE, '마지막 기준일이 평소 간격의 3배(최소 14일)보다 오래되면 멈춤. 최근 400일 기록이 2개 미만(주기 모름)이거나 기준일을 읽을 수 없어도 멈춤으로 표시');
});

test('cadenceLabel: 경계 3·10·45와 주기 모름', () => {
  const want = [[null, '주기 모름'], [1, '매일'], [3, '매일'], [3.5, '매주'], [10, '매주'], [10.5, '매달'], [45, '매달'], [46, '약 46일마다'], [91.5, '약 92일마다']];
  for (const [gap, label] of want) assert.equal(cadenceLabel(gap), label, String(gap));
});

test('parseGap: 유한한 양수만 받고 나머지는 null', () => {
  for (const v of [null, undefined, '', ' ', '\t\n', 'abc', '7일', NaN, 'NaN', Infinity, -Infinity, 'Infinity', 0, '0', -1, '-1', {}, [7], true]) {
    assert.equal(parseGap(v), null, String(v));
  }
  for (const v of ['7', 7, ' 7 ']) assert.equal(parseGap(v), 7);
  assert.equal(parseGap('30.5'), 30.5);
});

test('judgeFresh: 간격별 멈춤 경계(한도까지는 제때, 하루 뒤는 멈춤)', () => {
  for (const [gap, limit] of [[1, 14], [7, 21], [30, 90], [30.5, 93]]) {
    const at = aged(limit, gap);
    const over = aged(limit + 1, gap);
    assert.deepEqual([at.ageDays, at.gapDays, at.limitDays, at.stale], [limit, gap, limit, false], `gap ${gap}`);
    assert.deepEqual([over.ageDays, over.gapDays, over.limitDays, over.stale], [limit + 1, gap, limit, true], `gap ${gap}`);
  }
  // 값 필드는 없다
  assert.deepEqual(aged(3, 1), {
    series: 'FAKE_A', source: 'fake', lastRef: '2032-06-27', ageDays: 3, gapDays: 1, limitDays: 14, cadence: '매일', stale: false,
  });
});

test('judgeFresh: 간격을 모르면 멈춤·limitDays null', () => {
  for (const gap of [null, undefined, '', ' ', 'abc', 0, -1, NaN]) {
    const m = aged(0, gap);
    assert.deepEqual([m.lastRef, m.ageDays, m.gapDays, m.limitDays, m.cadence, m.stale], [TODAY, 0, null, null, '주기 모름', true], String(gap));
  }
});

test('judgeFresh: 문자열 간격·당일·월 경계·윤년 나이', () => {
  const s = aged(21, '7');
  assert.deepEqual([s.gapDays, s.limitDays, s.cadence, s.stale], [7, 21, '매주', false]);
  assert.equal(aged(22, '7').stale, true);
  assert.deepEqual([aged(0, 1).ageDays, aged(0, 1).stale], [0, false]);
  const age = (last, today) => judgeFresh(row('FAKE_A', last, 1), today).ageDays;
  assert.equal(age('2032-04-30', '2032-05-01'), 1);
  assert.equal(age('2031-12-31', '2032-01-01'), 1);
  assert.equal(age('2032-02-28', '2032-03-01'), 2); // 윤년
  assert.equal(age('2032-02-29', '2032-03-01'), 1);
  assert.equal(age('2031-02-28', '2031-03-01'), 1); // 평년
  assert.equal(age('2032-02-29', '2033-02-28'), 365);
});

test('judgeFresh: 잘못된 기준일·오늘은 버리지 않고 멈춤', () => {
  // 2031-02-29는 평년이라 없는 날짜, 2032-07-01은 오늘보다 뒤
  for (const last of [null, undefined, '', ' ', 'abc', '2030-02-31', '2031-02-29', '2032-13-01', '2032-6-1', '2032-06-30T00:00:00', '-infinity', '2032-07-01']) {
    const m = judgeFresh(row('FAKE_BAD', last, 1), TODAY);
    assert.deepEqual(m, {
      series: 'FAKE_BAD', source: 'fake', lastRef: null, ageDays: null, gapDays: 1, limitDays: 14, cadence: '매일', stale: true,
    }, String(last));
  }
  for (const today of ['', 'abc', '2030-02-31', undefined]) {
    const m = judgeFresh(row('FAKE_A', '2030-01-10', 1), today);
    assert.deepEqual([m.lastRef, m.ageDays, m.stale], [null, null, true], String(today));
  }
  // 미래 기록뿐인 계열(SQL이 모두 null로 돌려줌)
  assert.deepEqual(judgeFresh({ series: 'FAKE_FUTONLY', source: null, last_ref: null, points: 0, gap: null }, TODAY), {
    series: 'FAKE_FUTONLY', source: null, lastRef: null, ageDays: null, gapDays: null, limitDays: null, cadence: '주기 모름', stale: true,
  });
});

test('judgeFresh: 아주 큰 간격·아주 작은 간격', () => {
  const big = aged(0, Number.MAX_VALUE); // 3배가 넘쳐 한도를 정할 수 없다 → 제때로 치지 않는다
  assert.deepEqual([big.limitDays, big.stale], [null, true]);
  assert.deepEqual([aged(14, Number.MIN_VALUE).limitDays, aged(14, Number.MIN_VALUE).stale], [14, false]);
  assert.equal(aged(15, Number.MIN_VALUE).stale, true);
});

test('buildMacroFresh: 빈 배열·행 수 보존·멈춤 먼저 정렬·입력 순서 무관', () => {
  assert.deepEqual(buildMacroFresh([], TODAY), []);
  const rows = [
    row('FAKE_D', '2032-06-29', 1),
    row('FAKE_C', '2032-01-01', 1), // 오래됨
    row('FAKE_B', '2032-06-28', '1'),
    row('FAKE_E', 'abc', 1), // 기준일 이상
    row('FAKE_A', '2032-06-30', null), // 주기 모름
    { series: 'FAKE_F', source: null, last_ref: null, points: '0', gap: null },
  ];
  const before = structuredClone(rows);
  const out = buildMacroFresh(rows, TODAY);
  assert.equal(out.length, rows.length);
  assert.deepEqual(out.map((m) => [m.series, m.stale]), [
    ['FAKE_A', true], ['FAKE_C', true], ['FAKE_E', true], ['FAKE_F', true], ['FAKE_B', false], ['FAKE_D', false],
  ]);
  assert.deepEqual(buildMacroFresh([...rows].reverse(), TODAY), out);
  assert.deepEqual(rows, before, '입력 배열을 바꾸지 않는다');
});

test('macroSummary: null·빈 배열·모두 제때·멈춤 있음', () => {
  const ok = [aged(0, 1), aged(1, 1)];
  assert.equal(macroSummary(null), '지표 날짜 확인 못 함');
  assert.equal(macroSummary([]), '지표 기록이 없어요.');
  assert.equal(macroSummary(ok), '지표 2개 모두 제때');
  assert.equal(macroSummary([aged(99, 1), ...ok]), '지표 3개 중 멈춤 1개');
});

test('macroLine: 기준일 확인 못 함·정상·주기 모름', () => {
  assert.equal(macroLine(judgeFresh(row('FAKE_A', null, 1), TODAY)), '기준일 확인 못 함');
  assert.equal(macroLine(aged(3, 7)), '마지막 2032-06-27 (3일 전) · 매주 · 기준 21일');
  assert.equal(macroLine(aged(0, null)), '마지막 2032-06-30 (0일 전) · 주기 모름');
});

test('MACRO_FRESH_SQL: value 열·발표일·현재 시각을 읽지 않고 계열 전체에서 시작한다', () => {
  assert.ok(!/value/i.test(MACRO_FRESH_SQL));
  assert.ok(!/release_date/i.test(MACRO_FRESH_SQL));
  assert.ok(!/now\(\)|current_/i.test(MACRO_FRESH_SQL));
  assert.ok(MACRO_FRESH_SQL.includes('$1') && !MACRO_FRESH_SQL.includes('$2'));
  assert.ok(MACRO_FRESH_SQL.includes('select distinct series from macro_series)'), '계열 목록에 조건을 걸면 안 된다');
  assert.equal(MACRO_FRESH_SQL.match(/\bjoin\b/g).length, MACRO_FRESH_SQL.match(/\bleft join\b/g).length, 'left join만 쓴다');
  assert.ok(MACRO_FRESH_SQL.endsWith('order by s.series'));
});

test('SQL 한 벌: tests/db/70_macro_fresh 복사본이 상수와 같다', () => {
  const want = sqlWithDates(MACRO_FRESH_SQL, TODAY, '');
  assert.ok(want.length > 100 && !want.includes('$'));
  assert.ok(squash(read('./db/70_macro_fresh.test.sql')).includes(`create temp table t70_fresh as ${want};`), 'MACRO_FRESH_SQL 복사본이 다르다');
});

test('tests/db/70_macro_fresh: 계열·단언 문구·정리', () => {
  const db = read('./db/70_macro_fresh.test.sql');
  // 단언 하나 = if ( … ) then raise exception '…'; end if;
  const checks = [...db.matchAll(/^ {2}if ([\s\S]*?) then\s+raise exception '([^']+)';\s+end if;/gm)].map((m) => ({ cond: squash(m[1]), msg: m[2] }));
  const wants = {
    FAKE_D: "('fake', '2032-06-28', 6, 1)", FAKE_W: "('fake', '2032-06-24', 4, 7)", FAKE_ONE: "('fake', '2032-06-20', 1, null)",
    FAKE_FUT: "('fake', '2032-06-29', 3, 1)", FAKE_FUTONLY: '(null, null, 0, null)',
    FAKE_OLD: "('fake', '2031-05-20', 0, null)", FAKE_EDGE: "('fake', '2032-06-30', 2, 400)",
  };
  for (const [s, want] of Object.entries(wants)) {
    const cond = `not exists (select 1 from t70_fresh where series = '${s}' and (source, last_ref, points, gap) is not distinct from ${want})`;
    assert.ok(checks.some((c) => c.cond === cond && c.msg.startsWith(`${s}:`)), `${s} 단언 없음`);
  }
  // 창 경계 날짜(오늘 − 401일·− 400일)와 중복 발표일 행이 실제로 들어 있다
  for (const n of [-401, -400]) assert.ok(db.includes(`('FAKE_EDGE', '${addDays(TODAY, n)}'`), String(n));
  assert.equal(db.match(/\('FAKE_D', '2032-06-26'/g).length, 2);
  assert.ok(checks.some((c) => c.cond.includes("series = 'FAKE_M'") && c.cond.includes('between 30 and 31')), 'FAKE_M 단언 없음');
  assert.ok(db.includes("delete from macro_series where series like 'FAKE\\_%'"), '끝에 가짜 계열을 지운다');
  // 테스트 규칙: 2030년대 날짜와 FAKE_ 계열만
  for (const [d] of db.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) assert.match(d, /^203\d-/);
  for (const [, s] of db.matchAll(/series = '([^']+)'/g)) assert.match(s, /^FAKE_/);
});

test('lib/macroFresh.ts: 순수 모듈', () => {
  const src = read('../lib/macroFresh.ts');
  for (const bad of ['server-only', 'process.env', 'Date.now']) assert.ok(!src.includes(bad), bad);
  assert.ok(!/^\s*import\s/m.test(src) && !/\bimport\(|\brequire\(|\bfrom '/.test(src));
});

/** src[open]의 '{'부터 짝 '}'까지의 안쪽 글자(status.ts에는 문자열 안 짝 없는 괄호가 없다) */
function block(src, open) {
  assert.equal(src[open], '{');
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i);
  }
  throw new Error('닫는 괄호가 없다');
}

test('lib/status.ts: 지표 날짜는 별도 try에서 읽고 실패는 null·이름만 남긴다', () => {
  const src = read('../lib/status.ts');
  const call = 'sql.query(MACRO_FRESH_SQL, [today])';
  assert.equal(src.split(call).length, 2, '호출은 한 번');
  const at = src.indexOf(call);
  const open = src.indexOf('{', src.lastIndexOf('try {', at));
  const body = block(src, open);
  assert.ok(body.includes(call), '호출이 가장 가까운 try 안에 있어야 한다');
  assert.match(body, /macro = buildMacroFresh\(.*, today\);/);
  const rest = src.slice(open + body.length + 2);
  assert.match(rest, /^ catch \(e\) \{/);
  const c = block(rest, rest.indexOf('{'));
  assert.match(c, /macro = null;/);
  assert.ok(c.includes("console.error('getStatus: 지표 날짜 조회 실패', e instanceof Error ? e.name : 'unknown')"));
  // 오류 객체·메시지는 남기지 않는다
  assert.equal(c.replace("e instanceof Error ? e.name : 'unknown'", '').match(/\be\b/), null);
  assert.ok(!c.includes('return') && !c.includes('throw'), '나머지 상태는 그대로 돌려준다');
  const fn = src.slice(src.indexOf('async function readStatus'));
  assert.ok(fn.includes('let macro: MacroFresh[] | null = null;'));
  assert.match(fn, /return \{ sources, [^}]*\bphase1, macro \};/);
  assert.ok(!fn.includes('Date.now'));
  assert.match(src, /export type DataStatus = \{[^}]*macro: MacroFresh\[\] \| null[^}]*\}/);
});

/** src[at]을 감싼 '{'들의 위치(바깥 → 안쪽) */
function openBlocks(src, at) {
  const open = [];
  for (let i = 0; i < at; i++) {
    if (src[i] === '{') open.push(i);
    else if (src[i] === '}') open.pop();
  }
  return open;
}

test('lib/status.ts: 연속·필수 소스·지표 조회의 try는 서로 감싸지 않는다(하나가 실패해도 나머지는 실행)', () => {
  const src = read('../lib/status.ts');
  const [streak, required, macro] = ['STREAK_DAYS_SQL, [since, today]', 'REQUIRED_SOURCES_SQL, []', 'MACRO_FRESH_SQL, [today]'].map((q) => {
    const at = src.indexOf(`sql.query(${q})`);
    assert.ok(at >= 0, q);
    const outer = openBlocks(src, at);
    const own = outer.pop();
    assert.ok(src.slice(0, own).endsWith('try '), `${q}: 바로 바깥 블록이 try여야 한다`);
    return { own, outer };
  });
  assert.equal(new Set([streak.own, required.own, macro.own]).size, 3, 'try를 함께 쓰면 안 된다');
  // 바깥 블록이 같다 = 다른 조회의 try·catch나 조건문 안에 들어 있지 않다
  assert.deepEqual(macro.outer, streak.outer);
  assert.deepEqual(macro.outer, required.outer);
});

test('lib/status.ts: 새 소스 이름 다섯 개', () => {
  const src = read('../lib/status.ts');
  const names = block(src, src.indexOf('{', src.indexOf('const NAMES')));
  for (const w of [
    "westmetall: '구리 (Westmetall)'", "opendart: '한국 재무 (OpenDART)'", "ecos: '한국 경제 지표 (한국은행 ECOS)'",
    "opendart_filings: '한국 공시 목록 (OpenDART)'", "sec_filings: '미국 공시 목록 (SEC)'",
    "tiingo: '미국 시세 (Tiingo)'", "sec: '미국 재무 (SEC)'", // 기존 이름은 그대로
  ]) assert.ok(names.includes(w), w);
});
