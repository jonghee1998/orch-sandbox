// 토큰 쪼개 보기(tokens) 블록 검사: 스키마·조각 나누기(실제 o200k_base·대략 계산)·렌더(조각·개수·창 막대)·aria·CSS·
// 토크나이저는 TokenSplit.ts의 동적 import로만 불러옴(빌드 결과 확인은 tests/build-meta.test.mjs)·브라우저 안에서만 동작.
// 블록 문장은 형식 확인용으로 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tiktoken } from 'js-tiktoken/lite';
import o200k from 'js-tiktoken/ranks/o200k_base';
import { TokenSplit, splitText } from '../app/learn/[lesson]/TokenSplit.ts';
import { TokenSplitView, tokenSplitLive } from '../app/learn/[lesson]/TokenSplitView.ts';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { SECTION_BLOCK_TYPES, TOKENS_INPUT_MAX, TOKENS_WINDOW, blockTexts, validateLesson } from '../lib/curriculum.ts';
import { charCount, formatCount, splitApprox, splitExact, windowFill } from '../lib/tokens.ts';
import { lessonStyleProblems, v3StructureProblems } from '../lib/lesson-style.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { goodV3 } from './helpers/lesson-v3.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const T = UI_TEXT.lessonV3.tokens;
const GLOSSARY = new Set(['server']);
const ICONS = loadIconNames();
const count = (html, s) => html.split(s).length - 1;
const hasError = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음:\n${errs.join('\n')}`);

const enc = new Tiktoken(o200k);
const codec = { encode: (t) => enc.encode(t, [], []), decode: (ids) => enc.decode(ids) };

const TK = { type: 'tokens', sample: '내일 회의는 세 시예요.' };
const TKW = { type: 'tokens', sample: '내일 회의는 세 시예요.', windowSize: 2000 };

function withTokens(block = TK, mut) {
  const l = goodV3();
  const b = structuredClone(block);
  l.sections[0].paragraphs.splice(1, 0, b);
  mut?.(b, l);
  return l;
}
const errorsOf = (mut, block) => validateLesson(withTokens(block, mut), GLOSSARY, ICONS);

test('tokens는 블록 목록에 있고 스키마 검사(sample 필수·300자 이하, windowSize는 선택·100~10000 정수, 모르는 키)를 한다', () => {
  assert.ok(SECTION_BLOCK_TYPES.includes('tokens'));
  assert.deepEqual([...TOKENS_WINDOW], [100, 10000]);
  assert.deepEqual(errorsOf(), []);
  assert.deepEqual(errorsOf(undefined, TKW), []);
  hasError(errorsOf((b) => (b.sample = ' ')), /sample\(처음 글\)/);
  hasError(errorsOf((b) => delete b.sample), /sample\(처음 글\)/);
  hasError(errorsOf((b) => (b.sample = '가'.repeat(301))), /300자 이하/);
  hasError(errorsOf((b) => (b.windowSize = 99)), /windowSize/);
  hasError(errorsOf((b) => (b.windowSize = 10001)), /windowSize/);
  hasError(errorsOf((b) => (b.windowSize = 1500.5)), /windowSize/);
  hasError(errorsOf((b) => (b.windowSize = '2000')), /windowSize/);
  hasError(errorsOf((b) => (b.extra = 1)), /extra: tokens 블록에 모르는 필드/);
});

test('tokens 글자(sample)는 blockTexts에 들어가고, 문단 외 요소로 센다', () => {
  assert.deepEqual(blockTexts(TKW), [TKW.sample]);
  const l = withTokens();
  assert.deepEqual(lessonStyleProblems(l), []);
  assert.deepEqual(v3StructureProblems(l), []);
});

test('정확한 계산(o200k_base): 조각을 이으면 원래 글, 개수는 실제 토큰 수, 깨진 글자 없음', () => {
  for (const text of [T.exampleKo.text, T.exampleEn.text, '뷁 똠양꿍', '줄바꿈\n다음 줄', 'emoji 🙂 <|endoftext|>']) {
    const r = splitExact(text, codec);
    assert.equal(r.exact, true);
    assert.equal(r.count, enc.encode(text, [], []).length, text);
    assert.equal(r.pieces.map((p) => p.text).join(''), text, `${text}: 조각을 이으면 원래 글`);
    assert.equal(r.pieces.reduce((n, p) => n + p.tokens, 0), r.count);
    assert.ok(r.pieces.every((p) => !p.text.includes('�')), `${text}: 깨진 글자 없음`);
  }
  // 드문 한글 한 글자는 토큰 여럿에 걸쳐서 한 조각으로 묶여요
  assert.ok(splitExact('뷁', codec).pieces[0].tokens > 1);
  // 같은 뜻이라도 한국어 예시는 글자당 토큰이 영어보다 많아요(예시 버튼 비교의 핵심)
  const ko = splitExact(T.exampleKo.text, codec);
  const en = splitExact(T.exampleEn.text, codec);
  assert.ok(ko.count / charCount(T.exampleKo.text) > en.count / charCount(T.exampleEn.text));
  assert.deepEqual(splitExact('', codec), { pieces: [], count: 0, exact: true });
});

test('대략 계산: 한글 한 글자·영어 한 낱말(긴 낱말은 6자씩)·숫자 세 자리·기호 하나, 앞 빈칸은 뒤 조각에 붙고 이으면 원래 글', () => {
  const r = splitApprox('안녕 hello 12345 internationalization!');
  assert.equal(r.exact, false);
  assert.deepEqual(
    r.pieces.map((p) => p.text),
    ['안', '녕', ' hello', ' 123', '45', ' intern', 'ationa', 'lizati', 'on', '!'],
  );
  assert.equal(r.count, r.pieces.length);
  for (const text of [T.exampleKo.text, T.exampleEn.text, '  두 칸\n\n줄']) assert.equal(splitApprox(text).pieces.map((p) => p.text).join(''), text);
  // 토크나이저가 없거나 오류면 대략 계산으로 바꿔 써요
  assert.equal(splitText('가나', null).exact, false);
  const broken = { encode: () => { throw new Error('x'); }, decode: () => '' };
  assert.deepEqual(splitText('가나', broken), splitApprox('가나'));
  assert.equal(splitText('가나', codec).exact, true);
});

test('글자 수·창 채움·숫자 쉼표', () => {
  assert.equal(charCount('가 b🙂'), 4);
  assert.deepEqual(windowFill(0, 2000), { percent: 0, over: false });
  assert.deepEqual(windowFill(3, 2000), { percent: 1, over: false }, '조금이라도 차면 1%');
  assert.deepEqual(windowFill(500, 2000), { percent: 25, over: false });
  assert.deepEqual(windowFill(2500, 2000), { percent: 100, over: true });
  assert.equal(formatCount(2000), '2,000');
  assert.equal(formatCount(1234567), '1,234,567');
  assert.equal(formatCount(12), '12');
});

test('렌더: 입력 칸(라벨)·예시 버튼 둘·토큰 조각 목록·글자→토큰 개수·안내 한 줄·빈 알림 줄, 창 막대는 windowSize가 있을 때만', () => {
  const html = renderToStaticMarkup(h(TokenSplit, { block: TK }));
  assert.match(html, /^<div class="v3-tk">/);
  const inputId = /<textarea id="([^"]+)"/.exec(html)[1];
  assert.match(html, new RegExp(`<label class="v3-tk-k" for="${inputId}">${T.input}</label>`), '입력 칸 이름');
  assert.match(html, new RegExp(`maxLength="${TOKENS_INPUT_MAX}"`));
  assert.ok(html.includes(`>${TK.sample}</textarea>`), '처음 글은 sample');
  assert.match(html, /<div class="v3-tk-ex" role="group" aria-label="예시 문장 넣기"><button type="button" aria-controls="[^"]+">한국어 문장<\/button><button type="button" aria-controls="[^"]+">영어 문장<\/button><\/div>/);
  // 서버·첫 화면은 토크나이저를 부르기 전이라 대략 계산으로 그려요
  const approx = splitApprox(TK.sample);
  assert.equal(count(html, '<li>'), approx.pieces.length);
  assert.match(html, /<ol class="v3-tk-pieces" aria-labelledby="[^"]+">/);
  assert.ok(html.includes(`<p class="v3-tk-count">글자 ${charCount(TK.sample)}자 → 토큰 약 ${approx.count}개<span class="v3-tk-approx"> · 대략 계산</span></p>`));
  assert.ok(html.includes(T.loading));
  assert.ok(html.includes(T.foot));
  assert.equal(T.foot, 'OpenAI 모델 기준이에요. Claude·Gemini는 쪼개는 방식이 조금 달라요.');
  assert.ok(!html.includes('role="meter"'), '창 크기가 없으면 막대 없음');
  assert.match(html, /<p class="sr-only" aria-live="polite" aria-atomic="true"><\/p><\/div>$/, '처음에는 알리지 않아요');
});

test('렌더(정확한 계산): 조각마다 li, 여러 토큰에 걸친 조각은 data-tokens, 개수는 실제 토큰 수, 창 막대·% ·실제 창 안내', () => {
  const text = '뷁 회의는 세 시예요.';
  const split = splitExact(text, codec);
  const html = renderToStaticMarkup(h(TokenSplitView, { block: TKW, text, split, status: 'ready', id: 'x' }));
  assert.equal(count(html, '<li'), split.pieces.length);
  assert.match(html, /<li data-tokens="\d">뷁<\/li>/);
  assert.ok(html.includes(`<p class="v3-tk-count">글자 ${charCount(text)}자 → 토큰 약 ${split.count}개</p>`), '정확한 계산이면 대략 표시 없음');
  assert.ok(!html.includes(T.loading) && !html.includes(T.failed));
  const { percent } = windowFill(split.count, 2000);
  assert.match(html, /<div class="v3-tk-win"><p class="v3-tk-wl"><span id="x-wk">컨텍스트 창\(설명용 2,000토큰\)<\/span><span class="v3-tk-pc">1% 찼어요<\/span><\/p>/);
  assert.match(
    html,
    new RegExp(`<div class="v3-tk-track" role="meter" aria-labelledby="x-wk" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-valuetext="2,000토큰 중 ${split.count}토큰, ${percent}%"><span class="v3-tk-fill" style="width:${percent}%"></span></div>`),
  );
  assert.ok(html.includes(`<p class="v3-tk-note">${T.real}</p>`));
  assert.ok(!html.includes('v3-tk-over'));
  // 넘치면 한 줄 더, 막대는 100%
  const long = '회의 메모 '.repeat(40);
  assert.ok(splitExact(long, codec).count > 100);
  const over = renderToStaticMarkup(h(TokenSplitView, { block: { ...TKW, windowSize: 100 }, text: long, split: splitExact(long, codec), status: 'ready', id: 'y' }));
  assert.match(over, /class="v3-tk-win is-over"/);
  assert.match(over, /width:100%/);
  assert.ok(over.includes(T.over));
  // 못 불러오면 대략 계산 + 안내
  const failed = renderToStaticMarkup(h(TokenSplitView, { block: TK, text, split: splitApprox(text), status: 'failed', id: 'z' }));
  assert.ok(failed.includes(T.failed) && failed.includes(' · 대략 계산'));
  // 빈 글
  const empty = renderToStaticMarkup(h(TokenSplitView, { block: TK, text: '', split: splitApprox(''), status: 'ready', id: 'e' }));
  assert.ok(empty.includes(T.empty) && !empty.includes('<ol'));
  // 줄바꿈 조각은 ↵ 표시
  const nl = renderToStaticMarkup(h(TokenSplitView, { block: TK, text: '가\n나', split: splitApprox('가\n나'), status: 'ready', id: 'n' }));
  assert.ok(nl.includes('<li>↵\n나</li>'), nl);
});

test('전환: 입력·예시 버튼은 onText로 글을 넘기고, 알림 줄은 글자·토큰 수(창이 있으면 찬 정도)를 알려요', () => {
  const got = [];
  const tree = TokenSplitView({ block: TKW, text: 'a', split: splitApprox('a'), status: 'ready', id: 'x', onText: (t, from) => got.push([t, from]) });
  const found = { button: [], textarea: [] };
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object' || !n.props) return;
    if (found[n.type]) found[n.type].push(n);
    walk(n.props.children);
  };
  walk(tree);
  assert.equal(found.button.length, 2);
  found.button[1].props.onClick();
  found.button[0].props.onClick();
  found.textarea[0].props.onChange({ target: { value: '새 글' } });
  assert.deepEqual(got, [[T.exampleEn.text, 'example'], [T.exampleKo.text, 'example'], ['새 글', 'input']]);
  const s = splitExact('가나다', codec);
  assert.equal(tokenSplitLive(TKW, '가나다', s), `글자 3자, 토큰 약 ${s.count}개. 1% 찼어요`);
  assert.equal(tokenSplitLive(TK, '가나다', s), `글자 3자, 토큰 약 ${s.count}개.`);
  // 정적 렌더(onText 없음)는 읽기 전용 입력 칸
  assert.match(renderToStaticMarkup(h(TokenSplitView, { block: TK, text: 'a', split: splitApprox('a'), status: 'ready', id: 'r' })), /readOnly=""/);
});

test('레슨 본문: tokens 블록은 그 소제목 자리에 그려져요', () => {
  const html = renderToStaticMarkup(h(LessonV3View, { lesson: withTokens(TKW), level: 'beginner' }));
  const sec = html.indexOf('id="sec-0-title"');
  const tk = html.indexOf('class="v3-tk"');
  const next = html.indexOf('id="sec-1-title"');
  assert.ok(sec < tk && tk < next, '첫 소제목 안');
});

test('CSS: 조각은 옅은 색 두 가지를 번갈아, 가는 선 상자, 막대는 옅은 면 위, 안내는 작은 회색, 모바일 44px·16px 입력, 움직임 줄이기', () => {
  const css = read('app/globals.css');
  const rule = (sel) => {
    const at = css.indexOf(`${sel} {`);
    assert.ok(at >= 0, sel);
    return css.slice(at, css.indexOf('}', at));
  };
  assert.match(rule('.lv3 .v3-tk-pieces li'), /background: var\(--spot-soft\)/);
  assert.match(rule('.lv3 .v3-tk-pieces li:nth-child(even)'), /background: var\(--dg-soft\)/);
  assert.match(rule('.lv3 .v3-tk-pieces'), /border: 1px solid var\(--rule\)/);
  assert.match(rule('.lv3 .v3-tk-pieces'), /white-space: pre-wrap/);
  assert.match(rule('.lv3 .v3-tk-track'), /background: var\(--ground\)/);
  const foot = rule('.lesson .lv3 .v3-tk .v3-tk-foot');
  assert.match(foot, /font-size: 12\.5px/);
  assert.match(foot, /color: var\(--sub\)/);
  for (const sel of ['.lv3 .v3-tk-pieces', '.lv3 .v3-tk-in']) assert.doesNotMatch(rule(sel), /border-left: [2-9]/, '한쪽 색 띠 없음');
  assert.match(css, /@media \(max-width: 767px\) \{\n  \.lv3 \.v3-tk-ex button \{\n    min-height: 44px;/);
  assert.match(css, /\.lv3 \.v3-tk-in \{\n    font-size: 16px;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.lv3 \.v3-tk-fill \{\n    transition: none;/);
});

test('토크나이저는 TokenSplit.ts의 동적 import로만 불러요(정적 import 없음, 다른 파일에서 안 씀)', () => {
  const src = read('app/learn/[lesson]/TokenSplit.ts');
  assert.match(src, /^'use client';/);
  assert.match(src, /import\('js-tiktoken\/lite'\)/);
  assert.match(src, /import\('js-tiktoken\/ranks\/o200k_base'\)/);
  assert.doesNotMatch(src, /^import[^;]*from 'js-tiktoken/m, '정적 import 없음');
  // app·components·lib 어디에서도 js-tiktoken을 직접 쓰지 않아요(TokenSplit.ts만)
  const users = [];
  const walk = (dir) => {
    for (const f of readdirSync(new URL(`../${dir}`, import.meta.url))) {
      const p = `${dir}/${f}`;
      if (statSync(new URL(`../${p}`, import.meta.url)).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js)$/.test(f) && /(from |import\(|require\()'js-tiktoken/.test(read(p))) users.push(p);
    }
  };
  for (const d of ['app', 'components', 'lib']) walk(d);
  assert.deepEqual(users, ['app/learn/[lesson]/TokenSplit.ts']);
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.dependencies['js-tiktoken'], /^\^1\./);
});

test('브라우저 안에서만: AI 호출·저장·바깥 요청 코드가 없어요', () => {
  for (const p of ['app/learn/[lesson]/TokenSplit.ts', 'app/learn/[lesson]/TokenSplitView.ts', 'lib/tokens.ts']) {
    const src = read(p);
    for (const re of [/fetch\(/, /XMLHttpRequest/, /localStorage/, /sessionStorage/, /WebSocket/, /sendBeacon/, /https?:\/\//])
      assert.doesNotMatch(src, re, `${p}: ${re}`);
  }
});
