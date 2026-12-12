import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { formatAiQuery, parseAiQuery, parseLevel } from '../lib/lesson-view.ts';
import { toggleAi, plansFor, aiHasUnverifiedPlan, planDisplayLabel, surveyProfile, surveyHref, surveyDoneHref, FIRST_LESSON_ID } from '../lib/survey.ts';
import { firstLessonByModule } from '../lib/home.ts';

const root = new URL('../content/', import.meta.url);
const PROVIDERS = JSON.parse(readFileSync(new URL('providers.json', root), 'utf8'));

test('toggleAi: 여러 개 고르기, 순서는 AI_IDS 순서', () => {
  assert.deepEqual(toggleAi([], 'gemini'), ['gemini']);
  assert.deepEqual(toggleAi(['gemini'], 'chatgpt'), ['chatgpt', 'gemini']);
  assert.deepEqual(toggleAi(['chatgpt', 'gemini'], 'chatgpt'), ['gemini']);
});

test("toggleAi: '안 써봄'은 단독", () => {
  assert.deepEqual(toggleAi(['chatgpt', 'claude'], 'none'), ['none']);
  assert.deepEqual(toggleAi(['none'], 'claude'), ['claude']);
  assert.deepEqual(toggleAi(['none'], 'none'), []);
});

test('plansFor: providers.json 요금제, 안 써봄은 빈 목록', () => {
  assert.ok(plansFor(PROVIDERS, 'chatgpt').some((p) => p.id === 'free'));
  assert.deepEqual(plansFor(PROVIDERS, 'none'), []);
});

test("planDisplayLabel: 'TODO(확인 필요)'는 지우고 확인 여부를 함께 돌려준다", () => {
  assert.deepEqual(planDisplayLabel('Go TODO(확인 필요)'), { text: 'Go', unverified: true });
  assert.deepEqual(planDisplayLabel('  Google AI Pro   TODO(확인 필요) '), { text: 'Google AI Pro', unverified: true });
  assert.deepEqual(planDisplayLabel('무료'), { text: '무료', unverified: false });
  for (const p of PROVIDERS)
    for (const pl of p.plans) {
      const d = planDisplayLabel(pl.label);
      assert.ok(!d.text.includes('TODO'), pl.label);
      assert.equal(d.unverified, pl.label.includes('TODO(확인 필요)'), pl.label);
      assert.ok(d.text.length > 0);
    }
  assert.equal(aiHasUnverifiedPlan(PROVIDERS, 'chatgpt'), true);
  assert.equal(aiHasUnverifiedPlan(PROVIDERS, 'gemini'), true);
  assert.equal(aiHasUnverifiedPlan(PROVIDERS, 'none'), false);
});

test('StartSurvey: 라디오 계약 유지, 이름은 planDisplayLabel로 그림, 안내는 AI 줄마다 한 번', () => {
  const src = readFileSync(new URL('../app/start/StartSurvey.tsx', import.meta.url), 'utf8');
  assert.ok(src.includes('planDisplayLabel(pl.label).text'));
  assert.ok(src.includes('name={`plan-${ai}`}'));
  assert.ok(src.includes('value={pl.id}'));
  assert.ok(src.includes('checked={plans[ai] === pl.id}'));
  assert.ok(src.includes('onChange={() => setPlans((cur) => ({ ...cur, [ai]: pl.id }))}'));
  assert.ok(src.includes('<label key={pl.id}>'));
  assert.ok(src.includes('aiHasUnverifiedPlan(providers, ai)'));
  assert.ok(src.includes('t.planPendingNote'));
  assert.ok(!/TODO\\\(확인 필요\\\)/.test(src), 'StartSurvey에서 TODO 표시를 지우는 정규식이 없어야 함');
});

test('확인 안 된 요금제를 골라도 같은 id로 Profile·주소를 만든다', () => {
  const profile = surveyProfile(['chatgpt', 'gemini'], { chatgpt: 'go', gemini: 'ai-pro' }, PROVIDERS);
  assert.deepEqual(profile, {
    ais: [
      { ai: 'chatgpt', plan: 'go' },
      { ai: 'gemini', plan: 'ai-pro' },
    ],
  });
  const url = new URL(surveyHref('beginner', profile), 'http://localhost');
  const ai = url.searchParams.get('ai');
  assert.ok(ai.includes('chatgpt:go') && ai.includes('gemini:ai-pro'), ai);
  assert.ok(!url.search.includes('TODO'));
});

test('surveyProfile: 요금제를 다 골라야 Profile, 아니면 null', () => {
  assert.equal(surveyProfile([], {}, PROVIDERS), null);
  assert.equal(surveyProfile(['chatgpt', 'claude'], { chatgpt: 'free' }, PROVIDERS), null);
  assert.equal(surveyProfile(['chatgpt'], { chatgpt: 'no-such-plan' }, PROVIDERS), null);
  assert.deepEqual(surveyProfile(['chatgpt', 'claude'], { chatgpt: 'free', claude: 'pro' }, PROVIDERS), {
    ais: [
      { ai: 'chatgpt', plan: 'free' },
      { ai: 'claude', plan: 'pro' },
    ],
  });
  assert.deepEqual(surveyProfile(['none'], { chatgpt: 'free' }, PROVIDERS), { ais: [{ ai: 'none' }] });
});

test('surveyHref: /learn/1-1 주소, ai 값은 formatAiQuery 결과이고 다시 해석된다', () => {
  const profile = surveyProfile(['chatgpt', 'gemini'], { chatgpt: 'plus', gemini: 'unknown' }, PROVIDERS);
  const href = surveyHref('beginner', profile);
  const url = new URL(href, 'http://localhost');
  assert.equal(url.pathname, `/learn/${FIRST_LESSON_ID}`);
  assert.equal(url.searchParams.get('level'), 'beginner');
  assert.equal(url.searchParams.get('ai'), formatAiQuery(profile));
  assert.equal(parseLevel(url.searchParams.get('level')), 'beginner');
  assert.deepEqual(parseAiQuery(url.searchParams.get('ai'), PROVIDERS), profile);

  const none = new URL(surveyHref('beginner0', { ais: [{ ai: 'none' }] }), 'http://localhost');
  assert.equal(none.searchParams.get('ai'), 'none');
});

test('설문 완료 주소는 surveyDoneHref로만 만든다(문자열 직접 조합 없음)', () => {
  const src = readFileSync(new URL('../app/start/StartSurvey.tsx', import.meta.url), 'utf8');
  assert.match(src, /surveyDoneHref\(level, profile, next\)/);
  assert.ok(!/['"`]\/learn\//.test(src), 'StartSurvey.tsx에 /learn/ 주소를 직접 쓰지 않아요');
  const lib = readFileSync(new URL('../lib/survey.ts', import.meta.url), 'utf8');
  assert.match(lib, /formatAiQuery\(profile\)/);
});

test('firstLessonByModule: 모듈마다 숫자 순서로 첫 레슨', () => {
  const m = firstLessonByModule(['1-10', '1-2', '1-1', '3-5', '3-2', 'x', '2-1']);
  assert.equal(m.get(1), '1-1');
  assert.equal(m.get(2), '2-1');
  assert.equal(m.get(3), '3-2');
  assert.equal(m.has(4), false);

  const ids = [];
  for (const dir of readdirSync(new URL('lessons/', root))) {
    for (const f of readdirSync(new URL(`lessons/${dir}/`, root))) if (f.endsWith('.json')) ids.push(f.slice(0, -5));
  }
  const real = firstLessonByModule(ids);
  const mods = [...real.keys()].sort((x, y) => x - y); assert.deepEqual(mods, [...new Set(ids.filter((id) => /^\d+-\d+$/.test(id)).map((id) => Number(id.split('-')[0])))].sort((x, y) => x - y)); assert.equal(real.get(4), '4-1');
  // 레슨이 있는 모듈마다 첫 레슨이 있어야 해요(모듈이 늘어나도 그대로 통과).
  for (const n of [1, 2, 3]) assert.ok(mods.includes(n), `모듈 ${n} 첫 레슨 없음`);
  for (const n of mods) assert.ok(n >= 1 && n <= 10, `모듈 번호 ${n}`);
  assert.equal(real.get(1), FIRST_LESSON_ID);
});

test('surveyDoneHref: next가 없거나 /·/start·위험한 값이면 surveyHref, /learn/은 level·ai 덮어씀, 그 밖은 그대로', () => {
  const profile = { ais: [{ ai: 'chatgpt', plan: 'free' }] };
  const base = surveyHref('beginner', profile);
  for (const v of [undefined, null, '', '/', '/start', '/start?next=%2Fglossary', '//evil', 'https://evil.example']) {
    assert.equal(surveyDoneHref('beginner', profile, v), base, String(v));
  }
  const a = new URL(surveyDoneHref('beginner', profile, '/learn/x'), 'http://localhost');
  assert.equal(a.pathname, '/learn/x');
  assert.equal(a.searchParams.get('level'), 'beginner');
  assert.equal(a.searchParams.get('ai'), formatAiQuery(profile));
  const b = new URL(surveyDoneHref('beginner', profile, '/learn/x?level=advanced&tab=1'), 'http://localhost');
  assert.equal(b.searchParams.getAll('level').join(), 'beginner', '설문 값으로 덮어씀');
  assert.equal(b.searchParams.get('tab'), '1');
  assert.equal(surveyDoneHref('beginner', profile, '/glossary'), '/glossary');
  assert.equal(surveyDoneHref('beginner', profile, '/progress'), '/progress');
});

test('/start는 정적 그대로, next는 StartSurvey가 브라우저에서 읽음', () => {
  const page = readFileSync(new URL('../app/start/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /쿼리를 읽지 않아요/);
  assert.doesNotMatch(page, /searchParams/);
  const src = readFileSync(new URL('../app/start/StartSurvey.tsx', import.meta.url), 'utf8');
  assert.match(src, /window\.location\.search/);
  assert.doesNotMatch(src, /useSearchParams/);
});
