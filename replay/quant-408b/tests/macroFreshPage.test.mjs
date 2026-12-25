import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { macroSummary, macroLine, MACRO_FRESH_NOTE } from '../lib/macroFresh.ts';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const mk = (series, stale) => ({ series, source: 'fred', lastRef: '2032-06-29', ageDays: 1, gapDays: 7, limitDays: 21, cadence: '매주', stale });

test('macroSummary 네 경우', () => {
  assert.equal(macroSummary(null), '지표 날짜 확인 못 함');
  assert.equal(macroSummary([]), '지표 기록이 없어요.');
  assert.equal(macroSummary([mk('FAKE_A', false), mk('FAKE_B', false)]), '지표 2개 모두 제때');
  assert.equal(macroSummary([mk('FAKE_A', false), mk('FAKE_B', true), mk('FAKE_C', false)]), '지표 3개 중 멈춤 1개');
});

test('macroLine 세 경우', () => {
  assert.equal(macroLine(mk('FAKE_A', false)), '마지막 2032-06-29 (1일 전) · 매주 · 기준 21일');
  assert.equal(
    macroLine({ ...mk('FAKE_A', true), lastRef: '2032-06-20', ageDays: 10, gapDays: null, limitDays: null, cadence: '주기 모름' }),
    '마지막 2032-06-20 (10일 전) · 주기 모름');
  assert.equal(
    macroLine({ ...mk('FAKE_A', true), lastRef: null, ageDays: null, gapDays: null, limitDays: null, cadence: '주기 모름' }),
    '마지막 기준일 모름 · 주기 모름');
  assert.equal(
    macroLine({ ...mk('FAKE_A', true), lastRef: null, ageDays: null, gapDays: 7, limitDays: 21, cadence: '매주' }),
    '마지막 기준일 모름 · 매주 · 기준 21일');
});

test('MACRO_FRESH_NOTE 글', () => {
  assert.equal(MACRO_FRESH_NOTE, '마지막 기준일이 평소 간격의 3배(최소 14일)보다 오래됐거나, 최근 400일 기록이 2개 미만이라 주기를 모르면 멈춤');
});

test('macroFresh.ts 순수 모듈 규칙', () => {
  const src = read('../lib/macroFresh.ts');
  assert.ok(!/^\s*import\s/m.test(src));
  for (const w of ['server-only', 'process.env', 'Date.now']) assert.ok(!src.includes(w), w);
});

test('page.tsx 글자 확인', () => {
  const page = read('../app/data/page.tsx');
  const at = page.indexOf('지표 최신 날짜');
  assert.ok(at > page.indexOf('소스별 최근 7일'));
  const card = page.slice(at);
  for (const w of ['macroSummary(s.macro)', 'MACRO_FRESH_NOTE', 'macroLine(x)', 'x.stale', '멈춤', 'var(--up)', '출처 모름']) assert.ok(card.includes(w), w);
  for (const w of [
    "{s.macro && s.macro.length > 0 ? <>{' · '}{MACRO_FRESH_NOTE}</> : null}",
    '{(s.macro ?? []).map((x) => (',
    "{macroLine(x)}{x.stale ? <>{' · '}<span style={{ color: 'var(--up)' }}>멈춤</span></> : null}",
  ]) assert.ok(card.includes(w), w);
  assert.ok(!page.includes('.value'));
  for (const w of ['최근 7일 수집 기록이 없어요.', '확인할 것: {x.lastError}', '점검: {x.lastWarning}', 'streakLabel(']) assert.ok(page.includes(w), w);
});
