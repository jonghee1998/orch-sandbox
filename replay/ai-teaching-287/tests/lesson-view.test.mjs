import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { AI_IDS, LEVELS, isPracticeV2 } from '../lib/curriculum.ts';
import { bareV2, goodV2 } from './helpers/lesson-v2.mjs';
import { canDo, practiceAis } from '../lib/providers.ts';
import {
  parseLevel,
  parseAiQuery,
  formatAiQuery,
  levelView,
  practiceView,
  practiceChoice,
  NO_AI_PROFILE,
  lessonNeighbors,
  LEVEL_OPTIONS,
  UNSURE_LEVEL,
  AI_OPTIONS,
  v3Practice,
} from '../lib/lesson-view.ts';

const root = new URL('../content/', import.meta.url);
const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const PROVIDERS = readJson('providers.json');
const CURRICULUM = readJson('curriculum.json');

const LESSONS = [];
for (const dir of readdirSync(new URL('lessons/', root))) {
  for (const f of readdirSync(new URL(`lessons/${dir}/`, root))) {
    if (f.endsWith('.json')) LESSONS.push(readJson(`lessons/${dir}/${f}`));
  }
}

/** 수준별 실습: 형식 3(1장)은 공통 practice 하나를 화면처럼 v3Practice로 넘기고, 옛·새 형식은 byLevel */
const practiceOf = (lesson, lv) => (lesson.format === 3 ? v3Practice(lesson.practice) : lesson.byLevel[lv].practice);
/** 수준마다 따로 쓴 레슨(옛·새 형식). 형식 3은 levelView를 쓰지 않아요(tests/lesson-v3.test.mjs). */
// 1~10장을 모두 형식 3으로 옮겨 실제 옛 형식 레슨이 없어졌어요. 옛 형식 화면·검사 경로는 옮기기 전 10-1을 떠 둔 픽스처로 봐요.
const LEGACY_FIXTURE = JSON.parse(readFileSync(new URL('../tests/fixtures/legacy-lesson-10-1.json', root), 'utf8'));
const CLASSIC = [...LESSONS.filter((l) => l.format !== 3), LEGACY_FIXTURE];
/** 실습이 있는 레슨(형식 3은 실습이 선택 — 개념 레슨에는 없어요) */
const WITH_PRACTICE = LESSONS.filter((l) => l.format !== 3 || l.practice);

test('content: 레슨 파일이 있고(개수는 content/lessons에서 계산), 커리큘럼 모듈 10개', () => {
  assert.ok(LESSONS.length >= 13, `레슨 ${LESSONS.length}개`);
  assert.equal(CURRICULUM.length, 10);
});

test('levelView: 옛·새 형식 레슨 × 4수준에서 lede·body가 수준끼리 서로 다르다', () => {
  const problems = [];
  // 1~10장은 모두 형식 3으로 옮겼고, 수준별로 따로 쓴 옛 형식은 픽스처(10-1)로 봐요.
  assert.ok(CLASSIC.length > 0, `옛·새 형식 레슨 ${CLASSIC.length}개`);
  for (const lesson of CLASSIC) {
    const views = LEVELS.map((lv) => [lv, levelView(lesson, lv)]);
    for (const [lv, v] of views) {
      const c = lesson.byLevel[lv];
      assert.equal(v.lede, c.explain[0]);
      assert.deepEqual(v.body, c.explain.slice(1));
      assert.equal(v.misconception, c.misconception);
      assert.equal(v.quiz, c.quiz);
      assert.equal(v.practice, c.practice);
      assert.ok(v.lede.trim().length > 0, `${lesson.id} ${lv}: lede가 비어 있음`);
    }
    for (let i = 0; i < views.length; i++) {
      for (let j = i + 1; j < views.length; j++) {
        const [a, va] = views[i];
        const [b, vb] = views[j];
        if (va.lede === vb.lede) problems.push(`${lesson.id}: ${a}·${b} lede 같음`);
        if (JSON.stringify(va.body) === JSON.stringify(vb.body)) problems.push(`${lesson.id}: ${a}·${b} body 같음`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('parseLevel: 아는 값은 그대로, 없거나 모르는 값은 beginner0', () => {
  for (const lv of LEVELS) assert.equal(parseLevel(lv), lv);
  for (const x of [undefined, null, '', 'expert', 'BEGINNER', 3, ['beginner']]) assert.equal(parseLevel(x), 'beginner0');
});

test('parseAiQuery: 정상 입력', () => {
  assert.deepEqual(parseAiQuery('chatgpt:free,claude:pro', PROVIDERS), {
    ais: [
      { ai: 'chatgpt', plan: 'free' },
      { ai: 'claude', plan: 'pro' },
    ],
  });
  assert.deepEqual(parseAiQuery('none', PROVIDERS), { ais: [{ ai: 'none' }] });
  assert.deepEqual(parseAiQuery('gemini:unknown', PROVIDERS), { ais: [{ ai: 'gemini', plan: 'unknown' }] });
});

test('parseAiQuery: 잘못된 입력은 null', () => {
  for (const s of [
    undefined,
    null,
    '',
    'none,chatgpt:free', // none과 다른 AI 같이
    'chatgpt:free,none',
    'chatgpt:gold', // 없는 요금제
    'claude:ai-pro', // 다른 AI의 요금제
    'chatgpt:free,chatgpt:plus', // 중복
    'none,none',
    'chatgpt', // 요금제 없음
    'none:free', // none에 요금제
    'copilot:free', // 모르는 AI
    'chatgpt:free:x',
    'chatgpt:free,',
  ]) {
    assert.equal(parseAiQuery(s, PROVIDERS), null, `null이어야 함: ${String(s)}`);
  }
});

test('formatAiQuery ↔ parseAiQuery 왕복', () => {
  for (const s of ['chatgpt:free,claude:pro', 'none', 'gemini:ai-pro', 'claude:max,gemini:free,chatgpt:plus']) {
    const p = parseAiQuery(s, PROVIDERS);
    assert.ok(p, s);
    assert.equal(formatAiQuery(p), s);
    assert.deepEqual(parseAiQuery(formatAiQuery(p), PROVIDERS), p);
  }
});

test('practiceView: profile이 null이면 빈 목록', () => {
  for (const lesson of WITH_PRACTICE) {
    assert.deepEqual(practiceView(practiceOf(lesson, 'beginner0'), null, PROVIDERS), []);
  }
});

/** 새 형식 실습의 AI별 블록 기대값: 그 AI의 차이 필드만, 차이가 없으면 { steps: [] } (공통 단계·프롬프트·확인은 넣지 않음) */
function expectedV2Block(practice, ai) {
  const d = practice.byAi?.[ai] ?? {};
  const out = { steps: d.steps ?? [] };
  for (const k of ['note', 'paidOnly', 'via']) if (d[k] !== undefined) out[k] = d[k];
  return out;
}

test('practiceView: practiceAis 순서·canDo 결과와 일치(실제 레슨 + 새 형식 픽스처)', () => {
  const queries = ['chatgpt:free,claude:pro', 'claude:free,gemini:ai-pro,chatgpt:unknown', 'none', 'gemini:free'];
  // 실제 레슨이 새 형식으로 옮겨 가도 같은 경로로 검사해요. 픽스처는 도식·AI별 블록이 없는 새 형식도 포함해요.
  for (const lesson of [...WITH_PRACTICE, goodV2(), bareV2()]) {
    for (const lv of LEVELS) {
      const practice = practiceOf(lesson, lv);
      for (const q of queries) {
        const profile = parseAiQuery(q, PROVIDERS);
        const items = practiceView(practice, profile, PROVIDERS);
        assert.deepEqual(
          items.map((x) => x.ai),
          practiceAis(profile, PROVIDERS),
        );
        for (const it of items) {
          const ok = canDo(profile, practice, it.ai, PROVIDERS);
          assert.equal(it.canDo, ok);
          if (isPracticeV2(practice)) {
            // 새 형식: 차이 블록만(공통 prompt·check는 블록에 없음)
            assert.deepEqual(it.block, expectedV2Block(practice, it.ai), `${lesson.id} ${lv} ${it.ai}`);
            assert.ok(!('prompt' in it.block) && !('check' in it.block));
          } else {
            // 옛 형식: AI 블록 그대로(참조 동일)
            assert.equal(it.block, practice.byAi[it.ai]);
          }
          if (ok) assert.ok(!('freeAlt' in it), `${lesson.id} ${lv} ${it.ai}: 되는 실습에 freeAlt`);
          else assert.equal(it.freeAlt, practice.freeAlt);
        }
      }
    }
  }
});

test('practiceView: 무료 요금제 + minPlan paid면 freeAlt 포함, 유료면 없음', () => {
  const base = practiceOf(LESSONS[0], 'beginner0');
  const paid = { ...JSON.parse(JSON.stringify(base)), minPlan: 'paid', freeAlt: '가짜 무료 대안' };
  const items = practiceView(paid, parseAiQuery('claude:pro,chatgpt:free', PROVIDERS), PROVIDERS);
  assert.deepEqual(
    items.map((x) => [x.ai, x.canDo, x.freeAlt]),
    [
      ['claude', true, undefined],
      ['chatgpt', false, '가짜 무료 대안'],
    ],
  );
  assert.ok(!('freeAlt' in items[0]));
  const none = practiceView(paid, parseAiQuery('none', PROVIDERS), PROVIDERS);
  assert.deepEqual(
    none.map((x) => [x.ai, x.canDo, x.freeAlt]),
    [['none', false, '가짜 무료 대안']],
  );
});

test('practiceChoice: 실제 AI 하나 → 그 AI, 탭 없음', () => {
  const p = practiceOf(LESSONS[0], 'beginner');
  const c = practiceChoice(p, parseAiQuery('claude:free', PROVIDERS), PROVIDERS, 'chatgpt');
  assert.deepEqual([c.tabs, c.item.ai, c.noAi], [[], 'claude', false]);
});

test('practiceChoice: 실제 AI 둘 이상 → 탭(고른 순서), picked가 목록에 있으면 그것, 없으면 처음 고른 AI', () => {
  const p = practiceOf(LESSONS[0], 'beginner');
  const profile = parseAiQuery('gemini:free,chatgpt:free', PROVIDERS);
  assert.deepEqual(practiceChoice(p, profile, PROVIDERS).tabs, ['gemini', 'chatgpt']);
  assert.equal(practiceChoice(p, profile, PROVIDERS, null).item.ai, 'gemini');
  assert.equal(practiceChoice(p, profile, PROVIDERS, 'chatgpt').item.ai, 'chatgpt');
  assert.equal(practiceChoice(p, profile, PROVIDERS, 'claude').item.ai, 'gemini');
  assert.equal(practiceChoice(p, profile, PROVIDERS, 'none').item.ai, 'gemini');
});

test('practiceChoice: 미선택·안 써봄 → 안 써봄 블록 하나(via), 요금제 판정은 고른 AI 기준', () => {
  const base = practiceOf(LESSONS[0], 'beginner0');
  for (const [profile, noAi] of [[null, true], [parseAiQuery('none', PROVIDERS), false]]) {
    const c = practiceChoice(base, profile, PROVIDERS, 'chatgpt');
    assert.deepEqual([c.tabs, c.item.ai, c.noAi], [[], 'none', noAi]);
  }
  assert.equal(practiceChoice(base, null, PROVIDERS).profile, NO_AI_PROFILE);
  const paid = { ...JSON.parse(JSON.stringify(base)), minPlan: 'paid', freeAlt: '가짜 무료 대안' };
  const profile = parseAiQuery('claude:pro,chatgpt:free', PROVIDERS);
  const pro = practiceChoice(paid, profile, PROVIDERS).item;
  assert.deepEqual([pro.ai, pro.canDo, pro.freeAlt], ['claude', true, undefined]);
  const free = practiceChoice(paid, profile, PROVIDERS, 'chatgpt').item;
  assert.deepEqual([free.ai, free.canDo, free.freeAlt], ['chatgpt', false, '가짜 무료 대안']);
});

test('lessonNeighbors: 이전·다음 id', () => {
  const ids = ['1-1', '1-2', '1-3'];
  assert.deepEqual(lessonNeighbors(ids, '1-1'), { prev: null, next: '1-2' });
  assert.deepEqual(lessonNeighbors(ids, '1-2'), { prev: '1-1', next: '1-3' });
  assert.deepEqual(lessonNeighbors(ids, '1-3'), { prev: '1-2', next: null });
  assert.deepEqual(lessonNeighbors(ids, '9-9'), { prev: null, next: null });
});

test('설문 선택지: 수준 4개·AI 4개·잘 모르겠어요', () => {
  assert.equal(LEVEL_OPTIONS.length, 4);
  assert.deepEqual(
    LEVEL_OPTIONS.map((o) => o.value),
    [...LEVELS],
  );
  for (const o of LEVEL_OPTIONS) {
    assert.ok(o.label.trim() && o.who.trim(), `${o.value} 문구 비어 있음`);
  }
  assert.equal(new Set(LEVEL_OPTIONS.map((o) => o.label)).size, 4);
  assert.equal(UNSURE_LEVEL.value, 'beginner0');
  assert.equal(UNSURE_LEVEL.label, '잘 모르겠어요');
  assert.equal(AI_OPTIONS.length, 4);
  assert.deepEqual(
    AI_OPTIONS.map((o) => o.value),
    [...AI_IDS],
  );
  assert.deepEqual(
    AI_OPTIONS.map((o) => o.label),
    ['ChatGPT', 'Claude', 'Gemini', '안 써봄'],
  );
});
