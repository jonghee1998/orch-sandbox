// 화면 검사 '레슨 전체 실습 블록 순회'를 여러 갈래로 동시에 돌려도 검사 수는 그대로인지 지켜요.
// (2026-12: 크기마다 약 370초가 한 줄로 돌아 CI 화면 검사가 17분 걸렸어요.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LESSON_WORKERS_MAX, lessonWorkers } from '../scripts/screens/checks.mjs';

test('lessonWorkers: SCREENS_WORKERS가 있으면 그 값, 없으면 CPU 수(최대 4), 이상한 값은 무시', () => {
  assert.equal(LESSON_WORKERS_MAX, 4);
  assert.equal(lessonWorkers({}, 4), 4);
  assert.equal(lessonWorkers({}, 16), 4, 'CPU가 많아도 4갈래까지');
  assert.equal(lessonWorkers({}, 2), 2);
  assert.equal(lessonWorkers({}, undefined), 1);
  assert.equal(lessonWorkers({ SCREENS_WORKERS: '1' }, 8), 1, '1이면 예전처럼 한 줄');
  assert.equal(lessonWorkers({ SCREENS_WORKERS: '6' }, 2), 6);
  for (const bad of ['0', '-2', '1.5', 'abc', '']) assert.equal(lessonWorkers({ SCREENS_WORKERS: bad }, 3), 3, `SCREENS_WORKERS=${JSON.stringify(bad)}`);
});

test('레슨 순회: 고른 레슨을 하나도 빼지 않고 갈래마다 나눠 가져가고, 갈래마다 같은 시작 상태(storageState)로 열어요', () => {
  const src = readFileSync('scripts/screens/run.mjs', 'utf8');
  const fn = (name) => {
    const i = src.indexOf(`async function ${name}(`);
    assert.ok(i >= 0, name);
    const j = src.indexOf('\nasync function ', i + 1);
    return src.slice(i, j < 0 ? undefined : j);
  };
  const all = fn('checkAllLessons');
  assert.match(all, /const lessons = selectedLessons\(\);/);
  assert.match(all, /const queue = \[\.\.\.lessons\];/, '모든 레슨이 한 줄(queue)에 들어가요');
  assert.match(all, /for \(let lesson = queue\.shift\(\); lesson; lesson = queue\.shift\(\)\) await checkLessonBlocks\(/, '갈래는 queue가 빌 때까지 가져가요');
  assert.match(all, /lessonWorkers\(process\.env, availableParallelism\(\)\)/);
  assert.match(all, /await Promise\.all\(Array\.from\(\{ length: n \}, worker\)\);/);
  assert.match(all, /storageState: state,/, '원래 컨텍스트의 쿠키·저장값을 복사해요');
  assert.match(all, /newPassContext\(browser,/, '첫 진입 게이트를 건너뛰는 같은 방식으로 열어요');
  assert.match(all, /const expected = lessons\.length \* LEVEL_KEYS\.length \* 2;/, '돌린 뒤에도 조합 수를 세어 빠짐이 없는지 확인해요');
  assert.match(all, /check\(counts\.total === expected,/);
  assert.match(all, /check\(counts\.bad === 0, `\$\{sizeName\}: 레슨 실습 블록 순회 \$\{counts\.total\}곳/);
  const one = fn('checkLessonBlocks');
  assert.match(one, /for \(const lv of LEVEL_KEYS\) \{\n\s+for \(const q of queries\) \{\n\s+counts\.total\+\+;/, '레슨마다 수준 × AI 쿼리를 모두 열어요');
  assert.match(one, /const queries = \['chatgpt:free,claude:free,gemini:free', 'none'\];/);
  assert.match(src, /await checkAllLessons\(browser, context, base, size\);/);
});
