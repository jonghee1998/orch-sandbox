// 빈 화면·오류 화면(app/not-found·error·global-error)과 DB 미연결 안내(lib/save-availability.ts, components/SaveUnavailable.tsx).
// - 문구는 해요체, 홈·레슨 목록으로 가기와 의견 보내기가 있다.
// - 오류 화면은 오류 내용(message·digest·stack)을 화면에 보여 주지 않는다.
// - DATABASE_URL이 없으면 로그인·가입·복구·내 정보 화면이 폼 대신 '저장 기능 준비 중' 안내를 보여 주고, 레슨 화면은 그대로다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusFeedbackLine } from '../components/StatusFeedbackLine.ts';
import { CloseIcon, X_ICON_PATH } from '../components/CloseIcon.ts';
import { ICON_PACKAGE, iconAssetPath } from '../lib/diagram-icons.ts';
import { STATUS_LINKS, STATUS_TEXT } from '../lib/status-text.ts';
import { isSaveAvailable } from '../lib/save-availability.ts';
import { UI_TEXT, collectStrings } from '../lib/ui-text.ts';
import { INLINE_FEEDBACK_PAGES, SCREENS_DB_PLACEHOLDER, errorBoundaryOk, isolatedServerEnv, screensDatabaseUrl } from '../scripts/screens/checks.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const FORMAL = /(?:[가-힣]니다|[가-힣]니까|십시오)(?=[.?!()（）]|$)/;
const ACCOUNT_PAGES = ['app/login/page.tsx', 'app/signup/page.tsx', 'app/recover/page.tsx', 'app/me/page.tsx'];

test('빈 화면·오류 화면·준비 중 안내 문구는 모두 해요체다', () => {
  const strings = collectStrings(STATUS_TEXT);
  assert.ok(strings.length >= 10);
  assert.deepEqual(strings.filter((s) => FORMAL.test(s.trim())), []);
  for (const s of [STATUS_TEXT.notFound.lede, STATUS_TEXT.error.lede, STATUS_TEXT.saveUnavailable.lede]) {
    assert.match(s, /요\.$/, `해요체로 끝나야 함: ${s}`);
  }
});

test('준비 중 안내: 정해진 제목, 레슨은 그대로 읽을 수 있다고 알려 준다', () => {
  assert.equal(STATUS_TEXT.saveUnavailable.title, '지금은 저장 기능을 준비 중이에요');
  assert.match(STATUS_TEXT.saveUnavailable.lede, /레슨/);
  assert.match(STATUS_TEXT.saveUnavailable.lede, /읽을 수 있어요/);
});

test('이동 링크: 처음 화면·레슨 목록(홈 배울 순서 칸), 의견 보내기는 본문 글자 버튼', () => {
  assert.equal(STATUS_LINKS.home, '/');
  const anchor = STATUS_LINKS.lessons.replace(/^\/#/, '');
  assert.ok(STATUS_LINKS.lessons.startsWith('/#'));
  assert.match(read('app/page.tsx'), new RegExp(`id="${anchor}"`), '홈에 레슨 목록 칸 id가 있어야 함');
  assert.equal('feedback' in STATUS_LINKS, false, '#feedback 자리 링크는 지웠어요');
  assert.equal(STATUS_TEXT.links.feedback, UI_TEXT.header.feedback);

  const panel = read('components/StatusPanel.tsx');
  assert.match(panel, /href=\{STATUS_LINKS\.home\}/);
  assert.match(panel, /href=\{STATUS_LINKS\.lessons\}/);
  assert.doesNotMatch(panel, /STATUS_LINKS\.feedback|#feedback/);
  assert.match(panel, /<StatusFeedbackLine \/>/, '끝 줄은 StatusFeedbackLine');
  assert.match(panel, /from '\.\/StatusFeedbackLine'/);
  assert.doesNotMatch(panel, /^'use client'/, '서버·클라이언트 공용(훅 없음)');
  assert.doesNotMatch(panel, /\buse(State|Effect|Ref)\b/);
  assert.doesNotMatch(panel, /lesson-files|lib\/db|server-session|next\/headers|node:fs|from '\.\/Icon'/, '클라이언트에서도 그릴 수 있어야 함');
});

test('not-found: 공용 카드에 404 문구, 검색 제외, DB·세션을 쓰지 않는다', () => {
  const src = read('app/not-found.tsx');
  assert.match(src, /STATUS_TEXT\.notFound/);
  assert.match(src, /<StatusPanel/);
  assert.match(src, /robots:\s*\{\s*index:\s*false\s*\}/);
  assert.doesNotMatch(src, /lib\/db|lib\/auth|server-session|next\/headers|cookies\(\)/);
  assert.equal(STATUS_TEXT.notFound.title, '찾는 페이지가 없어요');
});

test('error·global-error: 클라이언트 컴포넌트, 다시 해 보기, 오류 내용은 화면·로그에 없다', () => {
  for (const p of ['app/error.tsx', 'app/global-error.tsx']) {
    const src = read(p);
    assert.match(src, /^'use client';/, `${p}: 'use client'`);
    assert.match(src, /STATUS_TEXT\.error/);
    assert.match(src, /onClick=\{\(\) => reset\(\)\}/, `${p}: 다시 해 보기`);
    assert.match(src, /<StatusPanel/);
    assert.doesNotMatch(src, /error\.(message|digest|stack|name)|\{error\}|String\(error\)/, `${p}: 오류 내용을 보여 주지 않음`);
    assert.doesNotMatch(src, /console\./, `${p}: 오류를 브라우저 로그에 남기지 않음`);
  }
  const g = read('app/global-error.tsx');
  assert.match(g, /<html lang="ko">/);
  assert.match(g, /<body>/);
  assert.match(g, /globals\.css/);
});

test('isSaveAvailable: DATABASE_URL이 비었거나 없으면 false', () => {
  assert.equal(isSaveAvailable({}), false);
  assert.equal(isSaveAvailable({ DATABASE_URL: '' }), false);
  assert.equal(isSaveAvailable({ DATABASE_URL: '   ' }), false);
  assert.equal(isSaveAvailable({ DATABASE_URL: 'postgres://127.0.0.1:9/sample' }), true);
});

test('isSaveAvailable: 인자가 없으면 process.env를 읽는다', () => {
  const saved = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    assert.equal(isSaveAvailable(), false);
    process.env.DATABASE_URL = 'postgres://127.0.0.1:9/sample';
    assert.equal(isSaveAvailable(), true);
  } finally {
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
});

test('save-availability는 pg·lib/db를 import하지 않는다(페이지에서 써도 됨)', () => {
  const src = read('lib/save-availability.ts');
  assert.doesNotMatch(src, /from\s+['"](pg|.*\/db(\.ts)?)['"]/);
});

test('DB 미연결이면 로그인·가입·복구·내 정보 화면은 세션·폼보다 먼저 준비 중 안내를 돌려준다', () => {
  for (const p of ACCOUNT_PAGES) {
    const src = read(p);
    // 로그인 화면은 게스트 버튼용 next를 넘겨요(<SaveUnavailable guestNext={next} />). next는 쿼리만 읽고 세션은 읽지 않아요.
    const guard = src.search(/if \(!isSaveAvailable\(\)\) return <SaveUnavailable( guestNext=\{next\})? \/>;/);
    assert.ok(guard > 0, `${p}: 준비 중 안내 분기`);
    const body = src.slice(src.indexOf('export default'));
    const guardInBody = body.indexOf('if (!isSaveAvailable())');
    for (const later of ['currentUser()', '<AccountShell>', 'redirect(']) {
      const at = body.indexOf(later);
      if (at >= 0) assert.ok(guardInBody < at, `${p}: ${later}보다 먼저 확인`);
    }
  }
  const unavailable = read('components/SaveUnavailable.tsx');
  assert.match(unavailable, /STATUS_TEXT\.saveUnavailable/);
  assert.match(unavailable, /<StatusPanel/);
  assert.doesNotMatch(unavailable, /Form|fetch\(|postJson/, '안내 화면은 폼·API를 쓰지 않음');
});

test('레슨·홈·소개 화면은 저장 가능 여부와 상관없이 그대로 열린다', () => {
  const files = ['app/page.tsx', 'app/about/page.tsx', 'app/start/page.tsx'];
  for (const d of readdirSync(new URL('../app/learn/[lesson]/', import.meta.url))) {
    if (/\.tsx?$/.test(d)) files.push(`app/learn/[lesson]/${d}`);
  }
  for (const f of files) {
    assert.doesNotMatch(read(f), /isSaveAvailable|SaveUnavailable/, `${f}: 저장 안내로 막지 않음`);
  }
});

test('화면 검사 서버: DATABASE_URL이 없으면 연결 안 되는 자리 표시 주소, 있으면 그대로', () => {
  assert.equal(screensDatabaseUrl({}), SCREENS_DB_PLACEHOLDER);
  assert.equal(screensDatabaseUrl({ DATABASE_URL: ' ' }), SCREENS_DB_PLACEHOLDER);
  assert.equal(screensDatabaseUrl({ DATABASE_URL: 'postgres://127.0.0.1:5432/app_test' }), 'postgres://127.0.0.1:5432/app_test');
  assert.doesNotMatch(SCREENS_DB_PLACEHOLDER, /@/, '자리 표시 주소에 계정·비밀번호 없음');
  assert.match(read('scripts/screens/run.mjs'), /DATABASE_URL: screensDatabaseUrl\(process\.env\)/);
});

// import 경로만 봐요(주석에 이름이 나오는 것은 괜찮아요).
const SERVER_ONLY = /from '[^']*(?:lesson-files|node:fs|next\/headers|lib\/db|server-session)[^']*'|from '(?:\.\/|\.\.\/components\/)Icon(?:\.tsx)?'/;

test('StatusFeedbackLine: 의견 시트를 여는 inline 글자 버튼(링크 아님)', () => {
  const html = renderToStaticMarkup(createElement(StatusFeedbackLine));
  const t = STATUS_TEXT.links;
  assert.match(html, /^<p class="alt">/);
  const btn = html.match(/<button[^>]*>([^<]*)<\/button>/);
  assert.ok(btn, `버튼이 있어야 함: ${html}`);
  assert.match(btn[0], /type="button"/);
  assert.match(btn[0], /class="linkbtn"/);
  assert.match(btn[0], /aria-haspopup="dialog"/);
  assert.match(btn[0], /data-feedback-entry="inline"/);
  assert.equal(btn[1], t.feedback);
  assert.ok(html.includes(t.feedbackBefore) && html.includes(t.feedbackAfter));
  assert.doesNotMatch(html, /href="#feedback"|<a /);
  const src = read('components/StatusFeedbackLine.ts');
  assert.doesNotMatch(src, /^'use client'/m, '훅·use client 없음(서버·클라이언트 공용)');
  assert.doesNotMatch(src, /\buse[A-Z]\w*\(/);
  assert.match(src, /from '\.\.\/lib\/status-text\.ts'/);
  assert.match(src, /from '\.\/FeedbackButton\.ts'/);
});

test('오류 화면 시트 호스트: StatusShell → StatusFeedbackHost → Suspense 안 FeedbackHost, 서버 전용 import 없음', () => {
  const panel = read('components/StatusPanel.tsx');
  const shell = panel.slice(panel.indexOf('export function StatusShell'));
  assert.ok(shell.length > 0);
  assert.match(shell, /<StatusFeedbackHost \/>/, 'StatusShell이 호스트를 그림');
  assert.doesNotMatch(panel.slice(0, panel.indexOf('export function StatusShell')), /<StatusFeedbackHost/, 'StatusPanel(404·저장 준비 중 공용)에는 호스트 없음');
  assert.doesNotMatch(shell, /data-feedback-entry|FeedbackButton|HeaderFeedback/, 'StatusShell 머리에는 진입점 없음');
  const host = read('components/StatusFeedbackHost.tsx');
  assert.match(host, /^'use client';/);
  assert.match(host, /<Suspense fallback=\{null\}>\s*<FeedbackHost providers=\{providers\} closeIcon=\{<CloseIcon \/>\} \/>\s*<\/Suspense>/);
  assert.match(host, /from '\.\.\/content\/providers\.json'/, '요금제 목록은 정적 import');
  for (const [name, src] of [['StatusPanel.tsx', panel], ['StatusFeedbackHost.tsx', host], ['CloseIcon.ts', read('components/CloseIcon.ts')]]) {
    assert.doesNotMatch(src, SERVER_ONLY, `${name}: 서버 전용 import 없음`);
  }
});

test('404·저장 준비 중은 SiteHeader의 호스트를 쓰고 StatusShell·StatusFeedbackHost를 더하지 않는다(호스트 하나)', () => {
  for (const p of ['app/not-found.tsx', 'components/SaveUnavailable.tsx']) {
    const src = read(p);
    assert.match(src, /<AccountShell>/, `${p}: AccountShell(SiteHeader)`);
    assert.doesNotMatch(src, /StatusShell|StatusFeedbackHost|FeedbackHost/, `${p}: 호스트 추가 없음`);
  }
  for (const p of ['app/error.tsx', 'app/global-error.tsx']) assert.match(read(p), /<StatusShell>/);
});

test('닫기 아이콘 path는 Phosphor x(regular) 파일과 같다', () => {
  const file = new URL(`../node_modules/${ICON_PACKAGE}/${iconAssetPath('x', 'regular')}`, import.meta.url);
  const paths = [...readFileSync(file, 'utf8').matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(paths, [X_ICON_PATH]);
  const svg = renderToStaticMarkup(createElement(CloseIcon));
  assert.match(svg, /aria-hidden="true"/);
  assert.match(svg, /viewBox="0 0 256 256"/);
  assert.ok(svg.includes(`d="${X_ICON_PATH}"`));
});

test('오류 화면 검사용 fixture(scripts/screens/error-fixture): 루트 경계를 다시 내보내고, 그룹마다 루트 layout', () => {
  const fx = 'scripts/screens/error-fixture/app';
  const cases = [
    [`${fx}/(main)/error.tsx`, '../../../../../app/error'],
    [`${fx}/global-error.tsx`, '../../../../app/global-error'],
  ];
  for (const [p, target] of cases) {
    const src = read(p);
    assert.match(src, /^'use client';/, `${p}: 'use client'`);
    const m = src.match(/export \{ default \} from '([^']+)';/);
    assert.ok(m, `${p}: export { default } from …`);
    assert.equal(m[1], target, `${p}: 루트 파일을 가리킴`);
    assert.ok(existsSync(new URL(`../${p.replace(/[^/]+$/, '')}${target}.tsx`, import.meta.url)), `${p}: 대상 파일이 있음`);
    assert.doesNotMatch(src, /StatusPanel|StatusShell|STATUS_TEXT|<html|reset\(/, `${p}: 본문 복사본이 아님`);
  }
  assert.equal(existsSync(new URL(`../${fx}/layout.tsx`, import.meta.url)), false, '맨 위 app/layout.tsx 없음');
  const main = read(`${fx}/(main)/layout.tsx`);
  assert.match(main, /<html lang="ko">/);
  assert.match(main, /<body data-fixture-root="main">/);
  assert.match(main, /app\/globals\.css'/);
  const global = read(`${fx}/(global)/layout.tsx`);
  assert.match(global, /^'use client';/);
  assert.match(global, /<body data-fixture-root="global">/);
  assert.match(global, /useEffect/, '마운트 뒤에만 깨짐(빌드 중 throw 없음)');
  assert.match(read(`${fx}/(main)/boom/page.tsx`), /useEffect/);
});

test('두 번째·세 번째 화면 검사 서버 env: process.env를 펼치지 않고 최소 값 + DATABASE_URL 빈 문자열', () => {
  const env = isolatedServerEnv({ PATH: '/bin', HOME: '/home/sample', TMPDIR: '/tmp', DATABASE_URL: 'postgres://127.0.0.1:5432/app_test', OTHER_SECRET: 'x' });
  assert.deepEqual(Object.keys(env).sort(), ['DATABASE_URL', 'HOME', 'NEXT_TELEMETRY_DISABLED', 'NODE_ENV', 'PATH', 'TMPDIR']);
  assert.equal(env.DATABASE_URL, '', '빈 문자열로 정의(.env* 파일이 채우지 못하게)');
  assert.equal(env.NODE_ENV, 'production');
  assert.equal(isSaveAvailable(env), false);
  assert.equal('TMPDIR' in isolatedServerEnv({ PATH: '/bin' }), false);
  const run = read('scripts/screens/run.mjs');
  assert.match(run, /env: isolatedServerEnv\(process\.env\)/);
  assert.doesNotMatch(run, /env: \{ \.\.\.process\.env, DATABASE_URL: ''/);
});

test('본문 의견 버튼 화면 검사 목록과 오류 경계 판정', () => {
  assert.deepEqual(INLINE_FEEDBACK_PAGES.main.map((p) => p.path), ['/about', '/no-such-page']);
  assert.deepEqual(INLINE_FEEDBACK_PAGES.saveUnavailable.map((p) => p.path), ['/login']);
  const [boom, layoutBoom] = INLINE_FEEDBACK_PAGES.error;
  const title = STATUS_TEXT.error.title;
  assert.equal(errorBoundaryOk({ title, fixtureRoot: 'main' }, boom, title), true);
  assert.equal(errorBoundaryOk({ title, fixtureRoot: null }, boom, title), false, 'body 표시가 없으면 app/error 경계가 아님');
  assert.equal(errorBoundaryOk({ title, fixtureRoot: null }, layoutBoom, title), true);
  assert.equal(errorBoundaryOk({ title, fixtureRoot: 'global' }, layoutBoom, title), false, '그룹 layout이 남으면 global-error가 아님');
  assert.equal(errorBoundaryOk({ title: '가짜', fixtureRoot: 'main' }, boom, title), false);
  const shots = Object.values(INLINE_FEEDBACK_PAGES).flat().filter((p) => p.shot).map((p) => p.shot);
  assert.deepEqual(shots, ['not-found', 'error'], '크기별 404 한 장·오류 화면 한 장');
});
