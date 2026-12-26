// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts). 고정 날짜만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeMacro, judgeAllMacro, macroSummary, MACRO_DATES_SQL } from '../lib/macroFresh.ts';
import { addDays } from '../lib/streak.ts';

const TODAY = '2030-06-30';
const daily = (last, n) => Array.from({ length: n }, (_, i) => addDays(last, -i));
const weekly = (last, n) => Array.from({ length: n }, (_, i) => addDays(last, -7 * i));

test('매일 지표: 15일 전이면 멈춤, 14일 전이면 멈춤 없음', () => {
  const a = judgeMacro({ series: 'A', last: '2030-06-15', dates: daily('2030-06-15', 60) }, TODAY);
  assert.equal(a.label, '마지막 2030-06-15 (15일 전) · 매일 · 기준 14일');
  assert.equal(a.stale, true);
  const b = judgeMacro({ series: 'B', last: '2030-06-16', dates: daily('2030-06-16', 60) }, TODAY);
  assert.equal(b.label, '마지막 2030-06-16 (14일 전) · 매일 · 기준 14일');
  assert.equal(b.stale, false);
});

test('매주 지표는 기준 21일, 오늘보다 뒤 기준일·중복은 빼고 센다', () => {
  const dates = [...weekly('2030-06-09', 30), '2030-06-09', '2030-07-05', '2030-07-06'];
  const w = judgeMacro({ series: 'W', last: '2030-06-09', dates }, TODAY);
  assert.equal(w.label, '마지막 2030-06-09 (21일 전) · 매주 · 기준 21일');
  assert.equal(w.stale, false);
});

test('멈춘 지표 2개: 맨 위 글과 정렬(멈춘 것 먼저, 이름 순), 0개면 모두 제때', () => {
  const ok = (s) => ({ series: s, last: '2030-06-29', dates: daily('2030-06-29', 30) });
  const old = (s) => ({ series: s, last: '2030-05-01', dates: daily('2030-05-01', 30) });
  const l = judgeAllMacro([ok('C'), old('Z'), ok('A'), old('M'), ok('B')], TODAY);
  assert.deepEqual(l.map((x) => x.series), ['M', 'Z', 'A', 'B', 'C']);
  assert.equal(macroSummary(l), '지표 5개 중 멈춤 2개');
  assert.equal(macroSummary(judgeAllMacro([ok('A'), ok('B')], TODAY)), '지표 2개 모두 제때');
});

test('없을 때: 기록 2개 미만이면 주기 모름, 기준일을 못 읽으면 기준일 확인 못 함 — 둘 다 멈춤', () => {
  const a = judgeMacro({ series: 'A', last: '2030-06-29', dates: ['2030-06-29'] }, TODAY);
  assert.equal(a.label, '마지막 2030-06-29 (1일 전) · 주기 모름');
  assert.equal(a.stale, true);
  const b = judgeMacro({ series: 'B', last: null, dates: null }, TODAY);
  assert.equal(b.label, '기준일 확인 못 함');
  assert.equal(b.stale, true);
});

test('없을 때: 지표가 없으면 빈 목록, 조회 문장은 값(value)을 읽지 않는다', () => {
  assert.deepEqual(judgeAllMacro([], TODAY), []);
  assert.ok(!/\bvalue\b/.test(MACRO_DATES_SQL));
});
