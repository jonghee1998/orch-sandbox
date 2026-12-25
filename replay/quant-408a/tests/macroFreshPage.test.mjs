// 데이터 상태 화면(app/data/page.tsx)의 '지표 최신 날짜' 카드: 문구·값 없음·기존 디자인만. 파일은 읽기만 한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FRESH_GAP_MULT, FRESH_MIN_LIMIT_DAYS } from '../lib/macroFresh.ts';

const page = readFileSync(new URL('../app/data/page.tsx', import.meta.url), 'utf8');
const start = page.indexOf('<h2>지표 최신 날짜</h2>');
const card = page.slice(page.lastIndexOf('<section', start), page.indexOf('</section>', start));

test('지표 카드: 소스 카드 아래에 있고 세 상태(확인 못 함·없음·요약)를 가른다', () => {
  assert.ok(start > page.indexOf('소스별 최근 7일') && page.indexOf('소스별 최근 7일') > 0);
  assert.ok(card.startsWith('<section className="card">'));
  for (const w of [
    "s.macro === null ? '지표 날짜 확인 못 함'", "s.macro.length === 0 ? '지표 기록이 없어요.'",
    '지표 ${s.macro.length}개 중 멈춤 ${s.macro.filter((m) => m.stale).length}개', '지표 ${s.macro.length}개 모두 제때',
    `마지막 기준일이 평소 간격의 ${FRESH_GAP_MULT}배(최소 ${FRESH_MIN_LIMIT_DAYS}일)보다 오래되면 멈춤`,
  ]) assert.ok(card.includes(w), w);
});

test('지표 카드: 계열 줄에 이름·소스·날짜·주기·기준, 멈춤은 글자로', () => {
  for (const w of ['{m.series}', '{sourceName(m.source)}', '마지막 {m.lastRef} ({m.ageDays}일 전) · {m.cadence}', '` · 기준 ${m.limitDays}일`']) assert.ok(card.includes(w), w);
  assert.match(card, /m\.stale && .*var\(--up\).*>멈춤<\/span>/);
  assert.ok(card.includes('className="row" style={{ display: \'block\' }}') && card.includes('wordBreak'));
});

test('화면에 값이 없고 새 클래스·색을 쓰지 않는다', () => {
  assert.ok(!page.includes('.value'));
  for (const [, c] of card.matchAll(/className="([^"]*)"/g)) assert.ok(['card', 'row', 'sub', 'b'].includes(c), c);
  for (const [, v] of card.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(['--edge', '--up'].includes(v), v);
  assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(card));
});

test('기존 문구가 그대로 있다', () => {
  for (const w of ['최근 7일 수집 기록이 없어요.', '확인할 것: {x.lastError}', '점검: {x.lastWarning}', 'streakLabel(']) assert.ok(page.includes(w), w);
});
