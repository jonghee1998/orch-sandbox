// 요금제 한 줄 설명(providers.json desc): 데이터 규칙과, 시트·첫 설문 칩 아래에 '지금 고른 요금제' 설명이 그려지는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { validateProviders } from '../lib/providers.ts';
import { planDescription } from '../lib/survey.ts';
import { displayUnverified } from '../lib/unverified.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { PlanDesc, planDescId } from '../components/PlanDesc.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PROVIDERS = JSON.parse(read('content/providers.json'));
const allPlans = PROVIDERS.flatMap((p) => p.plans.map((pl) => ({ ai: p.ai, ...pl })));
const render = (props) =>
  renderToStaticMarkup(createElement(PlanDesc, { providers: PROVIDERS, id: 'x', className: 'hint', ...props }));

// ---------- 데이터 ----------

test('providers.json: 모든 요금제에 desc가 있고, 해요체 · 가격 숫자 없음 · 40자 안팎', () => {
  assert.ok(allPlans.length > 0);
  for (const pl of allPlans) {
    const at = `${pl.ai}/${pl.id}`;
    assert.equal(typeof pl.desc, 'string', `${at}: desc 없음`);
    const { text } = displayUnverified(pl.desc);
    assert.ok(text.length > 0, `${at}: desc가 비어 있음`);
    assert.ok(text.length <= 50, `${at}: desc가 너무 길어요(${text.length}자)`);
    assert.doesNotMatch(text, /니다|니까/, `${at}: '합니다'체`);
    for (const sentence of text.split(/(?<=[.?!])\s+/)) assert.match(sentence, /요[.?!]$/, `${at}: 해요체가 아님 — ${sentence}`);
    assert.doesNotMatch(
      text,
      /\d[\d,.]*\s*(원|달러|만\s*원|불)|[$₩€]\s*\d|\d\s*(USD|KRW)/i,
      `${at}: 가격 숫자는 자주 바뀌니 쓰지 않아요`,
    );
  }
});

test("'잘 모르겠음'·회사·학교 요금제에도 설명이 있어요", () => {
  for (const ai of ['chatgpt', 'claude', 'gemini']) {
    assert.ok(planDescription(PROVIDERS, ai, 'unknown')?.text, `${ai}/unknown`);
  }
  assert.ok(planDescription(PROVIDERS, 'chatgpt', 'work')?.text);
  assert.ok(planDescription(PROVIDERS, 'claude', 'work')?.text);
});

test('ChatGPT Go는 확인된 사실로 설명해요(무료보다 더 많이, 고급 기능은 Plus부터)', () => {
  const go = planDescription(PROVIDERS, 'chatgpt', 'go');
  assert.deepEqual(go, { text: '무료보다 더 많이 쓸 수 있는 싼 유료 요금제예요. 고급 기능은 Plus부터예요.', unverified: false });
});

test('validateProviders: desc가 없거나 비면 오류', () => {
  const clone = () => JSON.parse(JSON.stringify(PROVIDERS));
  const missing = clone();
  delete missing[0].plans[0].desc;
  assert.ok(validateProviders(missing).some((e) => /desc/.test(e)));
  const blank = clone();
  blank[1].plans[1].desc = '   ';
  assert.ok(validateProviders(blank).some((e) => /desc/.test(e)));
  assert.deepEqual(validateProviders(PROVIDERS), []);
});

// ---------- 그리기 ----------

test('planDescription: 안 골랐거나 목록에 없으면 null, TODO 표시는 지우고 unverified', () => {
  assert.equal(planDescription(PROVIDERS, 'chatgpt', undefined), null);
  assert.equal(planDescription(PROVIDERS, 'chatgpt', 'nope'), null);
  assert.equal(planDescription(PROVIDERS, 'none', 'free'), null);
  const pro = planDescription(PROVIDERS, 'claude', 'pro');
  assert.equal(pro.unverified, true);
  assert.doesNotMatch(pro.text, /TODO/);
});

test("PlanDesc: 아무것도 안 골랐으면 '요금제를 누르면 설명이 나와요'", () => {
  const html = render({ ai: 'chatgpt', planId: undefined });
  assert.ok(html.includes(UI_TEXT.planDesc.empty));
  assert.match(html, /data-plan-desc-state="empty"/);
});

test('PlanDesc: 고른 요금제의 설명 하나만 그려요', () => {
  const html = render({ ai: 'chatgpt', planId: 'go', id: planDescId('aisheet', 'chatgpt') });
  assert.ok(html.includes('무료보다 더 많이 쓸 수 있는 싼 유료 요금제예요.'));
  assert.match(html, /id="aisheet-plan-desc-chatgpt"/);
  assert.match(html, /class="hint plan-desc"/);
  assert.match(html, /data-plan-desc-state="ok"/);
  assert.ok(!html.includes(UI_TEXT.planDesc.pending));
  // 다른 요금제 설명은 함께 붙지 않아요
  assert.ok(!html.includes(PROVIDERS[0].plans.find((p) => p.id === 'plus').desc));
});

test("PlanDesc: 확인 안 된 설명은 TODO 없이 '확인 중' 안내를 붙여요", () => {
  const html = render({ ai: 'gemini', planId: 'ai-pro' });
  assert.ok(!html.includes('TODO'));
  assert.ok(html.includes(UI_TEXT.planDesc.pending));
  assert.match(html, /data-plan-desc-state="pending"/);
});

test('AiSheet·StartSurvey: 칩 묶음 아래에 지금 고른 요금제로 PlanDesc를 그리고 설명으로 연결해요', () => {
  const sheet = read('components/AiSheet.tsx');
  assert.match(sheet, /<PlanDesc[\s\S]*?planId=\{draft\.plans\[real\]\}[\s\S]*?id=\{planDescId\('aisheet', ai\)\}/);
  assert.match(sheet, /role="radiogroup"[\s\S]*?aria-describedby=\{planDescId\('aisheet', ai\)\}/);
  const survey = read('app/start/StartSurvey.tsx');
  assert.match(survey, /<PlanDesc[\s\S]*?planId=\{plans\[ai\]\}[\s\S]*?id=\{planDescId\('survey', ai\)\}/);
  assert.match(survey, /role="radiogroup"[\s\S]*?aria-describedby=\{planDescId\('survey', ai\)\}/);
  // 칩(라벨) 안에는 설명을 붙이지 않아요
  for (const src of [sheet, survey]) assert.doesNotMatch(src, /pl\.desc/);
});
