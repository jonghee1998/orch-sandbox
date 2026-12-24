// 관리 화면 가입자 목록·진도 상세 — DB 없이 도는 npm test.
// - 집계 순수 함수(lib/admin-progress-calc.ts): 기록 없음, 마지막 본 레슨(동률), 완료 수, 재응시 최근 시도 기준 정답률, 멈춘 레슨
// - 조회 코드(lib/admin-progress.ts): SELECT만, 해시 열을 고르지 않음
// - 화면(components/AdminView.ts): 가짜 데이터 렌더, 해시 없음, 표 → 모바일 카드 접힘 CSS
// 실제 DB 집계와 세션 종류별 로더 판정은 tests/db/admin-progress.test.mjs(CI db 잡).
// 이름·아이디는 모두 지어낸 값이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  doneCount,
  formatKst,
  formatKstDate,
  lastSeenLesson,
  latestQuizByLesson,
  lessonLabel,
  rateText,
  stalledLesson,
  summarizeProgress,
} from '../lib/admin-progress-calc.ts';
import { ADMIN_ROUTES, adminRouteProblems } from '../lib/admin.ts';
import { AdminUserView, AdminView, adminUserHref } from '../components/AdminView.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (src) => src.replace(/^\s*\/\/.*$/gm, '');

const T1 = '2026-11-01T01:00:00.000Z';
const T2 = '2026-11-02T01:00:00.000Z';
const T3 = '2026-11-03T01:00:00.000Z';

// ---------- 집계 ----------
test('기록 없는 가입자: 마지막 본 레슨·멈춘 레슨 없음, 완료 0, 정답률 -, 시도 0', () => {
  const s = summarizeProgress([], []);
  assert.deepEqual(s, { lessons: [], lastSeen: null, doneCount: 0, seenCount: 0, quiz: { correct: 0, total: 0, attempts: 0 }, stalled: null });
  assert.equal(rateText(s.quiz.correct, s.quiz.total), '-');
  assert.equal(lessonLabel(null), '-');
  assert.equal(formatKst(null), '-');
});

test('마지막 본 레슨: seen_at이 가장 늦은 레슨, 같으면 lesson_id 순(문자열)으로 앞선 것', () => {
  assert.deepEqual(
    lastSeenLesson([
      { lessonId: '1-1', seenAt: T1, doneAt: null },
      { lessonId: '1-3', seenAt: T3, doneAt: null },
      { lessonId: '1-2', seenAt: T2, doneAt: T2 },
    ]),
    { lessonId: '1-3', seenAt: T3 },
  );
  // 동률: '1-10' < '1-2' < '2-1'(문자열 순, SQL COLLATE "C"와 같음)
  assert.deepEqual(
    lastSeenLesson([
      { lessonId: '2-1', seenAt: T3, doneAt: null },
      { lessonId: '1-2', seenAt: T3, doneAt: null },
      { lessonId: '1-10', seenAt: T3, doneAt: null },
      { lessonId: '1-1', seenAt: T1, doneAt: null },
    ]),
    { lessonId: '1-10', seenAt: T3 },
  );
  // done만 있고 seen이 없는 행(이관)은 마지막 본 레슨이 아님
  assert.equal(lastSeenLesson([{ lessonId: '1-1', seenAt: null, doneAt: T1 }]), null);
});

test('완료 수: done_at이 있는 레슨 수', () => {
  assert.equal(
    doneCount([
      { lessonId: '1-1', seenAt: T1, doneAt: T1 },
      { lessonId: '1-2', seenAt: T2, doneAt: null },
      { lessonId: '1-3', seenAt: null, doneAt: T3 },
    ]),
    2,
  );
});

test('재응시: 레슨마다 가장 최근 시도(at, 같으면 client_id 큰 쪽)로 정답률, 시도 횟수는 모두 셈, 전체는 최근 시도 합', () => {
  const quiz = [
    { lessonId: '1-1', correct: 1, total: 3, at: T1, clientId: 'a' },
    { lessonId: '1-1', correct: 3, total: 3, at: T3, clientId: 'b' },
    { lessonId: '1-1', correct: 2, total: 3, at: T2, clientId: 'c' }, // 늦게 들어왔지만 더 이른 시도
    { lessonId: '1-2', correct: 0, total: 2, at: T2, clientId: 'd' },
    { lessonId: '1-2', correct: 2, total: 2, at: T2, clientId: 'e' }, // 같은 시각 → client_id 큰 쪽
  ];
  const latest = latestQuizByLesson(quiz);
  assert.deepEqual(latest.get('1-1'), { correct: 3, total: 3, at: T3, attempts: 3 });
  assert.deepEqual(latest.get('1-2'), { correct: 2, total: 2, at: T2, attempts: 2 });
  const s = summarizeProgress([{ lessonId: '1-1', seenAt: T1, doneAt: T1 }], quiz);
  assert.deepEqual(s.quiz, { correct: 5, total: 5, attempts: 5 });
  assert.equal(rateText(s.quiz.correct, s.quiz.total), '5/5 (100%)');
  // 퀴즈만 있는 레슨도 레슨별 기록에 나와요(모듈·순번 순서)
  assert.deepEqual(s.lessons.map((l) => l.lessonId), ['1-1', '1-2']);
  assert.equal(s.lessons[1].seenAt, null);
  assert.equal(rateText(2, 3), '2/3 (67%)');
});

test('멈춘 레슨: 본 지 가장 오래됐는데 아직 안 끝낸 레슨(같으면 lesson_id 순), 모두 끝냈으면 없음', () => {
  const rows = [
    { lessonId: '1-1', seenAt: T1, doneAt: T1 }, // 가장 오래됐지만 끝냄
    { lessonId: '1-3', seenAt: T2, doneAt: null },
    { lessonId: '1-2', seenAt: T2, doneAt: null },
    { lessonId: '1-4', seenAt: T3, doneAt: null },
  ];
  assert.deepEqual(stalledLesson(rows), { lessonId: '1-2', seenAt: T2 });
  assert.equal(stalledLesson([{ lessonId: '1-1', seenAt: T1, doneAt: T2 }]), null);
  assert.equal(stalledLesson([{ lessonId: '1-1', seenAt: null, doneAt: null }]), null);
});

test('표시: 한국 시간(서버 시간대와 상관없음), 레슨 번호', () => {
  assert.equal(formatKst('2026-11-30T15:30:00.000Z'), '2026.12.01 00:30');
  assert.equal(formatKstDate('2026-11-30T15:30:00.000Z'), '2026.12.01');
  assert.equal(formatKst('not-a-time'), '-');
  assert.equal(lessonLabel('10-3'), '레슨 10.3');
});

// ---------- 조회 코드 ----------
test('lib/admin-progress.ts: SELECT만, 해시 열·* 를 고르지 않음, 서버 전용 파일만 import', () => {
  const src = strip(read('lib/admin-progress.ts'));
  assert.doesNotMatch(src, /password_hash|recovery_hash|token_hash/);
  assert.doesNotMatch(src, /\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i);
  assert.doesNotMatch(src, /SELECT\s+\*|\b\w+\.\*/i, '열을 모두 고르는 * 없음');
  assert.doesNotMatch(src, /transaction\(/);
  // 화면 컴포넌트는 DB 조회 파일을 실제로 import하지 않음(타입만)
  const view = read('components/AdminView.ts');
  assert.doesNotMatch(view, /from '\.\.\/lib\/admin-progress\.ts'/);
  for (const m of view.matchAll(/^import (.*) from '\.\.\/lib\/admin-pages\.ts';$/gm)) assert.match(m[1], /^type /);
});

test('ADMIN_ROUTES: 가입자 상세 GET 페이지 항목(경로 변수 id = 가짜 대상 사용자 id)', () => {
  const r = ADMIN_ROUTES.find((x) => x.path === '/admin/users/[id]');
  assert.ok(r, 'ADMIN_ROUTES에 /admin/users/[id]');
  assert.equal(r.method, 'GET');
  assert.equal(r.kind, 'page');
  assert.match(r.params.id, /가짜 대상 사용자 id/);
  assert.deepEqual(adminRouteProblems(r), []);
  assert.ok(fs.existsSync(path.join(ROOT, 'app/admin/users/[id]/page.tsx')));
});

// ---------- 화면 ----------
const viewer = { displayName: '가짜관리자', loginId: 'fakeboss01' };
const FAKE_USERS = [
  { id: '12', displayName: '가짜학생하나', loginId: 'sample12', createdAt: T3, level: 'beginner', lastSeen: { lessonId: '1-3', seenAt: T3 }, doneCount: 2 },
  { id: '11', displayName: '가짜학생둘', loginId: 'sample11', createdAt: T1, level: null, lastSeen: null, doneCount: 0 },
];

// 렌더 결과에 해시가 들어가지 않는지 보려고, 화면에 넘기는 값에 일부러 해시 모양 필드를 섞어 봐요.
const HASHY = { password_hash: 'scrypt$fake$pw', recovery_hash: 'scrypt$fake$rc', passwordHash: 'scrypt$fake$x' };

test('AdminView 가입자 탭: 표(이름 링크·아이디·가입일·수준·마지막 본 레슨·완료 수), 기록 없으면 - 와 0개, 해시 없음', () => {
  const t = UI_TEXT.admin.users;
  const html = renderToStaticMarkup(
    createElement(AdminView, { data: { tab: 'users', viewer, items: FAKE_USERS.map((u) => ({ ...u, ...HASHY })) } }),
  );
  assert.match(html, /<table class="admin-table admin-table-users">/);
  for (const label of Object.values(t.cols)) assert.ok(html.includes(`<th scope="col"`) && html.includes(label), label);
  assert.ok(html.includes(`<a href="${adminUserHref('12')}">가짜학생하나</a>`));
  assert.ok(html.includes('sample12') && html.includes('2026.11.03'));
  assert.ok(html.includes(UI_TEXT.survey.levels.beginner.label));
  assert.ok(html.includes('레슨 1.3'));
  assert.ok(html.includes('2개') && html.includes('0개'));
  assert.ok(html.includes(t.count(2)));
  // 기록 없는 가입자 줄: 수준·마지막 본 레슨 '-', 완료 0개
  const row11 = html.slice(html.indexOf('sample11') - 200);
  assert.match(row11, /<td data-label="수준" class="nw"><span><span class="admin-dim">-<\/span><\/span><\/td>/);
  assert.match(row11, /<td data-label="마지막 본 레슨"><span><span class="admin-dim">-<\/span><\/span><\/td>/);
  // 순서는 받은 그대로(가입일 최신순은 조회가 정함)
  assert.ok(html.indexOf('sample12') < html.indexOf('sample11'));
  // 모든 td에 칸 이름(data-label) — 모바일 카드에서 칸 이름으로 보여요
  const tds = [...html.matchAll(/<td\b[^>]*>/g)];
  assert.equal(tds.length, FAKE_USERS.length * 5);
  for (const m of tds) assert.match(m[0], /data-label="[^"]+"/);
  assert.doesNotMatch(html, /scrypt|password_hash|recovery_hash|hash/i);
  assert.doesNotMatch(html, /data-admin-empty/, '가입자가 있으면 빈 상태 안내 없음');
});

test('AdminView 가입자 탭: 가입자가 없으면 빈 상태 안내', () => {
  const html = renderToStaticMarkup(createElement(AdminView, { data: { tab: 'users', viewer, items: [] } }));
  assert.ok(html.includes(UI_TEXT.admin.users.empty));
  assert.doesNotMatch(html, /<table/);
});

const detailOf = (progress, quiz, extra = {}) => ({
  tab: 'users',
  viewer,
  detail: {
    user: { id: '12', displayName: '가짜학생하나', loginId: 'sample12', createdAt: T1, level: 'intermediate', ...extra },
    progress: summarizeProgress(progress, quiz),
  },
});

test('AdminUserView: 요약(마지막 본 레슨·완료·정답률·시도·멈춘 레슨)과 레슨별 기록, 해시 없음', () => {
  const t = UI_TEXT.admin.user;
  const data = detailOf(
    [
      { lessonId: '1-1', seenAt: T1, doneAt: T2 },
      { lessonId: '1-2', seenAt: T2, doneAt: null },
      { lessonId: '1-3', seenAt: T3, doneAt: null },
    ],
    [
      { lessonId: '1-1', correct: 1, total: 3, at: T1, clientId: 'a' },
      { lessonId: '1-1', correct: 2, total: 3, at: T2, clientId: 'b' },
    ],
    HASHY,
  );
  const html = renderToStaticMarkup(createElement(AdminUserView, { data }));
  assert.ok(html.includes(t.heading('가짜학생하나')));
  assert.ok(html.includes('<a href="/admin">' + t.back + '</a>'));
  // 상세에서는 가입자 탭을 지금 위치로(페이지 자체는 아님)
  assert.match(html, /<a href="\/admin" aria-current="true">/);
  const row = (key) => (html.match(new RegExp(`<dd data-admin-row="${key}">([^<]*)</dd>`)) ?? [])[1];
  assert.equal(row('loginId'), 'sample12');
  assert.equal(row('level'), UI_TEXT.survey.levels.intermediate.label);
  assert.equal(row('lastSeen'), `레슨 1.3 · ${formatKst(T3)}`);
  assert.equal(row('done'), t.doneText(1, 3));
  assert.equal(row('quiz'), t.quizText('2/3 (67%)', 2));
  assert.equal(row('stalled'), t.stalledText('레슨 1.2', formatKst(T2)));
  assert.match(html, /<table class="admin-table admin-table-lessons">/);
  assert.ok(html.includes('<th scope="row">레슨 1.1</th>'));
  assert.ok(html.includes(t.attemptsUnit(2)) && html.includes(t.attemptsUnit(0)));
  assert.ok(html.includes(t.note));
  // '가장 오래 머문 레슨'은 보류 — 화면에 없음
  assert.doesNotMatch(html, /머문/);
  assert.doesNotMatch(html, /scrypt|password_hash|recovery_hash|hash/i);
});

test('AdminUserView: 기록 없는 가입자는 - 와 0', () => {
  const t = UI_TEXT.admin.user;
  const html = renderToStaticMarkup(createElement(AdminUserView, { data: detailOf([], [], { level: null }) }));
  const row = (key) => (html.match(new RegExp(`<dd data-admin-row="${key}">([^<]*)</dd>`)) ?? [])[1];
  assert.equal(row('level'), '-');
  assert.equal(row('lastSeen'), '-');
  assert.equal(row('done'), t.doneText(0, 0));
  assert.equal(row('quiz'), t.quizText('-', 0));
  assert.equal(row('stalled'), '-');
  assert.ok(html.includes(t.lessonsEmpty));
  assert.doesNotMatch(html, /<table/);
});

test('CSS: 관리 표는 720px 이하에서 카드로 접힘(thead 숨김, 줄·칸 block, 칸 이름은 data-label)', () => {
  const css = read('app/globals.css');
  const at = css.indexOf('@media (max-width: 720px)');
  assert.ok(at > 0);
  const block = css.slice(at, css.indexOf('\n}\n', at));
  assert.match(block, /\.admin-table thead \{[^}]*position: absolute/);
  assert.match(block, /\.admin-table tr,[\s\S]*display: block/);
  assert.match(block, /\.admin-table td::before \{[^}]*content: attr\(data-label\)/);
});
