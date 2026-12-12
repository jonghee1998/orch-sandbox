import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DIAGNOSIS_COUNT,
  diagnosisResult,
  emptyPicks,
  levelForCorrect,
  pickDiagnosis,
  surveyLevel,
  validateDiagnosis,
} from '../lib/diagnosis.ts';
import { LEVELS } from '../lib/curriculum.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

const DATA = JSON.parse(readFileSync(new URL('../content/diagnosis.json', import.meta.url), 'utf8'));
const QS = DATA.questions;
const clone = () => JSON.parse(JSON.stringify(DATA));
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// 정답 수가 n개가 되게 고른 답(앞 n문제는 정답, 나머지는 첫 오답)
function picksWithCorrect(n) {
  return QS.map((q, i) => (i < n ? q.answer : q.answer === 0 ? 1 : 0));
}

test('content/diagnosis.json은 검사를 통과하고 정확히 5문제다', () => {
  assert.deepEqual(validateDiagnosis(DATA), []);
  assert.equal(QS.length, DIAGNOSIS_COUNT);
  assert.equal(DIAGNOSIS_COUNT, 5);
});

test('진단 문제: 상황형(정의 암기 아님) — 세 종류가 다 있고, 정답 자리가 고루 섞였다', () => {
  const kinds = new Set(QS.map((q) => q.kind));
  assert.deepEqual([...kinds].sort(), ['apply', 'misconception', 'situation']);
  assert.ok(new Set(QS.map((q) => q.answer)).size >= 3, '정답 자리가 3곳 이상에 흩어져야 함');
  for (const q of QS) {
    assert.ok(!/(?:뜻은|정의는|무엇인가요)\??$/.test(q.q.trim()), `정의 맞히기 문제처럼 보여요: ${q.q}`);
    assert.ok(!q.q.includes('TODO') && q.choices.every((c) => !c.includes('TODO')), '진단 문제에 확인 필요 표시가 없어야 함');
  }
});

test('검사기: 문제 수·형식 오류를 잡는다', () => {
  assert.ok(validateDiagnosis(null).length > 0);
  assert.ok(validateDiagnosis({}).length > 0);
  assert.ok(validateDiagnosis([]).length > 0);

  const four = clone();
  four.questions.pop();
  assert.ok(validateDiagnosis(four).some((e) => e.includes('정확히 5개')));

  const six = clone();
  six.questions.push(six.questions[0]);
  assert.ok(validateDiagnosis(six).some((e) => e.includes('정확히 5개')));

  const notObj = clone();
  notObj.questions[0] = 'x';
  assert.ok(validateDiagnosis(notObj).some((e) => e.includes('[0]: 객체가 아니에요')));
});

test('검사기: 보기·정답·해설 규칙(CONTENT_GUIDE)', () => {
  const cases = [
    [(d) => (d.questions[0].answer = 9), '.answer'],
    [(d) => (d.questions[0].answer = 1.5), '.answer'],
    [(d) => (d.questions[1].choices = ['하나', '둘']), '3~4개'],
    [(d) => (d.questions[1].choices = ['가', '나', '다', '라', '마']), '3~4개'],
    [(d) => (d.questions[2].choices[1] = d.questions[2].choices[0]), '중복 보기'],
    [(d) => (d.questions[2].choices[1] = '  '), '빈 보기'],
    [(d) => (d.questions[3].choices[0] = '모두 정답이에요'), '모두 정답'],
    [(d) => (d.questions[3].choices[0] = '정답 없음'), '정답 없음'],
    [(d) => (d.questions[4].why = '짧은 해설이에요.'), '.why'],
    [(d) => (d.questions[4].q = ''), '.q가 비어'],
    [(d) => (d.questions[4].kind = 'definition'), '.kind'],
    [(d) => (d.questions[0].choices = 'A,B,C'), '문자열 배열'],
  ];
  for (const [mutate, want] of cases) {
    const d = clone();
    mutate(d);
    const errs = validateDiagnosis(d);
    assert.ok(errs.some((e) => e.includes(want)), `'${want}' 오류가 나와야 함: ${JSON.stringify(errs)}`);
  }
});

test('검사기: 세 종류 중 빠진 kind와 한 자리에 몰린 정답을 잡는다', () => {
  const d = clone();
  for (const q of d.questions) q.kind = 'situation';
  const errs = validateDiagnosis(d);
  assert.ok(errs.some((e) => e.includes("'misconception'")));
  assert.ok(errs.some((e) => e.includes("'apply'")));

  const same = clone();
  for (const q of same.questions) {
    const right = q.choices[q.answer];
    q.choices = [right, ...q.choices.filter((_, i) => i !== q.answer)];
    q.answer = 0;
  }
  assert.ok(validateDiagnosis(same).some((e) => e.includes('정답 자리가 같아요')));
});

test('levelForCorrect: 0~1 왕초보 · 2 초보 · 3~4 보통 · 5 숙련자', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map(levelForCorrect),
    ['beginner0', 'beginner0', 'beginner', 'intermediate', 'intermediate', 'advanced'],
  );
  for (let n = 0; n <= 5; n++) assert.ok(LEVELS.includes(levelForCorrect(n)));
  for (const bad of [-1, 6, 2.5, NaN]) assert.throws(() => levelForCorrect(bad), RangeError);
});

test('채점: 실제 문제로 정답 수마다 추천 수준이 맞다', () => {
  const want = ['beginner0', 'beginner0', 'beginner', 'intermediate', 'intermediate', 'advanced'];
  for (let n = 0; n <= 5; n++) {
    const r = diagnosisResult(picksWithCorrect(n), QS);
    assert.equal(r.correct, n);
    assert.equal(r.answered, 5);
    assert.equal(r.complete, true);
    assert.equal(r.recommended, want[n], `정답 ${n}개`);
  }
});

test('채점: 다 풀기 전에는 추천 수준이 없다', () => {
  const empty = diagnosisResult(emptyPicks(), QS);
  assert.deepEqual(empty, { total: 5, answered: 0, correct: 0, complete: false, recommended: null });
  const four = picksWithCorrect(5);
  four[4] = null;
  const r = diagnosisResult(four, QS);
  assert.equal(r.answered, 4);
  assert.equal(r.correct, 4);
  assert.equal(r.complete, false);
  assert.equal(r.recommended, null);
});

test('pickDiagnosis: 고르면 잠기고, 범위 밖 값은 무시하며, 원래 배열을 바꾸지 않는다', () => {
  const start = emptyPicks();
  const a = pickDiagnosis(start, 0, 2, QS);
  assert.deepEqual(start, [null, null, null, null, null]);
  assert.equal(a[0], 2);
  assert.deepEqual(pickDiagnosis(a, 0, 1, QS), a, '한 번 고른 문제는 바뀌지 않음');
  assert.deepEqual(pickDiagnosis(a, 1, 9, QS), a, '없는 보기');
  assert.deepEqual(pickDiagnosis(a, 1, -1, QS), a);
  assert.deepEqual(pickDiagnosis(a, 7, 0, QS), a, '없는 문제');
  assert.notEqual(pickDiagnosis(a, 7, 0, QS), a, '항상 새 배열');
  let p = start;
  QS.forEach((q, i) => (p = pickDiagnosis(p, i, q.answer, QS)));
  assert.equal(diagnosisResult(p, QS).recommended, 'advanced');
});

test("surveyLevel: '잘 모르겠어요'는 확정 전 null, 확정하면 그 수준, 다른 선택은 그대로", () => {
  assert.equal(surveyLevel('unsure', null), null);
  assert.equal(surveyLevel('unsure', 'intermediate'), 'intermediate');
  assert.equal(surveyLevel('beginner', 'advanced'), 'beginner');
  assert.equal(surveyLevel(null, 'advanced'), null);
});

test('화면 문구: 진단 안내는 해요체이고 확정 전 안내가 있다', () => {
  const d = UI_TEXT.survey.diagnosis;
  for (const k of ['title', 'hint', 'confirm', 'confirmed', 'retry', 'needConfirm', 'pickHint']) assert.ok(d[k]?.trim(), k);
  assert.ok(!UI_TEXT.survey.unsure.who.includes('일단 왕초보'), "'잘 모르겠어요' 설명이 진단 안내로 바뀜");
});

test('StartSurvey: 모르겠어요면 진단을 열고, 확정한 수준만 설문 저장 경로로 보낸다', () => {
  const s = src('app/start/StartSurvey.tsx');
  assert.ok(s.includes('surveyLevel(levelChoice, diagLevel)'), '수준은 surveyLevel로 정함(확정 전 null)');
  assert.ok(!s.includes('UNSURE_LEVEL.value'), '모르겠어요를 바로 왕초보로 바꾸지 않음');
  assert.ok(/levelChoice === UNSURE \? \(\s*<DiagnosisPanel/.test(s), '모르겠어요를 고를 때만 진단을 그림');
  assert.ok(s.includes('onConfirm={setDiagLevel}'));
  assert.ok(s.includes('saveSurveyProfile(surveyLearnerProfile(level, profile.ais))'), '확정 값은 2단계 설문 저장 경로로');
  assert.ok(s.includes('t.diagnosis.needConfirm'));
  assert.ok(!s.includes('server-session'));
});

test('DiagnosisPanel: 채점은 lib/diagnosis, 확정 버튼은 onConfirm, 수준 알약은 설문 라디오와 이름이 다르다', () => {
  const s = src('app/start/DiagnosisPanel.tsx');
  assert.ok(s.startsWith("'use client'"));
  assert.ok(s.includes('diagnosisResult(picks, questions)'));
  assert.ok(s.includes('pickDiagnosis(picks, qi, ci, questions)'));
  assert.ok(s.includes('onConfirm(selected)'));
  assert.ok(s.includes('name="dx-level"'));
  assert.ok(!s.includes('name="level"'), '설문 수준 라디오(name=level)와 섞이지 않음');
  assert.ok(s.includes('result.recommended'));
  assert.ok(!s.includes('fetch('), '진단 패널은 저장하지 않음(저장은 설문 경로)');
});

test('/start 페이지: 빌드 때 진단 파일을 검사하고 넘긴다(정적 유지)', () => {
  const s = src('app/start/page.tsx');
  assert.ok(s.includes('validateDiagnosis(data)'));
  assert.ok(s.includes("content/diagnosis.json"));
  assert.ok(s.includes('diagnosis={loadDiagnosis().questions}'));
  assert.ok(!s.includes('server-session'));
});
