import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  aiPillLabel,
  aiPlanUnverified,
  aiWithPlan,
  chapterPosition,
  choiceLetter,
  lessonKey,
  lessonNumber,
  planLabel,
  positionLabel,
  practiceTags,
  sortLessonIds,
  withQuery,
} from '../lib/lesson-page.ts';
import { parseAiQuery, practiceView, v3Practice } from '../lib/lesson-view.ts';
import { UI_TEXT, quizCountText, quizScoreText } from '../lib/ui-text.ts';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const PROVIDERS = JSON.parse(read('content/providers.json'));
const LESSON_IDS = [];
for (const dir of readdirSync(new URL('content/lessons/', root)))
  for (const f of readdirSync(new URL(`content/lessons/${dir}/`, root)))
    if (f.endsWith('.json')) LESSON_IDS.push(f.slice(0, -5));

// ---------- 순수 함수 ----------
test('lessonKey·sortLessonIds: 숫자 순서(1-10은 1-9 뒤), 형식이 틀린 id는 빠짐', () => {
  assert.deepEqual(lessonKey('3-5'), [3, 5]);
  assert.equal(lessonKey('x'), null);
  assert.deepEqual(sortLessonIds(['2-1', '1-10', '1-9', 'bad', '1-1']), ['1-1', '1-9', '1-10', '2-1']);
  const sorted = sortLessonIds(LESSON_IDS);
  assert.ok(sorted.length >= 13, `레슨 ${sorted.length}개`);
  assert.equal(sorted[0], '1-1');
  assert.equal(sorted.at(-1), [...sorted].sort((a, b) => lessonKey(a)[0] - lessonKey(b)[0] || lessonKey(a)[1] - lessonKey(b)[1]).at(-1));
});

test('확인 문제 수 문구는 실제 문제 수를 따른다(1-1은 2문제)', () => {
  assert.equal(quizCountText(2), '2문제');
  assert.equal(quizCountText(3), '3문제');
  assert.equal(quizScoreText(1, 2), '2문제 중 1문제를 맞혔어요.');
  const quiz = read('app/learn/[lesson]/QuizSection.tsx');
  assert.match(quiz, /quizCountText\(quiz\.length\)/, '제목 옆 문제 수는 quiz.length로');
  assert.ok(!('quizCount' in UI_TEXT.lesson), "고정 문구 '3문제'는 없어요");
});

test('lessonNumber·choiceLetter', () => {
  assert.equal(lessonNumber('1-3'), '1.3');
  assert.equal(lessonNumber('10-12'), '10.12');
  assert.deepEqual([0, 1, 2, 3].map(choiceLetter), ['A', 'B', 'C', 'D']);
});

test('chapterPosition·positionLabel: 같은 장 레슨과 지금 자리', () => {
  const p = chapterPosition(LESSON_IDS, '1-3');
  assert.deepEqual(p.ids, ['1-1', '1-2', '1-3', '1-4']);
  assert.equal(p.index, 2);
  assert.equal(p.total, 4);
  assert.equal(positionLabel(p.index, p.total), '4개 중 3번째');
  assert.equal(chapterPosition(LESSON_IDS, '3-5').total, 5);
  assert.deepEqual(chapterPosition(LESSON_IDS, 'nope'), { ids: [], index: -1, total: 0 });
});

test('practiceTags: 무료면 ok 태그, 유료면 일반 태그 + 사용량', () => {
  assert.deepEqual(practiceTags('free', 'light'), [
    { text: UI_TEXT.lesson.practiceTags.free, tone: 'ok' },
    { text: UI_TEXT.lesson.practiceTags.load.light, tone: 'plain' },
  ]);
  const paid = practiceTags('paid', 'heavy');
  assert.equal(paid[0].text, UI_TEXT.lesson.practiceTags.paid);
  assert.equal(paid[0].tone, 'plain');
  assert.equal(paid[1].text, UI_TEXT.lesson.practiceTags.load.heavy);
});

test('planLabel·aiWithPlan: providers 이름을 쓰고, 안 써봄은 이름만', () => {
  assert.equal(planLabel(PROVIDERS, 'chatgpt', 'free'), '무료');
  assert.equal(planLabel(PROVIDERS, 'chatgpt', 'zzz'), 'zzz');
  const prof = parseAiQuery('chatgpt:free,claude:pro', PROVIDERS);
  assert.equal(aiWithPlan(prof, PROVIDERS, 'chatgpt'), 'ChatGPT 무료');
  assert.equal(aiWithPlan(prof, PROVIDERS, 'claude'), 'Claude Pro');
  const none = parseAiQuery('none', PROVIDERS);
  assert.equal(aiWithPlan(none, PROVIDERS, 'none'), '안 써봄');
});

test('aiPillLabel: 미선택 null, 하나면 이름+요금제, 여럿이면 이름만', () => {
  assert.equal(aiPillLabel(null, PROVIDERS), null);
  assert.deepEqual(aiPillLabel(parseAiQuery('chatgpt:free', PROVIDERS), PROVIDERS), {
    short: 'ChatGPT 무료',
    full: 'ChatGPT 무료',
  });
  assert.deepEqual(aiPillLabel(parseAiQuery('chatgpt:free,gemini:free', PROVIDERS), PROVIDERS), {
    short: 'ChatGPT · Gemini',
    full: 'ChatGPT 무료, Gemini 무료',
  });
  assert.equal(aiPillLabel(parseAiQuery('none', PROVIDERS), PROVIDERS).short, '안 써봄');
});

test('aiWithPlan·aiPillLabel: 확인 안 된 요금제는 TODO 없는 글자 + full에 확인 중 안내', () => {
  const go = parseAiQuery('chatgpt:go', PROVIDERS);
  assert.equal(aiWithPlan(go, PROVIDERS, 'chatgpt'), 'ChatGPT Go');
  assert.equal(aiPlanUnverified(go, PROVIDERS, 'chatgpt'), true);
  const pill = aiPillLabel(go, PROVIDERS);
  assert.equal(pill.short, 'ChatGPT Go');
  assert.ok(!pill.short.includes('TODO') && !pill.full.includes('TODO'));
  assert.ok(pill.full.startsWith('ChatGPT Go') && pill.full.includes(UI_TEXT.lesson.planPending));
  const multi = aiPillLabel(parseAiQuery('chatgpt:free,gemini:ai-pro', PROVIDERS), PROVIDERS);
  assert.equal(multi.short, 'ChatGPT · Gemini');
  assert.ok(multi.full.includes(UI_TEXT.lesson.planPending) && !multi.full.includes('TODO'));
  for (const p of PROVIDERS)
    for (const pl of p.plans) {
      const prof = parseAiQuery(`${p.ai}:${pl.id}`, PROVIDERS);
      assert.equal(aiPlanUnverified(prof, PROVIDERS, p.ai), pl.label.includes('TODO(확인 필요)'), pl.label);
      assert.ok(!aiWithPlan(prof, PROVIDERS, p.ai).includes('TODO'));
    }
});

test('aiPillLabel: 확인된 요금제(plus·free)만이면 full에 안내 없음', () => {
  const prof = parseAiQuery('chatgpt:plus,claude:free', PROVIDERS);
  assert.equal(aiPlanUnverified(prof, PROVIDERS, 'chatgpt'), false);
  assert.equal(aiPillLabel(prof, PROVIDERS).full, 'ChatGPT Plus, Claude 무료');
  assert.ok(!aiPillLabel(parseAiQuery('chatgpt:free', PROVIDERS), PROVIDERS).full.includes(UI_TEXT.lesson.planPending));
  assert.equal(aiPlanUnverified(parseAiQuery('none', PROVIDERS), PROVIDERS, 'none'), false);
});

test('withQuery: level·ai만 그대로 붙이고 나머지는 버림', () => {
  assert.equal(withQuery('/learn/1-2', ''), '/learn/1-2');
  assert.equal(withQuery('/learn/1-2', null), '/learn/1-2');
  assert.equal(
    withQuery('/learn/1-2', 'level=beginner&ai=chatgpt:free,claude:pro&utm=x'),
    '/learn/1-2?level=beginner&ai=chatgpt%3Afree%2Cclaude%3Apro',
  );
  const back = new URLSearchParams(withQuery('/x', 'ai=chatgpt:free,claude:pro').split('?')[1]);
  assert.equal(back.get('ai'), 'chatgpt:free,claude:pro');
  assert.equal(withQuery('/x', new URLSearchParams({ level: 'advanced' })), '/x?level=advanced');
});

test('practiceView로 고른 블록: AI 미선택이면 비고(/start 안내), 고르면 고른 순서', () => {
  const lesson = JSON.parse(read('content/lessons/1/1-3.json'));
  // 1-3은 형식 3: 실습은 모든 수준 공통이고 화면에는 v3Practice로 넘겨요.
  const pr = v3Practice(lesson.practice);
  assert.deepEqual(practiceView(pr, null, PROVIDERS), []);
  const items = practiceView(pr, parseAiQuery('gemini:free,chatgpt:plus', PROVIDERS), PROVIDERS);
  assert.deepEqual(items.map((i) => i.ai), ['gemini', 'chatgpt']);
});

// ---------- 소스 검사(정적 생성·판정 경로) ----------
const PAGE = read('app/learn/[lesson]/page.tsx');
const BODY = read('app/learn/[lesson]/LessonBody.tsx');
/** 실습 칸 그림(LessonBody가 PracticeSectionView로 그려요) */
const PRACTICE = read('app/learn/[lesson]/PracticeSectionView.ts');
const FROM_QUERY = read('app/learn/[lesson]/LessonFromQuery.tsx');
const CONTROL = read('components/AiSheetHost.tsx');
const HOOK = read('components/useLearnerSettings.ts');
const HEADER = read('components/SiteHeader.tsx');
const COPY = read('components/CopyBlock.tsx');
const KEEP = read('components/KeepQueryLink.tsx');

test('레슨 page는 searchParams를 읽지 않고 13개를 정적 생성한다', () => {
  assert.ok(!/searchParams/.test(PAGE), 'page.tsx에 searchParams가 없어야 함');
  assert.ok(!/useSearchParams/.test(PAGE));
  assert.match(PAGE, /export function generateStaticParams/);
  assert.match(PAGE, /export const dynamicParams = false/);
});

test('?level·?ai는 Suspense 안 클라이언트 코드만 읽고, 헤더와 본문은 같은 훅 하나를 쓴다', () => {
  for (const [name, src] of [
    ['useLearnerSettings', HOOK],
    ['KeepQueryLink', KEEP],
  ]) {
    assert.match(src, /^'use client';/, `${name}는 클라이언트 코드`);
    assert.match(src, /useSearchParams\(\)/, `${name}는 useSearchParams를 씀`);
  }
  // 적용 순서는 순수 함수 resolveLearnerSettings 하나로(쿼리 > 저장값 > 기본값)
  assert.match(HOOK, /resolveLearnerSettings\(\{ level, ai \}, snapshot\.saved, providers\)/);
  for (const [name, src] of [
    ['LessonFromQuery', FROM_QUERY],
    ['AiSheetHost', CONTROL],
  ]) {
    assert.match(src, /^'use client';/, `${name}는 클라이언트 컴포넌트`);
    assert.match(src, /useLearnerSettings\((props\.)?providers\)/, `${name}는 useLearnerSettings를 씀`);
    assert.ok(!/useSearchParams|parseAiQuery|parseLevel/.test(src), `${name}는 쿼리를 따로 읽지 않음`);
  }
  // page: 본문은 Suspense로 감싸고 fallback은 beginner0·AI 미선택, '내 AI' 시트 호스트는 SiteHeader의 Suspense 안
  assert.match(PAGE, /<Suspense fallback=\{<LessonBody \{\.\.\.shared\} level=\{DEFAULT_LEVEL\} profile=\{null\} \/>\}>\s*<LessonFromQuery/);
  assert.match(HEADER, /<Suspense fallback=\{null\}>\s*<AiSheetHost /);
  assert.match(KEEP, /<Suspense fallback=\{<Link/);
});

test('실습 블록은 practiceChoice(→ practiceView·practiceAis·canDo)로만 고른다', () => {
  assert.match(BODY, /<PracticeSection\b/);
  assert.match(PRACTICE, /practiceChoice\(practice, profile, providers, picked\)/);
  for (const src of [BODY, PRACTICE, FROM_QUERY, PAGE]) {
    assert.ok(!/\bpracticeAis\(|\bcanDo\(/.test(src), 'practiceAis·canDo를 직접 부르지 않음');
    assert.ok(!/byAi\[/.test(src), 'byAi를 직접 고르지 않음');
  }
  // 수준별 내용은 levelView로
  assert.match(BODY, /levelView\(lesson, level\)/);
});

test('복사 버튼: navigator.clipboard, 실패하면 길게 눌러 복사 안내', () => {
  assert.match(COPY, /navigator\.clipboard/);
  assert.match(COPY, /t\.copyFail/);
  assert.equal(UI_TEXT.lesson.copyFail, '길게 눌러 선택해 복사해요');
});
