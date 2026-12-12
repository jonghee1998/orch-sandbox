import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../app/data/page.tsx', import.meta.url), 'utf8');

test('data/page.tsx: 지표 최신 날짜 카드 문구', () => {
  for (const t of ['지표 최신 날짜', '지표 날짜 확인 못 함', '지표 기록이 없어요.', '멈춤', 's.macro', '모두 제때']) {
    assert.ok(page.includes(t), t);
  }
});

test('data/page.tsx: 값(value)을 보여 주지 않는다', () => {
  assert.ok(!page.includes('.value'));
});

test('data/page.tsx: 기존 검사 문구 유지', () => {
  for (const t of ['최근 7일 수집 기록이 없어요.', '확인할 것: {x.lastError}', '점검: {x.lastWarning}', 'streakLabel(']) {
    assert.ok(page.includes(t), t);
  }
});

test('data/page.tsx: 멈춤은 var(--up) + 글자', () => {
  assert.match(page, /var\(--up\)' \}\}> · 멈춤/);
});
