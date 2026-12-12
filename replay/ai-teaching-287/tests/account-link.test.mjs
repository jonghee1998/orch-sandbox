// 상단 바 정리: '내 AI' 알약·'바꾸기'는 위쪽 바에 없음(데스크톱·모바일 모두), 모바일은 계정·관리 아이콘 링크, 아이콘 누르는 영역 44px.
// 데스크톱(1024px 이상)은 이름 글자·'관리' 글자 그대로예요. 이름·아이디는 지어낸 값이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { accountLinkView, adminLinkView } from '../lib/account-flow.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { AccountLinks, meIconLabel } from '../components/AccountLinkView.ts';

const read = (f) => fs.readFileSync(f, 'utf8');
const rawCss = read('app/globals.css');
// 주석은 선택자로 읽히지 않게 지워요.
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
const ICON = createElement('svg', { 'aria-hidden': 'true' });
const LOGGED_IN = { user: { loginId: 'sample01', displayName: '하나' } };

/** 최상위 @media 묶음의 [시작, 끝, 조건] (중괄호 깊이로 찾아요 — 안에 @media가 또 있어도 돼요) */
function mediaBlocks() {
  const spans = [];
  const re = /@media ([^{]*)\{/g;
  let m;
  while ((m = re.exec(css))) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (depth && i < css.length) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    spans.push([m.index, i, m[1].trim()]);
    re.lastIndex = i;
  }
  return spans;
}
/** 1023px 이하 묶음들을 이어 붙여요(모바일 규칙). */
function mobileCss() {
  return mediaBlocks()
    .filter(([, , q]) => q === '(max-width: 1023px)')
    .map(([a, b]) => css.slice(a, b))
    .join('\n');
}
/** 바깥(데스크톱 기본) 규칙만: 최상위 @media 묶음을 모두 뺀 나머지 */
function desktopCss() {
  let out = '';
  let at = 0;
  for (const [a, b] of mediaBlocks()) {
    out += css.slice(at, a);
    at = b;
  }
  return out + css.slice(at);
}
/** 선택자 목록에 sel이 들어간 규칙 본문들 */
function rulesFor(src, sel) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    const sels = m[1].split(',').map((s) => s.trim());
    if (sels.includes(sel)) out.push(m[2]);
  }
  return out;
}
const px = (body, prop) => {
  const m = body.match(new RegExp(`(?:^|[;\\s])${prop}:\\s*(\\d+(?:\\.\\d+)?)px`));
  return m ? Number(m[1]) : null;
};

// ---------- (a) 위쪽 바 '내 AI' 알약·'바꾸기': 데스크톱에는 있고, 모바일(1023px 이하)에서는 숨김 ----------

test("위쪽 바: 데스크톱에는 '내 AI' 라벨·알약·'바꾸기'가 있고, 1023px 이하에서는 CSS로 숨겨요", () => {
  const header = read('components/SiteHeader.tsx');
  assert.match(header, /<span className="label">\{t\.myAi\}<\/span>/);
  assert.match(header, /<MyAiControl providers=\{providers\} caret=\{<PillCaret \/>\} \/>/);
  assert.match(header, /<AiPill caret=\{<PillCaret \/>\} \/>\s*<AiChangeButton \/>/, '정적 HTML fallback은 미선택 알약');
  assert.match(header, /<Suspense fallback=\{null\}>\s*<AiSheetHost /);
  assert.ok(fs.existsSync('components/AiPill.ts') && fs.existsSync('components/MyAiControl.tsx'));
  assert.equal(UI_TEXT.header.change, '바꾸기');
  assert.equal(UI_TEXT.header.myAiOpen, '내 AI 바꾸기');
  assert.equal(UI_TEXT.header.myAi, '내 AI');
  // 데스크톱 기본 규칙에 알약 모양이 있고, 모바일에서는 알약·'바꾸기'·라벨을 숨겨요.
  assert.ok(rulesFor(desktopCss(), '.pill').some((b) => /display:\s*inline-flex/.test(b)));
  const mobile = mobileCss();
  for (const sel of ['.me .pill', '.me .textbtn.change', '.me .label']) {
    assert.ok(rulesFor(mobile, sel).some((b) => /display:\s*none/.test(b)), `${sel} 모바일에서 숨김`);
  }
  // 데스크톱 기본 규칙에서는 숨기지 않아요.
  for (const sel of ['.me .pill', '.me .textbtn.change', '.me .label', '.pill']) {
    assert.ok(!rulesFor(desktopCss(), sel).some((b) => /display:\s*none/.test(b)), `${sel} 데스크톱에서 보임`);
  }
});

// ---------- (b) 계정 아이콘 ----------

test('로그인: 데스크톱 이름 글자 링크 + 모바일 사람 아이콘 링크(접근 이름 내 정보 (이름), href=/me)', () => {
  const view = accountLinkView(LOGGED_IN);
  assert.equal(meIconLabel(view), '내 정보 (하나)');
  const html = renderToStaticMarkup(createElement(AccountLinks, { view, adminLink: null, userIcon: ICON }));
  assert.match(html, /<a class="who who-name" href="\/me" title="하나 님">하나 님<\/a>/);
  assert.match(html, /<a class="who-icon" href="\/me" aria-label="내 정보 \(하나\)" title="내 정보 \(하나\)"><svg aria-hidden="true"><\/svg><\/a>/);
  assert.doesNotMatch(html, /admin-link/);
});

test("로그인 전: '로그인' 글자만(아이콘 링크 없음)", () => {
  const html = renderToStaticMarkup(createElement(AccountLinks, { view: accountLinkView(null), adminLink: null, userIcon: ICON }));
  assert.equal(html, '<a class="who" href="/login">로그인</a>');
});

test('CSS: 데스크톱은 아이콘 링크를 숨기고 이름 글자, 모바일은 이름 글자를 숨기고 아이콘', () => {
  assert.ok(rulesFor(desktopCss(), '.who-icon').some((b) => /display:\s*none/.test(b)), '데스크톱 .who-icon 숨김');
  assert.ok(!rulesFor(desktopCss(), '.me .who-name').length, '데스크톱에서 이름 글자를 숨기는 규칙 없음');
  const mobile = mobileCss();
  assert.ok(rulesFor(mobile, '.me .who-name').some((b) => /display:\s*none/.test(b)), '모바일 이름 글자 숨김');
  assert.ok(rulesFor(mobile, '.me .who-icon').some((b) => /display:\s*inline-grid/.test(b)), '모바일 아이콘 보임');
  // '로그인' 글자(.who만, .who-name 없음)는 모바일에서도 그대로예요.
  assert.ok(!rulesFor(mobile, '.me .who').some((b) => /display:\s*none/.test(b)));
});

test('SiteHeader가 Phosphor duotone 아이콘(user-circle·shield-check)을 AccountLink에 넘긴다', () => {
  const header = read('components/SiteHeader.tsx');
  assert.match(header, /userIcon=\{<Icon name="user-circle" weight="duotone" \/>\}/);
  assert.match(header, /adminIcon=\{<Icon name="shield-check" weight="duotone" \/>\}/);
  for (const n of ['user-circle', 'shield-check']) {
    assert.ok(fs.existsSync(`node_modules/@phosphor-icons/core/assets/duotone/${n}-duotone.svg`), n);
  }
  const link = read('components/AccountLink.tsx');
  assert.match(link, /<AccountLinks view=\{view\} adminLink=\{adminLink\} userIcon=\{userIcon\} adminIcon=\{adminIcon\} \/>/);
});

// ---------- (c) 관리 아이콘 ----------

test("관리 링크: adminLinkView 그대로 — 관리자면 아이콘+'관리' 글자(href=/admin), 아니면 없음", () => {
  const admin = adminLinkView({ ...LOGGED_IN, admin: true });
  assert.deepEqual(admin, { href: '/admin', label: '관리' });
  const html = renderToStaticMarkup(createElement(AccountLinks, { view: accountLinkView(LOGGED_IN), adminLink: admin, adminIcon: ICON }));
  assert.match(html, /^<a class="admin-link" href="\/admin"><svg aria-hidden="true"><\/svg><span class="admin-txt">관리<\/span><\/a>/);
  for (const data of [LOGGED_IN, { ...LOGGED_IN, admin: false }, { user: null, admin: true }, null]) {
    const out = renderToStaticMarkup(createElement(AccountLinks, { view: accountLinkView(data), adminLink: adminLinkView(data), adminIcon: ICON }));
    assert.doesNotMatch(out, /admin-link/, JSON.stringify(data));
  }
  assert.match(read('components/AccountLink.tsx'), /setAdminLink\(adminLinkView\(data\)\)/);
});

test("CSS: 데스크톱 '관리'는 글자(아이콘 숨김), 모바일은 코발트 아이콘 + 글자는 접근 이름으로만", () => {
  assert.ok(rulesFor(desktopCss(), '.me .admin-link svg').some((b) => /display:\s*none/.test(b)));
  const mobile = mobileCss();
  assert.ok(rulesFor(mobile, '.me .admin-link svg').some((b) => /display:\s*block/.test(b)));
  assert.ok(rulesFor(mobile, '.me .admin-link').some((b) => /color:\s*var\(--spot\)/.test(b)), '코발트 var(--spot)');
  const txt = rulesFor(mobile, '.me .admin-txt').join('\n');
  assert.match(txt, /clip: rect\(0, 0, 0, 0\)/);
  assert.doesNotMatch(txt, /display:\s*none/, '접근 이름이 사라지지 않게 display:none은 쓰지 않음');
});

// ---------- 크기·한 줄 ----------

test('모바일 아이콘 버튼(의견·내 정보·관리)은 누르는 영역 44×44 이상', () => {
  const mobile = mobileCss();
  for (const sel of ['.fb-mobile', '.me .who-icon', '.me .admin-link']) {
    const bodies = rulesFor(mobile, sel);
    const w = Math.max(...bodies.map((b) => px(b, 'width') ?? 0));
    const h = Math.max(...bodies.map((b) => px(b, 'height') ?? 0));
    assert.ok(w >= 44 && h >= 44, `${sel}: ${w}×${h}`);
  }
  // 포커스 링은 공용 :focus-visible 규칙을 따르고 따로 끄지 않아요.
  assert.match(rawCss, /:focus-visible \{\n  outline: 2px solid var\(--spot\);/);
  assert.doesNotMatch(css, /\.(?:who-icon|admin-link|fb-mobile)[^{]*:focus[^{]*\{[^}]*outline:\s*(?:none|0)/);
});

test('390px 폰은 사이트 이름을 줄여 쓰지 않고 글자 크기만 한 단계 줄인다', () => {
  assert.match(read('lib/site.ts'), /SITE_NAME = 'AI 전문가 교육자료'/);
  const narrow = rawCss.match(/@media \(max-width: 420px\) \{\s*\.brand \{\s*font-size: (\d+)px;/);
  assert.ok(narrow, '420px 이하 .brand 글자 크기 규칙');
  assert.equal(Number(narrow[1]), 16, '모바일 기본 17px에서 한 단계(16px)');
});
