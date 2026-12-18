// iOS 안전 영역: 하단 탭·아래 시트 버튼 줄이 홈 표시줄·Safari 떠 있는 막대에 붙거나 가리지 않게 해요.
// - viewport에 viewport-fit=cover가 있어야 env(safe-area-inset-bottom)가 실제 값을 가져요.
// - 하단 탭(56px 줄 + 아래 padding)·본문 맨 아래 여백·시트 버튼 줄이 안전 영역(--safe-b)을 더해요.
// - 시트는 100dvh 기준 높이, 버튼 줄은 시트 안에 붙어 있어요(sticky).
// - 화면 검사(scripts/screens/run.mjs)가 390×844에서 시트 버튼이 화면 안인지 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boxInViewport, bottomTabsProblems } from '../scripts/screens/checks.mjs';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const css = read('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** [선택자, 본문, 모바일(max-width: 1023px) 안인지] 목록 */
function rules() {
  const out = [];
  const stack = [];
  let buf = '';
  for (const ch of css) {
    if (ch === '{') {
      stack.push(buf.trim());
      buf = '';
    } else if (ch === '}') {
      const sel = stack.pop();
      if (!sel.startsWith('@')) out.push([sel, buf, stack.some((s) => /@media\s*\(max-width:\s*1023px\)/.test(s))]);
      buf = '';
    } else buf += ch;
  }
  return out;
}
const all = rules();
const norm = (s) => s.replace(/\s+/g, ' ');
const find = (sel, mobile) =>
  all
    .filter(([s, , m]) => norm(s) === sel && m === mobile)
    .map(([, b]) => b)
    .join('\n');

test('viewport: viewport-fit=cover', () => {
  assert.match(read('app/layout.tsx'), /viewportFit:\s*'cover'/);
});

test('CSS: --safe-b는 env(safe-area-inset-bottom)', () => {
  assert.match(find(':root', false), /--safe-b:\s*env\(safe-area-inset-bottom,\s*0px\);/);
});

test('CSS: 하단 탭은 56px 한 줄 + 아래 padding으로만 안전 영역을 더해요', () => {
  assert.match(find(':root', false), /--tabs-h:\s*56px;/);
  const tabs = find('.tabs', true);
  assert.match(tabs, /position:\s*fixed;/);
  assert.match(tabs, /grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\);/, '같은 모양 4칸');
  assert.match(tabs, /grid-template-rows:\s*var\(--tabs-h\);/, '탭 줄 높이는 --tabs-h(56px)');
  assert.match(tabs, /padding-bottom:\s*var\(--safe-b\);/);
  assert.doesNotMatch(tabs, /(^|[^-])height:/, '높이에 안전 영역을 더하지 않아요(빈 띠는 padding)');
  assert.match(tabs, /background:\s*var\(--sheet\);/);
  assert.match(tabs, /border-top:\s*1px solid var\(--rule\);/);
  assert.doesNotMatch(tabs, /border-bottom|box-shadow/, '위쪽 경계선 1px 하나만');
});

test('CSS: 하단 탭 칸은 아이콘(22px) 위·글자(11~12px) 아래, 세로 가운데, 구분선 없음', () => {
  const tab = find('.tabs .tab', true);
  assert.match(tab, /display:\s*flex;/);
  assert.match(tab, /flex-direction:\s*column;/);
  assert.match(tab, /justify-content:\s*center;/);
  assert.match(tab, /min-height:\s*44px;/, '누르는 영역 44px 이상');
  const size = Number(tab.match(/font:\s*\d+\s+([\d.]+)px/)?.[1]);
  assert.ok(size >= 11 && size <= 12, `글자 11~12px (${size})`);
  const svg = find('.tabs .tab svg', true);
  assert.match(svg, /width:\s*22px;/);
  assert.match(svg, /height:\s*22px;/);
  assert.match(find('.tabs .tab[aria-current]', true), /color:\s*var\(--ink\);/);
  assert.match(tab, /color:\s*var\(--sub\);/);
  for (const [sel, body, mobile] of all) {
    if (mobile && /(^|,)\s*\.tabs\b/.test(sel)) assert.doesNotMatch(body, /border-left/, `${sel}에 세로 구분선 없음`);
  }
});

test('CSS: 본문 맨 아래 여백은 탭 높이 + 안전 영역', () => {
  for (const sel of ['.sheet', '.page', '.acct-page']) {
    assert.match(find(sel, true), /padding:[^;]*calc\(var\(--tabs-h\) \+ var\(--safe-b\)/, `${sel} 모바일 아래 여백`);
  }
});

test('CSS: 아래 시트는 dvh 기준 높이(vh는 예비)', () => {
  assert.match(find('.aisheet', true), /max-height:\s*86vh;\s*max-height:\s*86dvh;/);
});

test('CSS: 시트 버튼 줄은 시트 안에 붙어 있고(sticky) 모바일에서 안전 영역 여백이 있어요', () => {
  const foot = find('.aisheet-foot', false);
  assert.match(foot, /position:\s*sticky;/);
  assert.match(foot, /bottom:\s*0;/);
  assert.match(foot, /background:\s*var\(--sheet\);/, '뒤로 스크롤되는 내용이 비치지 않아요');
  assert.match(find('.aisheet-foot', true), /padding:[^;]*calc\([^;]*var\(--safe-b\)\)/);
  // 시트 자체 아래 여백은 0이에요(버튼 줄이 시트 맨 아래에 닿아야 해요).
  assert.match(find('.aisheet', true), /padding:\s*\d+px \d+px 0;/);
  assert.match(find('.aisheet', false), /padding:\s*\d+px \d+px 0;/);
});

test('boxInViewport: 화면 안이면 참, 아래로 밀리거나 숨으면 거짓', () => {
  const vp = { width: 390, height: 844 };
  assert.equal(boxInViewport({ left: 20, top: 780, right: 190, bottom: 824 }, vp), true);
  assert.equal(boxInViewport({ left: 20, top: 820, right: 190, bottom: 864 }, vp), false, '아래로 잘림');
  assert.equal(boxInViewport({ left: 20, top: 900, right: 190, bottom: 944 }, vp), false, '화면 밖');
  assert.equal(boxInViewport({ left: 20, top: 0, right: 20, bottom: 0 }, vp), false, '크기 0(숨김)');
  assert.equal(boxInViewport(null, vp), false);
  assert.equal(boxInViewport({ left: NaN, top: 0, right: 1, bottom: 1 }, vp), false);
});

test('screens: 내 AI·의견 시트를 열면 버튼 줄 첫 버튼이 화면 안인지 검사해요', () => {
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /async function footInViewport\(/);
  assert.match(src, /\.aisheet-foot button\.btn/);
  const calls = src.match(/await footInViewport\(dialog, vp, label\);/g) ?? [];
  assert.ok(calls.length >= 2, '내 AI 시트와 의견 시트 둘 다');
});

test('bottomTabsProblems: 4칸·아이콘+글자·44px 이상·화면 안', () => {
  const vp = { width: 390, height: 844 };
  const cell = (i, label, extra = {}) => ({ box: { left: i * 97.5, top: 787, right: (i + 1) * 97.5, bottom: 843 }, hasIcon: true, label, ...extra });
  const ok = [cell(0, '배우기'), cell(1, '용어'), cell(2, '내 진도'), cell(3, '의견 보내기')];
  assert.deepEqual(bottomTabsProblems(ok, vp), []);
  assert.equal(bottomTabsProblems(ok.slice(0, 3), vp).length, 1, '3칸이면 문제');
  assert.match(bottomTabsProblems([...ok.slice(0, 3), cell(3, '의견 보내기', { hasIcon: false })], vp).join(), /아이콘 없음/);
  assert.match(bottomTabsProblems([...ok.slice(0, 3), cell(3, '')], vp).join(), /글자 없음/);
  const short = { ...cell(3, '의견 보내기'), box: { left: 292, top: 810, right: 390, bottom: 840 } };
  assert.match(bottomTabsProblems([...ok.slice(0, 3), short], vp).join(), /높이 30px/);
  const below = { ...cell(3, '의견 보내기'), box: { left: 292, top: 830, right: 390, bottom: 886 } };
  assert.match(bottomTabsProblems([...ok.slice(0, 3), below], vp).join(), /화면 밖/);
});

test('screens: 390에서 홈·레슨 하단 탭 4칸을 검사해요', () => {
  const src = read('scripts/screens/run.mjs');
  assert.match(src, /async function checkBottomTabs\(/);
  assert.match(src, /nav\.tabs > \.tab/);
  assert.match(src, /size\.name === 'mobile' && \(p\.slug === 'home' \|\| p\.lesson === '1-3'\)\) await checkBottomTabs/);
});
