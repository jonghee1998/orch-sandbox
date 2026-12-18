// 관리 화면 피드백 모아보기·처리 완료 — DB 없이 도는 npm test.
// - 주소 쿼리 → 필터(parseFeedbackFilter)·필터 → 주소(feedbackFilterHref)
// - ADMIN_ROUTES의 GET /admin/feedback·POST /api/admin/feedback/[id]/handled 항목
// - 처리 완료 핸들러 순서(guardMutation → requireAdminRequest → markFeedbackHandled)와 DB 없이 끝나는 거절(403·415·404)
// - 화면(AdminFeedbackView): 가짜 데이터 렌더, 본문은 글자로만('<script>'도 글자), 줄바꿈 유지, 처리 상태·쪽 넘기기·순위
// 실제 정렬·필터·순위·처리 완료와 세션 종류별 판정은 tests/db/admin-feedback.test.mjs(CI db 잡).
// 본문·이름은 모두 지어낸 값이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ADMIN_ROUTES, adminRouteProblems } from '../lib/admin.ts';
import {
  DEFAULT_FEEDBACK_FILTER,
  FEEDBACK_ID_RE,
  feedbackFilterHref,
  feedbackPageCount,
  parseFeedbackFilter,
  sortLessonIds,
} from '../lib/admin-feedback-calc.ts';
import { AdminFeedbackView, AdminHandledView, AdminView, adminHandledResult } from '../components/AdminView.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import * as handledRoute from '../app/api/admin/feedback/[id]/handled/route.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (src) => src.replace(/^\s*\/\/.*$/gm, '');
const HANDLED_PATH = '/api/admin/feedback/[id]/handled';
const t = UI_TEXT.admin.feedback;
const esc = (x) => x.replace(/'/g, '&#x27;');

// ---------- 필터 ----------
test('parseFeedbackFilter: 아는 값만 받고, 모르는 값·틀린 모양은 기본값(모든 종류·모든 레슨·미처리·1쪽)', () => {
  assert.deepEqual(parseFeedbackFilter({}), DEFAULT_FEEDBACK_FILTER);
  assert.deepEqual(parseFeedbackFilter(undefined), DEFAULT_FEEDBACK_FILTER);
  assert.deepEqual(parseFeedbackFilter({ kind: 'confused', lesson: '1-2', status: 'handled', page: '3' }), {
    kind: 'confused',
    lesson: '1-2',
    status: 'handled',
    page: 3,
  });
  assert.deepEqual(parseFeedbackFilter({ status: 'all' }).status, 'all');
  // 배열(같은 키 여러 번)은 첫 값
  assert.equal(parseFeedbackFilter({ kind: ['bug', 'idea'] }).kind, 'bug');
  for (const bad of [
    { kind: 'hack' },
    { kind: 'CONFUSED' },
    { lesson: "1-2' OR 1=1" },
    { lesson: '../x' },
    { lesson: 'x'.repeat(101) },
    { status: 'done' },
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { page: 'abc' },
    { page: '9999999' },
  ]) {
    const f = parseFeedbackFilter(bad);
    assert.deepEqual(f, DEFAULT_FEEDBACK_FILTER, JSON.stringify(bad));
  }
});

test('feedbackFilterHref: 기본값은 빼고, 나머지는 주소 쿼리로(왕복하면 같은 필터)', () => {
  assert.equal(feedbackFilterHref({}), '/admin/feedback');
  assert.equal(feedbackFilterHref(DEFAULT_FEEDBACK_FILTER), '/admin/feedback');
  assert.equal(feedbackFilterHref({ kind: 'confused', lesson: '1-2', status: 'open' }), '/admin/feedback?kind=confused&lesson=1-2');
  const f = { kind: 'bug', lesson: '10-3', status: 'all', page: 4 };
  const href = feedbackFilterHref(f);
  assert.equal(href, '/admin/feedback?kind=bug&lesson=10-3&status=all&page=4');
  const back = parseFeedbackFilter(Object.fromEntries(new URL(href, 'http://x.invalid').searchParams));
  assert.deepEqual(back, f);
});

test('쪽 수·레슨 정렬·의견 id 모양', () => {
  assert.equal(feedbackPageCount(0), 1);
  assert.equal(feedbackPageCount(20), 1);
  assert.equal(feedbackPageCount(21), 2);
  assert.equal(feedbackPageCount(5, 2), 3);
  assert.deepEqual(sortLessonIds(['2-1', '1-10', '1-2', '1-2']), ['1-2', '1-10', '2-1']);
  for (const ok of ['1', '42', '123456789012345678']) assert.ok(FEEDBACK_ID_RE.test(ok), ok);
  for (const bad of ['0', '-1', '01', 'abc', '1;DROP', '', '1234567890123456789']) assert.ok(!FEEDBACK_ID_RE.test(bad), bad);
});

// ---------- ADMIN_ROUTES·핸들러 ----------
test('ADMIN_ROUTES: GET /admin/feedback(읽기만)·POST /api/admin/feedback/[id]/handled(가짜 의견 id·같은 출처 JSON {}·handled_at 채워짐)', () => {
  const page = ADMIN_ROUTES.find((r) => r.method === 'GET' && r.path === '/admin/feedback');
  assert.ok(page);
  assert.deepEqual(adminRouteProblems(page), []);
  assert.equal(page.kind, 'page');
  assert.equal(page.request.body, null);
  assert.equal(page.expect.status, 200);
  assert.match(page.expect.change, /읽기만/);
  assert.match(page.expect.change, /최신순/);
  assert.match(page.expect.change, /이해 안 돼요/);

  const r = ADMIN_ROUTES.find((x) => x.method === 'POST' && x.path === HANDLED_PATH);
  assert.ok(r, 'ADMIN_ROUTES에 처리 완료 POST 항목');
  assert.deepEqual(adminRouteProblems(r), []);
  assert.equal(r.kind, 'api');
  assert.deepEqual(Object.keys(r.params), ['id']);
  assert.match(r.params.id, /가짜 의견 id/);
  assert.deepEqual({ ...r.request }, { origin: 'same-origin', contentType: 'application/json', body: '{}' });
  assert.equal(r.expect.status, 200);
  assert.match(r.expect.change, /handled_at 채워짐/);
  assert.match(r.expect.change, /처음 시각 그대로/);
});

test('처리 완료 핸들러: guardMutation → requireAdminRequest → markFeedbackHandled 순서, 로그·readSession 없음', () => {
  const src = strip(read('app/api/admin/feedback/[id]/handled/route.ts'));
  assert.match(src, /export const dynamic = 'force-dynamic'/);
  const g = src.indexOf('await guardMutation(');
  const a = src.indexOf('await requireAdminRequest(');
  const w = src.indexOf('await markFeedbackHandled(');
  assert.ok(g > 0 && g < a && a < w, '출처·형식 → 관리자 가드 → 쓰기');
  assert.doesNotMatch(src, /console\./);
  assert.doesNotMatch(src, /readSession\b/);
});

test('lib/admin-feedback.ts: 쓰기는 handled_at COALESCE 한 줄(그 id 행만), 해시·사용자 정보는 읽지 않음', () => {
  const src = strip(read('lib/admin-feedback.ts'));
  const writes = src.match(/\b(INSERT|UPDATE|DELETE)\b/g) ?? [];
  assert.deepEqual(writes, ['UPDATE'], '쓰기는 UPDATE 하나');
  assert.match(src, /UPDATE feedback SET handled_at = COALESCE\(handled_at, now\(\)\) WHERE id = \$1 RETURNING/);
  assert.doesNotMatch(src, /password_hash|recovery_hash|FROM users|JOIN users/);
  assert.doesNotMatch(src, /SELECT \*/);
  assert.match(src, /ORDER BY created_at DESC, id DESC/);
  assert.match(src, /ORDER BY n DESC, lesson_id COLLATE "C" ASC/);
});

function handledReq({ origin = 'http://localhost:3000', contentType = 'application/json', cookie } = {}) {
  const headers = { 'x-forwarded-for': '2001:db8::77' };
  if (origin) headers.origin = origin;
  if (contentType) headers['content-type'] = contentType;
  if (cookie) headers.cookie = cookie;
  return new Request('http://localhost:3000/api/admin/feedback/7/handled', { method: 'POST', headers, body: '{}' });
}
const ctx = (id = '7') => ({ params: Promise.resolve({ id }) });

test('처리 완료 핸들러(DB 없이): 다른 출처·Origin 없음 403, JSON 아님 415, 쿠키 없음·설정 비어 있음 404 — 모두 no-store', async () => {
  // DATABASE_URL이 없는 npm test — DB에 닿으면 500이 돼요.
  const saved = process.env.ADMIN_LOGIN_IDS;
  try {
    process.env.ADMIN_LOGIN_IDS = 'fakeboss01';
    const cases = [
      [handledReq({ origin: 'https://evil.example' }), 403],
      [handledReq({ origin: null }), 403],
      [handledReq({ contentType: 'text/plain' }), 415],
      [handledReq(), 404],
    ];
    for (const [req, status] of cases) {
      const res = await handledRoute.POST(req, ctx());
      assert.equal(res.status, status);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    }
    delete process.env.ADMIN_LOGIN_IDS;
    const res = await handledRoute.POST(handledReq({ cookie: `sid=${'a'.repeat(43)}` }), ctx());
    assert.equal(res.status, 404, '설정이 비면 아무도 관리자 아님(DB 안 감)');
  } finally {
    if (saved === undefined) delete process.env.ADMIN_LOGIN_IDS;
    else process.env.ADMIN_LOGIN_IDS = saved;
  }
});

test('adminHandledResult: 200 + handledAt만 완료, 404·그 밖은 안내', () => {
  assert.deepEqual(adminHandledResult(200, { id: '7', handledAt: '2026-12-04T01:00:00.000Z' }), {
    kind: 'done',
    handledAt: '2026-12-04T01:00:00.000Z',
  });
  assert.deepEqual(adminHandledResult(200, {}), { kind: 'err', text: t.errFailed });
  assert.deepEqual(adminHandledResult(404, { error: 'x' }), { kind: 'err', text: t.errNotFound });
  for (const s of [0, 400, 403, 415, 500]) assert.deepEqual(adminHandledResult(s, null), { kind: 'err', text: t.errFailed });
});

// ---------- 화면 ----------
const VIEWER = { displayName: '가짜관리자', loginId: 'fakeboss01' };
const ITEMS = [
  {
    id: '12',
    kind: 'confused',
    body: '<script>alert(1)</script>\n두 번째 줄 & "따옴표" <b>굵게</b>',
    page: '/lessons/1-2',
    lessonId: '1-2',
    level: 'beginner',
    ai: 'chatgpt,claude',
    signedIn: true,
    createdAt: '2026-12-04T01:20:00.000Z',
    handledAt: null,
  },
  {
    id: '11',
    kind: 'idea',
    body: '홈에 검색이 있으면 좋겠어요.',
    page: '/',
    lessonId: null,
    level: null,
    ai: null,
    signedIn: false,
    createdAt: '2026-12-03T01:00:00.000Z',
    handledAt: '2026-12-03T05:30:00.000Z',
  },
];
const data = (over = {}) => ({
  tab: 'feedback',
  viewer: VIEWER,
  items: ITEMS,
  filter: { ...DEFAULT_FEEDBACK_FILTER, status: 'all' },
  total: 2,
  pageCount: 1,
  lessons: ['1-2', '2-1'],
  ranking: [
    { lessonId: '1-2', count: 3 },
    { lessonId: '2-1', count: 1 },
  ],
  ...over,
});
const render = (d, extra = {}) => renderToStaticMarkup(createElement(AdminView, { data: d, ...extra }));

test("본문 '<script>' 같은 글자는 HTML이 아니라 글자로만 보이고, 줄바꿈은 그대로", () => {
  const html = render(data());
  assert.doesNotMatch(html, /<script/i, 'script 태그 없음');
  assert.doesNotMatch(html, /<b>굵게<\/b>/, '본문 속 태그는 해석 안 함');
  const body = html.match(/<p class="admin-fb-body">([\s\S]*?)<\/p>/)[1];
  assert.equal(body, '&lt;script&gt;alert(1)&lt;/script&gt;\n두 번째 줄 &amp; &quot;따옴표&quot; &lt;b&gt;굵게&lt;/b&gt;');
  // 화면 코드에 HTML 주입 통로가 없음, 줄바꿈은 CSS pre-wrap
  for (const f of ['components/AdminView.ts', 'components/AdminFeedbackHandled.tsx', 'app/admin/feedback/page.tsx']) {
    assert.doesNotMatch(strip(read(f)), /dangerouslySetInnerHTML|innerHTML/, f);
  }
  assert.match(read('app/globals.css'), /\.admin-fb-body \{[^}]*white-space: pre-wrap;/);
});

test('피드백 탭: 순위·거르기·목록(종류·시각·화면·레슨·수준·AI·로그인 여부)·처리 상태를 가짜 데이터로 그린다', () => {
  const html = render(data());
  assert.match(html, /<h2 id="admin-feedback-h">피드백<\/h2>/);
  assert.match(html, /data-admin-tab="feedback"/);
  const current = [...html.matchAll(/<a href="([^"]+)" aria-current="page">/g)].map((m) => m[1]);
  assert.deepEqual(current, ['/admin/feedback']);
  // 순위: 많은 순 그대로, 누르면 그 레슨의 미처리 '이해 안 돼요'
  assert.match(html, /<h2 id="admin-rank-h">/);
  const ranks = [...html.matchAll(/data-rank-lesson="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ranks, ['1-2', '2-1']);
  assert.ok(html.includes('href="/admin/feedback?kind=confused&amp;lesson=1-2"'));
  assert.ok(html.includes('3개'));
  // 거르기: GET 폼, 세 칸 + 지금 값 선택
  const form = html.match(/<form class="admin-fb-filter"[^>]*>/)[0];
  assert.match(form, / method="get"/);
  assert.match(form, / action="\/admin\/feedback"/);
  for (const name of ['kind', 'lesson', 'status']) assert.match(html, new RegExp(`<select id="fb-${name}" name="${name}"`));
  assert.match(html, /<option value="all" selected="">전체<\/option>/);
  assert.match(html, /<option value="1-2">레슨 /);
  assert.ok(html.includes(t.filter.reset), '기본값이 아니면 처음 조건으로 링크');
  // 목록 순서·메타
  assert.deepEqual([...html.matchAll(/data-feedback-id="(\d+)"/g)].map((m) => m[1]), ['12', '11']);
  assert.ok(html.includes('이해 안 돼요') && html.includes('제안'));
  assert.ok(html.includes('2026.12.04 10:20'), '한국 시간');
  assert.match(html, /data-fb-meta="page">\/lessons\/1-2</);
  assert.match(html, /data-fb-meta="level">초보</);
  assert.match(html, /data-fb-meta="ai">ChatGPT, Claude</);
  assert.match(html, /data-fb-meta="who">로그인함</);
  assert.match(html, /data-fb-meta="who">로그인 안 함</);
  // 처리 상태: 미처리는 버튼, 처리됨은 시각
  assert.match(html, /data-handled="false"[\s\S]*?<button type="button" class="btn outline">처리 완료<\/button>/);
  assert.ok(html.includes(t.handledAt('2026.12.03 14:30')));
  assert.equal((html.match(/처리 완료<\/button>/g) ?? []).length, 1, '처리된 의견에는 버튼 없음');
  assert.doesNotMatch(html, /fakeboss01|hash/i);
});

test('renderHandled는 미처리 의견에만 쓰이고, 처리된 의견은 시각만', () => {
  const seen = [];
  const html = render(data(), {
    renderHandled: (item) => {
      seen.push(item.id);
      return createElement('span', { 'data-slot': item.id }, 'slot');
    },
  });
  assert.deepEqual(seen, ['12']);
  assert.match(html, /data-slot="12"/);
  assert.doesNotMatch(html, /data-slot="11"/);
});

test('처리 칸: 보내는 중·완료·오류 그림', () => {
  const busy = renderToStaticMarkup(createElement(AdminHandledView, { handledAt: null, busy: true }));
  assert.match(busy, /disabled="" aria-busy="true">표시하는 중…<\/button>/);
  const done = renderToStaticMarkup(
    createElement(AdminHandledView, { handledAt: '2026-12-04T00:00:00.000Z', message: { kind: 'ok', text: t.marked } }),
  );
  assert.ok(done.includes(t.handledAt('2026.12.04 09:00')));
  assert.match(done, /role="status">처리 완료로 표시했어요\.<\/span>/);
  assert.doesNotMatch(done, /<button/);
  const err = renderToStaticMarkup(createElement(AdminHandledView, { handledAt: null, message: { kind: 'err', text: t.errFailed } }));
  assert.match(err, /role="alert">/);
});

test('빈 상태: 기본 조건이면 처음 안내, 조건을 바꿨으면 조건 안내. 순위가 없으면 순위 빈 안내', () => {
  const plain = render(data({ items: [], total: 0, filter: { ...DEFAULT_FEEDBACK_FILTER }, ranking: [], lessons: [] }));
  assert.ok(plain.includes(t.empty));
  assert.match(plain, /data-admin-empty="feedback"/);
  assert.match(plain, /data-admin-empty="rank"/);
  assert.ok(plain.includes(esc(t.rank.empty)));
  assert.ok(!plain.includes(t.filter.reset), '기본 조건이면 처음 조건으로 링크 없음');
  const filtered = render(data({ items: [], total: 0, filter: { ...DEFAULT_FEEDBACK_FILTER, kind: 'bug' } }));
  assert.ok(filtered.includes(t.emptyFiltered));
});

test('쪽 넘기기: 필터를 유지한 이전·다음 링크, 첫 쪽·끝 쪽은 비활성', () => {
  const f = { kind: 'confused', lesson: '1-2', status: 'open', page: 2 };
  const html = render(data({ filter: f, total: 45, pageCount: 3 }));
  assert.match(html, /<nav class="admin-pager" aria-label="쪽 넘기기">/);
  assert.ok(html.includes('href="/admin/feedback?kind=confused&amp;lesson=1-2" rel="prev"'));
  assert.ok(html.includes('href="/admin/feedback?kind=confused&amp;lesson=1-2&amp;page=3" rel="next"'));
  assert.ok(html.includes('2 / 3쪽'));
  assert.ok(html.includes(t.count(45, 2, 3)));
  const first = render(data({ filter: { ...f, page: 1 }, total: 45, pageCount: 3 }));
  assert.match(first, /<span aria-disabled="true">이전 쪽<\/span>/);
  const last = render(data({ filter: { ...f, page: 3 }, total: 45, pageCount: 3 }));
  assert.match(last, /<span aria-disabled="true">다음 쪽<\/span>/);
  assert.doesNotMatch(render(data()), /admin-pager/, '한 쪽이면 쪽 넘기기 없음');
});

test('AdminFeedbackView를 직접 불러도 같은 그림', () => {
  assert.equal(
    renderToStaticMarkup(createElement(AdminFeedbackView, { data: data() })),
    render(data()),
  );
});

test('피드백 페이지: searchParams를 parseFeedbackFilter로 읽어 로더에 넘기고, 미처리 칸은 클라이언트 AdminFeedbackHandled', () => {
  const src = strip(read('app/admin/feedback/page.tsx'));
  assert.ok(src.indexOf('await requireAdminPage()') < src.indexOf('await searchParams'));
  assert.match(src, /parseFeedbackFilter\(await searchParams\)/);
  assert.match(src, /loadAdminFeedback\(await adminCookieHeader\(\), filter\)/);
  assert.match(src, /renderHandled=\{\(item\) => <AdminFeedbackHandled id=\{item\.id\} \/>\}/);
  const client = read('components/AdminFeedbackHandled.tsx');
  assert.match(client, /^'use client';/);
  assert.match(client, /postJson\(`\/api\/admin\/feedback\/\$\{encodeURIComponent\(id\)\}\/handled`, \{\}\)/);
});
