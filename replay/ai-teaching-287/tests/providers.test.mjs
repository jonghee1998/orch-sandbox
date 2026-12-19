import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_IDS } from '../lib/curriculum.ts';
import { validateProviders, validateProfile, canDo, practiceAis } from '../lib/providers.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PROVIDERS = JSON.parse(read('content/providers.json'));
const clone = (x) => JSON.parse(JSON.stringify(x));

const hasError = (errs, re) =>
  assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음. 실제: ${JSON.stringify(errs)}`);

/** providers를 복사해 바꾼 뒤 검사 결과를 돌려준다 */
const providersErrs = (mutate) => {
  const p = clone(PROVIDERS);
  mutate(p);
  return validateProviders(p);
};
const planOf = (p, ai, id) => p.find((x) => x.ai === ai).plans.find((pl) => pl.id === id);
const firstPaid = (ai) => PROVIDERS.find((x) => x.ai === ai).plans.find((pl) => pl.paid === true).id;

// ---------- 가짜 실습 ----------
function practice({ minPlan = 'free', via = 'gemini', paidOnly = {}, noVia = false } = {}) {
  const block = (ai) => ({
    steps: ['가짜 단계'],
    prompt: '이 가짜 메모를 세 줄로 정리해 줘.',
    ...(paidOnly[ai] ? { paidOnly: true } : {}),
  });
  const none = block('none');
  if (!noVia) none.via = via;
  return {
    common: '가짜 메모를 AI에 붙여 넣고 요약을 받아 봅니다.',
    check: '요약에 할 일 세 개가 모두 있는지 비교합니다.',
    material: '가짜 메모: 우유 사기, 화분 물 주기, 택배 받기',
    minPlan,
    load: 'light',
    byAi: { chatgpt: block('chatgpt'), claude: block('claude'), gemini: block('gemini'), none },
    ...(minPlan === 'paid' || Object.values(paidOnly).some(Boolean) ? { freeAlt: '무료 대안 설명' } : {}),
  };
}
const FREE = practice();
const PAID = practice({ minPlan: 'paid' });
const PAID_ONLY_CHATGPT = practice({ paidOnly: { chatgpt: true } });

const NONE_ONLY = { ais: [{ ai: 'none' }] };
const freeUser = (ai) => ({ ais: [{ ai, plan: 'free' }] });
const unknownUser = (ai) => ({ ais: [{ ai, plan: 'unknown' }] });
const paidUser = (ai) => ({ ais: [{ ai, plan: firstPaid(ai) }] });

// ---------- providers.json ----------
test('content/providers.json은 validateProviders를 통과한다', () => {
  assert.deepEqual(validateProviders(PROVIDERS), []);
});

test('providers.json: 네 AI가 AI_IDS 순서로 있고 none은 plans가 비어 있다', () => {
  assert.deepEqual(PROVIDERS.map((p) => p.ai), [...AI_IDS]);
  assert.deepEqual(PROVIDERS.find((p) => p.ai === 'none').plans, []);
});

test('providers.json: 실제 AI마다 유료 단계가 하나 이상 있다', () => {
  for (const ai of ['chatgpt', 'claude', 'gemini'])
    assert.ok(PROVIDERS.find((p) => p.ai === ai).plans.some((pl) => pl.paid === true), ai);
});

// ---------- 잘못된 providers 거부 ----------
test('잘못된 providers: free가 paid:true면 오류', () => {
  hasError(providersErrs((p) => (planOf(p, 'chatgpt', 'free').paid = true)), /free/);
});

test('잘못된 providers: unknown이 paid:true면 오류', () => {
  hasError(providersErrs((p) => (planOf(p, 'claude', 'unknown').paid = true)), /unknown/);
});

test("잘못된 providers: paid가 문자열 'false'면 오류", () => {
  hasError(providersErrs((p) => (planOf(p, 'gemini', 'free').paid = 'false')), /paid/);
});

test('잘못된 providers: paid가 숫자면 오류', () => {
  hasError(providersErrs((p) => (planOf(p, 'gemini', 'free').paid = 0)), /paid/);
});

test('잘못된 providers: paid 누락이면 오류', () => {
  hasError(providersErrs((p) => delete planOf(p, 'chatgpt', 'unknown').paid), /paid/);
});

test('잘못된 providers: label 빈 문자열이면 오류', () => {
  hasError(providersErrs((p) => (planOf(p, 'claude', 'free').label = '')), /label/);
});

test('잘못된 providers: desc(한 줄 설명)가 없거나 비거나 문자열이 아니면 오류', () => {
  hasError(providersErrs((p) => delete planOf(p, 'chatgpt', 'plus').desc), /desc/);
  hasError(providersErrs((p) => (planOf(p, 'gemini', 'unknown').desc = '  ')), /desc/);
  hasError(providersErrs((p) => (planOf(p, 'claude', 'work').desc = 3)), /desc/);
});

test('잘못된 providers: label 공백만이어도 오류, id 공백도 오류', () => {
  hasError(providersErrs((p) => (planOf(p, 'claude', 'free').label = '   ')), /label/);
  hasError(providersErrs((p) => (p[0].plans.push({ id: ' ', label: '가짜', paid: true }))), /id/);
});

test('잘못된 providers: none에 plans가 있으면 오류', () => {
  hasError(
    providersErrs((p) => p.find((x) => x.ai === 'none').plans.push({ id: 'free', label: '무료', paid: false })),
    /none/,
  );
});

test('잘못된 providers: AI 하나가 빠지면 오류', () => {
  hasError(providersErrs((p) => p.splice(p.findIndex((x) => x.ai === 'gemini'), 1)), /gemini/);
});

test('잘못된 providers: 같은 AI 두 번, 모르는 ai, free·unknown 빠짐, plan id 중복은 오류', () => {
  hasError(providersErrs((p) => p.push(clone(p[0]))), /chatgpt/);
  hasError(providersErrs((p) => p.push({ ai: 'copilot', plans: [] })), /copilot/);
  hasError(
    providersErrs((p) => (p[0].plans = p[0].plans.filter((pl) => pl.id !== 'free'))),
    /free/,
  );
  hasError(
    providersErrs((p) => (p[1].plans = p[1].plans.filter((pl) => pl.id !== 'unknown'))),
    /unknown/,
  );
  hasError(providersErrs((p) => p[2].plans.push(clone(p[2].plans[0]))), /중복/);
});

test('validateProviders는 어떤 입력에도 예외 없이 오류를 돌려준다', () => {
  for (const bad of [null, undefined, 'x', 3, {}, [null], [{ ai: 'chatgpt' }], [{ ai: 'chatgpt', plans: [null, 1] }]])
    assert.ok(validateProviders(bad).length > 0, JSON.stringify(bad));
});

test('free를 paid:true로 바꾼 잘못된 providers로는 무료 사용자의 유료 실습 canDo가 false', () => {
  const bad = clone(PROVIDERS);
  planOf(bad, 'chatgpt', 'free').paid = true;
  assert.equal(canDo(freeUser('chatgpt'), PAID, 'chatgpt', bad), false);
  assert.equal(canDo(freeUser('chatgpt'), FREE, 'chatgpt', bad), false);
});

// ---------- validateProfile ----------
test('profile: none 단독은 유효', () => {
  assert.deepEqual(validateProfile(NONE_ONLY, PROVIDERS), []);
});

test('profile: 유효한 복수 AI 구성은 통과', () => {
  assert.deepEqual(
    validateProfile({ ais: [{ ai: 'gemini', plan: 'free' }, { ai: 'chatgpt', plan: firstPaid('chatgpt') }] }, PROVIDERS),
    [],
  );
});

test('profile: none+chatgpt는 오류', () => {
  hasError(validateProfile({ ais: [{ ai: 'none' }, { ai: 'chatgpt', plan: 'free' }] }, PROVIDERS), /none/);
});

test('profile: 빈 ais는 오류', () => {
  assert.ok(validateProfile({ ais: [] }, PROVIDERS).length > 0);
});

test('profile: 같은 ai 중복은 오류', () => {
  hasError(
    validateProfile({ ais: [{ ai: 'claude', plan: 'free' }, { ai: 'claude', plan: 'unknown' }] }, PROVIDERS),
    /중복/,
  );
});

test('profile: 모르는 ai는 오류', () => {
  hasError(validateProfile({ ais: [{ ai: 'copilot', plan: 'free' }] }, PROVIDERS), /copilot/);
});

test('profile: 목록에 없는 plan은 오류', () => {
  hasError(validateProfile({ ais: [{ ai: 'chatgpt', plan: 'platinum' }] }, PROVIDERS), /platinum/);
});

test('profile: plan 누락은 오류', () => {
  hasError(validateProfile({ ais: [{ ai: 'gemini' }] }, PROVIDERS), /plan/);
});

test('profile: none에 plan이 있으면 오류', () => {
  hasError(validateProfile({ ais: [{ ai: 'none', plan: 'free' }] }, PROVIDERS), /none/);
});

test('validateProfile은 어떤 입력에도 예외 없이 오류를 돌려준다', () => {
  for (const bad of [null, undefined, 'x', 3, {}, { ais: 'x' }, { ais: [null] }, { ais: [3] }])
    assert.ok(validateProfile(bad, PROVIDERS).length > 0, JSON.stringify(bad));
  assert.ok(validateProfile(NONE_ONLY, null).length > 0);
});

// ---------- canDo ----------
test('canDo: 무료 사용자에게 minPlan paid·paidOnly 실습은 false, free 실습은 true', () => {
  for (const ai of ['chatgpt', 'claude', 'gemini']) {
    assert.equal(canDo(freeUser(ai), PAID, ai, PROVIDERS), false, ai);
    assert.equal(canDo(freeUser(ai), FREE, ai, PROVIDERS), true, ai);
  }
  assert.equal(canDo(freeUser('chatgpt'), PAID_ONLY_CHATGPT, 'chatgpt', PROVIDERS), false);
  // 다른 AI 블록의 paidOnly는 영향 없음
  assert.equal(canDo(freeUser('claude'), PAID_ONLY_CHATGPT, 'claude', PROVIDERS), true);
});

test('canDo: unknown 사용자에게 minPlan paid·paidOnly 실습은 false, free 실습은 true', () => {
  for (const ai of ['chatgpt', 'claude', 'gemini']) {
    assert.equal(canDo(unknownUser(ai), PAID, ai, PROVIDERS), false, ai);
    assert.equal(canDo(unknownUser(ai), FREE, ai, PROVIDERS), true, ai);
  }
  assert.equal(canDo(unknownUser('chatgpt'), PAID_ONLY_CHATGPT, 'chatgpt', PROVIDERS), false);
});

test('canDo: 유료 사용자는 free·paid·paidOnly 실습 모두 true(모든 유료 단계)', () => {
  for (const ai of ['chatgpt', 'claude', 'gemini'])
    for (const plan of PROVIDERS.find((p) => p.ai === ai).plans.filter((pl) => pl.paid).map((pl) => pl.id)) {
      const prof = { ais: [{ ai, plan }] };
      assert.equal(canDo(prof, FREE, ai, PROVIDERS), true, `${ai}:${plan}`);
      assert.equal(canDo(prof, PAID, ai, PROVIDERS), true, `${ai}:${plan}`);
      assert.equal(canDo(prof, practice({ paidOnly: { [ai]: true } }), ai, PROVIDERS), true, `${ai}:${plan}`);
    }
});

test('canDo: profile에 없는 ai는 false', () => {
  assert.equal(canDo(paidUser('chatgpt'), FREE, 'claude', PROVIDERS), false);
  assert.equal(canDo(paidUser('chatgpt'), FREE, 'none', PROVIDERS), false);
  assert.equal(canDo(NONE_ONLY, FREE, 'gemini', PROVIDERS), false);
});

test('canDo: 잘못된 profile은 false', () => {
  assert.equal(canDo({ ais: [{ ai: 'chatgpt', plan: 'platinum' }] }, FREE, 'chatgpt', PROVIDERS), false);
  assert.equal(canDo({ ais: [{ ai: 'none' }, { ai: 'chatgpt', plan: 'free' }] }, FREE, 'chatgpt', PROVIDERS), false);
  assert.equal(canDo({ ais: [] }, FREE, 'chatgpt', PROVIDERS), false);
  assert.equal(canDo(null, FREE, 'chatgpt', PROVIDERS), false);
});

// ---------- canDo: none 단독(via 기준) ----------
test("canDo none: via 있는 무료 실습은 true", () => {
  assert.equal(canDo(NONE_ONLY, FREE, 'none', PROVIDERS), true);
  assert.equal(canDo(NONE_ONLY, practice({ via: 'claude' }), 'none', PROVIDERS), true);
});

test("canDo none: minPlan paid 실습은 false", () => {
  assert.equal(canDo(NONE_ONLY, PAID, 'none', PROVIDERS), false);
});

test("canDo none: byAi.none.paidOnly 실습은 false", () => {
  assert.equal(canDo(NONE_ONLY, practice({ paidOnly: { none: true } }), 'none', PROVIDERS), false);
});

test("canDo none: minPlan free·none.paidOnly 없음이지만 via='claude'이고 byAi.claude.paidOnly면 false", () => {
  const pr = practice({ via: 'claude', paidOnly: { claude: true } });
  assert.equal(pr.byAi.none.paidOnly, undefined);
  assert.equal(canDo(NONE_ONLY, pr, 'none', PROVIDERS), false);
  // via가 아닌 AI의 paidOnly는 영향 없음
  assert.equal(canDo(NONE_ONLY, practice({ via: 'gemini', paidOnly: { claude: true } }), 'none', PROVIDERS), true);
});

test('canDo none: via가 없는 실습은 false(잘못된 via도 false)', () => {
  assert.equal(canDo(NONE_ONLY, practice({ noVia: true }), 'none', PROVIDERS), false);
  assert.equal(canDo(NONE_ONLY, practice({ via: 'none' }), 'none', PROVIDERS), false);
  assert.equal(canDo(NONE_ONLY, practice({ via: 'copilot' }), 'none', PROVIDERS), false);
});

// ---------- practiceAis ----------
test('practiceAis: none 단독이면 무료 실습·유료 실습 모두 ["none"]', () => {
  // practiceAis는 실습과 무관하게 profile만으로 정해진다. 두 실습 모두에서 none 블록을 보여 준다.
  for (const pr of [FREE, PAID]) {
    const ais = practiceAis(NONE_ONLY, PROVIDERS);
    assert.deepEqual(ais, ['none']);
    assert.ok(ais.every((ai) => pr.byAi[ai]));
  }
});

test('practiceAis: 복수 AI는 입력 순서 그대로(gemini 다음 chatgpt)', () => {
  const prof = { ais: [{ ai: 'gemini', plan: 'free' }, { ai: 'chatgpt', plan: firstPaid('chatgpt') }] };
  assert.deepEqual(practiceAis(prof, PROVIDERS), ['gemini', 'chatgpt']);
});

test('practiceAis: 목록에 없는 plan이 든 profile은 빈 배열', () => {
  assert.deepEqual(practiceAis({ ais: [{ ai: 'gemini', plan: 'free' }, { ai: 'chatgpt', plan: 'platinum' }] }, PROVIDERS), []);
});

test('practiceAis: 잘못된 providers면 빈 배열', () => {
  const bad = clone(PROVIDERS);
  planOf(bad, 'gemini', 'unknown').paid = true;
  assert.deepEqual(practiceAis(freeUser('gemini'), bad), []);
  assert.deepEqual(practiceAis(NONE_ONLY, null), []);
});

// ---------- 화면 판정 규칙(안내 블록 + canDo false면 freeAlt) ----------
test('화면 규칙: 무료 gemini + 유료 chatgpt 구성에서 유료 실습은 gemini만 freeAlt 대상', () => {
  const prof = { ais: [{ ai: 'gemini', plan: 'free' }, { ai: 'chatgpt', plan: firstPaid('chatgpt') }] };
  const needAlt = practiceAis(prof, PROVIDERS).filter((ai) => !canDo(prof, PAID, ai, PROVIDERS));
  assert.deepEqual(needAlt, ['gemini']);
});
