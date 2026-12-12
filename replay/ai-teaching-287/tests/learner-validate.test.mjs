// 서버 값 검사(lib/learner-validate.ts)와 레슨 목록(lib/lesson-catalog.ts) — DB 없이.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  IMPORT_MAX_PROGRESS,
  checkImportBatch,
  checkLearnerProfile,
  checkQuizResult,
  clampTime,
  isIsoTime,
} from '../lib/learner-validate.ts';
import { lessonCatalog, providerList } from '../lib/lesson-catalog.ts';

const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const catalog = lessonCatalog();
const providers = providerList();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('레슨 목록: 실제 레슨 ID와 수준별 퀴즈 수', () => {
  assert.ok(catalog.has('1-1'));
  assert.ok(!catalog.has('9-99'));
  const counts = catalog.get('1-1');
  for (const level of ['beginner0', 'beginner', 'intermediate', 'advanced']) assert.ok(counts[level] >= 1, level);
});

test('시각: ISO만, 미래 값은 now로 자름', () => {
  assert.ok(isIsoTime('2026-01-01T00:00:00Z'));
  assert.ok(isIsoTime('2026-01-01T09:00:00.123+09:00'));
  assert.ok(!isIsoTime('2026-01-01'));
  assert.ok(!isIsoTime('어제'));
  assert.ok(!isIsoTime(1700000000000));
  assert.equal(clampTime('2099-01-01T00:00:00Z', NOW), '2026-06-01T00:00:00.000Z');
  assert.equal(clampTime('2026-01-01T09:00:00+09:00', NOW), '2026-01-01T00:00:00.000Z');
});

test('프로필: 잘못된 level·ais는 거부, 정상은 통과', () => {
  const ok = { level: 'beginner', ais: [{ ai: 'chatgpt', plan: 'free' }], updatedAt: '2026-01-01T00:00:00Z' };
  assert.equal(checkLearnerProfile(ok, providers, NOW).ok, true);
  for (const bad of [
    { ...ok, level: 'expert' },
    { ...ok, ais: [] },
    { ...ok, ais: [{ ai: 'chatgpt', plan: 'nope' }] },
    { ...ok, ais: [{ ai: 'none' }, { ai: 'claude', plan: 'free' }] },
    { ...ok, updatedAt: 'yesterday' },
    null,
  ]) assert.equal(checkLearnerProfile(bad, providers, NOW).ok, false, JSON.stringify(bad));
});

test('퀴즈: 없는 레슨·점수 범위 밖은 거부', () => {
  const max = catalog.get('1-1').beginner0;
  const ok = { clientId: uuid(1), lessonId: '1-1', level: 'beginner0', correct: 0, total: max, at: '2026-01-01T00:00:00Z' };
  assert.equal(checkQuizResult(ok, catalog, NOW).ok, true);
  for (const bad of [
    { ...ok, lessonId: '9-99' },
    { ...ok, correct: -1 },
    { ...ok, correct: max + 1 },
    { ...ok, total: max + 1 },
    { ...ok, correct: 1.5 },
    { ...ok, clientId: 'not-uuid' },
    { ...ok, level: 'x' },
  ]) assert.equal(checkQuizResult(bad, catalog, NOW).ok, false, JSON.stringify(bad));
});

test('퀴즈: 문제 수를 줄인 레슨의 예전 결과(1-1 total 3)는 결과 하나·이관 묶음 모두 통과', async () => {
  const { readFileSync } = await import('node:fs');
  const lesson = JSON.parse(readFileSync(new URL('../content/lessons/1/1-1.json', import.meta.url), 'utf8'));
  for (const level of ['beginner0', 'beginner', 'intermediate', 'advanced']) {
    // 1-1은 형식 3이라 체크(quiz)가 모든 수준 공통이에요.
    assert.ok(lesson.quiz.length < 3, `${level}: 지금은 3문제보다 적음`);
    assert.equal(catalog.get('1-1')[level], 3, `${level}: 상한은 예전 수 3`);
    const old = { clientId: uuid(2), lessonId: '1-1', level, correct: 2, total: 3, at: '2026-01-01T00:00:00Z' };
    assert.equal(checkQuizResult(old, catalog, NOW).ok, true, level);
    assert.equal(checkQuizResult({ ...old, total: 4 }, catalog, NOW).ok, false, `${level}: 예전 수보다 크면 거부`);
  }
  const batch = {
    batchId: uuid(8),
    epoch: 0,
    progress: [{ lessonId: '1-1', seenAt: '2026-01-01T00:00:00Z', doneAt: '2026-01-01T00:10:00Z' }],
    quiz: [{ clientId: uuid(3), lessonId: '1-1', level: 'beginner', correct: 2, total: 3, at: '2026-01-01T00:10:00Z' }],
  };
  assert.equal(checkImportBatch(batch, catalog, providers, NOW).ok, true);
});

test('이관 묶음: 항목 수 초과는 tooMany, 같은 레슨 두 번은 거부, 미래 시각은 자름', () => {
  const base = { batchId: uuid(9), epoch: 0, progress: [], quiz: [] };
  const many = { ...base, progress: Array.from({ length: IMPORT_MAX_PROGRESS + 1 }, () => ({ lessonId: '1-1', seenAt: '2026-01-01T00:00:00Z' })) };
  const r = checkImportBatch(many, catalog, providers, NOW);
  assert.equal(r.ok, false);
  assert.equal(r.tooMany, true);
  const dup = { ...base, progress: [{ lessonId: '1-1', seenAt: '2026-01-01T00:00:00Z' }, { lessonId: '1-1', doneAt: '2026-01-01T00:00:00Z' }] };
  assert.equal(checkImportBatch(dup, catalog, providers, NOW).ok, false);
  const future = checkImportBatch(
    { ...base, startedAt: '2099-01-01T00:00:00Z', progress: [{ lessonId: '1-1', seenAt: '2099-01-01T00:00:00Z', doneAt: null }] },
    catalog,
    providers,
    NOW,
  );
  assert.equal(future.ok, true);
  assert.equal(future.value.startedAt, '2026-06-01T00:00:00.000Z');
  assert.equal(future.value.progress[0].seenAt, '2026-06-01T00:00:00.000Z');
  assert.equal(checkImportBatch({ ...base, epoch: -1 }, catalog, providers, NOW).ok, false);
  assert.equal(checkImportBatch({ ...base, batchId: 'x' }, catalog, providers, NOW).ok, false);
});
