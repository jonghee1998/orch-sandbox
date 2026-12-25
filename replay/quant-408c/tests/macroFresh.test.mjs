// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts). 가짜 지표 이름과 고정 날짜만 쓴다(인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeMacro, macroLabel, macroSummary } from '../lib/macroFresh.ts';
import { addDays } from '../lib/streak.ts';

const TODAY = '2030-06-30';
/** 마지막 기준일이 age일 전이고 step일마다 n번 들어온 지표 */
const row = (series, age, step, n = 30) => {
  const last = addDays(TODAY, -age);
  return { series, last, days: Array.from({ length: n }, (_, i) => addDays(last, -i * step)) };
};
const one = (r) => { const [m] = judgeMacro([r], TODAY); return [macroLabel(m), m.stopped]; };

test('매일은 14일, 매주는 21일이 넘으면 멈춤(같은 기준일은 한 번, 오늘보다 뒤는 뺌)', () => {
  assert.deepEqual(one(row('TEST_D', 15, 1)), ['마지막 2030-06-15 (15일 전) · 매일 · 기준 14일', true]);
  assert.deepEqual(one(row('TEST_D', 14, 1)), ['마지막 2030-06-16 (14일 전) · 매일 · 기준 14일', false]);
  const w = row('TEST_W', 21, 7);
  w.days = [...w.days, ...w.days, ...Array.from({ length: 90 }, (_, i) => addDays(TODAY, i + 1))];
  assert.deepEqual(one(w), ['마지막 2030-06-09 (21일 전) · 매주 · 기준 21일', false]);
  assert.deepEqual(one(row('TEST_W', 22, 7)), ['마지막 2030-06-08 (22일 전) · 매주 · 기준 21일', true]);
});

test('맨 위 요약과 순서: 멈춘 것 먼저, 그 안에서 이름 순', () => {
  const list = judgeMacro([row('TEST_E', 1, 1), row('TEST_D', 15, 1), row('TEST_C', 1, 1), row('TEST_B', 40, 7), row('TEST_A', 1, 7)], TODAY);
  assert.equal(macroSummary(list), '지표 5개 중 멈춤 2개');
  assert.deepEqual(list.map((m) => m.series), ['TEST_B', 'TEST_D', 'TEST_A', 'TEST_C', 'TEST_E']);
  assert.equal(macroSummary(judgeMacro(['A', 'B', 'C', 'D', 'E'].map((s) => row(s, 1, 1)), TODAY)), '지표 5개 모두 제때');
});

test('최근 400일 기록 2개 미만·기준일 못 읽음: 빼지 않고 멈춤', () => {
  assert.deepEqual(one(row('TEST_1', 3, 1, 1)), ['마지막 2030-06-27 (3일 전) · 주기 모름', true]);
  assert.deepEqual(one({ series: 'TEST_OLD', last: '2029-01-01', days: null }), ['마지막 2029-01-01 (545일 전) · 주기 모름', true]);
  assert.deepEqual(one({ series: 'TEST_X', last: null, days: null }), ['기준일 확인 못 함', true]);
});

test('조회 실패와 지표 0개는 다른 말로 보인다', () => {
  assert.equal(macroSummary(null), '지표 날짜 확인 못 함');
  assert.equal(macroSummary(judgeMacro([], TODAY)), '지표 기록이 없어요.');
});
