// /data의 '지표 최신 날짜' 카드: 문구·분기는 lib/macroFresh.ts 함수를 부르기만 하고 값은 보여 주지 않는다(원문 검사).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../app/data/page.tsx', import.meta.url), 'utf8');
const card = page.slice(page.indexOf('<h2>지표 최신 날짜</h2>'));

test('지표 카드: 소스별 카드 아래에서 순수 함수로 문구를 낸다', () => {
  assert.ok(page.indexOf('<h2>소스별 최근 7일</h2>') < page.indexOf('<h2>지표 최신 날짜</h2>'));
  for (const w of ['macroSummary(s.macro)', 'macroLine(m)', "sourceName(m.source ?? '출처 모름')", '{m.series}']) assert.ok(card.includes(w), w);
  // 설명은 계열이 하나라도 있을 때만
  assert.match(card, /s\.macro && s\.macro\.length > 0 && <div className="sub"[^\n]*\{MACRO_FRESH_NOTE\}/);
  // 멈춤은 글자 + 기존 색
  assert.match(card, /m\.stale && [^\n]*var\(--up\)[^\n]*>멈춤</);
  for (const bad of ['.value', '지표 기록이 없어요.', '지표 날짜 확인 못 함']) assert.ok(!page.includes(bad), bad);
});

test('지표 카드: 기존 클래스·변수만 쓴다', () => {
  for (const [, c] of card.matchAll(/className="([^"]*)"/g)) assert.ok(['card', 'row', 'sub', 'b'].includes(c), c);
  for (const [, v] of card.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(['--edge', '--up'].includes(v), v);
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(card));
});

test('기존 카드 문구는 그대로', () => {
  for (const w of ['최근 7일 수집 기록이 없어요.', '확인할 것: {x.lastError}', '점검: {x.lastWarning}', 'streakLabel(x.streak, x.streakCapped)']) assert.ok(page.includes(w), w);
});
