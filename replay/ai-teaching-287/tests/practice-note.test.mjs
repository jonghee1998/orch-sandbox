import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { practiceNeedsNote, practiceNoteReasons, sharedPracticeUnverified } from '../lib/practice-note.ts';
import { aiPlanUnverified } from '../lib/lesson-page.ts';
import { parseAiQuery } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { expectedPracticeBlocks } from '../scripts/screens/checks.mjs';

const read = (p) => JSON.parse(readFileSync(new URL('../content/' + p, import.meta.url), 'utf8'));
const providers = read('providers.json');
const T = 'TODO(확인 필요)';

test('TODO 없는 블록은 안내 이유 없음', () => {
  const item = { block: { steps: ['열어요.'], prompt: '안녕' } };
  assert.deepEqual(practiceNoteReasons(item, false), []);
  assert.equal(practiceNeedsNote(item, false), false);
});

test('단계·프롬프트·무료 대안의 TODO는 content, 제목 요금제는 plan', () => {
  assert.deepEqual(practiceNoteReasons({ block: { steps: ['열어요. (위치: ' + T + ')'] } }, false), ['content']);
  assert.deepEqual(practiceNoteReasons({ block: { steps: [], prompt: '쓰기 (' + T + ')' } }, false), ['content']);
  assert.deepEqual(practiceNoteReasons({ block: { steps: [] }, freeAlt: '대신 해요 ' + T }, false), ['content']);
  assert.deepEqual(practiceNoteReasons({ block: { steps: ['열어요.'] } }, true), ['plan']);
  assert.deepEqual(practiceNoteReasons({ block: { steps: [T] } }, true), ['content', 'plan']);
  assert.equal(practiceNeedsNote({ block: { steps: ['열어요.'] } }, true), true);
});

test('본문에 TODO 없이 제목 요금제만 확인 안 됨 → plan 한 번, 확인된 요금제면 없음', () => {
  const block = { block: { steps: ['열어요.'], prompt: '안녕' }, freeAlt: '대신 해요.' };
  const go = parseAiQuery('chatgpt:go', providers);
  assert.deepEqual(practiceNoteReasons(block, aiPlanUnverified(go, providers, 'chatgpt')), ['plan']);
  assert.equal(practiceNeedsNote(block, aiPlanUnverified(go, providers, 'chatgpt')), true);
  const free = parseAiQuery('chatgpt:free', providers);
  assert.deepEqual(practiceNoteReasons(block, aiPlanUnverified(free, providers, 'chatgpt')), []);
  assert.equal(practiceNeedsNote(block, aiPlanUnverified(free, providers, 'chatgpt')), false);
});

test('expectedPracticeBlocks: 확인 안 된 요금제 제목은 plan 이유를 더한다', () => {
  const lesson = read('lessons/1/1-1.json');
  const blocks = expectedPracticeBlocks(lesson, 'beginner', 'chatgpt:go', providers);
  assert.equal(blocks[0].title, 'ChatGPT Go');
  assert.ok(blocks[0].reasons.split(' ').includes('plan'));
  const free = expectedPracticeBlocks(lesson, 'beginner', 'chatgpt:free', providers);
  assert.ok(!(free[0].reasons ?? '').includes('plan'));
});

test('3-4 AI별 차이 블록: 기능 이름·위치 TODO가 note에만 있어도 content', () => {
  // 3장 형식 3 개편 뒤 메모리·프로젝트의 AI별 이름·위치·무료 여부는 실습 byAi.<AI>.note에 TODO로 남아 있어요.
  const lesson = read('lessons/3/3-4.json');
  for (const ai of ['chatgpt', 'claude', 'gemini']) {
    const b = lesson.practice.byAi[ai];
    assert.ok(b.note.includes(T), ai);
    assert.equal(practiceNeedsNote({ block: { steps: [], note: b.note } }, false), true, ai);
    for (const lv of ['beginner0', 'beginner', 'intermediate', 'advanced']) {
      const blocks = expectedPracticeBlocks(lesson, lv, `${ai}:free`, providers);
      assert.equal(blocks[0].noteCount, 1, `${ai} ${lv}`);
      assert.ok(blocks[0].reasons.split(' ').includes('content'), `${ai} ${lv}`);
    }
  }
});

test('ai=none: via 글자 포함, 블록은 하나', () => {
  const lesson = read('lessons/1/1-1.json');
  const blocks = expectedPracticeBlocks(lesson, 'beginner0', 'none', providers);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].ai, 'none');
  assert.ok(blocks[0].via && blocks[0].via.endsWith(UI_TEXT.lesson.via));
  assert.ok(!blocks[0].title.includes('TODO'));
});

test('여러 AI는 탭(practiceAis 순서) + 고른 블록 하나이고 via 없음, ai가 틀리면 빈 목록', () => {
  const lesson = read('lessons/1/1-3.json');
  const q = 'chatgpt:free,claude:free,gemini:free';
  const blocks = expectedPracticeBlocks(lesson, 'beginner', q, providers);
  assert.deepEqual(blocks.map((b) => b.ai), ['chatgpt']);
  assert.deepEqual(blocks[0].tabs, ['ChatGPT', 'Claude', 'Gemini']);
  assert.deepEqual(expectedPracticeBlocks(lesson, 'beginner', q, providers, 'gemini').map((b) => b.ai), ['gemini']);
  assert.ok(blocks.every((b) => b.via === null && (b.noteCount === 0 || b.noteCount === 1)));
  assert.deepEqual(expectedPracticeBlocks(lesson, 'beginner', 'chatgpt:free', providers)[0].tabs, []);
  assert.deepEqual(expectedPracticeBlocks(lesson, 'beginner', 'zzz', providers), []);
});

test('expectedPracticeBlocks: 실습이 없는 형식 3 레슨(2-1 개념 레슨)은 블록 0개(화면 검사가 멈추지 않음)', () => {
  const lesson = read('lessons/2/2-1.json');
  assert.equal(lesson.practice, undefined);
  for (const q of ['chatgpt:free,claude:free,gemini:free', 'none'])
    for (const lv of ['beginner0', 'beginner', 'intermediate', 'advanced'])
      assert.deepEqual(expectedPracticeBlocks(lesson, lv, q, providers), [], `${lv} ${q}`);
});

test('안내 문구에 화면 이름·위치, 기능, 한도가 모두 있고 해요체', () => {
  const n = UI_TEXT.lesson.unverifiedNote;
  assert.ok(n.includes('화면 이름·위치') && n.includes('기능') && n.includes('한도'));
  assert.match(n, /요\.$/);
});

test('새 형식 공통 단계·프롬프트의 TODO는 지우기 전에 잡아 공통 칸에 안내를 한 번 붙인다', () => {
  assert.equal(sharedPracticeUnverified(['열어요.'], '세 줄로 줄여 줘.'), false);
  assert.equal(sharedPracticeUnverified([], undefined), false);
  assert.equal(sharedPracticeUnverified(['파일 올리기 (' + T + ')'], undefined), true);
  assert.equal(sharedPracticeUnverified(['열어요.'], '줄여 줘 ' + T), true);
  // AI별 차이 블록이 비면 AI 블록 안내는 붙지 않아요 → 공통 칸이 따로 확인해야 해요
  assert.deepEqual(practiceNoteReasons({ block: { steps: [] } }, false), []);
  // 실제 렌더 순서·표시 횟수는 tests/practice-section.test.mjs가 PracticeSectionView를 그려 확인해요.
});
