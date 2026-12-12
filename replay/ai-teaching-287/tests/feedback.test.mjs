// lib/feedback.ts: 의견 보내기 검사 규칙과 피드백 전용 시도 제한 키(순수 함수).
// 본문 예시는 모두 지어낸 문장이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEEDBACK_BODY_MAX,
  FEEDBACK_KINDS,
  FEEDBACK_KIND_LABELS,
  FEEDBACK_NOADDR_KEY,
  checkFeedback,
  checkFeedbackBody,
  feedbackAttemptKeys,
  normalizeFeedbackAi,
  normalizeFeedbackLesson,
  normalizeFeedbackLevel,
  normalizeFeedbackPage,
} from '../lib/feedback.ts';
import { attemptKeys } from '../lib/auth/rate-limit.ts';
import { lessonCatalog, providerList } from '../lib/lesson-catalog.ts';

const lessonIds = lessonCatalog();
const realLesson = [...lessonIds.keys()][0];
const aiIds = providerList().map((p) => p.ai);
const ctx = { lessonIds, aiIds };
const base = { kind: 'confused', body: '예시 문장이 잘 이해되지 않아요.', page: '/lessons/x' };

test('종류: 다섯 값만 통과하고 화면 이름이 있다', () => {
  assert.deepEqual([...FEEDBACK_KINDS], ['confused', 'wrong', 'bug', 'idea', 'other']);
  assert.deepEqual(Object.values(FEEDBACK_KIND_LABELS), ['이해 안 돼요', '틀린 내용', '오류', '제안', '기타']);
  for (const kind of FEEDBACK_KINDS) assert.equal(checkFeedback({ ...base, kind }, ctx).ok, true);
  for (const kind of ['', 'Confused', 'spam', 'praise', null, 1, ['bug'], undefined]) {
    assert.equal(checkFeedback({ ...base, kind }, ctx).ok, false, `kind=${String(kind)}`);
  }
});

test('본문: 0자·공백만 거부, 1000자 통과, 1001자 거부(코드 포인트 기준)', () => {
  assert.equal(checkFeedbackBody('').ok, false);
  assert.equal(checkFeedbackBody('   \n\t ').ok, false);
  assert.equal(checkFeedbackBody(undefined).ok, false);
  assert.equal(checkFeedbackBody(123).ok, false);
  assert.equal(checkFeedbackBody('가').ok, true);
  assert.equal(checkFeedbackBody('가'.repeat(FEEDBACK_BODY_MAX)).ok, true);
  assert.equal(checkFeedbackBody('가'.repeat(FEEDBACK_BODY_MAX + 1)).ok, false);
  // 이모지는 UTF-16으로 2칸이지만 한 글자로 센다
  assert.equal(checkFeedbackBody('😀'.repeat(FEEDBACK_BODY_MAX)).ok, true);
  assert.equal(checkFeedbackBody('😀'.repeat(FEEDBACK_BODY_MAX + 1)).ok, false);
  // 앞뒤 공백은 길이에 넣지 않는다
  assert.equal(checkFeedbackBody(`  ${'가'.repeat(FEEDBACK_BODY_MAX)}  `).ok, true);
});

test('본문: 제어 문자는 지우고 줄바꿈은 남긴다', () => {
  const r = checkFeedbackBody(' 첫 줄\u0000\u0007\r\n둘째 줄\u007f ');
  assert.deepEqual(r, { ok: true, value: '첫 줄\n둘째 줄' });
  assert.equal(checkFeedbackBody('\u0001\u0002').ok, false);
});

test('화면 경로: 같은 사이트 경로만, 쿼리·해시 제거, 200자 이내', () => {
  assert.equal(normalizeFeedbackPage('/'), '/');
  assert.equal(normalizeFeedbackPage('/lessons/a?level=beginner#quiz'), '/lessons/a');
  assert.equal(normalizeFeedbackPage('/me#top'), '/me');
  for (const bad of [
    'https://example.com/x',
    'http://localhost:3000/',
    '//example.com/x',
    '/\\example.com',
    'javascript:alert(1)',
    'lessons/a',
    '',
    ' /lessons',
    '/a\nb',
    null,
    42,
  ]) {
    assert.equal(normalizeFeedbackPage(bad), null, `page=${String(bad)}`);
  }
  assert.equal(normalizeFeedbackPage('/' + 'a'.repeat(199)), '/' + 'a'.repeat(199));
  assert.equal(normalizeFeedbackPage('/' + 'a'.repeat(200)), null);
  assert.equal(checkFeedback({ ...base, page: 'https://example.com/' }, ctx).ok, false);
  assert.equal(checkFeedback({ ...base, page: '//example.com/' }, ctx).ok, false);
});

test('레슨·수준: 아는 값만, 모르면 null', () => {
  assert.ok(realLesson);
  assert.equal(normalizeFeedbackLesson(realLesson, lessonIds), realLesson);
  assert.equal(normalizeFeedbackLesson('no-such-lesson', lessonIds), null);
  assert.equal(normalizeFeedbackLesson(undefined, lessonIds), null);
  assert.equal(normalizeFeedbackLevel('beginner'), 'beginner');
  assert.equal(normalizeFeedbackLevel('expert'), null);
  assert.equal(normalizeFeedbackLevel(null), null);
});

test('AI: 아는 id만 남겨 중복 제거·정렬 후 쉼표로 잇는다', () => {
  assert.equal(normalizeFeedbackAi(['claude', 'chatgpt', 'claude'], aiIds), 'chatgpt,claude');
  assert.equal(normalizeFeedbackAi('gemini, chatgpt,unknownai', aiIds), 'chatgpt,gemini');
  assert.equal(normalizeFeedbackAi(['none'], aiIds), 'none');
  assert.equal(normalizeFeedbackAi(['unknownai'], aiIds), null);
  assert.equal(normalizeFeedbackAi([], aiIds), null);
  assert.equal(normalizeFeedbackAi(undefined, aiIds), null);
  assert.equal(normalizeFeedbackAi({ ai: 'claude' }, aiIds), null);
});

test('전체 검사: 모르는 레슨·수준·AI는 null로 저장', () => {
  const r = checkFeedback({ ...base, lessonId: 'nope', level: 'expert', ai: ['robot'] }, ctx);
  assert.deepEqual(r, {
    ok: true,
    value: { kind: 'confused', body: base.body, page: '/lessons/x', lessonId: null, level: null, ai: null },
  });
  const r2 = checkFeedback({ ...base, lessonId: realLesson, level: 'advanced', ai: ['gemini', 'claude'] }, ctx);
  assert.equal(r2.ok, true);
  assert.equal(r2.value.lessonId, realLesson);
  assert.equal(r2.value.level, 'advanced');
  assert.equal(r2.value.ai, 'claude,gemini');
});

test('시도 제한 키: fb: 접두어만 쓰고 계정용 키와 겹치지 않는다', () => {
  assert.deepEqual(feedbackAttemptKeys('192.0.2.1', null), ['fb:ip:192.0.2.1']);
  assert.deepEqual(feedbackAttemptKeys('192.0.2.1', '7'), ['fb:ip:192.0.2.1', 'fb:user:7']);
  assert.deepEqual(feedbackAttemptKeys(null, '7'), ['fb:user:7']);
  assert.deepEqual(feedbackAttemptKeys(null, null), [FEEDBACK_NOADDR_KEY]);
  assert.equal(FEEDBACK_NOADDR_KEY, 'fb:noaddr');
  const account = attemptKeys('someid', '192.0.2.1');
  for (const k of feedbackAttemptKeys('192.0.2.1', '7')) assert.ok(!account.includes(k));
});

test('사용자에게 보이는 문구는 해요체', () => {
  for (const m of Object.values(FEEDBACK_KIND_LABELS)) assert.ok(!/니다/.test(m));
});
