// 지표 최신 날짜·멈춤 판정(lib/macroFresh.ts). 가짜 지표 이름과 고정 날짜만 쓴다(인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMacroFresh, macroLine, macroSummary } from '../lib/macroFresh.ts';
import { addDays } from '../lib/streak.ts';

const TODAY = '2030-06-30';
/** ago일 전이 마지막이고 step일 간격으로 n개인 지표 */
const series = (name, ago, step, n = 20) => {
  const last = addDays(TODAY, -ago);
  return { series: name, last, days: Array.from({ length: n }, (_, i) => addDays(last, -step * i)) };
};
const one = (row) => { const [x] = buildMacroFresh([row], TODAY); return [macroLine(x), x.stale]; };

test('매일 지표: 15일 전이면 멈춤, 14일 전이면 아님', () => {
  assert.deepEqual(one(series('FAKE_D', 15, 1)), ['마지막 2030-06-15 (15일 전) · 매일 · 기준 14일', true]);
  assert.deepEqual(one(series('FAKE_D', 14, 1)), ['마지막 2030-06-16 (14일 전) · 매일 · 기준 14일', false]);
});

test('매주 지표는 기준 21일: 같은 기준일은 한 번만, 오늘보다 뒤인 기준일은 빼고 센다', () => {
  assert.deepEqual(one(series('FAKE_W', 22, 7)), ['마지막 2030-06-08 (22일 전) · 매주 · 기준 21일', true]);
  const w = series('FAKE_W', 21, 7, 4);
  w.days.push(...w.days, ...w.days, ...[1, 2, 3, 4, 5].map((n) => addDays(TODAY, n)));
  assert.deepEqual(one(w), ['마지막 2030-06-09 (21일 전) · 매주 · 기준 21일', false]);
});

test('5개 중 2개 멈춤: 멈춘 것 먼저 그 안에서 이름 순, 0개면 모두 제때', () => {
  const ok = ['FAKE_E', 'FAKE_A', 'FAKE_C'].map((n) => series(n, 1, 1));
  const list = buildMacroFresh([ok[0], series('FAKE_D', 15, 1), ok[1], series('FAKE_B', 22, 7), ok[2]], TODAY);
  assert.equal(macroSummary(list), '지표 5개 중 멈춤 2개');
  assert.deepEqual(list.map((x) => x.series), ['FAKE_B', 'FAKE_D', 'FAKE_A', 'FAKE_C', 'FAKE_E']);
  assert.equal(macroSummary(buildMacroFresh([...ok, series('FAKE_B', 1, 1), series('FAKE_D', 1, 1)], TODAY)), '지표 5개 모두 제때');
});

test('기록이 2개 미만이거나 기준일을 못 읽어도 빼지 않고 멈춤으로 보인다', () => {
  assert.deepEqual(one(series('FAKE_1', 3, 1, 1)), ['마지막 2030-06-27 (3일 전) · 주기 모름', true]);
  assert.deepEqual(one({ series: 'FAKE_OLD', last: '2028-01-03', days: null }), ['마지막 2028-01-03 (909일 전) · 주기 모름', true]);
  assert.deepEqual(one({ series: 'FAKE_X', last: null, days: null }), ['기준일 확인 못 함', true]);
});

test('조회 실패와 지표 없음은 다른 글로 보인다', () => {
  assert.equal(macroSummary(null), '지표 날짜 확인 못 함');
  assert.equal(macroSummary(buildMacroFresh([], TODAY)), '지표 기록이 없어요.');
});
