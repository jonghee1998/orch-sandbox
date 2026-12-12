// 6단계: 내용 변경 표시 — 브라우저·DB 없이(가짜 저장소·가짜 fetch, 테스트 전용 고정 데이터 tests/fixtures/lesson-updates.json).
// - 레슨 화면 판정(lessonNotice): 이전 방문 전·후·같은 날(한국 날짜 경계), 여러 변경, 처음 본 레슨, 끝내지 않은 레슨의 major
// - 홈 새 소식 판정(homeNews): 시작 전 추가·시작 후 추가·이미 본 레슨·아무것도 안 본 사람·첫날 본 레슨을 다시 봐도 카드 유지
// - 방문 판정값: 브라우저 저장 A → B → A 순서에서 A 값 유지, 저장소 재호출·재렌더에도 판정값 그대로
// - 그림(UpdatesView): '업데이트됨'·'다시 보기 권장'·'새 소식' 렌더(실제 콘텐츠의 added는 시작 전 날짜라 화면 검사 대신 고정 데이터로)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createVisitBaseline, homeNews, kstDate, koDate, lessonNotice, updatesAfter } from '../lib/lesson-updates.ts';
import { STORAGE_KEYS, createBrowserStore } from '../lib/learner-store.ts';
import { createProgressStore } from '../lib/progress-store.ts';
import { HomeNewsView, LessonNoticeView } from '../components/UpdatesView.ts';
import { UI_TEXT } from '../lib/ui-text.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const FIX = JSON.parse(src('tests/fixtures/lesson-updates.json'));
const LESSONS = FIX.lessons;
const upd = (id) => LESSONS.find((l) => l.id === id).updates;
/** 한국 시각(Asia/Seoul) 'YYYY-MM-DD', 시 → ISO(UTC) */
const kst = (date, hour = 12) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hour - 9)).toISOString();
};
const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---------- 날짜 경계 ----------
test('한국 날짜: UTC로는 전날이어도 한국 시각으로 날짜를 정함', () => {
  assert.equal(kstDate('2026-03-02T15:30:00.000Z'), '2026-03-03', 'UTC 3/2 15:30 = 한국 3/3 0:30');
  assert.equal(kstDate('2026-03-02T14:59:59.000Z'), '2026-03-02');
  assert.equal(kstDate(null), null);
  assert.equal(kstDate('아님'), null);
  assert.equal(koDate('2026-12-04'), '2026년 12월 4일');
});

// ---------- 레슨 화면 판정 ----------
test('레슨 표시: 이전 방문보다 늦은 날짜의 변경만, 같은 날·이전 변경은 안 보임', () => {
  const minor = [{ date: '2026-03-04', level: 'minor', note: '사소' }];
  assert.deepEqual(lessonNotice(minor, kst('2026-03-03'), false), { kind: 'updated', level: 'minor', date: '2026-03-04' }, '방문 뒤 변경');
  assert.deepEqual(lessonNotice(minor, kst('2026-03-04', 0), false), { kind: 'none' }, '같은 날 0시 방문');
  assert.deepEqual(lessonNotice(minor, kst('2026-03-04', 23), false), { kind: 'none' }, '같은 날 밤 방문');
  assert.deepEqual(lessonNotice(minor, kst('2026-03-05'), true), { kind: 'none' }, '방문 전 변경');
  // 한국 날짜 경계: UTC 3/3 16:00은 한국 3/4 1:00 → 3/4 변경은 같은 날이라 안 보여요.
  assert.deepEqual(lessonNotice(minor, '2026-03-03T16:00:00.000Z', false), { kind: 'none' });
  assert.equal(lessonNotice(minor, '2026-03-03T14:00:00.000Z', false).kind, 'updated', '한국 3/3 23:00 방문이면 보임');
});

test('레슨 표시: 처음 보는 레슨(이전 방문 없음)·updates 없음은 표시 없음', () => {
  assert.deepEqual(lessonNotice(upd('2-1'), null, false), { kind: 'none' });
  assert.deepEqual(lessonNotice(upd('2-1'), null, true), { kind: 'none' }, 'done이어도 이전 방문이 없으면 없음');
  assert.deepEqual(lessonNotice(undefined, kst('2026-01-01'), true), { kind: 'none' });
  assert.deepEqual(lessonNotice([], kst('2026-01-01'), true), { kind: 'none' });
});

test('레슨 표시: 여러 변경이면 가장 높은 등급 하나, 끝낸 레슨의 major는 다시 보기 권장(요약 최신순)', () => {
  const all = upd('2-1'); // minor 3/2 · major 3/3 · major 3/6 · added 3/4
  const review = lessonNotice(all, kst('2026-03-01'), true);
  assert.equal(review.kind, 'review');
  assert.equal(review.date, '2026-03-06');
  assert.deepEqual(
    review.changes.map((c) => c.date),
    ['2026-03-06', '2026-03-03'],
    '중요 변경만 최신순',
  );
  assert.deepEqual(review.changes[0].summary, ['두 번째 바뀐 점이에요.', '두 번째의 둘째 줄이에요. TODO(확인 필요)']);
  // 3/3 뒤 방문: 3/3 major는 빠지고 3/6만
  const later = lessonNotice(all, kst('2026-03-03', 20), true);
  assert.deepEqual(later.changes.map((c) => c.date), ['2026-03-06']);
  // 3/6 이후 방문: 남은 변경 없음
  assert.deepEqual(lessonNotice(all, kst('2026-03-06'), true), { kind: 'none' });
  // 3/4 방문 → 3/6 major만 남음
  assert.equal(lessonNotice(all, kst('2026-03-04'), true).kind, 'review');
  // minor + added만 남으면 added 등급의 '업데이트됨'
  const small = all.filter((u) => u.level !== 'major');
  assert.deepEqual(lessonNotice(small, kst('2026-03-01'), true), { kind: 'updated', level: 'added', date: '2026-03-04' });
});

test('레슨 표시: 끝내지 않은 레슨의 major는 다시 보기 권장이 아니라 업데이트됨', () => {
  const n = lessonNotice(upd('2-1'), kst('2026-03-01'), false);
  assert.deepEqual(n, { kind: 'updated', level: 'major', date: '2026-03-06' });
});

test('레슨 표시: 날짜 형식이 틀린 변경은 무시', () => {
  assert.deepEqual(lessonNotice([{ date: '2026-3-9', level: 'major', note: 'x', summary: ['x'] }], kst('2026-01-01'), true), { kind: 'none' });
  assert.deepEqual(updatesAfter([{ date: '2026-03-09', level: 'minor', note: 'x' }], '아님'), []);
});

// ---------- 홈 새 소식 ----------
test('새 소식: 시작 뒤 추가된 안 본 레슨만 최신순(시작 전·시작한 날 추가는 안 보임)', () => {
  const items = homeNews(LESSONS, {}, FIX.startedAt);
  assert.deepEqual(
    items.map((n) => [n.lessonId, n.date]),
    [
      ['1-4', '2026-03-10'],
      ['1-3', '2026-03-05'],
      ['2-1', '2026-03-04'],
    ],
  );
  assert.ok(!items.some((n) => n.lessonId === '1-1'), '시작한 날(같은 한국 날짜) 추가는 안 보임');
  assert.ok(!items.some((n) => n.lessonId === '1-2'), '시작 전 추가는 안 보임(minor는 새 소식 아님)');
  assert.equal(items[0].note, '시작 뒤에 추가된 레슨이에요(3월 10일).');
});

test('새 소식: 이미 본 레슨은 안 나오고(레슨 화면 규칙만), 아무것도 안 본 사람(startedAt 없음)은 새 소식 없음', () => {
  const seen = homeNews(LESSONS, { '1-4': { seenAt: kst('2026-03-11'), doneAt: null } }, FIX.startedAt);
  assert.deepEqual(seen.map((n) => n.lessonId), ['1-3', '2-1']);
  const doneOnly = homeNews(LESSONS, { '1-3': { seenAt: null, doneAt: kst('2026-03-11') } }, FIX.startedAt);
  assert.ok(!doneOnly.some((n) => n.lessonId === '1-3'), '끝낸 기록만 있어도 본 레슨');
  assert.deepEqual(homeNews(LESSONS, {}, null), []);
  assert.deepEqual(homeNews(LESSONS, {}, undefined), []);
});

test('새 소식: 첫날 본 유일한 레슨을 추가 날짜 뒤에 다시 봐서 seenAt이 늦어져도 startedAt 기준이라 카드 유지', () => {
  const firstDay = { '1-1': { seenAt: FIX.startedAt, doneAt: null } };
  const before = homeNews(LESSONS, firstDay, FIX.startedAt).map((n) => n.lessonId);
  assert.ok(before.includes('1-4'));
  const revisited = { '1-1': { seenAt: kst('2026-03-20'), doneAt: null } }; // 1-4 추가(3/10)보다 늦게 다시 봄
  const after = homeNews(LESSONS, revisited, FIX.startedAt).map((n) => n.lessonId);
  assert.deepEqual(after, before, 'seenAt이 아니라 startedAt이 기준');
});

// ---------- 방문 판정값 ----------
function memStorage(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  };
}

test('브라우저 방문 판정값: A → B → A 재전송 순서에서 A는 첫 값 그대로, 표시 판정도 그대로', () => {
  const prior = kst('2026-03-01'); // 지난 방문
  const shared = memStorage({ [STORAGE_KEYS.progress]: { '2-1': { seenAt: prior, doneAt: prior } } });
  const tabA = createBrowserStore(shared);
  const tabB = createBrowserStore(shared);
  const a1 = tabA.markSeen('2-1', 'visit-a', kst('2026-03-07', 9));
  const b = tabB.markSeen('2-1', 'visit-b', kst('2026-03-07', 10));
  const a2 = tabA.markSeen('2-1', 'visit-a', kst('2026-03-07', 11)); // A의 응답 유실 뒤 재전송
  assert.equal(a1.previousSeenAt, prior);
  assert.equal(b.previousSeenAt, kst('2026-03-07', 9), 'B는 A가 쓴 seen 시각');
  assert.equal(a2.previousSeenAt, a1.previousSeenAt, 'B가 끼어도 A는 첫 값');
  const na1 = lessonNotice(upd('2-1'), a1.previousSeenAt, true);
  const na2 = lessonNotice(upd('2-1'), a2.previousSeenAt, true);
  assert.equal(na1.kind, 'review');
  assert.deepEqual(na2, na1);
  assert.deepEqual(lessonNotice(upd('2-1'), b.previousSeenAt, true), { kind: 'none' }, 'B 방문은 같은 날 기준이라 표시 없음');
});

test('저장소 markSeenVisit: 같은 visitId 재호출은 첫 판정값, 새 visitId면 바뀜, 저장 실패면 null', async () => {
  const prior = kst('2026-03-01');
  const storage = memStorage({ [STORAGE_KEYS.progress]: { '2-1': { seenAt: prior, doneAt: prior } } });
  let clock = kst('2026-03-07', 9);
  const meOut = new Response(JSON.stringify({ user: null }), { status: 200 });
  const store = createProgressStore({ storage, fetch: async () => meOut.clone(), now: () => clock });
  const first = await store.markSeenVisit('2-1', UUID(1));
  assert.equal(first.result, 'saved');
  assert.deepEqual(first.visit, { previousSeenAt: prior, doneBefore: true });
  clock = kst('2026-03-07', 10);
  const again = await store.markSeenVisit('2-1', UUID(1));
  assert.deepEqual(again.visit, first.visit, '같은 방문 재호출(재시도·중복 호출)');
  const next = await store.markSeenVisit('2-1', UUID(2));
  assert.equal(next.visit.previousSeenAt, kst('2026-03-07', 10), '새 방문은 직전 seen');
  assert.equal(store.getSnapshot().startedAt, kst('2026-03-07', 9), '처음 seen 때 startedAt이 정해짐(브라우저)');
  assert.equal(storage.get(STORAGE_KEYS.startedAt), kst('2026-03-07', 9));

  const blocked = {
    getItem: () => null,
    setItem() {
      throw new Error('quota');
    },
    removeItem() {},
  };
  const s2 = createProgressStore({ storage: blocked, fetch: async () => meOut.clone(), now: () => clock });
  assert.deepEqual(await s2.markSeenVisit('2-1', UUID(3)), { result: 'failed', visit: null });
});

test('저장소 markSeenVisit(로그인): 서버 previousSeenAt·doneAt을 판정값으로, startedAt을 화면 값에', async () => {
  const ticket = 'a'.repeat(64);
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const route = async (url, init) => {
    if (url === '/api/auth/me') return res(200, { user: { loginId: 'tester1', displayName: '테스트' } });
    if (url === '/api/me/profile') return res(200, { profile: null, progressEpoch: 0, startedAt: null, loginId: 'tester1', sessionTicket: ticket });
    if (url === '/api/me/progress' && init.method === 'GET') return res(200, { progress: {}, progressEpoch: 0, startedAt: null });
    const body = JSON.parse(init.body);
    return res(200, {
      lessonId: body.lessonId,
      previousSeenAt: kst('2026-03-01'),
      progress: { seenAt: kst('2026-03-07'), doneAt: kst('2026-03-01') },
      startedAt: kst('2026-02-01'),
    });
  };
  const store = createProgressStore({ storage: memStorage(), fetch: route });
  await store.load();
  const r = await store.markSeenVisit('2-1', UUID(4));
  assert.deepEqual(r, { result: 'saved', visit: { previousSeenAt: kst('2026-03-01'), doneBefore: true } });
  assert.equal(store.getSnapshot().startedAt, kst('2026-02-01'));
});

test('홈 새 소식은 GET 진도의 startedAt(서버)·브라우저 startedAt을 기준으로 읽음', async () => {
  const storage = memStorage({ [STORAGE_KEYS.startedAt]: FIX.startedAt });
  const meOut = new Response(JSON.stringify({ user: null }), { status: 200 });
  const store = createProgressStore({ storage, fetch: async () => meOut.clone() });
  const s = await store.load();
  assert.equal(s.startedAt, FIX.startedAt);
  assert.ok(homeNews(LESSONS, s.progress, s.startedAt).length > 0);
});

test('판정값 고정: 같은 방문의 두 번째 값은 무시, 방문이 바뀌면 새 값', () => {
  const b = createVisitBaseline();
  assert.equal(b.get('v1'), undefined);
  assert.deepEqual(b.fix('v1', { previousSeenAt: 'x', doneBefore: true }), { previousSeenAt: 'x', doneBefore: true });
  assert.deepEqual(b.fix('v1', { previousSeenAt: 'y', doneBefore: false }), { previousSeenAt: 'x', doneBefore: true }, '재렌더·중복 응답');
  assert.deepEqual(b.get('v1'), { previousSeenAt: 'x', doneBefore: true });
  assert.equal(b.get('v2'), undefined);
  b.fix('v2', { previousSeenAt: 'z', doneBefore: false });
  assert.equal(b.get('v2').previousSeenAt, 'z');
  assert.equal(b.get('v1'), undefined, '지난 방문 값은 쓰지 않음');
});

test('레슨 화면 코드: 판정값을 ref에 고정하고 같은 방문의 첫 값만 씀', () => {
  const hook = src('app/learn/[lesson]/useLessonVisit.ts');
  assert.match(hook, /if \(!baseline\.current\) baseline\.current = createVisitBaseline/);
  assert.match(hook, /baseline\.current!\.fix\(visitId, r\.visit\)/);
  assert.match(hook, /return baseline\.current\.get\(visits\.current\.visitFor\(lessonId\)\) \?\? null/);
  const fromQuery = src('app/learn/[lesson]/LessonFromQuery.tsx');
  assert.match(fromQuery, /lessonNotice\(props\.lesson\.updates, visit\?\.previousSeenAt \?\? null, visit\?\.doneBefore \?\? false\)/);
  assert.match(fromQuery, /<LessonNoticeView notice=\{notice\} \/>/);
  // 홈·레슨은 정적 생성 유지: 서버 세션을 읽지 않아요(tests/static-pages.test.mjs).
  assert.match(src('components/HomeNews.tsx'), /^'use client';/);
});

// ---------- 그림 ----------
const render = (el) => renderToStaticMarkup(el);

test('그림: 업데이트됨 작은 표시와 다시 보기 권장(요약, TODO 표시는 지움)', () => {
  assert.equal(render(createElement(LessonNoticeView, { notice: { kind: 'none' } })), '');
  const tag = render(createElement(LessonNoticeView, { notice: lessonNotice(upd('2-1'), kst('2026-03-01'), false) }));
  assert.match(tag, /data-lesson-notice="updated"/);
  assert.match(tag, new RegExp(UI_TEXT.updates.updated));
  assert.match(tag, /2026년 3월 6일/);
  assert.ok(!tag.includes(UI_TEXT.updates.reviewTitle));
  const review = render(createElement(LessonNoticeView, { notice: lessonNotice(upd('2-1'), kst('2026-03-01'), true) }));
  assert.match(review, /data-lesson-notice="review"/);
  assert.match(review, new RegExp(UI_TEXT.updates.reviewTitle));
  assert.ok(review.indexOf('두 번째 바뀐 점') < review.indexOf('첫 번째 바뀐 점'), '최신순');
  assert.ok(!review.includes('TODO'), '화면에는 TODO 표시가 없음');
  assert.equal((review.match(/<li>/g) ?? []).length, 3);
});

test('그림: 홈 새 소식(고정 데이터 — 시작 뒤 추가된 안 본 레슨)', () => {
  const titles = { '1-3': '가짜 레슨 셋', '1-4': '가짜 레슨 넷', '2-1': '가짜 레슨 다섯' };
  assert.equal(render(createElement(HomeNewsView, { items: [], titles })), '');
  const html = render(createElement(HomeNewsView, { items: homeNews(LESSONS, {}, FIX.startedAt), titles }));
  assert.match(html, /data-home-news="3"/);
  assert.match(html, new RegExp(UI_TEXT.updates.newsTitle));
  assert.match(html, /레슨 1\.4 가짜 레슨 넷/);
  assert.match(html, /href="\/learn\/1-4"/);
  assert.match(html, /2026년 3월 10일/);
  assert.ok(html.indexOf('data-news-lesson="1-4"') < html.indexOf('data-news-lesson="1-3"'), '최신순');
});

// ---------- 실제 콘텐츠 ----------
test('실제 콘텐츠: 1-1에 minor·major, added는 git 기록상 마지막에 추가된 3-3·3-4·3-5에만', () => {
  const read = (id) => JSON.parse(src(`content/lessons/${id.split('-')[0]}/${id}.json`));
  const l11 = read('1-1').updates;
  // minor: 2026-12-04 말투 통일, 2026-12-05 새 작성 기준으로 다시 쓰기. major: 형식 3 개편 하나(화면 확인용 예시 major를 대체).
  // 마지막 minor(2026-12-06): 기초 장이라 짧게 정리(배우는 내용은 그대로라 다시 보기 권장 없음).
  assert.deepEqual(l11.map((u) => [u.date, u.level]), [['2026-12-04', 'minor'], ['2026-12-05', 'minor'], ['2026-12-05', 'major'], ['2026-12-06', 'minor']]);
  assert.ok(l11.every((u) => !JSON.stringify(u).includes('TODO')), '1-1 updates에 예시·확인 필요 항목이 남지 않아요');
  // 1장 다시 쓰기(2026-12-05 minor) 뒤 형식 3 개편(2026-12-05 major, 진도 유지), 짧게 정리(2026-12-06 minor)가 1-1~1-4 모두에 있어요.
  // 1-3은 도식 칸 설명(detail)을 채운 minor(2026-12-07) 한 줄이 더 있어요.
  const DETAIL = ['2026-12-07', 'minor'];
  for (const id of ['1-2', '1-3', '1-4'])
    assert.deepEqual(read(id).updates.map((u) => [u.date, u.level]), [['2026-12-05', 'minor'], ['2026-12-05', 'major'], ['2026-12-06', 'minor'], ...(id === '1-3' ? [DETAIL] : [])]);
  for (const id of ['1-1', '1-2', '1-3', '1-4']) {
    const v3 = read(id).updates.filter((u) => u.note.startsWith('형식 3 개편(진도 유지)'));
    assert.equal(v3.length, 1, `${id}: 형식 3 개편 기록`);
    assert.deepEqual([v3[0].date, v3[0].level], ['2026-12-05', 'major'], id);
    assert.ok(v3[0].summary.some((s) => s.includes('진도는 그대로')), `${id}: 진도 유지 안내`);
  }
  assert.ok(l11.filter((u) => u.level === 'major').every((u) => u.summary.length >= 1));
  // 3-3·3-4·3-5: 추가(2026-12-04 added) 뒤 3장 형식 3 개편(2026-12-05 major). 3-1·3-2는 개편 major만 있어요.
  // 마지막 minor(2026-12-06): 바로 써먹는 장이라 짧게 정리(배우는 내용은 그대로라 다시 보기 권장 없음).
  for (const id of ['3-3', '3-4', '3-5'])
    assert.deepEqual(read(id).updates.map((u) => [u.date, u.level]), [['2026-12-04', 'added'], ['2026-12-05', 'major'], ['2026-12-06', 'minor']]);
  // 3-1은 버튼 이름을 바꾼 내용 정리 minor(2026-12-07)와 도식 칸 설명 minor(2026-12-07)가 더 있어요.
  for (const id of ['3-1', '3-2'])
    assert.deepEqual(read(id).updates.map((u) => [u.date, u.level]), [['2026-12-05', 'major'], ['2026-12-06', 'minor'], ...(id === '3-1' ? [DETAIL, DETAIL] : [])]);
  // 화면 검사(npm run screens)가 쓰는 값: 그 날짜보다 이른 seenAt·startedAt이면 보여요.
  assert.equal(lessonNotice(l11, '2026-12-01T03:00:00.000Z', true).kind, 'review');
});
