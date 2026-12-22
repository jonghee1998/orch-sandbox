// 의견 보내기 시트(2단계)와 레슨 '이해 안 돼요' 버튼.
// - 시트 동작: 레슨 버튼으로 열면 '이해 안 돼요' 선택됨, 실패 후 입력 유지·재전송 성공, 성공 문구, Esc로 닫으면 연 버튼에 포커스, 1000자 초과 막힘
// - 첨부 정보: 저장값만 있을 때 / 공유 쿼리가 저장값과 다를 때 — 레슨이 적용한 수준·AI = '함께 보내는 정보' = POST 본문
// - 진입점 렌더: 하단 탭이 없는 화면(/me 등)은 상단 바 모바일 버튼이 그려지고, PageFrame만 하단 탭 메뉴를 써요
// 본문 예시는 모두 지어낸 문장이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FEEDBACK_BODY_MAX,
  attachmentRows,
  clampFeedbackBody,
  createFeedbackSheetStore,
  feedbackAttachment,
  feedbackPayload,
  feedbackReducer,
  initialFeedbackForm,
  pickContext,
  remainingChars,
  sheetKeyAction,
  submitFeedback,
} from '../lib/feedback-sheet.ts';
import { checkFeedback, FEEDBACK_MESSAGES } from '../lib/feedback.ts';
import { resolveLearnerSettings } from '../lib/learner-settings.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { FeedbackSheetView } from '../components/FeedbackSheetView.ts';
import { FeedbackButton, HeaderFeedback } from '../components/FeedbackButton.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PROVIDERS = JSON.parse(src('content/providers.json'));
const t = UI_TEXT.feedback;

/** 테스트용 시트: 상태를 들고 reducer로 바꿔요(화면의 useReducer와 같은 규칙). */
function makeSheet(kind = null) {
  let state = initialFeedbackForm(kind);
  const dispatch = (a) => {
    state = feedbackReducer(state, a);
  };
  return { get state() { return state; }, dispatch };
}

const render = (state, rows = []) => renderToStaticMarkup(createElement(FeedbackSheetView, { state, rows }));
const checkedKind = (html) => /<input[^>]*checked=""[^>]*value="([a-z]+)"|<input[^>]*value="([a-z]+)"[^>]*checked=""/.exec(html)?.slice(1).find(Boolean) ?? null;

const ATTACH = feedbackAttachment({ page: '/learn/1-3', lessonId: '1-3', level: 'beginner', profile: { ais: [{ ai: 'chatgpt', plan: 'free' }] } });
const SAMPLE = '예시 문장이 잘 이해되지 않아요.';

// ---------- 시트 동작 ----------

test('레슨 버튼으로 열면 종류 이해 안 돼요가 미리 골라져 있음', () => {
  const store = createFeedbackSheetStore();
  const opener = { focused: 0, focus() { this.focused++; } };
  const ctx = { lessonId: '1-3', level: 'beginner', profile: null };
  store.open({ opener, kind: 'confused', context: ctx });
  const snap = store.getSnapshot();
  assert.equal(snap.open, true);
  assert.equal(snap.kind, 'confused');
  const sheet = makeSheet(snap.kind);
  const html = render(sheet.state);
  assert.equal(checkedKind(html), 'confused');
  assert.match(html, /이해 안 돼요/);
  // 종류 라디오 5개
  assert.equal((html.match(/name="feedback-kind"/g) ?? []).length, 5);

  // 상단 바에서 열면 미리 고른 종류 없음
  store.close();
  store.open({ opener });
  assert.equal(store.getSnapshot().kind, null);
  assert.equal(checkedKind(render(makeSheet(store.getSnapshot().kind).state)), null);
});

test('레슨 버튼 렌더: 종류 confused와 레슨 맥락을 넘기는 진입점', () => {
  const body = src('app/learn/[lesson]/LessonBody.tsx');
  assert.match(body, /<FeedbackButton[\s\S]*?entry="lesson"[\s\S]*?kind="confused"[\s\S]*?context=\{\{ lessonId: lesson\.id, level, profile \}\}/);
  const html = renderToStaticMarkup(createElement(FeedbackButton, { className: 'ghost', entry: 'lesson', kind: 'confused' }, UI_TEXT.lesson.stuck));
  assert.match(html, /<button[^>]*type="button"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"[^>]*data-feedback-entry="lesson"[^>]*>이해 안 돼요<\/button>/);
  assert.doesNotMatch(html, /aria-disabled/);
});

test('실패(네트워크·400·429) 뒤 입력 유지, 다시 보내면 성공 문구', async () => {
  const sheet = makeSheet('confused');
  sheet.dispatch({ type: 'body', body: SAMPLE });

  const sent = [];
  const replies = [
    () => {
      throw new TypeError('네트워크 끊김(가짜)');
    },
    () => ({ status: 400, body: { error: FEEDBACK_MESSAGES.badPage } }),
    () => ({ status: 429, body: { error: '많아요' } }),
    () => ({ status: 201, body: { ok: true } }),
  ];
  const post = async (url, payload) => {
    sent.push({ url, payload });
    return replies[sent.length - 1]();
  };

  // 1) 네트워크 실패
  const states = [];
  const dispatch = (a) => {
    sheet.dispatch(a);
    states.push(sheet.state.status);
  };
  let out = await submitFeedback(sheet.state, ATTACH, dispatch, post);
  assert.equal(out.ok, false);
  assert.deepEqual(states, ['sending', 'error'], '보내는 중을 거쳐 실패');
  assert.equal(sheet.state.body, SAMPLE, '입력 유지');
  assert.equal(sheet.state.kind, 'confused', '종류 유지');
  assert.equal(sheet.state.error, t.errNetwork);
  let html = render(sheet.state);
  assert.match(html, new RegExp(`<p class="aisheet-msg" role="alert">${t.errNetwork}</p>`));
  assert.match(html, new RegExp(`data-feedback-send=""[^>]*>${t.retry}</button>`), "'다시 보내기'");
  assert.match(html, new RegExp(`<textarea[^>]*>${SAMPLE}</textarea>`), '글 칸에 입력이 남음');

  // 2) 400 — 서버 문구
  out = await submitFeedback(sheet.state, ATTACH, sheet.dispatch, post);
  assert.equal(sheet.state.status, 'error');
  assert.equal(sheet.state.error, FEEDBACK_MESSAGES.badPage);
  assert.equal(sheet.state.body, SAMPLE);

  // 3) 429
  out = await submitFeedback(sheet.state, ATTACH, sheet.dispatch, post);
  assert.equal(sheet.state.error, t.errLimited);
  assert.equal(sheet.state.body, SAMPLE);

  // 4) 다시 보내기 성공
  out = await submitFeedback(sheet.state, ATTACH, sheet.dispatch, post);
  assert.deepEqual(out, { ok: true });
  assert.equal(sheet.state.status, 'sent');
  html = render(sheet.state);
  assert.match(html, new RegExp(t.sentTitle));
  assert.match(html, new RegExp(`data-feedback-sent="">${t.sentBody}`));
  assert.doesNotMatch(html, /<textarea/);

  // 네 번 모두 같은 본문으로 /api/feedback에 보냄
  assert.equal(sent.length, 4);
  for (const s of sent) {
    assert.equal(s.url, '/api/feedback');
    assert.deepEqual(s.payload, { kind: 'confused', body: SAMPLE, page: '/learn/1-3', lessonId: '1-3', level: 'beginner', ai: 'chatgpt' });
  }
  // 보낸 뒤에는 더 보내지 않음
  assert.equal(await submitFeedback(sheet.state, ATTACH, sheet.dispatch, post), null);
  assert.equal(sent.length, 4);
});

test('보내는 중에는 버튼 비활성·중복 전송 없음', async () => {
  const sheet = makeSheet('idea');
  sheet.dispatch({ type: 'body', body: SAMPLE });
  sheet.dispatch({ type: 'send' });
  const html = render(sheet.state);
  assert.match(html, new RegExp(`<button[^>]*data-feedback-send=""[^>]*disabled=""[^>]*aria-busy="true"[^>]*>${t.sending}</button>`));
  let calls = 0;
  const r = await submitFeedback(sheet.state, ATTACH, sheet.dispatch, async () => {
    calls++;
    return { status: 201, body: {} };
  });
  assert.equal(r, null);
  assert.equal(calls, 0);
  // 보내는 중에는 입력도 안 바뀜
  sheet.dispatch({ type: 'body', body: '다른 글' });
  assert.equal(sheet.state.body, SAMPLE);
});

test('종류·내용 없이 보내면 서버에 보내지 않고 해요체 안내', async () => {
  const sheet = makeSheet(null);
  let calls = 0;
  const post = async () => {
    calls++;
    return { status: 201, body: {} };
  };
  sheet.dispatch({ type: 'body', body: SAMPLE });
  await submitFeedback(sheet.state, ATTACH, sheet.dispatch, post);
  assert.equal(sheet.state.error, FEEDBACK_MESSAGES.badKind);
  sheet.dispatch({ type: 'kind', kind: 'bug' });
  sheet.dispatch({ type: 'body', body: '   ' });
  await submitFeedback(sheet.state, ATTACH, sheet.dispatch, post);
  assert.equal(sheet.state.error, FEEDBACK_MESSAGES.emptyBody);
  assert.equal(calls, 0);
});

test('Esc로 닫으면 연 버튼으로 포커스가 돌아감', () => {
  assert.equal(sheetKeyAction('Escape'), 'close');
  assert.equal(sheetKeyAction('Enter'), null);
  const store = createFeedbackSheetStore();
  const header = { focused: 0, focus() { this.focused++; } };
  const lessonBtn = { focused: 0, focus() { this.focused++; } };
  store.open({ opener: lessonBtn, kind: 'confused' });
  if (sheetKeyAction('Escape') === 'close') store.close();
  assert.equal(store.getSnapshot().open, false);
  assert.equal(lessonBtn.focused, 1, '연 레슨 버튼으로 포커스');
  assert.equal(header.focused, 0);
  store.open({ opener: header });
  store.close();
  assert.equal(header.focused, 1);
  store.close(); // 이미 닫힘 — 다시 포커스하지 않음
  assert.equal(header.focused, 1);
  // 열 때마다 새 시트(입력 초기화)
  const seq = store.getSnapshot().seq;
  store.open({ opener: header });
  assert.equal(store.getSnapshot().seq, seq + 1);
  // 화면 파일: 시트가 Esc를 같은 판정으로 처리하고 닫기는 저장소 close()
  assert.match(src('components/FeedbackSheet.tsx'), /sheetKeyAction\(e\.key\) === 'close'/);
  assert.match(src('components/FeedbackHost.tsx'), /onClose=\{\(\) => store\.close\(\)\}/);
});

test('1000자 초과 입력은 막힘(코드 포인트 기준)과 남은 글자 수', () => {
  const sheet = makeSheet('other');
  const long = '가'.repeat(FEEDBACK_BODY_MAX + 50);
  sheet.dispatch({ type: 'body', body: long });
  assert.equal([...sheet.state.body].length, FEEDBACK_BODY_MAX);
  assert.equal(remainingChars(sheet.state.body), 0);
  const emoji = '😀'.repeat(FEEDBACK_BODY_MAX + 1);
  assert.equal([...clampFeedbackBody(emoji)].length, FEEDBACK_BODY_MAX);
  assert.equal(remainingChars('가나다'), FEEDBACK_BODY_MAX - 3);
  const html = render(sheet.state);
  assert.match(html, new RegExp(`data-feedback-left="0">${t.remaining} 0/${FEEDBACK_BODY_MAX}`));
  // 1000자는 서버 검사도 통과
  const ok = checkFeedback(feedbackPayload('other', sheet.state.body, ATTACH), { lessonIds: new Set(['1-3']), aiIds: ['chatgpt', 'claude', 'gemini', 'none'] });
  assert.equal(ok.ok, true);
});

// ---------- 첨부 정보 ----------

const SAVED = { level: 'intermediate', ais: [{ ai: 'gemini', plan: 'free' }, { ai: 'claude', plan: 'pro' }], updatedAt: '2026-01-02T00:00:00.000Z' };

/** 레슨 화면 흐름: 레슨이 적용한 값(resolveLearnerSettings — useLearnerSettings와 같은 함수) → 레슨 버튼 맥락 → 시트 */
function lessonFlow(query) {
  const applied = resolveLearnerSettings(query, SAVED, PROVIDERS);
  const store = createFeedbackSheetStore();
  store.setPage({ lessonId: '1-3', level: applied.level, profile: applied.profile }); // LessonFromQuery
  store.open({ opener: null, kind: 'confused', context: { lessonId: '1-3', level: applied.level, profile: applied.profile } }); // '이해 안 돼요'
  const snap = store.getSnapshot();
  // 시트 공용 값(fallback)은 일부러 다른 값으로 — 레슨이 넘긴 값이 먼저여야 해요.
  const ctx = pickContext(snap, { lessonId: null, level: 'beginner0', profile: null });
  const attachment = feedbackAttachment({ page: '/learn/1-3', lessonId: ctx.lessonId, level: ctx.level, profile: ctx.profile });
  const rows = attachmentRows(attachment);
  const sheet = makeSheet(snap.kind);
  sheet.dispatch({ type: 'body', body: SAMPLE });
  const html = render(sheet.state, rows);
  const payload = feedbackPayload(sheet.state.kind, sheet.state.body, attachment);
  return { applied, attachment, rows, html, payload, store };
}

function assertSame({ applied, rows, html, payload }, wantLevel, wantAi) {
  assert.equal(applied.level, wantLevel, '레슨이 적용한 수준');
  const appliedAi = [...new Set(applied.profile.ais.map((e) => e.ai))].sort().join(',');
  assert.equal(appliedAi, wantAi, '레슨이 적용한 AI');
  assert.equal(payload.level, applied.level, 'POST level = 레슨 수준');
  assert.equal(payload.ai, appliedAi, 'POST ai = 레슨 AI');
  assert.equal(payload.lessonId, '1-3');
  assert.equal(payload.page, '/learn/1-3');
  const levelLabel = UI_TEXT.survey.levels[wantLevel].label;
  const aiLabel = wantAi.split(',').map((id) => UI_TEXT.survey.ais[id]).join(', ');
  assert.equal(rows.find((r) => r.key === 'level').value, levelLabel);
  assert.equal(rows.find((r) => r.key === 'ai').value, aiLabel);
  assert.match(html, new RegExp(t.attachTitle));
  assert.match(html, new RegExp(`data-attach="level"><dt>${t.attachLevel}</dt><dd>${levelLabel}</dd>`));
  assert.match(html, new RegExp(`data-attach="ai"><dt>${t.attachAi}</dt><dd>${aiLabel}</dd>`));
  assert.match(html, /data-attach="lesson"><dt>레슨<\/dt><dd>레슨 1\.3<\/dd>/);
  assert.match(html, /data-attach="page"><dt>화면<\/dt><dd>\/learn\/1-3<\/dd>/);
}

test('첨부 (가) 쿼리 없이 저장된 설정만: 저장값 = 표시 = POST', () => {
  const r = lessonFlow({ level: null, ai: null });
  assert.deepEqual(r.applied.from, { level: 'saved', ai: 'saved' });
  assertSame(r, 'intermediate', 'claude,gemini');
});

test('첨부 (나) 공유 쿼리가 저장값과 다름: 레슨이 적용한 쿼리 값 = 표시 = POST', () => {
  const r = lessonFlow({ level: 'advanced', ai: 'chatgpt:free' });
  assert.deepEqual(r.applied.from, { level: 'query', ai: 'query' });
  assertSame(r, 'advanced', 'chatgpt');
  assert.notEqual(r.payload.level, SAVED.level);
});

test('상단 바·하단 메뉴로 열어도 레슨 화면이 알려 준 값, 레슨이 아니면 화면 공용 값', () => {
  const page = { lessonId: '1-3', level: 'advanced', profile: { ais: [{ ai: 'chatgpt', plan: 'free' }] } };
  const fallback = { lessonId: null, level: 'beginner', profile: null };
  assert.deepEqual(pickContext({ context: null, page }, fallback), page);
  assert.deepEqual(pickContext({ context: null, page: null }, fallback), fallback);
  const a = feedbackAttachment({ page: '/start?level=advanced#x', ...fallback });
  assert.deepEqual(a, { page: '/start', lessonId: null, level: 'beginner', ai: null });
  assert.equal(attachmentRows(a).find((r) => r.key === 'ai').value, t.attachNoAi);
  assert.equal(attachmentRows(a).some((r) => r.key === 'lesson'), false);
});

test('시트는 쿼리를 따로 읽지 않고 레슨·내 AI 시트와 같은 해석 훅을 씀', () => {
  for (const f of ['components/FeedbackHost.tsx', 'components/FeedbackSheet.tsx', 'components/FeedbackSheetView.ts', 'components/FeedbackButton.ts', 'lib/feedback-sheet.ts']) {
    const s = src(f);
    assert.doesNotMatch(s, /useSearchParams|location\.search|searchParams/, `${f}는 주소 쿼리를 읽지 않음`);
  }
  for (const f of ['components/FeedbackHost.tsx', 'components/AiSheetHost.tsx', 'app/learn/[lesson]/LessonFromQuery.tsx']) {
    assert.match(src(f), /useLearnerSettings\(/, `${f}는 useLearnerSettings 사용`);
  }
  assert.match(src('app/learn/[lesson]/LessonFromQuery.tsx'), /setPage\(\{ lessonId: props\.lesson\.id, level, profile \}\)/);
});

// ---------- 진입점 렌더 ----------

test('하단 탭이 없는 화면: 상단 바에 데스크톱 글자 버튼 + 모바일 아이콘 버튼(접근 이름 의견 보내기)', () => {
  const html = renderToStaticMarkup(createElement(HeaderFeedback, { hasBottomTabs: false, icon: createElement('svg', { 'aria-hidden': 'true' }) }));
  assert.match(html, /<button[^>]*class="feedback"[^>]*data-feedback-entry="header"[^>]*>의견 보내기<\/button>/);
  assert.match(html, /<button[^>]*class="fb-mobile"[^>]*aria-label="의견 보내기"[^>]*data-feedback-entry="header-mobile"[^>]*><svg aria-hidden="true"><\/svg><\/button>/);
  const withTabs = renderToStaticMarkup(createElement(HeaderFeedback, { hasBottomTabs: true }));
  assert.match(withTabs, /data-feedback-entry="header"/);
  assert.doesNotMatch(withTabs, /fb-mobile/);
});

test('/me·계정·약관·시작은 SiteHeader 기본(하단 탭 없음) → 모바일 버튼, PageFrame만 hasBottomTabs', () => {
  for (const f of ['app/me/page.tsx', 'components/AccountShell.tsx', 'components/LegalDocView.tsx', 'app/start/page.tsx']) {
    const s = src(f);
    assert.match(s, /<SiteHeader \/>/, `${f}는 <SiteHeader />`);
    assert.doesNotMatch(s, /hasBottomTabs|BottomTabs/, `${f}에는 하단 탭 없음`);
  }
  const frame = src('components/PageFrame.tsx');
  assert.match(frame, /<SiteHeader chapter=\{chapter\} hasBottomTabs current=\{tab\} \/>/);
  assert.match(frame, /<BottomTabs /);
  assert.doesNotMatch(frame, /href="#feedback"/, '자리만 있던 링크는 없음');
  const header = src('components/SiteHeader.tsx');
  assert.match(header, /<HeaderFeedback hasBottomTabs=\{hasBottomTabs\}/);
  assert.match(header, /<FeedbackHost /);
  assert.doesNotMatch(header, /href="#feedback"/);
  const tabs = src('components/BottomTabs.tsx');
  assert.match(tabs, /<FeedbackButton className="tab tab-feedback" entry="tabs">/);
});

test('하단 탭: 4칸 모두 아이콘+글자, 의견 보내기도 같은 모양(aria-current 없음)', () => {
  const tabs = src('components/BottomTabs.tsx');
  // 아이콘 이름: 배우기 book-open, 용어 text-aa, 내 진도 chart-line-up, 의견 보내기 chat-circle-text
  for (const [id, icon] of [['learn', 'book-open'], ['glossary', 'text-aa'], ['progress', 'chart-line-up'], ['feedback', 'chat-circle-text']]) {
    assert.match(tabs, new RegExp(`${id}: '${icon}'`), `${id} 아이콘 ${icon}`);
  }
  // 화면 이동 3칸: 지금 탭은 fill, 나머지는 regular. 아이콘 위·글자 아래.
  assert.match(tabs, /<Icon name=\{TAB_ICONS\[tab\.id\]\} weight=\{on \? 'fill' : 'regular'\} \/>\s*<span className="tab-label">\{tab\.label\}<\/span>/);
  assert.match(tabs, /<Link key=\{tab\.id\} href=\{tab\.href\} prefetch=\{false\} className="tab" aria-current=\{on \? 'page' : undefined\}>/);
  assert.doesNotMatch(tabs, /aria-disabled/, '세 탭 모두 링크(곧 열려요 표시 없음)');
  // 의견 보내기: 같은 .tab 모양, 아이콘 regular, 글자 아래, aria-current 없음
  const fb = tabs.slice(tabs.indexOf('<FeedbackButton'), tabs.indexOf('</FeedbackButton>'));
  assert.match(fb, /<Icon name=\{TAB_ICONS\.feedback\} weight="regular" \/>\s*<span className="tab-label">\{UI_TEXT\.feedback\.open\}<\/span>/);
  assert.doesNotMatch(fb, /aria-current/);
  assert.doesNotMatch(tabs, /duotone/, '탭 아이콘은 fill/regular만');
  // 아이콘 파일이 패키지에 있어요(fill·regular 둘 다).
  for (const icon of ['book-open', 'text-aa', 'chart-line-up', 'chat-circle-text']) {
    for (const w of ['fill', 'regular']) {
      const file = path.join(ROOT, 'node_modules/@phosphor-icons/core/assets', w, w === 'regular' ? `${icon}.svg` : `${icon}-${w}.svg`);
      assert.ok(fs.existsSync(file), `${icon} ${w} 아이콘 파일`);
    }
  }
});

test('모바일 버튼은 1023px 이하에서만, 데스크톱 글자 버튼은 1023px 이하에서 숨김(CSS)', () => {
  const css = src('app/globals.css');
  assert.match(css, /\n\.fb-mobile \{\n  display: none;\n\}/);
  const mobile = css.slice(css.indexOf('@media (max-width: 1023px) {\n  html {'));
  assert.match(mobile, /\.me \.feedback(?:,\s*[^{,]+)* \{\n    display: none;/);
  assert.match(mobile, /\.fb-mobile \{\n    display: inline-grid;/);
});

test('app·components·lib 어디에도 자리만 있던 #feedback 링크 문자열이 없다(의견 보내기는 모두 시트 버튼)', () => {
  const root = new URL('../', import.meta.url);
  const found = [];
  let files = 0;
  const walk = (rel) => {
    for (const d of fs.readdirSync(new URL(rel, root), { withFileTypes: true })) {
      const p = `${rel}/${d.name}`;
      if (d.isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs)$/.test(d.name)) {
        files += 1;
        const s = fs.readFileSync(new URL(p, root), 'utf8');
        if (/href="#feedback"|'#feedback'|"#feedback"/.test(s)) found.push(p);
      }
    }
  };
  for (const dir of ['app', 'components', 'lib']) walk(dir);
  assert.ok(files > 50, `읽은 파일이 너무 적어요(${files})`);
  assert.deepEqual(found, [], `#feedback 링크가 남은 파일: ${found.join(', ')}`);
});
