// 수준별 차이 설명 문서 회귀 테스트(DB 없음): PROJECT_PLAN·PM_HANDOFF가 형식 3 실제 동작(lib/lesson-view.ts v3Sections)과 같은지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { V3_TERM_LEVELS } from '../lib/lesson-view.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PLAN = read('docs/PROJECT_PLAN.md');
const HANDOFF = read('docs/PM_HANDOFF.md');

/** 수준 안내 절: '코스는 모두 같고' 항목부터 '이미 아는 모듈' 항목까지만 */
function levelSection(text) {
  const start = text.indexOf('**코스는 모두 같고');
  assert.ok(start >= 0, "PROJECT_PLAN에 '코스는 모두 같고' 항목이 있어야 해요");
  const itemStart = text.indexOf('\n  - 이미 아는 모듈', start);
  const itemEnd = text.indexOf('\n', itemStart + 1);
  assert.ok(itemStart > start, "'이미 아는 모듈' 항목이 '코스는 모두 같고' 뒤에 있어야 해요");
  return text.slice(start, itemEnd < 0 ? undefined : itemEnd);
}

test('옛 주장 문구(수준별 설명·실습·확인 문제 표, 3줄 요약·그림 공통)가 없다', () => {
  const old = ['설명·실습·확인 문제', '| 실습 | 화면 하나하나 따라 하기', '3줄 요약·그림은 공통'];
  for (const [name, text] of [['PROJECT_PLAN', PLAN], ['PM_HANDOFF', HANDOFF]]) {
    for (const phrase of old) assert.ok(!text.includes(phrase), `${name}에 옛 문구가 남았어요: ${phrase}`);
  }
});

test('수준 안내 절이 공통 소제목·왕초보 용어 풀이·levels 소제목 규칙을 각각 말한다', () => {
  const sec = levelSection(PLAN);
  assert.match(sec, /공통 소제목[^\n]*본문·실수·실습·체크[^\n]*(같다|똑같)/, '공통 소제목 문장');
  assert.match(sec, /왕초보[^\n]*에게만[^\n]*용어 풀이/, '왕초보 용어 풀이 문장');
  assert.match(sec, /levels[^\n]*소제목[^\n]*본문[^\n]*해당 수준에만/, 'levels 소제목 문장');
  assert.match(sec, /건너뛰기[^\n]*아직 없음/, '건너뛰기는 아직 없음 표시');
});

test('용어 풀이 수준은 왕초보뿐이다 — 값이 바뀌면 PROJECT_PLAN·CONTENT_GUIDE도 고쳐요', () => {
  assert.deepEqual([...V3_TERM_LEVELS], ['beginner0'], 'V3_TERM_LEVELS가 바뀌었어요. 문서(왕초보에게만 용어 풀이)도 같이 고치세요.');
});
