// '내 AI' 시트 진입점: 데스크톱 위쪽 바 알약·'바꾸기'(모바일에서는 숨김), 레슨 실습 칸 위 한 줄, /me '내 AI 구성' 칸이 같은 시트를 열어요.
// 홈 첫 화면은 아직 AI를 안 골랐으면 '시작하기' 아래에 쓰는 AI를 설문에서 고른다는 한 줄을 더해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AI_SHEET_ID, createAiSheetStore, needsFallbackFocus, sharedAiSheet } from '../lib/ai-sheet.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { ME_TEXT } from '../lib/me-account.ts';
import { AiSheetButton } from '../components/AiSheetButton.ts';
import { AiChangeButton, AiPill } from '../components/AiPill.ts';
import { PracticeBasis, practiceBasisLine } from '../components/PracticeBasis.ts';
import { MeAiConfigView } from '../components/MeAiConfigView.ts';

const read = (f) => readFileSync(f, 'utf8');
const providers = JSON.parse(read('content/providers.json'));
const render = (el) => renderToStaticMarkup(el);
const basis = (profile, ai) => render(createElement(PracticeBasis, { line: practiceBasisLine(profile, providers, ai) }));
/** 같은 시트를 여는 버튼(대화상자를 엶·진입점 표시) */
const OPENER = (entry, text) => new RegExp(`<button type="button" class="[^"]*" aria-haspopup="dialog" aria-expanded="false"[^>]*data-ai-sheet-entry="${entry}"[^>]*>${text}</button>`);

// ---------- 위쪽 바 ----------

test("위쪽 바(SiteHeader): 사이트 이름·'내 AI' 알약·'바꾸기'(데스크톱)·의견·계정(관리), 시트는 AiSheetHost 하나", () => {
  const header = read('components/SiteHeader.tsx');
  assert.match(header, /<Link className="brand"/);
  assert.match(header, /<MyAiControl /);
  assert.match(header, /<HeaderFeedback /);
  assert.match(header, /<AccountLink/);
  assert.equal(header.match(/<AiSheetHost /g)?.length, 1, '시트 호스트는 하나');
  assert.doesNotMatch(header, /<AiSheet /, '위쪽 바가 시트를 따로 그리지 않아요');
  const host = read('components/AiSheetHost.tsx').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(host, /<button|AiSheetButton|className="pill"/, '호스트는 버튼을 그리지 않아요');
  // 알약·'바꾸기'는 시트를 따로 만들지 않고 같은 저장소로 열어요.
  for (const f of ['components/MyAiControl.tsx', 'components/AiPill.ts']) {
    const src = read(f).replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /createPortal|<AiSheet\b|import \{[^}]*\bAiSheet\b[^}]*\} from '\.\/AiSheet'/, `${f}는 시트를 그리지 않아요`);
  }
});

test("위쪽 바 알약·'바꾸기': 누르면 같은 '내 AI' 시트(공유 저장소)가 열리고, 닫으면 누른 버튼으로 포커스", () => {
  const store = sharedAiSheet();
  store.close(false);
  for (const el of [AiPill({ caret: null }), AiChangeButton({})]) {
    assert.equal(el.props['aria-haspopup'], 'dialog');
    const btn = { focused: 0, focus() { this.focused++; } };
    const before = store.getSnapshot().seq;
    el.props.onClick({ currentTarget: btn });
    assert.deepEqual(store.getSnapshot(), { open: true, seq: before + 1 }, '같은 저장소로 열려요');
    store.close();
    assert.equal(store.getSnapshot().open, false);
    assert.equal(btn.focused, 1, '닫으면 누른 버튼으로 포커스');
  }
});

test("위쪽 바 알약 모양: 미선택은 '아직 안 골랐어요', 고르면 AI 이름, '바꾸기'는 접근 이름이 따로 있어요", () => {
  const t = UI_TEXT.header;
  const empty = render(createElement(AiPill, { caret: null }));
  assert.match(empty, /^<button type="button" class="pill" aria-haspopup="dialog"/);
  assert.match(empty, new RegExp(`aria-label="${t.myAiOpen}: ${t.myAiEmpty}"`));
  assert.match(empty, /<i class="empty"><\/i><span class="pill-txt">아직 안 골랐어요<\/span>/);
  assert.doesNotMatch(empty, /data-ai-sheet-entry/);
  const picked = render(createElement(AiPill, { label: 'ChatGPT Plus', full: 'ChatGPT Plus', caret: null, expanded: true, controls: AI_SHEET_ID }));
  assert.match(picked, /aria-expanded="true" aria-controls="my-ai-sheet" aria-label="내 AI 바꾸기: ChatGPT Plus"/);
  assert.match(picked, /<i><\/i><span class="pill-txt">ChatGPT Plus<\/span>/);
  const change = render(createElement(AiChangeButton, {}));
  assert.equal(change, `<button type="button" class="textbtn change" aria-haspopup="dialog" aria-label="${t.changeLabel}">${t.change}</button>`);
});

// ---------- 시트 저장소 ----------

test('시트 저장소: 열면 seq가 늘고, 닫으면 연 버튼으로 포커스를 돌려줘요', () => {
  const store = createAiSheetStore();
  let calls = 0;
  const off = store.subscribe(() => calls++);
  const btn = { focused: 0, focus() { this.focused++; } };
  store.open(btn);
  assert.deepEqual(store.getSnapshot(), { open: true, seq: 1 });
  store.close();
  assert.equal(store.getSnapshot().open, false);
  assert.equal(btn.focused, 1);
  store.close(); // 이미 닫혔으면 아무 일도 없어요
  assert.equal(calls, 2);
  store.open(btn);
  store.close(false);
  assert.equal(btn.focused, 1, 'refocus=false면 포커스를 옮기지 않아요');
  off();
  assert.equal(sharedAiSheet(), sharedAiSheet(), '한 화면에 저장소 하나');
  assert.equal(AI_SHEET_ID, 'my-ai-sheet');
});

test('저장 뒤 포커스: 닫힌 뒤 포커스가 아무 데도 없을 때만 남은 진입점으로 보내요', () => {
  // 저장값이 먼저 반영돼 연 버튼이 사라진 뒤(그때는 pending=false) 닫히면, 닫힘을 그릴 때 다시 확인해요.
  assert.equal(needsFallbackFocus({ pending: false, open: true, activeIsNowhere: true }), false);
  assert.equal(needsFallbackFocus({ pending: true, open: false, activeIsNowhere: true }), true);
  assert.equal(needsFallbackFocus({ pending: true, open: true, activeIsNowhere: true }), false, '시트가 열려 있으면 기다려요');
  assert.equal(needsFallbackFocus({ pending: true, open: false, activeIsNowhere: false }), false, '연 버튼에 돌아갔으면 그대로');
  assert.equal(needsFallbackFocus({ pending: false, open: false, activeIsNowhere: true }), false);
  // 호스트는 닫힘(snap.open)도 지켜보고, 닫기 전에 표시를 세워요.
  const host = read('components/AiSheetHost.tsx').replace(/\/\/.*$/gm, '');
  assert.match(host, /\}, \[settings\.profile, settings\.level, snap\.open\]\);/);
  assert.match(host, /refocus\.current = true;\s*store\.close\(\);/);
});

test('시트 여는 버튼: 대화상자를 연다고 알리고, 진입점 표시가 붙어요', () => {
  const html = render(createElement(AiSheetButton, { entry: 'practice', describedBy: 'x' }, '바꾸기'));
  assert.match(html, OPENER('practice', '바꾸기'));
  assert.match(html, /aria-describedby="x"/);
  assert.doesNotMatch(html, /aria-controls/, '닫혀 있으면 aria-controls 없음');
});

// ---------- 레슨 실습 칸 위 한 줄 ----------

test("고른 경우: 실습 칸 위에 '지금 ChatGPT Plus 기준이에요 · 바꾸기'", () => {
  const profile = { level: 'beginner', ais: [{ ai: 'chatgpt', plan: 'plus' }] };
  const html = basis(profile, 'chatgpt');
  assert.match(html, /^<p class="pr-basis" data-practice-basis="chatgpt">/);
  assert.match(html, /<span id="pr-basis-chatgpt">지금 ChatGPT Plus 기준이에요<\/span>/);
  assert.match(html, /<span class="pr-basis-dot" aria-hidden="true">·<\/span>/);
  assert.match(html, OPENER('practice', '바꾸기'));
  assert.match(html, /aria-describedby="pr-basis-chatgpt"/);
});

test('여러 AI를 고른 경우: 칸마다 그 칸이 쓰는 AI·요금제를 보여 줘요(TODO 표시 없음, 잘 모르겠음은 이름만)', () => {
  const profile = {
    level: 'beginner',
    ais: [
      { ai: 'chatgpt', plan: 'go' },
      { ai: 'claude', plan: 'free' },
      { ai: 'gemini', plan: 'unknown' },
      { ai: 'none', plan: null },
    ],
  };
  assert.match(basis(profile, 'chatgpt'), />지금 ChatGPT Go 기준이에요</);
  assert.match(basis(profile, 'claude'), />지금 Claude 무료 기준이에요</);
  assert.match(basis(profile, 'gemini'), />지금 Gemini 기준이에요</);
  assert.match(basis(profile, 'none'), />지금 &#x27;AI를 아직 안 써 봤어요&#x27; 기준이에요</);
  for (const ai of ['chatgpt', 'claude', 'gemini', 'none']) assert.doesNotMatch(basis(profile, ai), /TODO/);
});

test("안 고른 경우: '아직 쓰는 AI를 안 골랐어요 · 고르기'", () => {
  for (const html of [basis(null, null), basis({ level: 'beginner', ais: [] }, null)]) {
    assert.match(html, /data-practice-basis="empty"/);
    assert.match(html, /<span id="pr-basis-empty">아직 쓰는 AI를 안 골랐어요<\/span>/);
    assert.match(html, OPENER('practice', '고르기'));
  }
});

test('레슨 실습 칸: 탭이 없을 때 기준 한 줄(PracticeBasis)을 basis로 넘기고, 미선택 \'고르기\'는 시트를 열어요', () => {
  const sec = read('app/learn/[lesson]/PracticeSection.tsx');
  assert.match(sec, /practiceBasisLine\(profile, providers, choice\.item\.ai\)/);
  assert.match(sec, /practiceBasisLine\(null, providers, null\)/);
  assert.match(sec, /basis=\{basis\}/);
  assert.match(sec, /<AiSheetButton className="textlink" entry="practice">/);
  assert.doesNotMatch(sec, /href="\/start"/, "'고르기'가 시트를 열어요(설문 링크 중복 없음)");
});

// ---------- /me 내 AI 구성 ----------

test("/me 내 AI 구성: '바꾸기'(AI가 없으면 '고르기') 버튼이 같은 시트를 열어요", () => {
  const profile = { level: 'beginner', ais: [{ ai: 'claude', plan: 'pro' }] };
  const ready = render(createElement(MeAiConfigView, { state: { status: 'ready', profile }, providers }));
  assert.match(ready, OPENER('me', ME_TEXT.aiChange));
  assert.match(ready, /<p class="acct-ai-change"><button type="button" class="btn outline"/);
  const empty = render(createElement(MeAiConfigView, { state: { status: 'ready', profile: null }, providers }));
  assert.match(empty, OPENER('me', ME_TEXT.aiPick));
  // 저장 뒤 다시 읽는 동안(loading)·읽기 실패에도 버튼은 남아요(포커스가 사라지지 않게). 로그인이 풀렸으면 없어요.
  for (const status of ['loading', 'error']) {
    const html = render(createElement(MeAiConfigView, { state: { status }, providers }));
    assert.match(html, OPENER('me', ME_TEXT.aiChange), `${status}에서도 버튼`);
  }
  const gone = render(createElement(MeAiConfigView, { state: { status: 'logged-out' }, providers }));
  assert.doesNotMatch(gone, /data-ai-sheet-entry/, 'logged-out에서는 버튼 없음');
  // 안내 문구가 더는 위쪽 '내 AI'를 가리키지 않아요.
  assert.doesNotMatch(ME_TEXT.aiLede + ME_TEXT.aiEmpty, /위쪽/);
});

// ---------- 홈 ----------

test("홈: 아직 AI를 안 골랐으면 '시작하기' 아래에 쓰는 AI를 설문에서 고른다는 한 줄", () => {
  const src = read('components/HomeProgress.tsx');
  const startBranch = src.slice(src.indexOf("if (action.kind === 'start')"), src.indexOf("data-home-action=\"continue\""));
  assert.match(startBranch, /<p>\{t\.startNote\}<\/p>\s*<p data-home-ai-note>\{t\.startAiNote\}<\/p>/);
  assert.match(UI_TEXT.home.startAiNote, /AI/);
  assert.match(UI_TEXT.home.startAiNote, /질문에서 골라요/);
});
