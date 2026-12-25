// /data 화면의 '지표 최신 날짜' 카드(app/data/page.tsx)가 lib/macroFresh.ts 함수만 부르고 값을 안 쓰는지 본다(소스 글자 검사, 인터넷·DB 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const page = readFileSync(fileURLToPath(new URL('../app/data/page.tsx', import.meta.url)), 'utf8');

test('data 페이지: 지표 최신 날짜 카드', () => {
  for (const w of ['macroSummary', 'MACRO_FRESH_NOTE', 'macroLine', '지표 최신 날짜', '멈춤', 's.macro', '출처 모름', 'var(--up)']) {
    assert.ok(page.includes(w), w);
  }
  assert.ok(!page.includes('.value'), '값 필드를 읽지 않는다');
  // 분기 문구는 macroSummary(단위 테스트)가 낸다
  for (const w of ['지표 기록이 없어요.', '지표 날짜 확인 못 함']) assert.ok(!page.includes(w), w);
  // 새 카드는 기존 소스 카드 아래
  assert.ok(page.indexOf('지표 최신 날짜') > page.indexOf('소스별 최근 7일'));
  // NOTE는 계열이 있을 때만(null·빈 배열이면 숨김)
  assert.match(page, /s\.macro\s*&&\s*s\.macro\.length\s*>\s*0\s*&&[\s\S]{0,80}MACRO_FRESH_NOTE/);
});

test('data 페이지: 기존 검사 문구 유지', () => {
  for (const w of ['최근 7일 수집 기록이 없어요.', '확인할 것: {x.lastError}', '점검: {x.lastWarning}', 'streakLabel(']) {
    assert.ok(page.includes(w), w);
  }
});
