// 새 형식(format 2) 레슨: 스키마(validateLesson)·분량과 금지 표현 검사(lib/lesson-style.ts)·화면 계산(aiBlockOf·canDo).
// 실제 레슨 중 새 형식에만 분량·금지 표현 검사를 적용하고, 옛 형식은 건너뛰는지도 확인해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEVELS, QUIZ_V2_MAX, QUIZ_V2_MIN, isPracticeV2, validateLesson } from '../lib/curriculum.ts';
import {
  BANNED_METAPHORS,
  EXPLAIN_MAX_PARAGRAPHS,
  PARAGRAPH_MAX_SENTENCES,
  bannedWordsIn,
  isV2Lesson,
  lessonStyleProblems,
  splitSentences,
} from '../lib/lesson-style.ts';
import { aiBlockOf, practiceView } from '../lib/lesson-view.ts';
import { canDo } from '../lib/providers.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { bareV2, goodV2 } from './helpers/lesson-v2.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GLOSSARY = new Set(['server']);
const ICONS = loadIconNames();
const PROVIDERS = JSON.parse(readFileSync(join(ROOT, 'content', 'providers.json'), 'utf8'));

const errorsOf = (mutate) => {
  const l = goodV2();
  mutate(l);
  return validateLesson(l, GLOSSARY, ICONS);
};
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음:\n${errs.join('\n')}`);

// ---------- 스키마 ----------
test('새 형식: 도식·common·material·byAi 없이도 통과한다', () => {
  const l = goodV2();
  for (const lv of LEVELS) delete l.byLevel[lv].practice.byAi;
  assert.deepEqual(validateLesson(l, GLOSSARY, ICONS), []);
  assert.deepEqual(validateLesson(goodV2(), GLOSSARY, ICONS), []);
});

test('새 형식: 공통 steps가 없거나 비면 오류', () => {
  hasError(errorsOf((l) => delete l.byLevel.beginner.practice.steps), /practice\.steps/);
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.steps = [])), /practice\.steps/);
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.steps = ['  '])), /practice\.steps/);
});

test('새 형식: check는 여전히 필수, 숙련자 selfCheck 2개 이상', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.check = '')), /check/);
  hasError(errorsOf((l) => delete l.byLevel.advanced.practice.selfCheck), /selfCheck/);
});

test('새 형식: AI별 블록에 prompt·check를 다시 쓰면 오류(공통은 한 번만)', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.byAi.chatgpt = { note: 'ChatGPT 앱', prompt: '복사' })), /byAi\.chatgpt\.prompt/);
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.byAi.claude = { check: '복사' })), /byAi\.claude\.check/);
});

test('새 형식: 차이가 없는 빈 블록·모르는 AI·none 밖 via는 오류', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.byAi.gemini = {})), /byAi\.gemini: 다른 점이 없으면/);
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.byAi.copilot = { note: 'x' })), /모르는 AI 'copilot'/);
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.byAi.claude = { via: 'gemini' })), /byAi\.claude\.via/);
});

test('새 형식: paidOnly 블록이 있으면 freeAlt 필요, via AI가 paidOnly면 none.paidOnly 필요', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.byAi.claude = { paidOnly: true, note: '유료 기능' })), /freeAlt/);
  hasError(
    errorsOf((l) => {
      const p = l.byLevel.beginner.practice;
      p.byAi.chatgpt = { paidOnly: true };
      p.freeAlt = '무료 대안';
    }),
    /none\.paidOnly/,
  );
});

test('format 값은 2·3이거나 없어야 하고, 옛 형식 실습에 공통 steps를 쓰면 오류', () => {
  hasError(errorsOf((l) => (l.format = 4)), /format/);
  // 새 형식 레슨에 format 3만 붙이면 형식 3에 없는 필드(summary·byLevel)로 오류
  hasError(errorsOf((l) => (l.format = 3)), /byLevel: format 3/);
  const legacy = goodV2();
  delete legacy.format;
  hasError(validateLesson(legacy, GLOSSARY, ICONS), /새 형식\(format 2\) 레슨에서만/);
});

test('isPracticeV2는 공통 steps가 있는 실습만 새 형식으로 본다', () => {
  assert.equal(isPracticeV2(goodV2().byLevel.beginner.practice), true);
  assert.equal(isPracticeV2({ common: 'x', check: 'y', minPlan: 'free', load: 'light', byAi: {} }), false);
});

// ---------- 화면 계산 ----------
test('aiBlockOf: 새 형식은 차이 블록만(공통 prompt는 넣지 않음), 없으면 빈 블록', () => {
  const p = goodV2().byLevel.beginner.practice;
  p.byAi.claude = { note: 'Claude에서는 이름이 달라요.' };
  assert.deepEqual(aiBlockOf(p, 'chatgpt'), { steps: [] });
  assert.deepEqual(aiBlockOf(p, 'claude'), { steps: [], note: 'Claude에서는 이름이 달라요.' });
  assert.deepEqual(aiBlockOf(p, 'none'), { steps: ['가짜 가입 단계'], via: 'chatgpt' });
});

test('canDo: 새 형식에서 none.via가 없으면 무료이고 paidOnly 블록이 없을 때만 true', () => {
  const p = goodV2().byLevel.beginner.practice;
  delete p.byAi;
  const none = { ais: [{ ai: 'none' }] };
  assert.equal(canDo(none, p, 'none', PROVIDERS), true);
  assert.equal(canDo(none, { ...p, byAi: { claude: { paidOnly: true } } }, 'none', PROVIDERS), false);
  assert.equal(canDo(none, { ...p, minPlan: 'paid' }, 'none', PROVIDERS), false);
  const free = { ais: [{ ai: 'claude', plan: 'free' }] };
  assert.equal(canDo(free, { ...p, byAi: { claude: { paidOnly: true } } }, 'claude', PROVIDERS), false);
  assert.equal(canDo(free, p, 'claude', PROVIDERS), true);
});

test('practiceView: 새 형식도 내 AI 순서대로 블록을 만든다', () => {
  const p = goodV2().byLevel.beginner.practice;
  const items = practiceView(p, { ais: [{ ai: 'gemini', plan: 'free' }, { ai: 'chatgpt', plan: 'free' }] }, PROVIDERS);
  assert.deepEqual(items.map((i) => i.ai), ['gemini', 'chatgpt']);
  assert.ok(items.every((i) => i.canDo && i.block.steps.length === 0));
});

// ---------- 분량·금지 표현 ----------
test('splitSentences: 마침표·물음표 뒤 공백으로 나누고, 따옴표 안은 나누지 않는다', () => {
  assert.deepEqual(splitSentences('첫 문장이에요. 둘째예요? 셋째요.'), ['첫 문장이에요.', '둘째예요?', '셋째요.']);
  assert.deepEqual(splitSentences("'저장.'이라고 써요."), ["'저장.'이라고 써요."]);
});

test('정상 가짜 새 형식 레슨은 분량·금지 표현 검사를 통과한다', () => {
  assert.deepEqual(lessonStyleProblems(goodV2()), []);
});

const styleOf = (mutate) => {
  const l = goodV2();
  mutate(l);
  return lessonStyleProblems(l);
};
const hasProblem = (probs, re) => assert.ok(probs.some((e) => re.test(e)), `기대 문제 ${re} 없음:\n${probs.join('\n')}`);

test(`문단이 ${EXPLAIN_MAX_PARAGRAPHS}개를 넘거나 문단에 문장이 ${PARAGRAPH_MAX_SENTENCES}개를 넘으면 잡는다`, () => {
  hasProblem(styleOf((l) => (l.byLevel.beginner.explain = ['가.', '나.', '다.', '라.', '마.'])), /beginner\.explain: 문단 5개/);
  hasProblem(styleOf((l) => (l.byLevel.intermediate.explain = ['하나예요. 둘이에요. 셋이에요.'])), /intermediate\.explain\[0\]: 문장 3개/);
});

test('이모지·느낌표·금지 비유·과한 칭찬·볼까요 남발을 잡는다', () => {
  hasProblem(styleOf((l) => (l.byLevel.beginner.misconception += ' 😊')), /misconception: 이모지/);
  hasProblem(styleOf((l) => (l.summary[0] = '정말 쉬워요!')), /'!' 1개/);
  hasProblem(styleOf((l) => (l.byLevel.beginner0.explain[1] = '컴퓨터는 서랍장이에요.')), /금지 표현 '서랍장'/);
  hasProblem(styleOf((l) => (l.byLevel.beginner0.practice.prompt = '서랍장에 비유해 줘.')), /prompt: 금지 표현 '서랍장'/);
  hasProblem(styleOf((l) => (l.byLevel.beginner.practice.check = '잘 됐다면 대단해요.')), /금지 표현 '대단해요'/);
  hasProblem(
    styleOf((l) => (l.byLevel.beginner.practice.steps = ['열어 볼까요?', '보내 볼까요?'])),
    /beginner: '볼까요\?' 2번/,
  );
});

test("금지 단어를 품은 다른 낱말(자동화·운동화 등)은 잡지 않고, 따로 쓴 '동화'는 잡는다", () => {
  assert.deepEqual(bannedWordsIn('반복 업무를 자동화해요.'), []);
  assert.deepEqual(bannedWordsIn('수동화된 절차와 운동화 재고 표'), []);
  assert.deepEqual(styleOf((l) => (l.byLevel.beginner0.explain[1] = '반복 업무를 자동화해요.')), []);
  assert.deepEqual(bannedWordsIn('동화 속 이야기처럼 들려요.'), ['동화']);
  // 예외 낱말과 금지 단어가 한 문장에 같이 있어도 금지 단어는 잡아요
  hasProblem(styleOf((l) => (l.byLevel.beginner0.explain[1] = '자동화는 동화 같아요.')), /금지 표현 '동화'/);
});

test('프롬프트·예시 자료 속 느낌표는 세지 않는다', () => {
  assert.deepEqual(
    styleOf((l) => {
      l.byLevel.beginner.practice.prompt = '급해! 세 줄로 줄여 줘.';
      l.byLevel.beginner.practice.material = '지어낸 공지: 오늘 회의 취소!';
    }),
    [],
  );
});

test('옛 형식 레슨은 검사하지 않는다(빈 결과)', () => {
  const l = goodV2();
  delete l.format;
  l.byLevel.beginner.explain = ['서랍장이에요!', '둘.', '셋.', '넷.', '다섯.'];
  assert.equal(isV2Lesson(l), false);
  assert.deepEqual(lessonStyleProblems(l), []);
  assert.ok(BANNED_METAPHORS.includes('서랍장'));
});

// ---------- 실제 레슨 ----------
function listJson(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listJson(p));
    else if (e.name.endsWith('.json')) out.push(p);
  }
  return out.sort();
}
const REAL = listJson(join(ROOT, 'content', 'lessons')).map((p) => JSON.parse(readFileSync(p, 'utf8')));
const REAL_GLOSSARY = glossaryIds(JSON.parse(readFileSync(join(ROOT, 'content', 'glossary.json'), 'utf8')));

test('실제 새 형식 레슨은 분량·금지 표현 검사를 통과한다(옛 형식은 대상 아님)', () => {
  const v2 = REAL.filter(isV2Lesson);
  assert.deepEqual(v2.flatMap(lessonStyleProblems), []);
  // 옛 형식은 검사 대상이 아니므로 언제나 빈 결과(형식 3은 tests/lesson-ch1.test.mjs가 봐요)
  for (const l of REAL.filter((x) => !isV2Lesson(x) && x.format === undefined)) assert.deepEqual(lessonStyleProblems(l), []);
});

// 형식 3으로 옮긴 장(4장·5장·6장·7장·8장·9장·10장은 2026-12-05 개편). 장마다 따로 옮기므로 번호 범위가 아니라 목록으로 봐요.
const V3_MODULES = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

test('형식 3은 장마다 옮겨요: 1~10장 모두 형식 3이고, 목록에 없는 장 레슨은 옛 형식이며 validateLesson을 그대로 통과한다', () => {
  for (const l of REAL.filter((x) => V3_MODULES.has(x.module))) assert.equal(l.format, 3, `${l.id}: 옮긴 장은 형식 3`);
  // 모든 장(1~10장)을 옮겼으므로 실제 레슨에는 옛 형식이 남아 있지 않아요.
  assert.deepEqual([...new Set(REAL.map((l) => l.module))].sort((a, b) => a - b), [...V3_MODULES]);
  const later = REAL.filter((l) => !V3_MODULES.has(l.module));
  assert.equal(later.length, 0);
  for (const l of later) {
    assert.equal(l.format, undefined, `${l.id}: 옮기지 않은 장은 개편 전까지 옛 형식`);
    assert.deepEqual(validateLesson(l, REAL_GLOSSARY, ICONS), []);
  }
});

// ---------- 새 형식 확인 문제 수(쉬운 레슨은 줄일 수 있음) ----------
test(`새 형식 퀴즈: ${QUIZ_V2_MIN}~${QUIZ_V2_MAX}개, 종류마다 많아야 1개, 상황 판단(situation)은 꼭 1개`, () => {
  const two = errorsOf((l) => (l.byLevel.beginner.quiz = l.byLevel.beginner.quiz.slice(0, 2)));
  assert.deepEqual(two, [], '상황 판단 + 오해 잡기 2개는 통과');
  const one = errorsOf((l) => (l.byLevel.beginner.quiz = l.byLevel.beginner.quiz.slice(0, 1)));
  assert.deepEqual(one, [], '상황 판단 1개도 통과');
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz = [])), /quiz는 1~3개/);
  hasError(
    errorsOf((l) => l.byLevel.beginner.quiz.push({ ...l.byLevel.beginner.quiz[0], q: '넷째 문제?' })),
    /quiz는 1~3개/,
  );
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz = l.byLevel.beginner.quiz.slice(1))), /kind 'situation'는 정확히 1개/);
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz[2].kind = 'misconception')), /kind 'misconception'는 많아야 1개/);
});

test('옛 형식 퀴즈는 여전히 정확히 3개·종류 하나씩', () => {
  const legacy = (mutate) => {
    const l = goodV2();
    delete l.format;
    for (const lv of LEVELS) {
      const p = l.byLevel[lv].practice;
      const block = { steps: p.steps, prompt: p.prompt };
      l.byLevel[lv].practice = {
        common: '가짜 실습 소개',
        check: p.check,
        ...(p.selfCheck ? { selfCheck: p.selfCheck } : {}),
        minPlan: 'free',
        load: 'light',
        byAi: { chatgpt: block, claude: block, gemini: block, none: { ...block, via: 'chatgpt' } },
      };
    }
    mutate(l);
    return validateLesson(l, GLOSSARY, ICONS);
  };
  assert.deepEqual(legacy(() => {}), []);
  const short = legacy((l) => (l.byLevel.beginner.quiz = l.byLevel.beginner.quiz.slice(0, 2)));
  hasError(short, /정확히 3개/);
  hasError(short, /kind 'apply'는 정확히 1개/);
});

// 1장(1-1~1-4)은 형식 3으로 옮겼어요. 실제 1장 검사는 tests/lesson-ch1.test.mjs에 있어요.
